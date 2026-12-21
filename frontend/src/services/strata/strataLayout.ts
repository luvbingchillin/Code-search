/**
 * 3D Layered Strata Layout Math Engine
 * Pure TypeScript layout calculator with ZERO WebGL / DOM dependencies.
 * Computes 3D coordinates (x, y, z) for both Module-level towers and AST Symbol nodes
 * stacked along the Y-axis by topological tier and aligned along X-Z using shared
 * Sugiyama barycenter crossing minimization.
 */

import type {
  StrataCycleInfoDTO,
  StrataModuleEdgeDTO,
  StrataModuleNodeDTO,
} from '../../types';
import {
  ARCHITECTURE_TIER_COLORS,
  ARCHITECTURE_TIER_DEFAULTS,
  ensureModuleGraph,
  minimizeLayerCrossings,
} from './architectureLayout';

export interface RawStrataNode {
  id: string;
  identifier: string;
  filePath: string;
  astNodeType: string;
  tier: number; // 0: Leaf & Primitives, 1: Core Modules, 2: Domain & Flows, 3: Entrypoints
  startLine?: number;
  endLine?: number;
  topoDepth?: number;
  sccId?: number | null;
  inCycle?: boolean;
  moduleId?: string | null;
  [key: string]: unknown;
}

export interface RawStrataEdge {
  id: string;
  source: string;
  target: string;
  callName?: string;
  edgeType?: 'call' | 'inherits' | string;
  isCycleEdge?: boolean;
  direction?: 'downward' | 'upward' | 'lateral' | string;
  [key: string]: unknown;
}

export interface StrataModuleCluster {
  id: string;
  tier: number;
  label: string;
  filePath: string;
  centerX: number;
  centerZ: number;
  radius: number;
  nodeCount: number;
}

export interface StrataTierInfo {
  tier: number;
  name: string;
  description: string;
  yPosition: number;
  nodeCount: number;
  moduleCount?: number;
  color: string;
  discRadius?: number;
  moduleDiscRadius?: number;
  clusters?: StrataModuleCluster[];
}

export interface StrataNode extends RawStrataNode {
  x: number;
  y: number;
  z: number;
  position: [number, number, number];
  tierName: string;
  color: string;
  moduleGroup: string;
  parentClass?: string;
  loc: number;
  inDegree: number;
  outDegree: number;
  degree: number;
  heightScale: number;
  footprintScale: number;
}

export interface StrataEdge extends RawStrataEdge {
  sourcePosition: [number, number, number];
  targetPosition: [number, number, number];
  points: [number, number, number][];
  sourceTier: number;
  targetTier: number;
}

export interface StrataModuleLayoutNode {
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
  degree: number;
  symbolIds: string[];
  topSymbols: string[];
  x: number;
  y: number;
  z: number;
  position: [number, number, number];
  heightScale: number;
  footprintScale: number;
}

export interface StrataModuleLayoutEdge {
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
  sourcePosition: [number, number, number];
  targetPosition: [number, number, number];
  points: [number, number, number][];
  sourceTier: number;
  targetTier: number;
}

export interface StrataBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface StrataGraphData {
  nodes: StrataNode[];
  edges: StrataEdge[];
  tiers: StrataTierInfo[];
  bounds: StrataBounds;
  modules: StrataModuleLayoutNode[];
  moduleEdges: StrataModuleLayoutEdge[];
  cycles: StrataCycleInfoDTO[];
  moduleBounds: StrataBounds;
  layeringMethod?: string;
}

export interface StrataLayoutOptions {
  tierHeight?: number;                          // Distance along Y between tiers (default: 30)
  yBase?: number;                               // Base Y position for Tier 0 (default: 0)
  layoutMode?: 'radial' | 'grid' | 'clustered'; // Distribution on X-Z plane (default: 'radial')
  radiusStep?: number;                          // Radial dispersion step (default: 12)
  gridSpacing?: number;                         // Grid cell spacing if grid mode (default: 14)
  curveSegments?: number;                       // Number of interpolated points along edge (default: 2)
  curveHeight?: number;                         // Arc lift for curved edge points (default: 0)
}

/**
 * Architectural Tier Colors aligned with Precision Dark Slate IDE palette:
 * - Tier 0: Leaf & Primitives (Indigo)
 * - Tier 1: Core Modules (Electric Violet)
 * - Tier 2: Domain & Flows (Warm Amber)
 * - Tier 3: Entrypoints & Orchestrators (Emerald)
 * Note: Electric Sky (#38bdf8) is reserved exclusively for active AI citations & selection.
 */
export const STRATA_TIER_COLORS: Record<number, string> = {
  ...ARCHITECTURE_TIER_COLORS,
};

export const DEFAULT_STRATA_TIERS: StrataTierInfo[] = [0, 1, 2, 3].map((tier) => ({
  tier,
  name: ARCHITECTURE_TIER_DEFAULTS[tier].name,
  description: ARCHITECTURE_TIER_DEFAULTS[tier].description,
  yPosition: tier * 30,
  nodeCount: 0,
  moduleCount: 0,
  color: STRATA_TIER_COLORS[tier],
}));

/** Golden angle in radians for sunflower / Fibonacci spiral */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // ~2.39996323 radians

/** Extract normalized module key and concise display label from filePath. */
function extractModuleMetadata(filePath: string | undefined): { key: string; label: string } {
  const normalized = (filePath || 'module').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) {
    return { key: 'module', label: 'module' };
  }
  const parts = normalized.split('/').filter(Boolean);
  const fileName = parts[parts.length - 1] || normalized;
  const label =
    fileName === '__init__.py' && parts.length >= 2
      ? `${parts[parts.length - 2]}/${fileName}`
      : fileName;
  return { key: normalized, label };
}

/** Compute logarithmic height and expressive connectivity footprint scales. */
function computeNodeMetrics(
  node: RawStrataNode,
  inDegreeMap: Map<string, number>,
  outDegreeMap: Map<string, number>
): {
  moduleGroup: string;
  parentClass?: string;
  loc: number;
  inDegree: number;
  outDegree: number;
  degree: number;
  heightScale: number;
  footprintScale: number;
} {
  const { label: moduleGroup } = extractModuleMetadata(node.filePath);
  const parentClass = node.identifier.includes('.') ? node.identifier.split('.')[0] : undefined;
  const start = typeof node.startLine === 'number' && node.startLine >= 1 ? node.startLine : 1;
  const end = typeof node.endLine === 'number' && node.endLine >= start ? node.endLine : start;
  const loc = Math.max(1, end - start + 1);
  const inDegree = inDegreeMap.get(node.id) ?? 0;
  const outDegree = outDegreeMap.get(node.id) ?? 0;
  const degree = inDegree + outDegree;

  const heightScale = Math.min(4.4, Math.max(1.0, 1.0 + Math.log2(loc) * 0.48));
  const footprintScale = Math.min(1.78, Math.max(1.0, 1.0 + Math.sqrt(degree) * 0.16));

  return {
    moduleGroup,
    parentClass,
    loc,
    inDegree,
    outDegree,
    degree,
    heightScale,
    footprintScale,
  };
}

/**
 * Computes deterministic 2D coordinates on the X-Z plane for nodes within a single tier
 * in radial or grid layout modes.
 */
function computePlaneCoordinates(
  count: number,
  index: number,
  mode: 'radial' | 'grid',
  radiusStep: number,
  gridSpacing: number
): { x: number; z: number } {
  if (count <= 1) {
    return { x: 0, z: 0 };
  }

  if (mode === 'grid') {
    const cols = Math.ceil(Math.sqrt(count));
    const col = index % cols;
    const row = Math.floor(index / cols);

    const x = (col - (cols - 1) / 2) * gridSpacing;
    const z = (row - (Math.ceil(count / cols) - 1) / 2) * gridSpacing;
    return { x, z };
  }

  if (count <= 8) {
    const ringRadius = Math.max(radiusStep * 1.5, count * 3.5);
    const angle = (2 * Math.PI * index) / count;
    return {
      x: ringRadius * Math.cos(angle),
      z: ringRadius * Math.sin(angle),
    };
  }

  const r = radiusStep * Math.sqrt(index);
  const theta = index * GOLDEN_ANGLE;
  return {
    x: r * Math.cos(theta),
    z: r * Math.sin(theta),
  };
}

interface ModulePlacementResult {
  coords: Map<string, { x: number; z: number }>;
  clusters: StrataModuleCluster[];
  discRadius: number;
}

/**
 * Packs nodes in a tier into deterministic, non-overlapping file/module spatial islands,
 * biasing island X placement toward each module's Sugiyama barycenter so connected
 * modules align vertically across architectural floors.
 */
function computeClusteredTierLayout(
  tierNum: number,
  bucket: RawStrataNode[],
  degreeMap: Map<string, number>,
  barycenterByModule: Map<string, number>
): ModulePlacementResult {
  const coords = new Map<string, { x: number; z: number }>();
  if (bucket.length === 0) {
    return { coords, clusters: [], discRadius: 24 };
  }

  const groups = new Map<string, { key: string; label: string; nodes: RawStrataNode[] }>();
  for (const node of bucket) {
    const { key, label } = extractModuleMetadata(node.filePath);
    let entry = groups.get(key);
    if (!entry) {
      entry = { key, label, nodes: [] };
      groups.set(key, entry);
    }
    entry.nodes.push(node);
  }

  interface LocalModuleGroup {
    key: string;
    label: string;
    nodes: RawStrataNode[];
    localOffsets: Array<{ id: string; lx: number; lz: number }>;
    radius: number;
    barycenter: number;
  }

  const localGroups: LocalModuleGroup[] = [];
  for (const group of groups.values()) {
    group.nodes.sort((a, b) => {
      const rootA = a.identifier.split('.')[0];
      const rootB = b.identifier.split('.')[0];
      if (rootA !== rootB) {
        const degDiff = (degreeMap.get(b.id) ?? 0) - (degreeMap.get(a.id) ?? 0);
        if (degDiff !== 0) return degDiff;
        return rootA.localeCompare(rootB);
      }
      const rankA = a.astNodeType === 'ClassDef' && !a.identifier.includes('.') ? 0 : 1;
      const rankB = b.astNodeType === 'ClassDef' && !b.identifier.includes('.') ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;

      const lineA = a.startLine ?? 0;
      const lineB = b.startLine ?? 0;
      if (lineA !== lineB) return lineA - lineB;
      return a.id.localeCompare(b.id);
    });

    const n = group.nodes.length;
    const localOffsets: Array<{ id: string; lx: number; lz: number }> = [];
    let maxDist = 0;

    if (n === 1) {
      localOffsets.push({ id: group.nodes[0].id, lx: 0, lz: 0 });
    } else if (n <= 7 && (group.nodes[0].astNodeType === 'ClassDef' || (degreeMap.get(group.nodes[0].id) ?? 0) >= 2)) {
      localOffsets.push({ id: group.nodes[0].id, lx: 0, lz: 0 });
      const ringRadius = Math.max(5.8, (n - 1) * 1.45);
      for (let i = 1; i < n; i++) {
        const angle = (2 * Math.PI * (i - 1)) / (n - 1);
        const lx = ringRadius * Math.cos(angle);
        const lz = ringRadius * Math.sin(angle);
        localOffsets.push({ id: group.nodes[i].id, lx, lz });
        maxDist = Math.max(maxDist, Math.hypot(lx, lz));
      }
    } else if (n <= 6) {
      const ringRadius = Math.max(4.5, n * 1.35);
      for (let i = 0; i < n; i++) {
        const angle = (2 * Math.PI * i) / n;
        const lx = ringRadius * Math.cos(angle);
        const lz = ringRadius * Math.sin(angle);
        localOffsets.push({ id: group.nodes[i].id, lx, lz });
        maxDist = Math.max(maxDist, Math.hypot(lx, lz));
      }
    } else {
      for (let i = 0; i < n; i++) {
        const r = i === 0 ? 0 : 5.0 * Math.sqrt(i);
        const theta = i * GOLDEN_ANGLE;
        const lx = r * Math.cos(theta);
        const lz = r * Math.sin(theta);
        localOffsets.push({ id: group.nodes[i].id, lx, lz });
        maxDist = Math.max(maxDist, r);
      }
    }

    localGroups.push({
      key: group.key,
      label: group.label,
      nodes: group.nodes,
      localOffsets,
      radius: maxDist + 4.2,
      barycenter: barycenterByModule.get(group.key) ?? 0,
    });
  }

  // Sort by barycenter X rank (center-outward so central hubs anchor near x=0)
  localGroups.sort((a, b) => {
    const absDiff = Math.abs(a.barycenter) - Math.abs(b.barycenter);
    if (Math.abs(absDiff) > 1e-4) return absDiff;
    if (b.nodes.length !== a.nodes.length) return b.nodes.length - a.nodes.length;
    return a.key.localeCompare(b.key);
  });

  const placed: Array<{ cx: number; cz: number; radius: number }> = [];
  const clusters: StrataModuleCluster[] = [];
  const padding = 5.5;
  const totalWidthEst = localGroups.reduce((acc, g) => acc + g.radius * 1.4, 0);
  const xSpan = Math.min(80, Math.max(24, totalWidthEst * 0.45));
  let tierMaxDist = 0;

  for (let gIdx = 0; gIdx < localGroups.length; gIdx++) {
    const g = localGroups[gIdx];
    const targetX = g.barycenter * xSpan;
    let cx = targetX;
    let cz = 0;

    if (gIdx > 0) {
      let found = false;
      for (let step = 0; step < 800; step++) {
        const angle = step * 0.42;
        const spread = 1.6 * Math.sqrt(step) * 2.2;
        const candX = targetX + spread * Math.cos(angle) * 0.7;
        const candZ = spread * Math.sin(angle);
        const overlaps = placed.some(
          (other) => Math.hypot(candX - other.cx, candZ - other.cz) < g.radius + other.radius + padding
        );
        if (!overlaps) {
          cx = candX;
          cz = candZ;
          found = true;
          break;
        }
      }
      if (!found) {
        const fallbackRad = g.radius + gIdx * 12;
        const angle = gIdx * GOLDEN_ANGLE;
        cx = targetX + fallbackRad * Math.cos(angle);
        cz = fallbackRad * Math.sin(angle);
      }
    }

    placed.push({ cx, cz, radius: g.radius });
    tierMaxDist = Math.max(tierMaxDist, Math.hypot(cx, cz) + g.radius);

    for (const item of g.localOffsets) {
      coords.set(item.id, { x: cx + item.lx, z: cz + item.lz });
    }

    clusters.push({
      id: `${tierNum}:${g.key}`,
      tier: tierNum,
      label: g.label,
      filePath: g.key,
      centerX: cx,
      centerZ: cz,
      radius: g.radius,
      nodeCount: g.nodes.length,
    });
  }

  return {
    coords,
    clusters,
    discRadius: Math.max(24, tierMaxDist + 8),
  };
}

/**
 * Computes clean barycenter-aligned X-Z positions for Module-level 3D towers on a single tier.
 * Connected modules across adjacent tiers sit along aligned X columns to minimize cross-tier tangles.
 */
function computeAlignedModulePositions(
  orderedIds: string[],
  modMap: Map<string, StrataModuleNodeDTO>
): { coords: Map<string, { x: number; z: number }>; discRadius: number } {
  const coords = new Map<string, { x: number; z: number }>();
  const count = orderedIds.length;
  if (count === 0) {
    return { coords, discRadius: 22 };
  }

  const maxPerRow = Math.max(4, Math.min(8, Math.ceil(Math.sqrt(count * 1.65))));
  const numRows = Math.ceil(count / maxPerRow);
  const perRow = Math.ceil(count / numRows);
  const spacingX = 13.5;
  const spacingZ = 13.5;
  let maxDist = 0;

  for (let r = 0; r < numRows; r++) {
    const slice = orderedIds.slice(r * perRow, (r + 1) * perRow);
    const zBase = (r - (numRows - 1) / 2) * spacingZ;
    for (let c = 0; c < slice.length; c++) {
      const mId = slice[c];
      const mod = modMap.get(mId);
      const x = (c - (slice.length - 1) / 2) * spacingX;
      // Subtle forward/back stagger for single-row tiers so labels never collide horizontally
      const zStagger = numRows === 1 && slice.length >= 4 ? (c % 2 === 0 ? -2.2 : 2.2) : 0;
      const z = zBase + zStagger;
      coords.set(mId, { x, z });
      const pad = 4.5 + Math.min(3, Math.sqrt((mod?.inDegree ?? 0) + (mod?.outDegree ?? 0)) * 0.45);
      maxDist = Math.max(maxDist, Math.hypot(x, z) + pad);
    }
  }

  return { coords, discRadius: Math.max(22, maxDist + 6) };
}

/**
 * Calculates curved or straight line vertex points between source and target positions.
 */
function interpolateEdgePoints(
  source: [number, number, number],
  target: [number, number, number],
  segments: number,
  curveHeight: number
): [number, number, number][] {
  if (segments <= 2 && curveHeight === 0) {
    return [source, target];
  }

  const points: [number, number, number][] = [];
  const numSteps = Math.max(segments, 2);

  const dx = target[0] - source[0];
  const dz = target[2] - source[2];
  const planarLen = Math.hypot(dx, dz);
  const perpX = planarLen > 0.001 ? -dz / planarLen : 1;
  const perpZ = planarLen > 0.001 ? dx / planarLen : 0;
  const lateralBow = curveHeight * 0.35;

  for (let s = 0; s <= numSteps; s++) {
    const t = s / numSteps;
    const x = source[0] + dx * t;
    const y = source[1] + (target[1] - source[1]) * t;
    const z = source[2] + dz * t;

    const arch = Math.sin(t * Math.PI);
    points.push([
      x + perpX * arch * lateralBow,
      y + arch * curveHeight,
      z + perpZ * arch * lateralBow,
    ]);
  }

  return points;
}

/**
 * Main Layout Calculator:
 * Computes both Module-level barycenter-aligned 3D coordinates and Symbol-level 3D coordinates,
 * preserving 100% backward compatibility with radial/grid/clustered symbol modes.
 */
export function computeStrataLayout(
  graph: {
    nodes: RawStrataNode[];
    edges: RawStrataEdge[];
    tiers?: Partial<StrataTierInfo>[];
    modules?: StrataModuleNodeDTO[];
    moduleEdges?: StrataModuleEdgeDTO[];
    cycles?: StrataCycleInfoDTO[];
    layeringMethod?: string;
  },
  options: StrataLayoutOptions = {}
): StrataGraphData {
  const {
    tierHeight: explicitTierHeight,
    yBase = 0,
    layoutMode = 'radial',
    radiusStep = 12,
    gridSpacing = 14,
    curveSegments = 2,
    curveHeight = 0,
  } = options;

  // 0. Ensure module-level graph exists & compute shared Sugiyama barycenter ordering
  const { modules: rawModules, moduleEdges: rawModuleEdges, cycles } = ensureModuleGraph(graph);
  const { orderByTier, barycenterByModule } = minimizeLayerCrossings(rawModules, rawModuleEdges, 4);
  const rawModMap = new Map<string, StrataModuleNodeDTO>();
  for (const m of rawModules) {
    rawModMap.set(m.id, m);
  }

  // Compute call-graph degree metrics upfront (only counting valid edges)
  const validNodeIds = new Set(graph.nodes.map((n) => n.id));
  const inDegreeMap = new Map<string, number>();
  const outDegreeMap = new Map<string, number>();
  const degreeMap = new Map<string, number>();

  for (const edge of graph.edges) {
    if (validNodeIds.has(edge.source) && validNodeIds.has(edge.target)) {
      outDegreeMap.set(edge.source, (outDegreeMap.get(edge.source) ?? 0) + 1);
      inDegreeMap.set(edge.target, (inDegreeMap.get(edge.target) ?? 0) + 1);
      degreeMap.set(edge.source, (degreeMap.get(edge.source) ?? 0) + 1);
      degreeMap.set(edge.target, (degreeMap.get(edge.target) ?? 0) + 1);
    }
  }

  // 1. Group symbol nodes by tier (0..3)
  const tierBuckets: Map<number, RawStrataNode[]> = new Map([
    [0, []],
    [1, []],
    [2, []],
    [3, []],
  ]);

  for (const node of graph.nodes) {
    const rawTier = Number.isInteger(node.tier) ? node.tier : 0;
    const clampedTier = Math.max(0, Math.min(3, rawTier));
    tierBuckets.get(clampedTier)!.push(node);
  }

  for (const nodes of tierBuckets.values()) {
    nodes.sort((a, b) => a.id.localeCompare(b.id));
  }

  // Pre-compute module disc radii so dynamic tierHeight prevents flat pancake occlusion
  const modulePlacementsByTier = new Map<number, { coords: Map<string, { x: number; z: number }>; discRadius: number }>();
  let maxModuleDiscRadius = 22;
  for (let t = 0; t <= 3; t++) {
    const placement = computeAlignedModulePositions(orderByTier.get(t) ?? [], rawModMap);
    modulePlacementsByTier.set(t, placement);
    if (placement.discRadius > maxModuleDiscRadius) {
      maxModuleDiscRadius = placement.discRadius;
    }
  }

  const tierHeight =
    explicitTierHeight !== undefined ? explicitTierHeight : Math.max(30, Math.round(maxModuleDiscRadius * 0.56));

  // 2. Build TierInfo array
  const tiers: StrataTierInfo[] = [0, 1, 2, 3].map((tierNum) => {
    const defaultTier = DEFAULT_STRATA_TIERS[tierNum];
    const userTier = graph.tiers?.find((t) => t.tier === tierNum);
    const nodeCount = tierBuckets.get(tierNum)!.length;
    const modCount = orderByTier.get(tierNum)?.length ?? 0;
    const yPosition = yBase + tierNum * tierHeight;

    return {
      tier: tierNum,
      name: userTier?.name || defaultTier.name,
      description: userTier?.description || defaultTier.description,
      yPosition,
      nodeCount,
      moduleCount: modCount,
      color: userTier?.color || defaultTier.color,
      moduleDiscRadius: modulePlacementsByTier.get(tierNum)?.discRadius ?? 22,
      clusters: [],
    };
  });

  const tierMap = new Map(tiers.map((t) => [t.tier, t]));

  // 3. Position Symbol nodes in 3D space
  const computedNodes: StrataNode[] = [];
  const nodeMap = new Map<string, StrataNode>();

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let tierNum = 0; tierNum <= 3; tierNum++) {
    const bucket = tierBuckets.get(tierNum)!;
    const tierInfo = tierMap.get(tierNum)!;
    const count = bucket.length;

    let clusteredResult: ModulePlacementResult | null = null;
    if (layoutMode === 'clustered') {
      clusteredResult = computeClusteredTierLayout(tierNum, bucket, degreeMap, barycenterByModule);
      tierInfo.clusters = clusteredResult.clusters;
      tierInfo.discRadius = clusteredResult.discRadius;
    }

    let tierMaxRadius = 18;
    for (let i = 0; i < count; i++) {
      const rawNode = bucket[i];
      const xz =
        clusteredResult !== null
          ? clusteredResult.coords.get(rawNode.id) ?? { x: 0, z: 0 }
          : computePlaneCoordinates(count, i, layoutMode === 'grid' ? 'grid' : 'radial', radiusStep, gridSpacing);

      const { x, z } = xz;
      const y = tierInfo.yPosition;
      tierMaxRadius = Math.max(tierMaxRadius, Math.hypot(x, z) + 8);

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;

      const metrics = computeNodeMetrics(rawNode, inDegreeMap, outDegreeMap);

      const computedNode: StrataNode = {
        ...rawNode,
        tier: tierNum,
        x,
        y,
        z,
        position: [x, y, z],
        tierName: tierInfo.name,
        color: tierInfo.color,
        ...metrics,
      };

      computedNodes.push(computedNode);
      nodeMap.set(rawNode.id, computedNode);
    }

    if (layoutMode !== 'clustered') {
      tierInfo.discRadius = Math.max(24, tierMaxRadius);
    }
  }

  if (computedNodes.length === 0) {
    minX = maxX = 0;
    minY = yBase;
    maxY = yBase + 3 * tierHeight;
    minZ = maxZ = 0;
  }

  // 4. Position Module-level 3D towers using barycenter-aligned coordinates
  const computedModules: StrataModuleLayoutNode[] = [];
  const computedModMap = new Map<string, StrataModuleLayoutNode>();
  let modMinX = Infinity;
  let modMaxX = -Infinity;
  let modMinY = Infinity;
  let modMaxY = -Infinity;
  let modMinZ = Infinity;
  let modMaxZ = -Infinity;

  for (let tierNum = 0; tierNum <= 3; tierNum++) {
    const tierInfo = tierMap.get(tierNum)!;
    const orderedIds = orderByTier.get(tierNum) ?? [];
    const placement = modulePlacementsByTier.get(tierNum)!;

    for (const mId of orderedIds) {
      const rawMod = rawModMap.get(mId);
      if (!rawMod) continue;
      const xz = placement.coords.get(mId) ?? { x: 0, z: 0 };
      const y = tierInfo.yPosition;
      const inDeg = rawMod.inDegree ?? 0;
      const outDeg = rawMod.outDegree ?? 0;
      const deg = inDeg + outDeg;
      const loc = Math.max(1, rawMod.loc ?? 1);
      const heightScale = Math.min(6.2, Math.max(1.5, 1.45 + Math.log2(loc) * 0.56));
      const footprintScale = Math.min(2.05, Math.max(1.0, 1.0 + Math.sqrt(deg) * 0.24));

      if (xz.x < modMinX) modMinX = xz.x;
      if (xz.x > modMaxX) modMaxX = xz.x;
      if (y < modMinY) modMinY = y;
      if (y > modMaxY) modMaxY = y;
      if (xz.z < modMinZ) modMinZ = xz.z;
      if (xz.z > modMaxZ) modMaxZ = xz.z;

      const modNode: StrataModuleLayoutNode = {
        id: rawMod.id,
        filePath: rawMod.filePath,
        label: rawMod.label,
        directory: rawMod.directory ?? '',
        tier: tierNum,
        tierName: tierInfo.name,
        color: tierInfo.color,
        topoDepth: rawMod.topoDepth ?? tierNum,
        sccId: rawMod.sccId ?? -1,
        inCycle: Boolean(rawMod.inCycle),
        symbolCount: rawMod.symbolCount ?? rawMod.symbolIds?.length ?? 0,
        classCount: rawMod.classCount ?? 0,
        functionCount: rawMod.functionCount ?? 0,
        loc,
        inDegree: inDeg,
        outDegree: outDeg,
        degree: deg,
        symbolIds: rawMod.symbolIds ?? [],
        topSymbols: rawMod.topSymbols ?? [],
        x: xz.x,
        y,
        z: xz.z,
        position: [xz.x, y, xz.z],
        heightScale,
        footprintScale,
      };

      computedModules.push(modNode);
      computedModMap.set(modNode.id, modNode);
    }
  }

  if (computedModules.length === 0) {
    modMinX = modMaxX = 0;
    modMinY = yBase;
    modMaxY = yBase + 3 * tierHeight;
    modMinZ = modMaxZ = 0;
  }

  // 5. Compute 3D Symbol Edges
  const computedEdges: StrataEdge[] = [];
  for (const rawEdge of graph.edges) {
    const src = nodeMap.get(rawEdge.source);
    const tgt = nodeMap.get(rawEdge.target);
    if (src && tgt) {
      const sourcePosition: [number, number, number] = [src.x, src.y, src.z];
      const targetPosition: [number, number, number] = [tgt.x, tgt.y, tgt.z];
      const points = interpolateEdgePoints(sourcePosition, targetPosition, curveSegments, curveHeight);
      computedEdges.push({
        ...rawEdge,
        sourcePosition,
        targetPosition,
        points,
        sourceTier: src.tier,
        targetTier: tgt.tier,
      });
    }
  }

  // 6. Compute 3D Module Edges (always curved smoothly for directional clarity)
  const modCurveSegs = Math.max(curveSegments, 8);
  const modCurveLift = Math.max(curveHeight, 5.5);
  const computedModuleEdges: StrataModuleLayoutEdge[] = [];

  for (const rawModEdge of rawModuleEdges) {
    const src = computedModMap.get(rawModEdge.source);
    const tgt = computedModMap.get(rawModEdge.target);
    if (!src || !tgt) continue;
    const sourcePosition: [number, number, number] = [src.x, src.y, src.z];
    const targetPosition: [number, number, number] = [tgt.x, tgt.y, tgt.z];
    const lift = src.tier === tgt.tier ? modCurveLift * 1.35 : modCurveLift;
    const points = interpolateEdgePoints(sourcePosition, targetPosition, modCurveSegs, lift);
    const dir: 'downward' | 'upward' | 'lateral' =
      rawModEdge.direction === 'upward' || rawModEdge.direction === 'lateral' || rawModEdge.direction === 'downward'
        ? rawModEdge.direction
        : src.tier > tgt.tier
        ? 'downward'
        : src.tier < tgt.tier
        ? 'upward'
        : 'lateral';

    computedModuleEdges.push({
      id: rawModEdge.id,
      source: rawModEdge.source,
      target: rawModEdge.target,
      weight: Math.max(1, rawModEdge.weight ?? 1),
      callCount: rawModEdge.callCount ?? 0,
      importCount: rawModEdge.importCount ?? 0,
      inheritsCount: rawModEdge.inheritsCount ?? 0,
      isCycleEdge: Boolean(rawModEdge.isCycleEdge),
      direction: dir,
      sampleCalls: rawModEdge.sampleCalls ?? [],
      sourcePosition,
      targetPosition,
      points,
      sourceTier: src.tier,
      targetTier: tgt.tier,
    });
  }

  return {
    nodes: computedNodes,
    edges: computedEdges,
    tiers,
    bounds: {
      minX,
      maxX,
      minY,
      maxY,
      minZ,
      maxZ,
    },
    modules: computedModules,
    moduleEdges: computedModuleEdges,
    cycles,
    moduleBounds: {
      minX: modMinX,
      maxX: modMaxX,
      minY: modMinY,
      maxY: modMaxY,
      minZ: modMinZ,
      maxZ: modMaxZ,
    },
    layeringMethod: graph.layeringMethod ?? 'topological_scc',
  };
}
