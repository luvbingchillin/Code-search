import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { CodeMapPanel } from '../components/strata/CodeMapPanel';
import { computeStrataLayout } from '../services/strata/strataLayout';

describe('Dual-Mode CodeMapPanel (2D Layered Flow + 3D Strata)', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  const sampleGraph = computeStrataLayout({
    nodes: [
      { id: 'api.py:get:1', identifier: 'get', filePath: 'api.py', astNodeType: 'FunctionDef', tier: 3, startLine: 1, endLine: 12 },
      { id: 'sessions.py:Session:1', identifier: 'Session', filePath: 'sessions.py', astNodeType: 'ClassDef', tier: 2, startLine: 1, endLine: 80, inCycle: true },
      { id: 'adapters.py:HTTPAdapter:1', identifier: 'HTTPAdapter', filePath: 'adapters.py', astNodeType: 'ClassDef', tier: 2, startLine: 1, endLine: 60, inCycle: true },
      { id: 'models.py:Request:1', identifier: 'Request', filePath: 'models.py', astNodeType: 'ClassDef', tier: 0, startLine: 1, endLine: 40 },
    ],
    edges: [
      { id: 'e1', source: 'api.py:get:1', target: 'sessions.py:Session:1', callName: 'Session' },
      { id: 'e2', source: 'sessions.py:Session:1', target: 'adapters.py:HTTPAdapter:1', callName: 'HTTPAdapter', isCycleEdge: true },
      { id: 'e3', source: 'adapters.py:HTTPAdapter:1', target: 'sessions.py:Session:1', callName: 'Session', isCycleEdge: true },
      { id: 'e4', source: 'sessions.py:Session:1', target: 'models.py:Request:1', callName: 'Request' },
    ],
    modules: [
      { id: 'api.py', filePath: 'api.py', label: 'api.py', directory: '', tier: 3, symbolCount: 1, loc: 12, inDegree: 0, outDegree: 1, symbolIds: ['api.py:get:1'], topSymbols: ['get'] },
      { id: 'sessions.py', filePath: 'sessions.py', label: 'sessions.py', directory: '', tier: 2, inCycle: true, symbolCount: 1, loc: 80, inDegree: 2, outDegree: 2, symbolIds: ['sessions.py:Session:1'], topSymbols: ['Session'] },
      { id: 'adapters.py', filePath: 'adapters.py', label: 'adapters.py', directory: '', tier: 2, inCycle: true, symbolCount: 1, loc: 60, inDegree: 1, outDegree: 1, symbolIds: ['adapters.py:HTTPAdapter:1'], topSymbols: ['HTTPAdapter'] },
      { id: 'models.py', filePath: 'models.py', label: 'models.py', directory: '', tier: 0, symbolCount: 1, loc: 40, inDegree: 1, outDegree: 0, symbolIds: ['models.py:Request:1'], topSymbols: ['Request'] },
    ],
    moduleEdges: [
      { id: 'api.py->sessions.py', source: 'api.py', target: 'sessions.py', weight: 2, callCount: 1, importCount: 1, direction: 'downward' },
      { id: 'sessions.py->adapters.py', source: 'sessions.py', target: 'adapters.py', weight: 3, callCount: 2, importCount: 1, isCycleEdge: true, direction: 'lateral' },
      { id: 'adapters.py->sessions.py', source: 'adapters.py', target: 'sessions.py', weight: 1, callCount: 1, importCount: 0, isCycleEdge: true, direction: 'lateral' },
      { id: 'sessions.py->models.py', source: 'sessions.py', target: 'models.py', weight: 2, callCount: 1, importCount: 1, direction: 'downward' },
    ],
    cycles: [{ sccId: 1, members: ['adapters.py', 'sessions.py'], edgeCount: 2 }],
  });

  it('defaults to 2D Map showing clean module cards without circular/SCC clutter', () => {
    render(<CodeMapPanel graphData={sampleGraph} />);

    expect(screen.getByTestId('code-map-panel')).toBeInTheDocument();
    expect(screen.getByTestId('architecture-flow-canvas')).toBeInTheDocument();
    expect(screen.queryByTestId('flow-cycles-filter-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('flow-module-card-sessions.py')).toBeInTheDocument();
    expect(screen.getByTestId('flow-module-card-models.py')).toBeInTheDocument();
  });

  it('selects module card without spawning a duplicate bottom-left drawer and enters 3-Column Call-Chain Trace when controlled', () => {
    const onSelectNode = vi.fn();
    const { rerender } = render(<CodeMapPanel graphData={sampleGraph} onSelectNode={onSelectNode} />);

    // 1. Click module card -> notifies parent (unified right inspector handles details; no bottom-left drawer)
    fireEvent.click(screen.getByTestId('flow-module-card-sessions.py'));
    expect(onSelectNode).toHaveBeenCalledWith('sessions.py:Session:1');
    expect(screen.queryByTestId('flow-module-drawer')).not.toBeInTheDocument();

    // 2. When parent activates Trace -> enters 3-column Call Chain view
    const onTraceSymbol = vi.fn();
    rerender(
      <CodeMapPanel
        graphData={sampleGraph}
        onSelectNode={onSelectNode}
        traceSymbolId="sessions.py:Session:1"
        onTraceSymbol={onTraceSymbol}
      />
    );
    expect(screen.getByTestId('architecture-call-chain-view')).toBeInTheDocument();
    expect(screen.getByTestId('call-chain-card-api.py:get:1')).toBeInTheDocument();
    expect(screen.getByTestId('call-chain-card-models.py:Request:1')).toBeInTheDocument();

    // 3. Clicking All Files calls onTraceSymbol(null)
    fireEvent.click(screen.getByTestId('flow-back-to-modules-btn'));
    expect(onTraceSymbol).toHaveBeenCalledWith(null);
  });

  it('switches cleanly between 2D Flow and 3D Strata with Iso/3D and Modules/Symbols controls', async () => {
    render(<CodeMapPanel graphData={sampleGraph} />);

    fireEvent.click(screen.getByTestId('codemap-mode-strata3d'));
    expect(await screen.findByTestId('strata-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('strata-granularity-modules')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('strata-projection-3d')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('strata-projection-iso'));
    expect(screen.getByTestId('strata-projection-iso')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('strata-granularity-symbols'));
    expect(screen.getByTestId('strata-granularity-symbols')).toHaveAttribute('aria-pressed', 'true');

    // Switch back to 2D Flow
    fireEvent.click(screen.getByTestId('codemap-mode-flow2d'));
    expect(screen.getByTestId('architecture-flow-canvas')).toBeInTheDocument();
  });
});
