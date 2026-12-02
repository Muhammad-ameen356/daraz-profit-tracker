import Papa from "papaparse";
import * as XLSX from "xlsx";
import type {
  FeeBucket,
  ImportedStatement,
  OverheadEntry,
  ProductSku,
  StatementOrderLine,
} from "../types/daraz";

export function classifyFeeName(rawName: string): FeeBucket {
  const fn = rawName.trim().toLowerCase();

  if (
    fn.includes("product price") ||
    fn.includes("item price") ||
    fn.includes("merchandise")
  ) {
    return "revenue";
  }

  // Shipping legs (buyer paid, shipping fee, shipping discount/voucher) — NOT "Free Shipping Max Fee"
  if (
    fn === "shipping fee" ||
    fn.includes("shipping fee paid") ||
    fn.includes("shipping fee discount") ||
    fn.includes("shipping fee voucher") ||
    fn.includes("shipping fee refund") ||
    fn.includes("shipping fee subsidy") ||
    fn.includes("reversal of shipping fee")
  ) {
    return "netShipping";
  }

  if (fn.includes("withholding") || /\bwht\b/.test(fn) || fn.includes("advance tax")) {
    return "taxWithheld";
  }

  if (fn.includes("penalt") || fn.includes("breach")) return "penalties";

  // Check promo/marketing/affiliate BEFORE commission so "Sponsored Affiliate Commission" lands in promoFees
  if (
    fn.includes("voucher") ||
    fn.includes("coins") ||
    fn.includes("promo") ||
    fn.includes("flash sale") ||
    fn.includes("cashback") ||
    fn.includes("affiliate") ||
    fn.includes("sponsored") ||
    fn.includes("marketing") ||
    fn.includes("ams")
  ) {
    return "promoFees";
  }

  if (
    fn.includes("commission") ||
    fn.includes("payment fee") ||
    fn.includes("handling fee") ||
    fn.includes("free shipping max") ||
    fn.includes("service fee") ||
    fn.includes("program fee")
  ) {
    return "platformFees";
  }

  return "otherFees";
}

export function isPendingReleaseStatus(releaseStatus: string | undefined): boolean {
  if (!releaseStatus) return false;
  const s = releaseStatus.trim().toLowerCase();
  if (!s) return false;
  return (
    s.includes("ready") ||
    s.includes("pending") ||
    s.includes("unreleased") ||
    s.includes("hold") ||
    s.includes("processing")
  );
}

export function isKnownReleasedStatus(releaseStatus: string | undefined): boolean {
  if (!releaseStatus) return false;
  const s = releaseStatus.trim().toLowerCase();
  if (!s) return false;
  return (
    s === "released" ||
    s.includes("released") ||
    s.includes("paid") ||
    s.includes("settled") ||
    s.includes("completed")
  );
}

function parseNumber(val: unknown): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (val === null || val === undefined) return 0;
  const cleaned = String(val).replace(/,/g, "").trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function detectDelimiter(headerLine: string): ";" | "," | "\t" {
  const semis = (headerLine.match(/;/g) || []).length;
  const commas = (headerLine.match(/,/g) || []).length;
  const tabs = (headerLine.match(/\t/g) || []).length;
  if (tabs > semis && tabs > commas) return "\t";
  return semis >= commas ? ";" : ",";
}

function findColumn(
  headers: string[],
  candidates: string[],
  excludeSubstrings: string[] = []
): string | null {
  const normalized = new Map<string, string>();
  for (const h of headers) {
    normalized.set(h.replace(/^\uFEFF/, "").trim().toLowerCase(), h);
  }
  for (const c of candidates) {
    const found = normalized.get(c.toLowerCase());
    if (found !== undefined) return found;
  }
  // Fallback: substring match (excluding disallowed keywords such as "vat" / "wht")
  for (const c of candidates) {
    const cl = c.toLowerCase();
    for (const [norm, orig] of normalized.entries()) {
      if (excludeSubstrings.some((ex) => norm.includes(ex))) continue;
      if (norm.includes(cl)) return orig;
    }
  }
  return null;
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val).trim();
}

/**
 * Recomputes a worksheet's `!ref` bounding range from all actual populated cells.
 * Many Daraz / Alibaba Excel exports write an incorrect `<dimension ref="A1:A191"/>`
 * tag that truncates columns B..S when SheetJS reads `!ref`.
 */
export function repairWorksheetRange(sheet: XLSX.WorkSheet): void {
  let minR = Infinity;
  let minC = Infinity;
  let maxR = -1;
  let maxC = -1;
  for (const key of Object.keys(sheet)) {
    if (key.startsWith("!")) continue;
    const addr = XLSX.utils.decode_cell(key);
    if (addr.r < minR) minR = addr.r;
    if (addr.c < minC) minC = addr.c;
    if (addr.r > maxR) maxR = addr.r;
    if (addr.c > maxC) maxC = addr.c;
  }
  if (maxR >= 0 && maxC >= 0) {
    sheet["!ref"] = XLSX.utils.encode_range({
      s: { r: minR, c: minC },
      e: { r: maxR, c: maxC },
    });
  }
}

/**
 * Core parser: converts an array of statement row records (from CSV or Excel)
 * into grouped ImportedStatement objects (one per unique Statement Number).
 */
export function parseDarazStatementRecords(
  rows: Record<string, unknown>[],
  headers: string[],
  fileName = "statement.csv"
): ImportedStatement[] {
  const colFeeName = findColumn(headers, ["Fee Name"]);
  const colAmount = findColumn(
    headers,
    [
      "Amount(Include Tax)",
      "Amount (Include Tax)",
      "Est Release Amount(Include Tax)",
      "Est Release Amount (Include Tax)",
      "Amount",
    ],
    ["vat", "wht", "tax"]
  );
  const colOrderNumber = findColumn(headers, ["Order Number", "Order No."]);

  if (!colFeeName || !colAmount || !colOrderNumber) {
    throw new Error(
      "Could not recognize Daraz statement headers. Expected columns: 'Fee Name', 'Amount(Include Tax)' (or 'Est Release Amount(Include Tax)'), and 'Order Number'."
    );
  }

  const colStmtNum = findColumn(headers, ["Statement Number"]);
  const colStmtPeriod = findColumn(headers, ["Statement Period"]);
  const colTxnDate = findColumn(headers, ["Transaction Date"]);
  const colVat = findColumn(headers, ["VAT Amount"]);
  const colWhtAmount = findColumn(headers, ["WHT Amount", "Withholding Tax Amount"]);
  const colWhtIncluded = findColumn(headers, ["WHT included in Amount", "WHT Included"]);
  const colReleaseStatus = findColumn(headers, ["Release Status"]);
  const colReleaseDate = findColumn(headers, ["Release Date"]);
  const colComment = findColumn(headers, ["Comment"]);
  const colOrderDate = findColumn(headers, ["Order Creation Date", "Order Date"]);
  const colOrderLineId = findColumn(headers, ["Order Line ID", "Order Item ID"]);
  const colSellerSku = findColumn(headers, ["Seller SKU", "SellerSKU"]);
  const colLazadaSku = findColumn(headers, ["Lazada SKU", "Shop SKU"]);
  const colOrderStatus = findColumn(headers, ["Order Status"]);
  const colProductName = findColumn(headers, ["Product Name"]);

  // Group by Statement Number first (supports multi-statement exports)
  const stmtMap = new Map<
    string,
    {
      statementNumber: string;
      statementPeriod: string;
      rowCount: number;
      lineMap: Map<string, StatementOrderLine>;
      overheadEntries: OverheadEntry[];
      overheadTotal: number;
      releasedPayout: number;
      pendingPayout: number;
      separateWhtRowCount: number;
      separateWhtTotal: number;
      unknownReleaseStatuses: Set<string>;
    }
  >();

  for (const row of rows) {
    const feeName = cellToString(row[colFeeName]);
    const rawAmount = row[colAmount];
    if (!feeName && (rawAmount === undefined || rawAmount === null || rawAmount === "")) continue;

    const amount = parseNumber(rawAmount);
    const vat = colVat ? parseNumber(row[colVat]) : 0;
    const whtAmount = colWhtAmount ? parseNumber(row[colWhtAmount]) : 0;
    const whtIncluded = colWhtIncluded ? cellToString(row[colWhtIncluded]) : "";
    const stmtNum =
      (colStmtNum ? cellToString(row[colStmtNum]) : "") ||
      fileName.replace(/\.(csv|txt|xlsx|xls)$/i, "");
    const stmtPeriod = colStmtPeriod ? cellToString(row[colStmtPeriod]) : "";
    const txnDate = colTxnDate ? cellToString(row[colTxnDate]) : "";
    const releaseStatus = colReleaseStatus ? cellToString(row[colReleaseStatus]) : "";
    const releaseDate = colReleaseDate ? cellToString(row[colReleaseDate]) : "";
    const comment = colComment ? cellToString(row[colComment]) : "";
    const orderNumber = cellToString(row[colOrderNumber]);
    const orderLineId =
      (colOrderLineId ? cellToString(row[colOrderLineId]) : "") || orderNumber;

    if (!stmtMap.has(stmtNum)) {
      stmtMap.set(stmtNum, {
        statementNumber: stmtNum,
        statementPeriod: stmtPeriod,
        rowCount: 0,
        lineMap: new Map(),
        overheadEntries: [],
        overheadTotal: 0,
        releasedPayout: 0,
        pendingPayout: 0,
        separateWhtRowCount: 0,
        separateWhtTotal: 0,
        unknownReleaseStatuses: new Set(),
      });
    }
    const stmt = stmtMap.get(stmtNum)!;
    stmt.rowCount += 1;
    if (!stmt.statementPeriod && stmtPeriod) stmt.statementPeriod = stmtPeriod;

    // Flag if Daraz ever begins reporting WHT separately outside Amount(Include Tax)
    if (Math.abs(whtAmount) > 0.001 && whtIncluded.toLowerCase() !== "yes") {
      stmt.separateWhtRowCount += 1;
      stmt.separateWhtTotal = round2(stmt.separateWhtTotal + whtAmount);
    }

    if (isPendingReleaseStatus(releaseStatus)) {
      stmt.pendingPayout = round2(stmt.pendingPayout + amount);
    } else {
      stmt.releasedPayout = round2(stmt.releasedPayout + amount);
      if (releaseStatus && !isKnownReleasedStatus(releaseStatus)) {
        stmt.unknownReleaseStatuses.add(releaseStatus);
      }
    }

    // Store-level / non-order charges (e.g., Sponsored Search Ads, storage fees)
    if (!orderNumber) {
      stmt.overheadEntries.push({
        statementNumber: stmtNum,
        transactionDate: txnDate,
        releaseStatus,
        releaseDate,
        feeName,
        amountIncTax: round2(amount),
        vatAmount: vat,
        comment,
      });
      stmt.overheadTotal = round2(stmt.overheadTotal + amount);
      continue;
    }

    const lineKey = `${orderNumber}__${orderLineId}`;
    if (!stmt.lineMap.has(lineKey)) {
      stmt.lineMap.set(lineKey, {
        statementNumber: stmtNum,
        statementPeriod: stmtPeriod,
        orderNumber,
        orderLineId,
        orderCreationDate: colOrderDate ? cellToString(row[colOrderDate]) : "",
        transactionDate: txnDate,
        orderStatus: colOrderStatus ? cellToString(row[colOrderStatus]) || "Delivered" : "Delivered",
        releaseStatus,
        releaseDate,
        sellerSku: colSellerSku ? cellToString(row[colSellerSku]) : "",
        lazadaSku: colLazadaSku ? cellToString(row[colLazadaSku]) : "",
        productName: colProductName ? cellToString(row[colProductName]) : "",
        revenue: 0,
        grossSalesRevenue: 0,
        refundRevenue: 0,
        netShipping: 0,
        platformFees: 0,
        promoFees: 0,
        incomeTaxWht: 0,
        salesTaxWht: 0,
        taxWithheld: 0,
        penalties: 0,
        otherFees: 0,
        darazPayout: 0,
        fees: [],
      });
    }

    const line = stmt.lineMap.get(lineKey)!;
    // Preserve pending status if any ledger row on the line is still awaiting release
    if (isPendingReleaseStatus(releaseStatus)) {
      line.releaseStatus = releaseStatus;
    } else if (!line.releaseStatus && releaseStatus) {
      line.releaseStatus = releaseStatus;
    }
    if (!line.releaseDate && releaseDate) line.releaseDate = releaseDate;

    const bucket = classifyFeeName(feeName);
    line.fees.push({
      feeName,
      bucket,
      amountIncTax: round2(amount),
      vatAmount: vat,
      transactionDate: txnDate,
      comment,
    });

    line.darazPayout = round2(line.darazPayout + amount);
    switch (bucket) {
      case "revenue":
        line.revenue = round2(line.revenue + amount);
        if (amount > 0) {
          line.grossSalesRevenue = round2((line.grossSalesRevenue ?? 0) + amount);
        } else if (amount < 0) {
          line.refundRevenue = round2((line.refundRevenue ?? 0) + amount);
        }
        break;
      case "netShipping":
        line.netShipping = round2(line.netShipping + amount);
        break;
      case "platformFees":
        line.platformFees = round2(line.platformFees + amount);
        break;
      case "promoFees":
        line.promoFees = round2(line.promoFees + amount);
        break;
      case "taxWithheld":
        line.taxWithheld = round2(line.taxWithheld + amount);
        if (
          feeName.toLowerCase().includes("income") ||
          feeName.toLowerCase().includes("advance tax") ||
          feeName.toLowerCase().includes("236")
        ) {
          line.incomeTaxWht = round2(line.incomeTaxWht + amount);
        } else {
          line.salesTaxWht = round2(line.salesTaxWht + amount);
        }
        break;
      case "penalties":
        line.penalties = round2(line.penalties + amount);
        break;
      case "otherFees":
        line.otherFees = round2(line.otherFees + amount);
        break;
    }
  }

  const results: ImportedStatement[] = [];
  const now = new Date().toISOString();
  for (const s of stmtMap.values()) {
    results.push({
      statementNumber: s.statementNumber,
      statementPeriod: s.statementPeriod,
      fileName,
      rowCount: s.rowCount,
      importedAt: now,
      lines: Array.from(s.lineMap.values()),
      overheadEntries: s.overheadEntries,
      overheadTotal: round2(s.overheadTotal),
      releasedPayout: round2(s.releasedPayout),
      pendingPayout: round2(s.pendingPayout),
      separateWhtRowCount: s.separateWhtRowCount,
      separateWhtTotal: round2(s.separateWhtTotal),
      unknownReleaseStatuses: Array.from(s.unknownReleaseStatuses),
    });
  }

  if (results.length === 0) {
    throw new Error("No valid transaction rows were found in the statement file.");
  }

  return results;
}

/**
 * Locates the actual Daraz header row in CSV text, skipping any download-summary
 * preamble lines emitted by Daraz's "To Release" / "Order Overview" exports
 * (e.g. `Download at 25 Apr 2026 ...,the total to release amount is PKR ...`).
 */
function stripCsvPreamble(cleanText: string): { csvBody: string; headerLine: string } {
  const rawLines = cleanText.split(/\r?\n/);
  const maxScan = Math.min(rawLines.length, 15);
  for (let i = 0; i < maxScan; i++) {
    const candidate = rawLines[i].replace(/^\uFEFF/, "").trim();
    if (!candidate) continue;
    const lower = candidate.toLowerCase();
    if (
      lower.includes("fee name") &&
      (lower.includes("order number") || lower.includes("order no") || lower.includes("amount"))
    ) {
      return {
        csvBody: rawLines.slice(i).join("\n"),
        headerLine: candidate,
      };
    }
  }
  const firstNonEmpty = rawLines.find((l) => l.trim().length > 0) || "";
  return { csvBody: cleanText, headerLine: firstNonEmpty };
}

/**
 * Parses any Daraz / Lazada weekly transaction statement CSV (';' or ',' delimited,
 * with or without UTF-8 BOM, quoted fields, or Daraz "To Release" preamble rows).
 * If a CSV contains multiple Statement Numbers, returns one ImportedStatement per Statement Number.
 */
export function parseDarazStatementCsv(
  rawText: string,
  fileName = "statement.csv"
): ImportedStatement[] {
  const cleanText = rawText.replace(/^\uFEFF/, "").trim();
  if (!cleanText) {
    throw new Error("The statement file is empty.");
  }

  const { csvBody, headerLine } = stripCsvPreamble(cleanText);
  const delimiter = detectDelimiter(headerLine);

  const parsed = Papa.parse<Record<string, unknown>>(csvBody, {
    header: true,
    delimiter,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.replace(/^\uFEFF/, "").trim(),
  });

  if (parsed.errors.length > 0 && parsed.data.length === 0) {
    throw new Error(`CSV parse error: ${parsed.errors[0].message}`);
  }

  const headers = parsed.meta.fields || [];
  return parseDarazStatementRecords(parsed.data, headers, fileName);
}

/**
 * Parses an uploaded Daraz weekly statement file (.csv, .txt, .xlsx, or .xls).
 */
export async function parseDarazStatementFile(file: File): Promise<ImportedStatement[]> {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (ext === "xlsx" || ext === "xls") {
    const buf = await file.arrayBuffer();
    const workbook = XLSX.read(buf, { type: "array" });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) throw new Error("Excel statement workbook has no sheets.");
    const sheet = workbook.Sheets[sheetName];
    repairWorksheetRange(sheet);

    // Scan top rows in case Excel export includes a summary preamble banner before headers
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
      raw: true,
    });
    if (aoa.length === 0) throw new Error("Excel statement sheet is empty.");

    let headerRowIdx = 0;
    const maxScan = Math.min(aoa.length, 15);
    for (let i = 0; i < maxScan; i++) {
      const cells = (aoa[i] || []).map((c) => String(c ?? "").trim().toLowerCase());
      if (
        cells.some((c) => c === "fee name" || c.includes("fee name")) &&
        cells.some((c) => c.includes("order number") || c.includes("order no") || c.includes("amount"))
      ) {
        headerRowIdx = i;
        break;
      }
    }

    const headers = (aoa[headerRowIdx] || []).map((h) => String(h ?? "").replace(/^\uFEFF/, "").trim());
    const rows: Record<string, unknown>[] = [];
    for (let r = headerRowIdx + 1; r < aoa.length; r++) {
      const rawRow = aoa[r] || [];
      const rec: Record<string, unknown> = {};
      let hasData = false;
      for (let c = 0; c < headers.length; c++) {
        const key = headers[c];
        if (!key) continue;
        const val = rawRow[c] ?? "";
        if (val !== "") hasData = true;
        rec[key] = val;
      }
      if (hasData) rows.push(rec);
    }

    if (rows.length === 0) throw new Error("Excel statement sheet is empty.");
    return parseDarazStatementRecords(rows, headers, file.name);
  }

  const text = await file.text();
  return parseDarazStatementCsv(text, file.name);
}

/**
 * Parses a product cost catalog from an array of record objects (from CSV or Excel).
 * Works directly with Daraz's native Product Export format AND custom sheets.
 */
export function parseProductRecords(
  records: Record<string, unknown>[],
  headers: string[]
): ProductSku[] {
  const colSellerSku = findColumn(headers, ["SellerSKU", "Seller SKU", "SKU"]);
  const colShopSku = findColumn(headers, ["Shop SKU", "Lazada SKU", "Daraz SKU"]);

  if (!colSellerSku && !colShopSku) {
    throw new Error(
      "Could not find a SKU column. Expected 'SellerSKU' / 'Seller SKU' or 'Shop SKU'."
    );
  }

  const colProductName = findColumn(headers, [
    "*Product Name(English)",
    "Product Name",
    "Name",
    "Title",
  ]);
  const colVariation = findColumn(headers, [
    "Variations Combo",
    "Variation",
    "Variant",
    "Combo",
  ]);
  const colCostPrice = findColumn(headers, [
    "Cost Price",
    "Item Cost",
    "Unit Cost",
    "Purchase Price",
    "COGS",
    "Cost",
  ]);
  const colPackagingCost = findColumn(headers, [
    "Packaging Cost",
    "Packaging Price",
    "Packing Cost",
    "Packaging",
  ]);
  const colListPrice = findColumn(headers, ["*Price", "Selling Price", "Price"]);
  const colStatus = findColumn(headers, ["status", "Status"]);

  const skuMap = new Map<string, ProductSku>();

  for (const row of records) {
    const sellerSku = colSellerSku ? String(row[colSellerSku] ?? "").trim() : "";
    const shopSku = colShopSku ? String(row[colShopSku] ?? "").trim() : "";
    const primaryKey = sellerSku || shopSku;
    if (!primaryKey) continue;

    skuMap.set(primaryKey, {
      sellerSku: primaryKey,
      shopSku,
      productName: colProductName ? String(row[colProductName] ?? "").trim() : "",
      variationCombo: colVariation ? String(row[colVariation] ?? "").trim() : "",
      costPrice: colCostPrice ? Math.max(0, round2(parseNumber(row[colCostPrice]))) : 0,
      packagingCost: colPackagingCost
        ? Math.max(0, round2(parseNumber(row[colPackagingCost])))
        : 0,
      listPrice: colListPrice ? Math.max(0, round2(parseNumber(row[colListPrice]))) : 0,
      status: colStatus ? String(row[colStatus] ?? "active").trim() || "active" : "active",
    });
  }

  if (skuMap.size === 0) {
    throw new Error("No product rows with valid SKUs were found in this file.");
  }

  return Array.from(skuMap.values());
}

/**
 * Parses an uploaded Product Catalog file (.xlsx, .xls, or .csv).
 */
export async function parseProductCatalogFile(file: File): Promise<ProductSku[]> {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";

  if (ext === "xlsx" || ext === "xls") {
    const buf = await file.arrayBuffer();
    const workbook = XLSX.read(buf, { type: "array" });
    // Prefer first visible sheet (e.g., Sheet1)
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) throw new Error("Excel workbook has no sheets.");
    const sheet = workbook.Sheets[sheetName];
    repairWorksheetRange(sheet);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: "",
      raw: true,
    });
    if (rows.length === 0) throw new Error("Excel sheet is empty.");
    const headers = Object.keys(rows[0]);
    return parseProductRecords(rows, headers);
  }

  // CSV / TSV
  const text = (await file.text()).replace(/^\uFEFF/, "").trim();
  const firstNl = text.search(/\r?\n/);
  const headerLine = firstNl >= 0 ? text.slice(0, firstNl) : text;
  const delimiter = detectDelimiter(headerLine);

  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    delimiter,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.replace(/^\uFEFF/, "").trim(),
  });
  const headers = parsed.meta.fields || [];
  return parseProductRecords(parsed.data, headers);
}
