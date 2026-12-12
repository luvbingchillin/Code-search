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
    const prompts = buildRepoStarterQueries('requests');
    expect(prompts).toEqual(REPO_SUGGESTIONS.requests);
    expect(prompts).toContain('Where is Session.send defined?');
    expect(prompts).toContain('How does SessionRedirectMixin handle 3xx redirects?');
    expect(prompts).toContain('Where is CaseInsensitiveDict defined?');
    expect(prompts).toContain('Show HTTPAdapter send and build_response');
  });

  it('handles case-insensitivity for activeRepoId (e.g. "REQUESTS" and "Sample_Codebase")', () => {
    expect(buildRepoStarterQueries('REQUESTS')).toEqual(REPO_SUGGESTIONS.requests);
    expect(buildRepoStarterQueries('Sample_Codebase')).toEqual(REPO_SUGGESTIONS.sample_codebase);
  });

  it('renders clean connected briefing with compact repo pill, 1-click Load SLM, and Code Map actions', () => {
    const onDisconnect = vi.fn();
    render(
      <RepoBriefing
        activeRepo={sampleRepo}
        webLLMStatus="unloaded"
        selectedModelLabel="Qwen 1.5B"
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onDisconnectRepo={onDisconnect}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onLoadWebLLM={vi.fn()}
      />
    );

    expect(screen.getByTestId('studio-repo-briefing')).toBeInTheDocument();
    expect(screen.getByText('sample_codebase')).toBeInTheDocument();
    expect(screen.getByTestId('briefing-load-slm-btn')).toHaveTextContent('Load Qwen 1.5B');
    expect(screen.getByTestId('briefing-open-atlas-btn')).toHaveTextContent('Explore Code Map');
    expect(screen.getByTestId('briefing-overview-btn')).toHaveTextContent('Run /overview');
    expect(screen.queryByTestId('briefing-starter-btn')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('briefing-disconnect-repo-btn'));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it('fires onSelectPrompt with /overview when clicking Run /overview', () => {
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

    // Minimal canvas does not dump verbose manifest summaries or Core Components
    expect(screen.queryByText(/Core components:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Elegant HTTP library/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('briefing-overview-btn'));
    expect(handleSelect).toHaveBeenCalledTimes(1);
    expect(handleSelect).toHaveBeenCalledWith('/overview', { searchMode: 'hybrid' });
  });

  it('disables action triggers when disabled is true', () => {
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

    expect(screen.getByTestId('briefing-overview-btn')).toBeDisabled();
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
