import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Download,
  RotateCcw,
  Search,
  Upload,
} from "lucide-react";
import { fmtPct, fmtPkr, fmtSignedPkr, pctOf } from "../lib/format";
import { exportProfitWorkbook } from "../lib/profitEngine";
import type {
  ImportedStatement,
  ProductSku,
  ProfitSummary,
  TransactionLegType,
} from "../types/daraz";

const PAGE_SIZE = 10;
const LOSS_PREVIEW = 5;

type DetailTab = "sku" | "items" | "orders";
type ItemFilter = "all" | "sale" | "return" | "return_adjustment" | "cancel_or_penalty" | "loss";

interface ProfitDashboardProps {
  summary: ProfitSummary;
  activeStatements: ImportedStatement[];
  allStatementsCount: number;
  productCount: number;
  reportLabel: string;
  onGoToCatalog: () => void;
  onGoToReturns: () => void;
  onQuickAddSku: (sku: ProductSku) => Promise<void>;
  /** Statement dropzone rendered inside onboarding step 2 */
  onboardingUpload?: ReactNode;
}

export function ProfitDashboard({
  summary,
  activeStatements,
  allStatementsCount,
  productCount,
  reportLabel,
  onGoToCatalog,
  onGoToReturns,
  onQuickAddSku,
  onboardingUpload,
}: ProfitDashboardProps) {
  const [detailTab, setDetailTab] = useState<DetailTab>("sku");
  const [itemFilter, setItemFilter] = useState<ItemFilter>("all");
  const [search, setSearch] = useState("");
  const [filerMode, setFilerMode] = useState(false);
  const [expandedLines, setExpandedLines] = useState<Record<string, boolean>>({});
  const [expandedOrders, setExpandedOrders] = useState<Record<string, boolean>>({});
  const [showOverhead, setShowOverhead] = useState(false);

  // Quick-fix draft costs for unmatched SKUs
  const [quickCosts, setQuickCosts] = useState<Record<string, { cost: string; pkg: string }>>({});

  const lossMakingSales = useMemo(
    () => summary.lines.filter((l) => l.legType === "sale" && l.netProfit < -0.005),
    [summary.lines]
  );

  const overheadEntries = useMemo(
    () => activeStatements.flatMap((s) => s.overheadEntries || []),
    [activeStatements]
  );

  const filteredSkus = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return summary.skus;
    return summary.skus.filter(
      (s) =>
        s.sellerSku.toLowerCase().includes(q) ||
        s.productName.toLowerCase().includes(q) ||
        s.variationCombo.toLowerCase().includes(q)
    );
  }, [summary.skus, search]);

  const filteredLines = useMemo(() => {
    const q = search.trim().toLowerCase();
    return summary.lines.filter((l) => {
      if (itemFilter === "loss") {
        if (l.netProfit >= -0.005) return false;
      } else if (itemFilter === "return") {
        if (l.legType !== "return" && l.legType !== "sale_and_return") return false;
      } else if (itemFilter !== "all" && l.legType !== itemFilter) {
        return false;
      }
      if (!q) return true;
      return (
        l.orderNumber.toLowerCase().includes(q) ||
        l.orderLineId.toLowerCase().includes(q) ||
        l.sellerSku.toLowerCase().includes(q) ||
        l.productName.toLowerCase().includes(q) ||
        l.statementNumber.toLowerCase().includes(q)
      );
    });
  }, [summary.lines, itemFilter, search]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return summary.orders;
    return summary.orders.filter(
      (o) =>
        o.orderNumber.toLowerCase().includes(q) ||
        o.lines.some(
          (l) =>
            l.sellerSku.toLowerCase().includes(q) ||
            l.productName.toLowerCase().includes(q)
        )
    );
  }, [summary.orders, search]);


  // ---- Presentational-only state (paging / scrolling) ----
  const [showAll, setShowAll] = useState(false);
  const reconRef = useRef<HTMLElement>(null);

  const chipCounts = useMemo(() => {
    const c = {
      all: summary.lines.length,
      sale: 0,
      return: 0,
      return_adjustment: 0,
      cancel_or_penalty: 0,
      loss: 0,
    };
    for (const l of summary.lines) {
      if (l.legType === "sale") c.sale += 1;
      else if (l.legType === "return" || l.legType === "sale_and_return") c.return += 1;
      else if (l.legType === "return_adjustment") c.return_adjustment += 1;
      else c.cancel_or_penalty += 1;
      if (l.netProfit < -0.005) c.loss += 1;
    }
    return c;
  }, [summary.lines]);

  // Empty Onboarding State
  if (allStatementsCount === 0) {
    const catalogDone = productCount > 0;
    return (
      <section className="flex flex-col gap-6 py-4">
        <div className="flex max-w-[720px] flex-col items-start gap-3">
          <span className="tag tag-accent">First-time setup</span>
          <h1 className="m-0 text-[clamp(30px,4vw,44px)] leading-[1.1] font-semibold tracking-[-0.03em] text-pretty">
            Know your real profit on every Daraz order
          </h1>
          <p className="m-0 max-w-[600px] text-base text-pretty text-n-700">
            Two files and you&apos;re set. Your cost catalog is saved once; each week you drop in
            the Daraz statement and every order item is reconciled against it.
          </p>
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-4">
          {/* Step 1 */}
          <div className="card flex flex-col gap-4 p-6">
            <div className="flex items-center gap-3.5">
              <StepCircle n={1} done={catalogDone} />
              <div>
                <div className="text-[21px] leading-[1.2] font-semibold tracking-[-0.02em]">
                  Upload Product Cost Catalog Once
                </div>
                <div className="text-[13px] text-n-700">
                  Seller SKU, item cost and packaging cost per unit
                </div>
              </div>
            </div>
            {catalogDone ? (
              <div className="flex flex-wrap items-center gap-3 rounded-3xl bg-sage-100 px-[18px] py-4 text-sage-800">
                <Check className="h-5 w-5" strokeWidth={2.75} />
                <span className="flex-1 font-semibold">
                  Catalog saved · {productCount} SKUs
                </span>
                <button type="button" onClick={onGoToCatalog} className="btn btn-ghost">
                  Manage catalog
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onGoToCatalog}
                className="dropzone flex flex-col items-center gap-2 rounded-3xl !bg-ground px-4 py-7 hover:!bg-accent-100"
              >
                <span className="icon-disc h-11 w-11 bg-accent-100 text-accent-700">
                  <Upload className="h-5 w-5" strokeWidth={2.75} />
                </span>
                <span className="font-semibold">Upload your product sheet</span>
                <span className="text-[12.5px] text-n-700">
                  .xlsx, .xls or .csv · opens Product Catalog
                </span>
              </button>
            )}
          </div>

          {/* Step 2 */}
          <div className="card flex flex-col gap-4 p-6">
            <div className="flex items-center gap-3.5">
              <StepCircle n={2} done={false} />
              <div>
                <div className="text-[21px] leading-[1.2] font-semibold tracking-[-0.02em]">
                  Drop Weekly Daraz Statement CSV
                </div>
                <div className="text-[13px] text-n-700">
                  Seller Center → Finance → Account Statements
                </div>
              </div>
            </div>
            {onboardingUpload}
          </div>
        </div>

        <div className="flex flex-col gap-4 rounded-[28px] bg-surface p-6">
          <h4 className="m-0 text-xl font-semibold tracking-[-0.03em]">
            How the numbers are counted
          </h4>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-[18px]">
            <RuleItem title="Per-item COGS">
              Item and packaging cost is charged once for each delivered unit, matched by Seller
              SKU.
            </RuleItem>
            <RuleItem title="VAT included, counted once">
              Daraz prices already include sales tax. Only the withheld amount on the statement is
              deducted, never added again on top of revenue.
            </RuleItem>
            <RuleItem title="Rs 0 COGS on canceled items">
              Canceled and penalty-only legs carry no stock cost. Only the penalty itself reduces
              profit.
            </RuleItem>
          </div>
        </div>
      </section>
    );
  }

  const displayedProfit = filerMode ? summary.netProfitFilerAdjusted : summary.netProfit;
  const displayedMargin =
    summary.revenue > 0.001 ? (displayedProfit / summary.revenue) * 100 : null;
  const darazFeesNet = summary.darazPayout - summary.revenue;
  const netProductCost = summary.totalItemCost + summary.totalPkgCost - summary.returnInventoryCredit;
  const displayedRoi = netProductCost > 0.001 ? (displayedProfit / netProductCost) * 100 : null;
  const hasPendingPayout = summary.pendingPayout > 0.005;
  const hasReleasedPayout = Math.abs(summary.releasedPayout) > 0.005;

  const profitPositive = displayedProfit >= 0;
  const profitTone = profitPositive
    ? { bg: "bg-sage-100", bd: "border-sage-300", fg: "text-sage-700" }
    : { bg: "bg-loss-bg", bd: "border-loss-bd", fg: "text-loss" };
  const hasWhtCredit = summary.incomeTaxWht < -0.005;

  // Paging helpers (presentation only)
  const activeRowCount =
    detailTab === "sku"
      ? filteredSkus.length
      : detailTab === "items"
      ? filteredLines.length
      : filteredOrders.length;
  const visibleCount = showAll ? activeRowCount : Math.min(PAGE_SIZE, activeRowCount);
  const pageSlice = <T,>(rows: T[]) => (showAll ? rows : rows.slice(0, PAGE_SIZE));

  const switchTab = (tab: DetailTab) => {
    setDetailTab(tab);
    setShowAll(false);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Unmatched SKU Quick-Fix Banner */}
      {summary.unmatchedSkuCount > 0 && (
        <section className="flex flex-col gap-3.5 rounded-[28px] border border-warn-bd bg-warn-banner px-5 py-[18px]">
          <div className="flex flex-wrap items-start gap-3">
            <span className="icon-disc h-[38px] w-[38px] bg-warn-icon text-warn">
              <AlertTriangle className="h-[18px] w-[18px]" strokeWidth={2.75} />
            </span>
            <div className="min-w-0 flex-[1_1_240px]">
              <div className="text-lg leading-[1.25] font-semibold tracking-[-0.02em] text-warn-ink">
                {summary.unmatchedSkuCount} Sold{" "}
                {summary.unmatchedSkuCount === 1 ? "SKU" : "SKUs"} Missing from Your Product
                Catalog
              </div>
              <div className="text-[13px] text-pretty text-warn-sub">
                These units are counted at Rs 0 cost, so the profit below is overstated. Add costs
                to save them to your catalog and recalculate.
              </div>
            </div>
            {productCount === 0 && (
              <button type="button" onClick={onGoToCatalog} className="btn btn-secondary bg-card">
                Upload Full Product Sheet
                <ChevronRight className="h-4 w-4" strokeWidth={2.75} />
              </button>
            )}
          </div>

          <div className="flex flex-col gap-2">
            {summary.unmatchedSkus.map((u) => {
              const draft = quickCosts[u.sellerSku] || { cost: "", pkg: "" };
              return (
                <div
                  key={u.sellerSku}
                  className="flex flex-wrap items-end gap-x-3.5 gap-y-2.5 rounded-[22px] bg-card/75 px-3.5 py-3"
                >
                  <div className="min-w-0 flex-[1_1_200px]">
                    <div className="text-[11px] text-warn-sub">Seller SKU</div>
                    <div className="mono text-[13px]">{u.sellerSku}</div>
                    <div className="truncate text-xs text-n-700">{u.productName}</div>
                  </div>
                  <div className="flex-[0_0_76px]">
                    <div className="text-[11px] text-warn-sub">Units Sold</div>
                    <div className="text-base font-semibold">{u.units}</div>
                  </div>
                  <label className="flex flex-[0_1_130px] flex-col gap-1">
                    <span className="text-[11px] text-warn-sub">Item Cost (Rs)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={draft.cost}
                      onChange={(e) =>
                        setQuickCosts((prev) => ({
                          ...prev,
                          [u.sellerSku]: { ...draft, cost: e.target.value },
                        }))
                      }
                      className="input"
                    />
                  </label>
                  <label className="flex flex-[0_1_120px] flex-col gap-1">
                    <span className="text-[11px] text-warn-sub">Pkg Cost (Rs)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={draft.pkg}
                      onChange={(e) =>
                        setQuickCosts((prev) => ({
                          ...prev,
                          [u.sellerSku]: { ...draft, pkg: e.target.value },
                        }))
                      }
                      className="input"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const cost = Math.max(0, Number(draft.cost) || 0);
                      const pkg = Math.max(0, Number(draft.pkg) || 0);
                      void onQuickAddSku({
                        sellerSku: u.sellerSku,
                        shopSku: u.lazadaSku,
                        productName: u.productName || u.sellerSku,
                        variationCombo: "",
                        costPrice: cost,
                        packagingCost: pkg,
                        listPrice: 0,
                        status: "active",
                      });
                    }}
                    className="btn btn-primary"
                  >
                    Save
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Unhandled Daraz Data / Schema Drift Banner */}
      {summary.statementWarnings.length > 0 && (() => {
        const hasCritical = summary.statementWarnings.some((w) => w.severity === "critical");
        return (
          <section
            role="alert"
            className={`flex flex-col gap-3 rounded-[28px] border px-5 py-[18px] ${
              hasCritical
                ? "border-loss-bd bg-loss-bg"
                : "border-warn-bd bg-warn-banner"
            }`}
          >
            <div className="flex flex-wrap items-start gap-3">
              <span
                className={`icon-disc h-[38px] w-[38px] ${
                  hasCritical ? "bg-loss text-n-100" : "bg-warn-icon text-warn"
                }`}
              >
                <AlertTriangle className="h-[18px] w-[18px]" strokeWidth={2.75} />
              </span>
              <div className="min-w-0 flex-[1_1_240px]">
                <div
                  className={`text-lg leading-[1.25] font-semibold tracking-[-0.02em] ${
                    hasCritical ? "text-loss" : "text-warn-ink"
                  }`}
                >
                  {hasCritical
                    ? "Unhandled Daraz Format Detected — Check Profit Accuracy"
                    : "New or Unrecognized Daraz Fields Detected"}
                </div>
                <div
                  className={`text-[13px] text-pretty ${
                    hasCritical ? "text-ink" : "text-warn-sub"
                  }`}
                >
                  Daraz may have renamed a fee label, status, or column in this export. Review the
                  details below so nothing is silently missed.
                </div>
              </div>
              <span
                className={`badge ${
                  hasCritical ? "bg-loss text-n-100" : "bg-warn-icon text-warn"
                }`}
              >
                {summary.statementWarnings.length}{" "}
                {summary.statementWarnings.length === 1 ? "alert" : "alerts"}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {summary.statementWarnings.map((w) => {
                const isCrit = w.severity === "critical";
                const isWarn = w.severity === "warning";
                return (
                  <div
                    key={w.type}
                    className="flex flex-col gap-1.5 rounded-[20px] bg-card/85 px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`badge !px-2 !py-px !text-[11px] ${
                            isCrit
                              ? "bg-loss-bg text-loss"
                              : isWarn
                              ? "bg-warn-bg text-warn"
                              : "bg-n-200 text-n-800"
                          }`}
                        >
                          {isCrit ? "May Affect Profit" : isWarn ? "Exact Profit · New Fee" : "Display Only"}
                        </span>
                        <span className="font-semibold text-ink">{w.title}</span>
                      </div>
                      {w.amountImpact !== null && (
                        <span className={`mono text-xs font-semibold ${amountColor(w.amountImpact)}`}>
                          {fmtSignedPkr(w.amountImpact)}
                        </span>
                      )}
                    </div>
                    <div className="text-[12.5px] text-pretty text-n-700">{w.impact}</div>
                    {w.examples.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {w.examples.map((ex) => (
                          <span
                            key={ex}
                            className="mono rounded-full bg-ground px-2.5 py-0.5 text-[11.5px] !font-normal text-n-800"
                          >
                            {ex}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* KPI Strip */}
      <section className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,250px),1fr))] gap-4">
        <div className="card flex flex-col gap-3 px-[22px] py-5">
          <div className="text-[13px] font-medium text-n-700">Daraz Net Payout</div>
          <div className="kpi">{fmtPkr(summary.darazPayout)}</div>
          <div className="mt-auto flex flex-col gap-1 border-t border-dashed border-divider pt-2.5 text-[13px]">
            <KpiLine label="Net buyer revenue" value={fmtPkr(summary.revenue)} />
            <KpiLine
              label="Net Daraz fees"
              value={fmtSignedPkr(darazFeesNet)}
              valueClass={darazFeesNet < 0 ? "text-loss" : undefined}
            />
            {hasPendingPayout && (
              <KpiLine
                label="Pending release"
                value={fmtPkr(summary.pendingPayout)}
                valueClass="text-warn"
              />
            )}
          </div>
        </div>

        <div className="card flex flex-col gap-3 px-[22px] py-5">
          <div className="text-[13px] font-medium text-n-700">Item + Packaging Cost</div>
          <div className="kpi">{fmtPkr(netProductCost)}</div>
          <div className="mt-auto flex flex-col gap-1 border-t border-dashed border-divider pt-2.5 text-[13px]">
            <KpiLine label="Item cost" value={fmtPkr(summary.totalItemCost)} />
            <KpiLine label="Packaging" value={fmtPkr(summary.totalPkgCost)} />
            {summary.returnInventoryCredit > 0 && (
              <KpiLine
                label="Return inventory credit"
                value={`-${fmtPkr(summary.returnInventoryCredit)}`}
                valueClass="text-sage-700"
              />
            )}
          </div>
        </div>

        <div
          className={`flex flex-col gap-3 rounded-[28px] border px-[22px] py-5 ${profitTone.bg} ${profitTone.bd}`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className={`text-[13px] font-medium ${profitTone.fg}`}>
              {filerMode ? "Net Profit (Filer Adj.)" : "Final Net Profit"}
            </div>
            <span
              className={`rounded-full bg-card px-[9px] py-0.5 text-xs font-semibold ${profitTone.fg}`}
            >
              {fmtPct(displayedMargin)} margin
            </span>
          </div>
          <div className={`kpi ${profitTone.fg}`}>{fmtSignedPkr(displayedProfit)}</div>
          {hasWhtCredit && (
            <button
              type="button"
              role="switch"
              aria-checked={filerMode}
              onClick={() => setFilerMode((v) => !v)}
              className="mt-auto flex items-center gap-2.5 rounded-full border border-divider bg-card py-[7px] pr-3 pl-[7px] text-left text-[12.5px] text-ink"
            >
              <span
                className={`switch-track ${filerMode ? "switch-on !bg-sage-700" : ""}`}
                aria-hidden
              >
                <span className="switch-knob" />
              </span>
              <span>
                <b>+WHT Credit</b> · Filer-adjusted{" "}
                <span className="text-n-700">{fmtPkr(-summary.incomeTaxWht)}</span>
              </span>
            </button>
          )}
        </div>

        <div className="card flex flex-col gap-3 px-[22px] py-5">
          <div className="text-[13px] font-medium text-n-700">ROI on Cost</div>
          <div className="kpi">{fmtPct(displayedRoi)}</div>
          <div className="mt-auto flex flex-wrap gap-1.5 border-t border-dashed border-divider pt-2.5">
            <span className="tag tag-neutral">{summary.orderCount} orders</span>
            <span
              className="tag tag-sage"
              title={`${summary.saleUnits} shipped · ${summary.netUnits} net kept after returns`}
            >
              {summary.saleUnits} shipped ({summary.netUnits} kept)
            </span>
            <span className="tag tag-loss">{summary.returnUnits} returns</span>
            <span className="tag tag-neutral">{summary.canceledOrderCount} cancels</span>
          </div>
        </div>
      </section>

      {/* Insights: Statement P&L + right stack */}
      <section className="flex flex-wrap items-start gap-5">
        {/* P&L */}
        <div className="card card-pad flex min-w-0 flex-[7_1_540px] flex-col gap-3">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="h-card m-0">Statement P&amp;L</h3>
              <div className="text-[13px] text-n-700">
                {reportLabel} · reconciled from Daraz Amount(Include Tax) + per-item SKU costs
              </div>
            </div>
            <button
              type="button"
              onClick={() => exportProfitWorkbook(summary, reportLabel)}
              className="btn btn-primary"
            >
              <Download className="h-[15px] w-[15px]" strokeWidth={2.75} />
              Export Excel (.xlsx)
            </button>
          </div>

          <div className="overflow-x-auto">
            <div className="min-w-[420px]">
              <div className="grid-head grid grid-cols-[minmax(0,1fr)_132px_60px] gap-2.5 px-1.5 pb-2">
                <span>Category</span>
                <span className="text-right">Amount (PKR)</span>
                <span className="text-right">% of Rev</span>
              </div>
              <div className="flex flex-col">
                <WaterfallRow label="Product Revenue" sub="Net of refunds, VAT inclusive" amount={summary.revenue} rev={summary.revenue} />
                <WaterfallRow label="Net Shipping" sub="Paid by customer + shipping discount − charged by Daraz" amount={summary.netShipping} rev={summary.revenue} />
                <WaterfallRow label="Platform Fees" sub="Commission, payment, handling, free-shipping max" amount={summary.platformFees} rev={summary.revenue} />
                <WaterfallRow label="Promo / Marketing" sub="Seller vouchers, Daraz coins" amount={summary.promoFees} rev={summary.revenue} />
                <WaterfallRow
                  label="Taxes Withheld"
                  sub={`Income WHT ${fmtPkr(summary.incomeTaxWht)} + Sales Tax ${fmtPkr(summary.salesTaxWht)}`}
                  amount={summary.taxWithheld}
                  rev={summary.revenue}
                />
                {Math.abs(summary.penalties) > 0.005 && (
                  <WaterfallRow label="Fulfillment / Cancellation Penalties" sub="Penalty fees on canceled legs" amount={summary.penalties} rev={summary.revenue} />
                )}
                {Math.abs(summary.otherFees) > 0.005 && (
                  <WaterfallRow label="Other Daraz Fees / Adjustments" sub="Unclassified fee lines" amount={summary.otherFees} rev={summary.revenue} />
                )}
                {Math.abs(summary.overheadTotal) > 0.005 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowOverhead((v) => !v)}
                      aria-expanded={showOverhead}
                      className="grid-row row-hover grid grid-cols-[minmax(0,1fr)_132px_60px] items-center gap-2.5 px-1.5 py-[9px] text-left"
                    >
                      <div className="flex min-w-0 items-start gap-2">
                        <ChevronRight
                          className={`chev mt-[3px] h-4 w-4 flex-none ${showOverhead ? "is-open" : ""}`}
                          strokeWidth={2.75}
                        />
                        <div>
                          <div className="font-medium">Store Overhead / Unlinked Fees</div>
                          <div className="text-xs text-n-700">
                            Ad top-ups, storage and non-order charges · {overheadEntries.length} rows
                          </div>
                        </div>
                      </div>
                      <div className={`text-right font-medium ${amountColor(summary.overheadTotal)}`}>
                        {fmtSignedPkr(summary.overheadTotal)}
                      </div>
                      <div className="text-right text-[13px] text-n-700">
                        {pctOf(summary.overheadTotal, summary.revenue)}
                      </div>
                    </button>
                    {showOverhead && (
                      <div className="my-1.5 ml-[30px] flex flex-col gap-0.5 rounded-[18px] bg-ground px-3 py-2">
                        {overheadEntries.map((oh, i) => (
                          <div key={`oh-${i}`} className="flex justify-between gap-2.5 py-[5px] text-[13px]">
                            <span className="text-n-800">
                              {oh.feeName} {oh.transactionDate ? `(${oh.transactionDate})` : ""}
                            </span>
                            <span className="font-medium whitespace-nowrap">
                              {fmtSignedPkr(oh.amountIncTax)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}

                <div className="my-2 grid grid-cols-[minmax(0,1fr)_132px_60px] items-center gap-2.5 rounded-[20px] bg-surface py-[13px] pr-1.5 pl-3.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="text-[15px] font-semibold">Daraz Net Payout</span>
                    {hasPendingPayout ? (
                      <span className="tag bg-warn-bg text-warn">
                        {hasReleasedPayout
                          ? `Released ${fmtPkr(summary.releasedPayout)} · Pending ${fmtPkr(summary.pendingPayout)}`
                          : "Ready to release (pending bank payout)"}
                      </span>
                    ) : (
                      <span className="tag tag-sage">
                        <Check className="h-[11px] w-[11px]" strokeWidth={2.75} />
                        Matches bank payout
                      </span>
                    )}
                  </div>
                  <div className="text-right text-base font-semibold">{fmtPkr(summary.darazPayout)}</div>
                  <div className="text-right text-[13px] text-n-700">
                    {pctOf(summary.darazPayout, summary.revenue)}
                  </div>
                </div>

                <WaterfallRow label="Less: Total Item Cost" sub="COGS per delivered unit" amount={-summary.totalItemCost} rev={summary.revenue} />
                <WaterfallRow label="Less: Total Packaging Cost" sub="Per delivered unit" amount={-summary.totalPkgCost} rev={summary.revenue} />
                {summary.returnInventoryCredit > 0.005 && (
                  <WaterfallRow label="Add: Resellable Return Inventory Credit" sub="Item cost restored on resellable returns" amount={summary.returnInventoryCredit} rev={summary.revenue} />
                )}
                {summary.claimsRecovered > 0.005 && (
                  <WaterfallRow label="Add: Approved Return Claims Recovered" sub="Claims logged in Returns & Penalties" amount={summary.claimsRecovered} rev={summary.revenue} />
                )}
                {hasWhtCredit &&
                  (filerMode ? (
                    <WaterfallRow label="Add: Adjustable Income Tax WHT (Filer Credit)" sub="Enabled via +WHT Credit" amount={-summary.incomeTaxWht} rev={summary.revenue} />
                  ) : (
                    <div className="grid-row grid grid-cols-[minmax(0,1fr)_132px_60px] items-center gap-2.5 px-1.5 py-[9px]">
                      <div className="min-w-0">
                        <div className="font-medium">Optional: Income Tax WHT (Filer Credit)</div>
                        <div className="text-xs text-n-700">Turn on +WHT Credit to include</div>
                      </div>
                      <div className="text-right font-medium text-n-500">—</div>
                      <div className="text-right text-[13px] text-n-700">—</div>
                    </div>
                  ))}

                <div
                  className={`mt-2.5 grid grid-cols-[minmax(0,1fr)_132px_60px] items-center gap-2.5 rounded-[22px] py-4 pr-1.5 pl-4 ${profitTone.bg}`}
                >
                  <div className={`text-[19px] leading-[1.2] font-semibold tracking-[-0.02em] ${profitTone.fg}`}>
                    {filerMode ? "Final Net Profit (Filer Adjusted)" : "Final Net Profit"}
                  </div>
                  <div className={`text-right text-[19px] font-semibold ${profitTone.fg}`}>
                    {fmtSignedPkr(displayedProfit)}
                  </div>
                  <div className={`text-right text-[13px] font-medium ${profitTone.fg}`}>
                    {fmtPct(displayedMargin)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right stack */}
        <div className="flex min-w-0 flex-[5_1_380px] flex-col gap-4">
          {(summary.returnUnits > 0 || summary.canceledOrderCount > 0) && (
            <div className="flex flex-wrap items-center gap-3.5 rounded-[28px] bg-n-900 px-[18px] py-4 text-n-100">
              <span className="icon-disc h-[42px] w-[42px] bg-accent text-n-900">
                <RotateCcw className="h-[18px] w-[18px]" strokeWidth={2.75} />
              </span>
              <div className="min-w-0 flex-[1_1_180px]">
                <div className="text-[15px] font-semibold">
                  {summary.returnUnits} Return{summary.returnUnits === 1 ? "" : "s"} &amp;{" "}
                  {summary.canceledOrderCount} Canceled Order{summary.canceledOrderCount === 1 ? "" : "s"} in
                  This View
                </div>
                <div className="text-[12.5px] text-n-300">
                  Mark resellable stock and log approved claims to recover cost.
                </div>
              </div>
              <button type="button" onClick={onGoToReturns} className="btn btn-primary">
                Review
              </button>
            </div>
          )}

          <div className="card card-pad flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2.5">
              <h4 className="m-0 text-xl font-semibold tracking-[-0.03em]">
                Loss-Making Delivered Items
              </h4>
              <span
                className={`badge ${
                  lossMakingSales.length > 0 ? "bg-loss-bg text-loss" : "bg-sage-100 text-sage-700"
                }`}
              >
                {lossMakingSales.length}
              </span>
            </div>
            <div className="-mt-1.5 text-[13px] text-n-700">
              Units where the Daraz payout didn&apos;t cover item + packaging cost.
            </div>

            {lossMakingSales.length === 0 ? (
              <div className="flex items-center gap-3 rounded-[20px] bg-sage-100 p-[18px] text-sage-800">
                <span className="icon-disc h-[34px] w-[34px] bg-sage-700 text-n-100">
                  <Check className="h-4 w-4" strokeWidth={2.75} />
                </span>
                <span className="font-medium">Every delivered unit in this view made money.</span>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {lossMakingSales.slice(0, LOSS_PREVIEW).map((l) => (
                  <div
                    key={`${l.statementNumber}-${l.orderLineId}`}
                    className="flex flex-col gap-2 rounded-[20px] bg-ground px-3.5 py-3"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="mono text-[12.5px]">{l.sellerSku}</div>
                        <div className="truncate text-[12.5px] text-n-700">
                          {l.productName} · Order {l.orderNumber}
                        </div>
                      </div>
                      <span className="badge flex-none bg-loss-bg !text-[13px] text-loss">
                        {fmtSignedPkr(l.netProfit)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <MiniStat label="Sold" value={fmtPkr(l.revenue)} />
                      <MiniStat label="Payout" value={fmtPkr(l.darazPayout)} />
                      <MiniStat label="Cost + Pkg" value={fmtPkr(l.appliedItemCost + l.appliedPkgCost)} />
                    </div>
                  </div>
                ))}
                {lossMakingSales.length > LOSS_PREVIEW && (
                  <button
                    type="button"
                    onClick={() => {
                      switchTab("items");
                      setItemFilter("loss");
                      reconRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                    className="btn btn-ghost self-start"
                  >
                    +{lossMakingSales.length - LOSS_PREVIEW} more in Order-Item Detail
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Reconciliation */}
      <section ref={reconRef} className="card card-pad flex min-w-0 scroll-mt-24 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3.5">
          <div>
            <h3 className="h-card m-0">Reconciliation</h3>
            <div className="text-[13px] text-n-700">
              {reportLabel} · {summary.lines.length} order-item legs
            </div>
          </div>
          <div className="seg">
            <SegButton active={detailTab === "sku"} onClick={() => switchTab("sku")}>
              By Product SKU ({summary.skus.length})
            </SegButton>
            <SegButton active={detailTab === "items"} onClick={() => switchTab("items")}>
              Order-Item Detail ({summary.lines.length})
            </SegButton>
            <SegButton active={detailTab === "orders"} onClick={() => switchTab("orders")}>
              By Order ({summary.orders.length})
            </SegButton>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative max-w-[420px] flex-[1_1_240px]">
            <Search
              className="pointer-events-none absolute top-2.5 left-3.5 h-4 w-4 text-n-600"
              strokeWidth={2.75}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setShowAll(false);
              }}
              placeholder="Filter SKU, order, product..."
              className="input !bg-ground !pl-[38px]"
            />
          </div>
          {detailTab === "items" && (
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", "All"],
                  ["sale", "Sales"],
                  ["return", "Returns"],
                  ...(chipCounts.return_adjustment > 0
                    ? ([["return_adjustment", "Return Fees"]] as [ItemFilter, string][])
                    : []),
                  ["cancel_or_penalty", "Canceled"],
                  ["loss", "Loss-Making"],
                ] as [ItemFilter, string][]
              ).map(([key, label]) => {
                const on = itemFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setItemFilter(key);
                      setShowAll(false);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-[13px] py-1.5 text-[13px] font-medium transition ${
                      on
                        ? "border-ink bg-ink text-n-100"
                        : "border-divider bg-transparent text-ink hover:bg-hover"
                    }`}
                  >
                    {label}
                    <span className="opacity-70">{chipCounts[key]}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="thin-scroll -mx-1.5 overflow-x-auto px-1.5">
          {/* SUB-TAB 1: BY PRODUCT SKU */}
          {detailTab === "sku" && (
            <div className="min-w-[1240px]">
              <div className={`grid-head grid ${SKU_COLS} gap-3 px-3 pb-2.5`}>
                <span>Seller SKU</span>
                <span>Units</span>
                <span className="text-right">Unit Cost+Pkg</span>
                <span className="text-right">Revenue</span>
                <span className="text-right">Payout</span>
                <span className="text-right">Item Cost</span>
                <span className="text-right">Pkg Cost</span>
                <span className="text-right">Net Profit</span>
                <span className="text-right">Profit/Unit</span>
                <span className="text-right">Margin</span>
              </div>
              {pageSlice(filteredSkus).map((s) => {
                const tone = s.netProfit >= 0 ? "text-sage-700" : "text-loss";
                return (
                  <div
                    key={s.sellerSku}
                    className={`grid-row row-hover grid ${SKU_COLS} items-center gap-3 px-3 py-2.5`}
                  >
                    <div className="min-w-0">
                      <div className="mono truncate text-[12.5px]">{s.sellerSku}</div>
                      <div className="truncate text-xs text-n-700" title={s.productName}>
                        {s.productName}
                        {s.variationCombo ? ` · ${s.variationCombo}` : ""}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <span className="badge !px-2 !py-px bg-sage-100 text-sage-800">{s.saleUnits}</span>
                      {s.returnUnits > 0 && (
                        <span className="badge !px-2 !py-px bg-loss-bg text-loss">-R{s.returnUnits}</span>
                      )}
                      {s.cancelUnits > 0 && (
                        <span className="badge !px-2 !py-px bg-n-200 text-n-800">C{s.cancelUnits}</span>
                      )}
                    </div>
                    <div className={`text-right text-[13px] ${s.matchedSku ? "text-n-700" : "font-medium text-warn"}`}>
                      {s.matchedSku ? (
                        <>
                          {fmtPkr(s.unitCostPrice)}
                          <span className="block text-xs">+ {fmtPkr(s.unitPackagingCost)}</span>
                        </>
                      ) : (
                        "Missing"
                      )}
                    </div>
                    <div className="text-right">{fmtPkr(s.revenue)}</div>
                    <div className="text-right">
                      {fmtPkr(s.darazPayout)}
                      {s.claimsRecovered > 0.005 && (
                        <span className="block text-[11px] font-medium text-sage-700">
                          +{fmtPkr(s.claimsRecovered)} claim
                        </span>
                      )}
                    </div>
                    <div className="text-right text-n-700">{fmtPkr(s.appliedItemCost)}</div>
                    <div className="text-right text-n-700">{fmtPkr(s.appliedPkgCost)}</div>
                    <div className={`text-right font-semibold ${tone}`}>{fmtSignedPkr(s.netProfit)}</div>
                    <div
                      className={`text-right ${(s.profitPerSaleUnit ?? 0) >= 0 ? "text-sage-700" : "text-loss"}`}
                    >
                      {s.profitPerSaleUnit !== null ? fmtSignedPkr(s.profitPerSaleUnit) : "—"}
                    </div>
                    <div className={`text-right text-[13px] font-medium ${tone}`}>{fmtPct(s.marginPct)}</div>
                  </div>
                );
              })}
            </div>
          )}

          {/* SUB-TAB 2: ORDER-ITEM DETAIL (PER PRODUCT ITEM) */}
          {detailTab === "items" && (
            <div className="min-w-[1120px]">
              <div className={`grid-head grid ${ITEM_COLS} gap-3 px-3 pb-2.5`}>
                <span />
                <span>Line ID / Order</span>
                <span>Product</span>
                <span>Status</span>
                <span className="text-right">Price</span>
                <span className="text-right">Payout</span>
                <span className="text-right">Cost+Pkg</span>
                <span className="text-right">Net Profit</span>
              </div>
              {pageSlice(filteredLines).map((l) => {
                const rowKey = `${l.statementNumber}__${l.orderLineId}`;
                const open = Boolean(expandedLines[rowKey]);
                const feesNet = l.darazPayout - l.revenue;
                return (
                  <div key={rowKey} className="grid-row">
                    <div
                      onClick={() =>
                        setExpandedLines((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }))
                      }
                      className={`row-hover grid ${ITEM_COLS} cursor-pointer items-center gap-3 px-3 py-2.5`}
                    >
                      <ChevronRight
                        className={`chev h-4 w-4 text-n-600 ${open ? "is-open" : ""}`}
                        strokeWidth={2.75}
                      />
                      <div className="mono min-w-0 text-xs">
                        <div className="truncate">{l.orderLineId}</div>
                        <div className="truncate !font-normal text-n-700">
                          #{l.orderNumber} · {l.statementNumber}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="mono truncate text-xs">{l.sellerSku}</div>
                        <div className="truncate text-[12.5px] text-n-700" title={l.productName}>
                          {l.productName}
                          {l.variationCombo ? ` · ${l.variationCombo}` : ""}
                        </div>
                      </div>
                      <LegBadge
                        legType={l.legType}
                        orderStatus={l.orderStatus}
                        penalties={l.penalties}
                      />
                      <div className="text-right">{fmtPkr(l.revenue)}</div>
                      <div className={`text-right font-medium ${l.darazPayout < 0 ? "text-loss" : ""}`}>
                        {fmtPkr(l.darazPayout)}
                      </div>
                      <div className="text-right text-n-700">
                        {l.appliedItemCost < 0 ? (
                          <span className="font-semibold text-sage-700">
                            +{fmtPkr(Math.abs(l.appliedItemCost))} cr
                          </span>
                        ) : l.legType === "sale_and_return" && l.returnCreditApplied > 0.005 ? (
                          <span>
                            {fmtPkr(l.appliedPkgCost)}
                            <span className="block text-[11px] font-semibold text-sage-700">
                              +{fmtPkr(l.returnCreditApplied)} cr
                            </span>
                          </span>
                        ) : (
                          fmtPkr(l.appliedItemCost + l.appliedPkgCost)
                        )}
                      </div>
                      <div
                        className={`text-right font-semibold ${l.netProfit >= 0 ? "text-sage-700" : "text-loss"}`}
                      >
                        {fmtSignedPkr(l.netProfit)}
                      </div>
                    </div>

                    {open && (
                      <div className="mx-3 mb-3 ml-12 flex flex-col gap-2.5 rounded-[20px] bg-ground px-4 py-3.5">
                        <div className="text-xs font-medium text-n-700">
                          Raw Daraz ledger · Statement #{l.statementNumber} · {l.fees.length} entries
                          · Order date {l.orderCreationDate || "—"} · Status {l.orderStatus || "—"}
                        </div>
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-6">
                          {l.fees.map((f, idx) => (
                            <div
                              key={`${rowKey}-fee-${idx}`}
                              className="flex justify-between gap-2.5 border-b border-dashed border-divider py-1.5 text-[13px]"
                            >
                              <span className="truncate text-n-800" title={f.feeName}>
                                {f.feeName}
                              </span>
                              <span className={`flex-none font-medium ${amountColor(f.amountIncTax)}`}>
                                {fmtSignedPkr(f.amountIncTax)}
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="text-[12.5px] text-n-800">
                          Daraz fees net {fmtSignedPkr(feesNet)} · Item cost{" "}
                          {l.appliedItemCost < 0
                            ? `+${fmtPkr(Math.abs(l.appliedItemCost))} credit`
                            : fmtPkr(l.appliedItemCost)}{" "}
                          · Packaging {fmtPkr(l.appliedPkgCost)}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* SUB-TAB 3: BY ORDER ROLLUP */}
          {detailTab === "orders" && (
            <div className="min-w-[1080px]">
              <div className={`grid-head grid ${ORDER_COLS} gap-3 px-3 pb-2.5`}>
                <span />
                <span>Order</span>
                <span>Items</span>
                <span>Legs</span>
                <span className="text-right">Revenue</span>
                <span className="text-right">Payout</span>
                <span className="text-right">Cost+Pkg</span>
                <span className="text-right">Net Profit</span>
              </div>
              {pageSlice(filteredOrders).map((o) => {
                const open = Boolean(expandedOrders[o.orderNumber]);
                return (
                  <Fragment key={o.orderNumber}>
                    <div className="grid-row">
                      <div
                        onClick={() =>
                          setExpandedOrders((prev) => ({
                            ...prev,
                            [o.orderNumber]: !prev[o.orderNumber],
                          }))
                        }
                        className={`row-hover grid ${ORDER_COLS} cursor-pointer items-center gap-3 px-3 py-2.5`}
                      >
                        <ChevronRight
                          className={`chev h-4 w-4 text-n-600 ${open ? "is-open" : ""}`}
                          strokeWidth={2.75}
                        />
                        <div className="mono min-w-0 text-xs">
                          <div className="truncate">#{o.orderNumber}</div>
                          <div className="truncate !font-normal text-n-700">
                            {o.statementNumbers.join(" → ")}
                            {o.orderCreationDate ? ` · ${o.orderCreationDate}` : ""}
                          </div>
                        </div>
                        <div className="font-semibold">{o.lines.length}</div>
                        <div className="flex flex-wrap gap-1">
                          {o.saleCount > 0 && (
                            <span className="badge !px-[9px] !text-[11.5px] bg-sage-100 text-sage-800">
                              {o.saleCount}× Sale
                            </span>
                          )}
                          {o.returnCount > 0 && (
                            <span className="badge !px-[9px] !text-[11.5px] bg-loss-bg text-loss">
                              {o.returnCount}× Return
                            </span>
                          )}
                          {o.returnAdjustmentCount > 0 && (
                            <span className="badge !px-[9px] !text-[11.5px] bg-warn-bg text-warn">
                              {o.returnAdjustmentCount}× Ret. Fee
                            </span>
                          )}
                          {o.cancelCount > 0 && (
                            <span className="badge !px-[9px] !text-[11.5px] bg-n-200 text-n-800">
                              {o.cancelCount}× Canceled
                            </span>
                          )}
                        </div>
                        <div className="text-right">{fmtPkr(o.revenue)}</div>
                        <div className="text-right font-medium">{fmtPkr(o.darazPayout)}</div>
                        <div className="text-right text-n-700">
                          {fmtPkr(o.appliedItemCost + o.appliedPkgCost)}
                        </div>
                        <div
                          className={`text-right font-semibold ${o.netProfit >= 0 ? "text-sage-700" : "text-loss"}`}
                        >
                          {fmtSignedPkr(o.netProfit)}
                        </div>
                      </div>

                      {open && (
                        <div className="mx-3 mb-3 ml-12 flex flex-col rounded-[20px] bg-ground px-3.5 py-1.5">
                          {o.lines.map((child) => (
                            <div
                              key={`${child.statementNumber}-${child.orderLineId}`}
                              className="grid grid-cols-[minmax(150px,1fr)_minmax(200px,1.6fr)_140px_120px_120px] items-center gap-3 border-b border-dashed border-divider py-2 text-[13px] last:border-b-0"
                            >
                              <span className="mono truncate text-xs !font-normal">{child.orderLineId}</span>
                              <span className="min-w-0 truncate">
                                <span className="mono text-xs">{child.sellerSku}</span> ·{" "}
                                {child.productName}
                              </span>
                              <LegBadge
                                legType={child.legType}
                                orderStatus={child.orderStatus}
                                penalties={child.penalties}
                              />
                              <span className="text-right">{fmtPkr(child.darazPayout)}</span>
                              <span
                                className={`text-right font-semibold ${
                                  child.netProfit >= 0 ? "text-sage-700" : "text-loss"
                                }`}
                              >
                                {fmtSignedPkr(child.netProfit)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </Fragment>
                );
              })}
            </div>
          )}
        </div>

        {activeRowCount === 0 && (
          <div className="p-7 text-center text-n-700">No rows match this filter.</div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2.5 text-[13px] text-n-700">
          <span>
            Showing {visibleCount} of {activeRowCount}
          </span>
          {activeRowCount > PAGE_SIZE && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="btn btn-secondary">
              {showAll ? `Show first ${PAGE_SIZE}` : `Show all ${activeRowCount}`}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

const SKU_COLS =
  "grid-cols-[minmax(220px,2fr)_120px_120px_repeat(4,minmax(100px,1fr))_minmax(110px,1fr)_100px_70px]";
const ITEM_COLS =
  "grid-cols-[24px_minmax(170px,1.2fr)_minmax(220px,2fr)_140px_110px_110px_120px_120px]";
const ORDER_COLS =
  "grid-cols-[24px_minmax(170px,1.2fr)_60px_minmax(200px,1.6fr)_110px_110px_110px_120px]";

function amountColor(amount: number): string {
  if (Math.abs(amount) < 0.005) return "text-n-500";
  return amount > 0 ? "text-sage-700" : "text-loss";
}

function StepCircle({ n, done }: { n: number; done: boolean }) {
  return (
    <span
      className={`icon-disc h-12 w-12 text-[22px] font-semibold tracking-[-0.02em] text-n-100 ${
        done ? "bg-sage-700" : "bg-accent"
      }`}
    >
      {done ? <Check className="h-6 w-6" strokeWidth={2.75} /> : n}
    </span>
  );
}

function RuleItem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="icon-disc h-7 w-7 bg-sage-700 text-n-100">
        <Check className="h-3.5 w-3.5" strokeWidth={2.75} />
      </span>
      <div>
        <div className="font-semibold">{title}</div>
        <div className="text-[13px] text-pretty text-n-800">{children}</div>
      </div>
    </div>
  );
}

function KpiLine({
  label,
  value,
  valueClass,
}: {
  label: string;
  value: string;
  valueClass?: string;
}) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-n-700">{label}</span>
      <span className={`font-medium ${valueClass ?? ""}`}>{value}</span>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-n-700">{label}</div>
      <div className="text-[13px] font-medium">{value}</div>
    </div>
  );
}

function WaterfallRow({
  label,
  sub,
  amount,
  rev,
}: {
  label: string;
  sub?: string;
  amount: number;
  rev: number;
}) {
  return (
    <div className="grid-row grid grid-cols-[minmax(0,1fr)_132px_60px] items-center gap-2.5 px-1.5 py-[9px]">
      <div className="min-w-0">
        <div className="font-medium">{label}</div>
        {sub && <div className="text-xs text-n-700">{sub}</div>}
      </div>
      <div className={`text-right font-medium ${amountColor(amount)}`}>{fmtSignedPkr(amount)}</div>
      <div className="text-right text-[13px] text-n-700">{pctOf(amount, rev)}</div>
    </div>
  );
}

function SegButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className="seg-opt">
      {children}
    </button>
  );
}

function LegBadge({
  legType,
  orderStatus,
  penalties = 0,
}: {
  legType: TransactionLegType;
  orderStatus: string;
  penalties?: number;
}) {
  if (legType === "sale") {
    const returnedLater = orderStatus.toLowerCase().includes("return");
    return (
      <span
        className={`badge justify-self-start ${
          returnedLater ? "bg-warn-bg text-warn" : "bg-sage-100 text-sage-800"
        }`}
        title={
          returnedLater
            ? "Delivered on this statement, returned in a later statement"
            : "Delivered sale"
        }
      >
        {returnedLater ? "Sale (Ret. Later)" : "Sale"}
      </span>
    );
  }
  if (legType === "sale_and_return") {
    return (
      <span
        className="badge justify-self-start bg-loss-bg text-loss"
        title="Delivered and returned inside the same weekly statement"
      >
        Same-Wk Return
      </span>
    );
  }
  if (legType === "return") {
    return <span className="badge justify-self-start bg-loss-bg text-loss">Return Leg</span>;
  }
  if (legType === "return_adjustment") {
    return (
      <span
        className="badge justify-self-start bg-warn-bg text-warn"
        title="Follow-up return handling fee or quality return adjustment in a later statement"
      >
        Return Fee
      </span>
    );
  }
  if (penalties > 0.005) {
    return (
      <span
        className="badge justify-self-start bg-sage-100 text-sage-800"
        title="Refund credit for an incorrect fulfillment penalty"
      >
        Penalty Claim
      </span>
    );
  }
  return <span className="badge justify-self-start bg-n-200 text-n-800">Cancel / Penalty</span>;
}
