# MiTeX Paste

Paste LaTeX equations into Typst files and get Typst math, automatically.

Powered by [MiTeX](https://github.com/mitex-rs/mitex), a LaTeX-to-Typst
converter compiled to WebAssembly and bundled with the extension — no
external tools or CLI installs are required.

## Features

- **Automatic conversion on paste.** While editing a Typst file, pasting
  text that looks like a LaTeX equation inserts the converted Typst math
  instead. The paste widget keeps the plain-text paste available, so you
  can always switch back with one click (or `Ctrl/Cmd+Z`).
- **Delimiter aware.**
  - `$...$` and `\(...\)` become inline Typst math `$...$`.
  - `$$...$$` and `\[...\]` become display Typst math `$ ... $`.
  - Trailing punctuation is preserved: `$x$.` pastes as `$x$.`.
- **Context aware.** Inside an existing Typst math region, converted
  content is inserted bare (no extra `$`); outside, bare LaTeX gets
  wrapped as inline math.
- **Manual fallback.** Run **Paste LaTeX as Typst Math** from the Command
  Palette or the editor context menu's *Paste as...* submenu to force a
  conversion.

## Examples

| Clipboard (LaTeX)               | Pasted (Typst)                  |
| ------------------------------- | ------------------------------- |
| `\frac{1}{2}`                   | `$frac(1, 2)$`                 |
| `$$\begin{pmatrix} a & b \\ c & d \end{pmatrix}$$` | `$ pmatrix(a zws, b zws; c zws, d) $` |
| `\int_{-\infty}^{\infty} e^{-x^2} dx` | `$integral_(- oo)^(oo) e^(- x^(2)) d x$` |

Redundant generated whitespace is cleaned up; spaces separating symbols
(e.g. `alpha beta`), text content, and display-math delimiters are preserved.
MiTeX-specific helper names such as `pmatrix`, `mitexsqrt`, and `textmath`
are retained and require their corresponding definitions in the Typst
document; the extension does not insert helper imports.

## Settings

| Setting             | Default | Description                                            |
| ------------------- | ------- | ------------------------------------------------------ |
| `mitexPaste.enabled` | `true`  | Automatically convert pasted LaTeX equations in Typst files. |

The manual command works regardless of this setting.

## Development

```bash
pnpm install
pnpm build        # bundle the extension into out/
pnpm test         # unit tests for the conversion logic
pnpm typecheck
node scripts/run-integration.mjs   # manual-command integration checks
pnpm package
pnpm e2e          # macOS: packaged extension + real Cmd+V (requires Tinymist)
```

- `wasm/` contains the MiTeX WASM engine, generated with
  `scripts/build-wasm.sh` from MiTeX revision `23ab8df`.
- `src/convert.ts` holds the pure conversion logic (delimiters,
  heuristics, wrapping) and is unit-testable outside VS Code.

Press `F5` in the repository to launch an Extension Development Host and
try pasting LaTeX into a `.typ` file.

## License

Apache-2.0. The bundled WASM engine is built from
[MiTeX](https://github.com/mitex-rs/mitex) (Apache-2.0).
