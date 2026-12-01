import { useRef, useState, type DragEvent } from "react";
import { FileSpreadsheet, Upload, X } from "lucide-react";
import { parseDarazStatementFile } from "../lib/csvParser";
import { fmtPkr } from "../lib/format";
import type { ImportedStatement } from "../types/daraz";

interface StatementUploadZoneProps {
  statements: ImportedStatement[];
  selectedStatement: string; // "ALL" or a specific statementNumber
  onSelectStatement: (statementNumber: string) => void;
  onImportStatements: (parsed: ImportedStatement[]) => Promise<void>;
  onDeleteStatement: (statementNumber: string) => Promise<void>;
  onNotify: (type: "success" | "error", text: string) => void;
  /** "bar" = weekly upload + period pills; "onboarding" = large step-2 dropzone */
  variant?: "bar" | "onboarding";
  disabled?: boolean;
}

export function StatementUploadZone({
  statements,
  selectedStatement,
  onSelectStatement,
  onImportStatements,
  onDeleteStatement,
  onNotify,
  variant = "bar",
  disabled = false,
}: StatementUploadZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);

  async function processFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (list.length === 0) return;
    setParsing(true);
    try {
      const allParsed: ImportedStatement[] = [];
      for (const file of list) {
        const stmts = await parseDarazStatementFile(file);
        allParsed.push(...stmts);
      }
      await onImportStatements(allParsed);
      if (allParsed.length === 1) {
        onSelectStatement(allParsed[0].statementNumber);
        onNotify(
          "success",
          `Loaded statement ${allParsed[0].statementNumber} (${allParsed[0].lines.length} order items, ${allParsed[0].rowCount} fee rows).`
        );
      } else {
        onSelectStatement("ALL");
        onNotify(
          "success",
          `Loaded ${allParsed.length} weekly statements (${allParsed.reduce(
            (acc, s) => acc + s.lines.length,
            0
          )} total order items).`
        );
      }
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "Failed to parse statement CSV.");
    } finally {
      setParsing(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) {
      void processFiles(e.dataTransfer.files);
    }
  }

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept=".csv,.txt,.xlsx,.xls"
      multiple
      className="hidden"
      onChange={(e) => {
        if (e.target.files?.length) void processFiles(e.target.files);
      }}
    />
  );

  const dropHandlers = {
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: handleDrop,
    onClick: () => inputRef.current?.click(),
  };

  if (variant === "onboarding") {
    return (
      <div
        {...dropHandlers}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
        }}
        className={`dropzone flex flex-col items-center gap-2 rounded-3xl !bg-ground px-4 py-7 text-center ${
          dragging ? "is-dragging !bg-accent-100" : "hover:!bg-accent-100"
        } ${disabled ? "opacity-50" : ""}`}
      >
        {fileInput}
        <span className="icon-disc h-11 w-11 bg-accent-100 text-accent-700">
          <FileSpreadsheet className="h-5 w-5" strokeWidth={2.75} />
        </span>
        <span className="font-semibold">
          {parsing ? "Parsing statement file..." : "Drop this week\u2019s statement"}
        </span>
        <span className="text-[12.5px] text-n-700">
          .csv / .xlsx · one or many files · auto-handles ; or , delimiters
        </span>
      </div>
    );
  }

  const allPayout = statements.reduce(
    (acc, stmt) =>
      acc + stmt.lines.reduce((s, l) => s + l.darazPayout, 0) + (stmt.overheadTotal || 0),
    0
  );

  return (
    <section className="flex flex-wrap items-stretch gap-3">
      {/* Upload drop target */}
      <div
        {...dropHandlers}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
        }}
        className={`dropzone flex flex-[1_1_340px] items-center gap-3 rounded-3xl px-[18px] py-3 text-left ${
          dragging ? "is-dragging" : ""
        }`}
      >
        {fileInput}
        <span className="icon-disc h-10 w-10 bg-accent-100 text-accent-700">
          <Upload className="h-[18px] w-[18px]" strokeWidth={2.75} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">
            {parsing ? "Parsing statement file..." : "Upload Weekly Daraz Statement"}
          </span>
          <span className="text-xs text-n-700">
            .csv / .xlsx · auto-handles ; or , delimiters
          </span>
        </span>
      </div>

      {/* Statement selector pills */}
      {statements.length > 0 && (
        <div className="thin-scroll flex min-w-0 flex-[999_1_480px] gap-2 overflow-x-auto pb-2">
          {statements.length > 1 && (
            <button
              type="button"
              onClick={() => onSelectStatement("ALL")}
              className={`flex min-w-[150px] flex-none flex-col justify-center gap-px rounded-[22px] border-[1.5px] px-4 py-2.5 text-left text-ink ${
                selectedStatement === "ALL"
                  ? "border-accent bg-accent-100"
                  : "border-transparent bg-card hover:bg-n-200"
              }`}
            >
              <span className="text-xs font-medium text-n-700">Combined</span>
              <span className="font-semibold">All {statements.length} Weeks</span>
              <span className="text-[13px]">{fmtPkr(allPayout)}</span>
            </button>
          )}

          {statements.map((stmt) => {
            const active = selectedStatement === stmt.statementNumber;
            const payout =
              stmt.lines.reduce((s, l) => s + l.darazPayout, 0) + (stmt.overheadTotal || 0);
            return (
              <div
                key={stmt.statementNumber}
                className={`relative min-w-[176px] flex-none rounded-[22px] border-[1.5px] ${
                  active ? "border-accent bg-accent-100" : "border-transparent bg-card hover:bg-n-200"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectStatement(stmt.statementNumber)}
                  className="flex w-full flex-col gap-px rounded-[22px] py-2.5 pr-10 pl-4 text-left text-ink"
                >
                  <span className="mono max-w-[220px] truncate text-[11px] !font-normal text-n-700">
                    #{stmt.statementNumber}
                  </span>
                  <span className="max-w-[220px] truncate font-semibold">
                    {stmt.statementPeriod || stmt.fileName}
                  </span>
                  <span className="text-[13px]">{fmtPkr(payout)}</span>
                </button>
                <button
                  type="button"
                  title={`Remove ${stmt.statementNumber}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (
                      window.confirm(
                        `Remove statement "${stmt.statementNumber}" from this workspace?`
                      )
                    ) {
                      void onDeleteStatement(stmt.statementNumber);
                    }
                  }}
                  className="icon-btn absolute top-2 right-2 !h-[26px] !w-[26px]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2.75} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
