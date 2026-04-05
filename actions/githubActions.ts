"use server";

import { getActiveSession, markAccountForReauth } from "@/lib/auth";
import {
  parseWorkflowDispatchYaml,
  type WorkflowInputDef,
} from "@/lib/workflowInputs";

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

export type WorkflowRunItem = {
  id: number;
  name: string;
  display_title: string;
  run_number: number;
  event: string;
  status: string;
  conclusion: string | null;
  head_branch: string | null;
  head_sha: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  actor?: {
    login: string;
    avatar_url: string;
  } | null;
};

export type WorkflowItem = {
  id: number;
  name: string;
  path: string;
  state: string;
  html_url: string;
};

export type ArtifactItem = {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
  created_at: string;
  expires_at: string;
};

export type WorkflowDispatchMeta = {
  supportsDispatch: boolean;
  inputs: WorkflowInputDef[];
  environments: string[];
  workflowName?: string;
};

// ---------------------------------------------------------------------------
// List Workflow Runs (Last 15)
// ---------------------------------------------------------------------------

export async function fetchWorkflowRuns(
  owner: string,
  repo: string,
  branch?: string
): Promise<
  | { success: true; runs: WorkflowRunItem[] }
  | { error: string }
> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const params = new URLSearchParams({ per_page: "15" });
    if (branch) params.set("branch", branch);

    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/runs?${params.toString()}`,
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
      return {
        error: await parseGitHubError(
          res,
          "Access denied or rate limit exceeded."
        ),
      };
    }
    if (!res.ok) {
      return {
        error: await parseGitHubError(res, "Failed to load workflow runs."),
      };
    }

    const data = await res.json();
    return {
      success: true,
      runs: Array.isArray(data.workflow_runs) ? data.workflow_runs : [],
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to load workflow runs." };
  }
}

// ---------------------------------------------------------------------------
// List Workflows
// ---------------------------------------------------------------------------

export async function fetchWorkflows(
  owner: string,
  repo: string
): Promise<
  | { success: true; workflows: WorkflowItem[] }
  | { error: string }
> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/workflows?per_page=50`,
      {
        headers: getHeaders(session.token),
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }
    if (!res.ok) {
      return {
        error: await parseGitHubError(res, "Failed to load workflows."),
      };
    }

    const data = await res.json();
    return {
      success: true,
      workflows: Array.isArray(data.workflows) ? data.workflows : [],
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to load workflows." };
  }
}

// ---------------------------------------------------------------------------
// Fetch & Parse Workflow YAML for workflow_dispatch Inputs
// ---------------------------------------------------------------------------

export async function fetchWorkflowDispatchMeta(
  owner: string,
  repo: string,
  workflowPath: string,
  ref: string
): Promise<({ success: true } & WorkflowDispatchMeta) | { error: string }> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const encodedPath = workflowPath
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");

    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(
        ref
      )}`,
      {
        headers: getHeaders(session.token),
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if (res.status === 404) {
      return {
        error: `Workflow file "${workflowPath}" was not found on branch "${ref}".`,
      };
    }

    if (!res.ok) {
      return {
        error: await parseGitHubError(res, "Failed to read workflow file."),
      };
    }

    const fileData = await res.json();
    if (typeof fileData?.content !== "string") {
      return { error: "Workflow file content is empty or unreadable." };
    }

    const yamlText = Buffer.from(
      fileData.content.replace(/\s/g, ""),
      "base64"
    ).toString("utf-8");

    let parsed;
    try {
      parsed = parseWorkflowDispatchYaml(yamlText);
    } catch (err: any) {
      return {
        error: `Invalid workflow YAML: ${err?.message || "Parse failed."}`,
      };
    }

    let environments: string[] = [];
    const hasEnvInput = parsed.inputs.some((i) => i.type === "environment");
    if (parsed.supportsDispatch && hasEnvInput) {
      try {
        const envRes = await fetch(
          `https://api.github.com/repos/${owner}/${repo}/environments?per_page=100`,
          {
            headers: getHeaders(session.token),
            cache: "no-store",
          }
        );
        if (envRes.ok) {
          const envData = await envRes.json();
          if (Array.isArray(envData?.environments)) {
            environments = envData.environments
              .map((e: any) => (typeof e?.name === "string" ? e.name : ""))
              .filter(Boolean);
          }
        }
      } catch {
        // Environments list is optional — user can still type freely
      }
    }

    return {
      success: true,
      supportsDispatch: parsed.supportsDispatch,
      inputs: parsed.inputs,
      environments,
      workflowName: parsed.workflowName,
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to load workflow configuration." };
  }
}

// ---------------------------------------------------------------------------
// Trigger Workflow Dispatch (Supports Branch & Custom Inputs)
// ---------------------------------------------------------------------------

export async function triggerWorkflow(
  owner: string,
  repo: string,
  workflowId: number,
  branch: string,
  inputs?: Record<string, string>
): Promise<{ success: true } | { error: string }> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const body: { ref: string; inputs?: Record<string, string> } = {
      ref: branch,
    };
    if (inputs && Object.keys(inputs).length > 0) {
      body.inputs = inputs;
    }

    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflowId}/dispatches`,
      {
        method: "POST",
        headers: {
          ...getHeaders(session.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if (res.status === 204 || res.ok) {
      return { success: true };
    }

    if (res.status === 403) {
      const msg = await parseGitHubError(
        res,
        "Permission denied. Make sure your PAT has the 'repo' and 'workflow' scopes."
      );
      return { error: msg };
    }

    if (res.status === 422) {
      const msg = await parseGitHubError(
        res,
        "This workflow cannot be triggered with the provided branch or inputs."
      );
      return { error: msg };
    }

    return {
      error: await parseGitHubError(res, "Failed to trigger workflow."),
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to trigger workflow." };
  }
}

// ---------------------------------------------------------------------------
// Cancel & Re-run Workflow Run
// ---------------------------------------------------------------------------

export async function cancelWorkflowRun(
  owner: string,
  repo: string,
  runId: number
): Promise<{ success: true } | { error: string }> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/cancel`,
      {
        method: "POST",
        headers: getHeaders(session.token),
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if (res.status === 202 || res.ok) {
      return { success: true };
    }

    return {
      error: await parseGitHubError(res, "Failed to cancel workflow run."),
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to cancel workflow run." };
  }
}

export async function rerunWorkflowRun(
  owner: string,
  repo: string,
  runId: number
): Promise<{ success: true } | { error: string }> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/rerun`,
      {
        method: "POST",
        headers: getHeaders(session.token),
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }

    if (res.status === 201 || res.ok) {
      return { success: true };
    }

    return {
      error: await parseGitHubError(res, "Failed to re-run workflow."),
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to re-run workflow." };
  }
}

// ---------------------------------------------------------------------------
// Artifacts List & Direct Signed Download URL
// ---------------------------------------------------------------------------

export async function fetchRunArtifacts(
  owner: string,
  repo: string,
  runId: number
): Promise<
  | { success: true; artifacts: ArtifactItem[] }
  | { error: string }
> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/runs/${runId}/artifacts?per_page=30`,
      {
        headers: getHeaders(session.token),
        cache: "no-store",
      }
    );

    if (res.status === 401) {
      markAccountForReauth(session.account.id);
      return { error: "Session expired. Please re-authenticate." };
    }
    if (!res.ok) {
      return {
        error: await parseGitHubError(res, "Failed to load artifacts."),
      };
    }

    const data = await res.json();
    return {
      success: true,
      artifacts: Array.isArray(data.artifacts) ? data.artifacts : [],
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to load artifacts." };
  }
}

/**
 * Resolves GitHub's 302 redirect to a short-lived signed download URL so the
 * browser downloads the artifact ZIP directly without proxying file bytes
 * through the Next.js server.
 */
export async function getArtifactDownloadUrl(
  owner: string,
  repo: string,
  artifactId: number
): Promise<{ success: true; url: string } | { error: string }> {
  const session = getActiveSession();
  if (!session) return { error: "Session expired. Please re-authenticate." };

  try {
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/artifacts/${artifactId}/zip`,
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

    if (res.status === 410) {
      return { error: "This artifact has expired and is no longer available." };
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get("location");
      if (location) {
        return { success: true, url: location };
      }
      return { error: "GitHub did not return a download link." };
    }

    return {
      error: await parseGitHubError(
        res,
        "Failed to get artifact download link."
      ),
    };
  } catch (error: any) {
    return { error: error?.message || "Failed to get artifact download link." };
  }
}
