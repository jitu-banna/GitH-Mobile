"use client";

import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  CornerDownLeft,
  ArrowUp,
  ArrowDown,
  Folder,
  FileText,
  Pencil,
  Layers,
} from "lucide-react";
import { useEditStore } from "@/store/useEditStore";
import {
  AVAILABLE_COMMANDS,
  executeParsedCommand,
} from "@/lib/terminal/executor";
import { getAutocompleteContext, parseScript } from "@/lib/terminal/parser";
import type {
  BatchSummary,
  LogEntry,
  TerminalContext,
} from "@/lib/terminal/types";
import { cloneTree, getPathSuggestions } from "@/lib/terminal/vfs";

interface TerminalModalProps {
  isOpen: boolean;
  onClose: () => void;
  owner: string;
  repo: string;
  branch: string;
  treeData: any;
  setTreeData: (data: any) => void;
  onRefreshTree?: () => void;
}

const HISTORY_STORAGE_KEY = "gith_terminal_history_v2";
const MAX_HISTORY = 40;

const QUICK_CHIPS = [
  { label: "ls", value: "ls", autoRun: true },
  { label: "cd ..", value: "cd ..", autoRun: true },
  { label: "mkdir", value: "mkdir ", autoRun: false },
  { label: "touch", value: "touch ", autoRun: false },
  { label: "mv", value: "mv ", autoRun: false },
  { label: "cp", value: "cp ", autoRun: false },
  { label: "rm", value: "rm ", autoRun: false },
  { label: "cat", value: "cat ", autoRun: false },
  { label: "edit", value: "edit ", autoRun: false },
  { label: "find", value: "find ", autoRun: false },
  { label: "status", value: "status", autoRun: true },
  { label: "help", value: "help", autoRun: true },
  { label: "&&", value: " && ", autoRun: false },
] as const;

const INITIAL_LOGS: LogEntry[] = [
  { type: "info", text: "GitH Mobile Terminal v2" },
  {
    type: "info",
    text: 'Type "help" for commands · Supports quotes, *, **, &&, and multi-line paste.',
  },
  { type: "info", text: "" },
];

function loadSavedHistory(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string").slice(-MAX_HISTORY)
      : [];
  } catch {
    return [];
  }
}

function saveHistory(items: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      HISTORY_STORAGE_KEY,
      JSON.stringify(items.slice(-MAX_HISTORY))
    );
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export default function TerminalModal({
  isOpen,
  onClose,
  owner,
  repo,
  branch,
  treeData,
  setTreeData,
  onRefreshTree,
}: TerminalModalProps) {
  const queueLength = useEditStore((s) => s.queue.length);

  const [input, setInput] = useState("");
  const [cwd, setCwd] = useState("");
  const [logs, setLogs] = useState<LogEntry[]>(INITIAL_LOGS);
  const [loading, setLoading] = useState(false);
  const [batchSummary, setBatchSummary] = useState<BatchSummary | null>(null);

  const [history, setHistory] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const draftBeforeHistoryRef = useRef<string>("");

  const logEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Load persisted history once
  useEffect(() => {
    setHistory(loadSavedHistory());
  }, []);

  // Reset session UI when opening/closing or switching repo/branch
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => textareaRef.current?.focus(), 300);
    } else {
      setInput("");
      setCwd("");
      setLogs(INITIAL_LOGS);
      setLoading(false);
      setBatchSummary(null);
      setHistoryCursor(-1);
    }
  }, [isOpen, owner, repo, branch]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  // Auto-resize textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
  }, [input]);

  const appendLog = useCallback((entry: LogEntry) => {
    setLogs((prev) => [...prev, entry]);
  }, []);

  const recordHistory = useCallback((rawInput: string) => {
    const cleaned = rawInput.trim();
    if (!cleaned) return;
    setHistory((prev) => {
      if (prev[prev.length - 1] === cleaned) return prev;
      const next = [...prev, cleaned].slice(-MAX_HISTORY);
      saveHistory(next);
      return next;
    });
    setHistoryCursor(-1);
  }, []);

  // Run any single-line or multi-line script with a single mutable workingTree
  const runScript = useCallback(
    async (scriptText: string, options?: { record?: boolean }) => {
      if (loading) return;
      const trimmed = scriptText.trim();
      if (!trimmed) return;

      const commands = parseScript(trimmed);
      if (commands.length === 0) return;

      if (options?.record !== false) {
        recordHistory(trimmed);
      }

      setLoading(true);
      setBatchSummary(null);

      // Single mutable tree clone fixes stale React state during multi-line batches
      const workingTree = cloneTree(treeData);
      let currentCwd = cwd;
      let anyTreeMutated = false;
      let shouldRefreshTree = false;
      let succeeded = 0;
      let failed = 0;

      try {
        for (let i = 0; i < commands.length; i++) {
          const cmd = commands[i];
          appendLog({
            type: "command",
            text: cmd.raw,
            cwd: currentCwd,
          });

          const ctx: TerminalContext = {
            owner,
            repo,
            branch,
            cwd: currentCwd,
            workingTree,
            getQueue: () => useEditStore.getState().queue,
            addToQueue: (item) => useEditStore.getState().addToQueue(item),
            removeFromQueue: (path) =>
              useEditStore.getState().removeFromQueue(path),
            clearQueue: () => useEditStore.getState().clearQueue(),
            setEditingFile: (file) =>
              useEditStore.getState().setEditingFile(file),
            setCommitting: (v) => useEditStore.getState().setCommitting(v),
            isCommitting: () => useEditStore.getState().isCommitting,
            history,
            log: appendLog,
          };

          const outcome = await executeParsedCommand(ctx, cmd);

          if (outcome.clearLogs) {
            setLogs(INITIAL_LOGS);
            succeeded++;
            continue;
          }

          if (outcome.nextCwd !== undefined) {
            currentCwd = outcome.nextCwd;
            setCwd(currentCwd);
          }

          if (outcome.treeMutated) {
            anyTreeMutated = true;
          }

          if (outcome.refreshTree) {
            shouldRefreshTree = true;
          }

          if (outcome.ok) {
            succeeded++;
          } else {
            failed++;
            // Respect `&&` short-circuiting on failure
            if (cmd.operator === "&&") {
              appendLog({
                type: "warning",
                text: "Stopped chain (&&) after previous error.",
              });
              break;
            }
          }

          appendLog({ type: "info", text: "" });
        }

        if (shouldRefreshTree) {
          onRefreshTree?.();
        } else if (anyTreeMutated) {
          setTreeData(workingTree);
        }

        if (commands.length > 1) {
          setBatchSummary({
            total: commands.length,
            succeeded,
            failed,
          });
        }
      } finally {
        setLoading(false);
        requestAnimationFrame(() => textareaRef.current?.focus());
      }
    },
    [
      loading,
      treeData,
      cwd,
      owner,
      repo,
      branch,
      history,
      appendLog,
      recordHistory,
      setTreeData,
      onRefreshTree,
    ]
  );

  const handleSubmit = async () => {
    if (loading || !input.trim()) return;
    const toRun = input;
    setInput("");
    setHistoryCursor(-1);
    await runScript(toRun, { record: true });
  };

  // Context-aware autocomplete suggestions
  const acCtx = useMemo(() => getAutocompleteContext(input), [input]);

  const suggestions = useMemo(() => {
    if (!input.trim()) return [];

    if (acCtx.isFirstToken) {
      const q = acCtx.token.toLowerCase();
      return AVAILABLE_COMMANDS.filter((c) => c.startsWith(q))
        .slice(0, 10)
        .map((c) => ({
          label: c,
          insertValue: `${c} `,
          isFolder: false,
          isCommand: true,
        }));
    }

    // Don't suggest paths for non-path commands
    if (
      ["help", "clear", "pwd", "status", "history", "reset", "commit"].includes(
        acCtx.command
      )
    ) {
      return [];
    }

    // Skip suggesting when typing a flag like `-r`
    if (acCtx.token.startsWith("-")) return [];

    const foldersOnly = acCtx.command === "cd" || acCtx.command === "tree";
    return getPathSuggestions(
      treeData || {},
      cwd,
      acCtx.token,
      foldersOnly,
      14
    ).map((s) => ({
      ...s,
      isCommand: false,
    }));
  }, [input, acCtx, treeData, cwd]);

  const applySuggestion = (insertValue: string, isFolder: boolean) => {
    const trailing = isFolder ? "" : insertValue.endsWith(" ") ? "" : " ";
    setInput(`${acCtx.prefixBeforeToken}${insertValue}${trailing}`);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleHistoryNav = (dir: "up" | "down") => {
    if (history.length === 0 || loading) return;

    if (dir === "up") {
      if (historyCursor === -1) {
        draftBeforeHistoryRef.current = input;
        const nextIdx = history.length - 1;
        setHistoryCursor(nextIdx);
        setInput(history[nextIdx]);
      } else if (historyCursor > 0) {
        const nextIdx = historyCursor - 1;
        setHistoryCursor(nextIdx);
        setInput(history[nextIdx]);
      }
    } else {
      if (historyCursor === -1) return;
      if (historyCursor < history.length - 1) {
        const nextIdx = historyCursor + 1;
        setHistoryCursor(nextIdx);
        setInput(history[nextIdx]);
      } else {
        setHistoryCursor(-1);
        setInput(draftBeforeHistoryRef.current);
      }
    }

    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
      return;
    }

    if (e.key === "Tab" && suggestions.length > 0) {
      e.preventDefault();
      const first = suggestions[0];
      applySuggestion(first.insertValue, first.isFolder);
      return;
    }

    // ArrowUp / ArrowDown history navigation on single-line input
    if (!input.includes("\n")) {
      if (e.key === "ArrowUp") {
        e.preventDefault();
        handleHistoryNav("up");
      } else if (e.key === "ArrowDown" && historyCursor !== -1) {
        e.preventDefault();
        handleHistoryNav("down");
      }
    }
  };

  const handleLogItemTap = (log: LogEntry) => {
    if (loading || !log.action) return;

    if (log.action.kind === "cd") {
      const target = log.action.path;
      runScript(`cd "${target}" && ls`, { record: false });
      return;
    }

    if (log.action.kind === "insert") {
      const token = log.action.text;
      setInput((prev) => {
        if (!prev.trim()) return token;
        return prev.endsWith(" ") ? `${prev}${token}` : `${prev} ${token}`;
      });
      requestAnimationFrame(() => textareaRef.current?.focus());
      return;
    }

    if (log.action.kind === "edit") {
      runScript(`edit "${log.action.path}"`, { record: false });
    }
  };

  const handleQuickChip = (chip: (typeof QUICK_CHIPS)[number]) => {
    if (loading) return;
    if (chip.autoRun) {
      runScript(chip.value, { record: false });
      return;
    }
    setInput((prev) => `${prev}${chip.value}`);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleClear = () => {
    setLogs(INITIAL_LOGS);
    setBatchSummary(null);
  };

  const handleClose = () => {
    if (loading) return;
    onClose();
  };

  const badgeStyles: Record<NonNullable<LogEntry["badgeColor"]>, string> = {
    green: "bg-[#34C759]/20 text-[#34C759]",
    orange: "bg-[#FF9500]/20 text-[#FF9500]",
    red: "bg-[#FF453A]/20 text-[#FF453A]",
    blue: "bg-[#0A84FF]/20 text-[#0A84FF]",
    gray: "bg-white/10 text-[#8E8E93]",
  };

  const promptPath = cwd ? `/${cwd}` : "/";

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={handleClose}
          className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm px-0 sm:px-4"
        >
          <motion.div
            initial={{ y: "100%", opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: "100%", opacity: 0, scale: 0.98 }}
            transition={{ type: "spring", damping: 30, stiffness: 320 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-[660px] bg-[#F2F2F7] rounded-t-[20px] sm:rounded-[20px] overflow-hidden shadow-2xl flex flex-col h-[86vh] sm:h-auto sm:max-h-[85vh]"
          >
            {/* Grabber */}
            <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
              <div className="w-9 h-[5px] rounded-full bg-black/20" />
            </div>

            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-4 pt-2.5 pb-2.5 border-b border-[#C6C6C8]/40 shrink-0">
              <div className="min-w-0 flex-1">
                <h2 className="text-[16px] font-semibold text-black tracking-tight leading-tight">
                  Terminal
                </h2>
                <p className="text-[11px] font-mono text-[#8E8E93] truncate mt-0.5">
                  {branch}:{promptPath}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {queueLength > 0 && (
                  <button
                    type="button"
                    onClick={handleClose}
                    disabled={loading}
                    className="h-7 px-2.5 flex items-center gap-1 rounded-full bg-[#007AFF]/12 text-[#007AFF] active:bg-[#007AFF]/20 text-[11px] font-semibold transition-colors disabled:opacity-40"
                    title="View Commit Queue"
                  >
                    <Layers className="w-3 h-3" strokeWidth={2.5} />
                    <span>Queue ({queueLength})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => runScript("help", { record: false })}
                  disabled={loading}
                  className="px-2 py-1 text-[12px] font-semibold text-[#8E8E93] active:opacity-50 transition-opacity disabled:opacity-40"
                >
                  Help
                </button>
                <button
                  type="button"
                  onClick={handleClear}
                  disabled={loading}
                  className="px-2 py-1 text-[12px] font-semibold text-[#007AFF] active:opacity-50 transition-opacity disabled:opacity-40"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={loading}
                  className="w-7 h-7 flex items-center justify-center rounded-full bg-black/5 text-[#8E8E93] active:bg-black/10 transition-colors disabled:opacity-40"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2.5} />
                </button>
              </div>
            </div>

            {/* Output (dark terminal) */}
            <div className="flex-1 overflow-y-auto px-3.5 py-3 custom-scrollbar bg-[#1C1C1E] min-h-0">
              <div className="font-mono text-[12px] leading-relaxed flex flex-col gap-0.5">
                {logs.map((log, i) => {
                  if (log.type === "command") {
                    const cmdPath = log.cwd ? `/${log.cwd}` : "/";
                    return (
                      <div key={i} className="text-[#F2F2F7] break-all">
                        <span className="text-[#0A84FF]">{cmdPath}</span>{" "}
                        <span className="text-[#34C759] font-bold">$</span>{" "}
                        <span>{log.text}</span>
                      </div>
                    );
                  }

                  if (log.type === "code") {
                    return (
                      <pre
                        key={i}
                        className="my-1 p-2.5 rounded-xl bg-black/35 text-[#E5E5EA] text-[11.5px] leading-relaxed overflow-x-auto custom-scrollbar whitespace-pre"
                      >
                        {log.text}
                      </pre>
                    );
                  }

                  if (log.type === "item") {
                    return (
                      <div
                        key={i}
                        className="flex items-center justify-between gap-2 py-0.5 px-1.5 -mx-1.5 rounded-lg hover:bg-white/[0.06] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => handleLogItemTap(log)}
                          disabled={loading}
                          className="flex items-center gap-2 min-w-0 flex-1 text-left active:opacity-60 disabled:opacity-50"
                        >
                          {log.isFolder !== undefined &&
                            (log.isFolder ? (
                              <Folder
                                className="w-3.5 h-3.5 text-[#FF9500] shrink-0"
                                strokeWidth={2.2}
                              />
                            ) : (
                              <FileText
                                className="w-3.5 h-3.5 text-[#8E8E93] shrink-0"
                                strokeWidth={2.2}
                              />
                            ))}
                          <span
                            className={`truncate ${
                              log.strikethrough
                                ? "line-through text-[#FF453A]/80"
                                : log.isFolder
                                ? "text-[#FF9F0A] font-semibold"
                                : "text-[#F2F2F7]"
                            }`}
                          >
                            {log.text}
                          </span>
                          {log.badge && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold shrink-0 ${
                                badgeStyles[log.badgeColor || "gray"]
                              }`}
                            >
                              {log.badge}
                            </span>
                          )}
                        </button>

                        <div className="flex items-center gap-2 shrink-0">
                          {log.meta && (
                            <span className="text-[10.5px] text-[#8E8E93]">
                              {log.meta}
                            </span>
                          )}
                          {log.editPath && (
                            <button
                              type="button"
                              onClick={() =>
                                runScript(`edit "${log.editPath}"`, {
                                  record: false,
                                })
                              }
                              disabled={loading}
                              className="px-1.5 py-0.5 rounded bg-[#0A84FF]/20 text-[#0A84FF] active:bg-[#0A84FF]/35 text-[10px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                              title={`Edit ${log.editPath}`}
                            >
                              <Pencil className="w-2.5 h-2.5" strokeWidth={2.4} />
                              Edit
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  }

                  const textColor =
                    log.type === "success"
                      ? "text-[#34C759]"
                      : log.type === "error"
                      ? "text-[#FF453A]"
                      : log.type === "warning"
                      ? "text-[#FF9F0A]"
                      : "text-[#8E8E93]";

                  return (
                    <div
                      key={i}
                      className={`${textColor} whitespace-pre-wrap break-words`}
                    >
                      {log.text || "\u00A0"}
                    </div>
                  );
                })}
                <div ref={logEndRef} />
              </div>
            </div>

            {/* Batch Summary Bar */}
            {batchSummary && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 bg-[#2C2C2E] border-t border-white/10 text-[11px] font-mono shrink-0">
                <span className="text-[#E5E5EA] truncate">
                  Batch: <span className="text-[#34C759]">{batchSummary.succeeded} ok</span>
                  {batchSummary.failed > 0 && (
                    <>
                      {" · "}
                      <span className="text-[#FF453A]">
                        {batchSummary.failed} failed
                      </span>
                    </>
                  )}
                  {" · "}
                  <span className="text-[#8E8E93]">{queueLength} queued</span>
                </span>
                {queueLength > 0 && (
                  <button
                    type="button"
                    onClick={handleClose}
                    className="text-[#0A84FF] font-semibold shrink-0 active:opacity-60"
                  >
                    Go to Commit →
                  </button>
                )}
              </div>
            )}

            {/* Autocomplete Bar OR Quick Command Strip */}
            <div className="px-3 py-1.5 border-t border-[#C6C6C8]/40 bg-[#E5E5EA]/70 overflow-x-auto no-scrollbar shrink-0">
              {suggestions.length > 0 ? (
                <div className="flex items-center gap-1.5 w-max">
                  {suggestions.map((s) => (
                    <button
                      key={`${s.isCommand ? "cmd" : "path"}:${s.insertValue}`}
                      type="button"
                      onClick={() => applySuggestion(s.insertValue, s.isFolder)}
                      className={`px-2.5 py-1 rounded-full text-[11.5px] font-mono font-medium transition-colors shrink-0 inline-flex items-center gap-1 ${
                        s.isCommand
                          ? "bg-[#007AFF]/12 text-[#007AFF] active:bg-[#007AFF]/25"
                          : s.isFolder
                          ? "bg-white text-[#FF9500] border border-[#FF9500]/30 active:bg-[#FF9500]/10"
                          : "bg-white text-black border border-[#C6C6C8]/60 active:bg-[#E5E5EA]"
                      }`}
                    >
                      {!s.isCommand &&
                        (s.isFolder ? (
                          <Folder className="w-3 h-3 shrink-0" strokeWidth={2.3} />
                        ) : (
                          <FileText
                            className="w-3 h-3 text-[#8E8E93] shrink-0"
                            strokeWidth={2.3}
                          />
                        ))}
                      <span>{s.label}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-1.5 w-max">
                  {QUICK_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => handleQuickChip(chip)}
                      disabled={loading}
                      className="px-2.5 py-1 rounded-full bg-white text-black/80 border border-[#C6C6C8]/60 active:bg-[#007AFF] active:text-white active:border-[#007AFF] text-[11.5px] font-mono font-semibold transition-colors shrink-0 disabled:opacity-40"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Input Row */}
            <div className="flex items-end gap-1.5 px-3 py-2.5 border-t border-[#C6C6C8]/40 bg-[#F2F2F7] pb-safe shrink-0">
              <div className="flex items-center gap-0.5 shrink-0 pb-1">
                <button
                  type="button"
                  onClick={() => handleHistoryNav("up")}
                  disabled={loading || history.length === 0}
                  className="w-6 h-6 flex items-center justify-center rounded-md bg-black/[0.06] text-black/70 active:bg-black/15 disabled:opacity-30 transition-colors"
                  aria-label="Previous command"
                  title="Previous command"
                >
                  <ArrowUp className="w-3.5 h-3.5" strokeWidth={2.5} />
                </button>
                <button
                  type="button"
                  onClick={() => handleHistoryNav("down")}
                  disabled={loading || historyCursor === -1}
                  className="w-6 h-6 flex items-center justify-center rounded-md bg-black/[0.06] text-black/70 active:bg-black/15 disabled:opacity-30 transition-colors"
                  aria-label="Next command"
                  title="Next command"
                >
                  <ArrowDown className="w-3.5 h-3.5" strokeWidth={2.5} />
                </button>
              </div>

              <span className="text-[#34C759] font-mono text-[14px] font-bold shrink-0 pb-1.5">
                $
              </span>

              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  if (historyCursor !== -1) setHistoryCursor(-1);
                }}
                onKeyDown={handleKeyDown}
                disabled={loading}
                rows={1}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="send"
                placeholder={
                  loading ? "Running…" : "ls, mv src/*.ts lib/, touch app.ts"
                }
                className="flex-1 bg-transparent font-mono text-[14px] text-black outline-none placeholder:text-[#8E8E93] disabled:opacity-50 min-w-0 resize-none leading-relaxed max-h-[120px] overflow-y-auto custom-scrollbar py-1"
              />

              <button
                type="button"
                onClick={handleSubmit}
                disabled={loading || !input.trim()}
                className="w-8 h-8 flex items-center justify-center rounded-full bg-[#007AFF] active:bg-[#0062CC] text-white transition-colors disabled:opacity-30 shrink-0 mb-0.5"
                aria-label="Run command"
              >
                <CornerDownLeft className="w-4 h-4" strokeWidth={2.5} />
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
