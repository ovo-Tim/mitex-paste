import * as assert from "node:assert";
import * as vscode from "vscode";

async function pasteAt(
  editor: vscode.TextEditor,
  position: vscode.Position,
  clipboard: string,
): Promise<void> {
  editor.selection = new vscode.Selection(position, position);
  await vscode.env.clipboard.writeText(clipboard);
  await vscode.commands.executeCommand("mitexPaste.pasteAsTypstMath");
}

async function startNewLine(editor: vscode.TextEditor): Promise<vscode.Position> {
  const doc = editor.document;
  const lastLine = doc.lineAt(doc.lineCount - 1);
  await editor.edit((builder) => builder.insert(lastLine.range.end, "\n"));
  return new vscode.Position(doc.lineCount - 1, 0);
}

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension("tim.mitex-paste");
  assert.ok(extension, "extension tim.mitex-paste is not present");
  await extension.activate();

  const doc = await vscode.workspace.openTextDocument({
    language: "typst",
    content: "",
  });
  const editor = await vscode.window.showTextDocument(doc);

  // Bare LaTeX outside math: wrapped as inline typst math.
  await pasteAt(editor, new vscode.Position(0, 0), "\\frac{1}{2}");
  assert.equal(doc.lineAt(0).text, "$frac(1, 2)$");

  // Delimited inline LaTeX: delimiters mapped to typst inline math.
  await pasteAt(editor, await startNewLine(editor), "\\(x^2\\)");
  assert.equal(doc.lineAt(1).text, "$x^(2)$");

  // Bare LaTeX inside a math region: inserted without `$`.
  const mathLine = await startNewLine(editor);
  await editor.edit((builder) =>
    builder.insert(mathLine, "$  $"),
  );
  await pasteAt(editor, mathLine.translate(0, 2), "\\alpha");
  assert.equal(doc.lineAt(2).text, "$ alpha $");

  // Plain prose is refused by the manual command.
  await pasteAt(editor, await startNewLine(editor), "hello world");
  assert.equal(doc.lineAt(3).text, "");

  // Note: the Cmd+V paste-widget path itself cannot be triggered from the
  // extension API (executeCommand("editor.action.clipboardPasteAction")
  // bypasses paste providers). It is covered end-to-end by
  // scripts/e2e-paste.mjs, which drives a real DOM paste event via CDP.

  console.log("integration tests passed");
}
