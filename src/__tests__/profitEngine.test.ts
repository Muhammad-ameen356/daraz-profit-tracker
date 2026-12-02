import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  classifyFeeName,
  parseDarazStatementCsv,
  parseProductRecords,
  repairWorksheetRange,
} from "../lib/csvParser";
import { formatMonthKey, getStatementMonthKey } from "../lib/format";
import { calculateProfit, detectCatalogWarnings } from "../lib/profitEngine";
import type { ProductSku, ReturnDisposition } from "../types/daraz";

const SAMPLE_PRODUCTS: ProductSku[] = [
  {
    sellerSku: "CASE-BLK",
    shopSku: "1001_PK-2001",
    productName: "Matte Phone Case, Slim Edition",
    variationCombo: "Black",
    costPrice: 200,
    packagingCost: 40,
    listPrice: 600,
    status: "active",
  },
  {
    sellerSku: "BUDS-PRO",
    shopSku: "1002_PK-2002",
    productName: "Wireless Earbuds Pro",
    variationCombo: "White",
    costPrice: 700,
    packagingCost: 120,
    listPrice: 1699,
    status: "active",
  },
];

describe("classifyFeeName", () => {
  it("classifies known Daraz fee names case-insensitively and separates Free Shipping Max from shipping", () => {
    expect(classifyFeeName("Product Price Paid by Buyer")).toBe("revenue");
    expect(classifyFeeName("Reversal of Product Price")).toBe("revenue");
    expect(classifyFeeName("Shipping Fee")).toBe("netShipping");
    expect(classifyFeeName("Shipping Fee Paid by Buyer")).toBe("netShipping");
    expect(classifyFeeName("Free Shipping Max Fee")).toBe("platformFees");
    expect(classifyFeeName("Reversal of DARAZ Coins Discount")).toBe("promoFees");
    expect(classifyFeeName("Sponsored Affiliate Commission")).toBe("promoFees");
    expect(classifyFeeName("Daraz Marketing Solutions")).toBe("promoFees");
    expect(classifyFeeName("Shipping Fee Subsidy")).toBe("netShipping");
    expect(classifyFeeName("Income Tax Withholding")).toBe("taxWithheld");
    expect(classifyFeeName("Sales Tax Withholding")).toBe("taxWithheld");
    expect(classifyFeeName("Order Cancellation Penalty")).toBe("penalties");
    expect(classifyFeeName("Claims for Incorrect Penalties Charged")).toBe("penalties");
    expect(classifyFeeName("Brand New 2027 Daraz Adjustment")).toBe("otherFees");
  });
});

describe("parseDarazStatementCsv", () => {
  it("parses semicolon-delimited UTF-8 BOM statements with mixed delivered + canceled items and overhead", () => {
    const csv = [
      "\uFEFFStatement Period;Statement Number;Transaction Date;Fee Name;Amount(Include Tax);VAT Amount;Order Creation Date;Order Number;Order Line ID;Seller SKU;Lazada SKU;Order Status;Product Name",
      // Order 1001 Line A: Delivered sale (2 units of CASE-BLK in same order -> 2 separate Order Line IDs)
      "01 Nov - 07 Nov;STMT-046;02 Nov 2026;Product Price Paid by Buyer;600.00;0;01 Nov 2026;ORD-1001;LINE-A1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      "01 Nov - 07 Nov;STMT-046;02 Nov 2026;Commission;-90.00;-11.74;01 Nov 2026;ORD-1001;LINE-A1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      "01 Nov - 07 Nov;STMT-046;02 Nov 2026;Payment Fee;-15.00;-1.96;01 Nov 2026;ORD-1001;LINE-A1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      "01 Nov - 07 Nov;STMT-046;02 Nov 2026;Income Tax Withholding;-12.00;0;01 Nov 2026;ORD-1001;LINE-A1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      // Order 1001 Line A2: Second delivered unit in SAME order
      "01 Nov - 07 Nov;STMT-046;02 Nov 2026;Product Price Paid by Buyer;600.00;0;01 Nov 2026;ORD-1001;LINE-A2;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      "01 Nov - 07 Nov;STMT-046;02 Nov 2026;Commission;-90.00;-11.74;01 Nov 2026;ORD-1001;LINE-A2;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      // Order 1001 Line A3: Canceled item in SAME order with -500 penalty
      "01 Nov - 07 Nov;STMT-046;02 Nov 2026;Order Cancellation Penalty;-500.00;0;01 Nov 2026;ORD-1001;LINE-A3;CASE-BLK;1001_PK-2001;Canceled;Matte Phone Case",
      // Store-level overhead (blank Order Number)
      "01 Nov - 07 Nov;STMT-046;03 Nov 2026;Sponsored Search Ads;-100.00;-13.04;;;;;;Store Ads",
    ].join("\n");

    const parsed = parseDarazStatementCsv(csv, "stmt46.csv");
    expect(parsed).toHaveLength(1);
    const stmt = parsed[0];
    expect(stmt.statementNumber).toBe("STMT-046");
    expect(stmt.lines).toHaveLength(3);
    expect(stmt.overheadEntries).toHaveLength(1);
    expect(stmt.overheadTotal).toBe(-100);

    const summary = calculateProfit(parsed, SAMPLE_PRODUCTS, {});
    expect(summary.orderCount).toBe(1);
    expect(summary.saleUnits).toBe(2);
    expect(summary.cancelUnits).toBe(1);
    // Item & Packaging cost applied to 2 delivered items ONLY (NOT the canceled item, NOT once per order)
    expect(summary.totalItemCost).toBe(400);
    expect(summary.totalPkgCost).toBe(80);
    // Daraz payout = (600-90-15-12) + (600-90) + (-500) + (-100 overhead) = 483 + 510 - 500 - 100 = 393
    expect(summary.darazPayout).toBe(393);
    // Final net profit = 393 - 400 - 80 = -87
    expect(summary.netProfit).toBe(-87);
    // Filer adjusted adds back Rs 12 Income Tax WHT => -75
    expect(summary.netProfitFilerAdjusted).toBe(-75);
  });

  it("parses comma-delimited CSVs with quoted commas in product names and handles retroactive Returned status + cross-week return leg", () => {
    // Week 43: Delivered BUDS-PRO, later stamped by Daraz as Order Status = Returned
    const week43Csv = [
      "Statement Period,Statement Number,Transaction Date,Fee Name,Amount(Include Tax),VAT Amount,Order Creation Date,Order Number,Order Line ID,Seller SKU,Lazada SKU,Order Status,Product Name",
      '12 Oct - 18 Oct,STMT-043,15 Oct 2026,Product Price Paid by Buyer,1699.00,0,10 Oct 2026,ORD-2001,LINE-R1,BUDS-PRO,1002_PK-2002,Returned,"Wireless Earbuds, Pro Edition"',
      '12 Oct - 18 Oct,STMT-043,15 Oct 2026,Commission,-250.00,-32.61,10 Oct 2026,ORD-2001,LINE-R1,BUDS-PRO,1002_PK-2002,Returned,"Wireless Earbuds, Pro Edition"',
      '12 Oct - 18 Oct,STMT-043,15 Oct 2026,Handling Fee,-23.00,-3.00,10 Oct 2026,ORD-2001,LINE-R1,BUDS-PRO,1002_PK-2002,Returned,"Wireless Earbuds, Pro Edition"',
    ].join("\n");

    // Week 44: Return leg for same Order Line ID
    const week44Csv = [
      "Statement Period;Statement Number;Transaction Date;Fee Name;Amount(Include Tax);VAT Amount;Order Creation Date;Order Number;Order Line ID;Seller SKU;Lazada SKU;Order Status;Product Name",
      "19 Oct - 25 Oct;STMT-044;22 Oct 2026;Reversal of Product Price;-1699.00;0;10 Oct 2026;ORD-2001;LINE-R1;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds, Pro Edition",
      "19 Oct - 25 Oct;STMT-044;22 Oct 2026;Reversal of Commission;250.00;32.61;10 Oct 2026;ORD-2001;LINE-R1;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds, Pro Edition",
    ].join("\n");

    const stmt43 = parseDarazStatementCsv(week43Csv, "43.csv");
    const stmt44 = parseDarazStatementCsv(week44Csv, "44.csv");

    // Week 43 alone: revenue > 0 => MUST charge Item Cost (700) + Pkg (120) despite Order Status = Returned!
    const sum43 = calculateProfit(stmt43, SAMPLE_PRODUCTS, {});
    expect(sum43.saleUnits).toBe(1);
    expect(sum43.darazPayout).toBe(1426);
    expect(sum43.totalItemCost).toBe(700);
    expect(sum43.totalPkgCost).toBe(120);
    expect(sum43.netProfit).toBe(606);

    // Combined 43 + 44 when item is DAMAGED (default): payout = 1426 - 1449 = -23, lost item 700 + pkg 120 => -843
    const sumCombinedDamaged = calculateProfit([...stmt43, ...stmt44], SAMPLE_PRODUCTS, {});
    expect(sumCombinedDamaged.darazPayout).toBe(-23);
    expect(sumCombinedDamaged.netProfit).toBe(-843);

    // Combined 43 + 44 when item is RESELLABLE: item cost credited back (+700), pkg 120 stays sunk => -23 - 120 = -143
    const resellableDisp: Record<string, ReturnDisposition> = {
      "LINE-R1": {
        orderLineId: "LINE-R1",
        disposition: "resellable",
        claimRecovered: 0,
        notes: "Intact seal",
      },
    };
    const sumCombinedResellable = calculateProfit(
      [...stmt43, ...stmt44],
      SAMPLE_PRODUCTS,
      resellableDisp
    );
    expect(sumCombinedResellable.returnInventoryCredit).toBe(700);
    expect(sumCombinedResellable.netProfit).toBe(-143);

    // Damaged + Rs 500 approved claim recovered => -843 + 500 = -343
    const claimDisp: Record<string, ReturnDisposition> = {
      "LINE-R1": {
        orderLineId: "LINE-R1",
        disposition: "damaged",
        claimRecovered: 500,
        notes: "Daraz claim approved",
      },
    };
    const sumCombinedClaim = calculateProfit([...stmt43, ...stmt44], SAMPLE_PRODUCTS, claimDisp);
    expect(sumCombinedClaim.claimsRecovered).toBe(500);
    expect(sumCombinedClaim.netProfit).toBe(-343);
  });

  it("matches by Shop SKU fallback and reports unmatched sold SKUs", () => {
    const csv = [
      "Statement Number,Fee Name,Amount(Include Tax),Order Number,Order Line ID,Seller SKU,Lazada SKU,Product Name",
      "S1,Product Price Paid by Buyer,500,O1,L1,ALT-SKU,1001_PK-2001,Matched via Shop SKU",
      "S1,Product Price Paid by Buyer,300,O2,L2,UNKNOWN-SKU,9999_PK,Unmatched Product",
    ].join("\n");

    const parsed = parseDarazStatementCsv(csv);
    const summary = calculateProfit(parsed, SAMPLE_PRODUCTS, {});
    expect(summary.unmatchedSkuCount).toBe(1);
    expect(summary.unmatchedSkus[0].sellerSku).toBe("UNKNOWN-SKU");
    // Matched via Shop SKU got CASE-BLK costs (200 + 40); unmatched got 0 + 0
    expect(summary.totalItemCost).toBe(200);
    expect(summary.totalPkgCost).toBe(40);
  });
});

describe("parseProductRecords & detectCatalogWarnings", () => {
  it("parses Daraz native headers and flags missing costs and +1 Excel drag-fill sequences", () => {
    const rows = [
      {
        SellerSKU: "MUG-1",
        "Shop SKU": "10_PK-1",
        "*Product Name(English)": "Ceramic Mug",
        "Variations Combo": "Red",
        "Cost Price": "100",
        "Packaging Cost": "50",
        "*Price": "400",
      },
      {
        SellerSKU: "MUG-2",
        "Shop SKU": "10_PK-2",
        "*Product Name(English)": "Ceramic Mug",
        "Variations Combo": "Blue",
        "Cost Price": "101",
        "Packaging Cost": "51",
        "*Price": "400",
      },
      {
        SellerSKU: "MUG-3",
        "Shop SKU": "10_PK-3",
        "*Product Name(English)": "Ceramic Mug",
        "Variations Combo": "Green",
        "Cost Price": "102",
        "Packaging Cost": "52",
        "*Price": "400",
      },
      {
        SellerSKU: "BLANK-1",
        "Shop SKU": "20_PK-1",
        "*Product Name(English)": "Incomplete Product",
        "Variations Combo": "Default",
        "Cost Price": "",
        "Packaging Cost": "",
        "*Price": "500",
      },
    ];

    const products = parseProductRecords(rows, Object.keys(rows[0]));
    expect(products).toHaveLength(4);

    const warnings = detectCatalogWarnings(products);
    const types = warnings.map((w) => w.type);
    expect(types).toContain("missing_cost");
    expect(types).toContain("missing_pkg");
    expect(types).toContain("sequential_cost");
    expect(types).toContain("sequential_pkg");
  });
});

describe("repairWorksheetRange", () => {
  it("repairs truncated !ref dimension tags emitted by Daraz Excel exports", () => {
    const sheet: XLSX.WorkSheet = {
      "!ref": "A1:A2",
      A1: { t: "s", v: "Statement Number" },
      B1: { t: "s", v: "Fee Name" },
      C1: { t: "s", v: "Amount(Include Tax)" },
      A2: { t: "s", v: "STMT-043" },
      B2: { t: "s", v: "Payment Fee" },
      C2: { t: "n", v: -10.33 },
    };

    repairWorksheetRange(sheet);
    expect(sheet["!ref"]).toBe("A1:C2");
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: "",
      raw: true,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]["Fee Name"]).toBe("Payment Fee");
    expect(rows[0]["Amount(Include Tax)"]).toBe(-10.33);
  });
});

describe("real-world Daraz statement edge cases (from 47-week audit)", () => {
  it("handles same-statement sale + return without dropping item or packaging cost, and tracks delayed return handling fees separately from cancels", () => {
    // Week 09: Same order line sold (+1487) AND refunded (-1487) in the same statement
    const week09 = [
      "Statement Period;Statement Number;Transaction Date;Fee Name;Amount(Include Tax);VAT Amount;Release Status;Release Date;Order Creation Date;Order Number;Order Line ID;Seller SKU;Lazada SKU;Order Status;Product Name",
      "23 Feb 2026 - 01 Mar 2026;STMT-009;24 Feb 2026;Product Price Paid by Buyer;1487.00;0;Released;03 Mar 2026;18 Feb 2026;ORD-9001;LINE-9001;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds Pro",
      "23 Feb 2026 - 01 Mar 2026;STMT-009;27 Feb 2026;Product Price Refunded to Buyer;-1487.00;0;Released;03 Mar 2026;18 Feb 2026;ORD-9001;LINE-9001;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds Pro",
      "23 Feb 2026 - 01 Mar 2026;STMT-009;24 Feb 2026;Shipping Fee Paid by Buyer;245.00;0;Released;03 Mar 2026;18 Feb 2026;ORD-9001;LINE-9001;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds Pro",
      "23 Feb 2026 - 01 Mar 2026;STMT-009;24 Feb 2026;Shipping Fee;-281.75;36.75;Released;03 Mar 2026;18 Feb 2026;ORD-9001;LINE-9001;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds Pro",
      "23 Feb 2026 - 01 Mar 2026;STMT-009;24 Feb 2026;Handling Fee;-23.00;3.00;Released;03 Mar 2026;18 Feb 2026;ORD-9001;LINE-9001;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds Pro",
    ].join("\n");

    // Week 11: Delayed Handling Fee for Return (-23) posted 2 weeks later on the same Order Line ID
    const week11 = [
      "Statement Period;Statement Number;Transaction Date;Fee Name;Amount(Include Tax);VAT Amount;Release Status;Release Date;Order Creation Date;Order Number;Order Line ID;Seller SKU;Lazada SKU;Order Status;Product Name",
      "09 Mar 2026 - 15 Mar 2026;STMT-011;12 Mar 2026;Handling Fee for Return;-23.00;3.00;Released;17 Mar 2026;18 Feb 2026;ORD-9001;LINE-9001;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds Pro",
    ].join("\n");

    const stmts = [...parseDarazStatementCsv(week09, "09.csv"), ...parseDarazStatementCsv(week11, "11.csv")];

    // Default (Damaged): Daraz net = (-36.75 - 23) + (-23) = -82.75; Item 700 + Pkg 120 = 820 => -902.75
    const sumDamaged = calculateProfit(stmts, SAMPLE_PRODUCTS, {});
    expect(sumDamaged.saleUnits).toBe(1);
    expect(sumDamaged.returnUnits).toBe(1);
    expect(sumDamaged.netUnits).toBe(0);
    expect(sumDamaged.returnAdjustmentUnits).toBe(1);
    expect(sumDamaged.cancelUnits).toBe(0);
    expect(sumDamaged.canceledOrderCount).toBe(0);
    expect(sumDamaged.grossSalesRevenue).toBe(1487);
    expect(sumDamaged.refundRevenue).toBe(-1487);
    expect(sumDamaged.revenue).toBe(0);
    expect(sumDamaged.darazPayout).toBe(-82.75);
    expect(sumDamaged.totalItemCost).toBe(700);
    expect(sumDamaged.totalPkgCost).toBe(120);
    expect(sumDamaged.netProfit).toBe(-902.75);
    expect(sumDamaged.lines[0].legType).toBe("sale_and_return");
    expect(sumDamaged.lines[1].legType).toBe("return_adjustment");

    // Resellable: Item 700 credited back, Pkg 120 stays sunk => -82.75 - 120 = -202.75
    const sumResellable = calculateProfit(stmts, SAMPLE_PRODUCTS, {
      "LINE-9001": {
        orderLineId: "LINE-9001",
        disposition: "resellable",
        claimRecovered: 50,
        notes: "Intact box + partial shipping claim",
      },
    });
    expect(sumResellable.totalItemCost).toBe(700);
    expect(sumResellable.returnInventoryCredit).toBe(700);
    expect(sumResellable.totalPkgCost).toBe(120);
    expect(sumResellable.claimsRecovered).toBe(50);
    expect(sumResellable.netProfit).toBe(-152.75);
    expect(sumResellable.skus[0].claimsRecovered).toBe(50);
    expect(sumResellable.skus[0].netProfit).toBe(-152.75);
  });

  it("parses Daraz 'To Release' preamble CSVs with Est Release Amount(Include Tax) and splits Released vs Pending payouts", () => {
    const toReleaseCsv = [
      "\uFEFFDownload at 25 Apr 2026 21:36:44 local time,the total to release amount is PKR 31,508.94",
      '""',
      "Statement Period;Statement Number;Transaction Date;Fee Name;Est Release Amount(Include Tax);VAT Amount;Release Status;Comment;Order Creation Date;Order Number;Order Line ID;Seller SKU;Lazada SKU;WHT Amount;WHT included in Amount;Order Status;Product Name;Short Code",
      "20 Apr 2026 - 26 Apr 2026;STMT-017;25 Apr 2026;Product Price Paid by Buyer;600.00;0;Ready to Release;;23 Apr 2026;ORD-7001;LINE-7001;CASE-BLK;1001_PK-2001;0;NO;Delivered;Matte Phone Case;PK1",
      "20 Apr 2026 - 26 Apr 2026;STMT-017;25 Apr 2026;Commission Fee;-69.30;9.04;Ready to Release;;23 Apr 2026;ORD-7001;LINE-7001;CASE-BLK;1001_PK-2001;0;NO;Delivered;Matte Phone Case;PK1",
    ].join("\n");

    const releasedCsv = [
      "Statement Period;Statement Number;Transaction Date;Fee Name;Amount(Include Tax);VAT Amount;Release Status;Order Number;Order Line ID;Seller SKU;Lazada SKU;Order Status;Product Name",
      "13 Apr 2026 - 19 Apr 2026;STMT-016;15 Apr 2026;Product Price Paid by Buyer;600.00;0;Released;ORD-6001;LINE-6001;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
    ].join("\n");

    const stmts = [
      ...parseDarazStatementCsv(releasedCsv, "16.csv"),
      ...parseDarazStatementCsv(toReleaseCsv, "to_release.csv"),
    ];
    const summary = calculateProfit(stmts, SAMPLE_PRODUCTS, {});
    expect(summary.releasedPayout).toBe(600);
    expect(summary.pendingPayout).toBe(530.7);
    expect(summary.darazPayout).toBe(1130.7);
  });

  it("uses net outlay (after resellable inventory credit) for ROI and supports legacy cached lines without grossSalesRevenue", () => {
    const legacyCsv = [
      "Statement Number;Fee Name;Amount(Include Tax);Order Number;Order Line ID;Seller SKU;Lazada SKU;Order Status;Product Name",
      "S1;Product Price Paid by Buyer;600;O1;L1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      "S1;Product Price Paid by Buyer;1699;O2;L2;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds Pro",
      "S1;Product Price Refunded to Buyer;-1699;O2;L2;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds Pro",
      "S1;Handling Fee;-23;O2;L2;BUDS-PRO;1002_PK-2002;Returned;Wireless Earbuds Pro",
    ].join("\n");

    const parsed = parseDarazStatementCsv(legacyCsv, "legacy.csv");
    // Simulate an older localStorage/Supabase record where grossSalesRevenue / refundRevenue didn't exist yet
    for (const l of parsed[0].lines) {
      delete l.grossSalesRevenue;
      delete l.refundRevenue;
    }

    const summary = calculateProfit(parsed, SAMPLE_PRODUCTS, {
      L2: { orderLineId: "L2", disposition: "resellable", claimRecovered: 0, notes: "" },
    });
    // O1: payout 600, item 200, pkg 40 -> +360
    // O2: payout -23, item 700 - 700 credit = 0, pkg 120 -> -143
    // Total net profit = 217, net outlay = (200 + 700 - 700) + (40 + 120) = 360 => ROI = 60.28%
    expect(summary.netProfit).toBe(217);
    expect(summary.returnInventoryCredit).toBe(700);
    expect(summary.roiPct).toBe(60.28);
  });

  it("extracts sortable month keys from Daraz statement periods in multiple date formats", () => {
    expect(getStatementMonthKey("02 Nov 2026 - 08 Nov 2026")).toBe("2026-11");
    expect(getStatementMonthKey("26 Jan 2026 - 01 Feb 2026")).toBe("2026-01");
    expect(getStatementMonthKey("Nov 02, 2026 - Nov 08, 2026")).toBe("2026-11");
    expect(getStatementMonthKey("2026-11-02 - 2026-11-08")).toBe("2026-11");
    expect(getStatementMonthKey("02/11/2026 - 08/11/2026")).toBe("2026-11");
    expect(formatMonthKey("2026-11")).toBe("Nov 2026");
  });

  it("flags unhandled Daraz fee names, renamed product-price rows, separate WHT amounts, unknown release statuses, and unparseable periods", () => {
    const driftedCsv = [
      "Statement Period;Statement Number;Transaction Date;Fee Name;Amount(Include Tax);VAT Amount;WHT Amount;WHT included in Amount;Release Status;Order Number;Order Line ID;Seller SKU;Lazada SKU;Order Status;Product Name",
      // 1) Daraz renamed Product Price Paid by Buyer -> "Buyer Sale Credit" (unrecognized revenue!)
      "Week 49 of 2026;STMT-DRIFT;01 Dec 2026;Buyer Sale Credit;600.00;0;12.00;NO;Queued For Bank;ORD-D1;LINE-D1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      "Week 49 of 2026;STMT-DRIFT;01 Dec 2026;Commission Fee;-70.00;9.13;0;NO;Queued For Bank;ORD-D1;LINE-D1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      // 2) Brand-new unknown surcharge fee
      "Week 49 of 2026;STMT-DRIFT;01 Dec 2026;2027 Marketplace Infrastructure Fee;-35.00;4.56;0;NO;Queued For Bank;ORD-D1;LINE-D1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
    ].join("\n");

    const parsed = parseDarazStatementCsv(driftedCsv, "drift.csv");
    const summary = calculateProfit(parsed, SAMPLE_PRODUCTS, {});
    const types = summary.statementWarnings.map((w) => w.type);

    // Every single schema-drift condition must fail loud with a clear warning!
    expect(types).toContain("unrecognized_revenue_schema");
    expect(types).toContain("separate_wht_amount");
    expect(types).toContain("unclassified_fee_names");
    expect(types).toContain("unknown_release_status");
    expect(types).toContain("unparseable_statement_period");

    // Payout itself STILL reconciles to the exact paisa (600 - 70 - 35 = 495)
    expect(summary.darazPayout).toBe(495);
    const revWarn = summary.statementWarnings.find((w) => w.type === "unrecognized_revenue_schema")!;
    expect(revWarn.severity).toBe("critical");
    expect(revWarn.examples).toContain("Buyer Sale Credit");
  });

  it("handles expanded aliases (Item Price Credit, WHT - Income / Advance Tax) with zero warnings", () => {
    const aliasCsv = [
      "Statement Period;Statement Number;Transaction Date;Fee Name;Amount(Include Tax);VAT Amount;WHT Amount;WHT included in Amount;Release Status;Order Number;Order Line ID;Seller SKU;Lazada SKU;Order Status;Product Name",
      "02 Dec 2026 - 08 Dec 2026;STMT-ALIAS;03 Dec 2026;Item Price Credit;600.00;0;0;NO;Released;ORD-A1;LINE-A1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
      "02 Dec 2026 - 08 Dec 2026;STMT-ALIAS;03 Dec 2026;Advance Tax 236H;-12.00;0;0;NO;Released;ORD-A1;LINE-A1;CASE-BLK;1001_PK-2001;Delivered;Matte Phone Case",
    ].join("\n");

    const parsed = parseDarazStatementCsv(aliasCsv, "alias.csv");
    const summary = calculateProfit(parsed, SAMPLE_PRODUCTS, {});
    expect(summary.statementWarnings).toHaveLength(0);
    expect(summary.saleUnits).toBe(1);
    expect(summary.totalItemCost).toBe(200);
    expect(summary.totalPkgCost).toBe(40);
    expect(summary.incomeTaxWht).toBe(-12);
    expect(summary.netProfit).toBe(348);
    expect(summary.netProfitFilerAdjusted).toBe(360);
  });
});
