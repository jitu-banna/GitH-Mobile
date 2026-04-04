import JSZip from "jszip";

export const ZIP_LIMITS = {
  MAX_ZIP_BYTES: 10 * 1024 * 1024, // 10 MB compressed .zip
  MAX_UNCOMPRESSED_BYTES: 25 * 1024 * 1024, // 25 MB total extracted
  MAX_SINGLE_FILE_BYTES: 3 * 1024 * 1024, // 3 MB per file (~4 MB base64, safe for serverless payloads)
  MAX_FILES: 250,
  BATCH_MAX_FILES: 6,
  BATCH_MAX_BASE64_BYTES: 2 * 1024 * 1024, // 2 MB base64 per server action request
} as const;

export type ZipImportFile = {
  rawPath: string;
  contentBase64: string;
  size: number;
};

export type ZipImportSummary = {
  fileName: string;
  zipSize: number;
  files: ZipImportFile[];
  totalUncompressedSize: number;
  skippedCount: number;
  commonRootFolder: string | null;
};

export type ZipImportResult =
  | { success: true; data: ZipImportSummary }
  | { success: false; error: string };

const IGNORED_DIRS = new Set([".git", "node_modules", "__macosx"]);
const IGNORED_FILES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

function normalizeZipPath(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

function shouldSkipPath(path: string): boolean {
  if (!path) return true;
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return true;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const lower = seg.toLowerCase();

    // Block path traversal or empty segments
    if (seg === "." || seg === "..") return true;

    // Skip ignored directories
    if (i < segments.length - 1 && IGNORED_DIRS.has(lower)) return true;

    // Skip macOS resource fork files & OS metadata files
    if (i === segments.length - 1) {
      if (IGNORED_FILES.has(lower) || seg.startsWith("._")) return true;
    }
  }

  return false;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return "";
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

function detectCommonRootFolder(paths: string[]): string | null {
  if (paths.length === 0) return null;

  let root: string | null = null;
  for (const p of paths) {
    const slashIdx = p.indexOf("/");
    if (slashIdx <= 0 || slashIdx === p.length - 1) return null;

    const top = p.slice(0, slashIdx);
    if (root === null) {
      root = top;
    } else if (root !== top) {
      return null;
    }
  }
  return root;
}

export async function parseZipForImport(file: File): Promise<ZipImportResult> {
  if (!file.name.toLowerCase().endsWith(".zip")) {
    return { success: false, error: "Please select a valid .zip archive." };
  }

  if (file.size === 0) {
    return { success: false, error: "The selected ZIP file is empty." };
  }

  if (file.size > ZIP_LIMITS.MAX_ZIP_BYTES) {
    return {
      success: false,
      error: `ZIP file exceeds the ${ZIP_LIMITS.MAX_ZIP_BYTES / (1024 * 1024)} MB limit.`,
    };
  }

  let zip: JSZip;
  try {
    const buffer = await file.arrayBuffer();
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return {
      success: false,
      error: "Could not read ZIP file. Make sure it is a valid, unencrypted archive.",
    };
  }

  const allEntries = Object.keys(zip.files).filter((k) => !zip.files[k].dir);
  if (allEntries.length === 0) {
    return { success: false, error: "ZIP archive contains no files." };
  }

  const filesByPath = new Map<string, ZipImportFile>();
  let totalUncompressedSize = 0;
  let skippedCount = 0;

  for (const entryKey of allEntries) {
    const normalized = normalizeZipPath(entryKey);

    if (shouldSkipPath(normalized)) {
      skippedCount++;
      continue;
    }

    if (filesByPath.size >= ZIP_LIMITS.MAX_FILES) {
      return {
        success: false,
        error: `ZIP contains more than ${ZIP_LIMITS.MAX_FILES} files. Please reduce the file count and try again.`,
      };
    }

    const entry = zip.files[entryKey];
    let bytes: Uint8Array;
    try {
      bytes = await entry.async("uint8array");
    } catch {
      return {
        success: false,
        error: `Failed to extract "${normalized}". The archive may be corrupted.`,
      };
    }

    if (bytes.byteLength > ZIP_LIMITS.MAX_SINGLE_FILE_BYTES) {
      return {
        success: false,
        error: `"${normalized}" exceeds the ${
          ZIP_LIMITS.MAX_SINGLE_FILE_BYTES / (1024 * 1024)
        } MB per-file limit.`,
      };
    }

    totalUncompressedSize += bytes.byteLength;
    if (totalUncompressedSize > ZIP_LIMITS.MAX_UNCOMPRESSED_BYTES) {
      return {
        success: false,
        error: `Extracted contents exceed the ${
          ZIP_LIMITS.MAX_UNCOMPRESSED_BYTES / (1024 * 1024)
        } MB total size limit.`,
      };
    }

    filesByPath.set(normalized, {
      rawPath: normalized,
      contentBase64: uint8ArrayToBase64(bytes),
      size: bytes.byteLength,
    });
  }

  const files = Array.from(filesByPath.values()).sort((a, b) =>
    a.rawPath.localeCompare(b.rawPath)
  );

  if (files.length === 0) {
    return {
      success: false,
      error: "No valid files found in ZIP (only ignored system/dependency files were present).",
    };
  }

  const commonRootFolder = detectCommonRootFolder(files.map((f) => f.rawPath));

  return {
    success: true,
    data: {
      fileName: file.name,
      zipSize: file.size,
      files,
      totalUncompressedSize,
      skippedCount,
      commonRootFolder,
    },
  };
}

export function resolveImportFiles(
  summary: ZipImportSummary,
  stripRootFolder: boolean
): { path: string; contentBase64: string; size: number }[] {
  const prefix =
    stripRootFolder && summary.commonRootFolder
      ? `${summary.commonRootFolder}/`
      : "";

  return summary.files.map((f) => ({
    path: prefix && f.rawPath.startsWith(prefix)
      ? f.rawPath.slice(prefix.length)
      : f.rawPath,
    contentBase64: f.contentBase64,
    size: f.size,
  }));
}

export function chunkFilesForUpload(
  files: { path: string; contentBase64: string }[]
): { path: string; contentBase64: string }[][] {
  const batches: { path: string; contentBase64: string }[][] = [];
  let current: { path: string; contentBase64: string }[] = [];
  let currentBytes = 0;

  for (const file of files) {
    const fileBase64Bytes = file.contentBase64.length;

    const wouldExceedCount = current.length >= ZIP_LIMITS.BATCH_MAX_FILES;
    const wouldExceedSize =
      current.length > 0 &&
      currentBytes + fileBase64Bytes > ZIP_LIMITS.BATCH_MAX_BASE64_BYTES;

    if (wouldExceedCount || wouldExceedSize) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }

    current.push(file);
    currentBytes += fileBase64Bytes;
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return batches;
}

export function sanitizeZipNameToRepo(zipFileName: string): string {
  return zipFileName
    .replace(/\.zip$/i, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .replace(/^\.+/, "")
    .slice(0, 100);
}
