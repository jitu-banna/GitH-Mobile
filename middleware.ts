import { NextRequest, NextResponse } from "next/server";

const ACCOUNTS_COOKIE = "gh_accounts";
const ACTIVE_COOKIE = "gh_active";
const TOKEN_PREFIX = "gh_pat_";
const LEGACY_COOKIE = "github_pat";
const MAX_AGE = 60 * 60 * 24 * 30;

export async function middleware(req: NextRequest) {
  const legacyToken = req.cookies.get(LEGACY_COOKIE)?.value;
  const hasAccounts = req.cookies.get(ACCOUNTS_COOKIE)?.value;

  // Already migrated — skip
  if (!legacyToken || hasAccounts) {
    return NextResponse.next();
  }

  let userRes: Response;
  try {
    userRes = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${legacyToken}`,
        Accept: "application/vnd.github.v3+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  } catch {
    // Network error — leave cookie, retry next request
    return NextResponse.next();
  }

  // Invalid legacy token — drop it
  if (userRes.status === 401) {
    const res = NextResponse.next();
    res.cookies.delete(LEGACY_COOKIE);
    return res;
  }

  if (!userRes.ok) {
    // Server/rate-limit error — leave cookie, retry later
    return NextResponse.next();
  }

  const user = await userRes.json();

  const now = Date.now();
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `acc_${now}_${Math.random().toString(36).slice(2, 10)}`;

  const account = {
    id,
    login: user.login,
    githubId: user.id,
    name: user.name ?? null,
    avatarUrl: user.avatar_url,
    addedAt: now,
    lastUsedAt: now,
  };

  const url = req.nextUrl.clone();
  url.pathname = "/dashboard";
  url.search = "";
  const response = NextResponse.redirect(url);

  const isProd = process.env.NODE_ENV === "production";
  const opts = {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax" as const,
    path: "/",
    maxAge: MAX_AGE,
  };

  response.cookies.set(ACCOUNTS_COOKIE, JSON.stringify([account]), opts);
  response.cookies.set(ACTIVE_COOKIE, id, opts);
  response.cookies.set(TOKEN_PREFIX + id, legacyToken, opts);
  response.cookies.delete(LEGACY_COOKIE);

  return response;
}

export const config = {
  matcher: ["/((?!_next|favicon.ico|.*\\..*).*)"],
};