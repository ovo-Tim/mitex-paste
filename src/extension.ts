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

const UNDO_CONTEXT = "mitexPaste.canUndoConvertedPaste";

interface PasteReplacement {
  readonly range: vscode.Range;
  readonly offset: number;
  readonly originalText: string;
}

interface PendingPaste {
  readonly editor: vscode.TextEditor;
  readonly version: number;
  readonly replacements: readonly PasteReplacement[];
  readonly selections: readonly vscode.Selection[];
  readonly clipboard: string;
  readonly convertedText: string;
  cancellation?: vscode.Disposable;
}

interface AppliedPaste extends PendingPaste {
  readonly insertedOffsets: readonly number[];
  readonly insertedSelections: readonly vscode.Selection[];
}

class ConvertedPasteUndo {
  private pending?: PendingPaste;
  private applied?: AppliedPaste;
  private restoring?: Promise<void>;
  private restoringEditor?: vscode.TextEditor;
  private contextUpdate = Promise.resolve();

  constructor(context: vscode.ExtensionContext) {
    context.subscriptions.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (!event.contentChanges.length) {
          return;
        }
        const pending = this.pending;
        if (event.document !== pending?.editor.document) {
          if (event.document === this.applied?.editor.document) {
            this.clear();
          }
          return;
        }
        this.clear();
        const changes = [...event.contentChanges].sort(
          (left, right) => left.rangeOffset - right.rangeOffset,
        );
        if (
          event.reason !== undefined ||
          event.document.version !== pending.version + 1 ||
          changes.length !== pending.replacements.length ||
          !changes.every((change, index) => {
            const replacement = pending.replacements[index];
            return change.rangeOffset === replacement.offset &&
              change.rangeLength === replacement.originalText.length &&
              change.text === pending.convertedText;
          })
        ) {
          return;
        }
        let delta = 0;
        const insertedOffsets = pending.replacements.map((replacement) => {
          const offset = replacement.offset + delta;
          delta += pending.convertedText.length - replacement.originalText.length;
          return offset;
        });
        const insertedSelections = pending.selections.map((selection) => {
          const index = pending.replacements.findIndex((replacement) =>
            replacement.range.isEqual(selection),
          );
          const end = event.document.positionAt(
            insertedOffsets[index] + pending.convertedText.length,
          );
          return new vscode.Selection(end, end);
        });
        this.applied = {
          ...pending,
          version: event.document.version,
          insertedOffsets,
          insertedSelections,
        };
        this.updateContext();
      }),
      vscode.window.onDidChangeTextEditorSelection((event) => {
        const applied = this.applied;
        if (event.textEditor === applied?.editor &&
          !this.selectionsEqual(event.selections, applied.insertedSelections)) {
          // Snippet paste first expands the original selection over the new
          // text, then collapses it. That automatic intermediate event is not
          // a subsequent cursor movement.
          const pasteTransition = event.kind === undefined &&
            event.selections.length === applied.selections.length &&
            event.selections.every((selection, index) => {
              const replacementIndex = applied.replacements.findIndex((replacement) =>
                replacement.range.isEqual(applied.selections[index]));
              return !applied.selections[index].isEmpty &&
                applied.editor.document.offsetAt(selection.start) === applied.insertedOffsets[replacementIndex] &&
                applied.editor.document.offsetAt(selection.end) ===
                  applied.insertedOffsets[replacementIndex] + applied.convertedText.length;
            });
          if (!pasteTransition) this.clear();
        } else if (event.textEditor === this.pending?.editor &&
          event.textEditor.document.version === this.pending.version &&
          !this.selectionsEqual(event.selections, this.pending.selections)) {
          this.clear();
        }
      }),
      vscode.window.onDidChangeActiveTextEditor(() => this.clear()),
      vscode.workspace.onDidCloseTextDocument((document) => {
        if (document === this.pending?.editor.document ||
          document === this.applied?.editor.document) {
          this.clear();
        }
      }),
      new vscode.Disposable(() => this.clear()),
    );
  }

  prepare(
    editor: vscode.TextEditor,
    ranges: readonly vscode.Range[],
    clipboard: string,
    convertedText: string,
    token?: vscode.CancellationToken,
  ): void {
    this.clear();
    if (editor !== vscode.window.activeTextEditor || token?.isCancellationRequested ||
      ranges.length !== editor.selections.length ||
      !editor.selections.every((selection) => ranges.some((range) => range.isEqual(selection)))) {
      return;
    }
    const pending: PendingPaste = {
      editor,
      version: editor.document.version,
      replacements: ranges.map((range) => ({
        range,
        offset: editor.document.offsetAt(range.start),
        originalText: editor.document.getText(range),
      })).sort((left, right) => left.offset - right.offset),
      selections: [...editor.selections],
      clipboard,
      convertedText: convertedText.replace(/\r\n|\r|\n/g,
        editor.document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n"),
    };
    // Only observe this paste; canceled requests and unchosen native paste
    // options must never arm the undo binding.
    this.pending = pending;
    pending.cancellation = token?.onCancellationRequested(() => {
      if (this.pending === pending) {
        this.clear();
      }
    });
  }

  async undo(): Promise<void> {
    // Keep rapid consecutive undo presses ordered while the first one replaces
    // the converted paste with a normal raw-text edit.
    if (this.restoring) {
      await this.restoring;
      await vscode.commands.executeCommand("undo");
      return;
    }
    const paste = this.applied;
    this.clear();
    if (!paste || paste.editor !== vscode.window.activeTextEditor ||
      paste.editor.document.version !== paste.version ||
      !this.selectionsEqual(paste.editor.selections, paste.insertedSelections)) {
      await vscode.commands.executeCommand("undo");
      return;
    }
    this.restoringEditor = paste.editor;
    this.restoring = this.restoreRawPaste(paste);
    this.updateContext();
    try {
      await this.restoring;
    } finally {
      this.restoring = undefined;
      this.restoringEditor = undefined;
      this.clear();
    }
  }

  private async restoreRawPaste(paste: AppliedPaste): Promise<void> {
    const document = paste.editor.document;
    let undoVersion: number | undefined;
    let changeCount = 0;
    let observeChange!: () => void;
    const undoChange = new Promise<void>((resolve) => { observeChange = resolve; });
    let deadline: NodeJS.Timeout | undefined;
    const listener = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document !== document || !event.contentChanges.length) {
        return;
      }
      changeCount += 1;
      const changes = [...event.contentChanges].sort(
        (left, right) => left.rangeOffset - right.rangeOffset,
      );
      if (changeCount === 1 && event.reason === vscode.TextDocumentChangeReason.Undo &&
        changes.length === paste.replacements.length &&
        changes.every((change, index) =>
          change.rangeOffset === paste.insertedOffsets[index] &&
          change.rangeLength === paste.convertedText.length &&
          change.text === paste.replacements[index].originalText)) {
        undoVersion = document.version;
      }
      observeChange();
    });
    try {
      // A native paste is one undo element. Remove it, then replace it with one
      // ordinary raw paste, so the next undo restores the original selections'
      // contents instead of toggling between raw and converted text.
      await vscode.commands.executeCommand("undo");
      // The command resolves before the editor's change reaches the extension
      // host. Wait for that event, not just command dispatch completion.
      deadline = setTimeout(observeChange, 5000);
      await undoChange;
      if (changeCount !== 1 || undoVersion !== document.version ||
        vscode.window.activeTextEditor !== paste.editor) {
        return;
      }
      paste.editor.selections = [...paste.selections];
      await paste.editor.edit((builder) => {
        for (const replacement of paste.replacements) {
          builder.replace(replacement.range, paste.clipboard);
        }
      });
    } finally {
      clearTimeout(deadline);
      listener.dispose();
    }
  }

  private selectionsEqual(
    left: readonly vscode.Selection[],
    right: readonly vscode.Selection[],
  ): boolean {
    return left.length === right.length && left.every((selection, index) =>
      selection.anchor.isEqual(right[index].anchor) &&
      selection.active.isEqual(right[index].active),
    );
  }

  private clear(): void {
    this.pending?.cancellation?.dispose();
    this.pending = undefined;
    this.applied = undefined;
    this.updateContext();
  }

  private updateContext(): void {
    // Serialize IPC updates and read the latest state at execution time: a late
    // activation must not re-enable the binding after an unrelated edit.
    this.contextUpdate = this.contextUpdate.then(async () => {
      await vscode.commands.executeCommand("setContext", UNDO_CONTEXT,
        Boolean(this.applied || (this.restoring &&
          this.restoringEditor === vscode.window.activeTextEditor)));
    }).catch((error) => console.error("MiTeX Paste: failed to update undo context", error));
  }
}

interface MitexPasteEdit extends vscode.DocumentPasteEdit {
  readonly editor?: vscode.TextEditor;
  readonly version: number;
  readonly ranges: readonly vscode.Range[];
  readonly clipboard: string;
}

class MitexPasteProvider implements vscode.DocumentPasteEditProvider<MitexPasteEdit> {
  constructor(
    private readonly wasmPath: string,
    private readonly pasteUndo: ConvertedPasteUndo,
  ) {}

  async provideDocumentPasteEdits(
    document: vscode.TextDocument,
    ranges: readonly vscode.Range[],
    dataTransfer: vscode.DataTransfer,
    _context: vscode.DocumentPasteEditContext,
    token: vscode.CancellationToken,
  ): Promise<MitexPasteEdit[] | undefined> {
    const editor = vscode.window.activeTextEditor;
    const version = document.version;
    if (!configurationEnabled()) {
      return undefined;
    }
    const item = dataTransfer.get("text/plain");
    if (!item) {
      return undefined;
    }
    const value = await item.asString();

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
    if (!conversion || token.isCancellationRequested) {
      return undefined;
    }
    return [Object.assign(new vscode.DocumentPasteEdit(
      conversion.insertText,
      conversion.title,
      PASTE_EDIT_KIND,
    ), { editor, version, ranges, clipboard: value })];
  }

  resolveDocumentPasteEdit(
    edit: MitexPasteEdit,
    token: vscode.CancellationToken,
  ): MitexPasteEdit {
    if (edit.editor?.document.version === edit.version) {
      this.pasteUndo.prepare(
        edit.editor, edit.ranges, edit.clipboard, edit.insertText as string, token,
      );
    }
    return edit;
  }
}

async function pasteAsTypstMathCommand(
  wasmPath: string,
  pasteUndo: ConvertedPasteUndo,
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const version = editor.document.version;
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
  if (editor !== vscode.window.activeTextEditor || editor.document.version !== version) {
    return;
  }
  pasteUndo.prepare(editor, editor.selections, clipboard, conversion.insertText);
  await editor.insertSnippet(
    new vscode.SnippetString().appendText(conversion.insertText),
    editor.selections,
    { undoStopBefore: true, undoStopAfter: true, keepWhitespace: true },
  );
}

export function activate(context: vscode.ExtensionContext): void {
  const pasteUndo = new ConvertedPasteUndo(context);
  const wasmPath = context.asAbsolutePath(
    path.join("out", "mitex_wasm_bg.wasm"),
  );
  context.subscriptions.push(
    vscode.languages.registerDocumentPasteEditProvider(
      { language: "typst" },
      new MitexPasteProvider(wasmPath, pasteUndo),
      {
        providedPasteEditKinds: [PASTE_EDIT_KIND],
        pasteMimeTypes: ["text/plain"],
      },
    ),
    vscode.commands.registerCommand("mitexPaste.pasteAsTypstMath", () =>
      pasteAsTypstMathCommand(wasmPath, pasteUndo),
    ),
    vscode.commands.registerCommand("mitexPaste.undoConvertedPaste", () => pasteUndo.undo()),
  );
}

export function deactivate(): void {
  // Nothing to dispose beyond `context.subscriptions`.
}
