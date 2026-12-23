import { useCallback, useMemo, useRef, useState } from 'react';
import type { ModelAdapter } from '@nemoir/web-runtime';
import type { UseWebLLMReturn, WebLLMGenerateOptions, WebLLMLoadingStatus } from '../types';
import {
  createExternalLlmModelAdapter,
  DEFAULT_EXTERNAL_LLM_CONFIG,
  EXTERNAL_LLM_PRESETS,
  probeExternalLlmModels,
  streamExternalLlmCompletion,
  type ExternalLlmConfig,
  type ExternalLlmPreset,
} from '../services/externalLlmAdapter';

export const EXTERNAL_LLM_STORAGE_KEY = 'codeseek_external_llm_config';
export const EXTERNAL_LLM_SESSION_KEY = 'codeseek_external_llm_api_key';

const isTestEnv =
  (typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) ||
  (typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.MODE === 'test'));

function loadStoredConfig(): ExternalLlmConfig {
  if (isTestEnv || typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_EXTERNAL_LLM_CONFIG;
  }
  try {
    const raw = window.localStorage.getItem(EXTERNAL_LLM_STORAGE_KEY);
    const sessionApiKey = (() => {
      try {
        return window.sessionStorage?.getItem(EXTERNAL_LLM_SESSION_KEY) ?? '';
      } catch {
        return '';
      }
    })();
    if (!raw) {
      return { ...DEFAULT_EXTERNAL_LLM_CONFIG, apiKey: sessionApiKey };
    }
    const parsed = JSON.parse(raw) as Partial<ExternalLlmConfig>;
    return {
      activeProvider: parsed.activeProvider === 'external' ? 'external' : 'webgpu',
      preset:
        parsed.preset && parsed.preset in EXTERNAL_LLM_PRESETS ? parsed.preset : 'ollama',
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
          ? parsed.baseUrl
          : DEFAULT_EXTERNAL_LLM_CONFIG.baseUrl,
      // Keep API keys strictly in sessionStorage (never persisted long-term in localStorage)
      apiKey: sessionApiKey,
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model
          : DEFAULT_EXTERNAL_LLM_CONFIG.model,
    };
  } catch {
    return DEFAULT_EXTERNAL_LLM_CONFIG;
  }
}

function saveStoredConfig(cfg: ExternalLlmConfig): void {
  if (isTestEnv || typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    const { apiKey, ...nonSecret } = cfg;
    window.localStorage.setItem(EXTERNAL_LLM_STORAGE_KEY, JSON.stringify(nonSecret));
    if (window.sessionStorage) {
      if (apiKey.trim()) {
        window.sessionStorage.setItem(EXTERNAL_LLM_SESSION_KEY, apiKey);
      } else {
        window.sessionStorage.removeItem(EXTERNAL_LLM_SESSION_KEY);
      }
    }
  } catch {
    // Ignore storage quota / privacy restrictions
  }
}

export interface UseExternalLLMReturn {
  config: ExternalLlmConfig;
  isActive: boolean;
  needsApiKey?: boolean;
  status: WebLLMLoadingStatus;
  availableModels: string[];
  isProbing: boolean;
  probeError: string | null;
  providerBadgeLabel: string;
  updateConfig: (patch: Partial<ExternalLlmConfig>) => void;
  selectPreset: (preset: ExternalLlmPreset) => void;
  activateExternal: (override?: Partial<ExternalLlmConfig>) => void;
  deactivateExternal: () => void;
  probeModels: (baseUrlOverride?: string, apiKeyOverride?: string) => Promise<string[]>;
  asWebLLMInterface: UseWebLLMReturn;
}

export function useExternalLLM(): UseExternalLLMReturn {
  const [config, setConfig] = useState<ExternalLlmConfig>(loadStoredConfig);
  const [isGenerating, setIsGenerating] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [isProbing, setIsProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const probeAbortRef = useRef<AbortController | null>(null);
  const probeSeqRef = useRef<number>(0);
  const configRef = useRef<ExternalLlmConfig>(config);
  configRef.current = config;

  const updateConfig = useCallback((patch: Partial<ExternalLlmConfig>) => {
    setConfig((prev) => {
      const next: ExternalLlmConfig = { ...prev, ...patch };
      configRef.current = next;
      saveStoredConfig(next);
      return next;
    });
  }, []);

  const selectPreset = useCallback((preset: ExternalLlmPreset) => {
    probeSeqRef.current += 1;
    probeAbortRef.current?.abort();
    probeAbortRef.current = null;
    setIsProbing(false);
    const meta = EXTERNAL_LLM_PRESETS[preset];
    setProbeError(null);
    setAvailableModels([]);
    updateConfig({
      preset,
      baseUrl: meta.defaultBaseUrl,
      model: meta.defaultModel,
    });
  }, [updateConfig]);

  const activateExternal = useCallback(
    (override?: Partial<ExternalLlmConfig>) => {
      updateConfig({ ...(override ?? {}), activeProvider: 'external' });
    },
    [updateConfig]
  );

  const deactivateExternal = useCallback(() => {
    updateConfig({ activeProvider: 'webgpu' });
  }, [updateConfig]);

  const probeModels = useCallback(
    async (baseUrlOverride?: string, apiKeyOverride?: string): Promise<string[]> => {
      const targetUrl = (baseUrlOverride ?? configRef.current.baseUrl).trim();
      const targetKey = apiKeyOverride ?? configRef.current.apiKey;
      const mySeq = ++probeSeqRef.current;
      probeAbortRef.current?.abort();
      const ac = new AbortController();
      probeAbortRef.current = ac;
      setIsProbing(true);
      setProbeError(null);
      try {
        const res = await probeExternalLlmModels(targetUrl, targetKey, ac.signal);
        if (mySeq !== probeSeqRef.current) return [];
        if (!res.ok) {
          setProbeError(res.detail || 'Could not reach provider endpoint.');
          setAvailableModels([]);
          return [];
        }
        setAvailableModels(res.models);
        if (res.models.length > 0 && !res.models.includes(configRef.current.model)) {
          updateConfig({ model: res.models[0] });
        }
        return res.models;
      } catch (err: any) {
        if (mySeq !== probeSeqRef.current || err?.name === 'AbortError') {
          return [];
        }
        setProbeError(err?.message || 'Failed to probe provider.');
        setAvailableModels([]);
        return [];
      } finally {
        if (mySeq === probeSeqRef.current) {
          setIsProbing(false);
        }
      }
    },
    [updateConfig]
  );

  const requiresKey = Boolean(EXTERNAL_LLM_PRESETS[config.preset]?.requiresKey);
  const needsApiKey =
    config.activeProvider === 'external' &&
    requiresKey &&
    !config.apiKey.trim();

  const isActive =
    config.activeProvider === 'external' &&
    Boolean(config.baseUrl.trim()) &&
    Boolean(config.model.trim()) &&
    !needsApiKey;

  const status: WebLLMLoadingStatus = isActive
    ? isGenerating
      ? 'generating'
      : 'ready'
    : 'unloaded';

  const interrupt = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsGenerating(false);
  }, []);

  const generate = useCallback(
    async (
      prompt: string | Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
      onToken?: (chunk: string, accumulated: string) => void,
      options?: WebLLMGenerateOptions
    ): Promise<string> => {
      const cfg = configRef.current;
      const ac = new AbortController();
      abortRef.current = ac;
      setIsGenerating(true);
      try {
        const msgs =
          typeof prompt === 'string'
            ? [{ role: 'user' as const, content: prompt }]
            : prompt;
        return await streamExternalLlmCompletion({
          config: cfg,
          messages: msgs,
          maxTokens: options?.maxTokens ?? 768,
          temperature: options?.temperature ?? 0.15,
          signal: ac.signal,
          onToken,
        });
      } finally {
        if (abortRef.current === ac) {
          abortRef.current = null;
        }
        setIsGenerating(false);
      }
    },
    []
  );

  const createModelAdapter = useCallback((): ModelAdapter => {
    return createExternalLlmModelAdapter(configRef.current, {
      onStart: (ac) => {
        abortRef.current = ac;
        setIsGenerating(true);
      },
      onEnd: (ac) => {
        if (abortRef.current === ac) {
          abortRef.current = null;
        }
        setIsGenerating(false);
      },
    });
  }, []);

  const providerBadgeLabel = useMemo(() => {
    const prefix =
      config.preset === 'ollama'
        ? 'Ollama'
        : config.preset === 'lmstudio'
        ? 'LM Studio'
        : config.preset === 'openai'
        ? 'OpenAI'
        : 'API';
    const shortModel = config.model.split('/').pop() || config.model;
    return `${prefix} · ${shortModel}`;
  }, [config.preset, config.model]);

  const asWebLLMInterface = useMemo<UseWebLLMReturn>(
    () => ({
      status,
      progress: isActive ? 100 : 0,
      progressText: isActive ? `Connected (${providerBadgeLabel})` : 'External provider inactive',
      currentModel: isActive ? config.model : null,
      providerKind: 'external',
      providerLabel: providerBadgeLabel,
      error: probeError,
      isWebGPUSupported: true,
      engine: isActive ? { externalProvider: config.preset } : null,
      loadModel: async () => {
        activateExternal();
      },
      initEngine: async () => {
        activateExternal();
      },
      generate,
      generateStream: generate,
      interrupt,
      unload: async () => {
        interrupt();
        deactivateExternal();
      },
      createModelAdapter,
    }),
    [
      status,
      isActive,
      providerBadgeLabel,
      config.model,
      config.preset,
      probeError,
      activateExternal,
      generate,
      interrupt,
      deactivateExternal,
      createModelAdapter,
    ]
  );

  return {
    config,
    isActive,
    needsApiKey,
    status,
    availableModels,
    isProbing,
    probeError,
    providerBadgeLabel,
    updateConfig,
    selectPreset,
    activateExternal,
    deactivateExternal,
    probeModels,
    asWebLLMInterface,
  };
}
