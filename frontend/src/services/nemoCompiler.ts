/**
 * NemoIR WebAssembly Compiler Service & JIT Compiler
 *
 * Provides in-browser and Node/test compilation of NemoIR (.nemo) workflow DSL
 * into lowered Agent Workflow IR JSON using @nemoir/compiler-wasm.
 */
import init, {
  analyze,
  metadata,
  type AnalyzeResponse,
  type CompilerDiagnostic,
  type InitInput,
  type Target,
} from '@nemoir/compiler-wasm';
import {
  canonicalStringify,
  incompleteProvenance,
  sha256Hex,
  type HostProvenance,
} from '@nemoir/web-runtime';
import codeRetrievalWorkflowDsl from '../workflows/codeRetrieval.nemo?raw';

export interface NemoCompileResult {
  ok: boolean;
  ir?: unknown;
  diagnostics: CompilerDiagnostic[];
  compilerVersion?: string;
  irVersion?: string;
  fromCache?: boolean;
}

/**
 * Canonical ReAct workflow DSL loaded directly from workflows/codeRetrieval.nemo.
 */
export const DEFAULT_CODE_RETRIEVAL_WORKFLOW = codeRetrievalWorkflowDsl;

// JIT Compilation Cache
const jitCache = new Map<string, NemoCompileResult>();

let isInitialized = false;
let initPromise: Promise<void> | null = null;

/**
 * Initializes the NemoIR Wasm compiler.
 * Safe to call concurrently or repeatedly (singleton initialization).
 */
export async function initNemoCompiler(wasmInput?: InitInput): Promise<void> {
  if (isInitialized) {
    return;
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    await init(wasmInput);
    isInitialized = true;
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    isInitialized = false;
    throw error;
  }
}

/**
 * Checks whether the Wasm compiler is initialized and ready.
 */
export function isNemoCompilerReady(): boolean {
  return isInitialized;
}

/**
 * Returns the current number of cached JIT-compiled workflows.
 */
export function getJitCacheSize(): number {
  return jitCache.size;
}

/**
 * Clears the JIT compilation cache.
 */
export function clearJitCache(): void {
  jitCache.clear();
}

/**
 * Compiles a .nemo workflow DSL string into Agent Workflow IR JSON.
 * Applies JIT caching to avoid recompiling unchanged workflow definitions.
 *
 * @param source The .nemo DSL source code.
 * @param filename Display filename (default: 'workflow.nemo').
 * @returns Compilation result containing ok status, lowered IR JSON, and any diagnostics.
 */
export async function compileNemoWorkflow(
  source: string,
  filename = 'workflow.nemo',
  target?: Target
): Promise<NemoCompileResult> {
  await initNemoCompiler();

  const normalizedSource = source.trim();
  const cacheKey = target ? `${target}::${normalizedSource}` : normalizedSource;
  if (jitCache.has(cacheKey)) {
    const cached = jitCache.get(cacheKey)!;
    return {
      ...cached,
      fromCache: true,
    };
  }

  try {
    const response: AnalyzeResponse = analyze({
      source,
      filename,
      ...(target ? { target } : {}),
      includeIr: true,
    });

    const result: NemoCompileResult = {
      ok: response.ok,
      ir: response.ir,
      diagnostics: response.diagnostics || [],
      compilerVersion: response.compilerVersion,
      irVersion: response.irVersion,
      fromCache: false,
    };

    if (result.ok && result.ir) {
      jitCache.set(cacheKey, result);
    }

    return result;
  } catch (error) {
    const diagnostic: CompilerDiagnostic = {
      phase: 'internal',
      severity: 'error',
      message: error instanceof Error ? error.message : String(error),
    };
    return {
      ok: false,
      ir: undefined,
      diagnostics: [diagnostic],
      fromCache: false,
    };
  }
}

/**
 * Compiles the default AST Code Retrieval workflow DSL with web-target validation.
 */
export async function compileCodeRetrievalWorkflow(): Promise<NemoCompileResult> {
  return compileNemoWorkflow(DEFAULT_CODE_RETRIEVAL_WORKFLOW, 'codeRetrieval.nemo', 'web');
}

const utf8Encoder = new TextEncoder();

/**
 * Computes NemoTrace-compatible HostProvenance bound to the canonical SHA-256 of compiled IR.
 */
export async function computeWorkflowProvenance(
  result: NemoCompileResult
): Promise<HostProvenance> {
  if (!result.ok || !result.ir || typeof result.ir !== 'object') {
    return incompleteProvenance();
  }
  try {
    const irSha256 = await sha256Hex(utf8Encoder.encode(canonicalStringify(result.ir)));
    return {
      frontend: 'nemo_dsl',
      target: 'web',
      compilerVersion: result.compilerVersion || 'unknown',
      irVersion: result.irVersion || '0.1',
      irSha256,
    };
  } catch {
    return incompleteProvenance();
  }
}

/**
 * Returns version and target metadata from the Wasm compiler.
 */
export async function getNemoCompilerMetadata() {
  await initNemoCompiler();
  return metadata();
}
