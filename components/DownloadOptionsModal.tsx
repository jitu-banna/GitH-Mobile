"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Package,
  FileText,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { fetchRepoTextFiles } from "@/actions/zipExport";
import { createTextPartsZip } from "@/lib/zipExport";
import { downloadBlob } from "@/lib/utils";

type View = "options" | "fetching" | "building" | "done" | "error";

interface DownloadOptionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  owner: string;
  repo: string;
  branch: string;
  repoName: string;
  repoSizeKB?: number;
}

export default function DownloadOptionsModal({
  isOpen,
  onClose,
  owner,
  repo,
  branch,
  repoName,
  repoSizeKB,
}: DownloadOptionsModalProps) {
  const [view, setView] = useState<View>("options");
  const [progress, setProgress] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [fileCount, setFileCount] = useState(0);

  useEffect(() => {
    if (isOpen) {
      setView("options");
      setProgress("");
      setErrorMsg("");
      setFileCount(0);
    }
  }, [isOpen]);

  const isBusy = view === "fetching" || view === "building";

  const handleStandardZip = () => {
    const url = `https://github.com/${owner}/${repo}/archive/refs/heads/${encodeURIComponent(
      branch
    )}.zip`;
    const link = document.createElement("a");
    link.href = url;
    link.download = `${repo}-${branch}.zip`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    onClose();
  };

  const handleTextExport = async () => {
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

  const isLarge = (repoSizeKB ?? 0) > 20000; // >20 MB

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
            <div className="flex-1 overflow-y-auto px-4 pb-4">
              {view === "options" && (
                <div className="flex flex-col gap-2.5">
                  {/* Standard ZIP */}
                  <button
                    onClick={handleStandardZip}
                    className="bg-white rounded-2xl p-4 flex items-start gap-3 text-left active:bg-[#F2F2F7] transition-colors"
                  >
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
                  </button>

                  {/* Text Parts */}
                  <button
                    onClick={handleTextExport}
                    className="bg-white rounded-2xl p-4 flex items-start gap-3 text-left active:bg-[#F2F2F7] transition-colors"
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

              {isBusy && (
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
                    Please don't close the app while this runs.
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
  );
}