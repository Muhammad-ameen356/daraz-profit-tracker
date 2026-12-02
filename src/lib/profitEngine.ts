import * as XLSX from "xlsx";
import { isPendingReleaseStatus } from "./csvParser";
import { fmtSignedPkr, getStatementMonthKey } from "./format";
import type {
  CalculatedLine,
  CalculatedOrder,
  CalculatedSkuRow,
  CatalogWarning,
  ImportedStatement,
  ProductSku,
  ProfitSummary,
  ReturnDisposition,
  StatementHealthWarning,
  StatementOrderLine,
  TransactionLegType,
} from "../types/daraz";

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Extracts gross positive sales revenue and negative refund revenue for a line.
 * Backwards-compatible with previously cached statements that lack explicit
 * grossSalesRevenue / refundRevenue fields by falling back to raw fee entries.
 */
export function getLineRevenueParts(line: StatementOrderLine): {
  grossSalesRevenue: number;
  refundRevenue: number;
} {
  if (line.grossSalesRevenue !== undefined || line.refundRevenue !== undefined) {
    return {
      grossSalesRevenue: round2(line.grossSalesRevenue ?? 0),
      refundRevenue: round2(line.refundRevenue ?? 0),
    };
  }
  if (Array.isArray(line.fees) && line.fees.length > 0) {
    let gross = 0;
    let refund = 0;
    for (const f of line.fees) {
      if (f.bucket === "revenue") {
        if (f.amountIncTax > 0) gross = round2(gross + f.amountIncTax);
        else if (f.amountIncTax < 0) refund = round2(refund + f.amountIncTax);
      }
    }
    return { grossSalesRevenue: gross, refundRevenue: refund };
  }
  return {
    grossSalesRevenue: line.revenue > 0 ? round2(line.revenue) : 0,
    refundRevenue: line.revenue < 0 ? round2(line.revenue) : 0,
  };
}

/**
 * Classifies a statement line without requiring cross-statement context (pass knownReturnedLineIds
 * when available to also link delayed follow-up return legs accurately).
 */
export function classifyOrderLineLeg(
  line: StatementOrderLine,
  knownReturnedLineIds?: Set<string>
): TransactionLegType {
  const { grossSalesRevenue, refundRevenue } = getLineRevenueParts(line);
  if (grossSalesRevenue > 0.001 && refundRevenue < -0.001) return "sale_and_return";
  if (grossSalesRevenue > 0.001) return "sale";
  if (refundRevenue < -0.001) return "return";

  // Zero product-price movement: distinguish delayed return adjustments (Handling Fee for Return,
  // Quality Return Penalties, etc.) from actual cancellation/fulfillment penalties.
  const isKnownReturn = knownReturnedLineIds?.has(line.orderLineId) ?? false;
  const statusIsReturned = (line.orderStatus || "").toLowerCase().includes("return");
  const hasReturnFee = (line.fees || []).some((f) => {
    const fn = f.feeName.toLowerCase();
    return fn.includes("return") && !fn.includes("incorrect penalties");
  });
  if (isKnownReturn || statusIsReturned || hasReturnFee) {
    return "return_adjustment";
  }

  return "cancel_or_penalty";
}

export function buildCatalogLookup(products: ProductSku[]) {
  const bySellerSku = new Map<string, ProductSku>();
  const byShopSku = new Map<string, ProductSku>();
  for (const p of products) {
    if (p.sellerSku) bySellerSku.set(p.sellerSku.trim().toLowerCase(), p);
    if (p.shopSku) byShopSku.set(p.shopSku.trim().toLowerCase(), p);
  }
  return {
    find(sellerSku: string, lazadaSku: string): ProductSku | undefined {
      const s = sellerSku.trim().toLowerCase();
      if (s && bySellerSku.has(s)) return bySellerSku.get(s);
      const l = lazadaSku.trim().toLowerCase();
      if (l && byShopSku.has(l)) return byShopSku.get(l);
      return undefined;
    },
  };
}

/**
 * Pure deterministic accounting engine:
 * Computes exact profit for one or multiple Daraz weekly statements against the saved Product Catalog.
 *
 * Rules:
 * 1. Unit level = Order Line ID (1 line = 1 product unit).
 * 2. Daraz Net Payout = SUM(Amount(Include Tax)) — VAT is already inside Amount(Include Tax).
 * 3. Sale legs (grossSalesRevenue > 0, no refund in same stmt): charge catalogItemCost + catalogPkgCost
 *    regardless of Daraz's retroactively overwritten Order Status.
 * 4. Same-statement Sale & Return legs (grossSalesRevenue > 0 AND refundRevenue < 0 in the same week):
 *    outbound packaging cost is always sunk; item cost is charged in grossItemCost and credited back
 *    if disposition === 'resellable', plus any approved claimRecovered.
 * 5. Cross-statement Return legs (refundRevenue < 0): 0 Packaging Cost (already charged on sale leg),
 *    credits back -catalogItemCost if 'resellable', plus any approved claimRecovered.
 * 6. Delayed Return Adjustment legs (zero revenue on Returned orders, e.g. Handling Fee for Return or
 *    Quality Return Penalties posted weeks later): 0 stock/packaging cost; Daraz payout adjusts net profit.
 * 7. Cancel/penalty-only legs (zero revenue on Canceled orders): 0 Item Cost and 0 Packaging Cost.
 */
export function calculateProfit(
  statements: ImportedStatement[],
  products: ProductSku[],
  dispositions: Record<string, ReturnDisposition>
): ProfitSummary {
  const lookup = buildCatalogLookup(products);
  const calcLines: CalculatedLine[] = [];
  let overheadTotal = 0;
  let releasedPayout = 0;
  let pendingPayout = 0;

  // Pass 1: Identify all Order Line IDs that have a product-price refund in any loaded statement
  const returnedOrderLineIds = new Set<string>();
  for (const stmt of statements) {
    for (const line of stmt.lines) {
      const { refundRevenue } = getLineRevenueParts(line);
      if (refundRevenue < -0.001) {
        returnedOrderLineIds.add(line.orderLineId);
      }
    }
  }

  const unmatchedMap = new Map<
    string,
    { sellerSku: string; lazadaSku: string; productName: string; units: number }
  >();
  // Prevent double-crediting return inventory or claims if a return were ever split across rows
  const appliedReturnCreditLines = new Set<string>();

  for (const stmt of statements) {
    overheadTotal = round2(overheadTotal + (stmt.overheadTotal || 0));

    if (stmt.releasedPayout !== undefined || stmt.pendingPayout !== undefined) {
      releasedPayout = round2(releasedPayout + (stmt.releasedPayout ?? 0));
      pendingPayout = round2(pendingPayout + (stmt.pendingPayout ?? 0));
    } else {
      for (const oh of stmt.overheadEntries || []) {
        if (isPendingReleaseStatus(oh.releaseStatus)) {
          pendingPayout = round2(pendingPayout + oh.amountIncTax);
        } else {
          releasedPayout = round2(releasedPayout + oh.amountIncTax);
        }
      }
      for (const line of stmt.lines) {
        if (isPendingReleaseStatus(line.releaseStatus)) {
          pendingPayout = round2(pendingPayout + line.darazPayout);
        } else {
          releasedPayout = round2(releasedPayout + line.darazPayout);
        }
      }
    }

    for (const line of stmt.lines) {
      const product = lookup.find(line.sellerSku, line.lazadaSku);
      const matchedSku = Boolean(product);
      const { grossSalesRevenue, refundRevenue } = getLineRevenueParts(line);
      const legType = classifyOrderLineLeg(line, returnedOrderLineIds);

      const catalogItemCost = product ? product.costPrice : 0;
      const catalogPkgCost = product ? product.packagingCost : 0;

      if (!matchedSku && (legType === "sale" || legType === "sale_and_return")) {
        const key = line.sellerSku || line.lazadaSku || "UNKNOWN";
        const prev = unmatchedMap.get(key);
        if (prev) {
          prev.units += 1;
        } else {
          unmatchedMap.set(key, {
            sellerSku: line.sellerSku || key,
            lazadaSku: line.lazadaSku,
            productName: line.productName,
            units: 1,
          });
        }
      }

      let grossItemCostApplied = 0;
      let returnCreditApplied = 0;
      let appliedPkgCost = 0;
      let claimRecovered = 0;

      if (legType === "sale") {
        grossItemCostApplied = catalogItemCost;
        appliedPkgCost = catalogPkgCost;
      } else if (legType === "sale_and_return") {
        // Shipped AND returned inside the same statement: outbound cost + packaging incurred,
        // item cost credited back if resellable, packaging remains sunk.
        grossItemCostApplied = catalogItemCost;
        appliedPkgCost = catalogPkgCost;
        if (!appliedReturnCreditLines.has(line.orderLineId)) {
          appliedReturnCreditLines.add(line.orderLineId);
          const disp = dispositions[line.orderLineId];
          if (disp?.disposition === "resellable") {
            returnCreditApplied = catalogItemCost;
          }
          claimRecovered = disp?.claimRecovered ? Math.max(0, round2(disp.claimRecovered)) : 0;
        }
      } else if (legType === "return") {
        if (!appliedReturnCreditLines.has(line.orderLineId)) {
          appliedReturnCreditLines.add(line.orderLineId);
          const disp = dispositions[line.orderLineId];
          if (disp?.disposition === "resellable") {
            returnCreditApplied = catalogItemCost;
          }
          claimRecovered = disp?.claimRecovered ? Math.max(0, round2(disp.claimRecovered)) : 0;
        }
      }

      const appliedItemCost = round2(grossItemCostApplied - returnCreditApplied);
      const netProfit = round2(
        line.darazPayout - appliedItemCost - appliedPkgCost + claimRecovered
      );
      const marginPct =
        line.revenue > 0.001 ? round2((netProfit / line.revenue) * 100) : null;

      calcLines.push({
        ...line,
        legType,
        matchedSku,
        variationCombo: product?.variationCombo || "",
        grossSalesRevenue,
        refundRevenue,
        catalogItemCost,
        catalogPkgCost,
        grossItemCostApplied: round2(grossItemCostApplied),
        returnCreditApplied: round2(returnCreditApplied),
        appliedItemCost,
        appliedPkgCost: round2(appliedPkgCost),
        claimRecovered,
        netProfit,
        marginPct,
      });
    }
  }

  // Roll up by Order Number
  const orderMap = new Map<string, CalculatedOrder>();
  for (const l of calcLines) {
    if (!orderMap.has(l.orderNumber)) {
      orderMap.set(l.orderNumber, {
        orderNumber: l.orderNumber,
        orderCreationDate: l.orderCreationDate,
        statementNumbers: [],
        lines: [],
        saleCount: 0,
        returnCount: 0,
        returnAdjustmentCount: 0,
        cancelCount: 0,
        revenue: 0,
        darazFeesTotal: 0,
        darazPayout: 0,
        appliedItemCost: 0,
        appliedPkgCost: 0,
        claimRecovered: 0,
        netProfit: 0,
        marginPct: null,
      });
    }
    const o = orderMap.get(l.orderNumber)!;
    o.lines.push(l);
    if (!o.statementNumbers.includes(l.statementNumber)) {
      o.statementNumbers.push(l.statementNumber);
    }
    if (l.legType === "sale") {
      o.saleCount += 1;
    } else if (l.legType === "sale_and_return") {
      o.saleCount += 1;
      o.returnCount += 1;
    } else if (l.legType === "return") {
      o.returnCount += 1;
    } else if (l.legType === "return_adjustment") {
      o.returnAdjustmentCount += 1;
    } else {
      o.cancelCount += 1;
    }

    o.revenue = round2(o.revenue + l.revenue);
    o.darazFeesTotal = round2(
      o.darazFeesTotal +
        l.netShipping +
        l.platformFees +
        l.promoFees +
        l.taxWithheld +
        l.penalties +
        l.otherFees
    );
    o.darazPayout = round2(o.darazPayout + l.darazPayout);
    o.appliedItemCost = round2(o.appliedItemCost + l.appliedItemCost);
    o.appliedPkgCost = round2(o.appliedPkgCost + l.appliedPkgCost);
    o.claimRecovered = round2(o.claimRecovered + l.claimRecovered);
    o.netProfit = round2(o.netProfit + l.netProfit);
  }
  const orders = Array.from(orderMap.values()).map((o) => ({
    ...o,
    marginPct: o.revenue > 0.001 ? round2((o.netProfit / o.revenue) * 100) : null,
  }));

  // Roll up by Seller SKU
  const skuMap = new Map<string, CalculatedSkuRow>();
  for (const l of calcLines) {
    const key = l.sellerSku || l.lazadaSku || "UNKNOWN";
    if (!skuMap.has(key)) {
      skuMap.set(key, {
        sellerSku: key,
        shopSku: l.lazadaSku,
        productName: l.productName,
        variationCombo: l.variationCombo,
        matchedSku: l.matchedSku,
        unitCostPrice: l.catalogItemCost,
        unitPackagingCost: l.catalogPkgCost,
        saleUnits: 0,
        returnUnits: 0,
        returnAdjustmentUnits: 0,
        cancelUnits: 0,
        minSellPrice: null,
        maxSellPrice: null,
        revenue: 0,
        darazPayout: 0,
        appliedItemCost: 0,
        appliedPkgCost: 0,
        claimsRecovered: 0,
        netProfit: 0,
        profitPerSaleUnit: null,
        marginPct: null,
      });
    }
    const s = skuMap.get(key)!;
    if (l.legType === "sale" || l.legType === "sale_and_return") {
      s.saleUnits += 1;
      const sellPrice = l.grossSalesRevenue > 0.001 ? l.grossSalesRevenue : l.revenue;
      if (sellPrice > 0.001) {
        s.minSellPrice = s.minSellPrice === null ? sellPrice : Math.min(s.minSellPrice, sellPrice);
        s.maxSellPrice = s.maxSellPrice === null ? sellPrice : Math.max(s.maxSellPrice, sellPrice);
      }
      if (l.legType === "sale_and_return") s.returnUnits += 1;
    } else if (l.legType === "return") {
      s.returnUnits += 1;
    } else if (l.legType === "return_adjustment") {
      s.returnAdjustmentUnits += 1;
    } else {
      s.cancelUnits += 1;
    }
    s.revenue = round2(s.revenue + l.revenue);
    s.darazPayout = round2(s.darazPayout + l.darazPayout);
    s.appliedItemCost = round2(s.appliedItemCost + l.appliedItemCost);
    s.appliedPkgCost = round2(s.appliedPkgCost + l.appliedPkgCost);
    s.claimsRecovered = round2(s.claimsRecovered + l.claimRecovered);
    s.netProfit = round2(s.netProfit + l.netProfit);
  }

  const skus = Array.from(skuMap.values())
    .map((s) => ({
      ...s,
      profitPerSaleUnit: s.saleUnits > 0 ? round2(s.netProfit / s.saleUnits) : null,
      marginPct: s.revenue > 0.001 ? round2((s.netProfit / s.revenue) * 100) : null,
    }))
    .sort((a, b) => b.netProfit - a.netProfit);

  // Grand Statement Totals
  let grossSalesRevenue = 0;
  let refundRevenue = 0;
  let revenue = 0;
  let netShipping = 0;
  let platformFees = 0;
  let promoFees = 0;
  let incomeTaxWht = 0;
  let salesTaxWht = 0;
  let taxWithheld = 0;
  let penalties = 0;
  let otherFees = 0;
  let darazPayout = 0;
  let grossItemCost = 0;
  let returnInventoryCredit = 0;
  let totalPkgCost = 0;
  let claimsRecovered = 0;
  let saleUnits = 0;
  let returnUnits = 0;
  let returnAdjustmentUnits = 0;
  let cancelUnits = 0;
  const canceledOrderNumbers = new Set<string>();

  for (const l of calcLines) {
    grossSalesRevenue = round2(grossSalesRevenue + l.grossSalesRevenue);
    refundRevenue = round2(refundRevenue + l.refundRevenue);
    revenue = round2(revenue + l.revenue);
    netShipping = round2(netShipping + l.netShipping);
    platformFees = round2(platformFees + l.platformFees);
    promoFees = round2(promoFees + l.promoFees);
    incomeTaxWht = round2(incomeTaxWht + l.incomeTaxWht);
    salesTaxWht = round2(salesTaxWht + l.salesTaxWht);
    taxWithheld = round2(taxWithheld + l.taxWithheld);
    penalties = round2(penalties + l.penalties);
    otherFees = round2(otherFees + l.otherFees);
    darazPayout = round2(darazPayout + l.darazPayout);
    grossItemCost = round2(grossItemCost + l.grossItemCostApplied);
    returnInventoryCredit = round2(returnInventoryCredit + l.returnCreditApplied);
    totalPkgCost = round2(totalPkgCost + l.appliedPkgCost);
    claimsRecovered = round2(claimsRecovered + l.claimRecovered);

    if (l.legType === "sale") {
      saleUnits += 1;
    } else if (l.legType === "sale_and_return") {
      saleUnits += 1;
      returnUnits += 1;
    } else if (l.legType === "return") {
      returnUnits += 1;
    } else if (l.legType === "return_adjustment") {
      returnAdjustmentUnits += 1;
    } else {
      cancelUnits += 1;
      canceledOrderNumbers.add(l.orderNumber);
    }
  }

  darazPayout = round2(darazPayout + overheadTotal);
  const netItemCost = round2(grossItemCost - returnInventoryCredit);
  const netProfit = round2(darazPayout - netItemCost - totalPkgCost + claimsRecovered);
  // Tax-filer adjusted profit adds back Income Tax Withholding (which is an adjustable tax credit)
  const netProfitFilerAdjusted = round2(netProfit - incomeTaxWht);
  // ROI uses net product outlay (consistent with Item + Packaging Cost card after inventory credits)
  const netOutlay = round2(netItemCost + totalPkgCost);
  const marginPct = revenue > 0.001 ? round2((netProfit / revenue) * 100) : null;
  const roiPct = netOutlay > 0.001 ? round2((netProfit / netOutlay) * 100) : null;

  const statementWarnings = detectStatementWarnings(statements, calcLines);

  return {
    orderCount: orders.length,
    lineCount: calcLines.length,
    saleUnits,
    returnUnits,
    netUnits: Math.max(0, saleUnits - returnUnits),
    returnAdjustmentUnits,
    cancelUnits,
    canceledOrderCount: canceledOrderNumbers.size,
    unmatchedSkuCount: unmatchedMap.size,
    unmatchedSkus: Array.from(unmatchedMap.values()),
    grossSalesRevenue,
    refundRevenue,
    revenue,
    netShipping,
    platformFees,
    promoFees,
    incomeTaxWht,
    salesTaxWht,
    taxWithheld,
    penalties,
    otherFees,
    overheadTotal,
    darazPayout,
    releasedPayout: round2(releasedPayout),
    pendingPayout: round2(pendingPayout),
    totalItemCost: grossItemCost,
    totalPkgCost,
    returnInventoryCredit,
    claimsRecovered,
    netProfit,
    netProfitFilerAdjusted,
    marginPct,
    roiPct,
    lines: calcLines,
    orders,
    skus,
    statementWarnings,
  };
}

/**
 * Inspects parsed statements and calculated lines for any unhandled Daraz fee names,
 * schema renames, separate WHT amounts, unknown release statuses, or unparseable date periods.
 * Ensures the app fails loud instead of silently miscalculating if Daraz changes its CSV format.
 */
export function detectStatementWarnings(
  statements: ImportedStatement[],
  calcLines: CalculatedLine[]
): StatementHealthWarning[] {
  const warnings: StatementHealthWarning[] = [];

  // 1. CRITICAL: Delivered or platform-fee-bearing lines with positive payout/otherFees but Rs 0 recognized revenue
  // (Instant alarm if Daraz renames "Product Price Paid by Buyer" to an unrecognized label!)
  const suspiciousRevLines: CalculatedLine[] = [];
  for (const l of calcLines) {
    if (l.grossSalesRevenue > 0.001 || l.refundRevenue < -0.001) continue;
    const statusLower = (l.orderStatus || "").toLowerCase();
    const isDeliveredPositive = statusLower.includes("deliver") && l.darazPayout > 0.01;
    const hasPositiveOtherWithPlatformFees = l.otherFees > 0.01 && l.platformFees < -0.01;
    if (isDeliveredPositive || hasPositiveOtherWithPlatformFees) {
      suspiciousRevLines.push(l);
    }
  }
  if (suspiciousRevLines.length > 0) {
    const totalSusPayout = round2(suspiciousRevLines.reduce((s, l) => s + l.darazPayout, 0));
    const suspectFeeNames = new Set<string>();
    for (const l of suspiciousRevLines) {
      for (const f of l.fees) {
        if (f.bucket === "otherFees" && f.amountIncTax > 0) {
          suspectFeeNames.add(f.feeName);
        }
      }
    }
    const examples =
      suspectFeeNames.size > 0
        ? Array.from(suspectFeeNames).slice(0, 6)
        : suspiciousRevLines.slice(0, 5).map((l) => `Order #${l.orderNumber} (${fmtSignedPkr(l.darazPayout)})`);

    warnings.push({
      type: "unrecognized_revenue_schema",
      severity: "critical",
      title: `${suspiciousRevLines.length} Delivered Order${suspiciousRevLines.length === 1 ? "" : "s"} Missing Recognized Product Revenue`,
      impact:
        "Profit is likely OVERSTATED — Daraz may have renamed its product-price fee label, so item & packaging cost could not be applied to these orders.",
      affectedCount: suspiciousRevLines.length,
      amountImpact: totalSusPayout,
      examples,
    });
  }

  // 2. CRITICAL: Separate WHT Amount populated while WHT included in Amount != YES
  let sepWhtRows = 0;
  let sepWhtTotal = 0;
  const sepWhtStmts: string[] = [];
  for (const s of statements) {
    if ((s.separateWhtRowCount ?? 0) > 0) {
      sepWhtRows += s.separateWhtRowCount ?? 0;
      sepWhtTotal = round2(sepWhtTotal + (s.separateWhtTotal ?? 0));
      sepWhtStmts.push(`${s.statementNumber} (${s.separateWhtRowCount} rows)`);
    }
  }
  if (sepWhtRows > 0) {
    warnings.push({
      type: "separate_wht_amount",
      severity: "critical",
      title: `Separate WHT Amount Found on ${sepWhtRows} Row${sepWhtRows === 1 ? "" : "s"}`,
      impact:
        "Daraz populated 'WHT Amount' separately with 'WHT included in Amount = NO'. Verify whether this tax was deducted outside Amount(Include Tax).",
      affectedCount: sepWhtRows,
      amountImpact: sepWhtTotal,
      examples: sepWhtStmts.slice(0, 6),
    });
  }

  // 3. WARNING: Any unrecognized fee names that landed in otherFees
  const unknownFeeMap = new Map<string, { count: number; total: number }>();
  for (const l of calcLines) {
    for (const f of l.fees) {
      if (f.bucket === "otherFees") {
        const prev = unknownFeeMap.get(f.feeName) || { count: 0, total: 0 };
        prev.count += 1;
        prev.total = round2(prev.total + f.amountIncTax);
        unknownFeeMap.set(f.feeName, prev);
      }
    }
  }
  if (unknownFeeMap.size > 0) {
    let totalOther = 0;
    let totalRows = 0;
    const examples: string[] = [];
    for (const [name, info] of Array.from(unknownFeeMap.entries()).sort(
      (a, b) => Math.abs(b[1].total) - Math.abs(a[1].total)
    )) {
      totalOther = round2(totalOther + info.total);
      totalRows += info.count;
      examples.push(`${name} (${info.count}×, ${fmtSignedPkr(info.total)})`);
    }
    warnings.push({
      type: "unclassified_fee_names",
      severity: "warning",
      title: `${unknownFeeMap.size} Unrecognized Daraz Fee Label${unknownFeeMap.size === 1 ? "" : "s"} (${totalRows} row${totalRows === 1 ? "" : "s"})`,
      impact:
        "Daraz Payout and Final Net Profit ARE still exact (included in 'Other Daraz Fees'), unless one of these is actually a renamed product price or income-tax credit.",
      affectedCount: totalRows,
      amountImpact: totalOther,
      examples: examples.slice(0, 8),
    });
  }

  // 4. INFO: Unknown Release Status strings
  const unknownStatuses = new Set<string>();
  for (const s of statements) {
    for (const st of s.unknownReleaseStatuses || []) {
      unknownStatuses.add(st);
    }
  }
  if (unknownStatuses.size > 0) {
    warnings.push({
      type: "unknown_release_status",
      severity: "info",
      title: `${unknownStatuses.size} Unrecognized Release Status Value${unknownStatuses.size === 1 ? "" : "s"}`,
      impact:
        "Final Net Profit is unaffected — these rows defaulted to Released in the Released vs. Pending payout split.",
      affectedCount: unknownStatuses.size,
      amountImpact: null,
      examples: Array.from(unknownStatuses).slice(0, 6),
    });
  }

  // 5. INFO: Unparseable Statement Period date format (Month filter fallback)
  const badPeriods: string[] = [];
  for (const s of statements) {
    if (s.statementPeriod && !getStatementMonthKey(s.statementPeriod)) {
      badPeriods.push(`${s.statementNumber}: "${s.statementPeriod}"`);
    }
  }
  if (badPeriods.length > 0) {
    warnings.push({
      type: "unparseable_statement_period",
      severity: "info",
      title: `${badPeriods.length} Statement Period${badPeriods.length === 1 ? "" : "s"} Could Not Be Grouped by Month`,
      impact:
        "Final Net Profit is unaffected — only the Month filter bar cannot group these unrecognized date formats.",
      affectedCount: badPeriods.length,
      amountImpact: null,
      examples: badPeriods.slice(0, 6),
    });
  }

  return warnings;
}

/**
 * Audits the uploaded Product Catalog for common spreadsheet errors:
 * - Zero / missing Cost Price or Packaging Cost
 * - Suspicious +1 drag-fill sequences across variants of the same product (e.g., 100, 101, 102 or 25, 26, 27)
 */
export function detectCatalogWarnings(products: ProductSku[]): CatalogWarning[] {
  const warnings: CatalogWarning[] = [];

  for (const p of products) {
    if (p.costPrice <= 0) {
      warnings.push({
        sellerSku: p.sellerSku,
        productName: p.productName,
        variationCombo: p.variationCombo,
        type: "missing_cost",
        message: "Cost Price is 0 — profit will be overstated until filled.",
      });
    }
    if (p.packagingCost <= 0) {
      warnings.push({
        sellerSku: p.sellerSku,
        productName: p.productName,
        variationCombo: p.variationCombo,
        type: "missing_pkg",
        message: "Packaging Cost is 0 — check if blank in your product sheet.",
      });
    }
  }

  // Group siblings by product prefix (before first hyphen in SellerSKU) to catch Excel drag-fill (+1) bugs
  const groups = new Map<string, ProductSku[]>();
  for (const p of products) {
    const prefix = p.sellerSku.split("-")[0];
    if (!prefix) continue;
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix)!.push(p);
  }

  for (const siblings of groups.values()) {
    if (siblings.length < 3) continue;
    const checkSeq = (field: "costPrice" | "packagingCost", warnType: "sequential_cost" | "sequential_pkg") => {
      const vals = siblings.map((s) => s[field]).filter((v) => v > 0);
      if (vals.length < 3) return;
      const sorted = Array.from(new Set(vals)).sort((a, b) => a - b);
      if (sorted.length < 3) return;
      let run = 1;
      for (let i = 1; i < sorted.length; i++) {
        if (Math.abs(sorted[i] - sorted[i - 1] - 1) < 0.001) {
          run += 1;
          if (run >= 3) {
            warnings.push({
              sellerSku: siblings[0].sellerSku,
              productName: siblings[0].productName,
              variationCombo: `${siblings.length} variants`,
              type: warnType,
              message:
                warnType === "sequential_cost"
                  ? `Cost Prices step by +1 (${sorted.slice(i - 2, i + 1).join(", ")}) — check for Excel drag-fill.`
                  : `Packaging Costs step by +1 (${sorted.slice(i - 2, i + 1).join(", ")}) — check for Excel drag-fill.`,
            });
            return;
          }
        } else {
          run = 1;
        }
      }
    };
    checkSeq("costPrice", "sequential_cost");
    checkSeq("packagingCost", "sequential_pkg");
  }

  return warnings;
}

/**
 * Exports a clean multi-sheet Excel (.xlsx) workbook with Summary, By SKU, Item Detail, and Order Rollup.
 */
export function exportProfitWorkbook(summary: ProfitSummary, reportName: string): void {
  const wb = XLSX.utils.book_new();

  const summarySheetRows = [
    ["Category", "Total (PKR)", "% of Revenue"],
    ["Gross Product Sales", summary.grossSalesRevenue, pctStr(summary.grossSalesRevenue, summary.revenue)],
    ["Less: Product Refunds", summary.refundRevenue, pctStr(summary.refundRevenue, summary.revenue)],
    ["Net Product Revenue", summary.revenue, summary.revenue > 0 ? "100.0%" : "—"],
    ["Net Shipping", summary.netShipping, pctStr(summary.netShipping, summary.revenue)],
    ["Platform Fees", summary.platformFees, pctStr(summary.platformFees, summary.revenue)],
    ["Promo / Marketing", summary.promoFees, pctStr(summary.promoFees, summary.revenue)],
    ["Taxes Withheld (WHT)", summary.taxWithheld, pctStr(summary.taxWithheld, summary.revenue)],
    ["Fulfillment Penalties", summary.penalties, pctStr(summary.penalties, summary.revenue)],
    ["Other Fees", summary.otherFees, pctStr(summary.otherFees, summary.revenue)],
    ["Store Overhead (Unlinked)", summary.overheadTotal, pctStr(summary.overheadTotal, summary.revenue)],
    ["Daraz Net Payout", summary.darazPayout, pctStr(summary.darazPayout, summary.revenue)],
    ["  ↳ Released to Bank", summary.releasedPayout, pctStr(summary.releasedPayout, summary.revenue)],
    ["  ↳ Ready to Release (Pending)", summary.pendingPayout, pctStr(summary.pendingPayout, summary.revenue)],
    ["Less: Total Item Cost (COGS)", -summary.totalItemCost, pctStr(-summary.totalItemCost, summary.revenue)],
    ["Less: Total Packaging Cost", -summary.totalPkgCost, pctStr(-summary.totalPkgCost, summary.revenue)],
    ["Add: Resellable Return Inventory Credit", summary.returnInventoryCredit, pctStr(summary.returnInventoryCredit, summary.revenue)],
    ["Add: Claims Recovered", summary.claimsRecovered, pctStr(summary.claimsRecovered, summary.revenue)],
    ["FINAL NET PROFIT", summary.netProfit, pctStr(summary.netProfit, summary.revenue)],
    ["ROI on Net Product Cost", summary.roiPct !== null ? `${summary.roiPct.toFixed(2)}%` : "—", ""],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summarySheetRows), "P&L Summary");

  const skuRows = summary.skus.map((s) => ({
    "Seller SKU": s.sellerSku,
    "Shop SKU": s.shopSku,
    Product: s.productName,
    Variation: s.variationCombo,
    "Sale Qty": s.saleUnits,
    "Return Qty": s.returnUnits,
    "Cancel Qty": s.cancelUnits,
    "Unit Item Cost": s.unitCostPrice,
    "Unit Pkg Cost": s.unitPackagingCost,
    Revenue: s.revenue,
    "Daraz Payout": s.darazPayout,
    "Applied Item Cost": s.appliedItemCost,
    "Applied Pkg Cost": s.appliedPkgCost,
    "Claims Recovered": s.claimsRecovered,
    "Net Profit": s.netProfit,
    "Margin %": s.marginPct ?? "",
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(skuRows), "By Product SKU");

  const itemRows = summary.lines.map((l) => ({
    Statement: l.statementNumber,
    "Order Number": l.orderNumber,
    "Order Line ID": l.orderLineId,
    "Order Date": l.orderCreationDate,
    Status: l.orderStatus,
    "Leg Type": l.legType,
    "Seller SKU": l.sellerSku,
    Variation: l.variationCombo,
    Product: l.productName,
    Revenue: l.revenue,
    "Net Shipping": l.netShipping,
    "Platform Fees": l.platformFees,
    "Promo Fees": l.promoFees,
    "Taxes Withheld": l.taxWithheld,
    Penalties: l.penalties,
    "Other Fees": l.otherFees,
    "Daraz Payout": l.darazPayout,
    "Item Cost": l.appliedItemCost,
    "Packaging Cost": l.appliedPkgCost,
    "Claim Recovered": l.claimRecovered,
    "Net Profit": l.netProfit,
    "Margin %": l.marginPct ?? "",
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(itemRows), "Order Item Detail");

  const orderRows = summary.orders.map((o) => ({
    "Order Number": o.orderNumber,
    "Order Date": o.orderCreationDate,
    Statements: o.statementNumbers.join(", "),
    "Sale Items": o.saleCount,
    "Return Items": o.returnCount,
    "Cancel Items": o.cancelCount,
    Revenue: o.revenue,
    "Daraz Net Fees": o.darazFeesTotal,
    "Daraz Payout": o.darazPayout,
    "Items Cost": o.appliedItemCost,
    "Packaging Cost": o.appliedPkgCost,
    "Order Net Profit": o.netProfit,
    "Margin %": o.marginPct ?? "",
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(orderRows), "By Order");

  const safeName = reportName.replace(/[^a-zA-Z0-9_-]+/g, "_");
  XLSX.writeFile(wb, `daraz_profit_${safeName}.xlsx`);
}

function pctStr(val: number, rev: number): string {
  if (rev <= 0.001) return "—";
  return `${((val / rev) * 100).toFixed(1)}%`;
}
