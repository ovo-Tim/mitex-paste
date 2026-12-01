// macOS regression check: packaged extension, Tinymist, and real Cmd+V.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

if (process.platform !== "darwin") throw new Error("This GUI check requires macOS.");
const root = resolve();
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const code = "/Applications/Visual Studio Code.app/Contents/MacOS/Code";
const base = mkdtempSync(join(tmpdir(), "mitex-paste-e2e-"));
const profile = join(base, "profile");
const extensions = join(base, "extensions");
const file = join(base, "check.typ");
const pending = new Map();
let child;
let ws;
let nextId = 0;
let originalClipboard;
let lastClipboard;
let passed = false;

function send(method, params = {}) {
  const id = ++nextId;
  const result = Promise.withResolvers();
  const timer = setTimeout(() => {
    pending.delete(id);
    result.reject(new Error(`CDP timeout: ${method}`));
  }, 10_000);
  pending.set(id, { ...result, timer });
  ws.send(JSON.stringify({ id, method, params }));
  return result.promise;
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

async function waitFor(description, check) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function key(key, code, modifiers = 4) {
  const virtualKeys = { Backspace: 8, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ".": 190 };
  const event = { key, code, modifiers, windowsVirtualKeyCode: virtualKeys[key] ?? key.toUpperCase().charCodeAt(0) };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

async function expectContent(expected, description) {
  // Ignore hidden editor instances; inlay hints are disabled in this profile.
  // Save only once after rendering, avoiding overlapping asynchronous saves.
  await waitFor(description, async () => {
    // CDP key events update the model even when an occluded Electron window
    // defers its paint. Capturing a frame flushes the real editor surface.
    await send("Page.captureScreenshot");
    return evaluate(`
      [...document.querySelectorAll('.editor-instance .view-lines')].some(lines =>
        lines.checkVisibility() && [...lines.children].map(line => line.textContent).join("\\n")
          .replaceAll("\\u00a0", " ").trimEnd() === ${JSON.stringify(expected.trimEnd())})
    `);
  });
  await key("s", "KeyS");
  await waitFor(`saved ${description}`, () => readFileSync(file, "utf8") === expected);
  assert.equal(readFileSync(file, "utf8"), expected);
  if (lastClipboard !== undefined) {
    assert.equal(execFileSync("pbpaste", [], { encoding: "utf8", timeout: 5000 }), lastClipboard,
      "conversion and undo must not modify the system clipboard");
  }
}

async function setContent(text) {
  await waitFor("editor focus", () => evaluate(`(() => {
    const input = [...document.querySelectorAll('.editor-instance [role="textbox"]')]
      .find(element => element.checkVisibility());
    input?.focus();
    return input && document.activeElement === input;
  })()`));
  await key("a", "KeyA");
  if (text) await send("Input.insertText", { text });
  else await key("Backspace", "Backspace", 0);
  await expectContent(text, "baseline editor content");
}

async function paste(payload) {
  execFileSync("pbcopy", [], { input: payload, timeout: 5000 });
  lastClipboard = payload;
  await key("v", "KeyV");
}

try {
  const installed = join(process.env.HOME, ".vscode", "extensions");
  const tinymist = readdirSync(installed).find(name => name.startsWith("myriad-dreamin.tinymist-"));
  assert.ok(tinymist, "Install Tinymist to supply the Typst language for this GUI check.");
  cpSync(join(installed, tinymist), join(extensions, tinymist), { recursive: true });
  execFileSync("unzip", ["-q", join(root, `${manifest.name}-${manifest.version}.vsix`), "-d", join(base, "vsix")], { timeout: 10_000 });
  cpSync(join(base, "vsix", "extension"), join(extensions, `${manifest.publisher}.${manifest.name}-${manifest.version}`), { recursive: true });
  mkdirSync(join(profile, "User"), { recursive: true });
  writeFileSync(join(profile, "User", "settings.json"), JSON.stringify({
    "update.mode": "none", "workbench.startupEditor": "none", "extensions.autoUpdate": false,
    "editor.inlayHints.enabled": "off", "editor.autoIndent": "none",
  }));
  writeFileSync(file, "");

  const server = createServer();
  const listening = Promise.withResolvers();
  server.listen(0, "127.0.0.1", listening.resolve);
  await listening.promise;
  const port = server.address().port;
  const closed = Promise.withResolvers();
  server.close(closed.resolve);
  await closed.promise;
  child = spawn(code, [file, `--user-data-dir=${profile}`, `--extensions-dir=${extensions}`,
    `--remote-debugging-port=${port}`, "--disable-workspace-trust", "--skip-welcome", "--new-window",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"],
    { stdio: "ignore", detached: true });

  const page = await waitFor("workbench debugger", async () => {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })).json();
      return targets.find(target => target.type === "page" && target.url.includes("workbench"));
    } catch { return false; }
  });
  ws = new WebSocket(page.webSocketDebuggerUrl);
  const connected = Promise.withResolvers();
  ws.onopen = connected.resolve;
  ws.onerror = connected.reject;
  await connected.promise;
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    const result = pending.get(message.id);
    if (!result) return;
    pending.delete(message.id);
    clearTimeout(result.timer);
    if (message.error) result.reject(new Error(JSON.stringify(message.error)));
    else result.resolve(message.result);
  };

  await send("Page.bringToFront");
  await waitFor("extension activation", () => {
    const logRoots = readdirSync(join(profile, "logs"));
    return logRoots.some(logRoot => {
      try {
        return readFileSync(join(profile, "logs", logRoot, "window1", "exthost", "exthost.log"), "utf8")
          .includes(`_doActivateExtension ${manifest.publisher}.${manifest.name},`);
      } catch { return false; }
    });
  });
  originalClipboard = execFileSync("pbpaste");
  const mixed = "不同的 index 对应不同的 frequency，则 $\\Delta\\omega\\neq0$。";
  const converted = "不同的 index 对应不同的 frequency，则 $Delta omega != 0$。";
  const footnotePrefix = "$\n 123 #footnote[\n  ";
  const footnoteSuffix = "\n ]\n$";
  for (const [payload, expected] of [
    ["\\frac{1}{2}", "$frac(1, 2)$"],
    [String.raw`\begin{aligned}a&=b\\c&=d\end{aligned}`, String.raw`$display(a &= b \ c &= d)$`],
    [mixed, converted],
    [`  ${mixed}  `, `  ${converted}  `],
    [footnotePrefix + mixed + footnoteSuffix, footnotePrefix + converted + footnoteSuffix],
  ]) {
    await setContent("");
    await paste(payload);
    await expectContent(expected, "converted paste");
    await key("z", "KeyZ");
    await expectContent(payload, "first undo restores exact clipboard text");
    await key("z", "KeyZ");
    await expectContent("", "second undo removes the raw paste");
    console.log(`PASS real Cmd+V / Cmd+Z / Cmd+Z: ${JSON.stringify(payload)}`);
  }

  const footnoteBaseline = footnotePrefix + footnoteSuffix;
  await setContent(footnoteBaseline);
  await key("ArrowUp", "ArrowUp"); // macOS: start of document.
  await key("ArrowDown", "ArrowDown", 0);
  await key("ArrowDown", "ArrowDown", 0);
  await key("ArrowRight", "ArrowRight"); // end of the indented content line.
  await paste(mixed);
  await expectContent(footnotePrefix + converted + footnoteSuffix, "prose pasted inside existing footnote");
  await key("z", "KeyZ");
  await expectContent(footnotePrefix + mixed + footnoteSuffix, "footnote raw restoration");
  await key("z", "KeyZ");
  await expectContent(footnoteBaseline, "footnote second undo");
  await paste("\\alpha");
  await expectContent(footnotePrefix + "$alpha$" + footnoteSuffix, "bare formula inside footnote gets delimiters");
  await key("z", "KeyZ");
  await expectContent(footnotePrefix + "\\alpha" + footnoteSuffix, "bare footnote formula raw restoration");
  await key("z", "KeyZ");
  await expectContent(footnoteBaseline, "bare footnote formula second undo");
  console.log("PASS existing math footnote prose / bare math paste and undo");

  const baseline = "prefix ORIGINAL suffix";
  await setContent(baseline);
  await key("ArrowLeft", "ArrowLeft");
  for (let index = 0; index < "prefix ".length; index++) await key("ArrowRight", "ArrowRight", 0);
  for (let index = 0; index < "ORIGINAL".length; index++) await key("ArrowRight", "ArrowRight", 8);
  await paste(mixed);
  await expectContent(`prefix ${converted} suffix`, "converted selection replacement");
  await key("z", "KeyZ");
  await expectContent(`prefix ${mixed} suffix`, "first undo restores raw selected paste");
  await key("z", "KeyZ");
  await expectContent(baseline, "second undo restores replaced selection");
  console.log("PASS selection replacement undo history");

  await setContent("left\nleft");
  await key("ArrowUp", "ArrowUp");
  await key("ArrowRight", "ArrowRight");
  await key("ArrowDown", "ArrowDown", 5); // macOS: add cursor below.
  await paste(mixed);
  await expectContent(`left${converted}\nleft${converted}`, "native multicursor converted paste");
  await key("z", "KeyZ");
  await expectContent(`left${mixed}\nleft${mixed}`, "multicursor raw restoration");
  await key("z", "KeyZ");
  await expectContent("left\nleft", "multicursor second undo");
  console.log("PASS native multicursor paste undo history");

  await setContent("");
  await paste(mixed);
  await expectContent(converted, "paste before unrelated edit");
  await send("Input.insertText", { text: "!" });
  await expectContent(`${converted}!`, "unrelated edit");
  await key("z", "KeyZ");
  await expectContent(converted, "unrelated edit uses ordinary undo, not raw restoration");
  await key("z", "KeyZ");
  await expectContent("", "conversion stays invalidated after unrelated edit undo");
  console.log("PASS unrelated edits invalidate paste undo binding");

  await paste(mixed);
  await expectContent(converted, "paste before cursor movement");
  await key("ArrowLeft", "ArrowLeft", 0);
  await key("z", "KeyZ");
  await expectContent("", "cursor movement invalidates raw restoration");
  console.log("PASS cursor movement invalidates paste undo binding");

  await paste(mixed);
  await expectContent(converted, "paste before choosing native plain text");
  await key(".", "Period");
  await waitFor("native Insert Plain Text choice", () => evaluate(`(() => {
    const option = [...document.querySelectorAll('.action-widget .monaco-list-row')]
      .find(row => row.innerText.includes('Insert Plain Text'));
    option?.click();
    return Boolean(option);
  })()`));
  await expectContent(mixed, "native plain-text paste choice");
  await key("z", "KeyZ");
  await expectContent("", "native plain-text choice keeps ordinary undo");
  console.log("PASS native Insert Plain Text choice remains available");

  await paste("hello world");
  await expectContent("hello world", "ordinary text native paste");
  await key("z", "KeyZ");
  await expectContent("", "ordinary text native undo");
  console.log("PASS ordinary text paste and undo remain native");
  passed = true;
} catch (error) {
  if (ws?.readyState === WebSocket.OPEN) {
    console.error(await evaluate(`JSON.stringify({
      views: [...document.querySelectorAll('.editor-instance .view-lines')].map(lines => ({
        text: lines.innerText, content: lines.textContent, visible: lines.checkVisibility()
      })),
      focus: document.activeElement?.outerHTML,
      editors: [...document.querySelectorAll('.tab.active')].map(tab => tab.innerText),
      notifications: document.querySelector('.notifications-toasts')?.innerText
    })`));
    const screenshot = await send("Page.captureScreenshot");
    writeFileSync(join(base, "failure.png"), Buffer.from(screenshot.data, "base64"));
  }
  throw error;
} finally {
  if (originalClipboard && execFileSync("pbpaste", [], { encoding: "utf8", timeout: 5000 }) === lastClipboard) {
    execFileSync("pbcopy", [], { input: originalClipboard, timeout: 5000 });
  }
  ws?.close();
  for (const result of pending.values()) clearTimeout(result.timer);
  if (child && child.exitCode === null && child.signalCode === null) {
    const stopped = Promise.withResolvers();
    child.once("exit", stopped.resolve);
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    const exited = await Promise.race([
      stopped.promise.then(() => true),
      delay(2000).then(() => false),
    ]);
    if (!exited) {
      // Electron may keep its detached process alive after SIGTERM. This is
      // the isolated test instance, not an existing editor session.
      try { process.kill(-child.pid, "SIGKILL"); } catch {}
      await stopped.promise;
    }
  }
  if (passed) rmSync(base, { recursive: true, force: true });
  else console.error(`Failure logs retained at ${base}`);
}
