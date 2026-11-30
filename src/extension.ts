import * as vscode from "vscode";
import * as path from "node:path";
import { convertPastedLatex, isInsideMathRegion } from "./convert";
import { getMathConverter } from "./mitex";

const PASTE_EDIT_KIND = vscode.DocumentDropOrPasteEditKind.Empty.append(
  "mitex",
  "typst-math",
);

function configurationEnabled(): boolean {
  return vscode.workspace
    .getConfiguration("mitexPaste")
    .get<boolean>("enabled", true);
}

class MitexPasteProvider implements vscode.DocumentPasteEditProvider {
  constructor(private readonly wasmPath: string) {}

  async provideDocumentPasteEdits(
    document: vscode.TextDocument,
    ranges: readonly vscode.Range[],
    dataTransfer: vscode.DataTransfer,
    _context: vscode.DocumentPasteEditContext,
    _token: vscode.CancellationToken,
  ): Promise<vscode.DocumentPasteEdit[] | undefined> {
    if (!configurationEnabled()) {
      return undefined;
    }
    const item = dataTransfer.get("text/plain");
    if (!item) {
      return undefined;
    }
    const value = await item.value();
    if (typeof value !== "string") {
      return undefined;
    }

    let convert;
    try {
      convert = await getMathConverter(this.wasmPath);
    } catch (error) {
      console.error("MiTeX Paste: failed to load WASM module", error);
      return undefined;
    }

    const insideMath = isInsideMathRegion(
      document.getText(),
      document.offsetAt(ranges[0].start),
    );
    const conversion = convertPastedLatex(value, convert, { insideMath });
    if (!conversion) {
      return undefined;
    }
    return [
      new vscode.DocumentPasteEdit(
        conversion.insertText,
        conversion.title,
        PASTE_EDIT_KIND,
      ),
    ];
  }
}

async function pasteAsTypstMathCommand(wasmPath: string): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const clipboard = await vscode.env.clipboard.readText();
  if (!clipboard.trim()) {
    return;
  }

  let convert;
  try {
    convert = await getMathConverter(wasmPath);
  } catch (error) {
    void vscode.window.showErrorMessage(
      `MiTeX Paste: failed to load WASM module: ${String(error)}`,
    );
    return;
  }

  const insideMath = isInsideMathRegion(
    editor.document.getText(),
    editor.document.offsetAt(editor.selection.start),
  );
  // force: the user explicitly asked for a LaTeX conversion, but still
  // refuse content without any LaTeX signal (e.g. plain prose).
  const conversion = convertPastedLatex(clipboard, convert, {
    force: true,
    insideMath,
  });
  if (!conversion) {
    void vscode.window.showInformationMessage(
      "MiTeX Paste: clipboard content was not recognized as LaTeX math.",
    );
    return;
  }
  await editor.edit((builder) =>
    builder.replace(editor.selection, conversion.insertText),
  );
}

export function activate(context: vscode.ExtensionContext): void {
  const wasmPath = context.asAbsolutePath(
    path.join("out", "mitex_wasm_bg.wasm"),
  );
  context.subscriptions.push(
    vscode.languages.registerDocumentPasteEditProvider(
      { language: "typst" },
      new MitexPasteProvider(wasmPath),
      {
        providedPasteEditKinds: [PASTE_EDIT_KIND],
        pasteMimeTypes: ["text/plain"],
      },
    ),
    vscode.commands.registerCommand("mitexPaste.pasteAsTypstMath", () =>
      pasteAsTypstMathCommand(wasmPath),
    ),
  );
}

export function deactivate(): void {
  // Nothing to dispose beyond `context.subscriptions`.
}
