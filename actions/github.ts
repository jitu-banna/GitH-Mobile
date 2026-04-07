"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  getActiveSession,
  getActiveAccountMeta,
  readAccounts,
  addOrUpdateAccount,
  setActiveAccount,
  removeAccountById,
  clearAllAuth,
  markAccountForReauth,
} from "@/lib/auth";

const getHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github.v3+json",
  "X-GitHub-Api-Version": "2022-11-28",
});

function encodeRepoPath(path: string): string {
  return path
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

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

// ---------------------------------------------------------------------------
// Legacy auth entrypoints
// ---------------------------------------------------------------------------

/** First-time login from landing page. Adds account + switches + redirects. */
export async function saveToken(formData: FormData) {
  const token = formData.get("token") as string;
  if (!token) return { error: "Token is required" };

  const trimmed = token.trim();
  const response = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${trimmed}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    cache: "no-store",
  });

  if (!response.ok) return { error: "Invalid PAT. Please check permissions." };

  const user = await response.json();

  const account = addOrUpdateAccount(
    {
      login: user.login,
      githubId: user.id,
      name: user.name ?? null,
      avatarUrl: user.avatar_url,
    },
    trimmed
  );
  setActiveAccount(account.id);

  redirect("/dashboard");
}

/** Sign out the currently active account (other accounts remain). */
export async function logoutUser() {
  const active = getActiveAccountMeta();
  if (active) {
    removeAccountById(active.id);
  } else {
    clearAllAuth();
  }
  redirect("/");
}

// ---------------------------------------------------------------------------
// Repositories
// ---------------------------------------------------------------------------

const REPOS_BASE_URL =
  "https://api.github.com/user/repos?sort=updated&per_page=100";
const REPOS_MAX = 200;

export async function getRepos() {
  const accounts = readAccounts();
  if (accounts.length === 0) redirect("/");

  const session = getActiveSession();
  // Needs reauth — banner will render, return empty list
  if (!session) return [];

  // GitHub caps per_page at 100, so fetch 2 pages in parallel to reach 200.
  const fetchPage = (page: number) =>
    fetch(`${REPOS_BASE_URL}&page=${page}`, {
      headers: getHeaders(session.token),
      next: { revalidate: 0 },
    });

  const [page1Res, page2Res] = await Promise.all([
    fetchPage(1),
    fetchPage(2),
  ]);

  // 401 on any page → mark reauth, stop
  if (page1Res.status === 401 || page2Res.status === 401) {
    markAccountForReauth(session.account.id);
    return [];
  }

  if (!page1Res.ok) {
    throw new Error("Failed to fetch");
  }

  const page1 = await page1Res.json();

  // Page 2 optional — if it fails, just return what we got from page 1
  if (!page2Res.ok) {
    return Array.isArray(page1) ? page1.slice(0, REPOS_MAX) : [];
  }

  const page2 = await page2Res.json();

  const combined = [
    ...(Array.isArray(page1) ? page1 : []),
    ...(Array.isArray(page2) ? page2 : []),
  ];

  return combined.slice(0, REPOS_MAX);
}

export async function searchGitHubRepos(query: string) {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const encodedQuery = encodeURIComponent(
      `user:${session.account.login} ${query}`
    );
    const res = await fetch(
      `https://api.github.com/search/repositories?q=${encodedQuery}&per_page=100`,
      {
        headers: getHeaders(session.token),
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if (res.status === 403) {
      return { error: "Rate limit exceeded. Please try again later." };
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.message || "Failed to search repositories");
    }

    const data = await res.json();
    return { success: true, repos: data.items || [] };
  } catch (error: any) {
    return { error: error.message || "Search failed" };
  }
}

export async function deleteRepo(owner: string, repo: string) {
  const session = getActiveSession();
  if (!session) throw new Error("Session expired. Please re-authenticate.");

  const response = await fetch(
    `https://api.github.com/repos/${owner}/${repo}`,
    {
      method: "DELETE",
      headers: getHeaders(session.token),
    }
  );

  if (response.status === 401) {
    markAccountForReauth(session.account.id);
    throw new Error("Session expired. Please re-authenticate.");
  }
  if (!response.ok) throw new Error("Failed to delete repository");

  revalidatePath("/dashboard");
  return { success: true };
}

// ---------------------------------------------------------------------------
// Create Repository & Initial Commit (Empty or ZIP)
// ---------------------------------------------------------------------------

export async function createRepo(data: {
  name: string;
  description?: string;
  private: boolean;
}) {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const res = await fetch("https://api.github.com/user/repos", {
      method: "POST",
      headers: {
        ...getHeaders(session.token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: data.name.trim(),
        description: data.description?.trim() || "",
        private: data.private,
        auto_init: false,
      }),
      cache: "no-store",
    });

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if (res.status === 403) {
      const msg = await parseGitHubError(
        res,
        "Permission denied or rate limit exceeded. Ensure your PAT has repo scope."
      );
      return { error: msg };
    }

    if (!res.ok) {
      const msg = await parseGitHubError(res, "Failed to create repository.");
      return { error: msg };
    }

    const createdRepo = await res.json();
    revalidatePath("/dashboard");
    return { success: true as const, repo: createdRepo };
  } catch (error: any) {
    return { error: error?.message || "Failed to create repository." };
  }
}

export async function initializeRepoFile(
  owner: string,
  repo: string,
  path: string,
  contentBase64: string,
  message: string,
  branch: string = "main"
) {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const encodedPath = encodeRepoPath(path);

    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}`,
      {
        method: "PUT",
        headers: {
          ...getHeaders(session.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message,
          content: contentBase64,
          branch,
        }),
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if (!res.ok) {
      const msg = await parseGitHubError(
        res,
        `Failed to initialize file "${path}".`
      );
      return { error: msg };
    }

    const data = await res.json();
    revalidatePath("/dashboard");
    return {
      success: true as const,
      commitSha: (data?.commit?.sha as string) || "",
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to initialize repository." };
  }
}

export async function uploadRepoBlobsBatch(
  owner: string,
  repo: string,
  files: { path: string; contentBase64: string }[]
) {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const blobs = await Promise.all(
      files.map(async (file) => {
        const res = await fetch(
          `https://api.github.com/repos/${owner}/${repo}/git/blobs`,
          {
            method: "POST",
            headers: {
              ...getHeaders(session.token),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              content: file.contentBase64,
              encoding: "base64",
            }),
            cache: "no-store",
          }
        );

        if (res.status === 401) {
          markAccountForReauth(session.account.id);
          throw new Error("Session expired. Please re-authenticate.");
        }

        if (!res.ok) {
          const msg = await parseGitHubError(
            res,
            `Failed to upload "${file.path}".`
          );
          throw new Error(msg);
        }

        const data = await res.json();
        return { path: file.path, sha: data.sha as string };
      })
    );

    return { success: true as const, blobs };
  } catch (error: any) {
    return { error: error?.message || "Failed to upload files." };
  }
}

export async function finalizeRepoInitialCommit(
  owner: string,
  repo: string,
  branch: string,
  blobs: { path: string; sha: string }[],
  message: string,
  bootstrapCommitSha?: string
) {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };
  const token = session.token;

  try {
    // 1. Create a clean tree containing ONLY the uploaded ZIP files (no base_tree)
    const treeRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/trees`,
      {
        method: "POST",
        headers: {
          ...getHeaders(token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          tree: blobs.map((b) => ({
            path: b.path,
            mode: "100644",
            type: "blob",
            sha: b.sha,
          })),
        }),
        cache: "no-store",
      }
    );

    if (treeRes.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }
    if (!treeRes.ok) {
      const msg = await parseGitHubError(treeRes, "Failed to create Git tree.");
      return { error: msg };
    }
    const treeData = await treeRes.json();

    // 2. Try creating a single clean root commit (parents: []) and force-updating branch ref
    const rootCommitRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/commits`,
      {
        method: "POST",
        headers: {
          ...getHeaders(token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message,
          tree: treeData.sha,
          parents: [],
        }),
        cache: "no-store",
      }
    );

    if (!rootCommitRes.ok) {
      const msg = await parseGitHubError(
        rootCommitRes,
        "Failed to create initial commit."
      );
      return { error: msg };
    }
    const rootCommitData = await rootCommitRes.json();

    const refUrl = `https://api.github.com/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(
      branch
    )}`;

    const forceRefRes = await fetch(refUrl, {
      method: "PATCH",
      headers: {
        ...getHeaders(token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sha: rootCommitData.sha,
        force: true,
      }),
      cache: "no-store",
    });

    if (forceRefRes.ok) {
      revalidatePath("/dashboard");
      return { success: true as const };
    }

    // 3. Fallback if a GitHub ruleset blocks force pushes: commit on top of bootstrap commit
    if (bootstrapCommitSha) {
      const fallbackCommitRes = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/git/commits`,
        {
          method: "POST",
          headers: {
            ...getHeaders(token),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message,
            tree: treeData.sha,
            parents: [bootstrapCommitSha],
          }),
          cache: "no-store",
        }
      );

      if (fallbackCommitRes.ok) {
        const fallbackCommitData = await fallbackCommitRes.json();
        const fallbackRefRes = await fetch(refUrl, {
          method: "PATCH",
          headers: {
            ...getHeaders(token),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sha: fallbackCommitData.sha,
            force: false,
          }),
          cache: "no-store",
        });

        if (fallbackRefRes.ok) {
          revalidatePath("/dashboard");
          return { success: true as const };
        }
      }
    }

    const msg = await parseGitHubError(
      forceRefRes,
      "Failed to update branch reference."
    );
    return { error: msg };
  } catch (error: any) {
    return { error: error?.message || "Failed to finalize initial commit." };
  }
}

// ---------------------------------------------------------------------------
// Git API
// ---------------------------------------------------------------------------

export async function fetchBranches(owner: string, repo: string) {
  const session = getActiveSession();
  if (!session) throw new Error("No active session");

  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/branches`,
    { headers: getHeaders(session.token), cache: "no-store" }
  );
  if (res.status === 401) {
    markAccountForReauth(session.account.id);
    throw new Error("Session expired. Please re-authenticate.");
  }
  if (!res.ok) throw new Error("Failed to fetch branches");
  return res.json();
}

export async function getRepoTree(
  owner: string,
  repo: string,
  branch: string = "main"
) {
  const session = getActiveSession();
  if (!session) throw new Error("No active session");

  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(
      branch
    )}?recursive=1`,
    { headers: getHeaders(session.token), cache: "no-store" }
  );
  if (res.status === 401) {
    markAccountForReauth(session.account.id);
    throw new Error("Session expired. Please re-authenticate.");
  }
  if (!res.ok) throw new Error("Failed to fetch tree");
  const data = await res.json();
  return data.tree;
}

export async function getFileContent(
  owner: string,
  repo: string,
  path: string,
  branch: string = "main"
) {
  const session = getActiveSession();
  if (!session) throw new Error("No active session");

  const encodedPath = encodeRepoPath(path);
  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(
      branch
    )}`,
    { headers: getHeaders(session.token), cache: "no-store" }
  );
  if (res.status === 401) {
    markAccountForReauth(session.account.id);
    throw new Error("Session expired. Please re-authenticate.");
  }
  if (!res.ok) {
    const msg = await parseGitHubError(res, "Failed to fetch file content");
    throw new Error(msg);
  }
  return res.json();
}

export async function fetchCommitHistory(
  owner: string,
  repo: string,
  branch: string = "main"
) {
  const session = getActiveSession();
  if (!session) throw new Error("No active session");

  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(
      branch
    )}&per_page=15`,
    { headers: getHeaders(session.token), cache: "no-store" }
  );
  if (res.status === 401) {
    markAccountForReauth(session.account.id);
    throw new Error("Session expired. Please re-authenticate.");
  }
  if (!res.ok) throw new Error("Failed to fetch history");
  return res.json();
}

export async function updateRepo(
  owner: string,
  repo: string,
  data: { name?: string; description?: string; private?: boolean }
) {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      method: "PATCH",
      headers: getHeaders(session.token),
      body: JSON.stringify(data),
    });

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.message || "Failed to update repository");
    }

    const updatedRepo = await res.json();
    revalidatePath("/dashboard");
    return { success: true, repo: updatedRepo };
  } catch (error: any) {
    return { error: error.message || "Update failed" };
  }
}

// ---------------------------------------------------------------------------
// Multi-file commit
// ---------------------------------------------------------------------------

async function createBlob(
  token: string,
  owner: string,
  repo: string,
  content: string
) {
  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/git/blobs`,
    {
      method: "POST",
      headers: getHeaders(token),
      body: JSON.stringify({ content, encoding: "base64" }),
    }
  );
  if (!res.ok) throw new Error("Failed to create blob");
  const data = await res.json();
  return data.sha;
}

export async function commitMultipleFiles(
  owner: string,
  repo: string,
  branch: string,
  files: any[],
  customMessage?: string
) {
  const session = getActiveSession();
  if (!session) throw new Error("No active session");
  const token = session.token;
  const encodedBranch = encodeURIComponent(branch);

  try {
    let res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${encodedBranch}`,
      { headers: getHeaders(token), cache: "no-store" }
    );
    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      throw new Error("Session expired. Please re-authenticate.");
    }
    if (!res.ok) throw new Error("Failed to get branch ref");
    const refData = await res.json();
    const latestCommitSha = refData.object.sha;

    res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/commits/${latestCommitSha}`,
      { headers: getHeaders(token), cache: "no-store" }
    );
    const commitData = await res.json();
    const baseTreeSha = commitData.tree.sha;

    const treeItems = await Promise.all(
      files.map(async (file) => {
        if (file.isDelete) {
          return { path: file.path, mode: "100644", type: "blob", sha: null };
        } else {
          const blobSha = await createBlob(
            token,
            owner,
            repo,
            file.contentBase64
          );
          return { path: file.path, mode: "100644", type: "blob", sha: blobSha };
        }
      })
    );

    res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/trees`,
      {
        method: "POST",
        headers: getHeaders(token),
        body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems }),
      }
    );
    if (!res.ok) throw new Error("Failed to create tree");
    const newTreeData = await res.json();

    const trimmedCustom =
      typeof customMessage === "string" ? customMessage.trim() : "";
    const message =
      trimmedCustom ||
      (files.some((f) => f.isDelete)
        ? "Updates & Deletions via Repo Manager 🚀"
        : "Update via Repo Manager 🚀");

    res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/commits`,
      {
        method: "POST",
        headers: getHeaders(token),
        body: JSON.stringify({
          message,
          tree: newTreeData.sha,
          parents: [latestCommitSha],
        }),
      }
    );
    if (!res.ok) throw new Error("Failed to create commit");
    const newCommitData = await res.json();

    res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/refs/heads/${encodedBranch}`,
      {
        method: "PATCH",
        headers: getHeaders(token),
        body: JSON.stringify({ sha: newCommitData.sha }),
      }
    );
    if (!res.ok) throw new Error("Failed to update branch ref");

    revalidatePath("/dashboard");
    return { success: true };
  } catch (error: any) {
    return { error: error.message || "Commit failed" };
  }
}

export async function rollbackToCommit(
  owner: string,
  repo: string,
  branch: string,
  targetCommitSha: string
) {
  const session = getActiveSession();
  if (!session) throw new Error("No active session");
  const token = session.token;
  const encodedBranch = encodeURIComponent(branch);

  try {
    let res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${encodedBranch}`,
      { headers: getHeaders(token), cache: "no-store" }
    );
    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      throw new Error("Session expired. Please re-authenticate.");
    }
    if (!res.ok) throw new Error("Failed to get branch ref");
    const refData = await res.json();
    const latestBranchCommitSha = refData.object.sha;

    res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/commits/${targetCommitSha}`,
      { headers: getHeaders(token), cache: "no-store" }
    );
    if (!res.ok) throw new Error("Failed to get target commit");
    const targetCommitObj = await res.json();
    const oldTreeSha = targetCommitObj.tree.sha;

    const shortSha = targetCommitSha.substring(0, 7);
    const commitMessage = `Rollback to commit ${shortSha} via Repo Manager ⏪`;

    res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/commits`,
      {
        method: "POST",
        headers: getHeaders(token),
        body: JSON.stringify({
          message: commitMessage,
          tree: oldTreeSha,
          parents: [latestBranchCommitSha],
        }),
      }
    );
    if (!res.ok) throw new Error("Failed to create rollback commit");
    const newCommitData = await res.json();

    res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/git/refs/heads/${encodedBranch}`,
      {
        method: "PATCH",
        headers: getHeaders(token),
        body: JSON.stringify({ sha: newCommitData.sha }),
      }
    );
    if (!res.ok) throw new Error("Failed to update branch ref");

    revalidatePath("/dashboard");
    return { success: true };
  } catch (error: any) {
    return { error: error.message || "Rollback failed" };
  }
}
