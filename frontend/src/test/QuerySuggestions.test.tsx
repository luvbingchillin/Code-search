import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  REPO_SUGGESTIONS,
  DEFAULT_SUGGESTIONS,
  buildRepoStarterQueries,
} from '../utils/repoSuggestions';
import { RepoBriefing } from '../components/studio/RepoBriefing';
import { ResearchComposer } from '../components/studio/ResearchComposer';
import { AgentStatus, RepositoryItem } from '../types';

describe('RepoBriefing & Starter Queries Acceptance Suite', () => {
  const requestsRepo: RepositoryItem = {
    id: 'requests',
    name: 'psf/requests',
    path: 'fixtures/requests',
    chunksCount: 284,
    manifest: '# psf/requests\nElegant HTTP library for Python.\n- Session\n- PreparedRequest',
  };

  const sampleRepo: RepositoryItem = {
    id: 'sample_codebase',
    name: 'sample_codebase',
    path: 'backend/sample_codebase',
    chunksCount: 16,
  };

  it('builds default suggestions when activeRepo is null', () => {
    const prompts = buildRepoStarterQueries(undefined, undefined, undefined);
    expect(prompts).toEqual(DEFAULT_SUGGESTIONS);
  });

  it('builds requests-specific starter prompts when activeRepoId is "requests"', () => {
    render(
      <RepoBriefing
        activeRepo={requestsRepo}
        webLLMStatus="unloaded"
        selectedModelLabel="Qwen 1.5B"
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onLoadWebLLM={vi.fn()}
      />
    );

    const chips = screen.getAllByTestId('briefing-starter-btn');
    expect(chips).toHaveLength(REPO_SUGGESTIONS.requests.length);
    expect(screen.getByText('Where is Session.send defined?')).toBeInTheDocument();
    expect(screen.getByText('How does SessionRedirectMixin handle 3xx redirects?')).toBeInTheDocument();
    expect(screen.getByText('Where is CaseInsensitiveDict defined?')).toBeInTheDocument();
    expect(screen.getByText('Show HTTPAdapter send and build_response')).toBeInTheDocument();
  });

  it('handles case-insensitivity for activeRepoId (e.g. "REQUESTS" and "Sample_Codebase")', () => {
    expect(buildRepoStarterQueries('REQUESTS')).toEqual(REPO_SUGGESTIONS.requests);
    expect(buildRepoStarterQueries('Sample_Codebase')).toEqual(REPO_SUGGESTIONS.sample_codebase);
  });

  it('renders sample_codebase starter prompts when activeRepo is connected', () => {
    render(
      <RepoBriefing
        activeRepo={sampleRepo}
        webLLMStatus="unloaded"
        selectedModelLabel="Qwen 1.5B"
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onLoadWebLLM={vi.fn()}
      />
    );

    const chips = screen.getAllByTestId('briefing-starter-btn');
    expect(chips).toHaveLength(REPO_SUGGESTIONS.sample_codebase.length);
    expect(screen.getByText('Show DataProcessingService class and methods')).toBeInTheDocument();
    expect(screen.getByText('Find calculate_statistics and async generator')).toBeInTheDocument();
  });

  it('fires onSelectPrompt callback with exact starter query on click', () => {
    const handleSelect = vi.fn();
    render(
      <RepoBriefing
        activeRepo={requestsRepo}
        webLLMStatus="unloaded"
        selectedModelLabel="Qwen 1.5B"
        onSelectPrompt={handleSelect}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onLoadWebLLM={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText('How does SessionRedirectMixin handle 3xx redirects?'));
    expect(handleSelect).toHaveBeenCalledTimes(1);
    expect(handleSelect).toHaveBeenCalledWith(
      'How does SessionRedirectMixin handle 3xx redirects?'
    );
  });

  it('disables starter buttons and action triggers when disabled is true', () => {
    render(
      <RepoBriefing
        activeRepo={requestsRepo}
        webLLMStatus="unloaded"
        selectedModelLabel="Qwen 1.5B"
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onLoadWebLLM={vi.fn()}
        disabled={true}
      />
    );

    screen.getAllByTestId('briefing-starter-btn').forEach((btn) => {
      expect(btn).toBeDisabled();
    });
  });

  it('uses selectedModelLabel dynamically in ResearchComposer webllm-loading-banner and submit label', () => {
    const baseStatus: AgentStatus = {
      state: 'Idle',
      currentStepMessage: 'Ready',
      elapsedMs: 0,
      activeChunkCount: 0,
    };

    const { rerender } = render(
      <ResearchComposer
        status={baseStatus}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        webLLMProgress={42}
        webLLMStatus="loading"
        selectedModelLabel="Qwen 3B"
      />
    );

    expect(screen.getByTestId('webllm-loading-banner')).toHaveTextContent('Qwen 3B');
    expect(screen.getByTestId('chat-send-btn')).toHaveTextContent('Search');

    rerender(
      <ResearchComposer
        status={baseStatus}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        webLLMStatus="ready"
        selectedModelLabel="Qwen 3B"
      />
    );

    expect(screen.getByTestId('chat-send-btn')).toHaveTextContent('Ask Code');
  });
});
