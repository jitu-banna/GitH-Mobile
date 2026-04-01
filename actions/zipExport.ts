"use server";

import { cookies } from "next/headers";
import JSZip from "jszip";

// Text file extensions — same list as the original ZIP Selector tool.
// Using a plain array (not Set) so `for...of` works with Next.js's default
// es5 target without needing --downlevelIteration in tsconfig.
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

/**
 * Downloads the repo as a single ZIP from GitHub (server-side, no CORS),
 * extracts only text files, returns them as [{ path, content }].
 */
export async function fetchRepoTextFiles(
  owner: string,
  repo: string,
  branch: string = "main"
): Promise<ExportSuccess | ExportError> {
  const token = cookies().get("github_pat")?.value;
  if (!token) return { success: false, error: "Not authenticated. Please sign in again." };

  try {
    // Step 1: Ask GitHub API for the zipball (it 302s to codeload.github.com)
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

    let zipBuffer: ArrayBuffer;

    if ([301, 302, 303, 307, 308].includes(apiRes.status)) {
      const location = apiRes.headers.get("location");
      if (!location) return { success: false, error: "GitHub did not return a download URL." };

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
      // Some fetch impls follow redirect even with "manual" — body IS the zip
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

    // Step 2: Parse ZIP in memory
    const zip = await JSZip.loadAsync(zipBuffer);
    const allPaths = Object.keys(zip.files).filter((p) => !zip.files[p].dir);

    if (allPaths.length === 0) {
      return { success: false, error: "Repository appears to be empty." };
    }

    // Step 3: Detect + strip the wrapper folder GitHub adds (owner-repo-sha/)
    const topLevelDirs = new Set<string>();
    for (const p of allPaths) {
      const firstSlash = p.indexOf("/");
      if (firstSlash > 0) topLevelDirs.add(p.substring(0, firstSlash));
    }
    const commonPrefix =
      topLevelDirs.size === 1 ? Array.from(topLevelDirs)[0] + "/" : "";

    // Step 4: Extract text files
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
    return { success: false, error: err?.message || "Failed to export repository." };
  }
}