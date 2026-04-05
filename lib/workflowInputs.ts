import { parse as parseYaml } from "yaml";

export type WorkflowInputType =
  | "string"
  | "boolean"
  | "choice"
  | "number"
  | "environment";

export type WorkflowInputDef = {
  name: string;
  description?: string;
  required: boolean;
  type: WorkflowInputType;
  defaultValue: string;
  options?: string[];
};

export type ParsedWorkflowDispatch = {
  supportsDispatch: boolean;
  inputs: WorkflowInputDef[];
  workflowName?: string;
};

const VALID_TYPES = new Set<WorkflowInputType>([
  "string",
  "boolean",
  "choice",
  "number",
  "environment",
]);

function normalizeType(rawType: unknown, hasOptions: boolean): WorkflowInputType {
  if (typeof rawType === "string") {
    const lower = rawType.trim().toLowerCase() as WorkflowInputType;
    if (VALID_TYPES.has(lower)) return lower;
  }
  return hasOptions ? "choice" : "string";
}

function normalizeDefault(type: WorkflowInputType, rawDefault: unknown): string {
  if (type === "boolean") {
    if (typeof rawDefault === "boolean") return rawDefault ? "true" : "false";
    if (typeof rawDefault === "string") {
      return rawDefault.trim().toLowerCase() === "true" ? "true" : "false";
    }
    return "false";
  }

  if (rawDefault === undefined || rawDefault === null) {
    return "";
  }
  return String(rawDefault);
}

export function parseWorkflowDispatchYaml(yamlText: string): ParsedWorkflowDispatch {
  const doc = parseYaml(yamlText);
  if (!doc || typeof doc !== "object") {
    return { supportsDispatch: false, inputs: [] };
  }

  const workflowName =
    typeof doc.name === "string" && doc.name.trim() ? doc.name.trim() : undefined;

  const onSection = (doc as Record<string, unknown>).on ?? (doc as Record<string, unknown>).true;

  if (!onSection) {
    return { supportsDispatch: false, inputs: [], workflowName };
  }

  if (typeof onSection === "string") {
    return {
      supportsDispatch: onSection.trim() === "workflow_dispatch",
      inputs: [],
      workflowName,
    };
  }

  if (Array.isArray(onSection)) {
    const hasDispatch = onSection.some(
      (ev) => typeof ev === "string" && ev.trim() === "workflow_dispatch"
    );
    return { supportsDispatch: hasDispatch, inputs: [], workflowName };
  }

  if (typeof onSection === "object") {
    const onObj = onSection as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(onObj, "workflow_dispatch")) {
      return { supportsDispatch: false, inputs: [], workflowName };
    }

    const dispatchCfg = onObj.workflow_dispatch;
    if (!dispatchCfg || typeof dispatchCfg !== "object") {
      return { supportsDispatch: true, inputs: [], workflowName };
    }

    const rawInputs = (dispatchCfg as Record<string, unknown>).inputs;
    if (!rawInputs || typeof rawInputs !== "object" || Array.isArray(rawInputs)) {
      return { supportsDispatch: true, inputs: [], workflowName };
    }

    const inputs: WorkflowInputDef[] = [];
    for (const [name, rawDef] of Object.entries(rawInputs as Record<string, unknown>)) {
      const def =
        rawDef && typeof rawDef === "object"
          ? (rawDef as Record<string, unknown>)
          : {};

      const options = Array.isArray(def.options)
        ? def.options
            .filter((o) => o !== null && o !== undefined)
            .map((o) => String(o))
        : undefined;

      const type = normalizeType(def.type, Boolean(options && options.length > 0));
      const description =
        typeof def.description === "string" && def.description.trim()
          ? def.description.trim()
          : undefined;
      const required = Boolean(def.required);
      const defaultValue = normalizeDefault(type, def.default);

      inputs.push({
        name,
        description,
        required,
        type,
        defaultValue,
        options,
      });
    }

    return { supportsDispatch: true, inputs, workflowName };
  }

  return { supportsDispatch: false, inputs: [], workflowName };
}

export function getInitialInputValues(
  inputs: WorkflowInputDef[]
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const inp of inputs) {
    values[inp.name] = inp.defaultValue;
  }
  return values;
}

export function validateWorkflowInputs(
  inputs: WorkflowInputDef[],
  values: Record<string, string>
): Record<string, string> {
  const errors: Record<string, string> = {};

  for (const inp of inputs) {
    const raw = values[inp.name] ?? "";
    const trimmed = raw.trim();

    if (inp.type === "boolean") {
      continue;
    }

    if (inp.required && trimmed.length === 0) {
      errors[inp.name] = "This field is required.";
      continue;
    }

    if (trimmed.length === 0) {
      continue;
    }

    if (inp.type === "number" && Number.isNaN(Number(trimmed))) {
      errors[inp.name] = "Please enter a valid number.";
    } else if (
      inp.type === "choice" &&
      inp.options &&
      inp.options.length > 0 &&
      !inp.options.includes(raw)
    ) {
      errors[inp.name] = "Please select a valid option.";
    }
  }

  return errors;
}

export function buildDispatchInputsPayload(
  inputs: WorkflowInputDef[],
  values: Record<string, string>
): Record<string, string> {
  const payload: Record<string, string> = {};

  for (const inp of inputs) {
    const raw = values[inp.name] ?? "";

    if (inp.type === "boolean") {
      payload[inp.name] = raw === "true" ? "true" : "false";
      continue;
    }

    if (inp.type === "choice") {
      if (raw.length > 0) {
        payload[inp.name] = raw;
      }
      continue;
    }

    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      payload[inp.name] = trimmed;
    }
  }

  return payload;
}

const MULTILINE_HINT_RE =
  /(urls?|links?|list|lines?|newline|body|message|notes?|json|paths?|files?|args?|script|text|items?|payload)/i;

export function shouldUseMultilineInput(
  input: WorkflowInputDef,
  currentValue: string
): boolean {
  if (input.type !== "string") return false;
  if (currentValue.includes("\n") || currentValue.length > 60) return true;
  return (
    MULTILINE_HINT_RE.test(input.name) ||
    MULTILINE_HINT_RE.test(input.description || "")
  );
}

const STORAGE_PREFIX = "gith_wf_inputs_v1:";

function getStorageKey(owner: string, repo: string, workflowId: number): string {
  return `${STORAGE_PREFIX}${owner}/${repo}/${workflowId}`;
}

export function loadLastWorkflowInputs(
  owner: string,
  repo: string,
  workflowId: number
): Record<string, string> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(getStorageKey(owner, repo, workflowId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") result[k] = v;
    }
    return Object.keys(result).length > 0 ? result : null;
  } catch {
    return null;
  }
}

export function saveLastWorkflowInputs(
  owner: string,
  repo: string,
  workflowId: number,
  values: Record<string, string>
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      getStorageKey(owner, repo, workflowId),
      JSON.stringify(values)
    );
  } catch {
    // Ignore quota or private-mode errors
  }
}
