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

// --- native helper compatibility ------------------------------------------

check(
  "aligned uses native display while preserving alignment and row breaks",
  convertPastedLatex(String.raw`\begin{aligned}a&=b\\c&=d\end{aligned}`, convert)?.insertText,
  String.raw`$display(a &= b \ c &= d)$`,
);
check(
  "underbrace preserves its lower-limit annotation without a runtime helper",
  convertPastedLatex(String.raw`\underbrace{x}_{\delta_{nm}}`, convert)?.insertText,
  "$limits(underbrace(x))_(delta_(n m))$",
);
check(
  "nested underbraces close before their own attachments and function arguments",
  convertPastedLatex(String.raw`\underbrace{\frac{a}{b}+\underbrace{c}_{d}}_{e}`, convert)?.insertText,
  "$limits(underbrace(frac(a, b)+ limits(underbrace(c))_(d)))_(e)$",
);
check(
  "unannotated underbrace keeps its native brace",
  convertPastedLatex(String.raw`\underbrace{x}`, convert)?.insertText,
  "$limits(underbrace(x))$",
);
check(
  "inside existing math aligned does not add dollar delimiters",
  convertPastedLatex(String.raw`\begin{aligned}a&=b\\c&=d\end{aligned}`, convert, { insideMath: true })?.insertText,
  String.raw`display(a &= b \ c &= d)`,
);

// --- prose and formula boundaries -----------------------------------------

const mixedText = String.raw`不同的 index 对应不同的 frequency，则 $\Delta\omega\neq0$。`;
check(
  "Chinese and English prose stays outside math without added spaces",
  convertPastedLatex(mixedText, convert)?.insertText,
  "不同的 index 对应不同的 frequency，则 $Delta omega != 0$。",
);
check(
  "manual conversion preserves mixed prose too",
  convertPastedLatex(mixedText, convert, { force: true })?.insertText,
  "不同的 index 对应不同的 frequency，则 $Delta omega != 0$。",
);
check(
  "multiple formulas do not capture the intervening prose",
  convertPastedLatex(String.raw`$\alpha$ and $\beta$`, convert)?.insertText,
  "$alpha$ and $beta$",
);
check(
  "surrounding whitespace is preserved byte for byte",
  convertPastedLatex(" \t正文  $\\alpha$\r\n结束\t ", convert)?.insertText,
  " \t正文  $alpha$\r\n结束\t ",
);
check(
  "mixed delimiter styles and display newlines preserve prose",
  convertPastedLatex(String.raw`先 \(\alpha\)，再 \[\beta\]，最后 $$\gamma$$。`, convert)?.insertText,
  "先 $alpha$，再 $ beta $，最后 $ gamma $。",
);
check(
  "multiline display body is converted independently",
  convertPastedLatex("before\\[\n\\alpha\n\\]after", convert)?.insertText,
  "before$ alpha $after",
);
check(
  "escaped dollars outside formulas remain literal",
  convertPastedLatex(String.raw`price \$5, $\alpha$`, convert)?.insertText,
  String.raw`price \$5, $alpha$`,
);
check(
  "escaped dollars inside formulas do not close them",
  convertPastedLatex(String.raw`cost $a\$b$ today`, convert)?.insertText,
  "cost $a dollar b$ today",
);
check(
  "even backslashes do not escape the next dollar",
  convertPastedLatex(String.raw`line \\$\alpha$`, convert)?.insertText,
  String.raw`line \\$alpha$`,
);
check(
  "unclosed formula does not send prose to MiTeX",
  convertPastedLatex(String.raw`text $\alpha`, convert),
  undefined,
);
check(
  "unclosed later formula prevents partial conversion",
  convertPastedLatex(String.raw`$\alpha$ text $\beta`, convert),
  undefined,
);
check(
  "unsupported later formula leaves the whole paste untouched",
  convertPastedLatex(String.raw`$\alpha$ and $\unsupported$`, (latex) => {
    if (latex.includes("unsupported")) throw new Error("unsupported formula");
    return convert(latex);
  }),
  undefined,
);
check(
  "inline multiline delimiters do not become one bare equation",
  convertPastedLatex("text $\\alpha\n\\beta$", convert),
  undefined,
);
check(
  "mixed prose is not inserted bare into an existing math region",
  convertPastedLatex(mixedText, convert, { insideMath: true }),
  undefined,
);
check(
  "fenced code is not converted as mixed prose",
  convertPastedLatex("```latex\n$\\alpha$\n```", convert),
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

const footnotePaste = "$\n 123 #footnote[\n  " + mixedText + "\n ]\n$";
const footnoteConverted = "$\n 123 #footnote[\n  不同的 index 对应不同的 frequency，则 $Delta omega != 0$。\n ]\n$";
check(
  "whole Typst math with a footnote preserves its shell and converts inner LaTeX",
  convertPastedLatex(footnotePaste, convert)?.insertText,
  footnoteConverted,
);
check(
  "several embedded content blocks keep their own formula boundaries",
  convertPastedLatex(String.raw`$123 #footnote[one $\alpha$] + #text[two $\beta$]$`, convert)?.insertText,
  "$123 #footnote[one $alpha$] + #text[two $beta$]$",
);
check(
  "Typst-only math with embedded code is not sent to MiTeX",
  convertPastedLatex("$123 #footnote[plain text]$", convert),
  undefined,
);
check(
  "unclosed embedded content leaves the entire paste unchanged",
  convertPastedLatex(String.raw`$123 #footnote[$\alpha$`, convert),
  undefined,
);
check(
  "raw and commented formulas are preserved around real formulas",
  convertPastedLatex("`$\\alpha$` /* $\\beta$ */ $\\gamma$", convert)?.insertText,
  "`$\\alpha$` /* $\\beta$ */ $gamma$",
);
for (const [name, marked, expected] of [
  ["footnote body re-enters markup", "$ 123 #footnote[|] $", false],
  ["formula inside footnote re-enters math", "$123 #footnote[text $x |$]$", true],
  ["closing nested formula returns to footnote markup", "$123 #footnote[text $x$ |]$", false],
  ["closing footnote returns to outer math", "$123 #footnote[text] + |$", true],
  ["ordinary square brackets in math remain math", "$[x + |]$", true],
  ["nested markup brackets remain markup", "$#footnote[outer [inner |]]$", false],
  ["content argument in function parentheses is markup", "$#footnote([text |])$", false],
  ["nested function content is markup", "$#footnote[#text[inner |]]$", false],
  ["quoted dollars in code arguments do not change math mode", '$#text("$")[text] + |$', true],
  ["brackets inside code strings do not open content", '$#text("[ ] $")[|]$', false],
  ["nested comments ignore dollars and brackets", "$/* $ [ /* $ */ ] */ x |$", true],
  ["raw text dollars do not change outer markup", "`$` text |", false],
  ["escaped backslash does not escape following dollar", String.raw`\\$x |$`, true],
] as const) {
  const offset = marked.indexOf("|");
  const document = marked.slice(0, offset) + marked.slice(offset + 1);
  check(name, isInsideMathRegion(document, offset), expected);
}
const footnoteContext = "$\n 123 #footnote[\n  \n ]\n$";
const footnoteOffset = footnoteContext.indexOf("\n  \n") + 3;
check(
  "pasting prose in an existing math footnote converts only its own formula",
  convertPastedLatex(mixedText, convert, {
    insideMath: isInsideMathRegion(footnoteContext, footnoteOffset),
  })?.insertText,
  "不同的 index 对应不同的 frequency，则 $Delta omega != 0$。",
);
check(
  "bare LaTeX in an existing math footnote receives its own delimiters",
  convertPastedLatex(String.raw`\alpha`, convert, {
    insideMath: isInsideMathRegion(footnoteContext, footnoteOffset),
  })?.insertText,
  "$alpha$",
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
