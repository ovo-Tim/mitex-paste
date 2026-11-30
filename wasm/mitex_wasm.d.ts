/* tslint:disable */
/* eslint-disable */
/**
* Converts a LaTeX math equation into a plain text. You can pass an binary
* (rkyv) command specification by `spec` at the same time to customize
* parsing.
* @param {string} input
* @param {Uint8Array} spec
* @returns {string}
*/
export function convert_math(input: string, spec: Uint8Array): string;
/**
* Converts a LaTeX code into a plain text. You can pass an binary (rkyv)
* command specification by `spec` at the same time to customize parsing.
* @param {string} input
* @param {Uint8Array} spec
* @returns {string}
*/
export function convert_text(input: string, spec: Uint8Array): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
  readonly memory: WebAssembly.Memory;
  readonly convert_math: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly convert_text: (a: number, b: number, c: number, d: number, e: number) => void;
  readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
  readonly __wbindgen_export_0: (a: number, b: number) => number;
  readonly __wbindgen_export_1: (a: number, b: number, c: number, d: number) => number;
  readonly __wbindgen_export_2: (a: number, b: number, c: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;
/**
* Instantiates the given `module`, which can either be bytes or
* a precompiled `WebAssembly.Module`.
*
* @param {SyncInitInput} module
*
* @returns {InitOutput}
*/
export function initSync(module: SyncInitInput): InitOutput;

/**
* If `module_or_path` is {RequestInfo} or {URL}, makes a request and
* for everything else, calls `WebAssembly.instantiate` directly.
*
* @param {InitInput | Promise<InitInput>} module_or_path
*
* @returns {Promise<InitOutput>}
*/
export default function __wbg_init (module_or_path?: InitInput | Promise<InitInput>): Promise<InitOutput>;
