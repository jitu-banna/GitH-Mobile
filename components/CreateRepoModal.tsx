"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  UploadCloud,
  FileArchive,
  Trash2,
  AlertTriangle,
  Loader2,
  FileText,
} from "lucide-react";
import {
  createRepo,
  initializeRepoFile,
  uploadRepoBlobsBatch,
  finalizeRepoInitialCommit,
} from "@/actions/github";
import {
  parseZipForImport,
  resolveImportFiles,
  chunkFilesForUpload,
  sanitizeZipNameToRepo,
  ZIP_LIMITS,
  type ZipImportSummary,
} from "@/lib/zipImport";
import { encodeBase64, formatSize } from "@/lib/utils";
import IOSToggle from "./IOSToggle";
import AlertModal from "./AlertModal";

type CreateMode = "zip" | "empty";
type StarterFile = ".gitkeep" | "README.md";

interface CreateRepoModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingRepoNames: string[];
  activeLogin?: string | null;
  onCreated?: (repo: any) => void;
}

type PartialRepoState = {
  owner: string;
  name: string;
  branch: string;
  repoObj: any;
  bootstrapCommitSha: string | null;
  uploadedBlobs: Record<string, string>;
};

const DEFAULT_COMMIT_MESSAGE = "Initial commit via GitH Mobile 🚀";

export default function CreateRepoModal({
  isOpen,
  onClose,
  existingRepoNames,
  activeLogin,
  onCreated,
}: CreateRepoModalProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<CreateMode>("zip");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [commitMessage, setCommitMessage] = useState("");
  const [starterFile, setStarterFile] = useState<StarterFile>(".gitkeep");

  const [zipSummary, setZipSummary] = useState<ZipImportSummary | null>(null);
  const [stripRootFolder, setStripRootFolder] = useState(true);
  const [isParsingZip, setIsParsingZip] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [creating, setCreating] = useState(false);
  const [progress, setProgress] = useState<{
    step: string;
    detail: string;
    percent: number;
  } | null>(null);

  // Preserves created repo if file upload fails mid-way so user can retry cleanly
  const [partialRepo, setPartialRepo] = useState<PartialRepoState | null>(null);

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

  // Reset form every time modal opens
  useEffect(() => {
    if (isOpen) {
      setMode("zip");
      setName("");
      setDescription("");
      setIsPrivate(false);
      setCommitMessage("");
      setStarterFile(".gitkeep");
      setZipSummary(null);
      setStripRootFolder(true);
      setIsParsingZip(false);
      setIsDragging(false);
      setCreating(false);
      setProgress(null);
      setPartialRepo(null);
    }
  }, [isOpen]);

  const validateName = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return "Repository name cannot be empty.";
    if (trimmed === "." || trimmed === "..") {
      return 'Repository name cannot be "." or "..".';
    }
    if (trimmed.length > 100) {
      return "Name is too long (max 100 characters).";
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
      return "Name can only contain letters, numbers, hyphens, underscores, and dots.";
    }
    if (!partialRepo) {
      const lower = trimmed.toLowerCase();
      const duplicate = existingRepoNames.some(
        (existing) => existing.toLowerCase() === lower
      );
      if (duplicate) {
        return `A repository named "${trimmed}" already exists on this account.`;
      }
    }
    return null;
  };

  const handleZipSelect = async (file: File) => {
    setIsParsingZip(true);
    try {
      const result = await parseZipForImport(file);
      if (!result.success) {
        showAlert(result.error, "error", "Invalid ZIP");
        return;
      }

      setZipSummary(result.data);
      setStripRootFolder(true);

      // Suggest repo name from ZIP filename if name input is still empty
      if (!name.trim() && !partialRepo) {
        const suggested = sanitizeZipNameToRepo(result.data.fileName);
        if (suggested) setName(suggested);
      }
    } finally {
      setIsParsingZip(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (creating || isParsingZip) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      handleZipSelect(dropped);
    }
  };

  const handleClose = () => {
    if (creating || isParsingZip) return;
    if (partialRepo) {
      router.refresh();
    }
    onClose();
  };

  const handleCreate = async () => {
    if (creating || isParsingZip) return;

    const nameError = validateName(name);
    if (nameError) {
      showAlert(nameError, "error", "Invalid Name");
      return;
    }

    if (mode === "zip" && (!zipSummary || zipSummary.files.length === 0)) {
      showAlert(
        "Please upload a .zip archive containing your project files.",
        "error",
        "ZIP Required"
      );
      return;
    }

    const finalCommitMessage =
      commitMessage.trim() || DEFAULT_COMMIT_MESSAGE;

    setCreating(true);
    let currentPartial = partialRepo;

    try {
      // -----------------------------------------------------------------
      // Step 1: Create repository on GitHub (skip if retrying mid-way)
      // -----------------------------------------------------------------
      if (!currentPartial) {
        setProgress({
          step: "Creating repository…",
          detail: name.trim(),
          percent: 10,
        });

        const createRes = await createRepo({
          name: name.trim(),
          description,
          private: isPrivate,
        });

        if ("error" in createRes) {
          throw new Error(createRes.error);
        }

        const repoObj = createRes.repo;
        currentPartial = {
          owner: repoObj.owner.login,
          name: repoObj.name,
          branch: repoObj.default_branch || "main",
          repoObj,
          bootstrapCommitSha: null,
          uploadedBlobs: {},
        };
        setPartialRepo(currentPartial);
      }

      const { owner, name: repoName, branch, repoObj } = currentPartial;

      // -----------------------------------------------------------------
      // Mode A: Empty Repo (.gitkeep or README.md)
      // -----------------------------------------------------------------
      if (mode === "empty") {
        setProgress({
          step: "Initializing repository…",
          detail: `Creating ${starterFile}`,
          percent: 65,
        });

        const content =
          starterFile === "README.md"
            ? `# ${repoName}\n${
                description.trim() ? `\n${description.trim()}\n` : ""
              }`
            : "";

        const initRes = await initializeRepoFile(
          owner,
          repoName,
          starterFile,
          encodeBase64(content),
          finalCommitMessage,
          branch
        );

        if ("error" in initRes) {
          throw new Error(initRes.error);
        }

        setProgress({
          step: "Repository created!",
          detail: `${owner}/${repoName}`,
          percent: 100,
        });

        setPartialRepo(null);
        onCreated?.(repoObj);
        router.refresh();
        onClose();
        return;
      }

      // -----------------------------------------------------------------
      // Mode B: From ZIP
      // -----------------------------------------------------------------
      const resolvedFiles = resolveImportFiles(zipSummary!, stripRootFolder);

      // Single-file ZIP fast path: directly create the file via Contents API
      if (resolvedFiles.length === 1 && !currentPartial.bootstrapCommitSha) {
        const onlyFile = resolvedFiles[0];
        setProgress({
          step: "Uploading file…",
          detail: onlyFile.path,
          percent: 65,
        });

        const initRes = await initializeRepoFile(
          owner,
          repoName,
          onlyFile.path,
          onlyFile.contentBase64,
          finalCommitMessage,
          branch
        );

        if ("error" in initRes) {
          throw new Error(initRes.error);
        }

        setProgress({
          step: "Repository created!",
          detail: `${owner}/${repoName}`,
          percent: 100,
        });

        setPartialRepo(null);
        onCreated?.(repoObj);
        router.refresh();
        onClose();
        return;
      }

      // Multi-file ZIP: bootstrap Git database once if not already done
      if (!currentPartial.bootstrapCommitSha) {
        setProgress({
          step: "Preparing repository…",
          detail: "Initializing Git database",
          percent: 18,
        });

        const bootRes = await initializeRepoFile(
          owner,
          repoName,
          ".gith-bootstrap",
          "",
          "Initialize repository",
          branch
        );

        if ("error" in bootRes) {
          throw new Error(bootRes.error);
        }

        currentPartial = {
          ...currentPartial,
          bootstrapCommitSha: bootRes.commitSha,
        };
        setPartialRepo(currentPartial);
      }

      // Upload remaining files in safe batches
      const uploadedMap: Record<string, string> = {
        ...currentPartial.uploadedBlobs,
      };
      const remainingFiles = resolvedFiles.filter(
        (f) => !uploadedMap[f.path]
      );
      const totalFiles = resolvedFiles.length;
      let uploadedCount = totalFiles - remainingFiles.length;

      const batches = chunkFilesForUpload(
        remainingFiles.map((f) => ({
          path: f.path,
          contentBase64: f.contentBase64,
        }))
      );

      for (const batch of batches) {
        const nextCount = Math.min(uploadedCount + batch.length, totalFiles);
        const pct = 20 + Math.round((uploadedCount / totalFiles) * 65);
        setProgress({
          step: "Uploading files…",
          detail: `${nextCount} of ${totalFiles} files`,
          percent: pct,
        });

        const batchRes = await uploadRepoBlobsBatch(owner, repoName, batch);
        if ("error" in batchRes) {
          throw new Error(batchRes.error);
        }

        for (const blob of batchRes.blobs) {
          uploadedMap[blob.path] = blob.sha;
        }
        uploadedCount += batchRes.blobs.length;

        currentPartial = {
          ...currentPartial,
          uploadedBlobs: { ...uploadedMap },
        };
        setPartialRepo(currentPartial);
      }

      // Finalize single clean initial commit with all ZIP files
      setProgress({
        step: "Creating initial commit…",
        detail: finalCommitMessage,
        percent: 92,
      });

      const allBlobs = resolvedFiles.map((f) => ({
        path: f.path,
        sha: uploadedMap[f.path],
      }));

      const finalRes = await finalizeRepoInitialCommit(
        owner,
        repoName,
        branch,
        allBlobs,
        finalCommitMessage,
        currentPartial.bootstrapCommitSha || undefined
      );

      if ("error" in finalRes) {
        throw new Error(finalRes.error);
      }

      setProgress({
        step: "Repository created!",
        detail: `${totalFiles} files committed`,
        percent: 100,
      });

      setPartialRepo(null);
      onCreated?.(repoObj);
      router.refresh();
      onClose();
    } catch (err: any) {
      setCreating(false);
      setProgress(null);
      showAlert(
        err?.message || "Something went wrong while creating the repository.",
        "error",
        currentPartial ? "Upload Interrupted" : "Creation Failed"
      );
    }
  };

  const canSubmit =
    !creating &&
    !isParsingZip &&
    name.trim().length > 0 &&
    (mode === "empty" || Boolean(zipSummary && zipSummary.files.length > 0));

  const maxZipMB = ZIP_LIMITS.MAX_ZIP_BYTES / (1024 * 1024);
  const maxUnzippedMB = ZIP_LIMITS.MAX_UNCOMPRESSED_BYTES / (1024 * 1024);
  const maxSingleMB = ZIP_LIMITS.MAX_SINGLE_FILE_BYTES / (1024 * 1024);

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
              className="w-full sm:max-w-[440px] bg-[#F2F2F7] rounded-t-[20px] sm:rounded-[20px] overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
            >
              {/* Grabber */}
              <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
                <div className="w-9 h-[5px] rounded-full bg-black/20" />
              </div>

              {/* Header */}
              <div className="flex items-center justify-between px-4 pt-3 pb-3 shrink-0">
                <div className="min-w-0 flex-1">
                  <h2 className="text-[16px] font-semibold text-black tracking-tight truncate">
                    New Repository
                  </h2>
                  {activeLogin && (
                    <p className="text-[12px] text-[#8E8E93] truncate mt-0.5">
                      Creating under @{activeLogin}
                    </p>
                  )}
                </div>
                <button
                  onClick={handleClose}
                  disabled={creating || isParsingZip}
                  className="w-7 h-7 flex items-center justify-center rounded-full bg-black/5 text-[#8E8E93] active:bg-black/10 transition-colors disabled:opacity-40 shrink-0"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" strokeWidth={2.5} />
                </button>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto px-4 pb-4 custom-scrollbar">
                {creating && progress ? (
                  <div className="flex flex-col items-center justify-center py-10 px-2 gap-4">
                    <Loader2
                      className="w-9 h-9 text-[#007AFF] animate-spin"
                      strokeWidth={2.3}
                    />
                    <div className="text-center w-full">
                      <p className="text-[15px] font-semibold text-black">
                        {progress.step}
                      </p>
                      <p className="text-[12px] text-[#8E8E93] mt-1 truncate px-4">
                        {progress.detail}
                      </p>
                    </div>
                    <div className="w-full max-w-[260px] h-1.5 bg-black/10 rounded-full overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${progress.percent}%` }}
                        transition={{ duration: 0.25 }}
                        className="h-full bg-[#007AFF] rounded-full"
                      />
                    </div>
                    <p className="text-[11px] text-[#8E8E93] text-center max-w-[260px]">
                      Please don&apos;t close the app while this runs.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3.5">
                    {/* Partial creation retry notice */}
                    {partialRepo && (
                      <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-[#FF9500]/12 border border-[#FF9500]/30">
                        <AlertTriangle
                          className="w-4 h-4 text-[#FF9500] shrink-0 mt-0.5"
                          strokeWidth={2.4}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold text-black leading-snug">
                            Repository {partialRepo.owner}/{partialRepo.name} was
                            created
                          </p>
                          <p className="text-[12px] text-black/75 mt-0.5 leading-snug">
                            File upload was interrupted. Tap Retry Upload to
                            finish pushing your files.
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Mode Segmented Control */}
                    <div
                      className={`bg-[#767680]/[0.12] rounded-[9px] p-[3px] flex gap-0.5 ${
                        partialRepo ? "opacity-50 pointer-events-none" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setMode("zip")}
                        className={`flex-1 py-[7px] text-[13px] rounded-[7px] transition-all duration-150 ${
                          mode === "zip"
                            ? "bg-white text-black font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                            : "text-black/60 font-medium"
                        }`}
                      >
                        From ZIP
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode("empty")}
                        className={`flex-1 py-[7px] text-[13px] rounded-[7px] transition-all duration-150 ${
                          mode === "empty"
                            ? "bg-white text-black font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                            : "text-black/60 font-medium"
                        }`}
                      >
                        Empty Repo
                      </button>
                    </div>

                    {/* Basic Info Card */}
                    <div className="bg-white rounded-2xl overflow-hidden">
                      {/* Name */}
                      <div className="px-4 py-3">
                        <label className="text-[12px] text-[#8E8E93] font-medium block mb-1">
                          Name <span className="text-[#FF3B30]">*</span>
                        </label>
                        <input
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          disabled={Boolean(partialRepo)}
                          autoComplete="off"
                          autoCapitalize="off"
                          autoCorrect="off"
                          spellCheck={false}
                          placeholder="my-awesome-repo"
                          className="w-full bg-transparent text-[15px] text-black placeholder:text-[#C6C6C8] outline-none disabled:opacity-50"
                        />
                      </div>

                      <div className="h-[0.5px] bg-[#C6C6C8]/50 ml-4" />

                      {/* Description */}
                      <div className="px-4 py-3">
                        <label className="text-[12px] text-[#8E8E93] font-medium block mb-1">
                          Description{" "}
                          <span className="font-normal">(optional)</span>
                        </label>
                        <textarea
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          disabled={Boolean(partialRepo)}
                          rows={2}
                          maxLength={350}
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="Add a short description…"
                          className="w-full bg-transparent text-[14px] text-black placeholder:text-[#C6C6C8] outline-none resize-none leading-snug disabled:opacity-50"
                        />
                        <div className="text-right text-[11px] text-[#8E8E93] mt-0.5">
                          {description.length}/350
                        </div>
                      </div>
                    </div>

                    {/* Visibility */}
                    <div>
                      <div className="text-[12px] font-semibold text-[#8E8E93] uppercase tracking-wider px-1 mb-1.5">
                        Visibility
                      </div>
                      <div className="bg-white rounded-2xl overflow-hidden">
                        <div className="flex items-center justify-between gap-3 px-4 py-3">
                          <div className="min-w-0">
                            <div className="text-[15px] text-black font-medium">
                              Private
                            </div>
                            <div className="text-[12px] text-[#8E8E93] mt-0.5 leading-snug">
                              {isPrivate
                                ? "Only you can see this repository"
                                : "Anyone can see this repository"}
                            </div>
                          </div>
                          <IOSToggle
                            checked={isPrivate}
                            onChange={setIsPrivate}
                            disabled={Boolean(partialRepo)}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Source: ZIP Upload OR Empty Starter File */}
                    {mode === "zip" ? (
                      <div>
                        <div className="text-[12px] font-semibold text-[#8E8E93] uppercase tracking-wider px-1 mb-1.5">
                          Project ZIP <span className="text-[#FF3B30]">*</span>
                        </div>

                        {!zipSummary ? (
                          <div
                            onDragOver={(e) => {
                              e.preventDefault();
                              setIsDragging(true);
                            }}
                            onDragLeave={() => setIsDragging(false)}
                            onDrop={handleDrop}
                            onClick={() =>
                              !isParsingZip && fileInputRef.current?.click()
                            }
                            className={`rounded-2xl p-6 flex flex-col items-center justify-center cursor-pointer transition-all border-2 border-dashed ${
                              isDragging
                                ? "border-[#007AFF] bg-[#007AFF]/5"
                                : "border-[#C6C6C8] bg-white active:bg-[#F2F2F7]"
                            }`}
                          >
                            {isParsingZip ? (
                              <>
                                <Loader2
                                  className="w-8 h-8 text-[#007AFF] animate-spin mb-2"
                                  strokeWidth={2.2}
                                />
                                <p className="text-[14px] font-semibold text-black">
                                  Extracting &amp; checking ZIP…
                                </p>
                              </>
                            ) : (
                              <>
                                <UploadCloud
                                  className={`w-9 h-9 mb-2 transition-colors ${
                                    isDragging
                                      ? "text-[#007AFF]"
                                      : "text-[#8E8E93]"
                                  }`}
                                  strokeWidth={1.8}
                                />
                                <p className="text-[14px] font-semibold text-black text-center">
                                  Tap to select or drop a .zip file
                                </p>
                                <p className="text-[11px] text-[#8E8E93] mt-1 text-center leading-relaxed">
                                  Max {maxZipMB} MB ZIP · {maxUnzippedMB} MB
                                  unzipped · {ZIP_LIMITS.MAX_FILES} files ·{" "}
                                  {maxSingleMB} MB/file
                                </p>
                              </>
                            )}

                            <input
                              type="file"
                              accept=".zip,application/zip,application/x-zip-compressed"
                              ref={fileInputRef}
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) handleZipSelect(file);
                                e.target.value = "";
                              }}
                            />
                          </div>
                        ) : (
                          <div className="bg-white rounded-2xl overflow-hidden">
                            <div className="flex items-center gap-3 px-4 py-3">
                              <div className="w-10 h-10 rounded-xl bg-[#007AFF]/12 flex items-center justify-center shrink-0">
                                <FileArchive
                                  className="w-5 h-5 text-[#007AFF]"
                                  strokeWidth={2.2}
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-[14px] font-semibold text-black truncate">
                                  {zipSummary.fileName}
                                </p>
                                <p className="text-[12px] text-[#8E8E93] mt-0.5">
                                  {zipSummary.files.length}{" "}
                                  {zipSummary.files.length === 1
                                    ? "file"
                                    : "files"}{" "}
                                  ·{" "}
                                  {formatSize(
                                    zipSummary.totalUncompressedSize / 1024
                                  )}
                                </p>
                                {zipSummary.skippedCount > 0 && (
                                  <p className="text-[11px] text-[#FF9500] mt-0.5">
                                    Skipped {zipSummary.skippedCount} ignored/system{" "}
                                    {zipSummary.skippedCount === 1
                                      ? "file"
                                      : "files"}
                                  </p>
                                )}
                              </div>
                              {!partialRepo && (
                                <button
                                  type="button"
                                  onClick={() => setZipSummary(null)}
                                  className="w-8 h-8 flex items-center justify-center rounded-full bg-[#FF3B30]/15 text-[#FF3B30] active:bg-[#FF3B30]/25 transition-colors shrink-0"
                                  aria-label="Remove ZIP"
                                >
                                  <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                                </button>
                              )}
                            </div>

                            {zipSummary.commonRootFolder && (
                              <>
                                <div className="h-[0.5px] bg-[#C6C6C8]/50 ml-4" />
                                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                                  <div className="min-w-0">
                                    <div className="text-[13px] font-medium text-black truncate">
                                      Unwrap{" "}
                                      <span className="font-mono text-[#007AFF]">
                                        {zipSummary.commonRootFolder}/
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-[#8E8E93] leading-snug">
                                      Place files directly in the repository root
                                    </div>
                                  </div>
                                  <IOSToggle
                                    checked={stripRootFolder}
                                    onChange={setStripRootFolder}
                                    disabled={Boolean(partialRepo)}
                                  />
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div>
                        <div className="text-[12px] font-semibold text-[#8E8E93] uppercase tracking-wider px-1 mb-1.5">
                          Starter File
                        </div>
                        <div className="bg-white rounded-2xl p-3.5">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setStarterFile(".gitkeep")}
                              className={`flex-1 py-2.5 px-3 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition-colors border ${
                                starterFile === ".gitkeep"
                                  ? "bg-[#007AFF]/10 border-[#007AFF] text-[#007AFF]"
                                  : "bg-[#F2F2F7] border-transparent text-black/70"
                              }`}
                            >
                              <FileText className="w-3.5 h-3.5" strokeWidth={2.3} />
                              .gitkeep
                            </button>
                            <button
                              type="button"
                              onClick={() => setStarterFile("README.md")}
                              className={`flex-1 py-2.5 px-3 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition-colors border ${
                                starterFile === "README.md"
                                  ? "bg-[#007AFF]/10 border-[#007AFF] text-[#007AFF]"
                                  : "bg-[#F2F2F7] border-transparent text-black/70"
                              }`}
                            >
                              <FileText className="w-3.5 h-3.5" strokeWidth={2.3} />
                              README.md
                            </button>
                          </div>
                          <p className="text-[11px] text-[#8E8E93] mt-2 leading-snug">
                            Creates an initial commit so the default branch is
                            ready to edit right away.
                          </p>
                        </div>
                      </div>
                    )}

                    {/* First Commit Message */}
                    <div>
                      <div className="text-[12px] font-semibold text-[#8E8E93] uppercase tracking-wider px-1 mb-1.5">
                        First Commit Message
                      </div>
                      <div className="bg-white rounded-2xl px-4 py-3">
                        <input
                          type="text"
                          value={commitMessage}
                          onChange={(e) => setCommitMessage(e.target.value)}
                          autoComplete="off"
                          spellCheck={false}
                          placeholder={DEFAULT_COMMIT_MESSAGE}
                          className="w-full bg-transparent text-[14px] text-black placeholder:text-[#8E8E93] outline-none"
                        />
                        <p className="text-[11px] text-[#8E8E93] mt-1">
                          Leave blank to use the default message.
                        </p>
                      </div>
                    </div>

                    {/* Submit Button */}
                    <button
                      type="button"
                      onClick={handleCreate}
                      disabled={!canSubmit}
                      className="w-full py-3.5 mt-1 bg-[#007AFF] active:bg-[#0062CC] text-white text-[15px] font-semibold rounded-2xl transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
                    >
                      {partialRepo
                        ? "Retry Upload"
                        : mode === "zip"
                        ? "Create & Upload ZIP"
                        : "Create Repository"}
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Error / Info Alert */}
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
