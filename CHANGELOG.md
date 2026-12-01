# Changelog

## 0.1.4

- Lower MiTeX's `aligned(...)` and `mitexunderbrace(...)` runtime helpers to
  native `display(...)` and `limits(underbrace(...))` expressions so aligned
  equations with annotated underbraces compile without MiTeX helper imports.
- Preserve alignment markers, row breaks, literal escapes, attachments, quoted
  text, and embedded Typst code while rewriting whole function calls.

## 0.1.3

- Track Typst math, embedded code, and content-block contexts instead of dollar
  parity. Pasting into `#footnote[...]` inside math now treats the footnote
  body as markup and retains delimiters around its own formulas.
- Support pasting an entire math expression containing a footnote: preserve
  the surrounding Typst structure and convert formulas within its content.
- Add nested-content conversion, context, and undo regression checks.

## 0.1.2

- Convert only delimited formulas in mixed prose instead of treating the whole
  clipboard as math. Preserve surrounding text, whitespace, and punctuation.
- Handle multiple formulas and escaped delimiters; leave the paste unchanged
  if delimiters are incomplete or any formula fails conversion.
- Make the first Ctrl/Cmd+Z after a converted paste restore the original
  clipboard text. The next undo restores the content before the paste,
  including replaced selections and multicursor pastes. Subsequent edits or
  cursor movement retain ordinary undo behavior.
- Cover mixed-text conversion and undo with conversion tests, extension-host
  integration checks, and packaged-extension GUI checks.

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
