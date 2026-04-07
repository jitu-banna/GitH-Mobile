import { commitMultipleFiles, getFileContent } from "@/actions/github";
import { decodeBase64, encodeBase64, formatSize } from "@/lib/utils";
import type { QueueItem } from "@/store/useEditStore";
import type { CommandOutcome, ParsedCommand, TerminalContext } from "./types";
import {
  collectAllEntries,
  collectBlobs,
  ensureFolder,
  expandPattern,
  generateScopedTreeText,
  getNodeInfo,
  listChildren,
  normalizePath,
  quoteIfNeeded,
  removeNode,
  resolvePath,
  upsertFileNode,
} from "./vfs";

const BINARY_EXT_RE =
  /\.(png|jpe?g|gif|ico|webp|mp4|mp3|wav|ogg|ttf|otf|woff2?|eot|pdf|zip|tar|gz|rar|7z|exe|apk|dmg|wasm)$/i;

const RM_SAFETY_THRESHOLD = 5;
const CAT_MAX_LINES = 200;

export const AVAILABLE_COMMANDS = [
  "ls",
  "cd",
  "pwd",
  "tree",
  "find",
  "mkdir",
  "touch",
  "mv",
  "cp",
  "rm",
  "cat",
  "edit",
  "copy",
  "paste",
  "status",
  "unstage",
  "reset",
  "commit",
  "history",
  "clear",
  "help",
] as const;

const COMMAND_HELP: Record<string, string[]> = {
  ls: ["ls [-l] [path] — List folder contents (tap rows to navigate/insert)"],
  cd: ["cd [dir] — Change working directory (supports .., /, ~)"],
  pwd: ["pwd — Print current working directory"],
  tree: ["tree [path] [-d N] — Print ASCII folder tree (optional depth)"],
  find: ["find <keyword> — Search files & folders by name across repo"],
  mkdir: ["mkdir [-p] <dir...> — Create one or more folders in the UI tree"],
  touch: ["touch <file...> — Create empty file(s) and add to commit queue"],
  mv: [
    "mv [-f] [--dry-run] <src...> <dest> — Move/rename files, globs, or folders",
  ],
  cp: [
    "cp [-r] [-f] [--dry-run] <src...> <dest> — Copy files, globs, or folders",
  ],
  rm: [
    "rm [-r] [-f] [--dry-run] <path...> — Queue file(s) or folder(s) for deletion",
  ],
  cat: ["cat [-n] <file> — Display file content (-n for line numbers)"],
  edit: ["edit <file> — Open file directly in the CodeMirror editor"],
  copy: ["copy <file...> — Copy file content(s) to clipboard (supports globs)"],
  paste: [
    "paste <file> — Write clipboard text to <file> (creates or replaces)",
  ],
  status: ["status — Show pending changes in the commit queue"],
  unstage: ["unstage <path...> — Remove specific file(s) from the commit queue"],
  reset: ["reset — Clear the commit queue and reload tree from GitHub"],
  commit: ['commit -m "<msg>" — Commit & push all queued changes to GitHub'],
  history: ["history — Show recent commands"],
  clear: ["clear — Clear terminal screen"],
  help: ["help [command] — Show available commands or usage for one command"],
};

function isBinaryPath(path: string): boolean {
  return BINARY_EXT_RE.test(path);
}

async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    if (!ok) throw new Error("Clipboard write blocked by browser");
  }
}

/**
 * Fetches file content from pending queue first, falling back to GitHub API.
 */
async function readBlobPayload(
  ctx: TerminalContext,
  path: string
): Promise<{ contentBase64: string; size: number; fromQueue: boolean }> {
  const queueItem = ctx
    .getQueue()
    .find((q) => q.path === path && !q.isDelete);

  if (queueItem && queueItem.contentBase64 !== undefined) {
    const approxBytes =
      queueItem.contentBase64.length === 0
        ? 0
        : Math.floor((queueItem.contentBase64.replace(/=+$/, "").length * 3) / 4);
    return {
      contentBase64: queueItem.contentBase64,
      size: approxBytes,
      fromQueue: true,
    };
  }

  const data = await getFileContent(ctx.owner, ctx.repo, path, ctx.branch);
  const cleanBase64 =
    typeof data?.content === "string" ? data.content.replace(/\s/g, "") : "";
  const size =
    typeof data?.size === "number"
      ? data.size
      : Math.floor((cleanBase64.replace(/=+$/, "").length * 3) / 4);

  return { contentBase64: cleanBase64, size, fromQueue: false };
}

/**
 * Queues a file deletion cleanly. If the file was only newly added locally
 * (never existed on GitHub), removes it from the queue instead of queueing a remote delete.
 */
function queueFileDelete(
  ctx: TerminalContext,
  path: string,
  info: { sha?: string | null; size?: number }
) {
  const existingQueue = ctx.getQueue().find((q) => q.path === path);
  if (existingQueue && existingQueue.sha === null && !existingQueue.isDelete) {
    ctx.removeFromQueue(path);
    return;
  }

  ctx.addToQueue({
    path,
    sha: info.sha ?? null,
    isDelete: true,
    sizeDiff: -(info.size || 0),
  });
}

/**
 * Queues a file write (create or overwrite).
 */
function queueFileWrite(
  ctx: TerminalContext,
  path: string,
  contentBase64: string,
  newSize: number,
  existingInfo: { sha?: string | null; size?: number } | null
) {
  const oldSize = existingInfo?.size || 0;
  ctx.addToQueue({
    path,
    sha: existingInfo?.sha ?? null,
    contentBase64,
    isDelete: false,
    sizeDiff: existingInfo ? newSize - oldSize : newSize,
  });
}

// ---------------------------------------------------------------------------
// Command Handlers
// ---------------------------------------------------------------------------

function cmdHelp(ctx: TerminalContext, cmd: ParsedCommand): CommandOutcome {
  if (cmd.args.length > 0) {
    const target = cmd.args[0].toLowerCase();
    const lines = COMMAND_HELP[target];
    if (!lines) {
      ctx.log({ type: "error", text: `No help entry for "${target}"` });
      return { ok: false };
    }
    lines.forEach((l) => ctx.log({ type: "info", text: l }));
    return { ok: true };
  }

  ctx.log({ type: "info", text: "Navigation:  ls [-l], cd, pwd, tree, find" });
  ctx.log({
    type: "info",
    text: "Files:       mkdir [-p], touch, mv, cp [-r], rm [-r] [-f]",
  });
  ctx.log({ type: "info", text: "Content:     cat [-n], edit, copy, paste" });
  ctx.log({
    type: "info",
    text: 'Git Queue:   status, unstage, reset, commit -m "<msg>"',
  });
  ctx.log({ type: "info", text: "Utilities:   history, clear, help [cmd]" });
  ctx.log({
    type: "info",
    text: "Tips:        Supports quotes, *, **, &&, ;, and --dry-run",
  });
  return { ok: true };
}

function cmdPwd(ctx: TerminalContext): CommandOutcome {
  ctx.log({ type: "info", text: ctx.cwd ? `/${ctx.cwd}` : "/" });
  return { ok: true };
}

function cmdCd(ctx: TerminalContext, cmd: ParsedCommand): CommandOutcome {
  const targetArg = cmd.args[0] ?? "/";
  const resolved = resolvePath(ctx.cwd, targetArg);

  if (resolved === "") {
    return { ok: true, nextCwd: "" };
  }

  const info = getNodeInfo(ctx.workingTree, resolved);
  if (!info) {
    ctx.log({ type: "error", text: `No such directory: ${resolved}` });
    return { ok: false };
  }
  if (info.type !== "tree") {
    ctx.log({ type: "error", text: `Not a directory: ${resolved}` });
    return { ok: false };
  }

  return { ok: true, nextCwd: resolved };
}

function cmdLs(ctx: TerminalContext, cmd: ParsedCommand): CommandOutcome {
  const longMode = cmd.flags.has("l");
  const targetArg = cmd.args[0] ?? ".";
  const resolved = resolvePath(ctx.cwd, targetArg);

  const info = getNodeInfo(ctx.workingTree, resolved);
  if (!info) {
    ctx.log({ type: "error", text: `Path not found: ${resolved}` });
    return { ok: false };
  }

  const queueMap = new Map<string, QueueItem>();
  ctx.getQueue().forEach((q) => queueMap.set(q.path, q));

  if (info.type === "blob") {
    const q = queueMap.get(resolved);
    ctx.log({
      type: "item",
      text: resolved.split("/").pop() || resolved,
      isFolder: false,
      meta: longMode ? formatSize((info.size || 0) / 1024) : undefined,
      badge: q ? (q.isDelete ? "DEL" : q.sha === null ? "NEW" : "MOD") : undefined,
      badgeColor: q ? (q.isDelete ? "red" : q.sha === null ? "green" : "orange") : undefined,
      strikethrough: Boolean(q?.isDelete),
      action: { kind: "insert", text: quoteIfNeeded(resolved) },
      editPath: isBinaryPath(resolved) ? undefined : resolved,
    });
    return { ok: true };
  }

  const children = listChildren(ctx.workingTree, resolved);
  if (children.length === 0) {
    ctx.log({ type: "info", text: "(empty directory)" });
    return { ok: true };
  }

  for (const child of children) {
    const q = !child.isFolder ? queueMap.get(child.path) : undefined;
    const relInsert =
      ctx.cwd && child.path.startsWith(`${ctx.cwd}/`)
        ? child.path.slice(ctx.cwd.length + 1)
        : child.path;

    ctx.log({
      type: "item",
      text: child.isFolder ? `${child.name}/` : child.name,
      isFolder: child.isFolder,
      meta:
        longMode && !child.isFolder
          ? formatSize((child.info.size || 0) / 1024)
          : undefined,
      badge: q
        ? q.isDelete
          ? "DEL"
          : q.sha === null
          ? "NEW"
          : "MOD"
        : undefined,
      badgeColor: q
        ? q.isDelete
          ? "red"
          : q.sha === null
          ? "green"
          : "orange"
        : undefined,
      strikethrough: Boolean(q?.isDelete),
      action: child.isFolder
        ? { kind: "cd", path: child.path }
        : { kind: "insert", text: quoteIfNeeded(relInsert) },
      editPath:
        !child.isFolder && !isBinaryPath(child.path) ? child.path : undefined,
    });
  }

  return { ok: true };
}

function cmdTree(ctx: TerminalContext, cmd: ParsedCommand): CommandOutcome {
  let targetArg = ".";
  let maxDepth = Infinity;

  if (cmd.options.d && !Number.isNaN(Number(cmd.options.d))) {
    maxDepth = Math.max(1, Number(cmd.options.d));
  }

  for (const arg of cmd.args) {
    if (/^\d+$/.test(arg) && maxDepth === Infinity) {
      maxDepth = Math.max(1, Number(arg));
    } else if (targetArg === ".") {
      targetArg = arg;
    }
  }

  const resolved = resolvePath(ctx.cwd, targetArg);
  const info = getNodeInfo(ctx.workingTree, resolved);
  if (!info) {
    ctx.log({ type: "error", text: `Path not found: ${resolved}` });
    return { ok: false };
  }
  if (info.type !== "tree") {
    ctx.log({ type: "error", text: `Not a directory: ${resolved}` });
    return { ok: false };
  }

  const output = generateScopedTreeText(ctx.workingTree, resolved, maxDepth);
  ctx.log({ type: "code", text: output });
  return { ok: true };
}

function cmdFind(ctx: TerminalContext, cmd: ParsedCommand): CommandOutcome {
  if (cmd.args.length === 0) {
    ctx.log({ type: "error", text: "Usage: find <keyword>" });
    return { ok: false };
  }

  const keyword = cmd.args.join(" ").toLowerCase();
  const entries = collectAllEntries(ctx.workingTree, ctx.cwd);
  const matches = entries.filter((e) =>
    e.path.toLowerCase().includes(keyword)
  );

  if (matches.length === 0) {
    ctx.log({ type: "info", text: `No matches for "${keyword}"` });
    return { ok: true };
  }

  const capped = matches.slice(0, 60);
  for (const m of capped) {
    ctx.log({
      type: "item",
      text: m.isFolder ? `${m.path}/` : m.path,
      isFolder: m.isFolder,
      meta: m.isFolder ? undefined : formatSize((m.info.size || 0) / 1024),
      action: m.isFolder
        ? { kind: "cd", path: m.path }
        : { kind: "insert", text: quoteIfNeeded(m.path) },
      editPath: !m.isFolder && !isBinaryPath(m.path) ? m.path : undefined,
    });
  }

  if (matches.length > capped.length) {
    ctx.log({
      type: "info",
      text: `…and ${matches.length - capped.length} more matches`,
    });
  }

  return { ok: true };
}

function cmdMkdir(ctx: TerminalContext, cmd: ParsedCommand): CommandOutcome {
  if (cmd.args.length === 0) {
    ctx.log({ type: "error", text: "Usage: mkdir [-p] <path...>" });
    return { ok: false };
  }

  const allowExisting = cmd.flags.has("p");
  let mutated = false;
  let allOk = true;

  for (const raw of cmd.args) {
    const resolved = resolvePath(ctx.cwd, raw);
    if (!resolved) {
      ctx.log({ type: "error", text: `Invalid path: ${raw}` });
      allOk = false;
      continue;
    }

    const existing = getNodeInfo(ctx.workingTree, resolved);
    if (existing) {
      if (existing.type === "tree" && allowExisting) {
        ctx.log({ type: "info", text: `Exists: ${resolved}/` });
        continue;
      }
      ctx.log({
        type: "error",
        text:
          existing.type === "tree"
            ? `Folder already exists: ${resolved}`
            : `Conflict: "${resolved}" is a file`,
      });
      allOk = false;
      continue;
    }

    const res = ensureFolder(ctx.workingTree, resolved);
    if ("error" in res) {
      ctx.log({ type: "error", text: res.error });
      allOk = false;
    } else {
      mutated = true;
      ctx.log({ type: "success", text: `✓ Folder created: ${resolved}/` });
    }
  }

  if (mutated) {
    ctx.log({
      type: "info",
      text: "  Note: Empty folders are UI-only until you add files.",
    });
  }

  return { ok: allOk, treeMutated: mutated };
}

function cmdTouch(ctx: TerminalContext, cmd: ParsedCommand): CommandOutcome {
  if (cmd.args.length === 0) {
    ctx.log({ type: "error", text: "Usage: touch <file...>" });
    return { ok: false };
  }

  let mutated = false;
  let allOk = true;

  for (const raw of cmd.args) {
    const resolved = resolvePath(ctx.cwd, raw);
    if (!resolved || raw.endsWith("/")) {
      ctx.log({ type: "error", text: `Invalid file path: ${raw}` });
      allOk = false;
      continue;
    }

    const existing = getNodeInfo(ctx.workingTree, resolved);
    if (existing?.type === "tree") {
      ctx.log({ type: "error", text: `Cannot touch folder: ${resolved}` });
      allOk = false;
      continue;
    }

    if (existing?.type === "blob") {
      ctx.log({ type: "info", text: `Already exists: ${resolved}` });
      continue;
    }

    const res = upsertFileNode(ctx.workingTree, resolved, {
      type: "blob",
      path: resolved,
      sha: null,
      size: 0,
    });

    if ("error" in res) {
      ctx.log({ type: "error", text: res.error });
      allOk = false;
      continue;
    }

    ctx.addToQueue({
      path: resolved,
      sha: null,
      contentBase64: "",
      isDelete: false,
      sizeDiff: 0,
    });
    mutated = true;
    ctx.log({ type: "success", text: `✓ Created ${resolved} (queued)` });
  }

  return { ok: allOk, treeMutated: mutated };
}

async function cmdMvOrCp(
  ctx: TerminalContext,
  cmd: ParsedCommand,
  mode: "mv" | "cp"
): Promise<CommandOutcome> {
  if (cmd.args.length < 2) {
    ctx.log({
      type: "error",
      text: `Usage: ${mode} ${mode === "cp" ? "[-r] " : ""}[-f] [--dry-run] <source...> <dest>`,
    });
    return { ok: false };
  }

  const dryRun = cmd.flags.has("dry-run");
  const force = cmd.flags.has("f") || cmd.flags.has("force");
  const recursive = cmd.flags.has("r") || mode === "mv";

  const rawDest = cmd.args[cmd.args.length - 1];
  const rawSources = cmd.args.slice(0, -1);

  // Expand all sources (globs supported)
  const sources: string[] = [];
  for (const rawSrc of rawSources) {
    const expanded = expandPattern(ctx.workingTree, ctx.cwd, rawSrc, false);
    if (expanded.isGlob && expanded.matches.length === 0) {
      ctx.log({ type: "error", text: `No files matched pattern: ${rawSrc}` });
      return { ok: false };
    }
    sources.push(...expanded.matches);
  }

  // Deduplicate sources preserving order
  const uniqueSources = Array.from(new Set(sources)).filter(Boolean);
  if (uniqueSources.length === 0) {
    ctx.log({ type: "error", text: "No valid source paths provided" });
    return { ok: false };
  }

  const destResolved = resolvePath(ctx.cwd, rawDest);
  const destHasTrailingSlash = rawDest.endsWith("/") || destResolved === "";
  const destInfo = getNodeInfo(ctx.workingTree, destResolved);
  const destIsDir = destHasTrailingSlash || destInfo?.type === "tree";

  if (uniqueSources.length > 1 && !destIsDir) {
    ctx.log({
      type: "error",
      text: `Destination "${rawDest}" must be a folder (or end with /) when moving/copying multiple items`,
    });
    return { ok: false };
  }

  // Build transfer plan: Array<{ srcPath, srcInfo, dstPath }>
  type TransferItem = {
    srcPath: string;
    srcInfo: { sha?: string | null; size?: number };
    dstPath: string;
  };
  const plan: TransferItem[] = [];
  const foldersToRemove: string[] = [];

  for (const srcPath of uniqueSources) {
    const srcInfo = getNodeInfo(ctx.workingTree, srcPath);
    if (!srcInfo) {
      ctx.log({ type: "error", text: `Source not found: ${srcPath}` });
      return { ok: false };
    }

    const srcBaseName = srcPath.split("/").pop() || srcPath;

    if (srcInfo.type === "tree") {
      if (!recursive) {
        ctx.log({
          type: "error",
          text: `"${srcPath}" is a folder. Use cp -r to copy folders.`,
        });
        return { ok: false };
      }

      const targetDir = destIsDir
        ? normalizePath(destResolved ? `${destResolved}/${srcBaseName}` : srcBaseName)
        : destResolved;

      if (targetDir === srcPath || targetDir.startsWith(`${srcPath}/`)) {
        ctx.log({
          type: "error",
          text: `Cannot ${mode} folder "${srcPath}" into itself ("${targetDir}")`,
        });
        return { ok: false };
      }

      const blobs = collectBlobs(ctx.workingTree, srcPath);
      if (blobs.length === 0) {
        if (!dryRun) {
          ensureFolder(ctx.workingTree, targetDir);
          if (mode === "mv") removeNode(ctx.workingTree, srcPath);
        }
        ctx.log({
          type: dryRun ? "warning" : "success",
          text: dryRun
            ? `[dry-run] ${mode} empty folder ${srcPath}/ → ${targetDir}/`
            : `✓ ${mode === "mv" ? "Moved" : "Copied"} empty folder ${srcPath}/ → ${targetDir}/`,
        });
        continue;
      }

      for (const blob of blobs) {
        const rel = blob.path.slice(srcPath.length + 1);
        const dstPath = normalizePath(`${targetDir}/${rel}`);
        plan.push({ srcPath: blob.path, srcInfo: blob.info, dstPath });
      }
      if (mode === "mv") foldersToRemove.push(srcPath);
    } else {
      const dstPath = destIsDir
        ? normalizePath(destResolved ? `${destResolved}/${srcBaseName}` : srcBaseName)
        : destResolved;

      if (!dstPath) {
        ctx.log({ type: "error", text: "Invalid destination path" });
        return { ok: false };
      }
      if (dstPath === srcPath) {
        ctx.log({
          type: "error",
          text: `Source and destination are the same: ${srcPath}`,
        });
        return { ok: false };
      }

      plan.push({ srcPath, srcInfo, dstPath });
    }
  }

  if (plan.length === 0) {
    return { ok: true, treeMutated: !dryRun };
  }

  // Validate destination conflicts up front
  for (const item of plan) {
    const existingDst = getNodeInfo(ctx.workingTree, item.dstPath);
    if (existingDst) {
      if (existingDst.type === "tree") {
        ctx.log({
          type: "error",
          text: `Cannot overwrite folder with file: ${item.dstPath}`,
        });
        return { ok: false };
      }
      if (!force) {
        ctx.log({
          type: "error",
          text: `Destination already exists: ${item.dstPath} (use -f to overwrite)`,
        });
        return { ok: false };
      }
    }
  }

  if (dryRun) {
    ctx.log({
      type: "warning",
      text: `[dry-run] Would ${mode === "mv" ? "move" : "copy"} ${plan.length} file${plan.length === 1 ? "" : "s"}:`,
    });
    for (const item of plan) {
      ctx.log({ type: "info", text: `  ${item.srcPath} → ${item.dstPath}` });
    }
    return { ok: true };
  }

  // Execute transfers sequentially
  let mutated = false;
  for (const item of plan) {
    try {
      const payload = await readBlobPayload(ctx, item.srcPath);
      const existingDst = getNodeInfo(ctx.workingTree, item.dstPath);

      if (mode === "mv") {
        queueFileDelete(ctx, item.srcPath, item.srcInfo);
        removeNode(ctx.workingTree, item.srcPath);
      }

      queueFileWrite(
        ctx,
        item.dstPath,
        payload.contentBase64,
        payload.size,
        existingDst
      );

      const upsertRes = upsertFileNode(ctx.workingTree, item.dstPath, {
        type: "blob",
        path: item.dstPath,
        sha: existingDst?.sha ?? null,
        size: payload.size,
      });

      if ("error" in upsertRes) {
        ctx.log({ type: "error", text: upsertRes.error });
        return { ok: false, treeMutated: mutated };
      }

      mutated = true;
      ctx.log({
        type: "success",
        text: `✓ ${mode === "mv" ? "Moved" : "Copied"} ${item.srcPath} → ${item.dstPath}`,
      });
    } catch (err: any) {
      ctx.log({
        type: "error",
        text: `Failed on ${item.srcPath}: ${err?.message || "unknown error"}`,
      });
      return { ok: false, treeMutated: mutated };
    }
  }

  // Clean up moved empty source folders
  for (const folder of foldersToRemove) {
    removeNode(ctx.workingTree, folder);
  }

  return { ok: true, treeMutated: mutated };
}

function cmdRm(ctx: TerminalContext, cmd: ParsedCommand): CommandOutcome {
  if (cmd.args.length === 0) {
    ctx.log({
      type: "error",
      text: "Usage: rm [-r] [-f] [--dry-run] <path...>",
    });
    return { ok: false };
  }

  const recursive = cmd.flags.has("r");
  const force = cmd.flags.has("f") || cmd.flags.has("force");
  const dryRun = cmd.flags.has("dry-run");

  const targets: string[] = [];
  for (const raw of cmd.args) {
    const expanded = expandPattern(ctx.workingTree, ctx.cwd, raw, false);
    if (expanded.isGlob && expanded.matches.length === 0) {
      ctx.log({ type: "error", text: `No matches for pattern: ${raw}` });
      return { ok: false };
    }
    targets.push(...expanded.matches);
  }

  const uniqueTargets = Array.from(new Set(targets)).filter(Boolean);
  const filesToDelete: Array<{
    path: string;
    info: { sha?: string | null; size?: number };
  }> = [];
  const foldersToRemove: string[] = [];

  for (const target of uniqueTargets) {
    const info = getNodeInfo(ctx.workingTree, target);
    if (!info) {
      if (!force) {
        ctx.log({ type: "error", text: `Not found: ${target}` });
        return { ok: false };
      }
      continue;
    }

    if (info.type === "tree") {
      if (!recursive) {
        ctx.log({
          type: "error",
          text: `"${target}" is a folder. Use rm -r to delete folders.`,
        });
        return { ok: false };
      }
      const blobs = collectBlobs(ctx.workingTree, target);
      blobs.forEach((b) => filesToDelete.push(b));
      foldersToRemove.push(target);
    } else {
      filesToDelete.push({ path: target, info });
    }
  }

  // Deduplicate files
  const uniqueFileMap = new Map<
    string,
    { sha?: string | null; size?: number }
  >();
  filesToDelete.forEach((f) => uniqueFileMap.set(f.path, f.info));
  const finalFiles = Array.from(uniqueFileMap.entries());

  if (finalFiles.length === 0 && foldersToRemove.length === 0) {
    ctx.log({ type: "info", text: "Nothing to remove." });
    return { ok: true };
  }

  if (dryRun) {
    ctx.log({
      type: "warning",
      text: `[dry-run] Would delete ${finalFiles.length} file${finalFiles.length === 1 ? "" : "s"}:`,
    });
    finalFiles.forEach(([p]) => ctx.log({ type: "info", text: `  DEL ${p}` }));
    return { ok: true };
  }

  // Safety guard for bulk deletions
  if (finalFiles.length > RM_SAFETY_THRESHOLD && !force) {
    ctx.log({
      type: "warning",
      text: `Safety stop: This will queue ${finalFiles.length} files for deletion.`,
    });
    ctx.log({
      type: "info",
      text: "Re-run with -f to confirm, or add --dry-run to preview affected files.",
    });
    return { ok: false };
  }

  for (const [path, info] of finalFiles) {
    queueFileDelete(ctx, path, info);
    removeNode(ctx.workingTree, path);
    ctx.log({ type: "success", text: `✓ Queued deletion: ${path}` });
  }

  for (const folder of foldersToRemove) {
    removeNode(ctx.workingTree, folder);
  }

  return { ok: true, treeMutated: true };
}

async function cmdCat(
  ctx: TerminalContext,
  cmd: ParsedCommand
): Promise<CommandOutcome> {
  if (cmd.args.length === 0) {
    ctx.log({ type: "error", text: "Usage: cat [-n] <file>" });
    return { ok: false };
  }

  const showLineNumbers = cmd.flags.has("n");
  const resolved = resolvePath(ctx.cwd, cmd.args[0]);
  const info = getNodeInfo(ctx.workingTree, resolved);

  if (!info) {
    ctx.log({ type: "error", text: `File not found: ${resolved}` });
    return { ok: false };
  }
  if (info.type === "tree") {
    ctx.log({ type: "error", text: `"${resolved}" is a folder` });
    return { ok: false };
  }
  if (isBinaryPath(resolved)) {
    ctx.log({
      type: "warning",
      text: `Binary file (${formatSize((info.size || 0) / 1024)}): cannot preview in terminal.`,
    });
    return { ok: true };
  }

  try {
    const payload = await readBlobPayload(ctx, resolved);
    const decoded = payload.contentBase64
      ? decodeBase64(payload.contentBase64)
      : "";
    const lines = decoded.split("\n");
    const truncated = lines.length > CAT_MAX_LINES;
    const displayLines = truncated ? lines.slice(0, CAT_MAX_LINES) : lines;

    const formatted = showLineNumbers
      ? displayLines
          .map((line, idx) => `${String(idx + 1).padStart(4, " ")} │ ${line}`)
          .join("\n")
      : displayLines.join("\n");

    ctx.log({ type: "code", text: formatted || "(empty file)" });
    if (truncated) {
      ctx.log({
        type: "info",
        text: `Showing first ${CAT_MAX_LINES} of ${lines.length} lines. Run "edit ${quoteIfNeeded(resolved)}" to view full file.`,
      });
    }
    return { ok: true };
  } catch (err: any) {
    ctx.log({
      type: "error",
      text: `Failed to read ${resolved}: ${err?.message || "unknown error"}`,
    });
    return { ok: false };
  }
}

async function cmdEdit(
  ctx: TerminalContext,
  cmd: ParsedCommand
): Promise<CommandOutcome> {
  if (cmd.args.length === 0) {
    ctx.log({ type: "error", text: "Usage: edit <file>" });
    return { ok: false };
  }

  const resolved = resolvePath(ctx.cwd, cmd.args[0]);
  if (!resolved || cmd.args[0].endsWith("/")) {
    ctx.log({ type: "error", text: `Invalid file path: ${cmd.args[0]}` });
    return { ok: false };
  }

  if (isBinaryPath(resolved)) {
    ctx.log({
      type: "error",
      text: `Cannot edit binary file: ${resolved}`,
    });
    return { ok: false };
  }

  const info = getNodeInfo(ctx.workingTree, resolved);
  if (info?.type === "tree") {
    ctx.log({ type: "error", text: `"${resolved}" is a folder` });
    return { ok: false };
  }

  if (!info) {
    // Allow opening brand-new file in editor directly
    const upsertRes = upsertFileNode(ctx.workingTree, resolved, {
      type: "blob",
      path: resolved,
      sha: null,
      size: 0,
    });
    if ("error" in upsertRes) {
      ctx.log({ type: "error", text: upsertRes.error });
      return { ok: false };
    }
    ctx.setEditingFile({
      path: resolved,
      sha: "",
      content: "",
      oldSize: 0,
    });
    ctx.log({ type: "success", text: `✓ Opening new file in editor: ${resolved}` });
    return { ok: true, treeMutated: true };
  }

  try {
    const payload = await readBlobPayload(ctx, resolved);
    const content = payload.contentBase64
      ? decodeBase64(payload.contentBase64)
      : "";
    ctx.setEditingFile({
      path: resolved,
      sha: info.sha || "",
      content,
      oldSize: info.size || 0,
    });
    ctx.log({ type: "success", text: `✓ Opened in editor: ${resolved}` });
    return { ok: true };
  } catch (err: any) {
    ctx.log({
      type: "error",
      text: `Failed to open ${resolved}: ${err?.message || "unknown error"}`,
    });
    return { ok: false };
  }
}

async function cmdCopy(
  ctx: TerminalContext,
  cmd: ParsedCommand
): Promise<CommandOutcome> {
  if (cmd.args.length === 0) {
    ctx.log({ type: "error", text: "Usage: copy <file...>" });
    return { ok: false };
  }

  const files: string[] = [];
  for (const raw of cmd.args) {
    const expanded = expandPattern(ctx.workingTree, ctx.cwd, raw, true);
    if (expanded.isGlob && expanded.matches.length === 0) {
      ctx.log({ type: "error", text: `No files matched: ${raw}` });
      return { ok: false };
    }
    files.push(...expanded.matches);
  }

  const uniqueFiles = Array.from(new Set(files)).filter(Boolean);
  const parts: string[] = [];
  let copiedCount = 0;

  for (const path of uniqueFiles) {
    const info = getNodeInfo(ctx.workingTree, path);
    if (!info || info.type !== "blob") {
      ctx.log({ type: "warning", text: `Skipped (not a file): ${path}` });
      continue;
    }
    if (isBinaryPath(path)) {
      ctx.log({ type: "warning", text: `Skipped binary file: ${path}` });
      continue;
    }

    try {
      const payload = await readBlobPayload(ctx, path);
      const decoded = payload.contentBase64
        ? decodeBase64(payload.contentBase64)
        : "";
      if (uniqueFiles.length === 1) {
        parts.push(decoded);
      } else {
        parts.push(`Current ${path}\n\n${decoded}`);
      }
      copiedCount++;
    } catch (err: any) {
      ctx.log({
        type: "error",
        text: `Failed reading ${path}: ${err?.message || "unknown error"}`,
      });
    }
  }

  if (copiedCount === 0) {
    ctx.log({ type: "error", text: "No readable text files to copy" });
    return { ok: false };
  }

  try {
    await copyToClipboard(parts.join("\n\n"));
    ctx.log({
      type: "success",
      text: `✓ Copied ${copiedCount} file${copiedCount === 1 ? "" : "s"} to clipboard`,
    });
    return { ok: true };
  } catch (err: any) {
    ctx.log({
      type: "error",
      text: `Clipboard error: ${err?.message || "blocked"}`,
    });
    return { ok: false };
  }
}

async function cmdPaste(
  ctx: TerminalContext,
  cmd: ParsedCommand
): Promise<CommandOutcome> {
  if (cmd.args.length === 0) {
    ctx.log({ type: "error", text: "Usage: paste <file>" });
    return { ok: false };
  }

  const resolved = resolvePath(ctx.cwd, cmd.args[0]);
  if (!resolved || cmd.args[0].endsWith("/")) {
    ctx.log({ type: "error", text: `Invalid file path: ${cmd.args[0]}` });
    return { ok: false };
  }

  const existing = getNodeInfo(ctx.workingTree, resolved);
  if (existing?.type === "tree") {
    ctx.log({ type: "error", text: `Cannot overwrite folder: ${resolved}` });
    return { ok: false };
  }

  try {
    const text = await navigator.clipboard.readText();
    if (text === "") {
      ctx.log({ type: "error", text: "Clipboard is empty" });
      return { ok: false };
    }

    const contentBase64 = encodeBase64(text);
    const newSize = new Blob([text]).size;

    const upsertRes = upsertFileNode(ctx.workingTree, resolved, {
      type: "blob",
      path: resolved,
      sha: existing?.sha ?? null,
      size: newSize,
    });

    if ("error" in upsertRes) {
      ctx.log({ type: "error", text: upsertRes.error });
      return { ok: false };
    }

    queueFileWrite(ctx, resolved, contentBase64, newSize, existing);
    ctx.log({
      type: "success",
      text: `✓ ${existing ? "Updated" : "Created"} ${resolved} from clipboard (${formatSize(newSize / 1024)})`,
    });
    return { ok: true, treeMutated: true };
  } catch (err: any) {
    ctx.log({
      type: "error",
      text: `Clipboard read failed: ${err?.message || "permission denied"}`,
    });
    return { ok: false };
  }
}

function cmdStatus(ctx: TerminalContext): CommandOutcome {
  const queue = ctx.getQueue();
  ctx.log({
    type: "info",
    text: `On branch ${ctx.branch} · cwd: ${ctx.cwd ? `/${ctx.cwd}` : "/"}`,
  });

  if (queue.length === 0) {
    ctx.log({ type: "info", text: "Commit queue is clean (0 pending changes)." });
    return { ok: true };
  }

  let totalBytes = 0;
  for (const item of queue) {
    const diff = item.sizeDiff || 0;
    totalBytes += diff;
    const tag = item.isDelete ? "DEL" : item.sha === null ? "ADD" : "MOD";
    const diffStr = `${diff >= 0 ? "+" : "-"}${(Math.abs(diff) / 1024).toFixed(2)} KB`;

    ctx.log({
      type: "item",
      text: item.path,
      badge: tag,
      badgeColor: item.isDelete ? "red" : item.sha === null ? "green" : "orange",
      meta: diffStr,
      strikethrough: Boolean(item.isDelete),
      action: { kind: "insert", text: quoteIfNeeded(item.path) },
    });
  }

  ctx.log({
    type: "info",
    text: `Total: ${queue.length} file${queue.length === 1 ? "" : "s"} (${totalBytes >= 0 ? "+" : "-"}${(Math.abs(totalBytes) / 1024).toFixed(2)} KB)`,
  });
  return { ok: true };
}

function cmdUnstage(ctx: TerminalContext, cmd: ParsedCommand): CommandOutcome {
  if (cmd.args.length === 0) {
    ctx.log({ type: "error", text: "Usage: unstage <path...>" });
    return { ok: false };
  }

  const queue = ctx.getQueue();
  let removed = 0;

  for (const raw of cmd.args) {
    const resolved = resolvePath(ctx.cwd, raw);
    const matching = queue.filter((q) => q.path === resolved);
    if (matching.length === 0) {
      ctx.log({ type: "warning", text: `Not in queue: ${resolved}` });
      continue;
    }
    ctx.removeFromQueue(resolved);
    removed++;
    ctx.log({ type: "success", text: `✓ Unstaged ${resolved}` });
  }

  if (removed > 0) {
    return { ok: true, refreshTree: true };
  }
  return { ok: false };
}

function cmdReset(ctx: TerminalContext): CommandOutcome {
  const count = ctx.getQueue().length;
  ctx.clearQueue();
  ctx.log({
    type: "success",
    text:
      count > 0
        ? `✓ Cleared ${count} queued change${count === 1 ? "" : "s"} & reloaded tree`
        : "✓ Queue already empty — reloaded tree",
  });
  return { ok: true, refreshTree: true };
}

async function cmdCommit(
  ctx: TerminalContext,
  cmd: ParsedCommand
): Promise<CommandOutcome> {
  const queue = ctx.getQueue();
  if (queue.length === 0) {
    ctx.log({ type: "error", text: "Commit queue is empty — nothing to commit" });
    return { ok: false };
  }
  if (ctx.isCommitting()) {
    ctx.log({ type: "error", text: "Another commit is already in progress" });
    return { ok: false };
  }

  const msg = (cmd.options.m || cmd.args.join(" ")).trim();
  if (!msg) {
    ctx.log({
      type: "error",
      text: 'Usage: commit -m "your commit message"',
    });
    return { ok: false };
  }

  ctx.log({
    type: "info",
    text: `Pushing ${queue.length} change${queue.length === 1 ? "" : "s"} to ${ctx.branch}…`,
  });

  ctx.setCommitting(true);
  try {
    const res = await commitMultipleFiles(
      ctx.owner,
      ctx.repo,
      ctx.branch,
      queue,
      msg
    );
    if (res.error) {
      ctx.log({ type: "error", text: `Commit failed: ${res.error}` });
      return { ok: false };
    }

    ctx.clearQueue();
    ctx.log({ type: "success", text: `✓ Committed: "${msg}" 🚀` });
    return { ok: true, refreshTree: true };
  } catch (err: any) {
    ctx.log({
      type: "error",
      text: `Commit failed: ${err?.message || "unknown error"}`,
    });
    return { ok: false };
  } finally {
    ctx.setCommitting(false);
  }
}

function cmdHistory(ctx: TerminalContext): CommandOutcome {
  if (ctx.history.length === 0) {
    ctx.log({ type: "info", text: "No command history yet." });
    return { ok: true };
  }

  const recent = ctx.history.slice(-20);
  recent.forEach((entry, idx) => {
    ctx.log({
      type: "item",
      text: entry,
      meta: `#${idx + 1}`,
      action: { kind: "insert", text: entry },
    });
  });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Main Command Dispatcher
// ---------------------------------------------------------------------------

export async function executeParsedCommand(
  ctx: TerminalContext,
  cmd: ParsedCommand
): Promise<CommandOutcome> {
  switch (cmd.name) {
    case "help":
    case "?":
      return cmdHelp(ctx, cmd);
    case "clear":
    case "cls":
      return { ok: true, clearLogs: true };
    case "pwd":
      return cmdPwd(ctx);
    case "cd":
      return cmdCd(ctx, cmd);
    case "ls":
    case "dir":
      return cmdLs(ctx, cmd);
    case "tree":
      return cmdTree(ctx, cmd);
    case "find":
      return cmdFind(ctx, cmd);
    case "mkdir":
      return cmdMkdir(ctx, cmd);
    case "touch":
      return cmdTouch(ctx, cmd);
    case "mv":
      return cmdMvOrCp(ctx, cmd, "mv");
    case "cp":
      return cmdMvOrCp(ctx, cmd, "cp");
    case "rm":
      return cmdRm(ctx, cmd);
    case "cat":
      return cmdCat(ctx, cmd);
    case "edit":
      return cmdEdit(ctx, cmd);
    case "copy":
      return cmdCopy(ctx, cmd);
    case "paste":
      return cmdPaste(ctx, cmd);
    case "status":
    case "st":
      return cmdStatus(ctx);
    case "unstage":
      return cmdUnstage(ctx, cmd);
    case "reset":
      return cmdReset(ctx);
    case "commit":
      return cmdCommit(ctx, cmd);
    case "history":
      return cmdHistory(ctx);
    default:
      ctx.log({ type: "error", text: `Unknown command: ${cmd.name}` });
      ctx.log({ type: "info", text: 'Type "help" to see available commands.' });
      return { ok: false };
  }
}
