/**
 * Pure TypeScript Sugiyama Layered Architecture Layout Engine
 * Zero external dependencies, zero DOM/WebGL imports, deterministic (<5ms).
 *
 * Powers both:
 * 1. The primary 2D Layered Architecture Flow canvas (Modules -> Symbol Call-Chain)
 * 2. Shared barycenter crossing-minimized horizontal ordering for 3D Strata X-Z alignment.
 */

import type {
  StrataCycleInfoDTO,
  StrataEdgeDTO,
  StrataModuleEdgeDTO,
  StrataModuleNodeDTO,
  StrataNodeDTO,
  StrataTierDTO,
} from '../../types';

export const ARCHITECTURE_TIER_COLORS: Record<number, string> = {
  0: '#818cf8', // Tier 0: Leaf & Primitives (Indigo)
  1: '#a855f7', // Tier 1: Core Modules (Violet)
  2: '#f59e0b', // Tier 2: Domain & Flows (Amber)
  3: '#34d399', // Tier 3: Entrypoints & Orchestrators (Emerald)
};

export const ARCHITECTURE_TIER_DEFAULTS: Record<number, { name: string; description: string }> = {
  0: {
    name: 'Foundations',
    description: 'Leaf modules: data models, constants, types, and shared utilities.',
  },
  1: {
    name: 'Shared Modules',
    description: 'Reusable core modules, storage/transport layers, and helpers.',
  },
  2: {
    name: 'Core Flows',
    description: 'Primary domain logic, processing pipelines, and coordinating modules.',
  },
  3: {
    name: 'Entrypoints',
    description: 'Top-level public APIs, CLI commands, and application entrypoints.',
  },
};

export interface FlowModuleNode {
  id: string;
  filePath: string;
  label: string;
  directory: string;
  tier: number;
  tierName: string;
  color: string;
  topoDepth: number;
  sccId: number;
  inCycle: boolean;
  symbolCount: number;
  classCount: number;
  functionCount: number;
  loc: number;
  inDegree: number;
  outDegree: number;
  symbolIds: string[];
  topSymbols: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  orderIndex: number;
  barycenterNorm: number; // Normalized [-1, 1] horizontal rank within tier
}

export interface FlowModuleEdge {
  id: string;
  source: string;
  target: string;
  weight: number;
  callCount: number;
  importCount: number;
  inheritsCount: number;
  isCycleEdge: boolean;
  direction: 'downward' | 'upward' | 'lateral';
  sampleCalls: string[];
  sourceTier: number;
  targetTier: number;
  pathD: string;
  labelX: number;
  labelY: number;
  strokeWidth: number;
}

export interface FlowTierBand {
  tier: number;
  name: string;
  description: string;
  color: string;
  y: number;
  height: number;
  moduleCount: number;
  symbolCount: number;
}

export interface ArchitectureFlowLayout {
  modules: FlowModuleNode[];
  edges: FlowModuleEdge[];
  tiers: FlowTierBand[];
  cycles: StrataCycleInfoDTO[];
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    width: number;
    height: number;
  };
  barycenterByModule: Map<string, number>;
  orderByTier: Map<number, string[]>;
}

export interface CallChainSymbolCard {
  id: string;
  identifier: string;
  filePath: string;
  astNodeType: string;
  tier: number;
  color: string;
  loc: number;
  role: 'caller' | 'focus' | 'callee';
  callName?: string;
  edgeType?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

export interface CallChainEdge {
  id: string;
  source: string;
  target: string;
  callName?: string;
  edgeType?: string;
  kind: 'incoming' | 'outgoing';
  pathD: string;
}

export interface SymbolCallChainLayout {
  focusNode: CallChainSymbolCard;
  callers: CallChainSymbolCard[];
  callees: CallChainSymbolCard[];
  edges: CallChainEdge[];
  width: number;
  height: number;
}

export interface ArchitectureLayoutInput {
  nodes: StrataNodeDTO[];
  edges: StrataEdgeDTO[];
  tiers?: Partial<StrataTierDTO>[];
  modules?: StrataModuleNodeDTO[];
  moduleEdges?: StrataModuleEdgeDTO[];
  cycles?: StrataCycleInfoDTO[];
}

export interface ArchitectureLayoutOptions {
  cardWidth?: number;
  cardHeight?: number;
  gapX?: number;
  subRowGapY?: number;
  tierGapY?: number;
  tierPaddingY?: number;
  maxCardsPerRow?: number;
  crossingSweeps?: number;
}

function normalizePath(filePath: string | undefined): string {
  const cleaned = (filePath || '').replace(/\\/g, '/').trim().replace(/^\/+|\/+$/g, '');
  return cleaned || 'module';
}

function splitModuleLabel(normPath: string): { label: string; directory: string } {
  const parts = normPath.split('/').filter(Boolean);
  if (parts.length === 0) return { label: 'module', directory: '' };
  const fileName = parts[parts.length - 1];
  const directory = parts.slice(0, -1).join('/');
  const label =
    (fileName === '__init__.py' || fileName === 'index.ts' || fileName === 'index.tsx' || fileName === 'index.js') &&
    parts.length >= 2
      ? `${parts[parts.length - 2]}/${fileName}`
      : fileName;
  return { label, directory };
}

/**
 * Synthesizes module-level nodes & edges client-side when legacy/mock graph fixtures
 * supply only symbol-level `nodes` and `edges`.
 */
export function ensureModuleGraph(input: ArchitectureLayoutInput): {
  modules: StrataModuleNodeDTO[];
  moduleEdges: StrataModuleEdgeDTO[];
  cycles: StrataCycleInfoDTO[];
} {
  if (input.modules && input.modules.length > 0) {
    return {
      modules: input.modules,
      moduleEdges: input.moduleEdges ?? [],
      cycles: input.cycles ?? [],
    };
  }

  const byMod = new Map<string, StrataNodeDTO[]>();
  const nodeMod = new Map<string, string>();
  const symDegree = new Map<string, number>();

  for (const n of input.nodes) {
    const mId = normalizePath(n.moduleId ?? n.filePath);
    nodeMod.set(n.id, mId);
    let list = byMod.get(mId);
    if (!list) {
      list = [];
      byMod.set(mId, list);
    }
    list.push(n);
  }

  const edgeAgg = new Map<
    string,
    {
      source: string;
      target: string;
      callCount: number;
      inheritsCount: number;
      sampleCalls: string[];
    }
  >();

  for (const e of input.edges) {
    symDegree.set(e.source, (symDegree.get(e.source) ?? 0) + 1);
    symDegree.set(e.target, (symDegree.get(e.target) ?? 0) + 1);
    const srcM = nodeMod.get(e.source);
    const tgtM = nodeMod.get(e.target);
    if (!srcM || !tgtM || srcM === tgtM) continue;
    const key = `${srcM}->${tgtM}`;
    let entry = edgeAgg.get(key);
    if (!entry) {
      entry = { source: srcM, target: tgtM, callCount: 0, inheritsCount: 0, sampleCalls: [] };
      edgeAgg.set(key, entry);
    }
    if (e.edgeType === 'inherits') entry.inheritsCount += 1;
    else entry.callCount += 1;
    if (e.callName && !entry.sampleCalls.includes(e.callName) && entry.sampleCalls.length < 5) {
      entry.sampleCalls.push(e.callName);
    }
  }

  const modInDeg = new Map<string, number>();
  const modOutDeg = new Map<string, number>();
  for (const agg of edgeAgg.values()) {
    modOutDeg.set(agg.source, (modOutDeg.get(agg.source) ?? 0) + 1);
    modInDeg.set(agg.target, (modInDeg.get(agg.target) ?? 0) + 1);
  }

  const modTier = new Map<string, number>();
  const modules: StrataModuleNodeDTO[] = [];
  for (const mId of Array.from(byMod.keys()).sort()) {
    const list = byMod.get(mId)!;
    const { label, directory } = splitModuleLabel(mId);
    // Majority tier across symbols in module
    const tierFreq = new Map<number, number>();
    let classCount = 0;
    let funcCount = 0;
    let loc = 0;
    for (const sym of list) {
      const t = Math.max(0, Math.min(3, Number.isInteger(sym.tier) ? sym.tier : 0));
      tierFreq.set(t, (tierFreq.get(t) ?? 0) + 1);
      if (sym.astNodeType === 'ClassDef') classCount += 1;
      else funcCount += 1;
      const start = sym.startLine ?? 1;
      const end = sym.endLine ?? start;
      loc += Math.max(1, end - start + 1);
    }
    let bestTier = 0;
    let bestCount = -1;
    for (const [t, cnt] of tierFreq.entries()) {
      if (cnt > bestCount || (cnt === bestCount && t > bestTier)) {
        bestTier = t;
        bestCount = cnt;
      }
    }
    modTier.set(mId, bestTier);
    const sortedSyms = [...list].sort(
      (a, b) => (symDegree.get(b.id) ?? 0) - (symDegree.get(a.id) ?? 0) || a.id.localeCompare(b.id)
    );
    modules.push({
      id: mId,
      filePath: mId,
      label,
      directory,
      tier: bestTier,
      topoDepth: bestTier,
      sccId: -1,
      inCycle: false,
      symbolCount: list.length,
      classCount,
      functionCount: funcCount,
      loc: Math.max(1, loc),
      inDegree: modInDeg.get(mId) ?? 0,
      outDegree: modOutDeg.get(mId) ?? 0,
      symbolIds: sortedSyms.map((s) => s.id),
      topSymbols: sortedSyms.slice(0, 6).map((s) => s.identifier),
    });
  }

  const moduleEdges: StrataModuleEdgeDTO[] = [];
  for (const [id, agg] of edgeAgg.entries()) {
    const srcT = modTier.get(agg.source) ?? 0;
    const tgtT = modTier.get(agg.target) ?? 0;
    const direction = srcT > tgtT ? 'downward' : srcT < tgtT ? 'upward' : 'lateral';
    moduleEdges.push({
      id,
      source: agg.source,
      target: agg.target,
      weight: Math.max(1, agg.callCount + agg.inheritsCount * 2),
      callCount: agg.callCount,
      importCount: 0,
      inheritsCount: agg.inheritsCount,
      isCycleEdge: false,
      direction,
      sampleCalls: agg.sampleCalls,
    });
  }

  return { modules, moduleEdges, cycles: input.cycles ?? [] };
}

/**
 * Counts pairwise edge crossings between adjacent tiers for a given layer ordering.
 * Useful for verifying Sugiyama barycenter crossing minimization.
 */
export function countLayerCrossings(
  orderByTier: Map<number, string[]>,
  edges: ReadonlyArray<{ source: string; target: string }>
): number {
  const tierOf = new Map<string, number>();
  const posOf = new Map<string, number>();
  for (const [tier, ids] of orderByTier.entries()) {
    ids.forEach((id, idx) => {
      tierOf.set(id, tier);
      posOf.set(id, idx);
    });
  }

  // Group edges by (highTier, lowTier) pair
  const pairBuckets = new Map<string, Array<[number, number]>>();
  for (const e of edges) {
    const ts = tierOf.get(e.source);
    const tt = tierOf.get(e.target);
    if (ts === undefined || tt === undefined || ts === tt) continue;
    const highTier = Math.max(ts, tt);
    const lowTier = Math.min(ts, tt);
    const uPos = ts === highTier ? posOf.get(e.source)! : posOf.get(e.target)!;
    const vPos = ts === highTier ? posOf.get(e.target)! : posOf.get(e.source)!;
    const key = `${highTier}:${lowTier}`;
    let list = pairBuckets.get(key);
    if (!list) {
      list = [];
      pairBuckets.set(key, list);
    }
    list.push([uPos, vPos]);
  }

  let crossings = 0;
  for (const pairs of pairBuckets.values()) {
    for (let i = 0; i < pairs.length; i++) {
      const [u1, v1] = pairs[i];
      for (let j = i + 1; j < pairs.length; j++) {
        const [u2, v2] = pairs[j];
        if ((u1 < u2 && v1 > v2) || (u1 > u2 && v1 < v2)) {
          crossings += 1;
        }
      }
    }
  }
  return crossings;
}

/**
 * Multi-pass Sugiyama barycenter crossing minimization across tiers 3 -> 0.
 * Returns deterministic per-tier ordered module IDs and normalized [-1, 1] x-ranks.
 */
export function minimizeLayerCrossings(
  modules: ReadonlyArray<StrataModuleNodeDTO>,
  edges: ReadonlyArray<StrataModuleEdgeDTO>,
  sweeps: number = 4
): {
  orderByTier: Map<number, string[]>;
  barycenterByModule: Map<string, number>;
} {
  const tierOrder = [3, 2, 1, 0];
  const orderByTier = new Map<number, string[]>([
    [3, []],
    [2, []],
    [1, []],
    [0, []],
  ]);

  const modMap = new Map<string, StrataModuleNodeDTO>();
  const modTier = new Map<string, number>();

  for (const m of modules) {
    const t = Math.max(0, Math.min(3, Number.isInteger(m.tier) ? m.tier : 0));
    modMap.set(m.id, m);
    modTier.set(m.id, t);
    orderByTier.get(t)!.push(m.id);
  }

  // Deterministic initial sort within each tier: directory -> descending total degree -> id
  for (const t of tierOrder) {
    orderByTier.get(t)!.sort((aId, bId) => {
      const a = modMap.get(aId)!;
      const b = modMap.get(bId)!;
      const dirCmp = (a.directory ?? '').localeCompare(b.directory ?? '');
      if (dirCmp !== 0) return dirCmp;
      const degA = (a.inDegree ?? 0) + (a.outDegree ?? 0);
      const degB = (b.inDegree ?? 0) + (b.outDegree ?? 0);
      if (degB !== degA) return degB - degA;
      return a.id.localeCompare(b.id);
    });
  }

  // Undirected weighted neighbor lists for cross-tier attraction
  const neighbors = new Map<string, Array<{ id: string; tier: number; weight: number }>>();
  for (const e of edges) {
    const ts = modTier.get(e.source);
    const tt = modTier.get(e.target);
    if (ts === undefined || tt === undefined || ts === tt) continue;
    const w = Math.max(1, e.weight ?? 1);
    let sList = neighbors.get(e.source);
    if (!sList) {
      sList = [];
      neighbors.set(e.source, sList);
    }
    sList.push({ id: e.target, tier: tt, weight: w });

    let tList = neighbors.get(e.target);
    if (!tList) {
      tList = [];
      neighbors.set(e.target, tList);
    }
    tList.push({ id: e.source, tier: ts, weight: w });
  }

  const getNormalizedPos = (ids: string[]): Map<string, number> => {
    const map = new Map<string, number>();
    const n = ids.length;
    for (let i = 0; i < n; i++) {
      map.set(ids[i], n <= 1 ? 0 : (i / (n - 1)) * 2 - 1);
    }
    return map;
  };

  const reorderTier = (tier: number, direction: 'down' | 'up') => {
    const ids = orderByTier.get(tier)!;
    if (ids.length <= 1) return;

    // Build normalized positions of all reference tiers
    const refPositions = new Map<number, Map<string, number>>();
    for (const refT of tierOrder) {
      if (direction === 'down' && refT <= tier) continue;
      if (direction === 'up' && refT >= tier) continue;
      refPositions.set(refT, getNormalizedPos(orderByTier.get(refT)!));
    }

    const currentPos = getNormalizedPos(ids);
    const scores = new Map<string, number>();

    for (const id of ids) {
      const nbs = neighbors.get(id) ?? [];
      let weightedSum = 0;
      let totalWeight = 0;
      for (const nb of nbs) {
        const refMap = refPositions.get(nb.tier);
        if (!refMap) continue;
        const pos = refMap.get(nb.id);
        if (pos === undefined) continue;
        // Adjacent tiers get stronger attraction than multi-hop skips
        const tierDist = Math.abs(nb.tier - tier);
        const effWeight = (1 + Math.log2(nb.weight)) / tierDist;
        weightedSum += pos * effWeight;
        totalWeight += effWeight;
      }
      scores.set(id, totalWeight > 0 ? weightedSum / totalWeight : currentPos.get(id) ?? 0);
    }

    ids.sort((a, b) => {
      const diff = (scores.get(a) ?? 0) - (scores.get(b) ?? 0);
      if (Math.abs(diff) > 1e-6) return diff;
      return a.localeCompare(b);
    });
  };

  const activeTiers = tierOrder.filter((t) => (orderByTier.get(t)?.length ?? 0) > 0);
  if (activeTiers.length >= 2) {
    for (let s = 0; s < sweeps; s++) {
      // Top-down pass (Tier 3 -> Tier 0)
      for (let i = 1; i < activeTiers.length; i++) {
        reorderTier(activeTiers[i], 'down');
      }
      // Bottom-up pass (Tier 0 -> Tier 3)
      for (let i = activeTiers.length - 2; i >= 0; i--) {
        reorderTier(activeTiers[i], 'up');
      }
    }
  }

  const barycenterByModule = new Map<string, number>();
  for (const t of tierOrder) {
    const ids = orderByTier.get(t)!;
    const normMap = getNormalizedPos(ids);
    for (const [id, val] of normMap.entries()) {
      barycenterByModule.set(id, val);
    }
  }

  return { orderByTier, barycenterByModule };
}

/**
 * Generates clean cubic Bezier SVG path geometry for module dependencies.
 */
function buildModuleEdgePath(
  src: FlowModuleNode,
  tgt: FlowModuleNode,
  direction: 'downward' | 'upward' | 'lateral',
  isCycleEdge: boolean,
  maxAbsX: number,
  edgeIndex: number
): { pathD: string; labelX: number; labelY: number } {
  const sameSubRow = Math.abs(src.centerY - tgt.centerY) < 4;

  // 1. Upward / Feedback cycle edge: sweep cleanly around the closer outer flank
  if (direction === 'upward' || (isCycleEdge && src.centerY > tgt.centerY)) {
    const useRightFlank = src.centerX + tgt.centerX >= 0;
    const flankOffset = 46 + (edgeIndex % 5) * 14;
    const startX = useRightFlank ? src.x + src.width : src.x;
    const endX = useRightFlank ? tgt.x + tgt.width + 4 : tgt.x - 4;
    const startY = src.centerY;
    const endY = tgt.centerY;
    const ctrlX = useRightFlank
      ? Math.max(src.x + src.width, tgt.x + tgt.width, maxAbsX) + flankOffset
      : Math.min(src.x, tgt.x, -maxAbsX) - flankOffset;
    return {
      pathD: `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${ctrlX.toFixed(1)} ${startY.toFixed(1)}, ${ctrlX.toFixed(1)} ${endY.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`,
      labelX: ctrlX * 0.78 + ((startX + endX) / 2) * 0.22,
      labelY: (startY + endY) / 2,
    };
  }

  // 2. Lateral same-row edge: graceful top arch above the row
  if (sameSubRow) {
    const startX = src.centerX;
    const endX = tgt.centerX;
    const startY = src.y;
    const endY = tgt.y - 4;
    const span = Math.abs(endX - startX);
    const archH = Math.min(54, 24 + span * 0.065);
    const midY = Math.min(startY, endY) - archH;
    return {
      pathD: `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${startX.toFixed(1)} ${midY.toFixed(1)}, ${endX.toFixed(1)} ${midY.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`,
      labelX: (startX + endX) / 2,
      labelY: midY + archH * 0.25,
    };
  }

  // 3. Standard top-down dependency (or multi-subrow within same tier)
  const goingDown = src.centerY < tgt.centerY;
  const startX = src.centerX;
  const endX = tgt.centerX;
  const startY = goingDown ? src.y + src.height : src.y;
  const endY = goingDown ? tgt.y - 4 : tgt.y + tgt.height + 4;
  const dy = Math.max(36, Math.abs(endY - startY) * 0.44);
  const c1Y = goingDown ? startY + dy : startY - dy;
  const c2Y = goingDown ? endY - dy : endY + dy;

  return {
    pathD: `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${startX.toFixed(1)} ${c1Y.toFixed(1)}, ${endX.toFixed(1)} ${c2Y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`,
    labelX: (startX + endX) / 2,
    labelY: (startY + endY) / 2,
  };
}

/**
 * Main 2D Sugiyama Layered Architecture Layout Calculator.
 */
export function computeArchitectureFlowLayout(
  input: ArchitectureLayoutInput,
  options: ArchitectureLayoutOptions = {}
): ArchitectureFlowLayout {
  const {
    cardWidth = 208,
    cardHeight = 76,
    gapX = 32,
    subRowGapY = 26,
    tierGapY = 88,
    tierPaddingY = 22,
    maxCardsPerRow = 7,
    crossingSweeps = 4,
  } = options;

  const { modules: rawModules, moduleEdges: rawEdges, cycles } = ensureModuleGraph(input);
  const { orderByTier, barycenterByModule } = minimizeLayerCrossings(
    rawModules,
    rawEdges,
    crossingSweeps
  );

  const rawModMap = new Map<string, StrataModuleNodeDTO>();
  for (const m of rawModules) {
    rawModMap.set(m.id, m);
  }

  const tierInfoMap = new Map<number, { name: string; description: string; color: string }>();
  for (const t of [0, 1, 2, 3]) {
    const custom = input.tiers?.find((item) => item.tier === t);
    tierInfoMap.set(t, {
      name: custom?.name || ARCHITECTURE_TIER_DEFAULTS[t].name,
      description: custom?.description || ARCHITECTURE_TIER_DEFAULTS[t].description,
      color: custom?.color || ARCHITECTURE_TIER_COLORS[t],
    });
  }

  const tierSequence = [3, 2, 1, 0];
  const positionedModules: FlowModuleNode[] = [];
  const positionedMap = new Map<string, FlowModuleNode>();
  const tierBands: FlowTierBand[] = [];

  let cursorY = 36;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = 0;
  let maxY = 0;

  for (const tierNum of tierSequence) {
    const ids = orderByTier.get(tierNum) ?? [];
    if (ids.length === 0) continue;

    const meta = tierInfoMap.get(tierNum)!;
    const numSubRows = Math.ceil(ids.length / maxCardsPerRow);
    const perRow = Math.ceil(ids.length / numSubRows);
    const bandTop = cursorY;
    let symbolTotal = 0;

    for (let r = 0; r < numSubRows; r++) {
      const rowSlice = ids.slice(r * perRow, (r + 1) * perRow);
      const rowWidth = rowSlice.length * cardWidth + Math.max(0, rowSlice.length - 1) * gapX;
      const startX = -rowWidth / 2;
      const rowY = bandTop + tierPaddingY + r * (cardHeight + subRowGapY);

      rowSlice.forEach((modId, localIdx) => {
        const raw = rawModMap.get(modId)!;
        const x = startX + localIdx * (cardWidth + gapX);
        const y = rowY;
        const orderIndex = r * perRow + localIdx;
        symbolTotal += raw.symbolCount ?? raw.symbolIds?.length ?? 0;

        const node: FlowModuleNode = {
          id: raw.id,
          filePath: raw.filePath,
          label: raw.label,
          directory: raw.directory ?? '',
          tier: tierNum,
          tierName: meta.name,
          color: meta.color,
          topoDepth: raw.topoDepth ?? tierNum,
          sccId: raw.sccId ?? -1,
          inCycle: Boolean(raw.inCycle),
          symbolCount: raw.symbolCount ?? raw.symbolIds?.length ?? 0,
          classCount: raw.classCount ?? 0,
          functionCount: raw.functionCount ?? 0,
          loc: Math.max(1, raw.loc ?? 1),
          inDegree: raw.inDegree ?? 0,
          outDegree: raw.outDegree ?? 0,
          symbolIds: raw.symbolIds ?? [],
          topSymbols: raw.topSymbols ?? [],
          x,
          y,
          width: cardWidth,
          height: cardHeight,
          centerX: x + cardWidth / 2,
          centerY: y + cardHeight / 2,
          orderIndex,
          barycenterNorm: barycenterByModule.get(modId) ?? 0,
        };

        positionedModules.push(node);
        positionedMap.set(node.id, node);

        if (x < minX) minX = x;
        if (x + cardWidth > maxX) maxX = x + cardWidth;
      });
    }

    const bandHeight =
      tierPaddingY * 2 + numSubRows * cardHeight + Math.max(0, numSubRows - 1) * subRowGapY;
    tierBands.push({
      tier: tierNum,
      name: meta.name,
      description: meta.description,
      color: meta.color,
      y: bandTop,
      height: bandHeight,
      moduleCount: ids.length,
      symbolCount: symbolTotal,
    });

    cursorY = bandTop + bandHeight + tierGapY;
    maxY = bandTop + bandHeight + 48;
  }

  if (positionedModules.length === 0) {
    minX = -240;
    maxX = 240;
    minY = 0;
    maxY = 320;
  } else {
    minX -= 110;
    maxX += 110;
    minY = 0;
  }

  const maxAbsX = Math.max(Math.abs(minX), Math.abs(maxX)) - 50;

  const flowEdges: FlowModuleEdge[] = [];
  rawEdges.forEach((rawEdge, idx) => {
    const src = positionedMap.get(rawEdge.source);
    const tgt = positionedMap.get(rawEdge.target);
    if (!src || !tgt) return;

    const dir: 'downward' | 'upward' | 'lateral' =
      rawEdge.direction === 'upward' || rawEdge.direction === 'lateral' || rawEdge.direction === 'downward'
        ? rawEdge.direction
        : src.tier > tgt.tier
        ? 'downward'
        : src.tier < tgt.tier
        ? 'upward'
        : 'lateral';

    const weight = Math.max(1, rawEdge.weight ?? 1);
    const strokeWidth = Math.min(3.6, Math.max(1.25, 1.15 + Math.log2(weight + 1) * 0.65));
    const isCycleEdge = Boolean(rawEdge.isCycleEdge);

    const { pathD, labelX, labelY } = buildModuleEdgePath(src, tgt, dir, isCycleEdge, maxAbsX, idx);

    flowEdges.push({
      id: rawEdge.id,
      source: rawEdge.source,
      target: rawEdge.target,
      weight,
      callCount: rawEdge.callCount ?? 0,
      importCount: rawEdge.importCount ?? 0,
      inheritsCount: rawEdge.inheritsCount ?? 0,
      isCycleEdge,
      direction: dir,
      sampleCalls: rawEdge.sampleCalls ?? [],
      sourceTier: src.tier,
      targetTier: tgt.tier,
      pathD,
      labelX,
      labelY,
      strokeWidth,
    });
  });

  return {
    modules: positionedModules,
    edges: flowEdges,
    tiers: tierBands,
    cycles,
    bounds: {
      minX,
      maxX,
      minY,
      maxY,
      width: Math.max(480, maxX - minX),
      height: Math.max(320, maxY - minY),
    },
    barycenterByModule,
    orderByTier,
  };
}

/**
 * Focused 3-column Symbol Call-Chain Sub-Layout:
 * [Upstream Callers] -> [Focused Symbol] -> [Downstream Callees]
 */
export function computeSymbolCallChainLayout(
  focusSymbolId: string,
  nodes: ReadonlyArray<StrataNodeDTO>,
  edges: ReadonlyArray<StrataEdgeDTO>
): SymbolCallChainLayout | null {
  const nodeMap = new Map<string, StrataNodeDTO>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }
  const focus = nodeMap.get(focusSymbolId);
  if (!focus) return null;

  const incomingMap = new Map<string, { node: StrataNodeDTO; callName?: string; edgeType?: string }>();
  const outgoingMap = new Map<string, { node: StrataNodeDTO; callName?: string; edgeType?: string }>();

  for (const e of edges) {
    if (e.target === focusSymbolId && e.source !== focusSymbolId) {
      const src = nodeMap.get(e.source);
      if (src && !incomingMap.has(src.id)) {
        incomingMap.set(src.id, { node: src, callName: e.callName, edgeType: e.edgeType });
      }
    } else if (e.source === focusSymbolId && e.target !== focusSymbolId) {
      const tgt = nodeMap.get(e.target);
      if (tgt && !outgoingMap.has(tgt.id)) {
        outgoingMap.set(tgt.id, { node: tgt, callName: e.callName, edgeType: e.edgeType });
      }
    }
  }

  const cardW = 220;
  const cardH = 64;
  const gapY = 18;
  const colGap = 110;
  const padX = 48;
  const padY = 48;

  const rawCallers = Array.from(incomingMap.values())
    .sort((a, b) => a.node.identifier.localeCompare(b.node.identifier))
    .slice(0, 14);
  const rawCallees = Array.from(outgoingMap.values())
    .sort((a, b) => a.node.identifier.localeCompare(b.node.identifier))
    .slice(0, 14);

  const maxSide = Math.max(1, rawCallers.length, rawCallees.length);
  const totalHeight = Math.max(260, padY * 2 + maxSide * cardH + Math.max(0, maxSide - 1) * gapY);
  const totalWidth = padX * 2 + cardW * 3 + colGap * 2;

  const col0X = padX;
  const col1X = padX + cardW + colGap;
  const col2X = padX + (cardW + colGap) * 2;

  const makeCard = (
    raw: StrataNodeDTO,
    role: 'caller' | 'focus' | 'callee',
    x: number,
    y: number,
    callName?: string,
    edgeType?: string
  ): CallChainSymbolCard => {
    const start = raw.startLine ?? 1;
    const end = raw.endLine ?? start;
    const t = Math.max(0, Math.min(3, Number.isInteger(raw.tier) ? raw.tier : 0));
    return {
      id: raw.id,
      identifier: raw.identifier,
      filePath: raw.filePath,
      astNodeType: raw.astNodeType,
      tier: t,
      color: ARCHITECTURE_TIER_COLORS[t],
      loc: Math.max(1, end - start + 1),
      role,
      callName,
      edgeType,
      x,
      y,
      width: cardW,
      height: cardH,
      centerX: x + cardW / 2,
      centerY: y + cardH / 2,
    };
  };

  const focusY = (totalHeight - cardH) / 2;
  const focusCard = makeCard(focus, 'focus', col1X, focusY);

  const placeColumn = (
    items: Array<{ node: StrataNodeDTO; callName?: string; edgeType?: string }>,
    role: 'caller' | 'callee',
    colX: number
  ): CallChainSymbolCard[] => {
    const stackH = items.length * cardH + Math.max(0, items.length - 1) * gapY;
    const startY = (totalHeight - stackH) / 2;
    return items.map((item, idx) =>
      makeCard(item.node, role, colX, startY + idx * (cardH + gapY), item.callName, item.edgeType)
    );
  };

  const callers = placeColumn(rawCallers, 'caller', col0X);
  const callees = placeColumn(rawCallees, 'callee', col2X);

  const chainEdges: CallChainEdge[] = [];
  for (const c of callers) {
    const sx = c.x + c.width;
    const sy = c.centerY;
    const tx = focusCard.x - 4;
    const ty = focusCard.centerY;
    const dx = Math.max(40, (tx - sx) * 0.5);
    chainEdges.push({
      id: `${c.id}->${focusCard.id}`,
      source: c.id,
      target: focusCard.id,
      callName: c.callName,
      edgeType: c.edgeType,
      kind: 'incoming',
      pathD: `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${(sx + dx).toFixed(1)} ${sy.toFixed(1)}, ${(tx - dx).toFixed(1)} ${ty.toFixed(1)}, ${tx.toFixed(1)} ${ty.toFixed(1)}`,
    });
  }

  for (const c of callees) {
    const sx = focusCard.x + focusCard.width;
    const sy = focusCard.centerY;
    const tx = c.x - 4;
    const ty = c.centerY;
    const dx = Math.max(40, (tx - sx) * 0.5);
    chainEdges.push({
      id: `${focusCard.id}->${c.id}`,
      source: focusCard.id,
      target: c.id,
      callName: c.callName,
      edgeType: c.edgeType,
      kind: 'outgoing',
      pathD: `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${(sx + dx).toFixed(1)} ${sy.toFixed(1)}, ${(tx - dx).toFixed(1)} ${ty.toFixed(1)}, ${tx.toFixed(1)} ${ty.toFixed(1)}`,
    });
  }

  return {
    focusNode: focusCard,
    callers,
    callees,
    edges: chainEdges,
    width: totalWidth,
    height: totalHeight,
  };
}
