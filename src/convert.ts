/**
 * Pure conversion logic for turning pasted LaTeX text into Typst math.
 *
 * Kept free of `vscode` imports so it can be unit-tested in plain Node.
 */

export interface PasteConversion {
  /** Text inserted at the paste location. */
  insertText: string;
  /** Label shown in the paste widget. */
  title: string;
}

/** Converts a LaTeX math body (without delimiters) into Typst math. */
export type MathConverter = (latex: string) => string;

export interface ConvertOptions {
  /**
   * Convert even when the bare text fails the "looks like LaTeX math"
   * heuristic. Delimiter-wrapped text is always converted.
   */
  force?: boolean;
  /**
   * Whether the paste location sits inside a Typst math region (`$ ... $`).
   * Inside math, content is inserted bare; outside, bare converted content
   * is wrapped in `$...$`.
   */
  insideMath?: boolean;
}

interface DelimitedBody {
  start: number;
  end: number;
  body: string;
  mode: "inline" | "display";
}

const DELIMITER_PAIRS: ReadonlyArray<{
  open: string;
  close: string;
  mode: "inline" | "display";
}> = [
  { open: "$$", close: "$$", mode: "display" },
  { open: "\\[", close: "\\]", mode: "display" },
  { open: "\\(", close: "\\)", mode: "inline" },
  { open: "$", close: "$", mode: "inline" },
];

const TRAILING_PUNCTUATION = /[.,;:!?、。,;!?]+$/;

type TypstFrame =
  | { kind: "markup"; close?: "]" }
  | { kind: "code"; close?: ")" | "}" }
  | { kind: "math"; close: string; start: number; bodyStart: number;
      mode: "inline" | "display"; embeddedCode: boolean };

/**
 * Track lexical modes, not dollar parity: a code expression's content block
 * re-enters markup even when its caller is math. Collect only leaf formulas;
 * a Typst math container with #code is preserved rather than passed to MiTeX.
 */
function scanTypstContexts(text: string, limit: number, collectBodies: boolean) {
  const frames: TypstFrame[] = [{ kind: "markup" }];
  const bodies: DelimitedBody[] | undefined = collectBodies ? [] : undefined;
  let hasMath = false;
  let valid = true;
  let opaque = false;
  let i = 0;
  while (i < limit) {
    const frame = frames[frames.length - 1];
    const char = text[i];
    if (text.startsWith("//", i)) {
      const end = text.indexOf("\n", i + 2);
      opaque = end < 0 || end >= limit;
      i = opaque ? limit : end;
      continue;
    }
    if (text.startsWith("/*", i)) {
      let depth = 1;
      i += 2;
      while (i < limit && depth) {
        if (text.startsWith("/*", i)) { depth++; i += 2; }
        else if (text.startsWith("*/", i)) { depth--; i += 2; }
        else i++;
      }
      opaque = depth !== 0;
      continue;
    }
    if ((char === '"' && frame.kind !== "markup") || char === "`") {
      let fenceEnd = i + 1;
      if (char === "`") while (text[fenceEnd] === "`") fenceEnd++;
      const fence = text.slice(i, fenceEnd);
      i = fenceEnd;
      while (i < limit && !text.startsWith(fence, i)) {
        i += char === '"' && text[i] === "\\" ? 2 : 1;
      }
      opaque = i >= limit;
      if (!opaque) i += fence.length;
      continue;
    }
    if (frame.kind === "math" && text.startsWith(frame.close, i)) {
      const end = i + frame.close.length;
      if (bodies && !frame.embeddedCode) {
        const body = text.slice(frame.bodyStart, i);
        if (!body.trim() || (frame.mode === "inline" && /[\r\n]/.test(body.trim()))) valid = false;
        bodies.push({ start: frame.start, end, body, mode: frame.mode });
      }
      frames.pop();
      i = end;
      continue;
    }
    if (char === "\\" && frame.kind !== "code" &&
      !(frame.kind === "markup" && (text.startsWith("\\(", i) || text.startsWith("\\[", i)))) {
      i += 2;
      continue;
    }
    if (frame.kind === "code") {
      if (char === "[") {
        frames.push({ kind: "markup", close: "]" });
      } else if (char === "(" || char === "{") {
        frames.push({ kind: "code", close: char === "(" ? ")" : "}" });
      } else if (frame.close && char === frame.close) {
        frames.pop();
      } else if (char === "$" && frame.close) {
        frames.push({ kind: "math", close: "$", start: i, bodyStart: i + 1,
          mode: "inline", embeddedCode: false });
        hasMath = true;
      } else if (!frame.close && !/[\p{L}\p{N}_.-]/u.test(char)) {
        // The implicit #identifier expression ends before whitespace or
        // punctuation. Leave that character for the enclosing lexical mode.
        frames.pop();
        continue;
      }
      i++;
      continue;
    }
    if (char === "#" && /[\p{L}_([{]/u.test(text[i + 1] ?? "")) {
      if (frame.kind === "math") frame.embeddedCode = true;
      frames.push({ kind: "code" });
      i++;
      continue;
    }
    if (frame.kind === "markup") {
      if (char === "[") {
        frames.push({ kind: "markup", close: "]" });
        i++;
        continue;
      }
      if (char === "]" && frame.close) {
        frames.pop();
        i++;
        continue;
      }
      let pair: (typeof DELIMITER_PAIRS)[number] | undefined;
      if (char === "$" || char === "\\") {
        for (const candidate of DELIMITER_PAIRS) {
          if (text.startsWith(candidate.open, i)) { pair = candidate; break; }
        }
      }
      if (pair) {
        frames.push({ kind: "math", close: pair.close, start: i,
          bodyStart: i + pair.open.length, mode: pair.mode, embeddedCode: false });
        hasMath = true;
        i += pair.open.length;
        continue;
      }
    }
    i++;
  }
  // A trailing #identifier needs no explicit delimiter to be complete.
  while (frames.length > 1 && frames[frames.length - 1].kind === "code" &&
    frames[frames.length - 1].close === undefined) frames.pop();
  return {
    bodies,
    hasMath,
    complete: valid && !opaque && frames.length === 1,
    insideMath: !opaque && frames[frames.length - 1].kind === "math",
  };
}

/** True when the text carries a signal we can recognize as LaTeX math. */
export function hasLatexSignal(t: string): boolean {
  // A backslash command such as \frac, \alpha, \begin{...}.
  if (/\\[a-zA-Z]+/.test(t)) {
    return true;
  }
  // Sub/superscript groups without commands, e.g. `x_{i}` or `a^{2}`.
  if (/[\^_]\{/.test(t)) {
    return true;
  }
  return false;
}

/**
 * Conservative gate for auto-converting bare (undelimited) text.
 * False positives fall back to the normal paste widget entry anyway,
 * but we try hard to avoid bothering plain prose, code, paths and URLs.
 */
export function looksLikeLatexMath(t: string): boolean {
  if (/[`]{3}/.test(t)) {
    return false; // markdown code block
  }
  if (/^\s*(https?|ftp|file):\/\//.test(t) || /^[a-zA-Z]:\\/.test(t) || /^\\\\/.test(t)) {
    return false; // URL or windows path
  }
  // Typst script or content that already looks like Typst/other code.
  if (/(^|\n)\s*#(let|set|import|show|func|for|if|while|return|context|assert|repr)\b/.test(t)) {
    return false;
  }
  return hasLatexSignal(t);
}

/** Format generated math and lower supported MiTeX helpers to native Typst. */
function formatGeneratedMath(math: string): string {
  // Opaque tokens must not be reformatted. MiTeX's embedded #code/content
  // expressions end at a top-level semicolon; preserve them byte-for-byte.
  // If no terminator exists, conservatively preserve the remaining code.
  const tokens = math.split(/("(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*(?:\r?\n|$)|#)/g);
  let codeDepth: number | undefined;
  const closers: string[] = [];
  let result = "";
  for (let index = 0; index < tokens.length; index++) {
    let token = tokens[index];
    if (index % 2) {
      result += token;
      if (token === "#" && codeDepth === undefined) codeDepth = 0;
      continue;
    }
    if (codeDepth !== undefined) {
      let end = 0;
      for (; end < token.length; end++) {
        const char = token[end];
        if ("([{".includes(char)) codeDepth++;
        else if (")]}".includes(char)) codeDepth--;
        else if (char === ";" && codeDepth === 0) {
          codeDepth = undefined;
          end++;
          break;
        }
      }
      result += token.slice(0, end);
      token = token.slice(end);
    }
    result += token
      .replace(/\s+/g, " ")
      .replace(/\( +/g, "(")
      .replace(/ +([),;])/g, "$1")
      .replace(/([,;]) */g, "$1 ")
      .replace(/ *([_^]) */g, "$1")
      .replace(/([A-Za-z_][A-Za-z0-9_.]*)( *)\(|([()])/g,
        (match: string, name: string | undefined, space: string | undefined, paren: string | undefined) => {
          if (paren === ")") return closers.pop() ?? ")";
          // Match whole call names only. Literals, escapes, and embedded #code
          // are opaque above; spaced juxtaposition must not become a call.
          if (name === "mitexunderbrace" && space === "") {
            closers.push("))");
            return "limits(underbrace(";
          }
          closers.push(")");
          return name === "aligned" && space === "" ? "display(" : match;
        });
  }
  return result.trim();
}

function convertBody(body: string, convert: MathConverter): string | undefined {
  try {
    const out = formatGeneratedMath(convert(body));
    return out || undefined;
  } catch {
    // Unsupported LaTeX: let the standard paste go through unchanged.
    return undefined;
  }
}

/**
 * Converts clipboard text to a Typst math insertion, or returns undefined
 * when the text should be pasted as-is.
 */
export function convertPastedLatex(
  text: string,
  convert: MathConverter,
  options: ConvertOptions = {},
): PasteConversion | undefined {
  if (!text) {
    return undefined;
  }
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 10_000 || trimmed.includes("```")) {
    return undefined;
  }

  const scanned = scanTypstContexts(text, text.length, true);
  const delimited = scanned.bodies!;
  if (!scanned.complete || (scanned.hasMath && !delimited.length)) return undefined;
  const insideMath = options.insideMath === true;

  if (delimited.length) {
    // Removing delimiters is safe inside math only for a single formula,
    // optionally followed by punctuation, not prose or multiple formulas.
    if (insideMath && (delimited.length !== 1 ||
      text.slice(0, delimited[0].start).trim() ||
      text.slice(delimited[0].end).trim().replace(TRAILING_PUNCTUATION, ""))) {
      return undefined;
    }
    let insertText = "";
    let offset = 0;
    for (const span of delimited) {
      const body = convertBody(span.body.trim(), convert);
      if (body === undefined) return undefined;
      insertText += text.slice(offset, span.start);
      insertText += insideMath ? body :
        span.mode === "display" ? `$ ${body} $` : `$${body}$`;
      offset = span.end;
    }
    insertText += text.slice(offset);
    return { insertText, title: "Insert as Typst math" };
  }

  // Bare content: only auto-convert when it smells like LaTeX math.
  const gate = options.force ? hasLatexSignal : looksLikeLatexMath;
  if (!gate(trimmed)) {
    return undefined;
  }
  const body = convertBody(trimmed, convert);
  if (body === undefined) {
    return undefined;
  }
  if (insideMath) {
    return { insertText: body, title: "Insert as Typst math" };
  }
  return { insertText: `$${body}$`, title: "Insert as Typst math" };
}

/** Whether the paste location is math rather than an embedded content block. */
export function isInsideMathRegion(text: string, offset: number): boolean {
  return scanTypstContexts(text, Math.min(offset, text.length), false).insideMath;
}
