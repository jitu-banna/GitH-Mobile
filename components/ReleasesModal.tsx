"use client";

import { useState, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  RefreshCw,
  ExternalLink,
  Tag,
  Download,
  Copy,
  Check,
  Loader2,
  Package,
  FileArchive,
  Lock,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  fetchReleases,
  getReleaseAssetDownloadUrl,
  getReleaseSourceZipUrl,
  type ReleaseItem,
  type ReleaseAssetItem,
} from "@/actions/githubReleases";
import { formatSize } from "@/lib/utils";
import AlertModal from "./AlertModal";

interface ReleasesModalProps {
  isOpen: boolean;
  onClose: () => void;
  owner: string;
  repo: string;
}

function timeAgo(iso?: string | null): string {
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

function formatDownloads(count: number): string {
  if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
  if (count >= 1000) return `${(count / 1000).toFixed(1)}k`;
  return String(count);
}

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

export default function ReleasesModal({
  isOpen,
  onClose,
  owner,
  repo,
}: ReleasesModalProps) {
  const [releases, setReleases] = useState<ReleaseItem[]>([]);
  const [isPrivate, setIsPrivate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [expandedNotes, setExpandedNotes] = useState<Record<number, boolean>>(
    {}
  );
  const [downloadingAssetId, setDownloadingAssetId] = useState<number | null>(
    null
  );
  const [copyingAssetId, setCopyingAssetId] = useState<number | null>(null);
  const [copiedAssetId, setCopiedAssetId] = useState<number | null>(null);
  const [downloadingSourceId, setDownloadingSourceId] = useState<number | null>(
    null
  );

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

  const loadReleases = useCallback(
    async (silent = false) => {
      if (!owner || !repo) return;
      if (!silent) setLoading(true);
      try {
        const res = await fetchReleases(owner, repo);
        if ("error" in res) {
          if (!silent) showAlert(res.error, "error", "Releases Error");
          return;
        }
        setIsPrivate(res.isPrivate);
        setReleases(res.releases);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [owner, repo]
  );

  useEffect(() => {
    if (!isOpen) return;
    setExpandedNotes({});
    setCopiedAssetId(null);
    loadReleases(false);
  }, [isOpen, owner, repo, loadReleases]);

  const handleManualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await loadReleases(true);
    } finally {
      setRefreshing(false);
    }
  };

  const handleOpenGitHubReleases = () => {
    window.open(
      `https://github.com/${owner}/${repo}/releases`,
      "_blank",
      "noopener,noreferrer"
    );
  };

  const triggerDirectDownload = (url: string, fileName: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadAsset = async (asset: ReleaseAssetItem) => {
    if (downloadingAssetId !== null) return;

    // Public repos: direct GitHub CDN link, zero extra API calls or server load
    if (!isPrivate && asset.browser_download_url) {
      triggerDirectDownload(asset.browser_download_url, asset.name);
      return;
    }

    // Private repos: resolve short-lived pre-signed CDN URL (zero server bytes)
    setDownloadingAssetId(asset.id);
    try {
      const res = await getReleaseAssetDownloadUrl(owner, repo, asset.id);
      if ("error" in res) {
        showAlert(res.error, "error", "Download Failed");
        return;
      }
      triggerDirectDownload(res.url, asset.name);
    } finally {
      setDownloadingAssetId(null);
    }
  };

  const handleCopyAssetUrl = async (asset: ReleaseAssetItem) => {
    if (copyingAssetId !== null) return;

    // Public repos: permanent browser download URL
    if (!isPrivate && asset.browser_download_url) {
      const copied = await copyTextToClipboard(asset.browser_download_url);
      if (!copied) {
        showAlert("Failed to copy URL to clipboard.", "error");
        return;
      }
      setCopiedAssetId(asset.id);
      setTimeout(() => {
        setCopiedAssetId((prev) => (prev === asset.id ? null : prev));
      }, 2000);
      return;
    }

    // Private repos: fetch direct pre-signed CDN URL and copy it
    setCopyingAssetId(asset.id);
    try {
      const res = await getReleaseAssetDownloadUrl(owner, repo, asset.id);
      if ("error" in res) {
        showAlert(res.error, "error", "Copy URL Failed");
        return;
      }

      const copied = await copyTextToClipboard(res.url);
      if (!copied) {
        showAlert(
          "Browser blocked automatic clipboard access after loading the signed link. Tap Copy again or use Download.",
          "warning",
          "Clipboard Blocked"
        );
        return;
      }

      setCopiedAssetId(asset.id);
      setTimeout(() => {
        setCopiedAssetId((prev) => (prev === asset.id ? null : prev));
      }, 2000);
    } finally {
      setCopyingAssetId(null);
    }
  };

  const handleDownloadSourceZip = async (release: ReleaseItem) => {
    if (downloadingSourceId !== null) return;

    if (!isPrivate) {
      const url = `https://github.com/${owner}/${repo}/archive/refs/tags/${encodeURIComponent(
        release.tag_name
      )}.zip`;
      triggerDirectDownload(url, `${repo}-${release.tag_name}.zip`);
      return;
    }

    setDownloadingSourceId(release.id);
    try {
      const res = await getReleaseSourceZipUrl(owner, repo, release.tag_name);
      if ("error" in res) {
        showAlert(res.error, "error", "Download Failed");
        return;
      }
      triggerDirectDownload(res.url, `${repo}-${release.tag_name}.zip`);
    } finally {
      setDownloadingSourceId(null);
    }
  };

  // Identify the first non-draft, non-prerelease release as "Latest"
  const latestReleaseId =
    releases.find((r) => !r.draft && !r.prerelease)?.id ?? null;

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
                      Releases
                    </h2>
                    <p className="text-[12px] text-[#8E8E93] truncate mt-0.5">
                      {owner}/{repo}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={handleManualRefresh}
                      disabled={refreshing || loading}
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
                      onClick={handleOpenGitHubReleases}
                      className="h-7 px-2.5 flex items-center gap-1 rounded-full bg-[#007AFF]/12 text-[#007AFF] active:bg-[#007AFF]/20 transition-colors text-[12px] font-semibold"
                      title="Open Releases on GitHub"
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
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto px-4 py-3 custom-scrollbar min-h-0">
                {loading ? (
                  <div className="flex items-center justify-center py-16 gap-2">
                    <Loader2 className="w-5 h-5 animate-spin text-[#8E8E93]" />
                    <span className="text-[13px] text-[#8E8E93] font-medium">
                      Loading releases…
                    </span>
                  </div>
                ) : releases.length === 0 ? (
                  <div className="bg-white rounded-2xl py-12 px-4 text-center flex flex-col items-center gap-2">
                    <div className="w-11 h-11 rounded-full bg-[#F2F2F7] flex items-center justify-center mb-1">
                      <Tag
                        className="w-5 h-5 text-[#8E8E93]"
                        strokeWidth={2.2}
                      />
                    </div>
                    <p className="text-[14px] font-semibold text-black">
                      No releases found
                    </p>
                    <p className="text-[12px] text-[#8E8E93] max-w-[260px] leading-snug">
                      This repository doesn&apos;t have any published releases
                      yet.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {isPrivate && (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#FF9500]/10 text-[#FF9500] text-[11px] font-medium">
                        <Lock
                          className="w-3.5 h-3.5 shrink-0"
                          strokeWidth={2.4}
                        />
                        <span>
                          Private repo — copied asset links are direct signed
                          URLs (temporary).
                        </span>
                      </div>
                    )}

                    {releases.map((release) => {
                      const isLatest = release.id === latestReleaseId;
                      const bodyText = (release.body || "").trim();
                      const isLongBody =
                        bodyText.length > 180 ||
                        bodyText.split("\n").length > 3;
                      const isNoteExpanded = Boolean(expandedNotes[release.id]);
                      const isSourceBusy = downloadingSourceId === release.id;

                      return (
                        <div
                          key={release.id}
                          className="bg-white rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                        >
                          <div className="p-3.5">
                            {/* Top Row: Tag + Badges + Time */}
                            <div className="flex items-center justify-between gap-2 flex-wrap mb-1.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F2F2F7] text-black font-mono text-[11px] font-semibold">
                                  <Tag
                                    className="w-3 h-3 text-[#007AFF]"
                                    strokeWidth={2.4}
                                  />
                                  {release.tag_name}
                                </span>

                                {isLatest && (
                                  <span className="px-2 py-0.5 rounded-full bg-[#34C759]/12 text-[#34C759] text-[10px] font-semibold uppercase tracking-wide">
                                    Latest
                                  </span>
                                )}
                                {release.prerelease && (
                                  <span className="px-2 py-0.5 rounded-full bg-[#FF9500]/12 text-[#FF9500] text-[10px] font-semibold uppercase tracking-wide">
                                    Pre-release
                                  </span>
                                )}
                                {release.draft && (
                                  <span className="px-2 py-0.5 rounded-full bg-[#8E8E93]/15 text-[#8E8E93] text-[10px] font-semibold uppercase tracking-wide">
                                    Draft
                                  </span>
                                )}
                              </div>

                              <span className="text-[11px] text-[#8E8E93]">
                                {timeAgo(
                                  release.published_at || release.created_at
                                )}
                              </span>
                            </div>

                            {/* Title */}
                            <h3 className="text-[15px] font-semibold text-black leading-snug break-words">
                              {release.name?.trim() || release.tag_name}
                            </h3>

                            {/* Release Notes */}
                            {bodyText && (
                              <div className="mt-2">
                                <p
                                  className={`text-[12.5px] text-black/75 leading-relaxed whitespace-pre-wrap break-words ${
                                    !isNoteExpanded && isLongBody
                                      ? "line-clamp-3"
                                      : ""
                                  }`}
                                >
                                  {bodyText}
                                </p>
                                {isLongBody && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedNotes((prev) => ({
                                        ...prev,
                                        [release.id]: !prev[release.id],
                                      }))
                                    }
                                    className="mt-1 inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-[#007AFF] active:opacity-60 transition-opacity"
                                  >
                                    {isNoteExpanded ? (
                                      <>
                                        Show less
                                        <ChevronUp
                                          className="w-3.5 h-3.5"
                                          strokeWidth={2.5}
                                        />
                                      </>
                                    ) : (
                                      <>
                                        Show more
                                        <ChevronDown
                                          className="w-3.5 h-3.5"
                                          strokeWidth={2.5}
                                        />
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Assets Section */}
                            {release.assets.length > 0 && (
                              <div className="mt-3 pt-2.5 border-t border-[#C6C6C8]/30">
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#8E8E93] uppercase tracking-wider mb-2">
                                  <Package
                                    className="w-3.5 h-3.5"
                                    strokeWidth={2.3}
                                  />
                                  <span>Assets ({release.assets.length})</span>
                                </div>

                                <div className="flex flex-col gap-1.5">
                                  {release.assets.map((asset) => {
                                    const isDownloading =
                                      downloadingAssetId === asset.id;
                                    const isCopying =
                                      copyingAssetId === asset.id;
                                    const isCopied = copiedAssetId === asset.id;

                                    return (
                                      <div
                                        key={asset.id}
                                        className="flex items-center justify-between gap-2 bg-[#F2F2F7] rounded-xl px-3 py-2"
                                      >
                                        <div className="min-w-0 flex-1">
                                          <p
                                            className="text-[13px] font-medium text-black truncate"
                                            title={asset.name}
                                          >
                                            {asset.name}
                                          </p>
                                          <p className="text-[11px] text-[#8E8E93] font-mono mt-0.5">
                                            {formatSize(asset.size / 1024)}
                                            {asset.download_count > 0 && (
                                              <span>
                                                {" "}
                                                ·{" "}
                                                {formatDownloads(
                                                  asset.download_count
                                                )}{" "}
                                                dl
                                              </span>
                                            )}
                                          </p>
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0">
                                          {/* Copy Asset URL */}
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleCopyAssetUrl(asset)
                                            }
                                            disabled={copyingAssetId !== null}
                                            className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${
                                              isCopied
                                                ? "bg-[#34C759] text-white"
                                                : "bg-white text-[#007AFF] active:bg-[#E5E5EA] border border-[#C6C6C8]/40"
                                            }`}
                                            title={
                                              isPrivate
                                                ? "Copy signed download URL"
                                                : "Copy download URL"
                                            }
                                            aria-label={`Copy URL for ${asset.name}`}
                                          >
                                            {isCopying ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : isCopied ? (
                                              <Check
                                                className="w-3.5 h-3.5"
                                                strokeWidth={2.6}
                                              />
                                            ) : (
                                              <Copy
                                                className="w-3.5 h-3.5"
                                                strokeWidth={2.3}
                                              />
                                            )}
                                          </button>

                                          {/* Direct Download Asset */}
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleDownloadAsset(asset)
                                            }
                                            disabled={
                                              downloadingAssetId !== null
                                            }
                                            className="h-8 px-2.5 rounded-lg bg-[#34C759]/15 text-[#34C759] active:bg-[#34C759]/25 text-[12px] font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-40"
                                            title={`Download ${asset.name}`}
                                          >
                                            {isDownloading ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                              <Download
                                                className="w-3.5 h-3.5"
                                                strokeWidth={2.5}
                                              />
                                            )}
                                            <span className="hidden xs:inline sm:inline">
                                              Download
                                            </span>
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Footer Row: Source ZIP + View on GitHub */}
                            <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-[#C6C6C8]/30">
                              {!release.draft ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDownloadSourceZip(release)
                                  }
                                  disabled={downloadingSourceId !== null}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#F2F2F7] text-black/80 active:bg-[#E5E5EA] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-40"
                                >
                                  {isSourceBusy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <FileArchive
                                      className="w-3.5 h-3.5 text-[#8E8E93]"
                                      strokeWidth={2.3}
                                    />
                                  )}
                                  <span>Source ZIP</span>
                                </button>
                              ) : (
                                <span className="text-[11px] text-[#8E8E93]">
                                  Unpublished draft
                                </span>
                              )}

                              <a
                                href={release.html_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2.5 py-1.5 rounded-lg bg-[#007AFF]/10 text-[#007AFF] active:bg-[#007AFF]/20 text-[12px] font-semibold inline-flex items-center gap-1 transition-colors"
                              >
                                <span>Open</span>
                                <ExternalLink
                                  className="w-3 h-3"
                                  strokeWidth={2.5}
                                />
                              </a>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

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
