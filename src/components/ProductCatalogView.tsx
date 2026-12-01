import { useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import { parseProductCatalogFile } from "../lib/csvParser";
import { downloadSampleCatalogCsv, exportCatalogCsv, fmtPkr } from "../lib/format";
import { detectCatalogWarnings } from "../lib/profitEngine";
import type { ProductSku } from "../types/daraz";

interface ProductCatalogViewProps {
  products: ProductSku[];
  onImportProducts: (incoming: ProductSku[], mode: "merge" | "replace") => Promise<void>;
  onUpdateProduct: (sku: ProductSku) => Promise<void>;
  onBulkFillPackaging: (amount: number) => Promise<void>;
  onDeleteProduct: (sellerSku: string) => Promise<void>;
  onNotify: (type: "success" | "error", text: string) => void;
}

export function ProductCatalogView({
  products,
  onImportProducts,
  onUpdateProduct,
  onBulkFillPackaging,
  onDeleteProduct,
  onNotify,
}: ProductCatalogViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [importing, setImporting] = useState(false);
  const [search, setSearch] = useState("");
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [bulkPkgValue, setBulkPkgValue] = useState("40");

  // Add-SKU form state
  const [newSku, setNewSku] = useState({
    sellerSku: "",
    shopSku: "",
    productName: "",
    variationCombo: "",
    costPrice: "",
    packagingCost: "",
    listPrice: "",
  });

  const warnings = useMemo(() => detectCatalogWarnings(products), [products]);
  const warningSkuSet = useMemo(() => new Set(warnings.map((w) => w.sellerSku)), [warnings]);
  const missingPkgCount = useMemo(
    () => products.filter((p) => p.packagingCost <= 0).length,
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (warningsOnly && !warningSkuSet.has(p.sellerSku)) return false;
      if (!q) return true;
      return (
        p.sellerSku.toLowerCase().includes(q) ||
        p.shopSku.toLowerCase().includes(q) ||
        p.productName.toLowerCase().includes(q) ||
        p.variationCombo.toLowerCase().includes(q)
      );
    });
  }, [products, search, warningsOnly, warningSkuSet]);

  async function processFile(file: File) {
    setImporting(true);
    try {
      const parsed = await parseProductCatalogFile(file);
      await onImportProducts(parsed, importMode);
      onNotify(
        "success",
        `Imported ${parsed.length} SKUs from ${file.name} (${
          importMode === "merge" ? "merged" : "replaced catalog"
        }).`
      );
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to parse product file.");
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  }

  async function handleAddSku(e: FormEvent) {
    e.preventDefault();
    const skuKey = newSku.sellerSku.trim();
    if (!skuKey) return;
    await onUpdateProduct({
      sellerSku: skuKey,
      shopSku: newSku.shopSku.trim(),
      productName: newSku.productName.trim() || skuKey,
      variationCombo: newSku.variationCombo.trim(),
      costPrice: Math.max(0, Number(newSku.costPrice) || 0),
      packagingCost: Math.max(0, Number(newSku.packagingCost) || 0),
      listPrice: Math.max(0, Number(newSku.listPrice) || 0),
      status: "active",
    });
    setNewSku({
      sellerSku: "",
      shopSku: "",
      productName: "",
      variationCombo: "",
      costPrice: "",
      packagingCost: "",
      listPrice: "",
    });
    setShowAddForm(false);
    onNotify("success", `Saved SKU ${skuKey} to catalog.`);
  }


  // Presentation-only: warning messages per SKU (for row tooltips)
  const warningTextBySku = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const w of warnings) {
      const list = map.get(w.sellerSku) ?? [];
      list.push(w.message);
      map.set(w.sellerSku, list);
    }
    return map;
  }, [warnings]);

  const addFields: {
    key: keyof typeof newSku;
    label: string;
    placeholder: string;
    type?: string;
    required?: boolean;
  }[] = [
    { key: "sellerSku", label: "Seller SKU *", placeholder: "e.g. TWS-PRO5-BLK", required: true },
    { key: "shopSku", label: "Shop SKU", placeholder: "Optional" },
    { key: "productName", label: "Product Name *", placeholder: "Product name", required: true },
    { key: "variationCombo", label: "Variation", placeholder: "e.g. Black / Large" },
    { key: "costPrice", label: "Cost Price (Rs) *", placeholder: "0", type: "number", required: true },
    { key: "packagingCost", label: "Packaging (Rs) *", placeholder: "0", type: "number", required: true },
    { key: "listPrice", label: "List Price (Rs)", placeholder: "Optional", type: "number" },
  ];

  const bulkVal = Number(bulkPkgValue);
  const bulkDisabled = missingPkgCount === 0 || !Number.isFinite(bulkVal) || bulkVal < 0;

  return (
    <div className="flex flex-col gap-5">
      {/* Header, upload & add SKU */}
      <section className="card card-pad flex flex-col gap-[18px]">
        <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3">
          <div>
            <h2 className="h-page m-0 mb-1">Product Catalog</h2>
            <div className="text-sm text-n-700">
              {products.length} SKUs · item and packaging costs drive every profit figure
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={downloadSampleCatalogCsv} className="btn btn-secondary">
              <FileText className="h-[15px] w-[15px]" strokeWidth={2.75} />
              Sample Template CSV
            </button>
            {products.length > 0 && (
              <button
                type="button"
                onClick={() => exportCatalogCsv(products)}
                className="btn btn-secondary"
              >
                <Download className="h-[15px] w-[15px]" strokeWidth={2.75} />
                Export Catalog CSV
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="btn btn-primary"
            >
              <Plus className="h-[15px] w-[15px]" strokeWidth={2.75} />
              Add SKU
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-stretch gap-3.5">
          {/* Drag & Drop Zone */}
          <div
            role="button"
            tabIndex={0}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
            }}
            className={`dropzone flex flex-[1_1_320px] items-center gap-3.5 rounded-3xl !bg-ground px-5 py-4 text-left hover:!bg-accent-100 ${
              isDragging ? "is-dragging !bg-accent-100" : ""
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,.tsv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void processFile(file);
              }}
            />
            <span className="icon-disc h-[42px] w-[42px] bg-accent-100 text-accent-700">
              <Upload className="h-[18px] w-[18px]" strokeWidth={2.75} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="font-semibold">
                {importing ? "Parsing product sheet..." : "Upload Product Sheet"}
              </span>
              <span className="text-[12.5px] text-n-700">
                .xlsx, .xls or .csv · Seller SKU, Cost Price, Packaging Cost
              </span>
            </span>
          </div>

          {/* Merge vs Replace Mode */}
          <div className="flex flex-[0_1_300px] flex-col justify-center gap-2 rounded-3xl bg-surface px-[18px] py-3">
            <div className="text-xs font-medium text-n-700">Import mode</div>
            <div className="seg self-start !bg-card">
              <button
                type="button"
                aria-pressed={importMode === "merge"}
                onClick={() => setImportMode("merge")}
                className="seg-opt"
              >
                Merge
              </button>
              <button
                type="button"
                aria-pressed={importMode === "replace"}
                onClick={() => setImportMode("replace")}
                className="seg-opt"
              >
                Replace
              </button>
            </div>
            <div className="text-xs text-n-800">
              {importMode === "merge"
                ? "Updates matching SKUs and adds new ones. Nothing is removed."
                : "Replaces the entire catalog with the uploaded sheet."}
            </div>
          </div>
        </div>

        {/* Add SKU Form */}
        {showAddForm && (
          <form
            onSubmit={handleAddSku}
            className="flex flex-col gap-3 rounded-3xl border border-dashed border-n-400 bg-ground p-[18px]"
          >
            <div className="font-semibold">New SKU</div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2.5">
              {addFields.map((f) => (
                <div key={f.key}>
                  <label className="field-label" htmlFor={`new-sku-${f.key}`}>
                    {f.label}
                  </label>
                  <input
                    id={`new-sku-${f.key}`}
                    type={f.type ?? "text"}
                    min={f.type === "number" ? "0" : undefined}
                    step={f.type === "number" ? "any" : undefined}
                    required={f.required}
                    placeholder={f.placeholder}
                    value={newSku[f.key]}
                    onChange={(e) => setNewSku({ ...newSku, [f.key]: e.target.value })}
                    className="input"
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save SKU
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Audit strip */}
      {products.length > 0 && (
        <section className="flex flex-wrap items-stretch gap-4">
          <div className="card flex flex-[1_1_340px] flex-col gap-3 px-5 py-[18px]">
            <div className="text-[13px] font-medium text-n-700">Bulk packaging fill</div>
            <div className="flex flex-wrap items-center gap-2 text-[15px]">
              <span>Fill Rs</span>
              <input
                type="number"
                min="0"
                step="1"
                value={bulkPkgValue}
                onChange={(e) => setBulkPkgValue(e.target.value)}
                className="input !min-h-[34px] !w-[84px] !bg-ground text-center font-semibold"
              />
              <span>
                on <b>{missingPkgCount}</b> SKUs missing packaging
              </span>
            </div>
            <button
              type="button"
              disabled={bulkDisabled}
              onClick={() => {
                const val = Number(bulkPkgValue);
                if (Number.isFinite(val) && val >= 0) {
                  void onBulkFillPackaging(val);
                }
              }}
              className="btn btn-primary self-start"
            >
              <Wand2 className="h-3.5 w-3.5" strokeWidth={2.75} />
              Apply to {missingPkgCount} SKUs
            </button>
          </div>

          <div
            className={`flex flex-[2_1_440px] flex-col gap-2.5 rounded-[28px] border px-5 py-[18px] ${
              warnings.length > 0 ? "border-warn-bd bg-warn-bg" : "border-sage-300 bg-sage-100"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                {warnings.length > 0 ? (
                  <AlertTriangle className="h-[18px] w-[18px] flex-none text-warn" strokeWidth={2.75} />
                ) : (
                  <Check className="h-[18px] w-[18px] flex-none text-sage-700" strokeWidth={2.75} />
                )}
                <span
                  className={`text-[17px] font-semibold tracking-[-0.02em] ${
                    warnings.length > 0 ? "text-warn-ink" : "text-sage-800"
                  }`}
                >
                  {warnings.length > 0
                    ? `${warningSkuSet.size} SKU${warningSkuSet.size === 1 ? " needs" : "s need"} attention`
                    : "Catalog looks clean"}
                </span>
              </div>
              {warnings.length > 0 && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={warningsOnly}
                  onClick={() => setWarningsOnly((v) => !v)}
                  className="flex items-center gap-2 rounded-full border border-divider bg-card py-[5px] pr-3 pl-[5px] text-[13px] font-medium text-ink"
                >
                  <span
                    className={`switch-track ${warningsOnly ? "switch-on !bg-accent" : ""}`}
                    aria-hidden
                  >
                    <span className="switch-knob" />
                  </span>
                  Warnings Only
                </button>
              )}
            </div>
            <div className="flex flex-col gap-1">
              {warnings.length === 0 ? (
                <div className="text-[13px] text-sage-800">
                  Every SKU has a cost and packaging price, and no Excel drag-fill patterns were
                  found.
                </div>
              ) : (
                <>
                  {warnings.slice(0, 4).map((w, idx) => (
                    <div
                      key={`${w.sellerSku}-${w.type}-${idx}`}
                      className="flex gap-2 text-[13px] text-warn-ink"
                    >
                      <span className="mt-2 h-1.5 w-1.5 flex-none rounded-full bg-warn-dot" />
                      <span className="text-pretty">
                        <span className="mono">{w.sellerSku}</span>: {w.message}
                      </span>
                    </div>
                  ))}
                  {warnings.length > 4 && (
                    <div className="flex gap-2 text-[13px] font-semibold text-warn-ink">
                      <span className="mt-2 h-1.5 w-1.5 flex-none rounded-full bg-warn-dot" />
                      <span>
                        ...and {warnings.length - 4} more. Turn on Warnings Only to edit them inline.
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Editable Catalog Table */}
      <section className="card card-pad flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-1.5">
          <div className="relative w-full max-w-[420px] sm:w-80">
            <Search
              className="pointer-events-none absolute top-2.5 left-3.5 h-4 w-4 text-n-600"
              strokeWidth={2.75}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SellerSKU, Shop SKU, product..."
              className="input !bg-ground !pl-[38px]"
            />
          </div>
          <div className="text-[13px] text-n-700">
            Showing <b className="text-ink">{filteredProducts.length}</b> of{" "}
            <b className="text-ink">{products.length}</b> SKUs · click Cost or Packaging to edit
          </div>
        </div>

        {products.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
            <span className="icon-disc h-12 w-12 bg-surface text-n-700">
              <FileSpreadsheet className="h-5 w-5" strokeWidth={2.75} />
            </span>
            <div className="mt-1 font-semibold">No products uploaded yet</div>
            <div className="text-[13px] text-n-700">
              Upload your Product Cost Sheet above, or download the Sample Template CSV to see the
              columns.
            </div>
          </div>
        ) : (
          <div className="thin-scroll -mx-1.5 overflow-x-auto px-1.5">
            <div className="min-w-[1120px]">
              <div className={`grid-head grid ${CAT_COLS} gap-2 px-1.5 pb-2.5`}>
                <span className="pl-2.5">Seller SKU</span>
                <span className="pl-2.5">Shop SKU</span>
                <span className="pl-2.5">Product Name</span>
                <span className="pl-2.5">Variation</span>
                <span className="pr-2.5 text-right">Cost Price</span>
                <span className="pr-2.5 text-right">Packaging</span>
                <span className="pr-2.5 text-right">List Price</span>
                <span />
                <span />
              </div>
              {filteredProducts.map((p) => {
                const warnTexts = warningTextBySku.get(p.sellerSku);
                const hasWarn = warningSkuSet.has(p.sellerSku);
                return (
                  <div
                    key={p.sellerSku}
                    className={`grid-row grid ${CAT_COLS} items-center gap-2 rounded-[14px] px-1.5 py-[5px]`}
                  >
                    <div className="mono truncate px-2.5 text-[12.5px]" title={p.sellerSku}>
                      {p.sellerSku}
                    </div>
                    <div
                      className="mono truncate px-2.5 text-xs !font-normal text-n-700"
                      title={p.shopSku}
                    >
                      {p.shopSku || "—"}
                    </div>
                    <div className="truncate px-2.5" title={p.productName}>
                      {p.productName || "—"}
                    </div>
                    <div className="truncate px-2.5 text-[13px] text-n-800" title={p.variationCombo}>
                      {p.variationCombo || "—"}
                    </div>
                    <NumericCell
                      value={p.costPrice}
                      warning={p.costPrice <= 0}
                      bold
                      onCommit={(val) => {
                        if (val !== p.costPrice) {
                          void onUpdateProduct({ ...p, costPrice: val });
                        }
                      }}
                    />
                    <NumericCell
                      value={p.packagingCost}
                      warning={p.packagingCost <= 0}
                      onCommit={(val) => {
                        if (val !== p.packagingCost) {
                          void onUpdateProduct({ ...p, packagingCost: val });
                        }
                      }}
                    />
                    <div className="truncate px-2.5 text-right text-n-800">
                      {p.listPrice > 0 ? fmtPkr(p.listPrice) : "—"}
                    </div>
                    <span
                      title={warnTexts ? warnTexts.join("\n") : "No issues"}
                      className={`icon-disc h-7 w-7 ${
                        hasWarn ? "bg-warn-bg text-warn" : "bg-sage-100 text-sage-700"
                      }`}
                    >
                      {hasWarn ? (
                        <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2.75} />
                      ) : (
                        <Check className="h-3.5 w-3.5" strokeWidth={2.75} />
                      )}
                    </span>
                    <button
                      type="button"
                      title={`Delete ${p.sellerSku}`}
                      onClick={() => {
                        if (window.confirm(`Remove SKU "${p.sellerSku}" from your catalog?`)) {
                          void onDeleteProduct(p.sellerSku);
                        }
                      }}
                      className="icon-btn !h-[30px] !w-[30px]"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={2.75} />
                    </button>
                  </div>
                );
              })}
              {filteredProducts.length === 0 && (
                <div className="p-7 text-center text-n-700">No SKUs match this filter.</div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

const CAT_COLS =
  "grid-cols-[minmax(170px,1.3fr)_140px_minmax(200px,2fr)_130px_112px_104px_120px_36px_36px]";

function NumericCell({
  value,
  warning,
  bold = false,
  onCommit,
}: {
  value: number;
  warning: boolean;
  bold?: boolean;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  const displayValue = draft !== null ? draft : String(value);

  function commit() {
    if (draft === null) return;
    const parsed = Number(draft);
    const cleaned = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : value;
    setDraft(null);
    onCommit(cleaned);
  }

  return (
    <input
      type="number"
      min="0"
      step="any"
      placeholder="—"
      value={displayValue}
      onFocus={() => setDraft(String(value))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
      className={`cell-input text-right ${bold ? "font-medium" : ""} ${warning ? "is-warn" : ""}`}
    />
  );
}
