import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowsOut,
  Crosshair,
  MagnifyingGlass,
  Minus,
  Plus,
  X,
} from '@phosphor-icons/react';
import type { StrataGraphData, StrataNode } from '../../services/strata/strataLayout';
import {
  computeArchitectureFlowLayout,
  computeSymbolCallChainLayout,
  type FlowModuleEdge,
  type FlowModuleNode,
} from '../../services/strata/architectureLayout';

export interface ArchitectureFlowCanvasProps {
  graphData: StrataGraphData;
  highlightedChunkIds?: Set<string>;
  selectedChunkId?: string | null;
  onSelectNode?: (chunkId: string) => void;
  onClearSelection?: () => void;
  traceSymbolId?: string | null;
  onTraceSymbol?: (symbolId: string | null) => void;
  focusTargetId?: string | null;
  focusNonce?: number;
  className?: string;
}

function formatFileSummary(classCount: number, functionCount: number, totalCount: number): string {
  if (classCount > 0 && functionCount > 0) {
    return `${classCount} ${classCount === 1 ? 'class' : 'classes'}, ${functionCount} ${functionCount === 1 ? 'func' : 'funcs'}`;
  }
  if (classCount > 0) {
    return `${classCount} ${classCount === 1 ? 'class' : 'classes'}`;
  }
  if (functionCount > 0) {
    return `${functionCount} ${functionCount === 1 ? 'func' : 'funcs'}`;
  }
  return `${totalCount} ${totalCount === 1 ? 'item' : 'items'}`;
}

function formatCodeItemBadge(astNodeType: string, identifier: string): { label: string; isClass: boolean } {
  if (astNodeType === 'ClassDef') return { label: 'Class', isClass: true };
  if (identifier.includes('.')) return { label: 'Method', isClass: false };
  return { label: 'Func', isClass: false };
}

const LIGHT_TIER_TEXT: Record<number, string> = {
  0: '#4338ca',
  1: '#7e22ce',
  2: '#b45309',
  3: '#047857',
};

function readIsLightTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light';
}

export const ArchitectureFlowCanvas: React.FC<ArchitectureFlowCanvasProps> = React.memo(({
  graphData,
  highlightedChunkIds,
  selectedChunkId,
  onSelectNode,
  onClearSelection,
  traceSymbolId: controlledTraceId,
  onTraceSymbol,
  focusTargetId,
  focusNonce,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isLightTheme, setIsLightTheme] = useState<boolean>(readIsLightTheme);

  // Macro vs Micro (Symbol Call Chain) view state (supports controlled or standalone mode)
  const [internalTraceId, setInternalTraceId] = useState<string | null>(null);
  const traceSymbolId = controlledTraceId !== undefined ? controlledTraceId : internalTraceId;
  const setTraceSymbolId = useCallback(
    (next: string | null) => {
      if (onTraceSymbol) onTraceSymbol(next);
      else setInternalTraceId(next);
    },
    [onTraceSymbol]
  );
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [hoveredModuleId, setHoveredModuleId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [isolatedTier, setIsolatedTier] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Pan & Zoom state + live viewport size for native-resolution SVG viewBox & HiDPI cards
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 920,
    height: 600,
  });
  const [transform, setTransform] = useState<{ x: number; y: number; scale: number }>({
    x: 420,
    y: 28,
    scale: 0.85,
  });
  const transformRef = useRef(transform);
  transformRef.current = transform;
  const hasUserInteractedRef = useRef<boolean>(false);
  const panStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // Observe Light/Dark theme switches
  useEffect(() => {
    if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
    const obs = new MutationObserver(() => setIsLightTheme(readIsLightTheme()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  // Build deterministic 2D Sugiyama architecture layout
  const flowLayout = useMemo(
    () =>
      computeArchitectureFlowLayout({
        nodes: graphData.nodes,
        edges: graphData.edges,
        tiers: graphData.tiers,
        modules: graphData.modules,
        moduleEdges: graphData.moduleEdges,
        cycles: graphData.cycles,
      }),
    [graphData]
  );

  // Fast lookup tables
  const { moduleBySymbolId, citedModuleIds } = useMemo(() => {
    const mBySym = new Map<string, string>();

    for (const n of graphData.nodes) {
      const mId = (n.moduleId || n.filePath || 'module').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || 'module';
      mBySym.set(n.id, mId);
    }

    const citedMods = new Set<string>();
    if (highlightedChunkIds) {
      for (const cid of highlightedChunkIds) {
        const mId = mBySym.get(cid);
        if (mId) citedMods.add(mId);
      }
    }

    return {
      moduleBySymbolId: mBySym,
      citedModuleIds: citedMods,
    };
  }, [graphData.nodes, highlightedChunkIds]);

  // Sync external selectedChunkId -> selectedModuleId (including clearing on outside click / Escape)
  useEffect(() => {
    if (!selectedChunkId) {
      setSelectedModuleId(null);
      return;
    }
    const modId = moduleBySymbolId.get(selectedChunkId);
    if (modId) {
      setSelectedModuleId(modId);
    }
  }, [selectedChunkId, moduleBySymbolId]);

  // Reset trace & filters when repository graph changes completely
  useEffect(() => {
    setTraceSymbolId(null);
    setIsolatedTier(null);
    setSearchQuery('');
    hasUserInteractedRef.current = false;
  }, [graphData, setTraceSymbolId]);

  // Fit entire 2D layout into container cleanly
  const fitView = useCallback(() => {
    const container = containerRef.current;
    const vw = container?.clientWidth || 920;
    const vh = container?.clientHeight || 600;
    const { minX, minY, width, height } = flowLayout.bounds;
    const padX = 56;
    const padY = 64;
    const availW = Math.max(240, vw - padX * 2);
    const availH = Math.max(200, vh - padY * 2);
    const scale = Math.min(1.02, Math.max(0.28, Math.min(availW / width, availH / height)));
    const x = (vw - width * scale) / 2 - minX * scale;
    const y = Math.max(52, (vh - height * scale) / 2 - minY * scale);
    hasUserInteractedRef.current = false;
    setTransform({ x, y, scale });
  }, [flowLayout.bounds]);

  useEffect(() => {
    fitView();
  }, [fitView]);

  // Symbol Call-Chain micro layout when tracing a symbol
  const callChainLayout = useMemo(() => {
    if (!traceSymbolId) return null;
    return computeSymbolCallChainLayout(traceSymbolId, graphData.nodes, graphData.edges);
  }, [traceSymbolId, graphData.nodes, graphData.edges]);
  const isInTraceView = Boolean(traceSymbolId && callChainLayout);

  // Refit automatically when switching between split pane and fullscreen (and re-attach after exiting Trace)
  useEffect(() => {
    if (isInTraceView) return;
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const syncSize = () => {
      const w = el.clientWidth || 920;
      const h = el.clientHeight || 600;
      setViewportSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      if (!hasUserInteractedRef.current) {
        fitView();
      }
    };
    syncSize();
    const ro = new ResizeObserver(() => {
      syncSize();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitView, isInTraceView]);

  // Focus camera smoothly on a set of cited modules (or single module)
  const focusOnModules = useCallback(
    (modIds: string[]) => {
      const targets = flowLayout.modules.filter((m) => modIds.includes(m.id));
      if (targets.length === 0) return;
      const container = containerRef.current;
      const vw = container?.clientWidth || 920;
      const vh = container?.clientHeight || 600;
      if (targets.length === 1) {
        const mod = targets[0];
        const targetScale = Math.max(transformRef.current.scale, 0.92);
        setTransform({
          scale: targetScale,
          x: vw / 2 - mod.centerX * targetScale,
          y: vh / 2 - mod.centerY * targetScale,
        });
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const m of targets) {
        if (m.x < minX) minX = m.x;
        if (m.y < minY) minY = m.y;
        if (m.x + m.width > maxX) maxX = m.x + m.width;
        if (m.y + m.height > maxY) maxY = m.y + m.height;
      }
      const spanW = Math.max(240, maxX - minX);
      const spanH = Math.max(160, maxY - minY);
      const padX = 72;
      const padY = 80;
      const targetScale = Math.min(
        1.05,
        Math.max(0.42, Math.min((vw - padX * 2) / spanW, (vh - padY * 2) / spanH))
      );
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      setTransform({
        scale: targetScale,
        x: vw / 2 - cx * targetScale,
        y: vh / 2 - cy * targetScale,
      });
    },
    [flowLayout.modules]
  );

  // Focus camera on a cited or requested symbol/module
  const focusOnModule = useCallback(
    (modId: string) => {
      focusOnModules([modId]);
    },
    [focusOnModules]
  );

  useEffect(() => {
    if (!focusTargetId || !focusNonce) return;
    const modId = moduleBySymbolId.get(focusTargetId);
    if (modId) {
      setSelectedModuleId(modId);
      setTraceSymbolId(null);
      focusOnModule(modId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTargetId, focusNonce]);

  // Auto-frame cited modules whenever a new non-empty citation set arrives from Chat
  const lastCitedSigRef = useRef<string>('');
  useEffect(() => {
    const sorted = Array.from(citedModuleIds).sort();
    const sig = sorted.join('|');
    if (!sig) {
      lastCitedSigRef.current = '';
      return;
    }
    if (flowLayout.modules.length === 0) {
      return;
    }
    if (sig !== lastCitedSigRef.current) {
      lastCitedSigRef.current = sig;
      setTraceSymbolId(null);
      focusOnModules(sorted);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [citedModuleIds, flowLayout.modules.length]);

  const handleFocusCited = useCallback(() => {
    const citedList = Array.from(citedModuleIds);
    if (citedList.length > 0) {
      setSelectedModuleId(citedList.length === 1 ? citedList[0] : null);
      setTraceSymbolId(null);
      focusOnModules(citedList);
    }
  }, [citedModuleIds, focusOnModules]);

  // Active filter / focus set
  const activeFocusModuleId = hoveredModuleId || selectedModuleId;
  const normalizedSearch = searchQuery.trim().toLowerCase();

  const { matchingModuleIds, upstreamModuleIds, downstreamModuleIds } = useMemo(() => {
    const matches = new Set<string>();
    const upstream = new Set<string>();
    const downstream = new Set<string>();

    for (const m of flowLayout.modules) {
      const tierOk = isolatedTier === null || m.tier === isolatedTier;
      const searchOk =
        !normalizedSearch ||
        m.label.toLowerCase().includes(normalizedSearch) ||
        m.filePath.toLowerCase().includes(normalizedSearch) ||
        m.topSymbols.some((s) => s.toLowerCase().includes(normalizedSearch));
      if (tierOk && searchOk) {
        matches.add(m.id);
      }
    }

    if (activeFocusModuleId) {
      for (const e of flowLayout.edges) {
        if (e.target === activeFocusModuleId) upstream.add(e.source);
        if (e.source === activeFocusModuleId) downstream.add(e.target);
      }
    }

    return {
      matchingModuleIds: matches,
      upstreamModuleIds: upstream,
      downstreamModuleIds: downstream,
    };
  }, [flowLayout.modules, flowLayout.edges, isolatedTier, normalizedSearch, activeFocusModuleId]);

  const hasActiveFilter = isolatedTier !== null || normalizedSearch.length > 0;

  // Pointer pan & wheel zoom handlers
  const handleCanvasPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, a, [data-flow-card="true"], [data-flow-scroll-zone="true"]')) return;
    panStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: transformRef.current.x,
      origY: transformRef.current.y,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, []);

  const panRafRef = useRef<number | null>(null);
  const pendingPanRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    return () => {
      if (panRafRef.current !== null) {
        cancelAnimationFrame(panRafRef.current);
        panRafRef.current = null;
      }
    };
  }, []);

  const handleCanvasPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan || !pan.active) return;
    const dx = e.clientX - pan.startX;
    const dy = e.clientY - pan.startY;
    if (Math.hypot(dx, dy) >= 5) {
      hasUserInteractedRef.current = true;
    }
    pendingPanRef.current = { x: pan.origX + dx, y: pan.origY + dy };
    if (panRafRef.current === null) {
      panRafRef.current = requestAnimationFrame(() => {
        panRafRef.current = null;
        const nextPos = pendingPanRef.current;
        if (nextPos) {
          setTransform((prev) => ({ ...prev, x: nextPos.x, y: nextPos.y }));
        }
      });
    }
  }, []);

  const handleCanvasPointerCancel = useCallback(() => {
    panStateRef.current = null;
  }, []);

  const handleCanvasPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const pan = panStateRef.current;
      if (!pan) return;
      const moved = Math.hypot(e.clientX - pan.startX, e.clientY - pan.startY);
      panStateRef.current = null;
      if (moved < 5) {
        // Background click clears both bottom-left file drawer and right-side detail card
        const target = e.target as HTMLElement;
        if (!target.closest('button, input, a, [data-flow-card="true"], [data-flow-scroll-zone="true"]')) {
          setSelectedModuleId(null);
          onClearSelection?.();
        }
      }
    },
    [onClearSelection]
  );

  // Attach non-passive wheel listener so trackpad zoom never triggers browser page zoom or navigation
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onNativeWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-flow-scroll-zone="true"]')) return;
      e.preventDefault();
      const rect = container.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const zoomFactor = e.deltaY < 0 ? 1.12 : 0.89;
      hasUserInteractedRef.current = true;

      setTransform((prev) => {
        const nextScale = Math.min(2.2, Math.max(0.28, prev.scale * zoomFactor));
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: pointerX - (pointerX - prev.x) * ratio,
          y: pointerY - (pointerY - prev.y) * ratio,
        };
      });
    };
    container.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => container.removeEventListener('wheel', onNativeWheel);
  }, []);

  const adjustZoom = useCallback((factor: number) => {
    hasUserInteractedRef.current = true;
    const container = containerRef.current;
    const cx = (container?.clientWidth || 920) / 2;
    const cy = (container?.clientHeight || 600) / 2;
    setTransform((prev) => {
      const nextScale = Math.min(2.2, Math.max(0.28, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  }, []);

  const handleSelectModuleCard = useCallback(
    (mod: FlowModuleNode) => {
      setSelectedModuleId(mod.id);
      if (!onSelectNode) return;
      // Prefer a cited symbol inside this module if available, else its highest-degree symbol
      const citedInside = mod.symbolIds.find((sid) => highlightedChunkIds?.has(sid));
      const targetSym = citedInside || mod.symbolIds[0];
      if (targetSym) {
        onSelectNode(targetSym);
      }
    },
    [onSelectNode, highlightedChunkIds]
  );

  const hoveredEdge = useMemo(
    () => flowLayout.edges.find((e) => e.id === hoveredEdgeId) ?? null,
    [flowLayout.edges, hoveredEdgeId]
  );

  const resolveTierTextColor = (tier: number, fallback: string) =>
    isLightTheme ? LIGHT_TIER_TEXT[tier] ?? fallback : fallback;

  // --- Micro View: Focused Symbol Call-Chain Subview ---
  if (traceSymbolId && callChainLayout) {
    const focusModLabel =
      flowLayout.modules.find((m) => m.id === moduleBySymbolId.get(traceSymbolId))?.label ||
      callChainLayout.focusNode.filePath;

    return (
      <div
        data-testid="architecture-call-chain-view"
        className={`relative w-full h-full flex flex-col bg-canvas text-ink overflow-hidden select-none ${className}`}
      >
        {/* Breadcrumb Header */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-subtle bg-panel/95 text-xs font-mono shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              data-testid="flow-back-to-modules-btn"
              onClick={() => setTraceSymbolId(null)}
              className="inline-flex items-center gap-1 min-h-[26px] px-2 rounded border border-strong bg-canvas hover:border-accent-border hover:text-accent text-ink-secondary cursor-pointer transition-colors shrink-0 emil-press"
            >
              <ArrowLeft size={12} weight="bold" />
              <span>All Files</span>
            </button>
            <span className="text-ink-muted">/</span>
            <span className="text-ink-secondary truncate">{focusModLabel}</span>
            <span className="text-ink-muted">/</span>
            <span className="text-accent font-semibold truncate">
              {callChainLayout.focusNode.identifier}
            </span>
          </div>

          <div className="flex items-center gap-2 text-[10px] text-ink-muted shrink-0 tabular-nums">
            <span className="text-ok font-semibold">{callChainLayout.callers.length} callers</span>
            <span>·</span>
            <span className="text-accent font-semibold">{callChainLayout.callees.length} callees</span>
          </div>
        </div>

        {/* Scrollable 3-Column Call-Chain Diagram (m-auto avoids negative-scroll clipping on split-pane widths) */}
        <div className="flex-1 overflow-auto p-4 flex">
          <div
            className="relative shrink-0 m-auto"
            style={{ width: callChainLayout.width, height: callChainLayout.height }}
          >
            {/* Column Headers */}
            <div className="absolute top-1 left-12 text-[10px] font-mono uppercase tracking-wider text-ok font-semibold">
              Upstream Callers ({callChainLayout.callers.length})
            </div>
            <div
              className="absolute top-1 text-[10px] font-mono uppercase tracking-wider text-accent font-semibold"
              style={{ left: callChainLayout.focusNode.x }}
            >
              Selected {callChainLayout.focusNode.astNodeType === 'ClassDef' ? 'Class' : 'Function'}
            </div>
            <div
              className="absolute top-1 text-[10px] font-mono uppercase tracking-wider text-accent font-semibold"
              style={{ left: callChainLayout.focusNode.x + callChainLayout.focusNode.width + 110 }}
            >
              Downstream Callees ({callChainLayout.callees.length})
            </div>

            {/* SVG Directional Arrows */}
            <svg
              width={callChainLayout.width}
              height={callChainLayout.height}
              className="absolute inset-0 pointer-events-none overflow-visible"
            >
              <defs>
                <marker
                  id="chain-arrow-in"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={isLightTheme ? '#047857' : '#34d399'} />
                </marker>
                <marker
                  id="chain-arrow-out"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={isLightTheme ? '#0284c7' : '#38bdf8'} />
                </marker>
              </defs>
              {callChainLayout.edges.map((edge) => {
                const isIncoming = edge.kind === 'incoming';
                const stroke = isIncoming
                  ? isLightTheme
                    ? '#047857'
                    : '#34d399'
                  : isLightTheme
                  ? '#0284c7'
                  : '#38bdf8';
                return (
                  <path
                    key={edge.id}
                    d={edge.pathD}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={2}
                    strokeDasharray={edge.edgeType === 'inherits' ? '5 4' : undefined}
                    markerEnd={isIncoming ? 'url(#chain-arrow-in)' : 'url(#chain-arrow-out)'}
                  />
                );
              })}
            </svg>

            {/* Render Caller, Focus, and Callee Cards */}
            {[...callChainLayout.callers, callChainLayout.focusNode, ...callChainLayout.callees].map(
              (card) => {
                const isFocus = card.role === 'focus';
                const isCited = highlightedChunkIds?.has(card.id) ?? false;
                return (
                  <button
                    key={`${card.role}-${card.id}`}
                    type="button"
                    data-testid={`call-chain-card-${card.id}`}
                    onClick={() => {
                      setTraceSymbolId(card.id);
                      onSelectNode?.(card.id);
                    }}
                    style={{
                      left: card.x,
                      top: card.y,
                      width: card.width,
                      height: card.height,
                    }}
                    className={`absolute text-left rounded-lg border px-2.5 py-1.5 font-mono transition-colors cursor-pointer flex flex-col justify-between shadow-sm ${
                      isFocus
                        ? 'bg-accent-tint border-accent ring-2 ring-accent-border shadow-md'
                        : isCited
                        ? 'bg-elevated border-accent hover:border-accent'
                        : isLightTheme
                        ? 'bg-panel border-strong hover:border-accent-border hover:bg-chrome'
                        : 'bg-elevated border-strong hover:border-accent-border hover:bg-elevated/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className={`text-xs font-semibold truncate ${
                          isFocus ? 'text-accent' : 'text-ink'
                        }`}
                      >
                        {card.identifier}
                      </span>
                      <span className="text-[9px] text-ink-muted shrink-0">
                        {formatCodeItemBadge(card.astNodeType, card.identifier).label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-ink-muted">
                      <span className="truncate">{card.filePath}</span>
                      <span className="shrink-0 tabular-nums">{card.loc}L</span>
                    </div>
                  </button>
                );
              }
            )}

            {callChainLayout.callers.length === 0 && (
              <div className="absolute left-12 top-1/2 -translate-y-1/2 w-[220px] rounded-lg border border-dashed border-subtle p-3 text-[11px] font-mono text-ink-muted text-center">
                No incoming callers in repo
              </div>
            )}
            {callChainLayout.callees.length === 0 && (
              <div
                className="absolute top-1/2 -translate-y-1/2 w-[220px] rounded-lg border border-dashed border-subtle p-3 text-[11px] font-mono text-ink-muted text-center"
                style={{ left: callChainLayout.focusNode.x + callChainLayout.focusNode.width + 110 }}
              >
                No outgoing repo callees (leaf)
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // --- Macro View: 2D Layered Module Architecture Flow ---
  const strokeMuted = isLightTheme ? '#94a3b8' : '#475569';
  const strokeOut = isLightTheme ? '#0284c7' : '#38bdf8';
  const strokeIn = isLightTheme ? '#047857' : '#34d399';
  const strokeInherits = isLightTheme ? '#7e22ce' : '#a855f7';

  return (
    <div
      ref={containerRef}
      data-testid="architecture-flow-canvas"
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerUp}
      onPointerCancel={handleCanvasPointerCancel}
      className={`@container relative w-full h-full overflow-hidden touch-none overscroll-contain bg-canvas text-ink select-none cursor-grab active:cursor-grabbing ${className}`}
    >
      {/* Top Floating Controls HUD */}
      <div className="absolute top-2.5 left-2.5 right-2.5 z-20 flex flex-wrap items-center justify-between gap-1.5 pointer-events-none">
        {/* Search Filter */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          <div className="relative flex items-center">
            <MagnifyingGlass
              size={12}
              className="absolute left-2 text-ink-muted pointer-events-none"
            />
            <input
              type="text"
              data-testid="flow-module-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter files..."
              aria-label="Filter files in 2D architecture map"
              className="w-36 @[520px]:w-44 min-h-[26px] pl-6 pr-6 py-0.5 rounded border border-strong bg-panel/95 text-[11px] font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent backdrop-blur-xs"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear file filter"
                onClick={() => setSearchQuery('')}
                className="absolute right-1.5 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X size={11} />
              </button>
            )}
          </div>
        </div>

        {/* Zoom & Framing Actions */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          {citedModuleIds.size > 0 && (
            <button
              type="button"
              data-testid="flow-focus-cited-btn"
              onClick={handleFocusCited}
              className="inline-flex items-center gap-1 min-h-[26px] px-2.5 rounded border border-accent-solid bg-accent-solid text-on-solid hover:bg-accent-solid-hover text-[10px] @[520px]:text-xs font-mono font-semibold cursor-pointer shadow-sm emil-press"
            >
              <Crosshair size={12} weight="bold" />
              <span>Focus Cited ({citedModuleIds.size})</span>
            </button>
          )}

          <div className="inline-flex items-center rounded border border-strong bg-panel/95 p-0.5 text-[10px] font-mono shadow-sm backdrop-blur-xs">
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => adjustZoom(0.84)}
              className="min-w-[24px] min-h-[24px] flex items-center justify-center rounded hover:bg-elevated text-ink-secondary hover:text-ink cursor-pointer"
            >
              <Minus size={11} weight="bold" />
            </button>
            <span className="px-1.5 text-ink-muted tabular-nums">
              {Math.round(transform.scale * 100)}%
            </span>
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => adjustZoom(1.18)}
              className="min-w-[24px] min-h-[24px] flex items-center justify-center rounded hover:bg-elevated text-ink-secondary hover:text-ink cursor-pointer"
            >
              <Plus size={11} weight="bold" />
            </button>
          </div>

          <button
            type="button"
            data-testid="flow-fit-view-btn"
            onClick={() => {
              setIsolatedTier(null);
              setSearchQuery('');
              fitView();
            }}
            className="inline-flex items-center gap-1 min-h-[26px] px-2 rounded border border-strong bg-panel/95 text-ink hover:border-accent-border hover:text-accent text-[10px] @[520px]:text-xs font-mono cursor-pointer shadow-sm emil-press"
            title="Fit entire architecture map into view"
          >
            <ArrowsOut size={12} />
            <span>Fit</span>
          </button>
        </div>
      </div>

      {/* Crisp Native-Resolution Pan/Zoom World Layers (zero CSS bitmap scaling) */}
      {flowLayout.modules.length === 0 ? (
        <div className="w-full h-full flex flex-col items-center justify-center text-center p-6 font-mono text-xs text-ink-muted">
          No modules available for this repository.
        </div>
      ) : (
        <div className="absolute inset-0 overflow-hidden">
          {/* 1. Horizontal Topological Tier Bands (native screen coordinates) */}
          {flowLayout.tiers.map((band) => {
            const isDimmedBand = isolatedTier !== null && isolatedTier !== band.tier;
            const tierTextColor = resolveTierTextColor(band.tier, band.color);
            const s = transform.scale;
            const bandLeft = (flowLayout.bounds.minX + 16) * s + transform.x;
            const bandTop = band.y * s + transform.y;
            const bandW = (flowLayout.bounds.width - 32) * s;
            const bandH = band.height * s;
            return (
              <div
                key={band.tier}
                data-testid={`flow-tier-band-${band.tier}`}
                style={{
                  left: bandLeft,
                  top: bandTop,
                  width: bandW,
                  height: bandH,
                  opacity: isDimmedBand ? 0.22 : 1,
                }}
                className="absolute rounded-xl border border-strong/45 bg-panel/45 transition-opacity pointer-events-none"
              >
                <div className="absolute -top-3 left-3 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-canvas border border-subtle text-[10px] font-mono shadow-xs whitespace-nowrap">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: tierTextColor }}
                  />
                  <span className="font-bold" style={{ color: tierTextColor }}>
                    L{band.tier} · {band.name}
                  </span>
                  <span className="text-ink-muted tabular-nums">
                    ({band.moduleCount} {band.moduleCount === 1 ? 'file' : 'files'})
                  </span>
                </div>
              </div>
            );
          })}

          {/* 2. Native-Resolution Full-Viewport Vector SVG Edges (dynamic viewBox, never CSS-scaled) */}
          <svg
            width={viewportSize.width}
            height={viewportSize.height}
            viewBox={`${-transform.x / transform.scale} ${-transform.y / transform.scale} ${viewportSize.width / transform.scale} ${viewportSize.height / transform.scale}`}
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            <defs>
              {[
                { id: 'flow-arrow-muted', fill: strokeMuted },
                { id: 'flow-arrow-out', fill: strokeOut },
                { id: 'flow-arrow-in', fill: strokeIn },
                { id: 'flow-arrow-inherits', fill: strokeInherits },
              ].map((m) => (
                <marker
                  key={m.id}
                  id={m.id}
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9.5 5 L 0 8.5 z" fill={m.fill} />
                </marker>
              ))}
            </defs>

            {flowLayout.edges.map((edge: FlowModuleEdge) => {
              const touchesFocus = Boolean(
                activeFocusModuleId &&
                  (edge.source === activeFocusModuleId || edge.target === activeFocusModuleId)
              );
              const connectsCitedPair =
                citedModuleIds.size >= 2 &&
                citedModuleIds.has(edge.source) &&
                citedModuleIds.has(edge.target);
              const touchesCited =
                citedModuleIds.has(edge.source) || citedModuleIds.has(edge.target);
              const bothMatchFilter =
                matchingModuleIds.has(edge.source) && matchingModuleIds.has(edge.target);
              const isEdgeHovered = hoveredEdgeId === edge.id;

              let stroke = strokeMuted;
              let marker = 'url(#flow-arrow-muted)';
              let opacity = hasActiveFilter ? (bothMatchFilter ? 0.42 : 0.06) : 0.36;

              if (activeFocusModuleId) {
                if (edge.source === activeFocusModuleId) {
                  stroke = strokeOut;
                  marker = 'url(#flow-arrow-out)';
                  opacity = 0.95;
                } else if (edge.target === activeFocusModuleId) {
                  stroke = strokeIn;
                  marker = 'url(#flow-arrow-in)';
                  opacity = 0.95;
                } else if (connectsCitedPair) {
                  stroke = strokeOut;
                  marker = 'url(#flow-arrow-out)';
                  opacity = 0.65;
                } else {
                  opacity = 0.07;
                }
              } else if (connectsCitedPair) {
                stroke = strokeOut;
                marker = 'url(#flow-arrow-out)';
                opacity = 0.96;
              } else if (touchesCited) {
                stroke = strokeOut;
                marker = 'url(#flow-arrow-out)';
                opacity = citedModuleIds.size >= 2 ? 0.6 : 0.85;
              } else if (edge.inheritsCount > 0 && edge.callCount === 0) {
                stroke = strokeInherits;
                marker = 'url(#flow-arrow-inherits)';
                opacity = 0.52;
              }

              if (isEdgeHovered) {
                opacity = 1;
              }

              return (
                <g key={edge.id}>
                  {/* Invisible wider hit target for hover inspection */}
                  <path
                    d={edge.pathD}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={12}
                    className="pointer-events-auto cursor-pointer"
                    onMouseEnter={() => setHoveredEdgeId(edge.id)}
                    onMouseLeave={() => setHoveredEdgeId((prev) => (prev === edge.id ? null : prev))}
                  />
                  <path
                    d={edge.pathD}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={
                      connectsCitedPair
                        ? Math.max(2.6, edge.strokeWidth + 0.8)
                        : touchesFocus || isEdgeHovered
                        ? Math.max(2.2, edge.strokeWidth)
                        : edge.strokeWidth
                    }
                    strokeOpacity={opacity}
                    strokeDasharray={
                      edge.inheritsCount > 0 && edge.callCount === 0 ? '4 3' : undefined
                    }
                    markerEnd={marker}
                  />
                  {(touchesFocus || isEdgeHovered) && edge.weight > 1 && (
                    <g transform={`translate(${edge.labelX}, ${edge.labelY})`}>
                      <rect
                        x={-14}
                        y={-9}
                        width={28}
                        height={18}
                        rx={5}
                        fill={isLightTheme ? '#ffffff' : '#0b101d'}
                        stroke={stroke}
                        strokeWidth={1}
                      />
                      <text
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                        fontWeight="600"
                        fill={stroke}
                      >
                        ×{edge.weight}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>

          {/* 3. Crisp Native-HiDPI HTML Module Cards (direct screen geometry & typography, zero blur) */}
          {flowLayout.modules.map((mod) => {
            const isSelected = selectedModuleId === mod.id;
            const isHovered = hoveredModuleId === mod.id;
            const isCited = citedModuleIds.has(mod.id);
            const isUpstream = upstreamModuleIds.has(mod.id);
            const isDownstream = downstreamModuleIds.has(mod.id);
            const isMatched = matchingModuleIds.has(mod.id);

            const isDimmed =
              (hasActiveFilter && !isMatched) ||
              (Boolean(activeFocusModuleId) &&
                !isSelected &&
                !isHovered &&
                !isUpstream &&
                !isDownstream &&
                !isCited);

            const tierTextColor = resolveTierTextColor(mod.tier, mod.color);
            const s = transform.scale;
            const cardLeft = mod.x * s + transform.x;
            const cardTop = mod.y * s + transform.y;
            const cardW = mod.width * s;
            const cardH = mod.height * s;
            const titlePx = Math.max(8, 11.5 * s);
            const metaPx = Math.max(7, 9.2 * s);
            const badgePx = Math.max(6.5, 8 * s);
            const dotPx = Math.max(5, Math.round(8 * s));

            return (
              <button
                key={mod.id}
                type="button"
                data-flow-card="true"
                data-testid={`flow-module-card-${mod.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleSelectModuleCard(mod);
                }}
                onMouseEnter={() => setHoveredModuleId(mod.id)}
                onMouseLeave={() => setHoveredModuleId((prev) => (prev === mod.id ? null : prev))}
                style={{
                  left: cardLeft,
                  top: cardTop,
                  width: cardW,
                  height: cardH,
                  padding: `${Math.max(4, Math.round(8 * s))}px ${Math.max(6, Math.round(10 * s))}px`,
                  borderRadius: `${Math.max(5, Math.round(8 * s))}px`,
                  borderTopColor:
                    isSelected || isCited || isUpstream || isDownstream
                      ? undefined
                      : tierTextColor,
                  borderTopWidth:
                    isSelected || isCited || isUpstream || isDownstream
                      ? undefined
                      : `${Math.max(2, Math.round(2.5 * s))}px`,
                  opacity: isDimmed ? 0.28 : 1,
                }}
                className={`absolute text-left border font-mono transition-colors cursor-pointer flex flex-col justify-between shadow-md overflow-hidden ${
                  isSelected
                    ? 'bg-accent-tint border-accent ring-2 ring-accent-border shadow-lg'
                    : isCited
                    ? isLightTheme
                      ? 'bg-panel border-accent ring-1 ring-accent-border'
                      : 'bg-elevated border-accent ring-1 ring-accent-border'
                    : isUpstream
                    ? isLightTheme
                      ? 'bg-panel border-ok'
                      : 'bg-elevated border-ok/90'
                    : isDownstream
                    ? isLightTheme
                      ? 'bg-panel border-accent'
                      : 'bg-elevated border-accent/80'
                    : isLightTheme
                    ? 'bg-panel border-strong hover:border-accent hover:bg-chrome'
                    : 'bg-elevated border-strong hover:border-accent-border hover:bg-panel'
                }`}
              >
                {/* Top Row: Tier Dot + File Label + Badges */}
                <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="rounded-xs shrink-0"
                      style={{ width: dotPx, height: dotPx, backgroundColor: tierTextColor }}
                    />
                    <span
                      className="font-bold text-ink truncate leading-tight"
                      style={{ fontSize: `${titlePx}px` }}
                    >
                      {mod.label}
                    </span>
                  </div>
                  {isCited && (
                    <span
                      className="px-1 py-0.5 rounded bg-accent-solid text-on-solid font-bold uppercase tracking-wide leading-none shrink-0"
                      style={{ fontSize: `${badgePx}px` }}
                    >
                      Cited
                    </span>
                  )}
                </div>

                {/* Middle Row: Directory or Top Symbols preview */}
                <div
                  className="text-ink-muted truncate w-full leading-tight"
                  style={{ fontSize: `${metaPx}px` }}
                >
                  {mod.directory ? `${mod.directory}/` : mod.topSymbols.slice(0, 2).join(', ') || 'root'}
                </div>

                {/* Bottom Row: Metrics & Coupling */}
                <div
                  className="flex items-center justify-between gap-2 text-ink-secondary pt-1 border-t border-subtle/60 w-full tabular-nums leading-none"
                  style={{ fontSize: `${metaPx}px` }}
                >
                  <span className="truncate">
                    {formatFileSummary(mod.classCount, mod.functionCount, mod.symbolCount)}
                  </span>
                  <span className="text-ink-muted shrink-0">
                    <span className={mod.inDegree > 0 ? 'text-ok font-semibold' : ''}>
                      {mod.inDegree} in
                    </span>{' '}
                    ·{' '}
                    <span className={mod.outDegree > 0 ? 'text-accent font-semibold' : ''}>
                      {mod.outDegree} out
                    </span>
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Edge Inspection Floating Pill */}
      {hoveredEdge && (
        <div className="absolute bottom-2.5 right-2.5 z-20 max-w-xs rounded-lg border border-accent-border bg-panel/95 px-2.5 py-1.5 text-[10px] font-mono text-ink shadow-md backdrop-blur-xs pointer-events-none">
          <div className="font-semibold text-accent truncate">
            {hoveredEdge.source.split('/').pop()} → {hoveredEdge.target.split('/').pop()}
          </div>
          <div className="text-ink-muted mt-0.5 tabular-nums">
            {hoveredEdge.callCount} calls · {hoveredEdge.importCount} imports
            {hoveredEdge.inheritsCount > 0 ? ` · ${hoveredEdge.inheritsCount} extends` : ''}
          </div>
          {hoveredEdge.sampleCalls.length > 0 && (
            <div className="text-ink-secondary truncate mt-0.5">
              {hoveredEdge.sampleCalls.slice(0, 3).join(', ')}
            </div>
          )}
        </div>
      )}

      {/* Bottom-Left Compact Layer Legend */}
      <div className="absolute bottom-2.5 left-2.5 z-10 flex flex-wrap items-center gap-1 p-1.5 rounded-lg bg-panel/95 border border-subtle backdrop-blur-xs font-mono text-[10px]">
        {[3, 2, 1, 0].map((tierNum) => {
          const band = flowLayout.tiers.find((b) => b.tier === tierNum);
          const tierMeta = graphData.tiers.find((t) => t.tier === tierNum);
          const count = band?.moduleCount ?? 0;
          const color = resolveTierTextColor(tierNum, tierMeta?.color || '#818cf8');
          const isIso = isolatedTier === tierNum;
          return (
            <button
              key={tierNum}
              type="button"
              data-testid={`flow-tier-filter-${tierNum}`}
              onClick={() => setIsolatedTier((prev) => (prev === tierNum ? null : tierNum))}
              aria-pressed={isIso}
              className={`inline-flex items-center gap-1 min-h-[24px] px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                isIso
                  ? 'bg-accent-tint text-ink ring-1 ring-accent-border'
                  : 'text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
              title={`Isolate Layer ${tierNum}: ${tierMeta?.name || ''}`}
            >
              <span className="w-2 h-2 rounded-xs shrink-0" style={{ backgroundColor: color }} />
              <span className="font-semibold" style={{ color }}>
                L{tierNum}
              </span>
              <span className="text-ink-muted tabular-nums">({count})</span>
            </button>
          );
        })}
      </div>
    </div>
  );
});
