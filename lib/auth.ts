import { cookies } from "next/headers";

export type AccountMeta = {
  id: string;
  login: string;
  githubId: number;
  name: string | null;
  avatarUrl: string;
  addedAt: number;
  lastUsedAt: number;
  needsReauth?: boolean;
};

export type ActiveSession = {
  token: string;
  account: AccountMeta;
};

const ACCOUNTS_COOKIE = "gh_accounts";
const ACTIVE_COOKIE = "gh_active";
const TOKEN_PREFIX = "gh_pat_";
const LEGACY_COOKIE = "github_pat";

const COOKIE_BASE = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 30,
};

// ---------------------------------------------------------------------------
// Account metadata
// ---------------------------------------------------------------------------

export function readAccounts(): AccountMeta[] {
  const raw = cookies().get(ACCOUNTS_COOKIE)?.value;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AccountMeta[]) : [];
  } catch {
    return [];
  }
}

export function writeAccounts(accounts: AccountMeta[]) {
  cookies().set(ACCOUNTS_COOKIE, JSON.stringify(accounts), COOKIE_BASE);
}

export function readActiveId(): string | null {
  return cookies().get(ACTIVE_COOKIE)?.value ?? null;
}

export function writeActiveId(id: string | null) {
  if (id === null) cookies().delete(ACTIVE_COOKIE);
  else cookies().set(ACTIVE_COOKIE, id, COOKIE_BASE);
}

// ---------------------------------------------------------------------------
// Per-account token
// ---------------------------------------------------------------------------

export function readTokenFor(id: string): string | null {
  return cookies().get(TOKEN_PREFIX + id)?.value ?? null;
}

export function writeTokenFor(id: string, token: string) {
  cookies().set(TOKEN_PREFIX + id, token, COOKIE_BASE);
}

export function deleteTokenFor(id: string) {
  cookies().delete(TOKEN_PREFIX + id);
}

// ---------------------------------------------------------------------------
// Session helpers
// ---------------------------------------------------------------------------

export function getActiveAccountMeta(): AccountMeta | null {
  const activeId = readActiveId();
  if (!activeId) return null;
  return readAccounts().find((a) => a.id === activeId) ?? null;
}

export function getActiveSession(): ActiveSession | null {
  const account = getActiveAccountMeta();
  if (!account) return null;
  if (account.needsReauth) return null;
  const token = readTokenFor(account.id);
  if (!token) return null;
  return { token, account };
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `acc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function addOrUpdateAccount(
  input: Omit<AccountMeta, "id" | "addedAt" | "lastUsedAt">,
  token: string
): AccountMeta {
  const accounts = readAccounts();
  const existing = accounts.find((a) => a.githubId === input.githubId);
  const now = Date.now();

  if (existing) {
    const updated: AccountMeta = {
      ...existing,
      ...input,
      needsReauth: false,
      lastUsedAt: now,
    };
    writeAccounts(accounts.map((a) => (a.id === existing.id ? updated : a)));
    writeTokenFor(existing.id, token);
    return updated;
  }

  const newAccount: AccountMeta = {
    ...input,
    id: newId(),
    addedAt: now,
    lastUsedAt: now,
  };
  writeAccounts([...accounts, newAccount]);
  writeTokenFor(newAccount.id, token);
  return newAccount;
}

export function setActiveAccount(id: string) {
  const accounts = readAccounts();
  if (!accounts.some((a) => a.id === id)) return;

  writeAccounts(
    accounts.map((a) =>
      a.id === id ? { ...a, lastUsedAt: Date.now() } : a
    )
  );
  writeActiveId(id);
}

export function removeAccountById(id: string): {
  removed: boolean;
  wasActive: boolean;
  nextActiveId: string | null;
} {
  const accounts = readAccounts();
  if (!accounts.some((a) => a.id === id)) {
    return { removed: false, wasActive: false, nextActiveId: null };
  }

  const remaining = accounts.filter((a) => a.id !== id);
  writeAccounts(remaining);
  deleteTokenFor(id);

  const wasActive = readActiveId() === id;
  let nextActiveId: string | null = readActiveId();

  if (wasActive) {
    const sorted = [...remaining].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
    nextActiveId = sorted[0]?.id ?? null;
    writeActiveId(nextActiveId);
  }

  return { removed: true, wasActive, nextActiveId };
}

export function markAccountForReauth(id: string) {
  const accounts = readAccounts();
  writeAccounts(
    accounts.map((a) => (a.id === id ? { ...a, needsReauth: true } : a))
  );
  deleteTokenFor(id);
}

export function clearNeedsReauth(id: string) {
  const accounts = readAccounts();
  writeAccounts(
    accounts.map((a) => (a.id === id ? { ...a, needsReauth: false } : a))
  );
}

export function clearAllAuth() {
  const accounts = readAccounts();
  for (const a of accounts) deleteTokenFor(a.id);
  cookies().delete(ACCOUNTS_COOKIE);
  cookies().delete(ACTIVE_COOKIE);
  cookies().delete(LEGACY_COOKIE);
}

// ---------------------------------------------------------------------------
// GitHub /user validation
// ---------------------------------------------------------------------------

export type GHUser = {
  id: number;
  login: string;
  name: string | null;
  avatar_url: string;
};

export async function fetchGHUser(token: string): Promise<GHUser | null> {
  try {
    const res = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github.v3+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as GHUser;
  } catch {
    return null;
  }
}