# Changelog

## 0.1.1

- Fix automatic paste conversion failing because clipboard data was read as
  a function instead of through `DataTransferItem.asString()`.
- Clean redundant MiTeX whitespace around parentheses, argument separators,
  subscripts and superscripts. Preserve symbol boundaries, quoted text,
  escapes, embedded Typst content, and display-math delimiters.
- Add a packaged-extension GUI regression check using actual Cmd+V.

## 0.1.0

- Initial release.
- Automatic conversion of pasted LaTeX equations into Typst math in
  Typst files, powered by bundled MiTeX WASM (revision `23ab8df`).
- Delimiter mapping: `$...$`/`\(...\)` → inline math, `$$...$$`/`\[...\]`
  → display math; bare LaTeX wrapped as inline math outside math regions.
- Manual **Paste LaTeX as Typst Math** command.
- `mitexPaste.enabled` setting to turn automatic conversion off.
