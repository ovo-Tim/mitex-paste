# Changelog

## 0.1.0

- Initial release.
- Automatic conversion of pasted LaTeX equations into Typst math in
  Typst files, powered by bundled MiTeX WASM (revision `23ab8df`).
- Delimiter mapping: `$...$`/`\(...\)` → inline math, `$$...$$`/`\[...\]`
  → display math; bare LaTeX wrapped as inline math outside math regions.
- Manual **Paste LaTeX as Typst Math** command.
- `mitexPaste.enabled` setting to turn automatic conversion off.
