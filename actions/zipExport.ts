"use server";

import JSZip from "jszip";
import { getActiveSession, markAccountForReauth } from "@/lib/auth";

const ALLOWED_EXTENSIONS: readonly string[] = [
  ".txt", ".js", ".ts", ".jsx", ".tsx", ".html", ".htm", ".css", ".scss", ".sass",
  ".json", ".xml", ".yaml", ".yml", ".md", ".py", ".rb", ".php", ".java", ".c",
  ".cpp", ".h", ".cs", ".go", ".rs", ".swift", ".kt", ".sql", ".sh", ".bash",
  ".zsh", ".ps1", ".bat", ".cmd", ".r", ".pl", ".lua", ".dart", ".fs", ".fsx",
  ".svelte", ".vue", ".astro", ".graphql", ".gql", ".toml", ".ini", ".cfg",
  ".conf", ".properties", ".env", ".gitignore", ".dockerignore", ".eslintrc",
  ".prettierrc", ".babelrc", ".stylelintrc", ".svg",
  ".mjs", ".cjs", ".jsconfig", ".tsconfig", ".postcssrc", ".tailwindrc",
  ".yarnrc", ".npmrc", ".eslintignore", ".prettierignore",
  ".editorconfig", ".browserslistrc",
];

function isTextFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  for (const ext of ALLOWED_EXTENSIONS) {
    if (lower.endsWith(ext)) return true;
  }
  return false;
}

export type ExportTextFile = { path: string; content: string };

export type ExportSuccess = {
  success: true;
  files: ExportTextFile[];
  stats: { total: number; included: number; skipped: number };
};

export type ExportError = { success: false; error: string };

export type BranchZipUrlResult =
  | { success: true; url: string }
  | { success: false; error: string };

/**
 * Resolves GitHub's 302 redirect for a branch zipball to a direct pre-signed
 * CDN URL without buffering any archive bytes through the Next.js server.
 */
export async function getBranchZipUrl(
  owner: string,
  repo: string,
  branch: string = "main"
): Promise<BranchZipUrlResult> {
  const session = getActiveSession();
  if (!session) {
    return {
      success: false,
      error: "Session expired. Please re-authenticate.",
    };
  }

  try {
    const apiRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/zipball/${encodeURIComponent(
        branch
      )}`,
      {
        headers: {
          Authorization: `Bearer ${session.token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        redirect: "manual",
        cache: "no-store",
      }
    );

    if (apiRes.status === 401) {
      markAccountForReauth(session.account.id);
      return {
        success: false,
        error: "Session expired. Please re-authenticate.",
      };
    }

    if ([301, 302, 303, 307, 308].includes(apiRes.status)) {
      const location = apiRes.headers.get("location");
      if (location) {
        return { success: true, url: location };
      }
      return {
        success: false,
        error: "GitHub did not return a direct ZIP download link.",
      };
    }

    if (apiRes.ok) {
      try {
        await apiRes.body?.cancel();
      } catch {
        // noop
      }
      return {
        success: false,
        error:
          "Direct signed URL was not provided by GitHub. Please open the repository on GitHub to download.",
      };
    }

    const errData = await apiRes.json().catch(() => ({}));
    return {
      success: false,
      error:
        errData?.message ||
        `Failed to generate ZIP link (status ${apiRes.status}).`,
    };
  } catch (err: any) {
    console.error("[zipExport:getBranchZipUrl] Error:", err);
    return {
      success: false,
      error: err?.message || "Failed to get branch ZIP link.",
    };
  }
}

export async function fetchRepoTextFiles(
  owner: string,
  repo: string,
  branch: string = "main"
): Promise<ExportSuccess | ExportError> {
  const session = getActiveSession();
  if (!session) {
    return {
      success: false,
      error: "Not authenticated. Please sign in again.",
    };
  }
  const token = session.token;

  try {
    const apiRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/zipball/${encodeURIComponent(branch)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        redirect: "manual",
        cache: "no-store",
      }
    );

    if (apiRes.status === 401) {
      markAccountForReauth(session.account.id);
      return { success: false, error: "Session expired. Please re-authenticate." };
    }

    let zipBuffer: ArrayBuffer;

    if ([301, 302, 303, 307, 308].includes(apiRes.status)) {
      const location = apiRes.headers.get("location");
      if (!location) {
        return { success: false, error: "GitHub did not return a download URL." };
      }

      const zipRes = await fetch(location, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      if (!zipRes.ok) {
        return {
          success: false,
          error: `Failed to download ZIP from GitHub (status ${zipRes.status}).`,
        };
      }
      zipBuffer = await zipRes.arrayBuffer();
    } else if (apiRes.ok) {
      zipBuffer = await apiRes.arrayBuffer();
    } else {
      const errData = await apiRes.json().catch(() => ({}));
      return {
        success: false,
        error:
          errData?.message ||
          `Failed to fetch repository (status ${apiRes.status}).`,
      };
    }

    const zip = await JSZip.loadAsync(zipBuffer);
    const allPaths = Object.keys(zip.files).filter((p) => !zip.files[p].dir);

    if (allPaths.length === 0) {
      return { success: false, error: "Repository appears to be empty." };
    }

    const topLevelDirs = new Set<string>();
    for (const p of allPaths) {
      const firstSlash = p.indexOf("/");
      if (firstSlash > 0) topLevelDirs.add(p.substring(0, firstSlash));
    }
    const commonPrefix =
      topLevelDirs.size === 1 ? Array.from(topLevelDirs)[0] + "/" : "";

    const files: ExportTextFile[] = [];
    let skipped = 0;

    const sortedPaths = allPaths.slice().sort((a, b) => a.localeCompare(b));

    for (const fullPath of sortedPaths) {
      const cleanPath =
        commonPrefix && fullPath.startsWith(commonPrefix)
          ? fullPath.substring(commonPrefix.length)
          : fullPath;
      if (!cleanPath) continue;

      if (!isTextFile(cleanPath)) {
        skipped++;
        continue;
      }

      try {
        const entry = zip.files[fullPath];
        if (!entry) continue;
        const content = await entry.async("string");
        files.push({ path: cleanPath, content });
      } catch {
        skipped++;
      }
    }

    if (files.length === 0) {
      return {
        success: false,
        error:
          "No text files found in this repository. Try the standard ZIP download instead.",
      };
    }

    return {
      success: true,
      files,
      stats: { total: allPaths.length, included: files.length, skipped },
    };
  } catch (err: any) {
    console.error("[zipExport] Error:", err);
    return {
      success: false,
      error: err?.message || "Failed to export repository.",
    };
  }
}
