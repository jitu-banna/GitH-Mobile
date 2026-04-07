import type { ParsedCommand } from "./types";

const VALUE_OPTIONS = new Set(["-m", "--message", "-d", "--depth"]);

/**
 * Splits a single line by unquoted `&&` or `;` operators.
 */
function splitChainedSegments(
  line: string
): Array<{ text: string; operator?: "&&" | ";" }> {
  const segments: Array<{ text: string; operator?: "&&" | ";" }> = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escape = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];

    if (escape) {
      current += ch;
      escape = false;
      continue;
    }

    if (ch === "\\" && quote !== "'") {
      current += ch;
      escape = true;
      continue;
    }

    if (quote) {
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }

    // Inline comment outside quotes (must be at start or preceded by whitespace)
    if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
      break;
    }

    if (ch === "&" && line[i + 1] === "&") {
      const trimmed = current.trim();
      if (trimmed) segments.push({ text: trimmed, operator: "&&" });
      current = "";
      i++;
      continue;
    }

    if (ch === ";") {
      const trimmed = current.trim();
      if (trimmed) segments.push({ text: trimmed, operator: ";" });
      current = "";
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) segments.push({ text: tail });

  return segments;
}

/**
 * Tokenizes a single shell command respecting single/double quotes and escapes.
 */
export function tokenizeCommand(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escape = false;
  let hasToken = false;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];

    if (escape) {
      current += ch;
      escape = false;
      hasToken = true;
      continue;
    }

    if (ch === "\\" && quote !== "'") {
      escape = true;
      hasToken = true;
      continue;
    }

    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }

  return tokens;
}

/**
 * Parses a single command segment into name, positional args, boolean flags, and value options.
 */
export function parseSingleCommand(
  segment: string,
  operator?: "&&" | ";"
): ParsedCommand | null {
  const tokens = tokenizeCommand(segment);
  if (tokens.length === 0) return null;

  const name = tokens[0].toLowerCase();
  const args: string[] = [];
  const flags = new Set<string>();
  const options: Record<string, string> = {};

  let stopFlags = false;

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];

    if (stopFlags) {
      args.push(tok);
      continue;
    }

    if (tok === "--") {
      stopFlags = true;
      continue;
    }

    if (VALUE_OPTIONS.has(tok)) {
      const next = tokens[i + 1];
      const key =
        tok === "-m" || tok === "--message"
          ? "m"
          : tok === "-d" || tok === "--depth"
          ? "d"
          : tok.replace(/^-+/, "");
      if (next !== undefined) {
        options[key] = next;
        i++;
      }
      continue;
    }

    if (tok.startsWith("--") && tok.length > 2) {
      const eqIdx = tok.indexOf("=");
      if (eqIdx !== -1) {
        const k = tok.slice(2, eqIdx).toLowerCase();
        const v = tok.slice(eqIdx + 1);
        options[k] = v;
      } else {
        flags.add(tok.slice(2).toLowerCase());
      }
      continue;
    }

    if (tok.startsWith("-") && tok.length > 1 && !/^-\d+$/.test(tok)) {
      const shortChars = tok.slice(1);
      for (let j = 0; j < shortChars.length; j++) {
        flags.add(shortChars[j].toLowerCase());
      }
      continue;
    }

    args.push(tok);
  }

  return {
    raw: segment,
    name,
    args,
    flags,
    options,
    operator,
  };
}

/**
 * Parses a multi-line script into an ordered list of ParsedCommands.
 */
export function parseScript(input: string): ParsedCommand[] {
  const result: ParsedCommand[] = [];
  const lines = input.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const segments = splitChainedSegments(trimmed);
    for (const seg of segments) {
      const parsed = parseSingleCommand(seg.text, seg.operator);
      if (parsed) result.push(parsed);
    }
  }

  return result;
}

export type AutocompleteContext = {
  command: string;
  token: string;
  prefixBeforeToken: string;
  isFirstToken: boolean;
  quoteChar: "'" | '"' | null;
};

/**
 * Extracts the active command & token at the end of the input for live autocomplete chips.
 */
export function getAutocompleteContext(input: string): AutocompleteContext {
  // Find the active line (last line in textarea)
  const lastNewline = input.lastIndexOf("\n");
  const basePrefix = lastNewline === -1 ? "" : input.slice(0, lastNewline + 1);
  const currentLine = lastNewline === -1 ? input : input.slice(lastNewline + 1);

  // Find the last unquoted && or ; on the current line
  let segStart = 0;
  let quote: "'" | '"' | null = null;
  let escape = false;

  for (let i = 0; i < currentLine.length; i++) {
    const ch = currentLine[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "&" && currentLine[i + 1] === "&") {
      segStart = i + 2;
      i++;
    } else if (ch === ";") {
      segStart = i + 1;
    }
  }

  const beforeSegment = basePrefix + currentLine.slice(0, segStart);
  const activeSegment = currentLine.slice(segStart);
  const leadingSpacesMatch = activeSegment.match(/^\s*/);
  const leadingSpaces = leadingSpacesMatch ? leadingSpacesMatch[0] : "";
  const segBody = activeSegment.slice(leadingSpaces.length);

  if (!segBody) {
    return {
      command: "",
      token: "",
      prefixBeforeToken: beforeSegment + leadingSpaces,
      isFirstToken: true,
      quoteChar: null,
    };
  }

  // Locate start of the last token in segBody
  let tokenStart = 0;
  let inQuote: "'" | '"' | null = null;
  let esc = false;
  let firstTokenEnd = -1;

  for (let i = 0; i < segBody.length; i++) {
    const ch = segBody[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === "\\" && inQuote !== "'") {
      esc = true;
      continue;
    }
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (firstTokenEnd === -1) firstTokenEnd = i;
      tokenStart = i + 1;
    }
  }

  const isFirstToken = firstTokenEnd === -1;
  const rawToken = segBody.slice(tokenStart);
  const prefixBeforeToken =
    beforeSegment + leadingSpaces + segBody.slice(0, tokenStart);

  const quoteChar: "'" | '"' | null =
    rawToken.startsWith('"') ? '"' : rawToken.startsWith("'") ? "'" : null;

  const cleanToken = quoteChar ? rawToken.slice(1) : rawToken;
  const command = isFirstToken
    ? cleanToken.toLowerCase()
    : segBody.slice(0, firstTokenEnd).trim().toLowerCase();

  return {
    command,
    token: cleanToken,
    prefixBeforeToken,
    isFirstToken,
    quoteChar,
  };
}
