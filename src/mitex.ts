import { readFileSync } from "node:fs";
import init, { convert_math } from "../wasm/mitex_wasm.js";

export type MathConverter = (latex: string) => string;

let converter: Promise<MathConverter> | undefined;

/**
 * Lazily instantiates the MiTeX WASM module.
 *
 * @param wasmPath Absolute path to `mitex_wasm_bg.wasm`.
 */
export function getMathConverter(wasmPath: string): Promise<MathConverter> {
  converter ??= (async () => {
    await init(readFileSync(wasmPath) as Buffer);
    return (latex: string) => convert_math(latex, new Uint8Array(0));
  })();
  return converter;
}
