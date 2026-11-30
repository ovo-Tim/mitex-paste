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

function tryParseDelimiters(t: string): DelimitedBody | undefined {
  for (const p of DELIMITER_PAIRS) {
    if (!t.startsWith(p.open) || !t.endsWith(p.close)) {
      continue;
    }
    const body = t.slice(p.open.length, t.length - p.close.length);
    if (!body.trim()) {
      continue;
    }
    // `$...$` whose body still contains `$` is not a single formula.
    if (p.open === "$" && body.includes("$")) {
      continue;
    }
    // Multi-line content in `\(...\)`/`$...$` is suspicious; treat as bare.
    if (p.mode === "inline" && /\n/.test(body.trim())) {
      continue;
    }
    return { body, mode: p.mode };
  }
  return undefined;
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

/** Clean generated math, without joining identifiers or altering literal content. */
function formatMathWhitespace(math: string): string {
  // Opaque tokens must not be reformatted. MiTeX's embedded #code/content
  // expressions end at a top-level semicolon; preserve them byte-for-byte.
  // If no terminator exists, conservatively preserve the remaining code.
  const tokens = math.split(/("(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*(?:\r?\n|$)|#)/g);
  let codeDepth: number | undefined;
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
      .replace(/ *([_^]) */g, "$1");
  }
  return result.trim();
}

function convertBody(body: string, convert: MathConverter): string | undefined {
  try {
    const out = formatMathWhitespace(convert(body));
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
  if (!trimmed || trimmed.length > 10_000) {
    return undefined;
  }

  let delimited = tryParseDelimiters(trimmed);
  let suffix = "";
  if (!delimited) {
    // Re-try with trailing punctuation stripped, e.g. "$x$.".
    const stripped = trimmed.replace(TRAILING_PUNCTUATION, "");
    if (stripped !== trimmed) {
      delimited = tryParseDelimiters(stripped);
      if (delimited) {
        suffix = trimmed.slice(stripped.length);
      }
    }
  }

  const insideMath = options.insideMath === true;

  if (delimited) {
    // Inside an existing math region, never inject extra `$`.
    const body = convertBody(delimited.body.trim(), convert);
    if (body === undefined) {
      return undefined;
    }
    if (insideMath) {
      return { insertText: body + suffix, title: "Insert as Typst math" };
    }
    const wrapped =
      delimited.mode === "display" ? `$ ${body} $` : `$${body}$`;
    return { insertText: wrapped + suffix, title: "Insert as Typst math" };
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
    return { insertText: body + suffix, title: "Insert as Typst math" };
  }
  return { insertText: `$${body}$`, title: "Insert as Typst math" };
}

/**
 * Whether `offset` (into `text`, the full document) lies inside a Typst
 * math region, determined by counting unescaped `$` before it.
 */
export function isInsideMathRegion(text: string, offset: number): boolean {
  let dollars = 0;
  for (let i = 0; i < offset; i++) {
    if (text[i] === "$" && (i === 0 || text[i - 1] !== "\\")) {
      dollars++;
    }
  }
  return dollars % 2 === 1;
}
