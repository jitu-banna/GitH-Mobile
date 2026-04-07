import type { EditingFile, QueueItem } from "@/store/useEditStore";

export type TreeNodeInfo = {
  type: "tree" | "blob";
  path: string;
  sha?: string | null;
  size?: number;
  mode?: string;
  url?: string;
};

export type TreeNodeMap = {
  _info?: TreeNodeInfo;
  [key: string]: any;
};

export type ParsedCommand = {
  raw: string;
  name: string;
  args: string[];
  flags: Set<string>;
  options: Record<string, string>;
  operator?: "&&" | ";";
};

export type LogItemAction =
  | { kind: "cd"; path: string }
  | { kind: "insert"; text: string }
  | { kind: "edit"; path: string };

export type LogBadgeColor = "green" | "orange" | "red" | "blue" | "gray";

export type LogEntry = {
  type: "command" | "success" | "error" | "warning" | "info" | "code" | "item";
  text: string;
  cwd?: string;
  isFolder?: boolean;
  meta?: string;
  badge?: string;
  badgeColor?: LogBadgeColor;
  strikethrough?: boolean;
  action?: LogItemAction;
  editPath?: string;
};

export type CommandOutcome = {
  ok: boolean;
  nextCwd?: string;
  treeMutated?: boolean;
  refreshTree?: boolean;
  clearLogs?: boolean;
};

export type BatchSummary = {
  total: number;
  succeeded: number;
  failed: number;
};

export type TerminalContext = {
  owner: string;
  repo: string;
  branch: string;
  cwd: string;
  workingTree: TreeNodeMap;
  getQueue: () => QueueItem[];
  addToQueue: (item: QueueItem) => void;
  removeFromQueue: (path: string) => void;
  clearQueue: () => void;
  setEditingFile: (file: EditingFile | null) => void;
  setCommitting: (v: boolean) => void;
  isCommitting: () => boolean;
  history: string[];
  log: (entry: LogEntry) => void;
};
