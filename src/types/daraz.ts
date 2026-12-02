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
  releaseStatus?: string;
  releaseDate?: string;
  sellerSku: string;
  lazadaSku: string;
  productName: string;
  /** Net revenue (grossSalesRevenue + refundRevenue) */
  revenue: number;
  /** Positive product price paid by buyer (preserved even when refunded in the same statement) */
  grossSalesRevenue?: number;
  /** Negative product price refunded to buyer (preserved even when sold in the same statement) */
  refundRevenue?: number;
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
  releaseStatus?: string;
  releaseDate?: string;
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
  releasedPayout?: number;
  pendingPayout?: number;
  /** Rows where WHT Amount != 0 while WHT included in Amount != YES */
  separateWhtRowCount?: number;
  separateWhtTotal?: number;
  /** Non-empty Release Status strings not recognized as Released or Pending */
  unknownReleaseStatuses?: string[];
}

export type ReturnDispositionType = "damaged" | "resellable";

export interface ReturnDisposition {
  orderLineId: string;
  disposition: ReturnDispositionType;
  claimRecovered: number;
  notes: string;
}

export type TransactionLegType =
  | "sale"
  | "return"
  | "sale_and_return"
  | "return_adjustment"
  | "cancel_or_penalty";

export interface CalculatedLine extends StatementOrderLine {
  legType: TransactionLegType;
  matchedSku: boolean;
  variationCombo: string;
  grossSalesRevenue: number;
  refundRevenue: number;
  catalogItemCost: number;
  catalogPkgCost: number;
  /** Gross outbound item cost incurred on this leg (positive on sale / sale_and_return) */
  grossItemCostApplied: number;
  /** Inventory credit restored on this leg when return is marked resellable */
  returnCreditApplied: number;
  /** Net item cost = grossItemCostApplied - returnCreditApplied (negative on cross-week resellable return) */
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
  returnAdjustmentCount: number;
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
  returnAdjustmentUnits: number;
  cancelUnits: number;
  minSellPrice: number | null;
  maxSellPrice: number | null;
  revenue: number;
  darazPayout: number;
  appliedItemCost: number;
  appliedPkgCost: number;
  claimsRecovered: number;
  netProfit: number;
  profitPerSaleUnit: number | null;
  marginPct: number | null;
}

export interface ProfitSummary {
  orderCount: number;
  lineCount: number;
  saleUnits: number;
  returnUnits: number;
  netUnits: number;
  returnAdjustmentUnits: number;
  cancelUnits: number;
  canceledOrderCount: number;
  unmatchedSkuCount: number;
  unmatchedSkus: { sellerSku: string; lazadaSku: string; productName: string; units: number }[];
  grossSalesRevenue: number;
  refundRevenue: number;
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
  releasedPayout: number;
  pendingPayout: number;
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
  statementWarnings: StatementHealthWarning[];
}

export type StatementWarningSeverity = "critical" | "warning" | "info";

export type StatementWarningType =
  | "unrecognized_revenue_schema"
  | "separate_wht_amount"
  | "unclassified_fee_names"
  | "unknown_release_status"
  | "unparseable_statement_period";

export interface StatementHealthWarning {
  type: StatementWarningType;
  severity: StatementWarningSeverity;
  title: string;
  impact: string;
  affectedCount: number;
  amountImpact: number | null;
  examples: string[];
}

export interface CatalogWarning {
  sellerSku: string;
  productName: string;
  variationCombo: string;
  type: "missing_cost" | "missing_pkg" | "sequential_cost" | "sequential_pkg";
  message: string;
}
