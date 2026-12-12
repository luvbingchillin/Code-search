import { useState, useCallback, useRef } from 'react';
import {
  canDownloadTraceArchive,
  downloadTraceArchive,
  type HostProvenance,
  type WorkflowEvent,
} from '@nemoir/web-runtime';
import {
  AstCodeChunk,
  CodeRetrievalWorkflowRunParams,
  NemoSearchOptions,
  NemoWasmStatus,
  SearchAstResult,
  UseNemoIRReturn,
} from '../types';
import { apiClient } from '../services/apiClient';
import { AgentSimulator } from '../services/agentSimulator';
import {
  executeCodeRetrievalWorkflowStream,
  prepareCodeRetrievalWorkflow,
  type CompiledWorkflowBundle,
} from '../services/nemoRuntimeBridge';

export function useNemoIR(): UseNemoIRReturn {
  const [wasmStatus, setWasmStatus] = useState<NemoWasmStatus>('ready');
  const [provenance, setProvenance] = useState<HostProvenance | null>(null);
  const [compiledIr, setCompiledIr] = useState<unknown>(null);
  const [lastTraceBytes, setLastTraceBytes] = useState<Uint8Array | null>(null);

  const bundleRef = useRef<CompiledWorkflowBundle | null>(null);
  const traceBytesRef = useRef<Uint8Array | null>(null);
  const fallbackStorageRef = useRef<Map<string, unknown>>(new Map());
  const simulatorRef = useRef<AgentSimulator>(new AgentSimulator());

  const applyBundle = useCallback((bundle: CompiledWorkflowBundle) => {
    bundleRef.current = bundle;
    setCompiledIr(bundle.ir);
    setProvenance(bundle.provenance);
  }, []);

  const ensureCompiledBundle = useCallback(async (): Promise<CompiledWorkflowBundle> => {
    if (bundleRef.current) {
      return bundleRef.current;
    }
    const bundle = await prepareCodeRetrievalWorkflow();
    applyBundle(bundle);
    return bundle;
  }, [applyBundle]);

  const initNemo = useCallback(
    async (_wasmUrl?: string, _workflowUrl?: string) => {
      setWasmStatus('initializing');
      try {
        const [, compileRes] = await Promise.allSettled([
          apiClient.getHealth(),
          ensureCompiledBundle(),
        ]);
        if (compileRes.status === 'fulfilled') {
          setWasmStatus('ready');
        } else {
          setWasmStatus('error');
        }
      } catch {
        setWasmStatus('error');
      }
    },
    [ensureCompiledBundle]
  );

  const searchAstChunks = useCallback(
    async (query: string, options?: NemoSearchOptions): Promise<AstCodeChunk[]> => {
      return apiClient.searchAstChunks(query, options);
    },
    []
  );

  const searchAstChunksDetailed = useCallback(
    async (query: string, options?: NemoSearchOptions): Promise<SearchAstResult> => {
      return apiClient.searchAstChunksDetailed(query, options);
    },
    []
  );

  const lookupEntity = useCallback(
    async (name: string, options?: { repoId?: string }): Promise<AstCodeChunk[]> => {
      const response = await apiClient.lookupEntity(name, options);
      return response.chunks;
    },
    []
  );

  const captureTraceBytes = useCallback((bytes: Uint8Array) => {
    traceBytesRef.current = bytes;
    setLastTraceBytes(bytes);
  }, []);

  const runWorkflowStream = useCallback(
    (params: CodeRetrievalWorkflowRunParams): AsyncIterable<WorkflowEvent> => {
      return executeCodeRetrievalWorkflowStream(params, {
        searchAstChunks,
        searchAstChunksDetailed,
        lookupEntity,
        fallbackStorage: fallbackStorageRef.current,
        simulator: simulatorRef.current,
        onBundleReady: applyBundle,
        onTraceCaptured: captureTraceBytes,
      });
    },
    [applyBundle, captureTraceBytes, lookupEntity, searchAstChunks, searchAstChunksDetailed]
  );

  const executeWorkflow = useCallback(
    async (input: Record<string, unknown>): Promise<unknown> => {
      const query =
        typeof input.query === 'string'
          ? input.query
          : typeof input.searchQuery === 'string'
          ? input.searchQuery
          : 'architecture';
      let resolvedChunks: AstCodeChunk[] = [];
      let capturedBundle: CompiledWorkflowBundle | null = bundleRef.current;

      const params: CodeRetrievalWorkflowRunParams = {
        query,
        searchQuery: typeof input.searchQuery === 'string' ? input.searchQuery : query,
        searchUrlOverride:
          typeof input.searchUrlOverride === 'string' ? input.searchUrlOverride : undefined,
        isOverview: Boolean(input.isOverview),
        repoId: typeof input.repoId === 'string' ? input.repoId : undefined,
        onChunksResolved: (chunks) => {
          resolvedChunks = chunks;
        },
      };

      const stagesVisited: string[] = [];
      let finalOutput: Record<string, unknown> = {};
      for await (const ev of executeCodeRetrievalWorkflowStream(params, {
        searchAstChunks,
        lookupEntity,
        fallbackStorage: fallbackStorageRef.current,
        simulator: simulatorRef.current,
        onBundleReady: (b) => {
          capturedBundle = b;
          applyBundle(b);
        },
        onTraceCaptured: captureTraceBytes,
      })) {
        if (ev.kind === 'stage_completed' && ev.stageId) {
          stagesVisited.push(ev.stageId);
        }
        if (ev.kind === 'run_completed' && ev.result && typeof ev.result === 'object') {
          finalOutput = (ev.result as { output?: Record<string, unknown> }).output ?? {};
        }
      }

      return {
        success: true,
        workflow: 'CodeRetrievalAgent',
        ir: capturedBundle?.ir ?? null,
        provenance: capturedBundle?.provenance ?? null,
        stages: stagesVisited,
        output: finalOutput,
        chunks: resolvedChunks,
        traceBytes: traceBytesRef.current,
      };
    },
    [applyBundle, captureTraceBytes, lookupEntity, searchAstChunks]
  );

  const exportLastTrace = useCallback((filename = 'codeseek-run'): boolean => {
    const bytes = traceBytesRef.current;
    if (!bytes || !canDownloadTraceArchive()) return false;
    downloadTraceArchive(bytes, filename);
    return true;
  }, []);

  return {
    wasmStatus,
    isReady: wasmStatus === 'ready',
    initNemo,
    searchAstChunks,
    searchAstChunksDetailed,
    lookupEntity,
    executeWorkflow,
    provenance,
    compiledIr,
    runWorkflowStream,
    get lastTraceBytes() {
      return traceBytesRef.current ?? lastTraceBytes;
    },
    exportLastTrace,
  };
}
