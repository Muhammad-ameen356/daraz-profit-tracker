export type FeeBucket =
  | "revenue"
  | "netShipping"
  | "platformFees"
  | "promoFees"
  | "taxWithheld"
  | "penalties"
  | "otherFees";

export interface ProductSku {
  sellerSku: string;
  shopSku: string;
  productName: string;
  variationCombo: string;
  costPrice: number;
  packagingCost: number;
  listPrice: number;
  status: string;
}

export interface RawFeeEntry {
  feeName: string;
  bucket: FeeBucket;
  amountIncTax: number;
  vatAmount: number;
  transactionDate: string;
  comment: string;
}

export interface StatementOrderLine {
  statementNumber: string;
  statementPeriod: string;
  orderNumber: string;
  orderLineId: string;
  orderCreationDate: string;
  transactionDate: string;
  orderStatus: string;
  sellerSku: string;
  lazadaSku: string;
  productName: string;
  revenue: number;
  netShipping: number;
  platformFees: number;
  promoFees: number;
  incomeTaxWht: number;
  salesTaxWht: number;
  taxWithheld: number;
  penalties: number;
  otherFees: number;
  darazPayout: number;
  fees: RawFeeEntry[];
}

export interface OverheadEntry {
  statementNumber: string;
  transactionDate: string;
  feeName: string;
  amountIncTax: number;
  vatAmount: number;
  comment: string;
}

export interface ImportedStatement {
  statementNumber: string;
  statementPeriod: string;
  fileName: string;
  rowCount: number;
  importedAt: string;
  lines: StatementOrderLine[];
  overheadEntries: OverheadEntry[];
  overheadTotal: number;
}

export type ReturnDispositionType = "damaged" | "resellable";

export interface ReturnDisposition {
  orderLineId: string;
  disposition: ReturnDispositionType;
  claimRecovered: number;
  notes: string;
}

export type TransactionLegType = "sale" | "return" | "cancel_or_penalty";

export interface CalculatedLine extends StatementOrderLine {
  legType: TransactionLegType;
  matchedSku: boolean;
  variationCombo: string;
  catalogItemCost: number;
  catalogPkgCost: number;
  /** Positive cost subtracted from payout, OR negative (credit) if resellable return */
  appliedItemCost: number;
  appliedPkgCost: number;
  claimRecovered: number;
  netProfit: number;
  marginPct: number | null;
}

export interface CalculatedOrder {
  orderNumber: string;
  orderCreationDate: string;
  statementNumbers: string[];
  lines: CalculatedLine[];
  saleCount: number;
  returnCount: number;
  cancelCount: number;
  revenue: number;
  darazFeesTotal: number;
  darazPayout: number;
  appliedItemCost: number;
  appliedPkgCost: number;
  claimRecovered: number;
  netProfit: number;
  marginPct: number | null;
}

export interface CalculatedSkuRow {
  sellerSku: string;
  shopSku: string;
  productName: string;
  variationCombo: string;
  matchedSku: boolean;
  unitCostPrice: number;
  unitPackagingCost: number;
  saleUnits: number;
  returnUnits: number;
  cancelUnits: number;
  minSellPrice: number | null;
  maxSellPrice: number | null;
  revenue: number;
  darazPayout: number;
  appliedItemCost: number;
  appliedPkgCost: number;
  netProfit: number;
  profitPerSaleUnit: number | null;
  marginPct: number | null;
}

export interface ProfitSummary {
  orderCount: number;
  lineCount: number;
  saleUnits: number;
  returnUnits: number;
  cancelUnits: number;
  unmatchedSkuCount: number;
  unmatchedSkus: { sellerSku: string; lazadaSku: string; productName: string; units: number }[];
  revenue: number;
  netShipping: number;
  platformFees: number;
  promoFees: number;
  incomeTaxWht: number;
  salesTaxWht: number;
  taxWithheld: number;
  penalties: number;
  otherFees: number;
  overheadTotal: number;
  darazPayout: number;
  totalItemCost: number;
  totalPkgCost: number;
  returnInventoryCredit: number;
  claimsRecovered: number;
  netProfit: number;
  netProfitFilerAdjusted: number;
  marginPct: number | null;
  roiPct: number | null;
  lines: CalculatedLine[];
  orders: CalculatedOrder[];
  skus: CalculatedSkuRow[];
}

export interface CatalogWarning {
  sellerSku: string;
  productName: string;
  variationCombo: string;
  type: "missing_cost" | "missing_pkg" | "sequential_cost" | "sequential_pkg";
  message: string;
}
