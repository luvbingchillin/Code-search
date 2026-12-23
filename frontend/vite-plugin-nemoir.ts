import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';
import { initSync, analyze } from '@nemoir/compiler-wasm';
import { canonicalStringify } from '@nemoir/web-runtime';

const NEMO_IR_SUFFIX = '?nemo-ir';
let wasmInitialized = false;

function ensureWasmCompilerReady(rootDir: string): void {
  if (wasmInitialized) return;
  let wasmPath: string;
  try {
    const req = createRequire(import.meta.url);
    wasmPath = req.resolve('@nemoir/compiler-wasm/nemoir_wasm_bg.wasm');
  } catch {
    wasmPath = path.resolve(
      rootDir,
      'node_modules/@nemoir/compiler-wasm/nemoir_wasm_bg.wasm'
    );
  }
  const wasmBytes = fs.readFileSync(wasmPath);
  initSync({ module: wasmBytes });
  wasmInitialized = true;
}

/**
 * Vite plugin that compiles `*.nemo?nemo-ir` imports at build/dev/test time
 * via `@nemoir/compiler-wasm` in Node, emitting validated Workflow IR JSON +
 * canonical SHA-256 provenance with zero runtime WebAssembly shipped to browsers.
 */
export function nemoirPrecompilePlugin(): Plugin {
  let rootDir = process.cwd();

  return {
    name: 'vite-plugin-nemoir-precompile',
    enforce: 'pre',
    configResolved(config) {
      rootDir = config.root;
    },
    resolveId(source, importer) {
      if (!source.endsWith(NEMO_IR_SUFFIX)) return null;
      const cleanPath = source.slice(0, -NEMO_IR_SUFFIX.length);
      if (!cleanPath.endsWith('.nemo')) return null;
      const resolved = importer
        ? path.resolve(path.dirname(importer), cleanPath)
        : path.resolve(rootDir, cleanPath);
      return `${resolved}${NEMO_IR_SUFFIX}`;
    },
    load(id) {
      if (!id.endsWith(NEMO_IR_SUFFIX)) return null;
      const filePath = id.slice(0, -NEMO_IR_SUFFIX.length);
      if (!filePath.endsWith('.nemo')) return null;

      this.addWatchFile(filePath);
      ensureWasmCompilerReady(rootDir);

      const rawSource = fs.readFileSync(filePath, 'utf-8');
      const source = rawSource.replace(/\r\n/g, '\n');
      const filename = path.basename(filePath);

      const response = analyze({
        source,
        filename,
        target: 'web',
        includeIr: true,
      });

      if (!response.ok || !response.ir) {
        const diagText = (response.diagnostics || [])
          .map((d) => `[${d.phase}] ${d.message}${d.help ? ` (${d.help})` : ''}`)
          .join('; ');
        throw new Error(
          `NemoIR compile failed for ${filename}: ${diagText || 'Unknown compiler error'}`
        );
      }

      const canonicalIr = canonicalStringify(response.ir);
      const irSha256 =
        'sha256:' +
        crypto
          .createHash('sha256')
          .update(Buffer.from(canonicalIr, 'utf-8'))
          .digest('hex');

      const provenance = {
        frontend: 'nemo_dsl' as const,
        target: 'web' as const,
        compilerVersion: response.compilerVersion || 'unknown',
        irVersion: response.irVersion || '0.1',
        irSha256,
      };

      const bundle = {
        ir: response.ir,
        provenance,
        compilerVersion: provenance.compilerVersion,
        irVersion: provenance.irVersion,
        source,
      };

      return `export const ir = ${JSON.stringify(bundle.ir)};
export const provenance = ${JSON.stringify(bundle.provenance)};
export const compilerVersion = ${JSON.stringify(bundle.compilerVersion)};
export const irVersion = ${JSON.stringify(bundle.irVersion)};
export const source = ${JSON.stringify(bundle.source)};
export default { ir, provenance, compilerVersion, irVersion, source };
`;
    },
  };
}
