import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import init, { convert_math } from "../wasm/mitex_wasm.js";
import {
  convertPastedLatex,
  isInsideMathRegion,
  looksLikeLatexMath,
} from "../src/convert";

await init(
  readFileSync(fileURLToPath(new URL("../wasm/mitex_wasm_bg.wasm", import.meta.url))),
);

const convert = (latex: string) => convert_math(latex, new Uint8Array(0));

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown): void {
  try {
    assert.deepEqual(actual, expected);
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${name}\n  ${error}`);
  }
}

// --- heuristic gate -------------------------------------------------------

check("plain prose is not latex", looksLikeLatexMath("hello world"), false);
check("typst script is not latex", looksLikeLatexMath("#let x = 1"), false);
check("url is not latex", looksLikeLatexMath("https://example.com/a"), false);
check(
  "windows path is not latex",
  looksLikeLatexMath("C:\\Users\\Tim\\docs"),
  false,
);
check("backslash command is latex", looksLikeLatexMath("\\frac{1}{2}"), true);
check("subscript group is latex", looksLikeLatexMath("x_{i}"), true);
check(
  "plain typst math stays untouched",
  looksLikeLatexMath("x^2 + y^2"),
  false,
);

// --- delimiter handling ---------------------------------------------------

check(
  "inline $...$ converts to typst inline math",
  convertPastedLatex("$\\frac{1}{2}$", convert)?.insertText,
  "$frac(1, 2)$",
);
check(
  "display $$...$$ converts to typst display math",
  convertPastedLatex("$$\\frac{1}{2}$$", convert)?.insertText,
  "$ frac(1, 2) $",
);
check(
  "display \\[...\\] converts to typst display math",
  convertPastedLatex("\\[\\alpha\\]", convert)?.insertText,
  "$ alpha $",
);
check(
  "\\(...\\) converts to inline math",
  convertPastedLatex("\\(x^2\\)", convert)?.insertText,
  "$x^(2)$",
);
check(
  "trailing punctuation is preserved",
  convertPastedLatex("$\\alpha$.", convert)?.insertText,
  "$alpha$.",
);
check(
  "bare latex outside math gets wrapped",
  convertPastedLatex("\\alpha", convert)?.insertText,
  "$alpha$",
);
check(
  "bare latex inside math stays bare",
  convertPastedLatex("\\alpha", convert, { insideMath: true })?.insertText,
  "alpha",
);
check(
  "delimited latex inside math drops its delimiters",
  convertPastedLatex("$\\alpha$", convert, { insideMath: true })?.insertText,
  "alpha",
);
check(
  "text without latex signal is left alone",
  convertPastedLatex("hello world", convert),
  undefined,
);
check(
  "force converts anything with a latex signal",
  convertPastedLatex("\\frac{1}{2}", convert, { force: true })?.insertText,
  "$frac(1, 2)$",
);
check(
  "force still refuses plain prose",
  convertPastedLatex("hello world", convert, { force: true }),
  undefined,
);
check(
  "environment paste converts",
  convertPastedLatex(
    "$$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$$",
    convert,
  )?.insertText,
  "$ pmatrix(a zws, b zws; c zws, d) $",
);
check(
  "empty clipboard is ignored",
  convertPastedLatex("   ", convert),
  undefined,
);

// --- whitespace normalization ---------------------------------------------

check(
  "cleans attachments and function arguments without merging names",
  convertPastedLatex(String.raw`\lim_{x\to0}\frac{\sin x}{x}=1`, convert)?.insertText,
  "$lim_(x -> 0)frac(sin x, x)= 1$",
);
check(
  "separate named symbols stay separate",
  convertPastedLatex(String.raw`\alpha\beta`, convert)?.insertText,
  "$alpha beta$",
);
check(
  "embedded content keeps spaces and nested semicolons",
  convertPastedLatex(String.raw`\text{hello [a; b]  world}+\frac{1}{2}`, convert)?.insertText,
  String.raw`$#textmath[hello \[a\; b\]  world];+ frac(1, 2)$`,
);
check(
  "quoted text is not reformatted",
  convertPastedLatex("\\alpha", () => 'frac( "a  (b, c) _ d",2 )')?.insertText,
  '$frac("a  (b, c) _ d", 2)$',
);
check(
  "spacing before parentheses does not become a function call",
  convertPastedLatex("\\alpha", () => "alpha  ( x )")?.insertText,
  "$alpha (x)$",
);
check(
  "escaped attachment characters remain literal",
  convertPastedLatex(String.raw`$a\_ b$`, convert)?.insertText,
  String.raw`$a \_ b$`,
);

// --- math region detection -------------------------------------------------

check("inside math region", isInsideMathRegion("a $ x + ", 6), true);
check("outside math region", isInsideMathRegion("a $ x $ b", 9), false);
check(
  "escaped dollar does not open math",
  isInsideMathRegion("a \\$ x ", 7),
  false,
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
