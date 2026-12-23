import React, { Suspense, lazy, useEffect, useState } from 'react';
import { CircleNotch, Cube, FlowArrow } from '@phosphor-icons/react';
import type { StrataGraphData } from '../../services/strata/strataLayout';
import { loadWorkspacePrefs, saveWorkspacePrefs } from '../../utils/workspacePrefs';
import { ArchitectureFlowCanvas } from './ArchitectureFlowCanvas';

const LazyStrataCanvas = lazy(() =>
  import('./StrataCanvas').then((m) => ({ default: m.StrataCanvas }))
);

export type CodeMapViewMode = 'flow2d' | 'strata3d';

export interface CodeMapPanelProps {
  graphData: StrataGraphData;
  highlightedChunkIds?: Set<string>;
  selectedChunkId?: string | null;
  onSelectNode?: (chunkId: string) => void;
  onClearSelection?: () => void;
  traceSymbolId?: string | null;
  onTraceSymbol?: (symbolId: string | null) => void;
  focusTargetId?: string | null;
  focusNonce?: number;
  defaultViewMode?: CodeMapViewMode;
  className?: string;
}

const VIEW_STORAGE_KEY = 'codeseek.codemap.viewMode';

function readInitialViewMode(fallback: CodeMapViewMode): CodeMapViewMode {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const sessionSaved = sessionStorage.getItem(VIEW_STORAGE_KEY);
      if (sessionSaved === 'flow2d' || sessionSaved === 'strata3d') return sessionSaved;
    }
    const persisted = loadWorkspacePrefs().codeMapView;
    if (persisted === 'flow2d' || persisted === 'strata3d') return persisted;
  } catch {
    // ignore storage errors in restricted environments
  }
  return fallback;
}

export const CodeMapPanel: React.FC<CodeMapPanelProps> = React.memo(({
  graphData,
  highlightedChunkIds,
  selectedChunkId,
  onSelectNode,
  onClearSelection,
  traceSymbolId,
  onTraceSymbol,
  focusTargetId,
  focusNonce,
  defaultViewMode = 'flow2d',
  className = '',
}) => {
  const [viewMode, setViewMode] = useState<CodeMapViewMode>(() => readInitialViewMode(defaultViewMode));

  // Entering Call-Chain Trace switches cleanly into 2D Map if currently in 3D Map
  useEffect(() => {
    if (traceSymbolId && viewMode !== 'flow2d') {
      setViewMode('flow2d');
    }
  }, [traceSymbolId, viewMode]);

  const handleSwitchMode = (next: CodeMapViewMode) => {
    setViewMode(next);
    saveWorkspacePrefs({ codeMapView: next });
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(VIEW_STORAGE_KEY, next);
      }
    } catch {
      // ignore storage errors
    }
  };

  const moduleCount = graphData.modules.length;
  const linkCount = graphData.moduleEdges.length;

  return (
    <div
      data-testid="code-map-panel"
      className={`relative w-full h-full flex flex-col bg-canvas text-ink overflow-hidden ${className}`}
    >
      {/* Unified Dual-Mode View Switcher & Compact Summary */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-subtle bg-panel/95 text-[11px] font-mono shrink-0 z-20">
        <div
          role="tablist"
          aria-label="Code Map visualization mode"
          className="inline-flex items-center rounded-md border border-strong bg-canvas p-0.5 gap-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'flow2d'}
            data-testid="codemap-mode-flow2d"
            onClick={() => handleSwitchMode('flow2d')}
            className={`inline-flex items-center gap-1.5 min-h-[24px] px-2.5 rounded text-[11px] cursor-pointer transition-colors whitespace-nowrap ${
              viewMode === 'flow2d'
                ? 'bg-accent-tint text-accent font-semibold shadow-xs'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <FlowArrow size={13} weight={viewMode === 'flow2d' ? 'bold' : 'regular'} />
            <span>2D Map</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'strata3d'}
            data-testid="codemap-mode-strata3d"
            onClick={() => handleSwitchMode('strata3d')}
            className={`inline-flex items-center gap-1.5 min-h-[24px] px-2.5 rounded text-[11px] cursor-pointer transition-colors whitespace-nowrap ${
              viewMode === 'strata3d'
                ? 'bg-accent-tint text-accent font-semibold shadow-xs'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Cube size={13} weight={viewMode === 'strata3d' ? 'bold' : 'regular'} />
            <span>3D Map</span>
          </button>
        </div>

        {/* Compact Summary */}
        <div className="flex items-center gap-2 text-[10px] text-ink-muted tabular-nums truncate">
          <span>
            {moduleCount} {moduleCount === 1 ? 'file' : 'files'}
          </span>
          <span>·</span>
          <span>
            {linkCount} {linkCount === 1 ? 'link' : 'links'}
          </span>
        </div>
      </div>

      {/* Active View Body */}
      <div className="relative flex-1 min-h-0 w-full overflow-hidden">
        {viewMode === 'flow2d' ? (
          <ArchitectureFlowCanvas
            graphData={graphData}
            highlightedChunkIds={highlightedChunkIds}
            selectedChunkId={selectedChunkId}
            onSelectNode={onSelectNode}
            onClearSelection={onClearSelection}
            traceSymbolId={traceSymbolId}
            onTraceSymbol={onTraceSymbol}
            focusTargetId={focusTargetId}
            focusNonce={focusNonce}
          />
        ) : (
          <Suspense
            fallback={
              <div className="w-full h-full flex items-center justify-center bg-canvas text-ink-muted font-mono text-xs gap-2">
                <CircleNotch size={16} weight="bold" className="animate-spin text-accent" />
                <span>Loading 3D Map...</span>
              </div>
            }
          >
            <LazyStrataCanvas
              graphData={graphData}
              highlightedChunkIds={highlightedChunkIds}
              selectedChunkId={selectedChunkId}
              onSelectNode={onSelectNode}
              onClearSelection={onClearSelection}
              focusTargetId={focusTargetId}
              focusNonce={focusNonce}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
});
