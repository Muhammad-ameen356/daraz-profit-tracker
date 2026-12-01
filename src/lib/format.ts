import type { ProductSku } from "../types/daraz";

export function fmtNum(n: number, decimals = 2): string {
  return n.toLocaleString("en-PK", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtPkr(n: number): string {
  const abs = fmtNum(Math.abs(n), 2);
  return n < 0 ? `-Rs ${abs}` : `Rs ${abs}`;
}

export function fmtSignedPkr(n: number): string {
  if (Math.abs(n) < 0.005) return "Rs 0.00";
  const abs = fmtNum(Math.abs(n), 2);
  return n > 0 ? `+Rs ${abs}` : `-Rs ${abs}`;
}

export function fmtPct(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  return `${n.toFixed(1)}%`;
}

const MONTHS: Record<string, { num: string; label: string }> = {
  jan: { num: "01", label: "Jan" },
  feb: { num: "02", label: "Feb" },
  mar: { num: "03", label: "Mar" },
  apr: { num: "04", label: "Apr" },
  may: { num: "05", label: "May" },
  jun: { num: "06", label: "Jun" },
  jul: { num: "07", label: "Jul" },
  aug: { num: "08", label: "Aug" },
  sep: { num: "09", label: "Sep" },
  oct: { num: "10", label: "Oct" },
  nov: { num: "11", label: "Nov" },
  dec: { num: "12", label: "Dec" },
};

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Extracts a sortable YYYY-MM month key from a Daraz statement period like "02 Nov 2026 - 08 Nov 2026".
 * Returns "" when no parseable date is present.
 */
export function getStatementMonthKey(statementPeriod: string): string {
  if (!statementPeriod) return "";
  const startPart = statementPeriod.split("-")[0]?.trim() || statementPeriod;
  const match = startPart.match(/\b(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\b/);
  if (!match) return "";
  const mon = MONTHS[match[2].slice(0, 3).toLowerCase()];
  if (!mon) return "";
  return `${match[3]}-${mon.num}`;
}

export function formatMonthKey(monthKey: string): string {
  const m = monthKey.match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthKey;
  const idx = Number(m[2]) - 1;
  return `${MONTH_LABELS[idx] ?? m[2]} ${m[1]}`;
}

export function pctOf(part: number, whole: number): string {
  if (whole <= 0.001) return "—";
  return `${((part / whole) * 100).toFixed(1)}%`;
}

export function downloadTextFile(content: string, fileName: string, mimeType = "text/csv;charset=utf-8;"): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadSampleCatalogCsv(): void {
  const rows = [
    ["SellerSKU", "Shop SKU", "*Product Name(English)", "Variations Combo", "Cost Price", "Packaging Cost", "*Price", "status"],
    ["SKU-001-BLK", "100001_PK-200001", "Example Phone Case Matte", "Color: Black", "220", "40", "599", "active"],
    ["SKU-001-BLU", "100001_PK-200002", "Example Phone Case Matte", "Color: Navy Blue", "220", "40", "599", "active"],
    ["SKU-002-STD", "100002_PK-200003", "Example Wireless Earbuds Pro", "Standard", "750", "80", "1699", "active"],
  ];
  const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
  downloadTextFile(csv, "daraz_product_catalog_template.csv");
}

export function exportCatalogCsv(products: ProductSku[]): void {
  const header = [
    "SellerSKU",
    "Shop SKU",
    "*Product Name(English)",
    "Variations Combo",
    "Cost Price",
    "Packaging Cost",
    "*Price",
    "status",
  ];
  const lines = [
    header.map(csvEscape).join(","),
    ...products.map((p) =>
      [
        p.sellerSku,
        p.shopSku,
        p.productName,
        p.variationCombo,
        String(p.costPrice),
        String(p.packagingCost),
        String(p.listPrice),
        p.status,
      ]
        .map(csvEscape)
        .join(",")
    ),
  ];
  downloadTextFile(lines.join("\n"), "daraz_product_catalog_export.csv");
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
