import { useState, type FormEvent } from "react";
import {
  Check,
  Cloud,
  HardDrive,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { isSupabaseConfigured, supabase } from "../lib/supabase";

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  userEmail: string | null;
  localProductCount: number;
  localStatementCount: number;
  onSyncLocalToCloud: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onClearLocalData: () => void;
}

export function AuthModal({
  isOpen,
  onClose,
  userEmail,
  localProductCount,
  localStatementCount,
  onSyncLocalToCloud,
  onSignOut,
  onClearLocalData,
}: AuthModalProps) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const hasLocalData = localProductCount > 0 || localStatementCount > 0;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      if (mode === "signin") {
        const { error: err } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (err) throw err;
        setMessage("Signed in! Your cloud workspace is now active.");
        setPassword("");
      } else {
        const { data, error: err } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (err) throw err;
        if (data.session) {
          setMessage("Account created and signed in!");
        } else {
          setMessage("Account created! Please check your email to confirm before signing in.");
        }
        setPassword("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSyncClick() {
    setError(null);
    setMessage(null);
    setSyncing(true);
    try {
      await onSyncLocalToCloud();
      setMessage("Local products & weekly statements have been synced to your cloud account!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cloud sync failed.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleSignOutClick() {
    setLoading(true);
    try {
      await onSignOut();
      onClose();
    } finally {
      setLoading(false);
    }
  }

  const clearLocal = () => {
    if (window.confirm("Clear all locally stored products, statements, and return settings?")) {
      onClearLocalData();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-start justify-center overflow-y-auto bg-n-900/50 p-4 pt-[72px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="flex w-[min(480px,100%)] flex-col gap-[18px] rounded-[32px] bg-surface p-[26px] shadow-pop"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <div id="auth-modal-title" className="text-xl font-semibold tracking-[-0.02em]">
              Storage &amp; Cloud Sync
            </div>
            <div className="text-[13px] text-pretty text-n-800">
              {userEmail
                ? "Your Product Catalog & Weekly Statements sync via Supabase."
                : "Your catalog and statements live in this browser until you sign in."}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-secondary btn-icon flex-none"
            aria-label="Close modal"
            title="Close"
          >
            <X className="h-4 w-4" strokeWidth={2.75} />
          </button>
        </div>

        {/* Status row */}
        <div className="flex items-center gap-3 rounded-[22px] bg-card px-3.5 py-3">
          <span
            className={`icon-disc h-[38px] w-[38px] ${
              userEmail ? "bg-sage-100 text-sage-700" : "bg-n-200 text-n-800"
            }`}
          >
            {userEmail ? (
              <Cloud className="h-[17px] w-[17px]" strokeWidth={2.75} />
            ) : (
              <HardDrive className="h-[17px] w-[17px]" strokeWidth={2.75} />
            )}
          </span>
          <div className="min-w-0">
            <div className="font-semibold">{userEmail ? "Cloud · Supabase" : "Local Session"}</div>
            <div className="text-[12.5px] text-n-700">
              {userEmail
                ? `Signed in as ${userEmail}`
                : `${localStatementCount} statements · ${localProductCount} SKUs stored in this browser`}
            </div>
          </div>
        </div>

        {/* Error / Success Banners */}
        {error && (
          <div className="rounded-[18px] border border-loss-bd bg-loss-bg px-3.5 py-2.5 text-[13px] font-medium text-loss">
            {error}
          </div>
        )}
        {message && (
          <div className="flex items-start gap-2 rounded-[18px] bg-sage-100 px-3.5 py-2.5 text-[13px] font-medium text-sage-800">
            <Check className="mt-0.5 h-4 w-4 flex-none" strokeWidth={2.75} />
            <span>{message}</span>
          </div>
        )}

        {/* Signed-In View */}
        {userEmail ? (
          <div className="flex flex-col gap-3">
            {hasLocalData && (
              <div className="flex flex-wrap items-center gap-3 rounded-[22px] bg-sage-100 px-4 py-3.5">
                <div className="min-w-0 flex-[1_1_200px]">
                  <div className="font-semibold text-sage-800">Sync Local to Cloud</div>
                  <div className="text-[12.5px] text-sage-800">
                    {localProductCount} SKUs and {localStatementCount} statements saved in this
                    browser.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleSyncClick}
                  className="btn btn-primary"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
                    strokeWidth={2.75}
                  />
                  {syncing ? "Syncing..." : "Sync now"}
                </button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2.5 text-[13.5px]">
              <span className="min-w-0 truncate">
                Signed in as <b>{userEmail}</b>
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={handleSignOutClick}
                className="btn btn-ghost flex-none"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={2.75} />
                Sign out
              </button>
            </div>
          </div>
        ) : !isSupabaseConfigured ? (
          /* Supabase Not Yet Configured View */
          <div className="flex flex-col gap-3">
            <div className="rounded-[22px] bg-sage-100 px-4 py-3.5 text-[13px] text-sage-800">
              <div className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="h-4 w-4" strokeWidth={2.75} />
                Local Browser Session is Active
              </div>
              <p className="m-0 mt-1 leading-relaxed">
                Everything works right now without an account. Your Product Catalog, Weekly
                Statements and Return notes stay saved in this browser&apos;s{" "}
                <code className="mono rounded bg-sage-200 px-1 text-xs">localStorage</code>.
              </p>
            </div>

            <div className="rounded-[22px] bg-card px-4 py-3.5 text-[13px] text-n-800">
              <div className="font-semibold text-ink">Want multi-device Cloud Sync with Supabase?</div>
              <ol className="mt-2 mb-0 list-decimal space-y-1.5 pl-4 leading-relaxed">
                <li>
                  Create a free project at <strong>supabase.com</strong>.
                </li>
                <li>
                  Open the Supabase SQL Editor and run <Code>supabase/schema.sql</Code>.
                </li>
                <li>
                  Copy <Code>.env.example</Code> to <Code>.env</Code> and fill in{" "}
                  <Code>VITE_SUPABASE_URL</Code> &amp; <Code>VITE_SUPABASE_ANON_KEY</Code>.
                </li>
                <li>Restart the dev server — Sign In &amp; Cloud Sync will appear here automatically.</li>
              </ol>
            </div>
          </div>
        ) : (
          /* Supabase Auth Form */
          <div className="flex flex-col gap-3">
            <div className="seg flex !bg-card">
              <button
                type="button"
                aria-pressed={mode === "signin"}
                onClick={() => {
                  setMode("signin");
                  setError(null);
                  setMessage(null);
                }}
                className="seg-opt flex-1"
              >
                Sign In
              </button>
              <button
                type="button"
                aria-pressed={mode === "signup"}
                onClick={() => {
                  setMode("signup");
                  setError(null);
                  setMessage(null);
                }}
                className="seg-opt flex-1"
              >
                Sign Up
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-3">
              <div>
                <label className="field-label" htmlFor="auth-email">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@yourstore.pk"
                  className="input"
                />
              </div>
              <div>
                <label className="field-label" htmlFor="auth-password">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 6 characters"
                  className="input"
                />
              </div>
              <button type="submit" disabled={loading} className="btn btn-primary mt-1 min-h-[42px] w-full">
                {loading
                  ? "Please wait..."
                  : mode === "signin"
                  ? "Sign In & Sync Cloud"
                  : "Create Cloud Account"}
              </button>
            </form>

            <div className="text-center text-xs text-n-700">
              Secured by Supabase Auth. Local data stays put until you choose to sync.
              {hasLocalData &&
                ` After signing in you can sync your ${localProductCount} SKUs & ${localStatementCount} statements in one click.`}
            </div>
          </div>
        )}

        {/* Footer: Clear Local Data */}
        {!userEmail && hasLocalData && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-dashed border-divider pt-4">
            <div className="min-w-0 flex-[1_1_220px]">
              <div className="text-[13.5px] font-semibold">Clear Local Data</div>
              <div className="text-xs text-n-700">
                Removes statements, catalog and return notes from this browser.
              </div>
            </div>
            <button type="button" onClick={clearLocal} className="btn btn-danger">
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2.75} />
              Clear
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="mono rounded bg-n-200 px-1 py-0.5 text-[11px]">{children}</code>;
}
