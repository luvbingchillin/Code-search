import type { WebLlmModelInfo } from '@nemoir/web-runtime';

export const TURBO_MODEL = 'Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC';
export const PRECISION_MODEL = 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC';
export const CODE_PRO_MODEL = 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC';
export const LLAMA_3B_MODEL = 'Llama-3.2-3B-Instruct-q4f16_1-MLC';
export const PHI_MINI_MODEL = 'Phi-3.5-mini-instruct-q4f16_1-MLC-1k';
export const CODER_7B_MODEL = 'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC';

export const DEFAULT_MODEL = PRECISION_MODEL;

export interface SlmTokenBudget {
  maxPromptTokens: number;
  maxOutputTokens: number;
  focalMaxChars: number;
  maxCandidateChunks: number;
  contextWindowSize: number;
  isReasoningModel: boolean;
}

export interface CuratedSlmProfile {
  modelId: string;
  shortLabel: string;
  displayName: string;
  roleBadge: string;
  summary: string;
  vramRequiredMb: number;
  estimatedDownloadBytes: number;
  lowResourceRequired: boolean;
  requiredFeatures?: readonly string[];
  contextWindowSize: number;
  sizeTier: 'ultra-light' | 'balanced' | 'medium' | 'workstation';
}

const MB = 1024 * 1024;

export const CURATED_SLM_PROFILES: readonly CuratedSlmProfile[] = [
  {
    modelId: TURBO_MODEL,
    shortLabel: 'Qwen 0.5B',
    displayName: 'Qwen2.5-Coder 0.5B',
    roleBadge: 'Turbo',
    summary: 'Ultra-fast WebGPU responses (~390 MB) for quick symbol lookups on integrated GPUs.',
    vramRequiredMb: 944.62,
    estimatedDownloadBytes: 390 * MB,
    lowResourceRequired: true,
    requiredFeatures: ['shader-f16'],
    contextWindowSize: 4096,
    sizeTier: 'ultra-light',
  },
  {
    modelId: PRECISION_MODEL,
    shortLabel: 'Qwen 1.5B',
    displayName: 'Qwen2.5-Coder 1.5B',
    roleBadge: 'Balanced (Default)',
    summary: 'Recommended speed-to-accuracy balance (~980 MB) tuned for Python AST analysis.',
    vramRequiredMb: 1629.75,
    estimatedDownloadBytes: 980 * MB,
    lowResourceRequired: false,
    requiredFeatures: ['shader-f16'],
    contextWindowSize: 4096,
    sizeTier: 'balanced',
  },
  {
    modelId: CODE_PRO_MODEL,
    shortLabel: 'Qwen 3B',
    displayName: 'Qwen2.5-Coder 3B',
    roleBadge: 'Code Pro',
    summary: 'Stronger multi-hop call-graph comprehension (~1.7 GB) with expanded AST context.',
    vramRequiredMb: 2504.76,
    estimatedDownloadBytes: 1740 * MB,
    lowResourceRequired: true,
    requiredFeatures: ['shader-f16'],
    contextWindowSize: 4096,
    sizeTier: 'medium',
  },
  {
    modelId: LLAMA_3B_MODEL,
    shortLabel: 'Llama 3.2 3B',
    displayName: 'Llama 3.2 3B Instruct',
    roleBadge: 'Fast Explainer',
    summary: 'Distilled generalist (~1.8 GB) delivering clear prose explanations and fast decoding.',
    vramRequiredMb: 2263.69,
    estimatedDownloadBytes: 1840 * MB,
    lowResourceRequired: true,
    requiredFeatures: ['shader-f16'],
    contextWindowSize: 4096,
    sizeTier: 'medium',
  },
  {
    modelId: PHI_MINI_MODEL,
    shortLabel: 'Phi-3.5 Mini',
    displayName: 'Phi-3.5 Mini (1K)',
    roleBadge: 'Algorithmic Tutor',
    summary: 'Pedagogical step-by-step reasoning (~2.1 GB) sized to fit modest GPUs (1K context).',
    vramRequiredMb: 2520.07,
    estimatedDownloadBytes: 2150 * MB,
    lowResourceRequired: true,
    requiredFeatures: ['shader-f16'],
    contextWindowSize: 1024,
    sizeTier: 'medium',
  },
  {
    modelId: CODER_7B_MODEL,
    shortLabel: 'Qwen 7B',
    displayName: 'Qwen2.5-Coder 7B',
    roleBadge: 'Workstation',
    summary: 'Highest architectural Python reasoning fidelity (~4.0 GB); best on 6 GB+ GPUs.',
    vramRequiredMb: 5106.67,
    estimatedDownloadBytes: 4100 * MB,
    lowResourceRequired: false,
    requiredFeatures: ['shader-f16'],
    contextWindowSize: 4096,
    sizeTier: 'workstation',
  },
];

export const CURATED_SLM_IDS: ReadonlySet<string> = new Set(
  CURATED_SLM_PROFILES.map((p) => p.modelId)
);

export const CURATED_PROFILE_BY_ID: ReadonlyMap<string, CuratedSlmProfile> = new Map(
  CURATED_SLM_PROFILES.map((p) => [p.modelId, p])
);

export const CURATED_DOWNLOAD_SIZE_OVERRIDES: Readonly<Record<string, number>> = Object.fromEntries(
  CURATED_SLM_PROFILES.map((p) => [p.modelId, p.estimatedDownloadBytes])
);

export const INITIAL_CURATED_WEBLLM_MODELS: readonly WebLlmModelInfo[] = CURATED_SLM_PROFILES.map(
  (profile) => ({
    modelId: profile.modelId,
    label: profile.displayName,
    vramRequiredMb: profile.vramRequiredMb,
    lowResourceRequired: profile.lowResourceRequired,
    requiredFeatures: profile.requiredFeatures,
    supportsFunctionCalling: false,
    estimatedDownloadBytes: profile.estimatedDownloadBytes,
  })
);

export function getCuratedProfile(modelId: string | null | undefined): CuratedSlmProfile | undefined {
  if (!modelId) return undefined;
  return CURATED_PROFILE_BY_ID.get(modelId);
}

export function getSlmShortLabel(modelId: string | null | undefined): string {
  if (!modelId) return 'Qwen 1.5B';
  const curated = CURATED_PROFILE_BY_ID.get(modelId);
  if (curated) return curated.shortLabel;
  return modelId
    .replace(/-Instruct/gi, '')
    .replace(/-it/gi, '')
    .replace(/-q\d+f\d+(_\d+)?/gi, '')
    .replace(/-MLC(-1k)?$/i, '')
    .trim();
}

export function isReasoningSlm(modelId: string | null | undefined): boolean {
  if (!modelId) return false;
  return /deepseek-r1|qwen3(?![._-]?coder)/i.test(modelId);
}

/**
 * Compute adaptive AST prompt and generation budgets based on the active SLM parameter tier
 * and context window constraints (e.g., `-1k` builds).
 */
export function resolveModelTokenBudget(
  modelId: string | null | undefined,
  isOverview: boolean
): SlmTokenBudget {
  const id = modelId || DEFAULT_MODEL;
  const reasoning = isReasoningSlm(id);
  const isCompact1k = /-1k$/i.test(id) || id === PHI_MINI_MODEL;

  if (isCompact1k) {
    return {
      maxPromptTokens: isOverview ? 450 : 620,
      maxOutputTokens: isOverview ? 210 : 200,
      focalMaxChars: 1300,
      maxCandidateChunks: isOverview ? 3 : 4,
      contextWindowSize: 1024,
      isReasoningModel: reasoning,
    };
  }

  // Extract parameter size like "0.5B", "1.5B", "3B", "7B", "8B", "9B", "14B", "360M"
  const paramMatch = id.match(/(\d+(?:\.\d+)?)([BM])\b/i);
  const isExternalApiModel = !/-MLC(-1k)?$/i.test(id) && !CURATED_PROFILE_BY_ID.has(id);
  let billions = isExternalApiModel ? 7.0 : 1.5;
  if (paramMatch) {
    const val = parseFloat(paramMatch[1]);
    billions = paramMatch[2].toUpperCase() === 'M' ? val / 1000 : val;
  }

  const reasoningBonus = reasoning ? 140 : 0;

  if (billions >= 6.5) {
    return {
      maxPromptTokens: isOverview ? 1100 : 2100,
      maxOutputTokens: (isOverview ? 420 : 400) + reasoningBonus,
      focalMaxChars: 3400,
      maxCandidateChunks: isOverview ? 6 : 8,
      contextWindowSize: 4096,
      isReasoningModel: reasoning,
    };
  }

  if (billions >= 2.0) {
    return {
      maxPromptTokens: isOverview ? 800 : 1450,
      maxOutputTokens: (isOverview ? 320 : 300) + reasoningBonus,
      focalMaxChars: 2600,
      maxCandidateChunks: isOverview ? 5 : 6,
      contextWindowSize: 4096,
      isReasoningModel: reasoning,
    };
  }

  // <= 1.5B tiers (0.5B Turbo / 1.5B Balanced)
  return {
    maxPromptTokens: isOverview ? 500 : 900,
    maxOutputTokens: (isOverview ? 240 : 220) + reasoningBonus,
    focalMaxChars: 1800,
    maxCandidateChunks: isOverview ? 4 : 6,
    contextWindowSize: 4096,
    isReasoningModel: reasoning,
  };
}

/**
 * Strip `<think>...</think>` chain-of-thought blocks emitted by reasoning SLMs
 * (including incomplete `<think>...` prefixes while streaming).
 */
export function stripReasoningThinkTags(text: string): string {
  if (!text || !/<\/?think>/i.test(text)) return text;
  // Remove complete <think>...</think> blocks
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  // If an orphaned closing </think> appears without an opening tag, strip everything up to it
  const orphanCloseIdx = cleaned.search(/<\/think>/i);
  if (orphanCloseIdx !== -1 && cleaned.search(/<think>/i) === -1) {
    cleaned = cleaned.slice(orphanCloseIdx + '</think>'.length);
  }
  // If an unclosed <think>... block is currently streaming, hide everything after <think>
  const unclosedIdx = cleaned.search(/<think>/i);
  if (unclosedIdx !== -1) {
    cleaned = cleaned.slice(0, unclosedIdx);
  }
  return cleaned.trimStart();
}

export function formatBytesCompact(bytes: number | undefined | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'Unknown';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / MB;
  return `${Math.round(mb)} MB`;
}

export function formatVramMb(vramMb: number | undefined | null): string {
  if (!vramMb || !Number.isFinite(vramMb) || vramMb <= 0) return 'Unknown VRAM';
  if (vramMb >= 1024) return `${(vramMb / 1024).toFixed(1)} GB VRAM`;
  return `${Math.round(vramMb)} MB VRAM`;
}
