import { describe, it, expect, vi, beforeEach } from 'vitest';
import React, { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { mockAstChunks } from './fixtures/mockData';
import { apiClient } from '../services/apiClient';
import { getMockStrataGraph } from '../services/mockStrataData';
import { AstCodeChunk } from '../types';

const InspectorHarness: React.FC<{
  chunks?: AstCodeChunk[];
  selectedChunkId?: string | null;
  onSelectChunk?: (id: string) => void;
  activeRepoId?: string | null;
  citedChunks?: string[];
  initialMode?: 'files' | 'source' | 'strata' | 'notes';
  onModeChanged?: (mode: 'files' | 'source' | 'strata' | 'notes') => void;
}> = ({
  chunks = mockAstChunks,
  selectedChunkId = mockAstChunks[0].id,
  onSelectChunk = () => {},
  activeRepoId,
  citedChunks,
  initialMode = 'source',
  onModeChanged,
}) => {
  const [mode, setMode] = useState<'files' | 'source' | 'strata' | 'notes'>(initialMode);
  return (
    <EvidenceInspector
      mode={mode}
      onChangeMode={(next) => {
        setMode(next);
        onModeChanged?.(next);
      }}
      onClose={vi.fn()}
      isExpanded={false}
      onToggleExpand={vi.fn()}
      chunks={chunks}
      selectedChunkId={selectedChunkId}
      onSelectChunk={onSelectChunk}
      activeRepoId={activeRepoId}
      citedChunks={citedChunks}
    />
  );
};

describe('3D Strata Code Dependency Model UI Integration Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    vi.spyOn(apiClient, 'getRepoStrataGraph').mockImplementation(async (repoId: string) =>
      getMockStrataGraph(repoId)
    );
  });

  describe('1. EvidenceInspector View Mode Toggle', () => {
    it('renders view mode toggle with Source and 3D Strata buttons', () => {
      render(<InspectorHarness />);

      const toggle = screen.getByRole('group', { name: 'Code panel mode' });
      expect(toggle).toBeInTheDocument();

      const codeBtn = screen.getByTestId('view-mode-code-btn');
      const strataBtn = screen.getByTestId('view-mode-strata-btn');

      expect(codeBtn).toBeInTheDocument();
      expect(strataBtn).toBeInTheDocument();
      expect(codeBtn).toHaveTextContent('Source');
      expect(strataBtn).toHaveTextContent('Code Map');
    });

    it('invokes onChangeMode when clicking toggle buttons', async () => {
      const user = userEvent.setup();
      const handleMode = vi.fn();
      render(<InspectorHarness onModeChanged={handleMode} />);

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      expect(handleMode).toHaveBeenCalledWith('strata');

      await user.click(screen.getByTestId('view-mode-code-btn'));
      expect(handleMode).toHaveBeenCalledWith('source');
    });

    it('sets aria-pressed correctly when mode is strata', () => {
      render(<InspectorHarness initialMode="strata" />);

      expect(screen.getByTestId('view-mode-code-btn')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('view-mode-strata-btn')).toHaveAttribute('aria-pressed', 'true');
    });
  });

  describe('2. EvidenceInspector View Switching & Rendering', () => {
    it('defaults to source view rendering CodeDisplay', () => {
      render(<InspectorHarness />);

      expect(screen.getByTestId('code-display')).toBeInTheDocument();
      expect(screen.queryByTestId('strata-canvas')).not.toBeInTheDocument();
    });

    it('switches to Code Map (default 2D Flow) and allows switching to 3D Strata', async () => {
      const user = userEvent.setup();
      render(<InspectorHarness activeRepoId="requests" />);

      await user.click(screen.getByTestId('view-mode-strata-btn'));

      expect(await screen.findByTestId('architecture-flow-canvas')).toBeInTheDocument();
      expect(screen.queryByTestId('code-display')).not.toBeInTheDocument();

      await user.click(screen.getByTestId('codemap-mode-strata3d'));
      expect(await screen.findByTestId('strata-canvas')).toBeInTheDocument();
    });

    it('switches back to source view when clicking Source toggle button', async () => {
      const user = userEvent.setup();
      render(<InspectorHarness />);

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      expect(screen.getByTestId('architecture-flow-canvas')).toBeInTheDocument();

      await user.click(screen.getByTestId('view-mode-code-btn'));
      expect(screen.getByTestId('code-display')).toBeInTheDocument();
    });
  });

  describe('3. Agent Citation Highlighting in Strata View', () => {
    it('illuminates cited nodes and dims unreferenced nodes in 3D Strata view', async () => {
      const user = userEvent.setup();
      render(
        <InspectorHarness
          activeRepoId="requests"
          citedChunks={['requests:Session']}
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      await user.click(screen.getByTestId('codemap-mode-strata3d'));
      expect(await screen.findByTestId('strata-canvas')).toBeInTheDocument();

      const sessionNode = screen.getByTestId('strata-node-requests:Session');
      expect(sessionNode).toBeInTheDocument();
      expect(sessionNode.className).toContain('text-accent');

      const adapterNode = screen.getByTestId('strata-node-requests:HTTPAdapter');
      expect(adapterNode).toBeInTheDocument();
      expect(adapterNode.className).toContain('text-ink-muted');
    });
  });

  describe('4. Node Inspector Popup & Bidirectional Navigation', () => {
    it('opens node inspector popup on click showing symbol details and callees', async () => {
      const user = userEvent.setup();
      const handleSelectChunk = vi.fn();

      render(
        <InspectorHarness
          selectedChunkId={null}
          onSelectChunk={handleSelectChunk}
          activeRepoId="requests"
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      await user.click(screen.getByTestId('codemap-mode-strata3d'));

      const sessionNode = await screen.findByTestId('strata-node-requests:Session');
      await user.click(sessionNode);

      expect(handleSelectChunk).toHaveBeenCalledWith('requests:Session');

      const inspector = screen.getByTestId('strata-node-inspector');
      expect(inspector).toBeInTheDocument();
      expect(inspector).toHaveTextContent('Session');
      expect(inspector).toHaveTextContent('fixtures/requests/sessions.py');
      expect(inspector).toHaveTextContent('Class');
      expect(inspector).toHaveTextContent('Called By');
      expect(inspector).toHaveTextContent('Calls');

      const openBtn = screen.getByTestId('open-in-code-viewer-btn');
      expect(openBtn).toBeInTheDocument();
      expect(openBtn).toHaveTextContent('Open in Source View');
    });

    it('clicking "Open in Code Viewer" switches back to Source View and selects the chunk', async () => {
      const user = userEvent.setup();
      const handleSelectChunk = vi.fn();

      render(
        <InspectorHarness
          onSelectChunk={handleSelectChunk}
          activeRepoId="requests"
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      await user.click(screen.getByTestId('codemap-mode-strata3d'));
      await user.click(await screen.findByTestId('strata-node-requests:Session'));

      const openBtn = screen.getByTestId('open-in-code-viewer-btn');
      await user.click(openBtn);

      expect(screen.getByTestId('code-display')).toBeInTheDocument();
      expect(handleSelectChunk).toHaveBeenCalledWith('requests:Session');
    });

    it('closes node inspector popup when clicking close button', async () => {
      const user = userEvent.setup();
      render(<InspectorHarness activeRepoId="requests" />);

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      await user.click(screen.getByTestId('codemap-mode-strata3d'));
      await user.click(await screen.findByTestId('strata-node-requests:Session'));

      expect(screen.getByTestId('strata-node-inspector')).toBeInTheDocument();

      await user.click(screen.getByTestId('close-strata-inspector-btn'));
      expect(screen.queryByTestId('strata-node-inspector')).not.toBeInTheDocument();
    });
  });

  describe('5. Backend Required & Offline Startup Prompt', () => {
    it('displays actionable backend startup prompt without crashing if API rejects', async () => {
      const spy = vi.spyOn(apiClient, 'getRepoStrataGraph').mockRejectedValueOnce(new Error('Network offline'));
      const user = userEvent.setup();

      render(<InspectorHarness activeRepoId="sample_codebase" />);

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      expect(await screen.findByTestId('strata-backend-offline')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Retry Connection/i })).toBeInTheDocument();

      spy.mockRestore();
    });
  });
});
