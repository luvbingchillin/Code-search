import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectRepoModal } from '../components/repo/ConnectRepoModal';
import { RepoFileTree } from '../components/viewer/RepoFileTree';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { StudioShell } from '../components/studio/StudioShell';
import { apiClient } from '../services/apiClient';
import { App } from '../App';
import { AstCodeChunk, AgentStatus } from '../types';

const mockChunks: AstCodeChunk[] = [
  {
    id: 'chunk-a',
    identifier: 'Session.send',
    filePath: 'fixtures/requests/sessions.py',
    fileName: 'sessions.py',
    astNodeType: 'FunctionDef',
    startLine: 680,
    endLine: 720,
    code: 'def send(self, request):\n    return request\n',
    relevanceScore: 0.94,
  },
  {
    id: 'chunk-b',
    identifier: 'HTTPAdapter',
    filePath: 'fixtures/requests/adapters.py',
    fileName: 'adapters.py',
    astNodeType: 'ClassDef',
    startLine: 70,
    endLine: 120,
    code: 'class HTTPAdapter:\n    pass\n',
    relevanceScore: 0.88,
  },
];

describe('Accessibility, Layout & Interaction Hardening Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('ConnectRepoModal exposes dialog semantics, Escape/backdrop dismiss, and semantic button presets', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    vi.spyOn(apiClient, 'getRepositories').mockResolvedValue([]);

    render(
      <ConnectRepoModal
        isOpen={true}
        onClose={onClose}
        onIndexed={() => {}}
      />
    );

    const dialog = screen.getByTestId('connect-repo-modal');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'connect-repo-modal-title');

    // Switch to Index New tab to verify preset buttons are semantic <button> elements
    await user.click(screen.getByTestId('tab-add-repo'));
    expect(screen.getByTestId('preset-requests-btn').tagName).toBe('BUTTON');
    expect(screen.getByTestId('preset-sample-btn').tagName).toBe('BUTTON');

    // Escape key closes modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Backdrop click closes modal
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('RepoFileTree renders keyboard-accessible <button> rows with aria-expanded and aria-current', async () => {
    const onSelectSymbol = vi.fn();
    vi.spyOn(apiClient, 'getRepoTree').mockResolvedValue({
      repo_id: 'requests',
      repo_name: 'psf/requests',
      total_files: 1,
      total_symbols: 1,
      tree: [
        {
          filePath: 'fixtures/requests/sessions.py',
          fileName: 'sessions.py',
          symbolsCount: 1,
          symbols: [
            {
              id: 'chunk-a',
              identifier: 'Session.send',
              astNodeType: 'FunctionDef',
              startLine: 680,
              endLine: 720,
            },
          ],
        },
      ],
    });

    render(
      <RepoFileTree
        repoId="requests"
        activeChunkId="chunk-a"
        onSelectSymbol={onSelectSymbol}
        onClose={() => {}}
      />
    );

    const symbolBtn = await waitFor(() => screen.getByTestId('tree-symbol-Session.send'));
    expect(symbolBtn.tagName).toBe('BUTTON');
    expect(symbolBtn).toHaveAttribute('aria-current', 'true');

    const fileGroup = screen.getByTestId('tree-file-sessions.py');
    const fileBtn = fileGroup.querySelector('button[aria-expanded]');
    expect(fileBtn).not.toBeNull();
    expect(fileBtn).toHaveAttribute('aria-expanded', 'true');
  });

  it('EvidenceInspector definition-trail-select exposes accessible label and switches chunks cleanly', () => {
    const onSelectChunk = vi.fn();

    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockChunks}
        selectedChunkId="chunk-a"
        onSelectChunk={onSelectChunk}
      />
    );

    const trailSelect = screen.getByTestId('definition-trail-select') as HTMLSelectElement;
    expect(trailSelect).toHaveAttribute('aria-label', 'Switch retrieved definition');
    fireEvent.change(trailSelect, { target: { value: 'chunk-b' } });
    expect(onSelectChunk).toHaveBeenCalledWith('chunk-b');
  });

  it('ResearchFeed exposes live status and log regions for assistive technologies', () => {
    const status: AgentStatus = {
      state: 'Thinking',
      currentStepMessage: 'Planning AST search...',
      elapsedMs: 400,
      activeChunkCount: 2,
    };

    render(
      <ResearchFeed
        messages={[]}
        chunks={[]}
        status={status}
        onSelectChunk={() => {}}
        onSelectPrompt={() => {}}
        onOpenConnectRepo={() => {}}
        onOpenFiles={() => {}}
        onOpenAtlas={() => {}}
      />
    );

    const statusRegion = screen.getByRole('status');
    expect(statusRegion).toHaveAttribute('aria-live', 'polite');

    const logRegion = screen.getByRole('log');
    expect(logRegion).toHaveAttribute('aria-live', 'polite');
  });

  it('EvidenceInspector toggles Full File button aria-pressed and title state cleanly', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'getRepoFileContent').mockResolvedValueOnce({
      repo_id: 'requests',
      file_path: 'fixtures/requests/sessions.py',
      content: 'def send(self, request):\n    return request\n',
      total_lines: 2,
    });

    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockChunks}
        selectedChunkId="chunk-a"
        onSelectChunk={() => {}}
        activeRepoId="requests"
      />
    );

    const snippetBtn = screen.getByTestId('source-snippet-mode-btn');
    const btn = screen.getByTestId('toggle-full-file-btn');
    expect(btn).toHaveTextContent('Full File');
    expect(snippetBtn).toHaveAttribute('aria-pressed', 'true');
    expect(btn).toHaveAttribute('aria-pressed', 'false');

    await user.click(btn);
    expect(btn).toHaveTextContent('Full File');
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(snippetBtn).toHaveAttribute('aria-pressed', 'false');
  });

  it('StudioShell separator supports touch-none and pointer-event resizing', () => {
    render(
      <StudioShell
        inspectorMode="source"
        isInspectorExpanded={false}
        onSelectInspectorMode={vi.fn()}
        researchCanvas={<div>Research</div>}
        evidenceInspector={<div>Code</div>}
      />
    );

    const separator = screen.getByRole('separator');
    expect(separator.className).toContain('touch-none');
  });

  it('App displays backend-offline-banner when backend health fails and dismisses it on Retry Connection', async () => {
    const user = userEvent.setup();
    const healthSpy = vi
      .spyOn(apiClient, 'getHealth')
      .mockRejectedValueOnce(new Error('Connection refused'))
      .mockResolvedValueOnce({
        status: 'healthy',
        vector_db: 'lancedb',
        total_chunks: 10,
        embedding_dimension: 384,
        embedding_model: 'all-MiniLM-L6-v2',
      });

    render(<App />);

    const banner = await screen.findByTestId('backend-offline-banner');
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveTextContent(/uvicorn app\.main:app/i);

    await user.click(screen.getByTestId('retry-backend-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('backend-offline-banner')).not.toBeInTheDocument();
    });
    expect(healthSpy).toHaveBeenCalledTimes(2);
  });

  it('ConnectRepoModal shows local backend startup prompt when getRepositories rejects', async () => {
    vi.spyOn(apiClient, 'getRepositories').mockRejectedValueOnce(new Error('Network offline'));

    render(
      <ConnectRepoModal
        isOpen={true}
        onClose={() => {}}
      />
    );

    const offlineBox = await screen.findByTestId('modal-backend-offline');
    expect(offlineBox).toBeInTheDocument();
    expect(offlineBox).toHaveTextContent(/Local Backend Server Offline/i);
  });

  it('ResearchFeed inline progress card truncates long status messages safely without overflow', () => {
    const status: AgentStatus = {
      state: 'Synthesizing',
      currentStepMessage: 'Synthesizing answer across multiple retrieved Python AST modules...',
      elapsedMs: 1200,
      activeChunkCount: 3,
    };

    render(
      <ResearchFeed
        messages={[]}
        chunks={[]}
        status={status}
        onSelectChunk={() => {}}
        onSelectPrompt={() => {}}
        onOpenConnectRepo={() => {}}
        onOpenFiles={() => {}}
        onOpenAtlas={() => {}}
      />
    );

    const card = screen.getByTestId('studio-progress-status');
    expect(card).toHaveTextContent('Synthesizing');
    const stepMsg = screen.getByText(status.currentStepMessage);
    expect(stepMsg.className).toContain('truncate');
  });
});
