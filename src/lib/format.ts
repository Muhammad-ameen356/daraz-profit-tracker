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
