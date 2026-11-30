import * as esbuild from "esbuild";
import { spawnSync } from "node:child_process";

await esbuild.build({
  entryPoints: ["test/convert.test.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: ".test-out/convert.test.mjs",
  sourcemap: true,
});

const res = spawnSync(process.execPath, [".test-out/convert.test.mjs"], {
  stdio: "inherit",
});
process.exit(res.status ?? 1);
