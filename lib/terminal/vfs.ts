import { formatSize, sortTreeKeys } from "@/lib/utils";
import type { TreeNodeInfo, TreeNodeMap } from "./types";

export function cloneTree(tree: TreeNodeMap | null | undefined): TreeNodeMap {
  if (!tree) return {};
  return JSON.parse(JSON.stringify(tree));
}

/**
 * Normalizes a repo-relative path (resolves `.` and `..`, strips leading/trailing slashes).
 */
export function normalizePath(raw: string): string {
  const normalizedSlashes = raw.replace(/\\/g, "/");
  const parts = normalizedSlashes.split("/");
  const stack: string[] = [];

  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      stack.pop();
    } else {
      stack.push(part);
    }
  }

  return stack.join("/");
}

/**
 * Resolves a user-supplied path against the current working directory (`cwd`).
 * Root directory is represented as `""`.
 */
export function resolvePath(cwd: string, inputPath: string): string {
  const trimmed = inputPath.trim();
  if (!trimmed || trimmed === ".") return normalizePath(cwd);
  if (trimmed === "/" || trimmed === "~" || trimmed === "~/") return "";

  if (trimmed.startsWith("~/")) {
    return normalizePath(trimmed.slice(2));
  }
  if (trimmed.startsWith("/")) {
    return normalizePath(trimmed.slice(1));
  }

  return normalizePath(cwd ? `${cwd}/${trimmed}` : trimmed);
}

/**
 * Returns the tree object at `fullPath` (or the root object for `""`).
 */
export function getNode(
  tree: TreeNodeMap,
  fullPath: string
): TreeNodeMap | null {
  const clean = normalizePath(fullPath);
  if (!clean) return tree;

  const parts = clean.split("/");
  let current: TreeNodeMap | undefined = tree;
  for (const part of parts) {
    if (!current || !current[part]) return null;
    current = current[part];
  }
  return current ?? null;
}

export function getNodeInfo(
  tree: TreeNodeMap,
  fullPath: string
): TreeNodeInfo | null {
  const clean = normalizePath(fullPath);
  if (!clean) return { type: "tree", path: "" };
  const node = getNode(tree, clean);
  return node?._info ?? null;
}

/**
 * Ensures every folder segment along `folderPath` exists as a `tree` node.
 */
export function ensureFolder(
  tree: TreeNodeMap,
  folderPath: string
): { ok: true } | { error: string } {
  const clean = normalizePath(folderPath);
  if (!clean) return { ok: true };

  const parts = clean.split("/");
  let current = tree;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!current[part]) {
      current[part] = {
        _info: {
          type: "tree",
          path: parts.slice(0, i + 1).join("/"),
        },
      };
    } else if (current[part]._info?.type !== "tree") {
      return {
        error: `Conflict: "${parts.slice(0, i + 1).join("/")}" is a file, not a folder`,
      };
    }
    current = current[part];
  }

  return { ok: true };
}

/**
 * Creates or updates a file node at `filePath`, creating parent folders as needed.
 */
export function upsertFileNode(
  tree: TreeNodeMap,
  filePath: string,
  info: TreeNodeInfo
): { ok: true } | { error: string } {
  const clean = normalizePath(filePath);
  if (!clean) return { error: "Invalid file path" };

  const parts = clean.split("/");
  const parentPath = parts.slice(0, -1).join("/");
  const fileName = parts[parts.length - 1];

  if (parentPath) {
    const folderRes = ensureFolder(tree, parentPath);
    if ("error" in folderRes) return folderRes;
  }

  const parent = getNode(tree, parentPath);
  if (!parent) return { error: `Parent folder not found: ${parentPath}` };

  if (parent[fileName]?._info?.type === "tree") {
    return { error: `Conflict: "${clean}" is a folder` };
  }

  parent[fileName] = {
    _info: {
      ...info,
      type: "blob",
      path: clean,
    },
  };

  return { ok: true };
}

/**
 * Removes a file or folder node from `tree`.
 */
export function removeNode(tree: TreeNodeMap, fullPath: string): boolean {
  const clean = normalizePath(fullPath);
  if (!clean) return false;

  const parts = clean.split("/");
  const parentPath = parts.slice(0, -1).join("/");
  const leaf = parts[parts.length - 1];

  const parent = getNode(tree, parentPath);
  if (!parent || !parent[leaf]) return false;

  delete parent[leaf];
  return true;
}

export type ChildEntry = {
  name: string;
  path: string;
  isFolder: boolean;
  info: TreeNodeInfo;
};

/**
 * Lists direct children of a folder (folders first, alphabetical).
 */
export function listChildren(tree: TreeNodeMap, dirPath: string): ChildEntry[] {
  const node = getNode(tree, dirPath);
  if (!node) return [];

  const keys = sortTreeKeys(node);
  return keys.map((key) => {
    const child = node[key];
    const info: TreeNodeInfo = child._info || {
      type: "blob",
      path: dirPath ? `${dirPath}/${key}` : key,
    };
    return {
      name: key,
      path: info.path || (dirPath ? `${dirPath}/${key}` : key),
      isFolder: info.type === "tree",
      info,
    };
  });
}

/**
 * Recursively collects all blob (file) nodes inside `dirPath` (or the entire repo).
 */
export function collectBlobs(
  tree: TreeNodeMap,
  dirPath: string = ""
): Array<{ path: string; info: TreeNodeInfo }> {
  const startNode = getNode(tree, dirPath);
  if (!startNode) return [];

  const results: Array<{ path: string; info: TreeNodeInfo }> = [];

  const walk = (node: TreeNodeMap, currentPrefix: string) => {
    const keys = sortTreeKeys(node);
    for (const key of keys) {
      const child = node[key];
      const info: TreeNodeInfo | undefined = child?._info;
      const fullPath = info?.path || (currentPrefix ? `${currentPrefix}/${key}` : key);

      if (info?.type === "tree") {
        walk(child, fullPath);
      } else if (info) {
        results.push({ path: fullPath, info: { ...info, path: fullPath } });
      }
    }
  };

  walk(startNode, normalizePath(dirPath));
  return results;
}

/**
 * Recursively collects all paths (both folders and files) under `dirPath`.
 */
export function collectAllEntries(
  tree: TreeNodeMap,
  dirPath: string = ""
): Array<{ path: string; isFolder: boolean; info: TreeNodeInfo }> {
  const startNode = getNode(tree, dirPath);
  if (!startNode) return [];

  const results: Array<{ path: string; isFolder: boolean; info: TreeNodeInfo }> = [];

  const walk = (node: TreeNodeMap, currentPrefix: string) => {
    const keys = sortTreeKeys(node);
    for (const key of keys) {
      const child = node[key];
      const info: TreeNodeInfo | undefined = child?._info;
      const fullPath = info?.path || (currentPrefix ? `${currentPrefix}/${key}` : key);
      const isFolder = info?.type === "tree";

      if (info) {
        results.push({
          path: fullPath,
          isFolder,
          info: { ...info, path: fullPath },
        });
      }
      if (isFolder) {
        walk(child, fullPath);
      }
    }
  };

  walk(startNode, normalizePath(dirPath));
  return results;
}

export function hasGlob(pattern: string): boolean {
  return /[*?]/.test(pattern);
}

/**
 * Converts a glob pattern (`*`, `**`, `?`) into a RegExp.
 */
export function globToRegExp(pattern: string): RegExp {
  let regexStr = "^";
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        // Handle `**/` matching zero or more directories
        if (pattern[i + 2] === "/") {
          regexStr += "(?:.*/)?";
          i += 3;
        } else {
          regexStr += ".*";
          i += 2;
        }
      } else {
        regexStr += "[^/]*";
        i += 1;
      }
    } else if (ch === "?") {
      regexStr += "[^/]";
      i += 1;
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      regexStr += "\\" + ch;
      i += 1;
    } else {
      regexStr += ch;
      i += 1;
    }
  }

  regexStr += "$";
  return new RegExp(regexStr);
}

/**
 * Expands a path or glob pattern against `tree` and `cwd`.
 * - For glob patterns: returns all matching existing paths (empty array if no match).
 * - For plain paths: returns `[resolvedPath]`.
 */
export function expandPattern(
  tree: TreeNodeMap,
  cwd: string,
  rawPattern: string,
  filesOnly: boolean = false
): { isGlob: boolean; matches: string[] } {
  const resolved = resolvePath(cwd, rawPattern);

  if (!hasGlob(resolved)) {
    return { isGlob: false, matches: [resolved] };
  }

  const re = globToRegExp(resolved);
  const all = filesOnly
    ? collectBlobs(tree, "").map((b) => b.path)
    : collectAllEntries(tree, "").map((e) => e.path);

  return {
    isGlob: true,
    matches: all.filter((p) => re.test(p)),
  };
}

/**
 * Generates ASCII tree output scoped to `targetPath` with an optional depth limit.
 */
export function generateScopedTreeText(
  tree: TreeNodeMap,
  targetPath: string,
  maxDepth: number = Infinity
): string {
  const startNode = getNode(tree, targetPath);
  if (!startNode) return "";

  const walk = (node: TreeNodeMap, prefix: string, depth: number): string => {
    if (depth > maxDepth) return "";
    let out = "";
    const keys = sortTreeKeys(node);

    keys.forEach((key, index) => {
      const child = node[key];
      const isLast = index === keys.length - 1;
      const isFolder = child._info?.type === "tree";
      const connector = isLast ? "└── " : "├── ";
      let label = isFolder ? `${key}/` : key;

      if (!isFolder) {
        const sizeKB = (child._info?.size || 0) / 1024;
        label += ` (${formatSize(sizeKB)})`;
      }

      out += prefix + connector + label + "\n";

      if (isFolder && depth < maxDepth) {
        const nextPrefix = prefix + (isLast ? "    " : "│   ");
        out += walk(child, nextPrefix, depth + 1);
      }
    });

    return out;
  };

  const header = targetPath ? `${targetPath}/` : ".";
  const body = walk(startNode, "", 1);
  return body ? `${header}\n${body.trimEnd()}` : `${header}\n(empty)`;
}

export type AutocompleteSuggestion = {
  label: string;
  insertValue: string;
  isFolder: boolean;
};

/**
 * Quotes a path if it contains spaces so the parser reads it as one argument.
 */
export function quoteIfNeeded(value: string): string {
  if (!/\s/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}

/**
 * Context-aware path autocomplete based on current working directory and partial token.
 */
export function getPathSuggestions(
  tree: TreeNodeMap,
  cwd: string,
  partial: string,
  foldersOnly: boolean = false,
  limit: number = 14
): AutocompleteSuggestion[] {
  const isAbsolute = partial.startsWith("/");
  const lastSlash = partial.lastIndexOf("/");

  const dirPart = lastSlash === -1 ? "" : partial.slice(0, lastSlash + 1);
  const namePrefix = (
    lastSlash === -1 ? partial : partial.slice(lastSlash + 1)
  ).toLowerCase();

  const searchDir = dirPart
    ? resolvePath(cwd, dirPart)
    : isAbsolute
    ? ""
    : normalizePath(cwd);

  const children = listChildren(tree, searchDir);

  const filtered = children.filter((child) => {
    if (foldersOnly && !child.isFolder) return false;
    return child.name.toLowerCase().startsWith(namePrefix);
  });

  // Fallback to substring match if prefix match returned nothing
  const finalList =
    filtered.length > 0 || !namePrefix
      ? filtered
      : children.filter((child) => {
          if (foldersOnly && !child.isFolder) return false;
          return child.name.toLowerCase().includes(namePrefix);
        });

  return finalList.slice(0, limit).map((child) => {
    const rawInsert = `${dirPart}${child.name}${child.isFolder ? "/" : ""}`;
    return {
      label: `${child.name}${child.isFolder ? "/" : ""}`,
      insertValue: quoteIfNeeded(rawInsert),
      isFolder: child.isFolder,
    };
  });
}
