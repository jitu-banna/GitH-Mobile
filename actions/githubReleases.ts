"use server";

import { getActiveSession, markAccountForReauth } from "@/lib/auth";

const getHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github.v3+json",
  "X-GitHub-Api-Version": "2022-11-28",
});

async function parseGitHubError(
  res: Response,
  fallback: string
): Promise<string> {
  const errData = await res.json().catch(() => null);
  if (!errData) return fallback;

  if (Array.isArray(errData.errors) && errData.errors.length > 0) {
    const first = errData.errors[0];
    if (typeof first?.message === "string" && first.message.trim()) {
      return first.message;
    }
  }
  if (typeof errData.message === "string" && errData.message.trim()) {
    return errData.message;
  }
  return fallback;
}

export type ReleaseAssetItem = {
  id: number;
  name: string;
  size: number;
  download_count: number;
  content_type: string;
  browser_download_url: string;
  updated_at: string;
};

export type ReleaseItem = {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  html_url: string;
  created_at: string;
  published_at: string | null;
  assets: ReleaseAssetItem[];
};

// ---------------------------------------------------------------------------
// List Releases (Last 20) + Repo Privacy Flag
// ---------------------------------------------------------------------------

export async function fetchReleases(
  owner: string,
  repo: string
): Promise<
  | { success: true; isPrivate: boolean; releases: ReleaseItem[] }
  | { error: string }
> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const [releasesRes, repoRes] = await Promise.all([
      fetch(
        `https://api.github.com/repos/${owner}/${repo}/releases?per_page=20`,
        {
          headers: getHeaders(session.token),
          cache: "no-store",
        }
      ),
      fetch(`https://api.github.com/repos/${owner}/${repo}`, {
        headers: getHeaders(session.token),
        cache: "no-store",
      }),
    ]);

    if (releasesRes.status === 401 || repoRes.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if (releasesRes.status === 403) {
      return {
        error: await parseGitHubError(
          releasesRes,
          "Access denied or rate limit exceeded."
        ),
      };
    }

    if (!releasesRes.ok) {
      return {
        error: await parseGitHubError(releasesRes, "Failed to load releases."),
      };
    }

    const releasesData = await releasesRes.json();
    let isPrivate = false;
    if (repoRes.ok) {
      const repoData = await repoRes.json().catch(() => null);
      isPrivate = Boolean(repoData?.private);
    }

    const releases: ReleaseItem[] = Array.isArray(releasesData)
      ? releasesData.map((r: any) => ({
          id: r.id,
          tag_name: r.tag_name,
          name: r.name ?? null,
          body: r.body ?? null,
          draft: Boolean(r.draft),
          prerelease: Boolean(r.prerelease),
          html_url: r.html_url,
          created_at: r.created_at,
          published_at: r.published_at ?? null,
          assets: Array.isArray(r.assets)
            ? r.assets.map((a: any) => ({
                id: a.id,
                name: a.name,
                size: a.size || 0,
                download_count: a.download_count || 0,
                content_type: a.content_type || "application/octet-stream",
                browser_download_url: a.browser_download_url || "",
                updated_at: a.updated_at || "",
              }))
            : [],
        }))
      : [];

    return { success: true, isPrivate, releases };
  } catch (error: any) {
    return { error: error?.message || "Failed to load releases." };
  }
}

// ---------------------------------------------------------------------------
// Direct Signed URL for Release Asset (Zero Server File Buffering)
// ---------------------------------------------------------------------------

/**
 * Resolves GitHub's 302 redirect to a short-lived pre-signed CDN URL
 * (objects.githubusercontent.com). Works for both private and public repos
 * without proxying any file bytes through the Next.js server.
 */
export async function getReleaseAssetDownloadUrl(
  owner: string,
  repo: string,
  assetId: number
): Promise<{ success: true; url: string } | { error: string }> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/releases/assets/${assetId}`,
      {
        headers: {
          Authorization: `Bearer ${session.token}`,
          Accept: "application/octet-stream",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        redirect: "manual",
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get("location");
      if (location) {
        return { success: true, url: location };
      }
      return { error: "GitHub did not return a signed download URL." };
    }

    // Never buffer large binaries on the server if GitHub doesn't return a redirect
    if (res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        // noop
      }
      return {
        error:
          "Direct signed URL was not provided by GitHub. Please open the release on GitHub to download.",
      };
    }

    return {
      error: await parseGitHubError(
        res,
        "Failed to generate direct download link."
      ),
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to get asset download URL." };
  }
}

// ---------------------------------------------------------------------------
// Direct Signed URL for Release Tag Source ZIP (Zero Server Buffering)
// ---------------------------------------------------------------------------

export async function getReleaseSourceZipUrl(
  owner: string,
  repo: string,
  tagName: string
): Promise<{ success: true; url: string } | { error: string }> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/zipball/${encodeURIComponent(
        tagName
      )}`,
      {
        headers: getHeaders(session.token),
        redirect: "manual",
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get("location");
      if (location) {
        return { success: true, url: location };
      }
      return { error: "GitHub did not return a source archive URL." };
    }

    if (res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        // noop
      }
      return {
        error:
          "Direct download link unavailable. Please open the release on GitHub.",
      };
    }

    return {
      error: await parseGitHubError(
        res,
        "Failed to generate source ZIP link."
      ),
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to get source ZIP link." };
  }
}
