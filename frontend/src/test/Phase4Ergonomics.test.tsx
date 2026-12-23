import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { ResearchComposer } from '../components/studio/ResearchComposer';
import { RepoBriefing } from '../components/studio/RepoBriefing';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import { apiClient } from '../services/apiClient';
import { mockAstChunks } from '../services/mockAstData';

describe('Phase 4 Everyday Developer Ergonomics Suite', () => {
  it('toggles Full File view in EvidenceInspector and renders complete file lines', async () => {
    const user = userEvent.setup();
    const fullFileSpy = vi.spyOn(apiClient, 'getRepoFileContent').mockResolvedValueOnce({
      repo_id: 'requests',
      file_path: 'fastapi/dependencies/utils.py',
      content: '# Module header\nCONSTANT = 42\n\ndef solve_dependencies():\n    return CONSTANT\n',
      total_lines: 5,
    });

    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={[mockAstChunks[0]]}
        selectedChunkId={mockAstChunks[0].id}
        onSelectChunk={vi.fn()}
        activeRepoId="requests"
      />
    );

    const toggleBtn = screen.getByTestId('toggle-full-file-btn');
    await user.click(toggleBtn);

    await waitFor(() => {
      expect(fullFileSpy).toHaveBeenCalledWith(
        'requests',
        mockAstChunks[0].filePath,
        expect.objectContaining({ throwOnError: true })
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('code-display')).toHaveTextContent('CONSTANT = 42');
    });

    await user.click(toggleBtn);
    await waitFor(() => {
      expect(screen.getByTestId('code-display')).not.toHaveTextContent('CONSTANT = 42');
    });

    fullFileSpy.mockRestore();
  });

  it('steps through in-code search matches with Next/Prev buttons', async () => {
    const user = userEvent.setup();
    const multiMatchChunk = {
      ...mockAstChunks[0],
      code: 'def foo():\n    x = token\n    y = token\n    return token\n',
    };

    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={[multiMatchChunk]}
        selectedChunkId={multiMatchChunk.id}
        onSelectChunk={vi.fn()}
        activeRepoId="requests"
      />
    );

    await user.click(screen.getByTestId('open-code-search-btn'));
    const input = screen.getByTestId('code-search-input');
    await user.type(input, 'token');

    await waitFor(() => {
      expect(screen.getByTestId('search-match-count')).toHaveTextContent('1/3');
    });

    await user.click(screen.getByTestId('search-next-match-btn'));
    expect(screen.getByTestId('search-match-count')).toHaveTextContent('2/3');

    await user.click(screen.getByTestId('search-prev-match-btn'));
    expect(screen.getByTestId('search-match-count')).toHaveTextContent('1/3');
  });

  it('includes /overview in ResearchComposer slash command autocomplete', async () => {
    const user = userEvent.setup();
    const handleSubmit = vi.fn();

    render(
      <ResearchComposer
        status={{ state: 'Idle', currentStepMessage: 'Ready', elapsedMs: 0, activeChunkCount: 0 }}
        onSubmit={handleSubmit}
        onCancel={vi.fn()}
        hasActiveRepo={true}
        activeRepoName="psf/requests"
      />
    );

    const textarea = screen.getByTestId('chat-input-textarea');
    await user.type(textarea, '/ov');

    const overviewOption = await screen.findByTestId('slash-cmd-overview');
    expect(overviewOption).toBeInTheDocument();
    await user.click(overviewOption);

    expect(handleSubmit).toHaveBeenCalledWith('/overview');
  });

  it('keeps connected RepoBriefing minimal while exposing quick actions for custom repositories', () => {
    const manifest =
      'billing_engine is a Python codebase.\nCore Components:\n- InvoiceLedger: Tracks invoices.\n- PaymentGateway: Charges cards.';
    render(
      <RepoBriefing
        activeRepo={{
          id: 'billing_engine',
          name: 'billing_engine',
          path: 'repos/billing_engine',
          chunksCount: 12,
          manifest,
        }}
        webLLMStatus="unloaded"
        selectedModelLabel="Qwen 1.5B"
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onLoadWebLLM={vi.fn()}
      />
    );

    expect(screen.getByText('billing_engine')).toBeInTheDocument();
    expect(screen.getByTestId('briefing-load-slm-btn')).toHaveTextContent('Load Qwen 1.5B');
    expect(screen.getByTestId('briefing-open-atlas-btn')).toHaveTextContent('Explore Code Map');
    expect(screen.getByTestId('briefing-overview-btn')).toHaveTextContent('Run /overview');
    // Compact instant overview card shows manifest summary and clickable core component chips
    expect(screen.getByTestId('briefing-instant-overview')).toBeInTheDocument();
    expect(screen.getByText(/billing_engine is a Python codebase/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'InvoiceLedger' })).toBeInTheDocument();
  });

  it('renders live streaming token preview inside ResearchFeed during synthesis', () => {
    render(
      <ResearchFeed
        messages={[]}
        chunks={[]}
        status={{
          state: 'Synthesizing',
          currentStepMessage: 'Synthesizing response...',
          elapsedMs: 320,
          activeChunkCount: 1,
        }}
        streamingTokens="Session.send dispatches the PreparedRequest via HTTPAdapter."
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );

    const progress = screen.getByTestId('studio-progress-status');
    expect(progress).toBeInTheDocument();
    expect(progress).toHaveTextContent('Synthesizing');
    expect(progress).toHaveTextContent('Synthesizing response...');
    expect(screen.getByTestId('live-streaming-preview')).toHaveTextContent(
      'PreparedRequest via HTTPAdapter'
    );
  });

  it('renders backticked active symbols in ResearchFeed as clickable inline-symbol buttons', async () => {
    const user = userEvent.setup();
    const onSelectChunk = vi.fn();
    const targetChunk = {
      ...mockAstChunks[0],
      id: 'chunk-inline-1',
      identifier: 'solve_dependencies',
    };

    render(
      <ResearchFeed
        messages={[
          {
            id: 'msg-inline-1',
            role: 'assistant',
            content: 'Inspect `solve_dependencies` for how parameters resolve.',
            timestamp: '12:05 PM',
          },
        ]}
        chunks={[targetChunk]}
        status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 10, activeChunkCount: 1 }}
        onSelectChunk={onSelectChunk}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );

    const inlineBtn = screen.getByTestId('inline-symbol-chunk-inline-1');
    expect(inlineBtn).toHaveTextContent('solve_dependencies');
    await user.click(inlineBtn);
    expect(onSelectChunk).toHaveBeenCalledWith('chunk-inline-1');
  });
});
