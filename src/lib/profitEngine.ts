import * as XLSX from "xlsx";
import type {
  CalculatedLine,
  CalculatedOrder,
  CalculatedSkuRow,
  CatalogWarning,
  ImportedStatement,
  ProductSku,
  ProfitSummary,
  ReturnDisposition,
  TransactionLegType,
} from "../types/daraz";

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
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
 * 3. Item & Packaging Cost applied strictly on positive sale legs (revenue > 0), NOT by Order Status
 *    (because Daraz retroactively overwrites Order Status to 'Returned' on earlier statements).
 * 4. Cancel-only penalties (revenue == 0) carry 0 Item Cost and 0 Packaging Cost.
 * 5. Return legs (revenue < 0) carry 0 Packaging Cost (sunk on outbound), and either:
 *    - 'resellable': credits back -catalogItemCost (inventory restored)
 *    - 'damaged': 0 item credit (cost remains lost), plus any claimRecovered entered by seller.
 */
export function calculateProfit(
  statements: ImportedStatement[],
  products: ProductSku[],
  dispositions: Record<string, ReturnDisposition>
): ProfitSummary {
  const lookup = buildCatalogLookup(products);
  const calcLines: CalculatedLine[] = [];
  let overheadTotal = 0;

  const unmatchedMap = new Map<
    string,
    { sellerSku: string; lazadaSku: string; productName: string; units: number }
  >();

  for (const stmt of statements) {
    overheadTotal = round2(overheadTotal + (stmt.overheadTotal || 0));

    for (const line of stmt.lines) {
      const product = lookup.find(line.sellerSku, line.lazadaSku);
      const matchedSku = Boolean(product);

      let legType: TransactionLegType = "cancel_or_penalty";
      if (line.revenue > 0.001) legType = "sale";
      else if (line.revenue < -0.001) legType = "return";

      const catalogItemCost = product ? product.costPrice : 0;
      const catalogPkgCost = product ? product.packagingCost : 0;

      if (!matchedSku && legType === "sale") {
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

      let appliedItemCost = 0;
      let appliedPkgCost = 0;
      let claimRecovered = 0;

      if (legType === "sale") {
        appliedItemCost = catalogItemCost;
        appliedPkgCost = catalogPkgCost;
      } else if (legType === "return") {
        const disp = dispositions[line.orderLineId];
        if (disp?.disposition === "resellable") {
          // Stock returned intact -> credit COGS back into inventory (negative cost = reduces cost)
          appliedItemCost = -catalogItemCost;
        }
        claimRecovered = disp?.claimRecovered ? Math.max(0, round2(disp.claimRecovered)) : 0;
      }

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
        catalogItemCost,
        catalogPkgCost,
        appliedItemCost: round2(appliedItemCost),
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
    if (l.legType === "sale") o.saleCount += 1;
    else if (l.legType === "return") o.returnCount += 1;
    else o.cancelCount += 1;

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
        cancelUnits: 0,
        minSellPrice: null,
        maxSellPrice: null,
        revenue: 0,
        darazPayout: 0,
        appliedItemCost: 0,
        appliedPkgCost: 0,
        netProfit: 0,
        profitPerSaleUnit: null,
        marginPct: null,
      });
    }
    const s = skuMap.get(key)!;
    if (l.legType === "sale") {
      s.saleUnits += 1;
      s.minSellPrice = s.minSellPrice === null ? l.revenue : Math.min(s.minSellPrice, l.revenue);
      s.maxSellPrice = s.maxSellPrice === null ? l.revenue : Math.max(s.maxSellPrice, l.revenue);
    } else if (l.legType === "return") {
      s.returnUnits += 1;
    } else {
      s.cancelUnits += 1;
    }
    s.revenue = round2(s.revenue + l.revenue);
    s.darazPayout = round2(s.darazPayout + l.darazPayout);
    s.appliedItemCost = round2(s.appliedItemCost + l.appliedItemCost);
    s.appliedPkgCost = round2(s.appliedPkgCost + l.appliedPkgCost);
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
  let cancelUnits = 0;

  for (const l of calcLines) {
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
    if (l.appliedItemCost > 0) grossItemCost = round2(grossItemCost + l.appliedItemCost);
    if (l.appliedItemCost < 0)
      returnInventoryCredit = round2(returnInventoryCredit + Math.abs(l.appliedItemCost));
    totalPkgCost = round2(totalPkgCost + l.appliedPkgCost);
    claimsRecovered = round2(claimsRecovered + l.claimRecovered);
    if (l.legType === "sale") saleUnits += 1;
    else if (l.legType === "return") returnUnits += 1;
    else cancelUnits += 1;
  }

  darazPayout = round2(darazPayout + overheadTotal);
  const netItemCost = round2(grossItemCost - returnInventoryCredit);
  const netProfit = round2(darazPayout - netItemCost - totalPkgCost + claimsRecovered);
  // Tax-filer adjusted profit adds back Income Tax Withholding (which is an adjustable tax credit)
  const netProfitFilerAdjusted = round2(netProfit - incomeTaxWht);
  const totalOutlay = round2(grossItemCost + totalPkgCost);
  const marginPct = revenue > 0.001 ? round2((netProfit / revenue) * 100) : null;
  const roiPct = totalOutlay > 0.001 ? round2((netProfit / totalOutlay) * 100) : null;

  return {
    orderCount: orders.length,
    lineCount: calcLines.length,
    saleUnits,
    returnUnits,
    cancelUnits,
    unmatchedSkuCount: unmatchedMap.size,
    unmatchedSkus: Array.from(unmatchedMap.values()),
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
  };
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
    ["Product Revenue", summary.revenue, summary.revenue > 0 ? "100.0%" : "—"],
    ["Net Shipping", summary.netShipping, pctStr(summary.netShipping, summary.revenue)],
    ["Platform Fees", summary.platformFees, pctStr(summary.platformFees, summary.revenue)],
    ["Promo / Marketing", summary.promoFees, pctStr(summary.promoFees, summary.revenue)],
    ["Taxes Withheld (WHT)", summary.taxWithheld, pctStr(summary.taxWithheld, summary.revenue)],
    ["Fulfillment Penalties", summary.penalties, pctStr(summary.penalties, summary.revenue)],
    ["Other Fees", summary.otherFees, pctStr(summary.otherFees, summary.revenue)],
    ["Store Overhead (Unlinked)", summary.overheadTotal, pctStr(summary.overheadTotal, summary.revenue)],
    ["Daraz Net Payout", summary.darazPayout, pctStr(summary.darazPayout, summary.revenue)],
    ["Less: Total Item Cost (COGS)", -summary.totalItemCost, pctStr(-summary.totalItemCost, summary.revenue)],
    ["Less: Total Packaging Cost", -summary.totalPkgCost, pctStr(-summary.totalPkgCost, summary.revenue)],
    ["Add: Resellable Return Inventory Credit", summary.returnInventoryCredit, pctStr(summary.returnInventoryCredit, summary.revenue)],
    ["Add: Claims Recovered", summary.claimsRecovered, pctStr(summary.claimsRecovered, summary.revenue)],
    ["FINAL NET PROFIT", summary.netProfit, pctStr(summary.netProfit, summary.revenue)],
    ["ROI on Item+Packaging Cost", summary.roiPct !== null ? `${summary.roiPct.toFixed(2)}%` : "—", ""],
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
