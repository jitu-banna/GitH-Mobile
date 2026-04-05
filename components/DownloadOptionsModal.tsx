"use client";

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Package,
  FileText,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Download,
  Lock,
} from "lucide-react";
import { fetchRepoTextFiles, getBranchZipUrl } from "@/actions/zipExport";
import { createTextPartsZip } from "@/lib/zipExport";
import { downloadBlob } from "@/lib/utils";
import AlertModal from "./AlertModal";

type View = "options" | "fetching" | "building" | "done" | "error";

interface DownloadOptionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  owner: string;
  repo: string;
  branch: string;
  repoName: string;
  repoSizeKB?: number;
  isPrivate?: boolean;
}

const SIGNED_URL_CACHE_MS = 30_000;

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export default function DownloadOptionsModal({
  isOpen,
  onClose,
  owner,
  repo,
  branch,
  repoName,
  repoSizeKB,
  isPrivate = false,
}: DownloadOptionsModalProps) {
  const [view, setView] = useState<View>("options");
  const [progress, setProgress] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [fileCount, setFileCount] = useState(0);

  const [downloadingZip, setDownloadingZip] = useState(false);
  const [copyingZip, setCopyingZip] = useState(false);
  const [copiedZip, setCopiedZip] = useState(false);

  const cachedSignedRef = useRef<{ url: string; expiresAt: number } | null>(
    null
  );
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const showAlert = (
    message: string,
    type: "info" | "success" | "error" | "warning" = "error",
    title?: string
  ) => {
    setAlertConfig({ isOpen: true, message, type, title });
  };

  useEffect(() => {
    if (isOpen) {
      setView("options");
      setProgress("");
      setErrorMsg("");
      setFileCount(0);
      setDownloadingZip(false);
      setCopyingZip(false);
      setCopiedZip(false);
      cachedSignedRef.current = null;
    }
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, [isOpen, owner, repo, branch]);

  const isBusy =
    view === "fetching" ||
    view === "building" ||
    downloadingZip ||
    copyingZip;

  const publicZipUrl = `https://github.com/${owner}/${repo}/archive/refs/heads/${encodeURIComponent(
    branch
  )}.zip`;

  const triggerDirectDownload = (url: string, fileName: string) => {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const getValidCachedUrl = (): string | null => {
    const cached = cachedSignedRef.current;
    if (cached && cached.expiresAt > Date.now()) {
      return cached.url;
    }
    cachedSignedRef.current = null;
    return null;
  };

  const markCopied = () => {
    setCopiedZip(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      setCopiedZip(false);
    }, 2000);
  };

  const handleStandardZip = async () => {
    if (isBusy) return;

    if (!isPrivate) {
      triggerDirectDownload(publicZipUrl, `${repo}-${branch}.zip`);
      onClose();
      return;
    }

    const cached = getValidCachedUrl();
    if (cached) {
      triggerDirectDownload(cached, `${repo}-${branch}.zip`);
      onClose();
      return;
    }

    setDownloadingZip(true);
    try {
      const res = await getBranchZipUrl(owner, repo, branch);
      if (!res.success) {
        showAlert(res.error, "error", "Download Failed");
        return;
      }
      cachedSignedRef.current = {
        url: res.url,
        expiresAt: Date.now() + SIGNED_URL_CACHE_MS,
      };
      triggerDirectDownload(res.url, `${repo}-${branch}.zip`);
      onClose();
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleCopyZipLink = async () => {
    if (isBusy) return;

    // Public repo: permanent archive URL (synchronous copy)
    if (!isPrivate) {
      const ok = await copyTextToClipboard(publicZipUrl);
      if (!ok) {
        showAlert("Failed to copy URL to clipboard.", "error");
        return;
      }
      markCopied();
      return;
    }

    // Private repo: use fresh cached signed URL synchronously if available
    const cached = getValidCachedUrl();
    if (cached) {
      const ok = await copyTextToClipboard(cached);
      if (!ok) {
        showAlert("Failed to copy URL to clipboard.", "error");
        return;
      }
      markCopied();
      return;
    }

    setCopyingZip(true);
    try {
      const res = await getBranchZipUrl(owner, repo, branch);
      if (!res.success) {
        showAlert(res.error, "error", "Copy Link Failed");
        return;
      }

      cachedSignedRef.current = {
        url: res.url,
        expiresAt: Date.now() + SIGNED_URL_CACHE_MS,
      };

      const ok = await copyTextToClipboard(res.url);
      if (!ok) {
        showAlert(
          "Signed link is ready, but the browser blocked automatic clipboard access. Tap Copy Link once more to copy it.",
          "warning",
          "Tap Copy Again"
        );
        return;
      }
      markCopied();
    } finally {
      setCopyingZip(false);
    }
  };

  const handleTextExport = async () => {
    if (isBusy) return;
    setView("fetching");
    setProgress("Downloading repository from GitHub…");

    try {
      const result = await fetchRepoTextFiles(owner, repo, branch);

      if (!result.success) {
        setView("error");
        setErrorMsg(result.error);
        return;
      }

      setFileCount(result.files.length);
      setProgress(`Building ZIP with ${result.files.length} files…`);
      setView("building");

      const blob = await createTextPartsZip(result.files, 10);
      downloadBlob(blob, `${repo}-${branch}-textparts.zip`);

      setView("done");
    } catch (err: any) {
      console.error("Export failed:", err);
      setView("error");
      setErrorMsg(err?.message || "Export failed. Please try again.");
    }
  };

  const handleClose = () => {
    if (isBusy) return;
    onClose();
  };

  const isLarge = (repoSizeKB ?? 0) > 20000;

  return (
    <>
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
              className="w-full sm:max-w-[420px] bg-[#F2F2F7] rounded-t-[20px] sm:rounded-[20px] overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
            >
              {/* Grabber */}
              <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
                <div className="w-9 h-[5px] rounded-full bg-black/20" />
              </div>

              {/* Header */}
              <div className="flex items-center justify-between px-4 pt-3 pb-3 shrink-0">
                <div className="min-w-0 flex-1">
                  <h2 className="text-[16px] font-semibold text-black tracking-tight truncate">
                    Download Repository
                  </h2>
                  <p className="text-[12px] text-[#8E8E93] truncate mt-0.5">
                    {repoName} · {branch}
                  </p>
                </div>
                <button
                  onClick={handleClose}
                  disabled={isBusy}
                  className="w-7 h-7 flex items-center justify-center rounded-full bg-black/5 text-[#8E8E93] active:bg-black/10 transition-colors disabled:opacity-40 shrink-0"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2.5} />
                </button>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto px-4 pb-4 pb-safe">
                {view === "options" && (
                  <div className="flex flex-col gap-2.5">
                    {isPrivate && (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#FF9500]/10 text-[#FF9500] text-[11px] font-medium">
                        <Lock
                          className="w-3.5 h-3.5 shrink-0"
                          strokeWidth={2.4}
                        />
                        <span>
                          Private repo — copied ZIP link is a direct signed URL
                          (temporary).
                        </span>
                      </div>
                    )}

                    {/* Standard ZIP Card with Download + Copy Link */}
                    <div className="bg-white rounded-2xl p-4 flex flex-col gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-[#007AFF]/15 flex items-center justify-center shrink-0">
                          <Package
                            className="w-5 h-5 text-[#007AFF]"
                            strokeWidth={2.3}
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-[15px] font-semibold text-black leading-tight">
                            Download as ZIP
                          </div>
                          <div className="text-[12px] text-[#8E8E93] mt-1 leading-snug">
                            Standard GitHub archive. Includes all files (text +
                            binary).
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-2.5 border-t border-[#C6C6C8]/30">
                        <button
                          type="button"
                          onClick={handleCopyZipLink}
                          disabled={isBusy}
                          className={`flex-1 h-9 px-3 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 ${
                            copiedZip
                              ? "bg-[#34C759] text-white"
                              : "bg-[#F2F2F7] text-[#007AFF] active:bg-[#E5E5EA]"
                          }`}
                          title={
                            isPrivate
                              ? "Copy temporary signed ZIP link"
                              : "Copy direct ZIP link"
                          }
                        >
                          {copyingZip ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : copiedZip ? (
                            <Check className="w-3.5 h-3.5" strokeWidth={2.6} />
                          ) : (
                            <Copy className="w-3.5 h-3.5" strokeWidth={2.3} />
                          )}
                          <span>
                            {copyingZip
                              ? "Preparing…"
                              : copiedZip
                              ? "Copied!"
                              : "Copy Link"}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={handleStandardZip}
                          disabled={isBusy}
                          className="flex-1 h-9 px-3 rounded-xl bg-[#007AFF] active:bg-[#0062CC] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40"
                        >
                          {downloadingZip ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download
                              className="w-3.5 h-3.5"
                              strokeWidth={2.4}
                            />
                          )}
                          <span>
                            {downloadingZip ? "Preparing…" : "Download"}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Text Parts */}
                    <button
                      type="button"
                      onClick={handleTextExport}
                      disabled={isBusy}
                      className="bg-white rounded-2xl p-4 flex items-start gap-3 text-left active:bg-[#F2F2F7] transition-colors disabled:opacity-40"
                    >
                      <div className="w-10 h-10 rounded-xl bg-[#34C759]/15 flex items-center justify-center shrink-0">
                        <FileText
                          className="w-5 h-5 text-[#34C759]"
                          strokeWidth={2.3}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[15px] font-semibold text-black leading-tight">
                          Download as 10 Text Files
                        </div>
                        <div className="text-[12px] text-[#8E8E93] mt-1 leading-snug">
                          All text files split into{" "}
                          <span className="font-mono">part_01.txt</span> …{" "}
                          <span className="font-mono">part_10.txt</span>. Binary
                          files skipped.
                        </div>
                        <div className="text-[11px] text-[#FF9500] mt-1.5 flex items-center gap-1">
                          ⚡ Single download — fastest method
                        </div>
                        {isLarge && (
                          <div className="text-[11px] text-[#FF3B30] mt-1 flex items-center gap-1">
                            ⚠️ Large repo — may take a while
                          </div>
                        )}
                      </div>
                    </button>
                  </div>
                )}

                {(view === "fetching" || view === "building") && (
                  <div className="flex flex-col items-center justify-center py-8 gap-4">
                    <Loader2
                      className="w-8 h-8 text-[#007AFF] animate-spin"
                      strokeWidth={2.3}
                    />
                    <div className="text-center">
                      <p className="text-[14px] font-semibold text-black">
                        {view === "fetching"
                          ? "Downloading repository…"
                          : "Building ZIP…"}
                      </p>
                      <p className="text-[12px] text-[#8E8E93] mt-1">
                        {progress}
                      </p>
                    </div>
                    <p className="text-[11px] text-[#8E8E93] text-center max-w-[280px] mt-2">
                      Please don&apos;t close the app while this runs.
                    </p>
                  </div>
                )}

                {view === "done" && (
                  <div className="flex flex-col items-center justify-center py-8 gap-3">
                    <div className="w-14 h-14 rounded-full bg-[#34C759]/15 flex items-center justify-center">
                      <CheckCircle2
                        className="w-8 h-8 text-[#34C759]"
                        strokeWidth={2.3}
                      />
                    </div>
                    <div className="text-center">
                      <p className="text-[15px] font-semibold text-black">
                        Export Complete!
                      </p>
                      <p className="text-[12px] text-[#8E8E93] mt-1">
                        {fileCount} text files exported to 10 parts
                      </p>
                    </div>
                    <button
                      onClick={onClose}
                      className="mt-3 px-6 py-2.5 bg-[#007AFF] active:bg-[#0062CC] text-white text-[14px] font-semibold rounded-2xl transition-colors"
                    >
                      Done
                    </button>
                  </div>
                )}

                {view === "error" && (
                  <div className="flex flex-col items-center justify-center py-8 gap-3">
                    <div className="w-14 h-14 rounded-full bg-[#FF3B30]/15 flex items-center justify-center">
                      <AlertCircle
                        className="w-8 h-8 text-[#FF3B30]"
                        strokeWidth={2.3}
                      />
                    </div>
                    <div className="text-center">
                      <p className="text-[15px] font-semibold text-black">
                        Export Failed
                      </p>
                      <p className="text-[12px] text-[#8E8E93] mt-1 px-2 break-words">
                        {errorMsg}
                      </p>
                    </div>
                    <div className="flex gap-2 mt-3">
                      <button
                        onClick={() => setView("options")}
                        className="px-5 py-2.5 bg-transparent text-[#007AFF] text-[14px] font-semibold rounded-2xl active:bg-black/5 transition-colors"
                      >
                        Try Again
                      </button>
                      <button
                        onClick={onClose}
                        className="px-5 py-2.5 bg-[#007AFF] active:bg-[#0062CC] text-white text-[14px] font-semibold rounded-2xl transition-colors"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                )}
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
