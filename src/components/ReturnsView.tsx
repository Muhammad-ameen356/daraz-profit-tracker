import { useMemo } from "react";
import { Check, Link2 } from "lucide-react";
import { fmtPkr, fmtSignedPkr } from "../lib/format";
import type {
  CalculatedLine,
  ImportedStatement,
  ProductSku,
  ReturnDisposition,
} from "../types/daraz";
import { calculateProfit } from "../lib/profitEngine";

interface ReturnsViewProps {
  allStatements: ImportedStatement[];
  products: ProductSku[];
  dispositions: Record<string, ReturnDisposition>;
  onUpdateDisposition: (disp: ReturnDisposition) => Promise<void>;
}

export function ReturnsView({
  allStatements,
  products,
  dispositions,
  onUpdateDisposition,
}: ReturnsViewProps) {
  const fullSummary = useMemo(
    () => calculateProfit(allStatements, products, dispositions),
    [allStatements, products, dispositions]
  );

  // Group ALL statement legs by orderLineId (captures original sale, return leg, AND delayed
  // follow-up legs such as Handling Fee for Return or Quality Return Penalties weeks later)
  const legsByLineId = useMemo(() => {
    const map = new Map<string, CalculatedLine[]>();
    for (const l of fullSummary.lines) {
      const list = map.get(l.orderLineId);
      if (list) list.push(l);
      else map.set(l.orderLineId, [l]);
    }
    return map;
  }, [fullSummary.lines]);

  // Include BOTH cross-week return legs AND same-statement sale+return legs
  const returnLines = useMemo(
    () =>
      fullSummary.lines.filter(
        (l) => l.legType === "return" || l.legType === "sale_and_return"
      ),
    [fullSummary.lines]
  );

  // Only true cancellation / fulfillment-penalty legs (excludes same-week returns & return handling fees)
  const penaltyLines = useMemo(
    () => fullSummary.lines.filter((l) => l.legType === "cancel_or_penalty"),
    [fullSummary.lines]
  );

  // Presentation-only header totals (exact full-lifecycle round-trip across all statements)
  const headerStats = useMemo(() => {
    let roundTrip = 0;
    let recovered = 0;
    const seenReturnLineIds = new Set<string>();
    for (const ret of returnLines) {
      if (seenReturnLineIds.has(ret.orderLineId)) continue;
      seenReturnLineIds.add(ret.orderLineId);
      const allLegs = legsByLineId.get(ret.orderLineId) || [ret];
      roundTrip += allLegs.reduce((sum, x) => sum + x.netProfit, 0);
      recovered += dispositions[ret.orderLineId]?.claimRecovered || 0;
    }
    const penaltyTotal = penaltyLines.reduce((s, p) => s + p.penalties, 0);
    const penaltyImpact = penaltyLines.reduce((s, p) => s + p.netProfit, 0);
    return { roundTrip, recovered, penaltyTotal, penaltyImpact };
  }, [returnLines, penaltyLines, legsByLineId, dispositions]);

  if (returnLines.length === 0 && penaltyLines.length === 0) {
    return (
      <div className="card flex flex-col items-center gap-2 p-10 text-center">
        <span className="icon-disc h-12 w-12 bg-sage-700 text-n-100">
          <Check className="h-6 w-6" strokeWidth={2.75} />
        </span>
        <h2 className="h-sub mt-2">No Returns or Cancellation Penalties Found</h2>
        <p className="m-0 max-w-[520px] text-[13px] text-n-700">
          Upload your weekly Daraz Statement CSVs to inspect returned items, set Resellable vs.
          Damaged inventory status, and track cancellation penalties.
        </p>
      </div>
    );
  }

  const stats: { label: string; value: string; tone?: string }[] = [
    { label: "Return legs", value: String(returnLines.length) },
    {
      label: "Round-trip net",
      value: fmtSignedPkr(headerStats.roundTrip),
      tone: headerStats.roundTrip >= 0 ? "text-sage-700" : "text-loss",
    },
    {
      label: "Recovered",
      value: fmtPkr(headerStats.recovered),
      tone: headerStats.recovered > 0 ? "text-sage-700" : undefined,
    },
    {
      label: "Penalties",
      value: fmtSignedPkr(headerStats.penaltyImpact),
      tone: headerStats.penaltyImpact < -0.005 ? "text-loss" : undefined,
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <section className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="max-w-[620px]">
          <h2 className="h-page m-0 mb-1">Returns &amp; Penalties</h2>
          <div className="text-sm text-pretty text-n-700">
            Each return leg is matched back to the statement where it was delivered, so you see
            the full round trip. Packaging cost is always sunk on outbound shipping.
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {stats.map((s) => (
            <div
              key={s.label}
              className="flex min-w-[130px] flex-col rounded-[22px] bg-card px-4 py-2.5 shadow-card"
            >
              <span className="text-xs font-medium text-n-700">{s.label}</span>
              <span className={`text-lg font-semibold ${s.tone ?? ""}`}>{s.value}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Return Legs */}
      <section className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="h-card m-0">Customer Returns &amp; Inventory Recovery</h3>
          <span className="tag tag-neutral !font-semibold">{returnLines.length}</span>
        </div>

        {returnLines.length === 0 ? (
          <div className="card p-7 text-center text-n-700">
            No customer returns in the loaded statements.
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,560px),1fr))] gap-4">
            {returnLines.map((ret) => {
              const current: ReturnDisposition = dispositions[ret.orderLineId] || {
                orderLineId: ret.orderLineId,
                disposition: "damaged",
                claimRecovered: 0,
                notes: "",
              };
              const allLegs = legsByLineId.get(ret.orderLineId) || [ret];
              const origSale = allLegs.find((l) => l.legType === "sale");
              const followUpLegs = allLegs.filter((l) => l.legType === "return_adjustment");
              const followUpPayout = followUpLegs.reduce((s, l) => s + l.darazPayout, 0);
              const isSameWeek = ret.legType === "sale_and_return";
              const hasFullLifecycle = isSameWeek || Boolean(origSale);
              const roundTripPayout = hasFullLifecycle
                ? allLegs.reduce((s, l) => s + l.darazPayout, 0)
                : null;
              const roundTripProfit = hasFullLifecycle
                ? allLegs.reduce((s, l) => s + l.netProfit, 0)
                : null;

              return (
                <article
                  key={`${ret.statementNumber}-${ret.orderLineId}`}
                  className="card card-pad flex min-w-0 flex-col gap-3.5"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <span className="mono mr-1 text-[12.5px]">Order #{ret.orderNumber}</span>
                    <span className="tag tag-neutral">Stmt #{ret.statementNumber}</span>
                    {isSameWeek && (
                      <span className="tag bg-warn-bg text-warn">
                        Same-Week Sale &amp; Return
                      </span>
                    )}
                    {origSale && (
                      <span className="tag tag-sage">
                        <Link2 className="h-3 w-3" strokeWidth={2.75} />
                        Matched Delivery in #{origSale.statementNumber}
                      </span>
                    )}
                    {followUpLegs.length > 0 && (
                      <span
                        className="tag bg-loss-bg text-loss"
                        title={followUpLegs
                          .map(
                            (f) =>
                              `#${f.statementNumber}: ${f.fees
                                .map((e) => `${e.feeName} (${fmtSignedPkr(e.amountIncTax)})`)
                                .join(", ")}`
                          )
                          .join(" | ")}
                      >
                        +{followUpLegs.length} Follow-up Fee{followUpLegs.length > 1 ? "s" : ""}{" "}
                        ({fmtSignedPkr(followUpPayout)})
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                    <div className="min-w-0">
                      <div className="text-base font-semibold">
                        {ret.productName}
                        {ret.variationCombo && (
                          <span className="font-medium text-n-700"> · {ret.variationCombo}</span>
                        )}
                      </div>
                      <div className="mono text-xs !font-normal text-n-700">
                        {ret.sellerSku} · Line {ret.orderLineId}
                      </div>
                    </div>
                    {ret.orderStatus && <span className="tag tag-accent">{ret.orderStatus}</span>}
                  </div>

                  <div className="grid grid-cols-[repeat(auto-fit,minmax(118px,1fr))] gap-2">
                    <StatTile
                      label="Return Payout"
                      value={fmtSignedPkr(ret.darazPayout)}
                      tone={ret.darazPayout < 0 ? "text-loss" : undefined}
                    />
                    <StatTile
                      label="Item + Sunk Pkg"
                      value={`${fmtPkr(ret.catalogItemCost)} + ${fmtPkr(ret.catalogPkgCost)}`}
                    />
                    <StatTile
                      label="This Statement"
                      value={fmtSignedPkr(ret.netProfit)}
                      tone={ret.netProfit >= 0 ? "text-sage-700" : "text-loss"}
                    />
                    {roundTripProfit !== null && roundTripPayout !== null ? (
                      <StatTile
                        label="Full Round-Trip Net"
                        value={fmtSignedPkr(roundTripProfit)}
                        sub={`Daraz net ${fmtSignedPkr(roundTripPayout)}`}
                        tone={roundTripProfit >= 0 ? "text-sage-700" : "text-loss"}
                        bg={roundTripProfit >= 0 ? "bg-sage-100" : "bg-loss-bg"}
                      />
                    ) : (
                      <StatTile label="Full Round-Trip Net" value="No matched delivery" tone="text-n-700" />
                    )}
                  </div>

                  {/* Interactive Disposition Controls */}
                  <div className="flex flex-wrap items-end gap-x-3 gap-y-2.5">
                    <div className="seg flex flex-[1_1_100%] !rounded-[22px]">
                      <button
                        type="button"
                        aria-pressed={current.disposition === "damaged"}
                        onClick={() =>
                          void onUpdateDisposition({
                            ...current,
                            disposition: "damaged",
                          })
                        }
                        className="seg-opt flex-[1_1_0] text-center"
                      >
                        Damaged / Lost (Rs 0 credit)
                      </button>
                      <button
                        type="button"
                        aria-pressed={current.disposition === "resellable"}
                        onClick={() =>
                          void onUpdateDisposition({
                            ...current,
                            disposition: "resellable",
                          })
                        }
                        className="seg-opt flex-[1_1_0] text-center"
                      >
                        Resellable (+{fmtPkr(ret.catalogItemCost)} credit)
                      </button>
                    </div>

                    <label className="flex flex-[0_1_170px] flex-col gap-1">
                      <span className="text-[11.5px] text-n-700">Claim Recovered (PKR)</span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={current.claimRecovered || ""}
                        placeholder="0"
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value) || 0);
                          void onUpdateDisposition({
                            ...current,
                            claimRecovered: val,
                          });
                        }}
                        className="input !bg-ground"
                      />
                    </label>

                    <label className="flex flex-[1_1_200px] flex-col gap-1">
                      <span className="text-[11.5px] text-n-700">Notes</span>
                      <input
                        type="text"
                        value={current.notes}
                        placeholder="e.g. Seal broken, re-listed as open box"
                        onChange={(e) =>
                          void onUpdateDisposition({
                            ...current,
                            notes: e.target.value,
                          })
                        }
                        className="input !bg-ground"
                      />
                    </label>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Canceled Orders & Penalties */}
      {penaltyLines.length > 0 && (
        <section className="card card-pad flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div>
              <h3 className="h-card m-0">Cancellation &amp; Penalty-Only Legs</h3>
              <div className="text-[13px] text-n-700">
                Orders with Rs 0 revenue get Rs 0 item and packaging cost; only penalties affect
                profit.
              </div>
            </div>
            <span
              className={`badge !px-3 !py-1 !text-[13px] ${
                headerStats.penaltyTotal > 0.005
                  ? "bg-sage-100 text-sage-800"
                  : "bg-loss-bg text-loss"
              }`}
            >
              {headerStats.penaltyTotal > 0.005
                ? `${fmtSignedPkr(headerStats.penaltyTotal)} claims recovered`
                : `${fmtSignedPkr(headerStats.penaltyTotal)} net penalties`}
            </span>
          </div>

          <div className="thin-scroll -mx-1.5 overflow-x-auto px-1.5">
            <div className="min-w-[960px]">
              <div className={`grid-head grid ${PEN_COLS} gap-3 px-3 pb-2.5`}>
                <span>Order / Line</span>
                <span>Product</span>
                <span>Statement</span>
                <span>Ledger Entry</span>
                <span className="text-right">Penalty</span>
                <span className="text-right">Net Impact</span>
              </div>
              {penaltyLines.map((p) => {
                const tone =
                  p.netProfit < -0.005
                    ? "text-loss"
                    : p.netProfit > 0.005
                    ? "text-sage-700"
                    : "text-n-700";
                const penTone =
                  p.penalties < -0.005
                    ? "text-loss"
                    : p.penalties > 0.005
                    ? "text-sage-700"
                    : "text-n-700";
                return (
                  <div
                    key={`${p.statementNumber}-${p.orderLineId}`}
                    className={`grid-row row-hover grid ${PEN_COLS} items-center gap-3 px-3 py-2.5`}
                  >
                    <div className="mono min-w-0 text-xs">
                      <div className="truncate">#{p.orderNumber}</div>
                      <div className="truncate !font-normal text-n-700">{p.orderLineId}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="mono truncate text-xs">{p.sellerSku}</div>
                      <div className="truncate text-[12.5px] text-n-700">{p.productName}</div>
                    </div>
                    <div className="mono truncate text-xs !font-normal">{p.statementNumber}</div>
                    <div className="text-[13px] text-n-800">
                      {p.fees.map((f) => f.feeName).join(", ") || p.orderStatus}
                    </div>
                    <div className={`text-right font-medium ${penTone}`}>
                      {fmtSignedPkr(p.penalties)}
                    </div>
                    <div className={`text-right font-semibold ${tone}`}>
                      {fmtSignedPkr(p.netProfit)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

const PEN_COLS =
  "grid-cols-[minmax(170px,1.1fr)_minmax(200px,1.8fr)_130px_minmax(200px,1.6fr)_110px_110px]";

function StatTile({
  label,
  value,
  sub,
  tone,
  bg = "bg-ground",
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
  bg?: string;
}) {
  return (
    <div className={`rounded-[18px] px-3 py-2.5 ${bg}`}>
      <div className="text-[11px] text-n-700">{label}</div>
      <div className={`text-[15px] font-semibold ${tone ?? ""}`}>{value}</div>
      {sub && <div className="text-[11px] text-n-700">{sub}</div>}
    </div>
  );
}
