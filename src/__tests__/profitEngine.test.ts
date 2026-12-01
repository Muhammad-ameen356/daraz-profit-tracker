import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  classifyFeeName,
  parseDarazStatementCsv,
  parseProductRecords,
  repairWorksheetRange,
} from "../lib/csvParser";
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
    expect(classifyFeeName("Income Tax Withholding")).toBe("taxWithheld");
    expect(classifyFeeName("Sales Tax Withholding")).toBe("taxWithheld");
    expect(classifyFeeName("Order Cancellation Penalty")).toBe("penalties");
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
