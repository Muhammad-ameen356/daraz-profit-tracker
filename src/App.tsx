import { useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { Check, X } from "lucide-react";
import { AuthModal } from "./components/AuthModal";
import { Navbar, type AppTab } from "./components/Navbar";
import { ProductCatalogView } from "./components/ProductCatalogView";
import { ProfitDashboard } from "./components/ProfitDashboard";
import { ReturnsView } from "./components/ReturnsView";
import { StatementUploadZone } from "./components/StatementUploadZone";
import { calculateProfit, classifyOrderLineLeg, detectCatalogWarnings, getLineRevenueParts } from "./lib/profitEngine";
import { formatMonthKey, getStatementMonthKey } from "./lib/format";
import {
  clearLocalWorkspace,
  deleteCloudProduct,
  deleteCloudStatement,
  loadCloudWorkspace,
  loadLocalStatementsIdb,
  loadLocalWorkspace,
  replaceCloudProducts,
  saveLocalDispositions,
  saveLocalProducts,
  saveLocalStatements,
  syncLocalWorkspaceToCloud,
  upsertCloudDisposition,
  upsertCloudProducts,
  upsertCloudStatements,
} from "./lib/storage";
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import type {
  ImportedStatement,
  ProductSku,
  ReturnDisposition,
} from "./types/daraz";

interface Toast {
  id: number;
  type: "success" | "error";
  text: string;
}

export function App() {
  const initialLocal = useMemo(() => loadLocalWorkspace(), []);

  const [activeTab, setActiveTab] = useState<AppTab>("dashboard");
  const [products, setProducts] = useState<ProductSku[]>(initialLocal.products);
  const [statements, setStatements] = useState<ImportedStatement[]>(initialLocal.statements);
  const [dispositions, setDispositions] = useState<Record<string, ReturnDisposition>>(
    initialLocal.dispositions
  );
  const [selectedStatement, setSelectedStatement] = useState<string>(() =>
    initialLocal.statements.length === 1
      ? initialLocal.statements[0].statementNumber
      : initialLocal.statements.length > 1
      ? "ALL"
      : ""
  );

  // Supabase Auth & Cloud Sync state
  const [user, setUser] = useState<User | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [localSnapshotCount, setLocalSnapshotCount] = useState({
    products: initialLocal.products.length,
    statements: initialLocal.statements.length,
  });

  // Toast notifications
  const [toasts, setToasts] = useState<Toast[]>([]);
  const notify = useCallback((type: "success" | "error", text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const refreshLocalCounts = useCallback(() => {
    const loc = loadLocalWorkspace();
    setLocalSnapshotCount({
      products: loc.products.length,
      statements: loc.statements.length,
    });
    if (loc.statements.length === 0) {
      void loadLocalStatementsIdb().then((idbStmts) => {
        if (idbStmts.length > 0) {
          setLocalSnapshotCount((prev) => ({ ...prev, statements: idbStmts.length }));
        }
      });
    }
  }, []);

  // Hydrate overflow local statements from IndexedDB when localStorage was bypassed for large histories
  useEffect(() => {
    if (user || initialLocal.statements.length > 0) return;
    let active = true;
    void loadLocalStatementsIdb().then((idbStmts) => {
      if (!active || idbStmts.length === 0) return;
      setStatements(idbStmts);
      setSelectedStatement(idbStmts.length === 1 ? idbStmts[0].statementNumber : "ALL");
      setLocalSnapshotCount((prev) => ({ ...prev, statements: idbStmts.length }));
    });
    return () => {
      active = false;
    };
  }, [user, initialLocal.statements.length]);

  // Hydrate cloud workspace when authenticated
  const hydrateCloud = useCallback(
    async (userId: string) => {
      setIsSyncing(true);
      try {
        const data = await loadCloudWorkspace(userId);
        setProducts(data.products);
        setStatements(data.statements);
        setDispositions(data.dispositions);
        setSelectedStatement(
          data.statements.length === 1
            ? data.statements[0].statementNumber
            : data.statements.length > 1
            ? "ALL"
            : ""
        );
        refreshLocalCounts();
      } catch (err) {
        notify("error", err instanceof Error ? err.message : "Failed to load cloud data.");
      } finally {
        setIsSyncing(false);
      }
    },
    [notify, refreshLocalCounts]
  );

  // Listen for Supabase session changes
  useEffect(() => {
    if (!supabase) return;
    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      const u = data.session?.user ?? null;
      setUser(u);
      if (u) void hydrateCloud(u.id);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      if (nextUser) {
        void hydrateCloud(nextUser.id);
      } else {
        const loc = loadLocalWorkspace();
        setProducts(loc.products);
        setStatements(loc.statements);
        setDispositions(loc.dispositions);
        setSelectedStatement(
          loc.statements.length === 1
            ? loc.statements[0].statementNumber
            : loc.statements.length > 1
            ? "ALL"
            : ""
        );
        refreshLocalCounts();
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [hydrateCloud, refreshLocalCounts]);

  // Derived active statements for Profit Dashboard (supports ALL, MONTH:YYYY-MM, or single statementNumber)
  const activeStatements = useMemo(() => {
    if (statements.length === 0) return [];
    if (selectedStatement === "ALL" || !selectedStatement) return statements;
    if (selectedStatement.startsWith("MONTH:")) {
      const monthKey = selectedStatement.slice(6);
      const matches = statements.filter((s) => getStatementMonthKey(s.statementPeriod) === monthKey);
      return matches.length > 0 ? matches : statements;
    }
    const match = statements.find((s) => s.statementNumber === selectedStatement);
    return match ? [match] : statements;
  }, [statements, selectedStatement]);

  const reportLabel = useMemo(() => {
    if (activeStatements.length === 0) return "No Statements";
    if (selectedStatement.startsWith("MONTH:")) {
      const monthKey = selectedStatement.slice(6);
      return `${formatMonthKey(monthKey)} (${activeStatements.length} ${
        activeStatements.length === 1 ? "Week" : "Weeks"
      })`;
    }
    if (activeStatements.length === 1) return activeStatements[0].statementNumber;
    return `All ${activeStatements.length} Weeks Combined`;
  }, [activeStatements, selectedStatement]);

  const summary = useMemo(
    () => calculateProfit(activeStatements, products, dispositions),
    [activeStatements, products, dispositions]
  );

  const catalogWarnings = useMemo(() => detectCatalogWarnings(products), [products]);

  const totalReturnIssueCount = useMemo(() => {
    const returnedLineIds = new Set<string>();
    for (const s of statements) {
      for (const l of s.lines) {
        if (getLineRevenueParts(l).refundRevenue < -0.001) {
          returnedLineIds.add(l.orderLineId);
        }
      }
    }
    const canceledOrders = new Set<string>();
    for (const s of statements) {
      for (const l of s.lines) {
        const leg = classifyOrderLineLeg(l, returnedLineIds);
        if (leg === "cancel_or_penalty") {
          canceledOrders.add(l.orderNumber);
        }
      }
    }
    return returnedLineIds.size + canceledOrders.size;
  }, [statements]);

  // ============================================================================
  // MUTATION HANDLERS (Dual-Mode: Local Session OR Supabase Cloud)
  // ============================================================================

  const handleImportProducts = useCallback(
    async (incoming: ProductSku[], mode: "merge" | "replace") => {
      let next: ProductSku[];
      if (mode === "replace") {
        next = incoming;
      } else {
        const map = new Map<string, ProductSku>();
        for (const p of products) map.set(p.sellerSku.toLowerCase(), p);
        for (const p of incoming) map.set(p.sellerSku.toLowerCase(), p);
        next = Array.from(map.values());
      }
      setProducts(next);

      if (user) {
        setIsSyncing(true);
        try {
          if (mode === "replace") {
            await replaceCloudProducts(user.id, next);
          } else {
            await upsertCloudProducts(user.id, incoming);
          }
        } catch (err) {
          notify("error", err instanceof Error ? err.message : "Cloud save failed.");
        } finally {
          setIsSyncing(false);
        }
      } else {
        saveLocalProducts(next);
        refreshLocalCounts();
      }
    },
    [products, user, notify, refreshLocalCounts]
  );

  const handleUpdateProduct = useCallback(
    async (sku: ProductSku) => {
      setProducts((prev) => {
        const idx = prev.findIndex(
          (p) => p.sellerSku.toLowerCase() === sku.sellerSku.toLowerCase()
        );
        const next = idx >= 0 ? [...prev.slice(0, idx), sku, ...prev.slice(idx + 1)] : [sku, ...prev];
        if (!user) {
          saveLocalProducts(next);
          setLocalSnapshotCount((c) => ({ ...c, products: next.length }));
        }
        return next;
      });

      if (user) {
        setIsSyncing(true);
        try {
          await upsertCloudProducts(user.id, [sku]);
        } catch (err) {
          notify("error", err instanceof Error ? err.message : "Cloud update failed.");
        } finally {
          setIsSyncing(false);
        }
      }
    },
    [user, notify]
  );

  const handleBulkFillPackaging = useCallback(
    async (amount: number) => {
      const updated = products.filter((p) => p.packagingCost <= 0).map((p) => ({
        ...p,
        packagingCost: amount,
      }));
      if (updated.length === 0) return;

      const next = products.map((p) =>
        p.packagingCost <= 0 ? { ...p, packagingCost: amount } : p
      );
      setProducts(next);

      if (user) {
        setIsSyncing(true);
        try {
          await upsertCloudProducts(user.id, updated);
          notify("success", `Updated packaging cost to Rs ${amount} on ${updated.length} SKUs.`);
        } catch (err) {
          notify("error", err instanceof Error ? err.message : "Cloud update failed.");
        } finally {
          setIsSyncing(false);
        }
      } else {
        saveLocalProducts(next);
        notify("success", `Updated packaging cost to Rs ${amount} on ${updated.length} SKUs.`);
      }
    },
    [products, user, notify]
  );

  const handleDeleteProduct = useCallback(
    async (sellerSku: string) => {
      const next = products.filter((p) => p.sellerSku !== sellerSku);
      setProducts(next);

      if (user) {
        setIsSyncing(true);
        try {
          await deleteCloudProduct(user.id, sellerSku);
        } catch (err) {
          notify("error", err instanceof Error ? err.message : "Cloud delete failed.");
        } finally {
          setIsSyncing(false);
        }
      } else {
        saveLocalProducts(next);
        refreshLocalCounts();
      }
    },
    [products, user, notify, refreshLocalCounts]
  );

  const handleImportStatements = useCallback(
    async (parsed: ImportedStatement[]) => {
      const map = new Map<string, ImportedStatement>();
      for (const s of statements) map.set(s.statementNumber, s);
      for (const s of parsed) map.set(s.statementNumber, s);
      const next = Array.from(map.values()).sort((a, b) =>
        b.statementNumber.localeCompare(a.statementNumber)
      );
      setStatements(next);

      if (user) {
        setIsSyncing(true);
        try {
          await upsertCloudStatements(user.id, parsed);
        } catch (err) {
          notify("error", err instanceof Error ? err.message : "Cloud save statements failed.");
        } finally {
          setIsSyncing(false);
        }
      } else {
        const res = await saveLocalStatements(next);
        if (!res.ok && res.error) notify("error", res.error);
        refreshLocalCounts();
      }
    },
    [statements, user, notify, refreshLocalCounts]
  );

  const handleDeleteStatement = useCallback(
    async (statementNumber: string) => {
      const next = statements.filter((s) => s.statementNumber !== statementNumber);
      setStatements(next);
      if (selectedStatement === statementNumber) {
        setSelectedStatement(
          next.length === 1 ? next[0].statementNumber : next.length > 1 ? "ALL" : ""
        );
      }

      if (user) {
        setIsSyncing(true);
        try {
          await deleteCloudStatement(user.id, statementNumber);
        } catch (err) {
          notify("error", err instanceof Error ? err.message : "Cloud delete failed.");
        } finally {
          setIsSyncing(false);
        }
      } else {
        const res = await saveLocalStatements(next);
        if (!res.ok && res.error) notify("error", res.error);
        refreshLocalCounts();
      }
    },
    [statements, selectedStatement, user, notify, refreshLocalCounts]
  );

  const handleUpdateDisposition = useCallback(
    async (disp: ReturnDisposition) => {
      setDispositions((prev) => {
        const next = { ...prev, [disp.orderLineId]: disp };
        if (!user) {
          const res = saveLocalDispositions(next);
          if (!res.ok && res.error) notify("error", res.error);
        }
        return next;
      });

      if (user) {
        try {
          await upsertCloudDisposition(user.id, disp);
        } catch (err) {
          notify("error", err instanceof Error ? err.message : "Failed to save return status.");
        }
      }
    },
    [user, notify]
  );

  const handleSyncLocalToCloud = useCallback(async () => {
    if (!user) return;
    const local = loadLocalWorkspace();
    if (local.statements.length === 0) {
      local.statements = await loadLocalStatementsIdb();
    }
    setIsSyncing(true);
    try {
      await syncLocalWorkspaceToCloud(user.id, local);
      clearLocalWorkspace();
      refreshLocalCounts();
      await hydrateCloud(user.id);
    } finally {
      setIsSyncing(false);
    }
  }, [user, hydrateCloud, refreshLocalCounts]);

  const handleSignOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    notify("success", "Signed out — switched back to Local Browser Session.");
  }, [notify]);

  const handleClearLocalData = useCallback(() => {
    clearLocalWorkspace();
    setProducts([]);
    setStatements([]);
    setDispositions({});
    setSelectedStatement("");
    refreshLocalCounts();
    notify("success", "Cleared all local session data.");
  }, [notify, refreshLocalCounts]);

  return (
    <div className="relative min-h-screen bg-ground text-ink">
      <Navbar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        productCount={products.length}
        catalogWarningCount={catalogWarnings.length}
        statementCount={statements.length}
        returnIssueCount={totalReturnIssueCount}
        userEmail={user?.email ?? null}
        isSupabaseConfigured={isSupabaseConfigured}
        isSyncing={isSyncing}
        onOpenAuthModal={() => {
          refreshLocalCounts();
          setAuthModalOpen(true);
        }}
      />

      <main className="mx-auto flex max-w-[1440px] flex-col gap-5 px-4 pt-6 pb-24 min-[1000px]:px-7">
        {activeTab === "dashboard" && (
          <>
            {statements.length > 0 && (
              <StatementUploadZone
                statements={statements}
                selectedStatement={selectedStatement}
                onSelectStatement={setSelectedStatement}
                onImportStatements={handleImportStatements}
                onDeleteStatement={handleDeleteStatement}
                onNotify={notify}
              />
            )}
            <ProfitDashboard
              summary={summary}
              activeStatements={activeStatements}
              allStatementsCount={statements.length}
              productCount={products.length}
              reportLabel={reportLabel}
              onGoToCatalog={() => setActiveTab("catalog")}
              onGoToReturns={() => setActiveTab("returns")}
              onQuickAddSku={async (sku) => {
                await handleUpdateProduct(sku);
                notify("success", `Added ${sku.sellerSku} to catalog and recalculated profit.`);
              }}
              onboardingUpload={
                <StatementUploadZone
                  variant="onboarding"
                  disabled={products.length === 0}
                  statements={statements}
                  selectedStatement={selectedStatement}
                  onSelectStatement={setSelectedStatement}
                  onImportStatements={handleImportStatements}
                  onDeleteStatement={handleDeleteStatement}
                  onNotify={notify}
                />
              }
            />
          </>
        )}

        {activeTab === "catalog" && (
          <ProductCatalogView
            products={products}
            onImportProducts={handleImportProducts}
            onUpdateProduct={handleUpdateProduct}
            onBulkFillPackaging={handleBulkFillPackaging}
            onDeleteProduct={handleDeleteProduct}
            onNotify={notify}
          />
        )}

        {activeTab === "returns" && (
          <ReturnsView
            allStatements={statements}
            products={products}
            dispositions={dispositions}
            onUpdateDisposition={handleUpdateDisposition}
          />
        )}
      </main>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        userEmail={user?.email ?? null}
        localProductCount={localSnapshotCount.products}
        localStatementCount={localSnapshotCount.statements}
        onSyncLocalToCloud={handleSyncLocalToCloud}
        onSignOut={handleSignOut}
        onClearLocalData={handleClearLocalData}
      />

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed right-5 bottom-5 z-[60] flex max-w-[calc(100%-40px)] flex-col items-end gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              role="status"
              className="pointer-events-auto flex max-w-[440px] items-center gap-2.5 rounded-full bg-n-900 py-2.5 pr-3 pl-2.5 text-[13.5px] text-n-100 shadow-pop"
            >
              <span
                className={`icon-disc h-6 w-6 text-n-900 ${
                  t.type === "success" ? "bg-sage-400" : "bg-loss-bd"
                }`}
              >
                {t.type === "success" ? (
                  <Check className="h-[13px] w-[13px]" strokeWidth={2.75} />
                ) : (
                  <X className="h-[13px] w-[13px]" strokeWidth={2.75} />
                )}
              </span>
              <span className="flex-1">{t.text}</span>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="icon-disc h-6 w-6 text-n-400 hover:bg-n-800 hover:text-n-100"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2.75} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default App;
