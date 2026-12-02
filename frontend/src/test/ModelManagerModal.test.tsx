import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import type { ModelFitAssessment } from '@nemoir/web-runtime';
import { ModelManagerModal } from '../components/model/ModelManagerModal';
import { UseWebLLMReturn } from '../types';
import {
  CODER_7B_MODEL,
  INITIAL_CURATED_WEBLLM_MODELS,
  LLAMA_3B_MODEL,
  PHI_MINI_MODEL,
  PRECISION_MODEL,
  TURBO_MODEL,
  resolveModelTokenBudget,
  stripReasoningThinkTags,
} from '../utils/slmCatalog';

describe('Multi-SLM ModelManagerModal & Catalog Budgets Suite', () => {
  let mockWebLLM: UseWebLLMReturn;

  beforeEach(() => {
    vi.clearAllMocks();
    mockWebLLM = {
      status: 'unloaded',
      progress: 0,
      progressText: 'WebLLM engine unloaded',
      currentModel: PRECISION_MODEL,
      error: null,
      isWebGPUSupported: true,
      engine: null,
      loadModel: vi.fn().mockResolvedValue(undefined),
      generate: vi.fn().mockResolvedValue('OK'),
      generateStream: vi.fn().mockResolvedValue('OK'),
      initEngine: vi.fn().mockResolvedValue(undefined),
      interrupt: vi.fn(),
      unload: vi.fn().mockResolvedValue(undefined),
      models: [
        ...INITIAL_CURATED_WEBLLM_MODELS,
        {
          modelId: 'Qwen3-4B-q4f16_1-MLC',
          label: 'Qwen3 4B',
          vramRequiredMb: 3432,
          lowResourceRequired: true,
          requiredFeatures: ['shader-f16'],
          estimatedDownloadBytes: 2.5 * 1024 * 1024 * 1024,
        },
      ],
      cachedModels: [TURBO_MODEL],
      deviceCapabilities: {
        webgpu: {
          available: true,
          adapterInfo: 'Apple M2 GPU',
          shaderF16Supported: true,
          maxStorageBufferBindingSize: 2 * 1024 * 1024 * 1024,
          probeError: false,
        },
        storage: {
          supported: true,
          quota: 10 * 1024 * 1024 * 1024,
          usage: 7.5 * 1024 * 1024 * 1024,
          available: 2.5 * 1024 * 1024 * 1024, // 2.5 GB available -> warns on 7B (~4 GB)!
        },
      },
      getModelFit: vi.fn((id: string): ModelFitAssessment => {
        if (id === TURBO_MODEL) {
          return {
            modelId: id,
            category: 'recommended',
            isCached: true,
            message: 'Cached and lightweight; recommended.',
          };
        }
        if (id === CODER_7B_MODEL) {
          return {
            modelId: id,
            category: 'oversized_vram',
            isCached: false,
            message: 'Browser storage may be insufficient.',
          };
        }
        return {
          modelId: id,
          category: 'likely_ok',
          isCached: false,
          message: 'Should run on modest hardware.',
        };
      }),
      selectModel: vi.fn().mockResolvedValue(undefined),
      refreshCatalogAndCache: vi.fn().mockResolvedValue(undefined),
      retryLoad: vi.fn().mockResolvedValue(undefined),
      deleteModelCache: vi.fn().mockResolvedValue(undefined),
      clearAllModelCaches: vi.fn().mockResolvedValue({ deletedIds: [TURBO_MODEL], failures: [] }),
    };
  });

  it('renders the curated 6-model coding shortlist grouped into Cached vs Available', () => {
    render(<ModelManagerModal isOpen={true} onClose={vi.fn()} webLLM={mockWebLLM} />);

    expect(mockWebLLM.refreshCatalogAndCache).toHaveBeenCalledTimes(1);

    const cachedGroup = screen.getByTestId('model-group-cached');
    expect(within(cachedGroup).getByTestId(`model-card-${TURBO_MODEL}`)).toBeInTheDocument();

    const availableGroup = screen.getByTestId('model-group-available');
    expect(within(availableGroup).getByTestId(`model-card-${PRECISION_MODEL}`)).toBeInTheDocument();
    expect(within(availableGroup).getByTestId(`model-card-${LLAMA_3B_MODEL}`)).toBeInTheDocument();
    expect(within(availableGroup).getByTestId(`model-card-${PHI_MINI_MODEL}`)).toBeInTheDocument();
    expect(within(availableGroup).getByTestId(`model-card-${CODER_7B_MODEL}`)).toBeInTheDocument();

    // Non-curated WebLLM models stay hidden until toggle-all is enabled
    expect(screen.queryByTestId('model-card-Qwen3-4B-q4f16_1-MLC')).not.toBeInTheDocument();
  });

  it('shows hardware fit badges and storage quota warning for oversized downloads', () => {
    render(<ModelManagerModal isOpen={true} onClose={vi.fn()} webLLM={mockWebLLM} />);

    expect(screen.getByTestId(`model-fit-badge-${TURBO_MODEL}`)).toHaveTextContent('Recommended');
    expect(screen.getByTestId(`model-fit-badge-${CODER_7B_MODEL}`)).toHaveTextContent(
      'High VRAM Risk'
    );
    expect(screen.getByTestId(`storage-warning-${CODER_7B_MODEL}`)).toBeInTheDocument();
  });

  it('invokes loadModel when clicking Load Cached or Download & Load, and deleteModelCache on Delete', async () => {
    const user = userEvent.setup();
    render(<ModelManagerModal isOpen={true} onClose={vi.fn()} webLLM={mockWebLLM} />);

    await user.click(screen.getByTestId(`select-load-model-${LLAMA_3B_MODEL}`));
    expect(mockWebLLM.loadModel).toHaveBeenCalledWith(LLAMA_3B_MODEL);

    await user.click(screen.getByTestId(`delete-model-cache-${TURBO_MODEL}`));
    expect(mockWebLLM.deleteModelCache).not.toHaveBeenCalled();

    await user.click(screen.getByTestId(`confirm-delete-model-cache-${TURBO_MODEL}`));
    expect(mockWebLLM.deleteModelCache).toHaveBeenCalledWith(TURBO_MODEL);
  });

  it('requires two-step confirmation before calling clearAllModelCaches', async () => {
    const user = userEvent.setup();
    render(<ModelManagerModal isOpen={true} onClose={vi.fn()} webLLM={mockWebLLM} />);

    await user.click(screen.getByTestId('clear-all-models-btn'));
    expect(mockWebLLM.clearAllModelCaches).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('confirm-clear-all-models-btn'));
    expect(mockWebLLM.clearAllModelCaches).toHaveBeenCalledTimes(1);
  });

  it('renders corrupt-cache recovery banner and calls retryLoad({ cleanCache: true, freshWorker: true })', async () => {
    const user = userEvent.setup();
    const errorWebLLM: UseWebLLMReturn = {
      ...mockWebLLM,
      status: 'error',
      error: 'Cache.add() failed',
      classifiedError: {
        modelId: PRECISION_MODEL,
        phase: 'weight_shard',
        message: 'Cache.add() encountered a network error',
        suggestsCorruptCache: true,
      },
    };

    render(<ModelManagerModal isOpen={true} onClose={vi.fn()} webLLM={errorWebLLM} />);

    expect(screen.getByTestId('model-error-recovery-banner')).toHaveTextContent('weight_shard');
    await user.click(screen.getByTestId('clean-cache-retry-btn'));

    expect(errorWebLLM.retryLoad).toHaveBeenCalledWith(PRECISION_MODEL, {
      cleanCache: true,
      freshWorker: true,
    });
  });

  it('expands full prebuilt catalog on "Show all WebLLM models" toggle and filters by search', async () => {
    const user = userEvent.setup();
    render(<ModelManagerModal isOpen={true} onClose={vi.fn()} webLLM={mockWebLLM} />);

    await user.click(screen.getByTestId('toggle-all-models-btn'));
    expect(screen.getByTestId('model-card-Qwen3-4B-q4f16_1-MLC')).toBeInTheDocument();

    await user.type(screen.getByTestId('search-models-input'), 'Qwen3');
    expect(screen.getByTestId('model-card-Qwen3-4B-q4f16_1-MLC')).toBeInTheDocument();
    expect(screen.queryByTestId(`model-card-${LLAMA_3B_MODEL}`)).not.toBeInTheDocument();
  });

  it('scales AST prompt & output token budgets appropriately across 1K, 1.5B, 3B, 7B, and reasoning SLMs', () => {
    const compact1k = resolveModelTokenBudget(PHI_MINI_MODEL, false);
    const balanced15b = resolveModelTokenBudget(PRECISION_MODEL, false);
    const pro3b = resolveModelTokenBudget(LLAMA_3B_MODEL, false);
    const workstation7b = resolveModelTokenBudget(CODER_7B_MODEL, false);
    const reasoningQwen3 = resolveModelTokenBudget('Qwen3-4B-q4f16_1-MLC', false);

    expect(compact1k.contextWindowSize).toBe(1024);
    expect(compact1k.maxPromptTokens + compact1k.maxOutputTokens).toBeLessThan(950);
    expect(pro3b.maxPromptTokens).toBeGreaterThan(balanced15b.maxPromptTokens);
    expect(workstation7b.maxPromptTokens).toBeGreaterThan(pro3b.maxPromptTokens);
    expect(reasoningQwen3.isReasoningModel).toBe(true);
    expect(reasoningQwen3.maxOutputTokens).toBeGreaterThan(pro3b.maxOutputTokens);
  });

  it('strips both completed and in-progress streaming <think> tags cleanly', () => {
    expect(stripReasoningThinkTags('<think>step 1\nstep 2</think>\nReal answer.')).toBe(
      'Real answer.'
    );
    expect(stripReasoningThinkTags('<think>still thinking...')).toBe('');
    expect(stripReasoningThinkTags('Plain AST explanation')).toBe('Plain AST explanation');
  });
});
