import * as esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import { accessSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

await esbuild.build({
  entryPoints: ["test/integration.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: ".test-out/integration/index.js",
  external: ["vscode"],
  sourcemap: true,
});

const root = resolve();
const userDataDir = mkdtempSync(join(tmpdir(), "mitex-paste-test-"));

// On macOS the `code` CLI forwards to an already-running instance and
// exits immediately, losing the test result. Invoke the Electron binary
// directly so the child stays attached for the whole test run.
const candidates = [
  "/Applications/Visual Studio Code.app/Contents/MacOS/Code",
  "code",
];
const codeBin = candidates.find((c) => {
  try {
    accessSync(c);
    return true;
  } catch {
    return false;
  }
}) ?? candidates[candidates.length - 1];

const res = spawnSync(
  codeBin,
  [
    "--extensionDevelopmentPath",
    root,
    "--extensionTestsPath",
    join(root, ".test-out/integration"),
    "--user-data-dir",
    userDataDir,
    "--extensions-dir",
    join(userDataDir, "extensions"),
    "--new-window",
  ],
  { stdio: "inherit" },
);

rmSync(userDataDir, { recursive: true, force: true });
process.exit(res.status ?? 1);
