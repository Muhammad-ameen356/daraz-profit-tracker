import type {
  ImportedStatement,
  ProductSku,
  ReturnDisposition,
} from "../types/daraz";
import { supabase } from "./supabase";

const LOCAL_KEYS = {
  products: "dps_local_products_v1",
  statements: "dps_local_statements_v1",
  dispositions: "dps_local_dispositions_v1",
};

const IDB_NAME = "daraz_profit_studio_v1";
const IDB_STORE = "kv";
const IDB_STATEMENTS_KEY = "statements";

export interface LocalSaveResult {
  ok: boolean;
  usedIndexedDb?: boolean;
  error?: string;
}

export interface WorkspaceData {
  products: ProductSku[];
  statements: ImportedStatement[];
  dispositions: Record<string, ReturnDisposition>;
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB"));
  });
}

export async function loadLocalStatementsIdb(): Promise<ImportedStatement[]> {
  try {
    const db = await openIdb();
    return await new Promise<ImportedStatement[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(IDB_STATEMENTS_KEY);
      req.onsuccess = () => {
        const val = req.result;
        resolve(Array.isArray(val) ? (val as ImportedStatement[]) : []);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function saveLocalStatementsIdb(statements: ImportedStatement[]): Promise<boolean> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(statements, IDB_STATEMENTS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

async function clearLocalStatementsIdb(): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(IDB_STATEMENTS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

// ============================================================================
// LOCAL BROWSER SESSION STORAGE (Guest Mode — No Sign-In Required)
// ============================================================================

export function loadLocalWorkspace(): WorkspaceData {
  try {
    const products = JSON.parse(localStorage.getItem(LOCAL_KEYS.products) || "[]");
    const statements = JSON.parse(localStorage.getItem(LOCAL_KEYS.statements) || "[]");
    const dispositions = JSON.parse(localStorage.getItem(LOCAL_KEYS.dispositions) || "{}");
    return {
      products: Array.isArray(products) ? products : [],
      statements: Array.isArray(statements) ? statements : [],
      dispositions: dispositions && typeof dispositions === "object" ? dispositions : {},
    };
  } catch {
    return { products: [], statements: [], dispositions: {} };
  }
}

export function saveLocalProducts(products: ProductSku[]): LocalSaveResult {
  try {
    localStorage.setItem(LOCAL_KEYS.products, JSON.stringify(products));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Browser storage quota exceeded while saving products.",
    };
  }
}

/**
 * Persists statements locally. Uses localStorage when within quota and seamlessly falls back
 * to IndexedDB when large multi-year statement sets exceed the ~5 MB localStorage cap.
 */
export async function saveLocalStatements(
  statements: ImportedStatement[]
): Promise<LocalSaveResult> {
  try {
    const serialized = JSON.stringify(statements);
    // Proactively use IndexedDB above 3.5 MB to leave localStorage headroom for catalog & dispositions
    if (serialized.length > 3_500_000) {
      const idbOk = await saveLocalStatementsIdb(statements);
      if (idbOk) {
        try {
          localStorage.removeItem(LOCAL_KEYS.statements);
        } catch {}
        return { ok: true, usedIndexedDb: true };
      }
    }
    localStorage.setItem(LOCAL_KEYS.statements, serialized);
    // Keep IndexedDB in sync / cleared so stale overflow never shadows newer localStorage data
    void clearLocalStatementsIdb();
    return { ok: true };
  } catch {
    const idbOk = await saveLocalStatementsIdb(statements);
    if (idbOk) {
      try {
        localStorage.removeItem(LOCAL_KEYS.statements);
      } catch {}
      return { ok: true, usedIndexedDb: true };
    }
    return {
      ok: false,
      error:
        "Browser storage is full — these statements are loaded for now, but sign in to Cloud Sync or remove older weeks to persist across refreshes.",
    };
  }
}

export function saveLocalDispositions(
  dispositions: Record<string, ReturnDisposition>
): LocalSaveResult {
  try {
    localStorage.setItem(LOCAL_KEYS.dispositions, JSON.stringify(dispositions));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Browser storage quota exceeded while saving return statuses.",
    };
  }
}

export function clearLocalWorkspace(): void {
  try {
    localStorage.removeItem(LOCAL_KEYS.products);
    localStorage.removeItem(LOCAL_KEYS.statements);
    localStorage.removeItem(LOCAL_KEYS.dispositions);
  } catch {}
  void clearLocalStatementsIdb();
}

// ============================================================================
// SUPABASE CLOUD STORAGE (Authenticated Mode — Persisted Across Devices)
// ============================================================================

export async function loadCloudWorkspace(userId: string): Promise<WorkspaceData> {
  if (!supabase) throw new Error("Supabase is not configured.");

  const [prodRes, stmtRes, dispRes] = await Promise.all([
    supabase
      .from("product_skus")
      .select("*")
      .eq("user_id", userId)
      .order("product_name", { ascending: true }),
    supabase
      .from("statement_imports")
      .select("*")
      .eq("user_id", userId)
      .order("imported_at", { ascending: false }),
    supabase.from("return_dispositions").select("*").eq("user_id", userId),
  ]);

  if (prodRes.error) throw new Error(`Failed to load products: ${prodRes.error.message}`);
  if (stmtRes.error) throw new Error(`Failed to load statements: ${stmtRes.error.message}`);
  if (dispRes.error) throw new Error(`Failed to load dispositions: ${dispRes.error.message}`);

  const products: ProductSku[] = (prodRes.data || []).map((r) => ({
    sellerSku: r.seller_sku,
    shopSku: r.shop_sku || "",
    productName: r.product_name || "",
    variationCombo: r.variation_combo || "",
    costPrice: Number(r.cost_price) || 0,
    packagingCost: Number(r.packaging_cost) || 0,
    listPrice: Number(r.list_price) || 0,
    status: r.status || "active",
  }));

  const statements: ImportedStatement[] = (stmtRes.data || []).map((r) => {
    const payload = r.lines_json;
    const lines = Array.isArray(payload) ? payload : payload?.lines || [];
    const overheadEntries = Array.isArray(payload) ? [] : payload?.overheadEntries || [];
    const releasedPayout =
      !Array.isArray(payload) && typeof payload?.releasedPayout === "number"
        ? payload.releasedPayout
        : undefined;
    const pendingPayout =
      !Array.isArray(payload) && typeof payload?.pendingPayout === "number"
        ? payload.pendingPayout
        : undefined;
    const separateWhtRowCount =
      !Array.isArray(payload) && typeof payload?.separateWhtRowCount === "number"
        ? payload.separateWhtRowCount
        : undefined;
    const separateWhtTotal =
      !Array.isArray(payload) && typeof payload?.separateWhtTotal === "number"
        ? payload.separateWhtTotal
        : undefined;
    const unknownReleaseStatuses =
      !Array.isArray(payload) && Array.isArray(payload?.unknownReleaseStatuses)
        ? payload.unknownReleaseStatuses
        : undefined;
    return {
      statementNumber: r.statement_number,
      statementPeriod: r.statement_period || "",
      fileName: r.file_name || "",
      rowCount: Number(r.row_count) || 0,
      importedAt: r.imported_at,
      lines,
      overheadEntries,
      overheadTotal: Number(r.overhead_amount) || 0,
      releasedPayout,
      pendingPayout,
      separateWhtRowCount,
      separateWhtTotal,
      unknownReleaseStatuses,
    };
  });

  const dispositions: Record<string, ReturnDisposition> = {};
  for (const r of dispRes.data || []) {
    dispositions[r.order_line_id] = {
      orderLineId: r.order_line_id,
      disposition: r.disposition === "resellable" ? "resellable" : "damaged",
      claimRecovered: Number(r.claim_recovered) || 0,
      notes: r.notes || "",
    };
  }

  return { products, statements, dispositions };
}

export async function upsertCloudProducts(
  userId: string,
  products: ProductSku[]
): Promise<void> {
  if (!supabase || products.length === 0) return;
  const rows = products.map((p) => ({
    user_id: userId,
    seller_sku: p.sellerSku,
    shop_sku: p.shopSku,
    product_name: p.productName,
    variation_combo: p.variationCombo,
    cost_price: p.costPrice,
    packaging_cost: p.packagingCost,
    list_price: p.listPrice,
    status: p.status,
    updated_at: new Date().toISOString(),
  }));

  const { error } = await supabase
    .from("product_skus")
    .upsert(rows, { onConflict: "user_id,seller_sku" });
  if (error) throw new Error(`Cloud save products failed: ${error.message}`);
}

export async function deleteCloudProduct(userId: string, sellerSku: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from("product_skus")
    .delete()
    .eq("user_id", userId)
    .eq("seller_sku", sellerSku);
  if (error) throw new Error(`Cloud delete product failed: ${error.message}`);
}

export async function replaceCloudProducts(
  userId: string,
  products: ProductSku[]
): Promise<void> {
  if (!supabase) return;
  const { error: delErr } = await supabase
    .from("product_skus")
    .delete()
    .eq("user_id", userId);
  if (delErr) throw new Error(`Cloud clear products failed: ${delErr.message}`);
  if (products.length > 0) {
    await upsertCloudProducts(userId, products);
  }
}

export async function upsertCloudStatements(
  userId: string,
  statements: ImportedStatement[]
): Promise<void> {
  if (!supabase || statements.length === 0) return;
  const rows = statements.map((s) => ({
    user_id: userId,
    statement_number: s.statementNumber,
    statement_period: s.statementPeriod,
    file_name: s.fileName,
    row_count: s.rowCount,
    overhead_amount: s.overheadTotal,
    lines_json: {
      lines: s.lines,
      overheadEntries: s.overheadEntries,
      releasedPayout: s.releasedPayout,
      pendingPayout: s.pendingPayout,
      separateWhtRowCount: s.separateWhtRowCount,
      separateWhtTotal: s.separateWhtTotal,
      unknownReleaseStatuses: s.unknownReleaseStatuses,
    },
    imported_at: s.importedAt,
  }));

  const { error } = await supabase
    .from("statement_imports")
    .upsert(rows, { onConflict: "user_id,statement_number" });
  if (error) throw new Error(`Cloud save statements failed: ${error.message}`);
}

export async function deleteCloudStatement(
  userId: string,
  statementNumber: string
): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from("statement_imports")
    .delete()
    .eq("user_id", userId)
    .eq("statement_number", statementNumber);
  if (error) throw new Error(`Cloud delete statement failed: ${error.message}`);
}

export async function upsertCloudDisposition(
  userId: string,
  disp: ReturnDisposition
): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from("return_dispositions").upsert(
    {
      user_id: userId,
      order_line_id: disp.orderLineId,
      disposition: disp.disposition,
      claim_recovered: disp.claimRecovered,
      notes: disp.notes,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,order_line_id" }
  );
  if (error) throw new Error(`Cloud save return disposition failed: ${error.message}`);
}

export async function syncLocalWorkspaceToCloud(
  userId: string,
  local: WorkspaceData
): Promise<void> {
  if (local.products.length > 0) {
    await upsertCloudProducts(userId, local.products);
  }
  if (local.statements.length > 0) {
    await upsertCloudStatements(userId, local.statements);
  }
  for (const disp of Object.values(local.dispositions)) {
    await upsertCloudDisposition(userId, disp);
  }
}
