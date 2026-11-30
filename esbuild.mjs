import * as esbuild from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const watch = process.argv.includes("--watch");

mkdirSync(dirname("out/extension.js"), { recursive: true });

const ctx = await esbuild.context({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "out/extension.js",
  external: ["vscode"],
  sourcemap: true,
});

if (watch) {
  await ctx.watch();
  console.log("watching...");
} else {
  await ctx.rebuild();
  await ctx.dispose();
  // The .wasm binary is loaded at runtime from next to the bundle.
  copyFileSync("wasm/mitex_wasm_bg.wasm", "out/mitex_wasm_bg.wasm");
  console.log("built out/extension.js");
}
