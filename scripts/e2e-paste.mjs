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
  const event = { key, code, modifiers, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...event });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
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
    `--remote-debugging-port=${port}`, "--disable-workspace-trust", "--skip-welcome", "--new-window"],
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
  for (const [payload, expected] of [["\\frac{1}{2}", "$frac(1, 2)$"], ["hello world", "hello world"]]) {
    await waitFor("editor focus", () => evaluate(`(() => {
      const input = document.querySelector('.editor-instance [role="textbox"]');
      input?.focus();
      return input && document.activeElement === input;
    })()`));
    await key("a", "KeyA");
    execFileSync("pbcopy", [], { input: payload, timeout: 5000 });
    lastClipboard = payload;
    await key("v", "KeyV");
    await waitFor(`pasted ${JSON.stringify(expected)}`, async () => {
      const content = await evaluate("document.querySelector('.editor-instance .view-lines')?.innerText");
      return content?.replaceAll("\u00a0", " ").trim() === expected;
    });
    await key("s", "KeyS");
    await waitFor("saved result", () => readFileSync(file, "utf8").trim() === expected);
    assert.equal(readFileSync(file, "utf8").trim(), expected);
    console.log(`PASS real Cmd+V: ${JSON.stringify(payload)} -> ${JSON.stringify(expected)}`);
  }
  passed = true;
} finally {
  if (originalClipboard && execFileSync("pbpaste", [], { encoding: "utf8", timeout: 5000 }) === lastClipboard) {
    execFileSync("pbcopy", [], { input: originalClipboard, timeout: 5000 });
  }
  ws?.close();
  for (const result of pending.values()) clearTimeout(result.timer);
  if (child) {
    const stopped = Promise.withResolvers();
    child.once("exit", stopped.resolve);
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    await Promise.race([stopped.promise, delay(2000)]);
  }
  if (passed) rmSync(base, { recursive: true, force: true });
  else console.error(`Failure logs retained at ${base}`);
}
