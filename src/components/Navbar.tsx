import { CloudOff, HardDrive, RefreshCw } from "lucide-react";

export type AppTab = "dashboard" | "catalog" | "returns";

interface NavbarProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  productCount: number;
  catalogWarningCount: number;
  statementCount: number;
  returnIssueCount: number;
  userEmail: string | null;
  isSupabaseConfigured: boolean;
  isSyncing: boolean;
  onOpenAuthModal: () => void;
}

export function Navbar({
  activeTab,
  onTabChange,
  productCount,
  catalogWarningCount,
  statementCount,
  returnIssueCount,
  userEmail,
  isSupabaseConfigured,
  isSyncing,
  onOpenAuthModal,
}: NavbarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-divider bg-ground/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3 min-[1000px]:px-7">
        {/* Brand */}
        <div className="order-1 flex min-w-0 flex-[1_1_180px] items-center gap-3">
          <div className="relative h-10 w-10 flex-none" aria-hidden>
            <span className="absolute top-0 left-0 h-[30px] w-[30px] rounded-full bg-accent" />
            <span className="absolute right-0 bottom-0 h-6 w-6 rounded-full bg-sage mix-blend-multiply" />
          </div>
          <div className="min-w-0">
            <div className="truncate font-brand text-[18px] leading-[1.15]">
              Daraz Profit Studio
            </div>
            <div className="truncate text-xs text-n-700">
              Weekly Statement &amp; Per-Item SKU Profit Tracker
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="thin-scroll order-3 flex min-w-0 flex-[1_1_100%] gap-1 overflow-x-auto rounded-full bg-surface p-1 min-[1000px]:order-2 min-[1000px]:flex-[0_1_auto]">
          <TabButton
            active={activeTab === "dashboard"}
            onClick={() => onTabChange("dashboard")}
            label="Weekly Profit"
            badge={String(statementCount)}
          />
          <TabButton
            active={activeTab === "catalog"}
            onClick={() => onTabChange("catalog")}
            label="Product Catalog"
            badge={String(productCount)}
            badgeTone={catalogWarningCount > 0 ? "warn" : "default"}
          />
          <TabButton
            active={activeTab === "returns"}
            onClick={() => onTabChange("returns")}
            label="Returns & Penalties"
            badge={String(returnIssueCount)}
            badgeTone={returnIssueCount > 0 ? "neg" : "default"}
          />
        </nav>

        {/* Persistence Mode / Account Button */}
        <div className="order-2 flex flex-[0_0_auto] justify-end min-[1000px]:order-3 min-[1000px]:flex-[1_1_0]">
          {userEmail ? (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="inline-flex items-center gap-2 rounded-full border border-sage-300 bg-sage-100 py-[5px] pr-3 pl-[5px] text-[13px] whitespace-nowrap text-sage-800 transition hover:bg-sage-200"
            >
              <span className="rounded-full bg-sage-700 px-[9px] py-[3px] text-[10.5px] font-semibold tracking-[0.08em] text-card">
                CLOUD
              </span>
              <span className="max-w-[170px] truncate">{userEmail}</span>
              <RefreshCw
                className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`}
                strokeWidth={2.75}
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="inline-flex items-center gap-2 rounded-full border border-divider bg-card py-[7px] pr-3.5 pl-3 text-[13px] whitespace-nowrap text-ink transition hover:border-accent-300 hover:bg-accent-100"
            >
              {isSupabaseConfigured ? (
                <HardDrive className="h-[15px] w-[15px]" strokeWidth={2.75} />
              ) : (
                <CloudOff className="h-[15px] w-[15px]" strokeWidth={2.75} />
              )}
              <span>Local Session</span>
              <span className="text-n-500">·</span>
              <span className="font-semibold text-accent-700">Sign In</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

function TabButton({
  active,
  onClick,
  label,
  badge,
  badgeTone = "default",
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  badge?: string;
  badgeTone?: "default" | "warn" | "neg";
}) {
  const badgeClasses =
    badgeTone === "warn"
      ? "bg-warn-bg text-warn"
      : badgeTone === "neg"
      ? "bg-loss-bg text-loss"
      : active
      ? "bg-accent-100 text-accent-800"
      : "bg-n-200 text-n-800";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`inline-flex flex-none items-center gap-2 rounded-full py-[7px] pr-2.5 pl-4 text-sm font-medium whitespace-nowrap transition ${
        active ? "bg-card text-ink shadow-card" : "text-n-700 hover:text-ink"
      }`}
    >
      <span>{label}</span>
      {badge !== undefined && (
        <span
          className={`min-w-6 rounded-full px-2 py-px text-center text-[11.5px] font-semibold ${badgeClasses}`}
        >
          {badge}
        </span>
      )}
    </button>
  );
}
