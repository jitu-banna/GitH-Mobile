"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Play,
  GitBranch,
  ChevronDown,
  Loader2,
  AlertCircle,
  History,
  RotateCcw,
  ExternalLink,
  CheckCircle2,
} from "lucide-react";
import { fetchBranches } from "@/actions/github";
import {
  fetchWorkflowDispatchMeta,
  triggerWorkflow,
  type WorkflowItem,
  type WorkflowDispatchMeta,
} from "@/actions/githubActions";
import {
  getInitialInputValues,
  validateWorkflowInputs,
  buildDispatchInputsPayload,
  shouldUseMultilineInput,
  loadLastWorkflowInputs,
  saveLastWorkflowInputs,
} from "@/lib/workflowInputs";
import IOSToggle from "./IOSToggle";
import AlertModal from "./AlertModal";

interface WorkflowDispatchModalProps {
  isOpen: boolean;
  workflow: WorkflowItem | null;
  owner: string;
  repo: string;
  defaultBranch: string;
  onClose: () => void;
  onTriggered: (branch: string) => void;
}

export default function WorkflowDispatchModal({
  isOpen,
  workflow,
  owner,
  repo,
  defaultBranch,
  onClose,
  onTriggered,
}: WorkflowDispatchModalProps) {
  const [selectedBranch, setSelectedBranch] = useState(defaultBranch);
  const [branches, setBranches] = useState<string[]>([defaultBranch]);
  const [loadingBranches, setLoadingBranches] = useState(false);

  const [meta, setMeta] = useState<WorkflowDispatchMeta | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [lastUsed, setLastUsed] = useState<Record<string, string> | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [alertConfig, setAlertConfig] = useState<{
    isOpen: boolean;
    message: string;
    title?: string;
    type: "info" | "success" | "error" | "warning";
  }>({
    isOpen: false,
    message: "",
    title: undefined,
    type: "error",
  });

  const loadMeta = useCallback(
    async (wf: WorkflowItem, refBranch: string) => {
      setLoadingMeta(true);
      setMetaError(null);
      setMeta(null);
      setFieldErrors({});
      try {
        const res = await fetchWorkflowDispatchMeta(
          owner,
          repo,
          wf.path,
          refBranch
        );
        if ("error" in res) {
          setMetaError(res.error);
          return;
        }
        setMeta({
          supportsDispatch: res.supportsDispatch,
          inputs: res.inputs,
          environments: res.environments,
          workflowName: res.workflowName,
        });
        setValues(getInitialInputValues(res.inputs));
      } finally {
        setLoadingMeta(false);
      }
    },
    [owner, repo]
  );

  // Initialize when modal opens or workflow changes
  useEffect(() => {
    if (!isOpen || !workflow) return;

    setSelectedBranch(defaultBranch);
    setBranches([defaultBranch]);
    setSubmitting(false);
    setFieldErrors({});
    setLastUsed(loadLastWorkflowInputs(owner, repo, workflow.id));

    loadMeta(workflow, defaultBranch);

    let cancelled = false;
    setLoadingBranches(true);
    fetchBranches(owner, repo)
      .then((data) => {
        if (cancelled || !Array.isArray(data)) return;
        const names = data
          .map((b: any) => (typeof b?.name === "string" ? b.name : ""))
          .filter(Boolean);
        if (names.length > 0) {
          setBranches(
            names.includes(defaultBranch) ? names : [defaultBranch, ...names]
          );
        }
      })
      .catch(() => {
        // Keep defaultBranch fallback
      })
      .finally(() => {
        if (!cancelled) setLoadingBranches(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, workflow, owner, repo, defaultBranch, loadMeta]);

  const handleBranchChange = (nextBranch: string) => {
    setSelectedBranch(nextBranch);
    if (workflow) {
      loadMeta(workflow, nextBranch);
    }
  };

  const handleFieldChange = (name: string, nextValue: string) => {
    setValues((prev) => ({ ...prev, [name]: nextValue }));
    if (fieldErrors[name]) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[name];
        return copy;
      });
    }
  };

  const hasApplicableLastUsed = useMemo(() => {
    if (!lastUsed || !meta || meta.inputs.length === 0) return false;
    return meta.inputs.some((inp) =>
      Object.prototype.hasOwnProperty.call(lastUsed, inp.name)
    );
  }, [lastUsed, meta]);

  const handleApplyLastUsed = () => {
    if (!lastUsed || !meta) return;
    const next: Record<string, string> = { ...getInitialInputValues(meta.inputs) };
    for (const inp of meta.inputs) {
      if (Object.prototype.hasOwnProperty.call(lastUsed, inp.name)) {
        next[inp.name] = lastUsed[inp.name];
      }
    }
    setValues(next);
    setFieldErrors({});
  };

  const handleResetDefaults = () => {
    if (!meta) return;
    setValues(getInitialInputValues(meta.inputs));
    setFieldErrors({});
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!workflow || !meta || !meta.supportsDispatch || submitting) return;

    const errors = validateWorkflowInputs(meta.inputs, values);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    const payload = buildDispatchInputsPayload(meta.inputs, values);
    setSubmitting(true);
    try {
      const res = await triggerWorkflow(
        owner,
        repo,
        workflow.id,
        selectedBranch,
        payload
      );
      if ("error" in res) {
        setAlertConfig({
          isOpen: true,
          title: "Could Not Run Workflow",
          message: res.error,
          type: "error",
        });
        return;
      }

      if (meta.inputs.length > 0) {
        saveLastWorkflowInputs(owner, repo, workflow.id, values);
      }

      onTriggered(selectedBranch);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  const canRun =
    Boolean(meta?.supportsDispatch) && !loadingMeta && !metaError && !submitting;

  return (
    <>
      <AnimatePresence>
        {isOpen && workflow && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={handleClose}
            className="fixed inset-0 z-[10000] flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-sm px-0 sm:px-4"
          >
            <motion.div
              initial={{ y: "100%", opacity: 0, scale: 0.98 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: "100%", opacity: 0, scale: 0.98 }}
              transition={{ type: "spring", damping: 30, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-[500px] bg-[#F2F2F7] rounded-t-[20px] sm:rounded-[20px] overflow-hidden shadow-2xl flex flex-col max-h-[88vh]"
            >
              {/* Grabber */}
              <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
                <div className="w-9 h-[5px] rounded-full bg-black/20" />
              </div>

              {/* Header */}
              <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-3 border-b border-[#C6C6C8]/40 shrink-0">
                <div className="min-w-0 flex-1">
                  <h2 className="text-[16px] font-semibold text-black tracking-tight truncate">
                    Run Workflow
                  </h2>
                  <p className="text-[12px] text-[#8E8E93] truncate mt-0.5">
                    {workflow.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={submitting}
                  className="w-7 h-7 flex items-center justify-center rounded-full bg-black/5 text-[#8E8E93] active:bg-black/10 transition-colors disabled:opacity-40 shrink-0"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2.5} />
                </button>
              </div>

              {/* Body */}
              <form
                id="workflow-dispatch-form"
                onSubmit={handleSubmit}
                className="flex-1 overflow-y-auto px-4 py-3.5 flex flex-col gap-3.5 custom-scrollbar min-h-0"
              >
                {/* Branch Selector */}
                <div>
                  <div className="text-[11px] font-semibold text-[#8E8E93] uppercase tracking-wider px-1 mb-1.5">
                    Use workflow from
                  </div>
                  <div className="relative bg-white rounded-2xl px-3.5 py-2.5 flex items-center gap-2.5">
                    <GitBranch
                      className="w-4 h-4 text-[#007AFF] shrink-0"
                      strokeWidth={2.3}
                    />
                    <select
                      value={selectedBranch}
                      onChange={(e) => handleBranchChange(e.target.value)}
                      disabled={submitting || loadingMeta}
                      className="flex-1 bg-transparent text-[14px] font-mono font-medium text-black outline-none pr-6 truncate disabled:opacity-50"
                    >
                      {branches.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                    {loadingBranches ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#8E8E93] shrink-0" />
                    ) : (
                      <ChevronDown
                        className="w-4 h-4 text-[#8E8E93] pointer-events-none shrink-0"
                        strokeWidth={2.5}
                      />
                    )}
                  </div>
                </div>

                {/* State: Loading YAML */}
                {loadingMeta ? (
                  <div className="bg-white rounded-2xl py-10 px-4 flex flex-col items-center justify-center gap-2.5">
                    <Loader2 className="w-5 h-5 animate-spin text-[#007AFF]" />
                    <p className="text-[13px] text-[#8E8E93] font-medium">
                      Reading workflow inputs…
                    </p>
                  </div>
                ) : metaError ? (
                  <div className="bg-white rounded-2xl p-4 flex flex-col items-center text-center gap-2.5">
                    <div className="w-10 h-10 rounded-full bg-[#FF3B30]/12 flex items-center justify-center">
                      <AlertCircle
                        className="w-5 h-5 text-[#FF3B30]"
                        strokeWidth={2.3}
                      />
                    </div>
                    <p className="text-[14px] font-semibold text-black">
                      Could not load workflow
                    </p>
                    <p className="text-[12.5px] text-[#8E8E93] leading-snug break-words">
                      {metaError}
                    </p>
                    <button
                      type="button"
                      onClick={() => loadMeta(workflow, selectedBranch)}
                      className="mt-1 px-4 py-1.5 rounded-full bg-[#007AFF]/12 text-[#007AFF] text-[12px] font-semibold active:bg-[#007AFF]/20 transition-colors"
                    >
                      Try Again
                    </button>
                  </div>
                ) : meta && !meta.supportsDispatch ? (
                  <div className="bg-white rounded-2xl p-4 flex flex-col items-center text-center gap-2.5">
                    <div className="w-10 h-10 rounded-full bg-[#FF9500]/12 flex items-center justify-center">
                      <AlertCircle
                        className="w-5 h-5 text-[#FF9500]"
                        strokeWidth={2.3}
                      />
                    </div>
                    <p className="text-[14px] font-semibold text-black">
                      Manual trigger not enabled
                    </p>
                    <p className="text-[12.5px] text-[#8E8E93] leading-snug">
                      This workflow does not define{" "}
                      <span className="font-mono text-black/80">
                        on: workflow_dispatch
                      </span>{" "}
                      on branch{" "}
                      <span className="font-mono text-black/80">
                        {selectedBranch}
                      </span>
                      .
                    </p>
                    {workflow.html_url && (
                      <a
                        href={workflow.html_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 px-4 py-1.5 rounded-full bg-[#007AFF]/12 text-[#007AFF] text-[12px] font-semibold inline-flex items-center gap-1"
                      >
                        <span>View Workflow YAML</span>
                        <ExternalLink className="w-3 h-3" strokeWidth={2.5} />
                      </a>
                    )}
                  </div>
                ) : meta && meta.inputs.length === 0 ? (
                  <div className="bg-white rounded-2xl p-4 flex items-start gap-3">
                    <div className="w-8 h-8 rounded-full bg-[#34C759]/12 flex items-center justify-center shrink-0 mt-0.5">
                      <CheckCircle2
                        className="w-4 h-4 text-[#34C759]"
                        strokeWidth={2.4}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-semibold text-black">
                        Ready to run
                      </p>
                      <p className="text-[12.5px] text-[#8E8E93] mt-0.5 leading-snug">
                        This workflow has no custom inputs. Tap Run Workflow to
                        start it on{" "}
                        <span className="font-mono text-black/80">
                          {selectedBranch}
                        </span>
                        .
                      </p>
                    </div>
                  </div>
                ) : meta ? (
                  <div className="flex flex-col gap-2.5">
                    {/* Inputs Header + Quick Fill Shortcuts */}
                    <div className="flex items-center justify-between gap-2 px-1">
                      <span className="text-[11px] font-semibold text-[#8E8E93] uppercase tracking-wider">
                        Inputs ({meta.inputs.length})
                      </span>

                      <div className="flex items-center gap-1.5">
                        {hasApplicableLastUsed && (
                          <button
                            type="button"
                            onClick={handleApplyLastUsed}
                            disabled={submitting}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#007AFF]/12 text-[#007AFF] active:bg-[#007AFF]/20 text-[11px] font-semibold transition-colors disabled:opacity-40"
                          >
                            <History className="w-3 h-3" strokeWidth={2.4} />
                            Use last
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleResetDefaults}
                          disabled={submitting}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-black/[0.06] text-black/70 active:bg-black/10 text-[11px] font-semibold transition-colors disabled:opacity-40"
                        >
                          <RotateCcw className="w-3 h-3" strokeWidth={2.4} />
                          Reset
                        </button>
                      </div>
                    </div>

                    {/* Dynamic Input Cards */}
                    <div className="flex flex-col gap-2.5">
                      {meta.inputs.map((inp) => {
                        const val = values[inp.name] ?? "";
                        const err = fieldErrors[inp.name];
                        const isMultiline = shouldUseMultilineInput(inp, val);

                        if (inp.type === "boolean") {
                          return (
                            <div
                              key={inp.name}
                              className="bg-white rounded-2xl px-4 py-3 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[14px] font-semibold text-black font-mono break-all">
                                    {inp.name}
                                  </span>
                                  {inp.required && (
                                    <span className="text-[#FF3B30] text-[13px] font-bold">
                                      *
                                    </span>
                                  )}
                                </div>
                                {inp.description && (
                                  <p className="text-[12px] text-[#8E8E93] mt-0.5 leading-snug">
                                    {inp.description}
                                  </p>
                                )}
                              </div>
                              <IOSToggle
                                checked={val === "true"}
                                onChange={(checked) =>
                                  handleFieldChange(
                                    inp.name,
                                    checked ? "true" : "false"
                                  )
                                }
                                disabled={submitting}
                              />
                            </div>
                          );
                        }

                        return (
                          <div
                            key={inp.name}
                            className={`bg-white rounded-2xl px-4 py-3 border transition-colors ${
                              err ? "border-[#FF3B30]/70" : "border-transparent"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <label
                                htmlFor={`wf-input-${inp.name}`}
                                className="text-[13px] font-semibold text-black font-mono break-all"
                              >
                                {inp.name}
                                {inp.required && (
                                  <span className="text-[#FF3B30] ml-0.5">*</span>
                                )}
                              </label>
                              {inp.type !== "string" && (
                                <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-md bg-[#F2F2F7] text-[#8E8E93] shrink-0">
                                  {inp.type}
                                </span>
                              )}
                            </div>

                            {inp.description && (
                              <p className="text-[12px] text-[#8E8E93] mb-2 leading-snug">
                                {inp.description}
                              </p>
                            )}

                            {inp.type === "choice" &&
                            inp.options &&
                            inp.options.length > 0 ? (
                              <div className="relative bg-[#F2F2F7] rounded-[10px] flex items-center">
                                <select
                                  id={`wf-input-${inp.name}`}
                                  value={val}
                                  onChange={(e) =>
                                    handleFieldChange(inp.name, e.target.value)
                                  }
                                  disabled={submitting}
                                  className="w-full bg-transparent px-3 py-2.5 pr-8 text-[15px] text-black outline-none disabled:opacity-50"
                                >
                                  <option value="">Select an option…</option>
                                  {inp.options.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown
                                  className="w-4 h-4 text-[#8E8E93] absolute right-2.5 pointer-events-none"
                                  strokeWidth={2.5}
                                />
                              </div>
                            ) : inp.type === "environment" &&
                              meta.environments.length > 0 ? (
                              <div className="relative bg-[#F2F2F7] rounded-[10px] flex items-center">
                                <select
                                  id={`wf-input-${inp.name}`}
                                  value={val}
                                  onChange={(e) =>
                                    handleFieldChange(inp.name, e.target.value)
                                  }
                                  disabled={submitting}
                                  className="w-full bg-transparent px-3 py-2.5 pr-8 text-[15px] text-black outline-none disabled:opacity-50"
                                >
                                  <option value="">Select environment…</option>
                                  {meta.environments.map((envName) => (
                                    <option key={envName} value={envName}>
                                      {envName}
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown
                                  className="w-4 h-4 text-[#8E8E93] absolute right-2.5 pointer-events-none"
                                  strokeWidth={2.5}
                                />
                              </div>
                            ) : isMultiline ? (
                              <textarea
                                id={`wf-input-${inp.name}`}
                                value={val}
                                onChange={(e) =>
                                  handleFieldChange(inp.name, e.target.value)
                                }
                                disabled={submitting}
                                rows={3}
                                autoComplete="off"
                                autoCapitalize="off"
                                autoCorrect="off"
                                spellCheck={false}
                                placeholder={
                                  inp.defaultValue || `Enter ${inp.name}…`
                                }
                                className="w-full bg-[#F2F2F7] rounded-[10px] px-3 py-2 text-[15px] font-mono text-black placeholder:text-[#8E8E93] outline-none focus:ring-2 focus:ring-[#007AFF]/40 resize-y leading-snug disabled:opacity-50"
                              />
                            ) : (
                              <input
                                id={`wf-input-${inp.name}`}
                                type="text"
                                inputMode={
                                  inp.type === "number" ? "decimal" : "text"
                                }
                                value={val}
                                onChange={(e) =>
                                  handleFieldChange(inp.name, e.target.value)
                                }
                                disabled={submitting}
                                autoComplete="off"
                                autoCapitalize="off"
                                autoCorrect="off"
                                spellCheck={false}
                                placeholder={
                                  inp.defaultValue || `Enter ${inp.name}…`
                                }
                                className="w-full bg-[#F2F2F7] rounded-[10px] px-3 py-2.5 text-[15px] text-black placeholder:text-[#8E8E93] outline-none focus:ring-2 focus:ring-[#007AFF]/40 disabled:opacity-50"
                              />
                            )}

                            {err && (
                              <p className="text-[11.5px] text-[#FF3B30] font-medium mt-1.5">
                                {err}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </form>

              {/* Footer */}
              <div className="px-4 py-3 border-t border-[#C6C6C8]/40 bg-[#F2F2F7] flex items-center gap-2 shrink-0 pb-safe">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={submitting}
                  className="px-4 py-3 text-[15px] font-semibold text-[#007AFF] active:bg-black/5 rounded-2xl transition-colors disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="workflow-dispatch-form"
                  disabled={!canRun}
                  className="flex-1 py-3 bg-[#007AFF] active:bg-[#0062CC] text-white text-[15px] font-semibold rounded-2xl transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play
                      className="w-4 h-4 fill-current"
                      strokeWidth={2.2}
                    />
                  )}
                  {submitting ? "Triggering…" : "Run Workflow"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AlertModal
        isOpen={alertConfig.isOpen}
        title={alertConfig.title}
        message={alertConfig.message}
        type={alertConfig.type}
        onClose={() => setAlertConfig((prev) => ({ ...prev, isOpen: false }))}
      />
    </>
  );
}
