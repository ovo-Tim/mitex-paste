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

async function undoDocument(document: vscode.TextDocument, command = "undo"): Promise<void> {
  let listener: vscode.Disposable | undefined;
  let deadline: NodeJS.Timeout | undefined;
  const changed = new Promise<void>((resolve, reject) => {
    deadline = setTimeout(() => reject(new Error("Undo did not update the document")), 5000);
    listener = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document === document && event.contentChanges.length) resolve();
    });
  });
  try {
    await vscode.commands.executeCommand(command);
    await changed;
  } finally {
    listener?.dispose();
    clearTimeout(deadline);
  }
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

  // The manual command shares the exact raw-restoration and native undo history.
  const mixed = "不同的 index 对应不同的 frequency，则 $\\Delta\\omega\\neq0$。";
  const converted = "不同的 index 对应不同的 frequency，则 $Delta omega != 0$。";
  const footnotePrefix = "$\n 123 #footnote[\n  ";
  const footnoteSuffix = "\n ]\n$";
  const footnoteDoc = await vscode.workspace.openTextDocument({
    language: "typst",
    content: footnotePrefix + footnoteSuffix,
  });
  const footnoteEditor = await vscode.window.showTextDocument(footnoteDoc);
  await pasteAt(footnoteEditor, new vscode.Position(2, 2), mixed);
  assert.equal(footnoteDoc.getText(), footnotePrefix + converted + footnoteSuffix);
  await undoDocument(footnoteDoc, "mitexPaste.undoConvertedPaste");
  assert.equal(footnoteDoc.getText(), footnotePrefix + mixed + footnoteSuffix);
  await undoDocument(footnoteDoc);
  assert.equal(footnoteDoc.getText(), footnotePrefix + footnoteSuffix);
  await pasteAt(footnoteEditor, new vscode.Position(2, 2), "\\alpha");
  assert.equal(footnoteDoc.getText(), footnotePrefix + "$alpha$" + footnoteSuffix);

  const undoDoc = await vscode.workspace.openTextDocument({
    language: "typst",
    content: "before ORIGINAL after",
  });
  const undoEditor = await vscode.window.showTextDocument(undoDoc);
  undoEditor.selection = new vscode.Selection(0, 7, 0, 15);
  await vscode.env.clipboard.writeText(mixed);
  await vscode.commands.executeCommand("mitexPaste.pasteAsTypstMath");
  assert.equal(undoDoc.getText(), `before ${converted} after`);
  await undoDocument(undoDoc, "mitexPaste.undoConvertedPaste");
  assert.equal(undoDoc.getText(), `before ${mixed} after`);
  assert.equal(await vscode.env.clipboard.readText(), mixed);
  await undoDocument(undoDoc);
  assert.equal(undoDoc.getText(), "before ORIGINAL after");

  const multiDoc = await vscode.workspace.openTextDocument({
    language: "typst",
    content: "left\nleft",
  });
  const multiEditor = await vscode.window.showTextDocument(multiDoc);
  multiEditor.selections = [
    new vscode.Selection(0, 4, 0, 4),
    new vscode.Selection(1, 4, 1, 4),
  ];
  await vscode.commands.executeCommand("mitexPaste.pasteAsTypstMath");
  assert.equal(multiDoc.getText(), `left${converted}\nleft${converted}`);
  await undoDocument(multiDoc, "mitexPaste.undoConvertedPaste");
  assert.equal(multiDoc.getText(), `left${mixed}\nleft${mixed}`);
  await undoDocument(multiDoc);
  assert.equal(multiDoc.getText(), "left\nleft");

  await pasteAt(multiEditor, new vscode.Position(0, 4), mixed);
  await multiEditor.edit((builder) => builder.insert(new vscode.Position(0, 0), "!"));
  await undoDocument(multiDoc, "mitexPaste.undoConvertedPaste");
  assert.equal(multiDoc.getText(), `left${converted}\nleft`,
    "a stale scoped command must perform ordinary undo after an unrelated edit");
  await undoDocument(multiDoc);
  assert.equal(multiDoc.getText(), "left\nleft");

  await pasteAt(multiEditor, new vscode.Position(0, 4), mixed);
  multiEditor.selection = new vscode.Selection(0, 0, 0, 0);
  await undoDocument(multiDoc, "mitexPaste.undoConvertedPaste");
  assert.equal(multiDoc.getText(), "left\nleft",
    "moving the selection must invalidate raw restoration");
  assert.equal(await vscode.env.clipboard.readText(), mixed);

  // Note: the Cmd+V paste-widget path itself cannot be triggered from the
  // extension API (executeCommand("editor.action.clipboardPasteAction")
  // bypasses paste providers). It is covered end-to-end by
  // scripts/e2e-paste.mjs, which drives a real DOM paste event via CDP.

  console.log("integration tests passed");
}
