import { describe, it, expect, vi, beforeEach } from 'vitest';
import React, { useEffect, useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { StrataCanvas, isWebGLAvailable } from '../components/strata/StrataCanvas';
import { computeStrataLayout } from '../services/strata/strataLayout';
import { getMockStrataGraph } from '../services/mockStrataData';
import { mockAstChunks } from './fixtures/mockData';
import { apiClient } from '../services/apiClient';
import { AstCodeChunk } from '../types';

const InspectorHarness: React.FC<{
  chunks?: AstCodeChunk[];
  selectedChunkId?: string | null;
  onSelectChunk?: (id: string) => void;
  onAddChunk?: (chunk: AstCodeChunk) => void;
  activeRepoId?: string | null;
  citedChunks?: string[];
  viewMode?: 'code' | 'strata';
  onToggleViewMode?: (mode: 'code' | 'strata') => void;
  focusRequest?: { chunkId: string; nonce: number } | null;
}> = ({
  chunks = mockAstChunks,
  selectedChunkId = mockAstChunks[0].id,
  onSelectChunk = () => {},
  onAddChunk,
  activeRepoId,
  citedChunks,
  viewMode,
  onToggleViewMode,
  focusRequest,
}) => {
  const [mode, setMode] = useState<'source' | 'strata'>(viewMode === 'strata' ? 'strata' : 'source');

  useEffect(() => {
    if (viewMode) {
      setMode(viewMode === 'strata' ? 'strata' : 'source');
    }
  }, [viewMode]);

  return (
    <EvidenceInspector
      mode={mode}
      onChangeMode={(next) => {
        setMode(next);
        onToggleViewMode?.(next === 'strata' ? 'strata' : 'code');
      }}
      onClose={vi.fn()}
      isExpanded={false}
      onToggleExpand={vi.fn()}
      chunks={chunks}
      selectedChunkId={selectedChunkId}
      onSelectChunk={onSelectChunk}
      onAddChunk={onAddChunk}
      activeRepoId={activeRepoId}
      citedChunks={citedChunks}
      focusRequest={focusRequest}
    />
  );
};

describe('3D Layered Strata Code Dependency Model Integration Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(apiClient, 'getRepoStrataGraph').mockImplementation(async (repoId: string) =>
      getMockStrataGraph(repoId)
    );
  });

  describe('1. View Mode Toggling between Source and 3D Strata View', () => {
    it('renders view mode toggle buttons with proper initial state in EvidenceInspector', async () => {
      const user = userEvent.setup();
      const onToggle = vi.fn();

      render(<InspectorHarness viewMode="code" onToggleViewMode={onToggle} />);

      const codeBtn = screen.getByTestId('view-mode-code-btn');
      const strataBtn = screen.getByTestId('view-mode-strata-btn');

      expect(codeBtn).toBeInTheDocument();
      expect(strataBtn).toBeInTheDocument();
      expect(codeBtn).toHaveTextContent('Source');
      expect(strataBtn).toHaveTextContent('3D Strata');

      await user.click(strataBtn);
      expect(onToggle).toHaveBeenCalledTimes(1);
      expect(onToggle).toHaveBeenCalledWith('strata');
    });

    it('toggles seamlessly between CodeDisplay and 3D Strata Map in EvidenceInspector', async () => {
      const user = userEvent.setup();
      const handleSelectChunk = vi.fn();

      render(<InspectorHarness onSelectChunk={handleSelectChunk} activeRepoId="requests" />);

      expect(screen.getByTestId('code-display')).toBeInTheDocument();
      expect(screen.queryByTestId('strata-canvas')).not.toBeInTheDocument();

      await user.click(screen.getByTestId('view-mode-strata-btn'));

      expect(await screen.findByTestId('strata-canvas')).toBeInTheDocument();
      expect(screen.queryByTestId('code-display')).not.toBeInTheDocument();

      const label = screen.getByTestId('strata-call-reference-label');
      expect(label).toBeInTheDocument();
      expect(label).toHaveTextContent('Static Lexical Call References (Tree-sitter AST)');

      await user.click(screen.getByTestId('view-mode-code-btn'));

      expect(screen.getByTestId('code-display')).toBeInTheDocument();
      expect(screen.queryByTestId('strata-canvas')).not.toBeInTheDocument();
    });

    it('supports controlled viewMode prop updates', () => {
      const { rerender } = render(<InspectorHarness viewMode="code" />);

      expect(screen.getByTestId('code-display')).toBeInTheDocument();
      expect(screen.queryByTestId('strata-canvas')).not.toBeInTheDocument();

      rerender(<InspectorHarness viewMode="strata" />);

      expect(screen.getByTestId('strata-canvas')).toBeInTheDocument();
      expect(screen.queryByTestId('code-display')).not.toBeInTheDocument();
    });
  });

  describe('2. Highlighting of Cited Nodes when Agent Cites Chunks', () => {
    it('highlights cited nodes in electric acid lime and dims unreferenced nodes in baseline moss', async () => {
      const user = userEvent.setup();

      render(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId={mockAstChunks[0].id}
          onSelectChunk={() => {}}
          activeRepoId="requests"
          citedChunks={['requests:Session']} // Only requests:Session is cited
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      expect(screen.getByTestId('strata-canvas')).toBeInTheDocument();

      // Cited node: requests:Session
      const sessionNode = screen.getByTestId('strata-node-requests:Session');
      expect(sessionNode).toBeInTheDocument();
      expect(sessionNode.className).toContain('text-[#38bdf8]');
      expect(sessionNode.className).toContain('border-[#38bdf8]');

      // Unreferenced node: requests:HTTPAdapter
      const adapterNode = screen.getByTestId('strata-node-requests:HTTPAdapter');
      expect(adapterNode).toBeInTheDocument();
      expect(adapterNode.className).toContain('text-[#64748b]');
      expect(adapterNode.className).toContain('border-[#1e293b]');
    });

    it('dynamically illuminates multiple cited nodes across different architectural tiers', async () => {
      const user = userEvent.setup();

      render(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId={mockAstChunks[0].id}
          onSelectChunk={() => {}}
          activeRepoId="requests"
          citedChunks={['requests:Session', 'requests:HTTPAdapter', 'requests:Request', 'requests:get']}
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));

      const sessionNode = screen.getByTestId('strata-node-requests:Session');
      const adapterNode = screen.getByTestId('strata-node-requests:HTTPAdapter');
      const requestNode = screen.getByTestId('strata-node-requests:Request');
      const getNode = screen.getByTestId('strata-node-requests:get');

      expect(sessionNode.className).toContain('text-[#38bdf8]');
      expect(adapterNode.className).toContain('text-[#38bdf8]');
      expect(requestNode.className).toContain('text-[#38bdf8]');
      expect(getNode.className).toContain('text-[#38bdf8]');
    });

    it('falls back to active chunks highlighting when no explicit agent citation is present', async () => {
      const user = userEvent.setup();
      const sessionChunk: AstCodeChunk = {
        id: 'requests:Session',
        identifier: 'Session',
        filePath: 'fixtures/requests/sessions.py',
        fileName: 'sessions.py',
        astNodeType: 'ClassDef',
        startLine: 320,
        endLine: 680,
        code: 'class Session:\n    pass',
        relevanceScore: 0.95,
      };

      render(
        <InspectorHarness
          chunks={[sessionChunk]}
          selectedChunkId={null}
          onSelectChunk={() => {}}
          activeRepoId="requests"
          citedChunks={[]}
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));

      const sessionNode = screen.getByTestId('strata-node-requests:Session');
      expect(sessionNode).toBeInTheDocument();
      // Since Session is in chunks array and no citedChunks provided, it gets highlighted
      expect(sessionNode.className).toContain('text-[#38bdf8]');
    });
  });

  describe('3. Fallback Rendering in JSDOM Environment without WebGL Errors', () => {
    it('correctly detects JSDOM environment without crashing WebGL context', () => {
      expect(isWebGLAvailable()).toBe(false);
    });

    it('renders StrataCanvas gracefully in JSDOM environment with fallback DOM structure', () => {
      const graphData = computeStrataLayout(getMockStrataGraph('requests'));
      const onSelect = vi.fn();

      render(
        <StrataCanvas
          graphData={graphData}
          highlightedChunkIds={new Set(['requests:Session'])}
          selectedChunkId="requests:Session"
          onSelectNode={onSelect}
        />
      );

      // Fallback container is rendered
      expect(screen.getByTestId('strata-canvas')).toBeInTheDocument();
      expect(screen.getByText('3D Strata Architecture Canvas (Headless Mode)')).toBeInTheDocument();
      expect(screen.getByText(/nodes · .* caller-callee edges · 4 layered tiers/)).toBeInTheDocument();

      // All 4 tiers are rendered
      expect(screen.getByText('Tier 0')).toBeInTheDocument();
      expect(screen.getByText('Tier 1')).toBeInTheDocument();
      expect(screen.getByText('Tier 2')).toBeInTheDocument();
      expect(screen.getByText('Tier 3')).toBeInTheDocument();

      // Node chips are clickable without WebGL context
      const sessionChip = screen.getByTestId('strata-node-requests:Session');
      expect(sessionChip).toBeInTheDocument();
      expect(sessionChip).toHaveTextContent('Session');
    });

    it('handles interactive node chip clicks in fallback mode', async () => {
      const user = userEvent.setup();
      const graphData = computeStrataLayout(getMockStrataGraph('requests'));
      const onSelect = vi.fn();

      render(
        <StrataCanvas
          graphData={graphData}
          highlightedChunkIds={new Set()}
          selectedChunkId={null}
          onSelectNode={onSelect}
        />
      );

      const adapterChip = screen.getByTestId('strata-node-requests:HTTPAdapter');
      await user.click(adapterChip);
      expect(onSelect).toHaveBeenCalledWith('requests:HTTPAdapter');
    });
  });

  describe('4. Clicking a Node in Strata View and Triggering "Open in Code Viewer"', () => {
    it('opens node inspector popup with symbol metadata and outgoing callee references', async () => {
      const user = userEvent.setup();
      const handleSelectChunk = vi.fn();

      render(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId={null}
          onSelectChunk={handleSelectChunk}
          activeRepoId="requests"
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));

      // Click on requests:Session
      const sessionNode = screen.getByTestId('strata-node-requests:Session');
      await user.click(sessionNode);

      expect(handleSelectChunk).toHaveBeenCalledWith('requests:Session');

      // Inspector popup rendered
      const inspector = screen.getByTestId('strata-node-inspector');
      expect(inspector).toBeInTheDocument();
      expect(inspector).toHaveTextContent('Session');
      expect(inspector).toHaveTextContent('Tier 2: Core Logic');
      expect(inspector).toHaveTextContent('fixtures/requests/sessions.py');
      expect(inspector).toHaveTextContent('ClassDef');
      expect(inspector).toHaveTextContent('Call References');

      // Callee edge references visible (Session calls mount, prepare_request, resolve_redirects)
      expect(inspector).toHaveTextContent('mount');
      expect(inspector).toHaveTextContent('prepare_request');
      expect(inspector).toHaveTextContent('resolve_redirects');

      // 'Open in Source View' action button visible
      const openBtn = screen.getByTestId('open-in-code-viewer-btn');
      expect(openBtn).toBeInTheDocument();
      expect(openBtn).toHaveTextContent('Open in Source View');
    });

    it('transitions viewMode back to Code View and preserves chunk selection when clicking "Open in Code Viewer"', async () => {
      const user = userEvent.setup();
      const handleSelectChunk = vi.fn();

      render(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId={mockAstChunks[0].id}
          onSelectChunk={handleSelectChunk}
          activeRepoId="requests"
        />
      );

      // Enter strata view
      await user.click(screen.getByTestId('view-mode-strata-btn'));
      expect(screen.getByTestId('strata-canvas')).toBeInTheDocument();

      // Click on a node
      await user.click(screen.getByTestId('strata-node-requests:Session'));
      expect(screen.getByTestId('strata-node-inspector')).toBeInTheDocument();

      // Click 'Open in Code Viewer'
      const openBtn = screen.getByTestId('open-in-code-viewer-btn');
      await user.click(openBtn);

      // View mode successfully switched back to code view
      expect(screen.getByTestId('code-display')).toBeInTheDocument();
      expect(screen.queryByTestId('strata-canvas')).not.toBeInTheDocument();
      expect(handleSelectChunk).toHaveBeenCalledWith('requests:Session');
    });

    it('hydrates chunk via onAddChunk if inspected node is not yet present in active chunks array', async () => {
      const user = userEvent.setup();
      const handleAddChunk = vi.fn();
      const mockFetchedChunk = {
        id: 'requests:HTTPAdapter',
        identifier: 'HTTPAdapter',
        filePath: 'requests/adapters.py',
        startLine: 1,
        endLine: 50,
        content: 'class HTTPAdapter:\n    pass\n',
        astNodeType: 'ClassDef',
      };

      const spy = vi.spyOn(apiClient, 'getChunkById').mockResolvedValueOnce(mockFetchedChunk as any);

      render(
        <InspectorHarness
          chunks={[mockAstChunks[0]]} // Only Session is in chunks
          selectedChunkId={mockAstChunks[0].id}
          onSelectChunk={() => {}}
          onAddChunk={handleAddChunk}
          activeRepoId="requests"
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      await user.click(screen.getByTestId('strata-node-requests:HTTPAdapter'));

      const openBtn = screen.getByTestId('open-in-code-viewer-btn');
      await user.click(openBtn);

      await waitFor(() => {
        expect(handleAddChunk).toHaveBeenCalledWith(mockFetchedChunk);
      });

      spy.mockRestore();
    });

    it('closes the node inspector popup when clicking the close button', async () => {
      const user = userEvent.setup();

      render(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId={mockAstChunks[0].id}
          onSelectChunk={() => {}}
          activeRepoId="requests"
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));
      await user.click(screen.getByTestId('strata-node-requests:Session'));
      expect(screen.getByTestId('strata-node-inspector')).toBeInTheDocument();

      await user.click(screen.getByTestId('close-strata-inspector-btn'));
      expect(screen.queryByTestId('strata-node-inspector')).not.toBeInTheDocument();
    });
  });

  describe('5. Robustness & API Graph Synchronization', () => {
    it('fetches remote strata graph on mount and synchronizes nodes', async () => {
      const customGraph = {
        nodes: [
          {
            id: 'custom:node1',
            identifier: 'NodeOne',
            filePath: 'custom/node1.py',
            astNodeType: 'FunctionDef',
            tier: 2 as const,
            tierName: 'Core Logic',
            startLine: 1,
            endLine: 20,
          },
        ],
        edges: [],
        tiers: [
          { tier: 0, name: 'Foundation', color: '#3b82f6', nodeCount: 0 },
          { tier: 1, name: 'Adapters', color: '#10b981', nodeCount: 0 },
          { tier: 2, name: 'Core Logic', color: '#f59e0b', nodeCount: 1 },
          { tier: 3, name: 'Entrypoints', color: '#ef4444', nodeCount: 0 },
        ],
      };

      const spy = vi.spyOn(apiClient, 'getRepoStrataGraph').mockResolvedValueOnce(customGraph as any);
      const user = userEvent.setup();

      render(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId={mockAstChunks[0].id}
          onSelectChunk={() => {}}
          activeRepoId="custom_repo"
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('strata-node-custom:node1')).toBeInTheDocument();
      });

      spy.mockRestore();
    });

    it('displays actionable backend-offline prompt in Strata view when API returns network error', async () => {
      const spy = vi.spyOn(apiClient, 'getRepoStrataGraph').mockRejectedValueOnce(new Error('Connection refused'));
      const user = userEvent.setup();

      render(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId={mockAstChunks[0].id}
          onSelectChunk={() => {}}
          activeRepoId="offline_repo"
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));

      // Displays honest backend-offline startup prompt instead of fake graph data
      expect(await screen.findByTestId('strata-backend-offline')).toBeInTheDocument();
      expect(screen.getByText(/uvicorn app\.main:app/i)).toBeInTheDocument();

      spy.mockRestore();
    });
  });

  describe('7. Accessibility, Polish & Escape Key Dismissal', () => {
    it('sets proper aria-pressed and role="group" attributes on view mode toggle', () => {
      render(<InspectorHarness viewMode="strata" />);

      const toggleGroup = screen.getByRole('group', { name: 'Inspector mode' });
      expect(toggleGroup).toHaveAttribute('role', 'group');
      expect(toggleGroup).toHaveAttribute('aria-label', 'Inspector mode');

      const codeBtn = screen.getByTestId('view-mode-code-btn');
      const strataBtn = screen.getByTestId('view-mode-strata-btn');

      expect(codeBtn).toHaveAttribute('aria-pressed', 'false');
      expect(strataBtn).toHaveAttribute('aria-pressed', 'true');
    });

    it('dismisses the floating node inspector when Escape key is pressed', async () => {
      const user = userEvent.setup();

      render(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId={mockAstChunks[0].id}
          onSelectChunk={() => {}}
          activeRepoId="requests"
        />
      );

      await user.click(screen.getByTestId('view-mode-strata-btn'));

      // Select a node in fallback mode to open inspector
      const nodeBtn = screen.getByTestId('strata-node-requests:Session');
      await user.click(nodeBtn);

      expect(screen.getByTestId('strata-node-inspector')).toBeInTheDocument();

      // Press Escape key
      await user.keyboard('{Escape}');

      expect(screen.queryByTestId('strata-node-inspector')).not.toBeInTheDocument();
    });

    it('syncs inspected Strata node when focusRequest updates from cited source click (even after viewing another node)', async () => {
      const user = userEvent.setup();

      const { rerender } = render(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId="requests:Session"
          onSelectChunk={() => {}}
          activeRepoId="requests"
          viewMode="strata"
          focusRequest={{ chunkId: 'requests:Session', nonce: 1 }}
        />
      );

      const inspector = await screen.findByTestId('strata-node-inspector');
      expect(inspector).toHaveTextContent('Session');

      // User manually inspects another node in Strata
      await user.click(screen.getByTestId('strata-node-requests:HTTPAdapter'));
      expect(screen.getByTestId('strata-node-inspector')).toHaveTextContent('HTTPAdapter');

      // Clicking a cited source in chat triggers a new focusRequest and focuses that specific node
      rerender(
        <InspectorHarness
          chunks={mockAstChunks}
          selectedChunkId="requests:Request"
          onSelectChunk={() => {}}
          activeRepoId="requests"
          viewMode="strata"
          focusRequest={{ chunkId: 'requests:Request', nonce: 2 }}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId('strata-node-inspector')).toHaveTextContent('Request');
      });
    });
  });
});
