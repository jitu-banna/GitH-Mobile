"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  RefreshCw,
  ExternalLink,
  Play,
  RotateCcw,
  Ban,
  Package,
  Download,
  GitBranch,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  fetchWorkflowRuns,
  fetchWorkflows,
  cancelWorkflowRun,
  rerunWorkflowRun,
  fetchRunArtifacts,
  getArtifactDownloadUrl,
  type WorkflowRunItem,
  type WorkflowItem,
  type ArtifactItem,
} from "@/actions/githubActions";
import { formatSize } from "@/lib/utils";
import ConfirmModal from "./ConfirmModal";
import AlertModal from "./AlertModal";
import WorkflowDispatchModal from "./WorkflowDispatchModal";

interface ActionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  owner: string;
  repo: string;
  branch: string;
}

const ACTIVE_STATUSES = new Set([
  "queued",
  "in_progress",
  "waiting",
  "pending",
  "requested",
]);

function isRunActive(status: string): boolean {
  return ACTIVE_STATUSES.has(status);
}

function timeAgo(iso?: string): string {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function getRunStatusMeta(status: string, conclusion: string | null) {
  if (isRunActive(status)) {
    return {
      label: status === "queued" ? "Queued" : "Running",
      color: "#007AFF",
      bg: "rgba(0, 122, 255, 0.12)",
      kind: "active" as const,
    };
  }
  switch (conclusion) {
    case "success":
      return {
        label: "Success",
        color: "#34C759",
        bg: "rgba(52, 199, 89, 0.12)",
        kind: "success" as const,
      };
    case "failure":
    case "timed_out":
      return {
        label: conclusion === "timed_out" ? "Timed Out" : "Failed",
        color: "#FF3B30",
        bg: "rgba(255, 59, 48, 0.12)",
        kind: "failure" as const,
      };
    case "cancelled":
      return {
        label: "Cancelled",
        color: "#8E8E93",
        bg: "rgba(142, 142, 147, 0.14)",
        kind: "cancelled" as const,
      };
    case "skipped":
      return {
        label: "Skipped",
        color: "#8E8E93",
        bg: "rgba(142, 142, 147, 0.14)",
        kind: "cancelled" as const,
      };
    default:
      return {
        label: conclusion || status || "Unknown",
        color: "#FF9500",
        bg: "rgba(255, 149, 0, 0.12)",
        kind: "other" as const,
      };
  }
}

export default function ActionsModal({
  isOpen,
  onClose,
  owner,
  repo,
  branch,
}: ActionsModalProps) {
  const [tab, setTab] = useState<"runs" | "workflows">("runs");
  const [branchOnly, setBranchOnly] = useState(false);

  const [runs, setRuns] = useState<WorkflowRunItem[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [loadingWorkflows, setLoadingWorkflows] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [busyRunId, setBusyRunId] = useState<number | null>(null);
  const [dispatchWorkflow, setDispatchWorkflow] = useState<WorkflowItem | null>(
    null
  );

  // Inline artifacts drawer per run
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [artifactsMap, setArtifactsMap] = useState<
    Record<
      number,
      { loading: boolean; items?: ArtifactItem[]; error?: string }
    >
  >({});
  const [downloadingArtifactId, setDownloadingArtifactId] = useState<
    number | null
  >(null);

  const [confirmCancelRun, setConfirmCancelRun] =
    useState<WorkflowRunItem | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const refreshTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const [alertConfig, setAlertConfig] = useState<{
    isOpen: boolean;
    message: string;
    type: "info" | "success" | "error" | "warning";
    title?: string;
  }>({
    isOpen: false,
    message: "",
    type: "info",
    title: undefined,
  });

  const showAlert = (
    message: string,
    type: "info" | "success" | "error" | "warning" = "error",
    title?: string
  ) => {
    setAlertConfig({ isOpen: true, message, type, title });
  };

  const clearScheduledRefreshes = useCallback(() => {
    refreshTimersRef.current.forEach((t) => clearTimeout(t));
    refreshTimersRef.current = [];
  }, []);

  const loadRuns = useCallback(
    async (silent = false) => {
      if (!owner || !repo) return;
      if (!silent) setLoadingRuns(true);
      try {
        const res = await fetchWorkflowRuns(
          owner,
          repo,
          branchOnly ? branch : undefined
        );
        if ("error" in res) {
          if (!silent) showAlert(res.error, "error", "Actions Error");
          return;
        }
        setRuns(res.runs);
      } finally {
        if (!silent) setLoadingRuns(false);
      }
    },
    [owner, repo, branch, branchOnly]
  );

  const scheduleRunRefreshes = useCallback(() => {
    clearScheduledRefreshes();
    [1500, 4000, 7500].forEach((delay) => {
      const id = setTimeout(() => {
        loadRuns(true);
      }, delay);
      refreshTimersRef.current.push(id);
    });
  }, [clearScheduledRefreshes, loadRuns]);

  const loadWorkflows = useCallback(
    async (silent = false) => {
      if (!owner || !repo) return;
      if (!silent) setLoadingWorkflows(true);
      try {
        const res = await fetchWorkflows(owner, repo);
        if ("error" in res) {
          if (!silent) showAlert(res.error, "error", "Workflows Error");
          return;
        }
        setWorkflows(res.workflows);
      } finally {
        if (!silent) setLoadingWorkflows(false);
      }
    },
    [owner, repo]
  );

  // Reset UI & load workflows once when modal opens or repo changes
  useEffect(() => {
    if (!isOpen) {
      clearScheduledRefreshes();
      setDispatchWorkflow(null);
      return;
    }
    setTab("runs");
    setExpandedRunId(null);
    setArtifactsMap({});
    setDispatchWorkflow(null);
    loadWorkflows(false);
  }, [isOpen, owner, repo, branch, loadWorkflows, clearScheduledRefreshes]);

  // Fetch runs on open and whenever branch filter changes (single fetch)
  useEffect(() => {
    if (!isOpen) return;
    loadRuns(false);
  }, [isOpen, loadRuns]);

  // Cleanup any pending timers on unmount
  useEffect(() => {
    return () => clearScheduledRefreshes();
  }, [clearScheduledRefreshes]);

  const hasActiveRuns = useMemo(
    () => runs.some((r) => isRunActive(r.status)),
    [runs]
  );

  // Lightweight polling ONLY when a run is queued or running
  useEffect(() => {
    if (!isOpen || tab !== "runs" || !hasActiveRuns) return;
    const timer = setInterval(() => {
      loadRuns(true);
    }, 10000);
    return () => clearInterval(timer);
  }, [isOpen, tab, hasActiveRuns, loadRuns]);

  const handleManualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      if (tab === "runs") {
        await loadRuns(true);
      } else {
        await loadWorkflows(true);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleOpenGitHubActions = () => {
    window.open(
      `https://github.com/${owner}/${repo}/actions`,
      "_blank",
      "noopener,noreferrer"
    );
  };

  const handleWorkflowTriggered = (triggeredBranch: string) => {
    if (branchOnly && triggeredBranch !== branch) {
      setBranchOnly(false);
    }
    setTab("runs");
    loadRuns(true);
    scheduleRunRefreshes();
  };

  const handleRerun = async (run: WorkflowRunItem) => {
    if (busyRunId !== null) return;
    setBusyRunId(run.id);
    try {
      const res = await rerunWorkflowRun(owner, repo, run.id);
      if ("error" in res) {
        showAlert(res.error, "error", "Re-run Failed");
        return;
      }
      await loadRuns(true);
      scheduleRunRefreshes();
    } finally {
      setBusyRunId(null);
    }
  };

  const executeCancelRun = async () => {
    if (!confirmCancelRun) return;
    setCancelling(true);
    try {
      const res = await cancelWorkflowRun(owner, repo, confirmCancelRun.id);
      setConfirmCancelRun(null);
      if ("error" in res) {
        showAlert(res.error, "error", "Cancel Failed");
        return;
      }
      await loadRuns(true);
      scheduleRunRefreshes();
    } finally {
      setCancelling(false);
    }
  };

  const handleToggleArtifacts = async (runId: number) => {
    if (expandedRunId === runId) {
      setExpandedRunId(null);
      return;
    }

    setExpandedRunId(runId);
    const existing = artifactsMap[runId];
    if (existing?.items && !existing.error) return;

    setArtifactsMap((prev) => ({
      ...prev,
      [runId]: { loading: true },
    }));

    const res = await fetchRunArtifacts(owner, repo, runId);
    if ("error" in res) {
      setArtifactsMap((prev) => ({
        ...prev,
        [runId]: { loading: false, error: res.error },
      }));
      return;
    }

    setArtifactsMap((prev) => ({
      ...prev,
      [runId]: { loading: false, items: res.artifacts },
    }));
  };

  const handleDownloadArtifact = async (artifact: ArtifactItem) => {
    if (downloadingArtifactId !== null || artifact.expired) return;
    setDownloadingArtifactId(artifact.id);
    try {
      const res = await getArtifactDownloadUrl(owner, repo, artifact.id);
      if ("error" in res) {
        showAlert(res.error, "error", "Download Failed");
        return;
      }

      const a = document.createElement("a");
      a.href = res.url;
      a.download = `${artifact.name}.zip`;
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setDownloadingArtifactId(null);
    }
  };

  const renderStatusIcon = (
    kind: ReturnType<typeof getRunStatusMeta>["kind"],
    color: string
  ) => {
    if (kind === "active") {
      return (
        <Loader2
          className="w-3.5 h-3.5 animate-spin shrink-0"
          style={{ color }}
          strokeWidth={2.5}
        />
      );
    }
    if (kind === "success") {
      return (
        <CheckCircle2
          className="w-3.5 h-3.5 shrink-0"
          style={{ color }}
          strokeWidth={2.5}
        />
      );
    }
    if (kind === "failure") {
      return (
        <XCircle
          className="w-3.5 h-3.5 shrink-0"
          style={{ color }}
          strokeWidth={2.5}
        />
      );
    }
    if (kind === "cancelled") {
      return (
        <Ban
          className="w-3.5 h-3.5 shrink-0"
          style={{ color }}
          strokeWidth={2.5}
        />
      );
    }
    return (
      <Clock
        className="w-3.5 h-3.5 shrink-0"
        style={{ color }}
        strokeWidth={2.5}
      />
    );
  };

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm px-0 sm:px-4"
          >
            <motion.div
              initial={{ y: "100%", opacity: 0, scale: 0.98 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: "100%", opacity: 0, scale: 0.98 }}
              transition={{ type: "spring", damping: 30, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-[560px] bg-[#F2F2F7] rounded-t-[20px] sm:rounded-[20px] overflow-hidden shadow-2xl flex flex-col h-[86vh] sm:h-auto sm:max-h-[85vh]"
            >
              {/* Grabber */}
              <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
                <div className="w-9 h-[5px] rounded-full bg-black/20" />
              </div>

              {/* Header */}
              <div className="px-4 pt-3 pb-3 border-b border-[#C6C6C8]/40 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[16px] font-semibold text-black tracking-tight truncate">
                      GitHub Actions
                    </h2>
                    <p className="text-[12px] text-[#8E8E93] truncate mt-0.5">
                      {repo} · {branch}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={handleManualRefresh}
                      disabled={refreshing}
                      className="w-7 h-7 flex items-center justify-center rounded-full bg-black/5 text-[#8E8E93] active:bg-black/10 transition-colors disabled:opacity-40"
                      aria-label="Refresh"
                      title="Refresh"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          refreshing ? "animate-spin" : ""
                        }`}
                        strokeWidth={2.5}
                      />
                    </button>

                    <button
                      onClick={handleOpenGitHubActions}
                      className="h-7 px-2.5 flex items-center gap-1 rounded-full bg-[#007AFF]/12 text-[#007AFF] active:bg-[#007AFF]/20 transition-colors text-[12px] font-semibold"
                      title="Open Actions on GitHub"
                    >
                      <span>GitHub</span>
                      <ExternalLink className="w-3 h-3" strokeWidth={2.5} />
                    </button>

                    <button
                      onClick={onClose}
                      className="w-7 h-7 flex items-center justify-center rounded-full bg-black/5 text-[#8E8E93] active:bg-black/10 transition-colors"
                      aria-label="Close"
                    >
                      <X className="w-4 h-4" strokeWidth={2.5} />
                    </button>
                  </div>
                </div>

                {/* iOS Segmented Control */}
                <div className="mt-3 bg-[#767680]/[0.12] rounded-[9px] p-[3px] flex gap-0.5">
                  <button
                    type="button"
                    onClick={() => setTab("runs")}
                    className={`flex-1 py-[7px] text-[13px] rounded-[7px] transition-all duration-150 ${
                      tab === "runs"
                        ? "bg-white text-black font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                        : "text-black/60 font-medium"
                    }`}
                  >
                    Runs
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("workflows")}
                    className={`flex-1 py-[7px] text-[13px] rounded-[7px] transition-all duration-150 ${
                      tab === "workflows"
                        ? "bg-white text-black font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                        : "text-black/60 font-medium"
                    }`}
                  >
                    Workflows ({workflows.length})
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto px-4 py-3 custom-scrollbar min-h-0">
                {tab === "runs" ? (
                  <div className="flex flex-col gap-2.5">
                    {/* Branch Filter Row */}
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <button
                        type="button"
                        onClick={() => setBranchOnly((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                          branchOnly
                            ? "bg-[#007AFF] text-white"
                            : "bg-white text-black/75 border border-[#C6C6C8]/60"
                        }`}
                      >
                        <GitBranch className="w-3 h-3" strokeWidth={2.4} />
                        <span>{branchOnly ? branch : "All branches"}</span>
                      </button>

                      {hasActiveRuns && (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#007AFF]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#007AFF] animate-pulse" />
                          Live updating
                        </span>
                      )}
                    </div>

                    {loadingRuns ? (
                      <div className="flex items-center justify-center py-14 gap-2">
                        <Loader2 className="w-5 h-5 animate-spin text-[#8E8E93]" />
                        <span className="text-[13px] text-[#8E8E93] font-medium">
                          Loading runs…
                        </span>
                      </div>
                    ) : runs.length === 0 ? (
                      <div className="bg-white rounded-2xl py-10 px-4 text-center">
                        <p className="text-[14px] font-semibold text-black">
                          No workflow runs found
                        </p>
                        <p className="text-[12px] text-[#8E8E93] mt-1">
                          {branchOnly
                            ? `No runs on branch "${branch}" yet.`
                            : "Trigger a workflow or push code to see runs here."}
                        </p>
                      </div>
                    ) : (
                      runs.map((run) => {
                        const statusMeta = getRunStatusMeta(
                          run.status,
                          run.conclusion
                        );
                        const active = isRunActive(run.status);
                        const isBusy = busyRunId === run.id;
                        const isExpanded = expandedRunId === run.id;
                        const artifactState = artifactsMap[run.id];

                        return (
                          <div
                            key={run.id}
                            className="bg-white rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                          >
                            <div className="p-3.5">
                              {/* Top Row: Status + Run Number */}
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                                  style={{
                                    backgroundColor: statusMeta.bg,
                                    color: statusMeta.color,
                                  }}
                                >
                                  {renderStatusIcon(
                                    statusMeta.kind,
                                    statusMeta.color
                                  )}
                                  {statusMeta.label}
                                </span>

                                <span className="text-[11px] text-[#8E8E93] font-mono">
                                  #{run.run_number} · {timeAgo(run.created_at)}
                                </span>
                              </div>

                              {/* Run Title & Workflow */}
                              <p className="text-[14px] font-semibold text-black leading-snug break-words">
                                {run.display_title || run.name}
                              </p>

                              <div className="flex items-center flex-wrap gap-1.5 mt-1.5 text-[11px] text-[#8E8E93]">
                                <span className="font-medium text-black/70">
                                  {run.name}
                                </span>
                                {run.head_branch && (
                                  <>
                                    <span className="text-[#C6C6C8]">·</span>
                                    <span className="inline-flex items-center gap-0.5 font-mono bg-[#F2F2F7] text-black/75 px-1.5 py-0.5 rounded-md">
                                      <GitBranch
                                        className="w-2.5 h-2.5"
                                        strokeWidth={2.4}
                                      />
                                      {run.head_branch}
                                    </span>
                                  </>
                                )}
                                <span className="text-[#C6C6C8]">·</span>
                                <span>{run.event}</span>
                              </div>

                              {/* Action Buttons */}
                              <div className="flex items-center gap-1.5 mt-3 pt-2.5 border-t border-[#C6C6C8]/30 flex-wrap">
                                {active ? (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCancelRun(run)}
                                    disabled={isBusy}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#FF3B30]/12 text-[#FF3B30] active:bg-[#FF3B30]/20 text-[12px] font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-40"
                                  >
                                    <Ban
                                      className="w-3.5 h-3.5"
                                      strokeWidth={2.4}
                                    />
                                    Cancel
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleRerun(run)}
                                    disabled={isBusy}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#007AFF]/12 text-[#007AFF] active:bg-[#007AFF]/20 text-[12px] font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-40"
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <RotateCcw
                                        className="w-3.5 h-3.5"
                                        strokeWidth={2.4}
                                      />
                                    )}
                                    Re-run
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleToggleArtifacts(run.id)}
                                  className={`px-2.5 py-1.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 transition-colors ${
                                    isExpanded
                                      ? "bg-[#AF52DE] text-white"
                                      : "bg-[#F2F2F7] text-black/80 active:bg-[#E5E5EA]"
                                  }`}
                                >
                                  <Package
                                    className="w-3.5 h-3.5"
                                    strokeWidth={2.3}
                                  />
                                  Artifacts
                                  {isExpanded ? (
                                    <ChevronUp
                                      className="w-3 h-3"
                                      strokeWidth={2.6}
                                    />
                                  ) : (
                                    <ChevronDown
                                      className="w-3 h-3"
                                      strokeWidth={2.6}
                                    />
                                  )}
                                </button>

                                <a
                                  href={run.html_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="ml-auto px-2.5 py-1.5 rounded-lg bg-[#F2F2F7] text-[#007AFF] active:bg-[#E5E5EA] text-[12px] font-semibold inline-flex items-center gap-1 transition-colors"
                                  title="Open logs & details on GitHub"
                                >
                                  <span>Logs</span>
                                  <ExternalLink
                                    className="w-3 h-3"
                                    strokeWidth={2.5}
                                  />
                                </a>
                              </div>
                            </div>

                            {/* Inline Artifacts Drawer */}
                            {isExpanded && (
                              <div className="bg-[#F2F2F7]/70 border-t border-[#C6C6C8]/40 px-3.5 py-2.5">
                                {artifactState?.loading ? (
                                  <div className="flex items-center gap-2 py-2 text-[12px] text-[#8E8E93]">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    Loading artifacts…
                                  </div>
                                ) : artifactState?.error ? (
                                  <p className="text-[12px] text-[#FF3B30] py-1">
                                    {artifactState.error}
                                  </p>
                                ) : !artifactState?.items ||
                                  artifactState.items.length === 0 ? (
                                  <p className="text-[12px] text-[#8E8E93] py-1">
                                    No artifacts uploaded for this run.
                                  </p>
                                ) : (
                                  <div className="flex flex-col gap-1.5">
                                    {artifactState.items.map((art) => {
                                      const isDownloading =
                                        downloadingArtifactId === art.id;
                                      return (
                                        <div
                                          key={art.id}
                                          className="flex items-center justify-between gap-2 bg-white rounded-xl px-3 py-2"
                                        >
                                          <div className="min-w-0 flex-1">
                                            <p className="text-[13px] font-medium text-black truncate">
                                              {art.name}
                                            </p>
                                            <p className="text-[11px] text-[#8E8E93] font-mono">
                                              {formatSize(
                                                art.size_in_bytes / 1024
                                              )}
                                              {art.expired && " · Expired"}
                                            </p>
                                          </div>
                                          <button
                                            type="button"
                                            disabled={
                                              art.expired ||
                                              downloadingArtifactId !== null
                                            }
                                            onClick={() =>
                                              handleDownloadArtifact(art)
                                            }
                                            className="px-2.5 py-1.5 rounded-lg bg-[#34C759]/15 text-[#34C759] active:bg-[#34C759]/25 text-[12px] font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-40 shrink-0"
                                          >
                                            {isDownloading ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                              <Download
                                                className="w-3.5 h-3.5"
                                                strokeWidth={2.5}
                                              />
                                            )}
                                            {art.expired
                                              ? "Expired"
                                              : "Download"}
                                          </button>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <div className="px-1 text-[12px] text-[#8E8E93] leading-snug">
                      Tap <span className="font-semibold text-black">Run</span>{" "}
                      on any workflow to pick a branch and fill in{" "}
                      <span className="font-mono text-black">
                        workflow_dispatch
                      </span>{" "}
                      inputs.
                    </div>

                    {loadingWorkflows ? (
                      <div className="flex items-center justify-center py-14 gap-2">
                        <Loader2 className="w-5 h-5 animate-spin text-[#8E8E93]" />
                        <span className="text-[13px] text-[#8E8E93] font-medium">
                          Loading workflows…
                        </span>
                      </div>
                    ) : workflows.length === 0 ? (
                      <div className="bg-white rounded-2xl py-10 px-4 text-center">
                        <p className="text-[14px] font-semibold text-black">
                          No workflows found
                        </p>
                        <p className="text-[12px] text-[#8E8E93] mt-1">
                          Add YAML files inside{" "}
                          <span className="font-mono">.github/workflows/</span>{" "}
                          to use GitHub Actions.
                        </p>
                      </div>
                    ) : (
                      workflows.map((wf) => {
                        const isActive = wf.state === "active";
                        return (
                          <div
                            key={wf.id}
                            className="bg-white rounded-2xl p-3.5 flex items-center justify-between gap-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <p className="text-[14px] font-semibold text-black truncate">
                                  {wf.name}
                                </p>
                                {!isActive && (
                                  <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-md bg-[#8E8E93]/15 text-[#8E8E93] shrink-0">
                                    Disabled
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] font-mono text-[#8E8E93] truncate mt-0.5">
                                {wf.path}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => setDispatchWorkflow(wf)}
                              disabled={!isActive}
                              className="px-3 py-1.5 rounded-xl bg-[#007AFF] active:bg-[#0062CC] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 shrink-0"
                            >
                              <Play
                                className="w-3.5 h-3.5 fill-current"
                                strokeWidth={2.2}
                              />
                              Run
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Workflow Dispatch Sheet (Branch + Dynamic Inputs) */}
      <WorkflowDispatchModal
        isOpen={dispatchWorkflow !== null}
        workflow={dispatchWorkflow}
        owner={owner}
        repo={repo}
        defaultBranch={branch}
        onClose={() => setDispatchWorkflow(null)}
        onTriggered={handleWorkflowTriggered}
      />

      {/* Cancel Run Confirm */}
      <ConfirmModal
        isOpen={confirmCancelRun !== null}
        title="Cancel Workflow Run?"
        message={
          confirmCancelRun
            ? `Stop "${confirmCancelRun.name}" (#${confirmCancelRun.run_number})?`
            : ""
        }
        confirmText="Cancel Run"
        cancelText="Keep Running"
        isDestructive
        loading={cancelling}
        onCancel={() => setConfirmCancelRun(null)}
        onConfirm={executeCancelRun}
      />

      {/* Alert Modal */}
      <AlertModal
        isOpen={alertConfig.isOpen}
        message={alertConfig.message}
        type={alertConfig.type}
        title={alertConfig.title}
        onClose={() => setAlertConfig({ ...alertConfig, isOpen: false })}
      />
    </>
  );
}
