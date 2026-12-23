import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  StrataBounds,
  StrataGraphData,
  StrataModuleCluster,
  StrataModuleLayoutNode,
  StrataNode,
  STRATA_TIER_COLORS,
} from '../../services/strata/strataLayout';
import {
  createArrowConeGeometry,
  createClassMonolithGeometry,
  createEdgeTubeSegmentGeometry,
  createFunctionPillarGeometry,
  createModuleTowerGeometry,
  createSelectionHaloGeometry,
  extractLocalOutlineSegments,
} from './strataGeometry';

export type StrataEdgeMode = 'focused' | 'cross-tier' | 'all';
export type StrataGranularity = 'modules' | 'symbols';
export type StrataProjection = 'perspective' | 'ortho';

export interface StrataCanvasProps {
  graphData: StrataGraphData;
  highlightedChunkIds?: Set<string>;
  selectedChunkId?: string | null;
  onSelectNode?: (chunkId: string) => void;
  onClearSelection?: () => void;
  focusTargetId?: string | null;
  focusNonce?: number;
  className?: string;
  showTierPlanes?: boolean;
  defaultGranularity?: StrataGranularity;
}

let cachedWebGLSupport: boolean | null = null;

/**
 * Checks if WebGL is available in the current environment.
 * Gracefully returns false in JSDOM / headless CI test environments.
 */
export function isWebGLAvailable(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof process !== 'undefined' && (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) {
    return false;
  }
  if (cachedWebGLSupport !== null) return cachedWebGLSupport;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      window.WebGLRenderingContext &&
      (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
    const supported = Boolean(gl);
    if (gl && typeof (gl as WebGLRenderingContext).getExtension === 'function') {
      (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context')?.loseContext();
    }
    cachedWebGLSupport = supported;
    return supported;
  } catch {
    cachedWebGLSupport = false;
    return false;
  }
}

/**
 * Computes an auto-fitted 3/4 architectural camera pose from active 3D scene bounds.
 */
export function computeFittedCameraPose(bounds: StrataBounds): {
  target: [number, number, number];
  position: [number, number, number];
  radius: number;
} {
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ) * 0.5;
  const dx = Math.max(28, bounds.maxX - bounds.minX);
  const dy = Math.max(60, bounds.maxY - bounds.minY);
  const dz = Math.max(28, bounds.maxZ - bounds.minZ);
  const radius = Math.max(48, 0.68 * Math.hypot(dx, dy, dz));
  return {
    target: [cx, cy + 4, cz],
    position: [cx + radius * 1.95, cy + radius * 1.25, cz + radius * 2.15],
    radius,
  };
}

/**
 * Honest visual metric mapping: building height strictly encodes LOC and footprint
 * strictly encodes coupling degree (never distorted on hover or selection).
 */
export function computeBuildingDimensions(
  node: Pick<StrataNode, 'astNodeType' | 'heightScale' | 'footprintScale'>
): { widthScale: number; heightScale: number } {
  const isClass = node.astNodeType === 'ClassDef';
  const baseHeight = isClass
    ? Math.max(2.4, (node.heightScale ?? 1.5) * 1.75)
    : Math.max(1.3, (node.heightScale ?? 1.1) * 1.45);
  const baseWidth = isClass ? (node.footprintScale ?? 1.0) * 1.08 : (node.footprintScale ?? 1.0);
  return {
    widthScale: baseWidth,
    heightScale: baseHeight,
  };
}

export function computeModuleBuildingDimensions(
  mod: Pick<StrataModuleLayoutNode, 'heightScale' | 'footprintScale'>
): { widthScale: number; heightScale: number } {
  return {
    widthScale: Math.max(1.0, mod.footprintScale ?? 1.0),
    heightScale: Math.max(2.6, (mod.heightScale ?? 2.0) * 1.85),
  };
}

interface LandmarkTarget {
  id: string;
  text: string;
  subtext?: string;
  kind: 'tier' | 'module';
  color?: string;
  wx: number;
  wy: number;
  wz: number;
}

interface HoverPayload {
  kind: 'module' | 'symbol';
  id: string;
  title: string;
  subtitle: string;
  tier: number;
  color: string;
  metaLeft: string;
  metaRight: string;
  inCycle?: boolean;
}

const PROJ_VEC = new THREE.Vector3();
const UP_VEC = new THREE.Vector3(0, 1, 0);
const SEG_DIR = new THREE.Vector3();
const SEG_MID = new THREE.Vector3();
const SEG_QUAT = new THREE.Quaternion();
const COLOR_DIM_TARGET_DARK = new THREE.Color('#475569');
const COLOR_DIM_TARGET_LIGHT = new THREE.Color('#cbd5e1');
const COLOR_SOFT_WHITE = new THREE.Color('#f8fafc');
const COLOR_SLATE_INK = new THREE.Color('#0f172a');

const MAX_ARROW_INSTANCES = 600;
const MAX_TUBE_SEGMENTS = 1200;

// High-contrast WCAG AA+ Light Mode tier hues matching STRATA_TIER_COLORS 1:1
const LIGHT_TIER_TEXT_COLORS: Record<number, string> = {
  0: '#4338ca',
  1: '#7e22ce',
  2: '#b45309',
  3: '#047857',
};

function readIsLightTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light';
}

function detectDefaultEcoMode(): boolean {
  if (typeof navigator === 'undefined') return false;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const cores = navigator.hardwareConcurrency;
  return Boolean((mem && mem <= 4) || (cores && cores <= 4));
}

export const StrataCanvas: React.FC<StrataCanvasProps> = React.memo(({
  graphData,
  highlightedChunkIds,
  selectedChunkId,
  onSelectNode,
  onClearSelection,
  focusTargetId,
  focusNonce,
  className = '',
  showTierPlanes = true,
  defaultGranularity = 'modules',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [hasWebGL, setHasWebGL] = useState<boolean>(() => isWebGLAvailable());
  const [isLightTheme, setIsLightTheme] = useState<boolean>(() => readIsLightTheme());
  const [isContextLost, setIsContextLost] = useState<boolean>(false);
  const [hoveredPayload, setHoveredPayload] = useState<HoverPayload | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [landmarkTargets, setLandmarkTargets] = useState<LandmarkTarget[]>([]);

  // Interactive visual controls
  const [granularity, setGranularity] = useState<StrataGranularity>(defaultGranularity);
  const [projection, setProjection] = useState<StrataProjection>('perspective');
  const [edgeMode, setEdgeMode] = useState<StrataEdgeMode>('cross-tier');
  const [showLandmarks, setShowLandmarks] = useState<boolean>(true);
  const [dimUnfocused, setDimUnfocused] = useState<boolean>(true);
  const [isolatedTier, setIsolatedTier] = useState<number | null>(null);
  const [ecoMode, setEcoMode] = useState<boolean>(detectDefaultEcoMode);
  const [isViewMenuOpen, setIsViewMenuOpen] = useState<boolean>(false);

  // Refs synced for 0-React-rerender render loop
  const labelTargetsRef = useRef<Array<{ id: string; label: string; x: number; y: number; z: number; clickId: string }>>([]);
  const landmarkTargetsRef = useRef<LandmarkTarget[]>([]);
  const showLandmarksRef = useRef<boolean>(showLandmarks);
  showLandmarksRef.current = showLandmarks;
  const ecoModeRef = useRef<boolean>(ecoMode);
  ecoModeRef.current = ecoMode;
  const granularityRef = useRef<StrataGranularity>(granularity);
  granularityRef.current = granularity;
  const nodeHeightMapRef = useRef<Map<string, number>>(new Map());
  const labelElRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const landmarkElRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const hoverTooltipRef = useRef<HTMLDivElement | null>(null);
  const hoverScreenPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const canvasRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const isDraggingRef = useRef<boolean>(false);
  const hoverRafRef = useRef<number | null>(null);
  const latestPointerRef = useRef<{ clientX: number; clientY: number } | null>(null);

  // Three.js scene objects
  const sceneRef = useRef<THREE.Scene | null>(null);
  const perspectiveCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCamRef = useRef<THREE.OrthographicCamera | null>(null);
  const activeCamRef = useRef<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  const moduleInstancedMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const classInstancedMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const funcInstancedMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const selectionHaloMeshRef = useRef<THREE.Mesh | null>(null);
  const nodeEdgesLineRef = useRef<THREE.LineSegments | null>(null);
  const moduleOutlineLocalRef = useRef<Float32Array>(new Float32Array(0));
  const classOutlineLocalRef = useRef<Float32Array>(new Float32Array(0));
  const funcOutlineLocalRef = useRef<Float32Array>(new Float32Array(0));
  const maxOutlineSegmentsRef = useRef<number>(0);

  const edgesLineRef = useRef<THREE.LineSegments | null>(null);
  const maxEdgeSegmentsRef = useRef<number>(0);
  const arrowConesMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const activeTubesMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const tierHelpersRef = useRef<THREE.Group | null>(null);

  // Demand-driven dirty-flag render loop state
  const isDirtyRef = useRef<boolean>(true);
  const isContextLostRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const cameraTransitionRef = useRef<{
    startTime: number;
    durationMs: number;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
  } | null>(null);

  const activeBounds = granularity === 'modules' ? graphData.moduleBounds : graphData.bounds;
  const fittedPose = useMemo(() => computeFittedCameraPose(activeBounds), [activeBounds]);

  // Split symbol nodes into ClassDef vs Function/Method
  const { classNodes, funcNodes } = useMemo(() => {
    const classes: StrataNode[] = [];
    const funcs: StrataNode[] = [];
    for (const node of graphData.nodes) {
      if (node.astNodeType === 'ClassDef') classes.push(node);
      else funcs.push(node);
    }
    return { classNodes: classes, funcNodes: funcs };
  }, [graphData.nodes]);

  const classNodesRef = useRef<StrataNode[]>(classNodes);
  classNodesRef.current = classNodes;
  const funcNodesRef = useRef<StrataNode[]>(funcNodes);
  funcNodesRef.current = funcNodes;
  const modulesRef = useRef<StrataModuleLayoutNode[]>(graphData.modules);
  modulesRef.current = graphData.modules;

  // Pre-indexed lookups for both symbols and modules
  const {
    nodeLookup,
    edgeAdjacency,
    moduleLookup,
    moduleEdgeAdjacency,
    moduleIdBySymbolId,
    citedModuleIds,
  } = useMemo(() => {
    const nMap = new Map<string, StrataNode>();
    const mBySym = new Map<string, string>();
    for (const node of graphData.nodes) {
      nMap.set(node.id, node);
      const mId = (node.moduleId || node.filePath || 'module').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || 'module';
      mBySym.set(node.id, mId);
    }

    const adj = new Map<string, number[]>();
    graphData.edges.forEach((edge, idx) => {
      const s = adj.get(edge.source) ?? [];
      s.push(idx);
      adj.set(edge.source, s);
      if (edge.target !== edge.source) {
        const t = adj.get(edge.target) ?? [];
        t.push(idx);
        adj.set(edge.target, t);
      }
    });

    const mMap = new Map<string, StrataModuleLayoutNode>();
    for (const mod of graphData.modules) {
      mMap.set(mod.id, mod);
    }

    const mAdj = new Map<string, number[]>();
    graphData.moduleEdges.forEach((edge, idx) => {
      const s = mAdj.get(edge.source) ?? [];
      s.push(idx);
      mAdj.set(edge.source, s);
      if (edge.target !== edge.source) {
        const t = mAdj.get(edge.target) ?? [];
        t.push(idx);
        mAdj.set(edge.target, t);
      }
    });

    const citedMods = new Set<string>();
    if (highlightedChunkIds) {
      for (const cid of highlightedChunkIds) {
        const mId = mBySym.get(cid);
        if (mId) citedMods.add(mId);
      }
    }

    return {
      nodeLookup: nMap,
      edgeAdjacency: adj,
      moduleLookup: mMap,
      moduleEdgeAdjacency: mAdj,
      moduleIdBySymbolId: mBySym,
      citedModuleIds: citedMods,
    };
  }, [graphData.nodes, graphData.edges, graphData.modules, graphData.moduleEdges, highlightedChunkIds]);

  const selectedModuleId = useMemo(
    () => (selectedChunkId ? moduleIdBySymbolId.get(selectedChunkId) ?? null : null),
    [selectedChunkId, moduleIdBySymbolId]
  );

  // Pinned labels (cited/selected symbols or modules)
  const pinnedLabels = useMemo(() => {
    const list: Array<{ id: string; label: string; x: number; y: number; z: number; clickId: string; isSelected: boolean }> = [];
    if (granularity === 'modules') {
      for (const mod of graphData.modules) {
        const isSel = selectedModuleId === mod.id;
        const isCited = citedModuleIds.has(mod.id);
        if (isSel || isCited) {
          const clickId = mod.symbolIds.find((s) => highlightedChunkIds?.has(s)) || mod.symbolIds[0] || mod.id;
          list.push({
            id: mod.id,
            label: mod.label,
            x: mod.x,
            y: mod.y,
            z: mod.z,
            clickId,
            isSelected: isSel,
          });
          if (list.length >= 14) break;
        }
      }
    } else {
      for (const node of graphData.nodes) {
        if (selectedChunkId === node.id || highlightedChunkIds?.has(node.id)) {
          list.push({
            id: node.id,
            label: node.identifier,
            x: node.x,
            y: node.y,
            z: node.z,
            clickId: node.id,
            isSelected: selectedChunkId === node.id,
          });
          if (list.length >= 12) break;
        }
      }
    }
    return list;
  }, [granularity, graphData.modules, graphData.nodes, selectedModuleId, selectedChunkId, citedModuleIds, highlightedChunkIds]);

  labelTargetsRef.current = pinnedLabels;

  // Build resting landmark anchors (Tier floor badges + Top module towers/islands)
  useEffect(() => {
    const targets: LandmarkTarget[] = [];
    if (!showLandmarks) {
      landmarkTargetsRef.current = [];
      setLandmarkTargets([]);
      return;
    }

    for (const tier of graphData.tiers) {
      const countInMode = granularity === 'modules' ? (tier.moduleCount ?? 0) : tier.nodeCount;
      if (countInMode === 0) continue;
      if (isolatedTier !== null && isolatedTier !== tier.tier) continue;
      const discR =
        granularity === 'modules'
          ? (tier.moduleDiscRadius ?? 24)
          : (tier.discRadius ?? 38);
      targets.push({
        id: `tier-badge-${tier.tier}`,
        text: `L${tier.tier} · ${tier.name.split(' ')[0]}`,
        subtext: `${countInMode}`,
        kind: 'tier',
        color: tier.color,
        wx: -(discR + 2),
        wy: tier.yPosition + 1.0,
        wz: 0,
      });
    }

    if (granularity === 'modules') {
      const rankedMods = graphData.modules
        .filter((m) => (isolatedTier === null || m.tier === isolatedTier) && !pinnedLabels.some((p) => p.id === m.id))
        .sort((a, b) => b.degree - a.degree || b.symbolCount - a.symbolCount || a.id.localeCompare(b.id));
      for (let i = 0; i < Math.min(16, rankedMods.length); i++) {
        const m = rankedMods[i];
        const { heightScale } = computeModuleBuildingDimensions(m);
        targets.push({
          id: `module-tower-${m.id}`,
          text: m.label,
          subtext: `${m.symbolCount}`,
          kind: 'module',
          color: m.color,
          wx: m.x,
          wy: m.y + heightScale + 1.1,
          wz: m.z,
        });
      }
    } else {
      const moduleClusters: Array<StrataModuleCluster & { tierColor: string; yPos: number }> = [];
      for (const tier of graphData.tiers) {
        if (isolatedTier !== null && isolatedTier !== tier.tier) continue;
        for (const cluster of tier.clusters ?? []) {
          if (cluster.nodeCount >= 2) {
            moduleClusters.push({ ...cluster, tierColor: tier.color, yPos: tier.yPosition });
          }
        }
      }
      moduleClusters.sort((a, b) => b.nodeCount - a.nodeCount);
      for (let i = 0; i < Math.min(10, moduleClusters.length); i++) {
        const c = moduleClusters[i];
        targets.push({
          id: `module-badge-${c.id}`,
          text: c.label,
          subtext: `${c.nodeCount}`,
          kind: 'module',
          color: c.tierColor,
          wx: c.centerX,
          wy: c.yPos + 0.6,
          wz: c.centerZ + c.radius + 1.0,
        });
      }
    }

    landmarkTargetsRef.current = targets;
    setLandmarkTargets(targets);
  }, [graphData.tiers, graphData.modules, granularity, isolatedTier, showLandmarks, pinnedLabels]);

  const syncOrthoFrustum = useCallback((width: number, height: number) => {
    const ortho = orthoCamRef.current;
    const persp = perspectiveCamRef.current;
    const controls = controlsRef.current;
    if (!ortho || !persp || !controls || width <= 0 || height <= 0) return;
    const aspect = width / height;
    const dist = Math.max(20, persp.position.distanceTo(controls.target));
    const halfH = dist * Math.tan(THREE.MathUtils.degToRad(persp.fov) * 0.5);
    ortho.left = -halfH * aspect;
    ortho.right = halfH * aspect;
    ortho.top = halfH;
    ortho.bottom = -halfH;
    ortho.near = -1500;
    ortho.far = 3500;
    ortho.updateProjectionMatrix();
  }, []);

  /**
   * Demand-driven render frame scheduler (0 FPS when idle).
   */
  const markDirty = useCallback(() => {
    if (isContextLostRef.current) return;
    isDirtyRef.current = true;
    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        const cam = activeCamRef.current;
        if (rendererRef.current && sceneRef.current && cam) {
          let isTransitioning = false;
          const transition = cameraTransitionRef.current;
          if (transition && controlsRef.current) {
            const elapsed = performance.now() - transition.startTime;
            const rawT = transition.durationMs <= 0 ? 1 : Math.min(1, elapsed / transition.durationMs);
            const easedT = 1 - Math.pow(1 - rawT, 3);
            controlsRef.current.target.lerpVectors(transition.startTarget, transition.endTarget, easedT);
            cam.position.lerpVectors(transition.startPos, transition.endPos, easedT);
            // Keep inactive camera synced during transitions
            if (perspectiveCamRef.current && cam !== perspectiveCamRef.current) {
              perspectiveCamRef.current.position.copy(cam.position);
            }
            if (orthoCamRef.current && cam !== orthoCamRef.current) {
              orthoCamRef.current.position.copy(cam.position);
            }
            isDirtyRef.current = true;
            if (rawT >= 1) cameraTransitionRef.current = null;
            else isTransitioning = true;
          }

          let stillMoving = false;
          if (controlsRef.current) {
            stillMoving = controlsRef.current.update();
          }

          if (isDirtyRef.current || stillMoving || isTransitioning) {
            rendererRef.current.render(sceneRef.current, cam);
            isDirtyRef.current = false;

            const container = containerRef.current;
            if (container) {
              const w = container.clientWidth || 800;
              const h = container.clientHeight || 600;

              const placedRects: Array<[number, number, number, number]> = [];
              const overlapsPlaced = (x0: number, y0: number, x1: number, y1: number) =>
                placedRects.some(([ax0, ay0, ax1, ay1]) => x0 < ax1 && x1 > ax0 && y0 < ay1 && y1 > ay0);

              const targets = labelTargetsRef.current;
              for (let i = 0; i < targets.length; i++) {
                const t = targets[i];
                const el = labelElRefs.current.get(t.id);
                if (!el) continue;
                const topOffset = (nodeHeightMapRef.current.get(t.id) ?? 2.4) + 1.0;
                PROJ_VEC.set(t.x, t.y + topOffset, t.z);
                PROJ_VEC.project(cam);
                if (PROJ_VEC.z >= -1 && PROJ_VEC.z <= 1) {
                  const sx = Math.round((PROJ_VEC.x * 0.5 + 0.5) * w);
                  const sy = Math.round((-PROJ_VEC.y * 0.5 + 0.5) * h);
                  if (sx >= 16 && sx <= w - 16 && sy >= 16 && sy <= h - 16) {
                    const lw = Math.max(64, t.label.length * 7 + 18);
                    placedRects.push([sx - lw / 2 - 4, sy - 26, sx + lw / 2 + 4, sy + 2]);
                    el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
                    el.style.opacity = '1';
                    el.style.pointerEvents = 'auto';
                    continue;
                  }
                }
                el.style.opacity = '0';
                el.style.pointerEvents = 'none';
              }

              const landmarks = landmarkTargetsRef.current;
              if (showLandmarksRef.current && landmarks.length > 0) {
                for (let i = 0; i < landmarks.length; i++) {
                  const lm = landmarks[i];
                  const el = landmarkElRefs.current.get(lm.id);
                  if (!el) continue;
                  PROJ_VEC.set(lm.wx, lm.wy, lm.wz);
                  PROJ_VEC.project(cam);
                  if (PROJ_VEC.z >= -1 && PROJ_VEC.z <= 1) {
                    const sx = Math.round((PROJ_VEC.x * 0.5 + 0.5) * w);
                    const sy = Math.round((-PROJ_VEC.y * 0.5 + 0.5) * h);
                    if (sx >= 24 && sx <= w - 24 && sy >= 24 && sy <= h - 24) {
                      const estW = Math.max(58, (lm.text.length + (lm.subtext?.length ?? 0) + 3) * 6.4);
                      const estH = lm.kind === 'tier' ? 22 : 19;
                      const rx0 = sx - estW / 2 - 4;
                      const ry0 = sy - estH / 2 - 3;
                      const rx1 = sx + estW / 2 + 4;
                      const ry1 = sy + estH / 2 + 3;
                      // Always show Tier badges; cull colliding resting module labels for crisp readability
                      if (lm.kind === 'tier' || !overlapsPlaced(rx0, ry0, rx1, ry1)) {
                        placedRects.push([rx0, ry0, rx1, ry1]);
                        el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%)`;
                        el.style.opacity = '1';
                        continue;
                      }
                    }
                  }
                  el.style.opacity = '0';
                }
              }
            }
          }

          if (stillMoving || isTransitioning) {
            markDirty();
          }
        }
      });
    }
  }, []);

  // 1. Initialize Three.js scene, dual cameras (Perspective + Orthographic), lights, and controls
  useEffect(() => {
    if (!hasWebGL) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      const initialEco = ecoModeRef.current;
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: !initialEco,
        alpha: true,
        powerPreference: initialEco ? 'low-power' : 'default',
      });
    } catch {
      setHasWebGL(false);
      return;
    }

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    renderer.setSize(width, height, false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ecoModeRef.current ? 1 : 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.22;
    rendererRef.current = renderer;

    const resolveThemeBg = () => (readIsLightTheme() ? '#eef2f7' : '#070a12');
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(resolveThemeBg());
    sceneRef.current = scene;

    let themeObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
      themeObserver = new MutationObserver(() => {
        const light = readIsLightTheme();
        setIsLightTheme(light);
        if (sceneRef.current) {
          sceneRef.current.background = new THREE.Color(light ? '#eef2f7' : '#070a12');
          markDirty();
        }
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
    }

    const initPose = computeFittedCameraPose(graphData.moduleBounds);
    const perspCam = new THREE.PerspectiveCamera(45, width / height, 0.5, 3500);
    perspCam.position.set(...initPose.position);
    perspectiveCamRef.current = perspCam;

    const aspect = width / height;
    const halfH = initPose.radius * 1.15;
    const orthoCam = new THREE.OrthographicCamera(
      -halfH * aspect,
      halfH * aspect,
      halfH,
      -halfH,
      -1500,
      3500
    );
    orthoCam.position.set(...initPose.position);
    orthoCamRef.current = orthoCam;
    activeCamRef.current = perspCam;

    const controls = new OrbitControls(perspCam, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = 1200;
    controls.minDistance = 12;
    controls.target.set(...initPose.target);
    controls.update();

    const cancelCameraTransition = () => {
      cameraTransitionRef.current = null;
      isDraggingRef.current = true;
      canvasRectRef.current = null;
    };
    const handleControlsEnd = () => {
      isDraggingRef.current = false;
    };
    controls.addEventListener('start', cancelCameraTransition);
    controls.addEventListener('end', handleControlsEnd);
    controls.addEventListener('change', markDirty);
    controlsRef.current = controls;

    // 3-point studio lighting
    scene.add(new THREE.AmbientLight(0xffffff, 0.28));
    scene.add(new THREE.HemisphereLight(0xe2e8f0, 0x0b1120, 0.58));
    const dirLight1 = new THREE.DirectionalLight(0xffffff, 1.65);
    dirLight1.position.set(75, 150, 85);
    scene.add(dirLight1);
    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.62);
    rimLight.position.set(-85, 45, -75);
    scene.add(rimLight);

    const tierGroup = new THREE.Group();
    scene.add(tierGroup);
    tierHelpersRef.current = tierGroup;

    // Base selection halo ring (honest non-distorting selection indicator)
    const haloGeom = createSelectionHaloGeometry();
    const haloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#38bdf8'),
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const haloMesh = new THREE.Mesh(haloGeom, haloMat);
    haloMesh.visible = false;
    scene.add(haloMesh);
    selectionHaloMeshRef.current = haloMesh;

    // Instanced directional arrow cones
    const arrowGeom = createArrowConeGeometry();
    const arrowMat = new THREE.MeshBasicMaterial({ vertexColors: false });
    const arrowMesh = new THREE.InstancedMesh(arrowGeom, arrowMat, MAX_ARROW_INSTANCES);
    arrowMesh.setColorAt(0, COLOR_SOFT_WHITE);
    arrowMesh.count = 0;
    arrowMesh.frustumCulled = false;
    scene.add(arrowMesh);
    arrowConesMeshRef.current = arrowMesh;

    // Instanced volumetric edge tubes for weighted/active paths
    const tubeGeom = createEdgeTubeSegmentGeometry();
    const tubeMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const tubeMesh = new THREE.InstancedMesh(tubeGeom, tubeMat, MAX_TUBE_SEGMENTS);
    tubeMesh.setColorAt(0, COLOR_SOFT_WHITE);
    tubeMesh.count = 0;
    tubeMesh.frustumCulled = false;
    scene.add(tubeMesh);
    activeTubesMeshRef.current = tubeMesh;

    const resizeObserver = new ResizeObserver((entries) => {
      canvasRectRef.current = null;
      for (const entry of entries) {
        const { width: newW, height: newH } = entry.contentRect;
        if (newW > 0 && newH > 0) {
          perspCam.aspect = newW / newH;
          perspCam.updateProjectionMatrix();
          syncOrthoFrustum(newW, newH);
          renderer.setSize(newW, newH, false);
          markDirty();
        }
      }
    });
    resizeObserver.observe(container);

    const handleInvalidateRect = () => {
      canvasRectRef.current = null;
    };
    window.addEventListener('scroll', handleInvalidateRect, { passive: true, capture: true });

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      isContextLostRef.current = true;
      setIsContextLost(true);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
    const handleContextRestored = () => {
      isContextLostRef.current = false;
      setIsContextLost(false);
      markDirty();
    };
    canvas.addEventListener('webglcontextlost', handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', handleContextRestored, false);

    markDirty();

    return () => {
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      window.removeEventListener('scroll', handleInvalidateRect, { capture: true });
      themeObserver?.disconnect();
      resizeObserver.disconnect();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (hoverRafRef.current !== null) {
        cancelAnimationFrame(hoverRafRef.current);
        hoverRafRef.current = null;
      }
      controls.removeEventListener('start', cancelCameraTransition);
      controls.removeEventListener('end', handleControlsEnd);
      controls.removeEventListener('change', markDirty);
      controls.dispose();
      haloGeom.dispose();
      haloMat.dispose();
      arrowGeom.dispose();
      arrowMat.dispose();
      tubeGeom.dispose();
      tubeMat.dispose();
      renderer.dispose();
      scene.clear();
      rendererRef.current = null;
      sceneRef.current = null;
      perspectiveCamRef.current = null;
      orthoCamRef.current = null;
      activeCamRef.current = null;
      controlsRef.current = null;
      selectionHaloMeshRef.current = null;
      arrowConesMeshRef.current = null;
      activeTubesMeshRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasWebGL, markDirty, syncOrthoFrustum]);

  // Switch seamlessly between Perspective (3D) and Orthographic (Iso) cameras
  useEffect(() => {
    const persp = perspectiveCamRef.current;
    const ortho = orthoCamRef.current;
    const controls = controlsRef.current;
    const container = containerRef.current;
    if (!persp || !ortho || !controls) return;

    const prevCam = activeCamRef.current;
    const nextCam = projection === 'ortho' ? ortho : persp;
    if (prevCam && prevCam !== nextCam) {
      nextCam.position.copy(prevCam.position);
      nextCam.quaternion.copy(prevCam.quaternion);
      if (projection === 'ortho' && container) {
        ortho.zoom = 1;
        syncOrthoFrustum(container.clientWidth || 800, container.clientHeight || 600);
      } else {
        persp.updateProjectionMatrix();
      }
      controls.object = nextCam;
      controls.update();
    }
    activeCamRef.current = nextCam;
    markDirty();
  }, [projection, syncOrthoFrustum, markDirty]);

  // Auto-fit camera cleanly whenever graph bounds or granularity changes
  const transitionCameraTo = useCallback(
    (endPos: THREE.Vector3, endTarget: THREE.Vector3, instant = false) => {
      const cam = activeCamRef.current;
      const controls = controlsRef.current;
      if (!cam || !controls) return;
      const prefersReducedMotion = Boolean(
        typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)')?.matches
      );
      if (instant || prefersReducedMotion) {
        cameraTransitionRef.current = null;
        cam.position.copy(endPos);
        if (perspectiveCamRef.current) perspectiveCamRef.current.position.copy(endPos);
        if (orthoCamRef.current) orthoCamRef.current.position.copy(endPos);
        controls.target.copy(endTarget);
        controls.update();
        if (projection === 'ortho' && containerRef.current) {
          syncOrthoFrustum(containerRef.current.clientWidth || 800, containerRef.current.clientHeight || 600);
        }
      } else {
        cameraTransitionRef.current = {
          startTime: performance.now(),
          durationMs: 320,
          startTarget: controls.target.clone(),
          endTarget,
          startPos: cam.position.clone(),
          endPos,
        };
      }
      markDirty();
    },
    [markDirty, projection, syncOrthoFrustum]
  );

  useEffect(() => {
    if (!hasWebGL) return;
    transitionCameraTo(
      new THREE.Vector3(...fittedPose.position),
      new THREE.Vector3(...fittedPose.target),
      true
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasWebGL, graphData, granularity]);

  // Apply adaptive DPR / outline visibility on Eco Mode toggle
  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ecoMode ? 1 : 1.5));
    }
    if (nodeEdgesLineRef.current) {
      nodeEdgesLineRef.current.visible = !ecoMode;
    }
    markDirty();
  }, [ecoMode, markDirty]);

  useEffect(() => {
    if (hasWebGL) markDirty();
  }, [hasWebGL, pinnedLabels, landmarkTargets, markDirty]);

  // 2. Build Fitted Tier Floor Discs (& Symbol Island Baseplates in Symbols mode)
  useEffect(() => {
    if (!hasWebGL || !sceneRef.current || !tierHelpersRef.current) return;
    const tierGroup = tierHelpersRef.current;
    tierGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
    tierGroup.clear();

    if (!showTierPlanes) {
      markDirty();
      return;
    }

    for (const tier of graphData.tiers) {
      const isDimmedByFilter = isolatedTier !== null && isolatedTier !== tier.tier;
      const isFocusedTier = isolatedTier === tier.tier;
      const tierRadius =
        granularity === 'modules'
          ? (tier.moduleDiscRadius ?? 24)
          : (tier.discRadius ?? 38);
      const tierColor = new THREE.Color(tier.color || STRATA_TIER_COLORS[tier.tier]);

      const discGeom = new THREE.CircleGeometry(tierRadius, 56);
      discGeom.rotateX(-Math.PI / 2);
      const discMat = new THREE.MeshBasicMaterial({
        color: tierColor,
        transparent: true,
        opacity: isDimmedByFilter ? 0.01 : isFocusedTier ? 0.075 : 0.032,
        depthWrite: false,
      });
      const discMesh = new THREE.Mesh(discGeom, discMat);
      discMesh.position.set(0, tier.yPosition - 0.15, 0);
      tierGroup.add(discMesh);

      const ringGeom = new THREE.RingGeometry(Math.max(0.5, tierRadius - 0.35), tierRadius, 64);
      ringGeom.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: tierColor,
        transparent: true,
        opacity: isDimmedByFilter ? 0.08 : isFocusedTier ? 0.52 : 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(ringGeom, ringMat);
      ringMesh.position.set(0, tier.yPosition - 0.1, 0);
      tierGroup.add(ringMesh);

      if (granularity === 'symbols') {
        for (const cluster of tier.clusters ?? []) {
          if (cluster.nodeCount < 2) continue;
          const padGeom = new THREE.CircleGeometry(cluster.radius, 32);
          padGeom.rotateX(-Math.PI / 2);
          const padMat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(isLightTheme ? '#dce4ef' : '#0a101d'),
            transparent: true,
            opacity: isDimmedByFilter ? 0.14 : isLightTheme ? 0.78 : 0.72,
            depthWrite: false,
          });
          const padMesh = new THREE.Mesh(padGeom, padMat);
          padMesh.position.set(cluster.centerX, tier.yPosition - 0.06, cluster.centerZ);
          tierGroup.add(padMesh);
        }
      }
    }

    markDirty();
    return () => {
      tierGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      tierGroup.clear();
    };
  }, [hasWebGL, graphData.tiers, granularity, isolatedTier, showTierPlanes, isLightTheme, markDirty]);

  // 3. Build InstancedMeshes for active Granularity + Outline Pool + Edge Pool
  useEffect(() => {
    if (!hasWebGL || !sceneRef.current) return;
    const scene = sceneRef.current;

    const disposeMesh = (ref: React.MutableRefObject<THREE.InstancedMesh | null>) => {
      if (ref.current) {
        scene.remove(ref.current);
        ref.current.geometry.dispose();
        (ref.current.material as THREE.Material).dispose();
        ref.current = null;
      }
    };
    disposeMesh(moduleInstancedMeshRef);
    disposeMesh(classInstancedMeshRef);
    disposeMesh(funcInstancedMeshRef);

    if (nodeEdgesLineRef.current) {
      scene.remove(nodeEdgesLineRef.current);
      nodeEdgesLineRef.current.geometry.dispose();
      (nodeEdgesLineRef.current.material as THREE.Material).dispose();
      nodeEdgesLineRef.current = null;
    }
    if (edgesLineRef.current) {
      scene.remove(edgesLineRef.current);
      edgesLineRef.current.geometry.dispose();
      (edgesLineRef.current.material as THREE.Material).dispose();
      edgesLineRef.current = null;
    }

    moduleOutlineLocalRef.current = new Float32Array(0);
    classOutlineLocalRef.current = new Float32Array(0);
    funcOutlineLocalRef.current = new Float32Array(0);

    let totalOutlineSegs = 0;

    if (granularity === 'modules') {
      if (graphData.modules.length > 0) {
        const modGeom = createModuleTowerGeometry();
        moduleOutlineLocalRef.current = extractLocalOutlineSegments(modGeom, 24);
        const modMat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.4,
          metalness: 0.05,
          flatShading: true,
        });
        const modMesh = new THREE.InstancedMesh(modGeom, modMat, graphData.modules.length);
        modMesh.frustumCulled = false;
        scene.add(modMesh);
        moduleInstancedMeshRef.current = modMesh;
        totalOutlineSegs = graphData.modules.length * (moduleOutlineLocalRef.current.length / 6);
      }
    } else {
      if (classNodes.length > 0) {
        const classGeom = createClassMonolithGeometry();
        classOutlineLocalRef.current = extractLocalOutlineSegments(classGeom, 24);
        const classMat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.42,
          metalness: 0.04,
          flatShading: true,
        });
        const classMesh = new THREE.InstancedMesh(classGeom, classMat, classNodes.length);
        classMesh.frustumCulled = false;
        scene.add(classMesh);
        classInstancedMeshRef.current = classMesh;
        totalOutlineSegs += classNodes.length * (classOutlineLocalRef.current.length / 6);
      }
      if (funcNodes.length > 0) {
        const funcGeom = createFunctionPillarGeometry();
        funcOutlineLocalRef.current = extractLocalOutlineSegments(funcGeom, 24);
        const funcMat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.44,
          metalness: 0.04,
          flatShading: true,
        });
        const funcMesh = new THREE.InstancedMesh(funcGeom, funcMat, funcNodes.length);
        funcMesh.frustumCulled = false;
        scene.add(funcMesh);
        funcInstancedMeshRef.current = funcMesh;
        totalOutlineSegs += funcNodes.length * (funcOutlineLocalRef.current.length / 6);
      }
    }

    maxOutlineSegmentsRef.current = totalOutlineSegs;
    if (totalOutlineSegs > 0) {
      const outlineGeom = new THREE.BufferGeometry();
      outlineGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(totalOutlineSegs * 6), 3));
      outlineGeom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(totalOutlineSegs * 6), 3));
      outlineGeom.setDrawRange(0, 0);
      const outlineMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const outlineLines = new THREE.LineSegments(outlineGeom, outlineMat);
      outlineLines.frustumCulled = false;
      outlineLines.visible = !ecoModeRef.current;
      scene.add(outlineLines);
      nodeEdgesLineRef.current = outlineLines;
    }

    const activeEdgeList = granularity === 'modules' ? graphData.moduleEdges : graphData.edges;
    let totalSegments = 0;
    for (const edge of activeEdgeList) {
      totalSegments += Math.max(1, (edge.points?.length ?? 2) - 1);
    }
    maxEdgeSegmentsRef.current = totalSegments;

    if (totalSegments > 0) {
      const edgeGeom = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(new Float32Array(totalSegments * 6), 3);
      const colAttr = new THREE.BufferAttribute(new Float32Array(totalSegments * 6), 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      colAttr.setUsage(THREE.DynamicDrawUsage);
      edgeGeom.setAttribute('position', posAttr);
      edgeGeom.setAttribute('color', colAttr);
      edgeGeom.setDrawRange(0, 0);

      const edgeMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      });
      const edgesLine = new THREE.LineSegments(edgeGeom, edgeMat);
      edgesLine.frustumCulled = false;
      scene.add(edgesLine);
      edgesLineRef.current = edgesLine;
    }

    markDirty();
    return () => {
      disposeMesh(moduleInstancedMeshRef);
      disposeMesh(classInstancedMeshRef);
      disposeMesh(funcInstancedMeshRef);
      if (nodeEdgesLineRef.current) {
        scene.remove(nodeEdgesLineRef.current);
        nodeEdgesLineRef.current.geometry.dispose();
        (nodeEdgesLineRef.current.material as THREE.Material).dispose();
        nodeEdgesLineRef.current = null;
      }
      if (edgesLineRef.current) {
        scene.remove(edgesLineRef.current);
        edgesLineRef.current.geometry.dispose();
        (edgesLineRef.current.material as THREE.Material).dispose();
        edgesLineRef.current = null;
      }
    };
  }, [hasWebGL, granularity, graphData.modules, graphData.moduleEdges, classNodes, funcNodes, graphData.edges, markDirty]);

  // 3b. Build static CAD wireframe outlines ONLY when graph, granularity, tier filter, or theme changes (ZERO hover churn!)
  useEffect(() => {
    if (!hasWebGL || !nodeEdgesLineRef.current || ecoMode) return;
    const outPosAttr = nodeEdgesLineRef.current.geometry.getAttribute('position') as THREE.BufferAttribute;
    const outColAttr = nodeEdgesLineRef.current.geometry.getAttribute('color') as THREE.BufferAttribute;
    const outPosArr = outPosAttr.array as Float32Array;
    const outColArr = outColAttr.array as Float32Array;
    const outlineColor = new THREE.Color();
    const maxSegs = maxOutlineSegmentsRef.current;
    let cursor = 0;

    const stamp = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      tierHex: string,
      localOutline: Float32Array
    ) => {
      outlineColor.set(tierHex).lerp(isLightTheme ? COLOR_SLATE_INK : COLOR_SOFT_WHITE, 0.36);
      for (let k = 0; k < localOutline.length && cursor < maxSegs; k += 6) {
        const b = cursor * 6;
        outPosArr[b] = localOutline[k] * w + x;
        outPosArr[b + 1] = localOutline[k + 1] * h + y;
        outPosArr[b + 2] = localOutline[k + 2] * w + z;
        outPosArr[b + 3] = localOutline[k + 3] * w + x;
        outPosArr[b + 4] = localOutline[k + 4] * h + y;
        outPosArr[b + 5] = localOutline[k + 5] * w + z;

        outColArr[b] = outlineColor.r;
        outColArr[b + 1] = outlineColor.g;
        outColArr[b + 2] = outlineColor.b;
        outColArr[b + 3] = outlineColor.r;
        outColArr[b + 4] = outlineColor.g;
        outColArr[b + 5] = outlineColor.b;
        cursor++;
      }
    };

    if (granularity === 'modules') {
      const local = moduleOutlineLocalRef.current;
      for (const mod of graphData.modules) {
        if (isolatedTier !== null && mod.tier !== isolatedTier) continue;
        const { widthScale, heightScale } = computeModuleBuildingDimensions(mod);
        stamp(mod.x, mod.y, mod.z, widthScale, heightScale, mod.color || STRATA_TIER_COLORS[mod.tier], local);
      }
    } else {
      for (const node of classNodes) {
        if (isolatedTier !== null && node.tier !== isolatedTier) continue;
        const { widthScale, heightScale } = computeBuildingDimensions(node);
        stamp(node.x, node.y, node.z, widthScale, heightScale, node.color || STRATA_TIER_COLORS[node.tier], classOutlineLocalRef.current);
      }
      for (const node of funcNodes) {
        if (isolatedTier !== null && node.tier !== isolatedTier) continue;
        const { widthScale, heightScale } = computeBuildingDimensions(node);
        stamp(node.x, node.y, node.z, widthScale, heightScale, node.color || STRATA_TIER_COLORS[node.tier], funcOutlineLocalRef.current);
      }
    }

    nodeEdgesLineRef.current.geometry.setDrawRange(0, cursor * 2);
    outPosAttr.needsUpdate = true;
    outColAttr.needsUpdate = true;
    markDirty();
  }, [hasWebGL, granularity, graphData.modules, classNodes, funcNodes, isolatedTier, ecoMode, isLightTheme, markDirty]);

  // 4. Honest Building Transforms, Base Selection Halo, Volumetric Weighted Tubes & Directional Arrow Cones
  useEffect(() => {
    if (!hasWebGL) return;

    const dummy = new THREE.Object3D();
    const tempColor = new THREE.Color();
    const nextHeightMap = new Map<string, number>();

    const isModuleView = granularity === 'modules';
    const focusId = isModuleView
      ? hoveredId || selectedModuleId || null
      : hoveredId || selectedChunkId || null;

    const callerNeighbors = new Set<string>();
    const calleeNeighbors = new Set<string>();

    if (focusId) {
      if (isModuleView) {
        const idxs = moduleEdgeAdjacency.get(focusId) ?? [];
        for (const idx of idxs) {
          const e = graphData.moduleEdges[idx];
          if (e.target === focusId) callerNeighbors.add(e.source);
          if (e.source === focusId) calleeNeighbors.add(e.target);
        }
      } else {
        const idxs = edgeAdjacency.get(focusId) ?? [];
        for (const idx of idxs) {
          const e = graphData.edges[idx];
          if (e.target === focusId) callerNeighbors.add(e.source);
          if (e.source === focusId) calleeNeighbors.add(e.target);
        }
      }
    }

    const hasHighlights = isModuleView
      ? citedModuleIds.size > 0
      : Boolean(highlightedChunkIds && highlightedChunkIds.size > 0);
    const hasFilterContext = hasHighlights || Boolean(focusId);

    // Track selected/hovered position for the non-distorting base halo ring
    let haloTarget: { x: number; y: number; z: number; scale: number; color: string } | null = null;

    if (isModuleView && moduleInstancedMeshRef.current) {
      const mesh = moduleInstancedMeshRef.current;
      for (let i = 0; i < graphData.modules.length; i++) {
        const mod = graphData.modules[i];
        const isSelected = selectedModuleId === mod.id;
        const isHovered = hoveredId === mod.id;
        const isCited = citedModuleIds.has(mod.id);
        const isOneHop = callerNeighbors.has(mod.id) || calleeNeighbors.has(mod.id);
        const matchesTier = isolatedTier === null || mod.tier === isolatedTier;
        const tierHex = mod.color || STRATA_TIER_COLORS[mod.tier] || '#818cf8';

        const { widthScale, heightScale } = computeModuleBuildingDimensions(mod);
        const finalH = matchesTier ? heightScale : Math.max(0.55, heightScale * 0.42);
        const finalW = matchesTier ? widthScale : widthScale * 0.72;
        nextHeightMap.set(mod.id, finalH);

        dummy.position.set(mod.x, mod.y, mod.z);
        dummy.scale.set(finalW, finalH, finalW);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);

        if (!matchesTier && !isSelected && !isCited) {
          tempColor.set(isLightTheme ? '#cbd5e1' : '#1e293b');
        } else if (isSelected) {
          tempColor.set(isLightTheme ? '#0f172a' : '#ffffff');
          haloTarget = { x: mod.x, y: mod.y, z: mod.z, scale: finalW, color: isLightTheme ? '#0284c7' : '#38bdf8' };
        } else if (isHovered) {
          tempColor.set(isLightTheme ? '#1e293b' : '#f8fafc');
          if (!haloTarget) {
            haloTarget = { x: mod.x, y: mod.y, z: mod.z, scale: finalW, color: isLightTheme ? '#0284c7' : '#38bdf8' };
          }
        } else if (isCited) {
          tempColor.set(isLightTheme ? '#0284c7' : '#38bdf8');
        } else if (isOneHop) {
          tempColor.set(tierHex);
        } else if (dimUnfocused && hasFilterContext) {
          tempColor.set(tierHex).lerp(isLightTheme ? COLOR_DIM_TARGET_LIGHT : COLOR_DIM_TARGET_DARK, 0.65);
        } else {
          tempColor.set(tierHex);
        }
        mesh.setColorAt(i, tempColor);
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
    } else {
      const updateSymbolBatch = (nodes: StrataNode[], mesh: THREE.InstancedMesh | null) => {
        if (!mesh) return;
        for (let i = 0; i < nodes.length; i++) {
          const node = nodes[i];
          const isSelected = selectedChunkId === node.id;
          const isHovered = hoveredId === node.id;
          const isCited = highlightedChunkIds?.has(node.id) ?? false;
          const isOneHop = callerNeighbors.has(node.id) || calleeNeighbors.has(node.id);
          const matchesTier = isolatedTier === null || node.tier === isolatedTier;
          const tierHex = node.color || STRATA_TIER_COLORS[node.tier] || '#818cf8';

          // Honest LOC height & coupling width (zero hover/selection height distortion)
          const { widthScale, heightScale } = computeBuildingDimensions(node);
          const finalH = matchesTier ? heightScale : Math.max(0.45, heightScale * 0.45);
          const finalW = matchesTier ? widthScale : widthScale * 0.72;
          nextHeightMap.set(node.id, finalH);

          dummy.position.set(node.x, node.y, node.z);
          dummy.scale.set(finalW, finalH, finalW);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);

          if (!matchesTier && !isSelected && !isCited) {
            tempColor.set(isLightTheme ? '#cbd5e1' : '#1e293b');
          } else if (isSelected) {
            tempColor.set(isLightTheme ? '#0f172a' : '#ffffff');
            haloTarget = { x: node.x, y: node.y, z: node.z, scale: finalW * 0.85, color: isLightTheme ? '#0284c7' : '#38bdf8' };
          } else if (isHovered) {
            tempColor.set(isLightTheme ? '#1e293b' : '#f8fafc');
            if (!haloTarget) {
              haloTarget = { x: node.x, y: node.y, z: node.z, scale: finalW * 0.85, color: isLightTheme ? '#0284c7' : '#38bdf8' };
            }
          } else if (isCited) {
            tempColor.set(isLightTheme ? '#0284c7' : '#38bdf8');
          } else if (isOneHop) {
            tempColor.set(tierHex);
          } else if (dimUnfocused && hasFilterContext) {
            tempColor.set(tierHex).lerp(isLightTheme ? COLOR_DIM_TARGET_LIGHT : COLOR_DIM_TARGET_DARK, 0.65);
          } else {
            tempColor.set(tierHex);
          }
          mesh.setColorAt(i, tempColor);
        }
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.instanceMatrix.needsUpdate = true;
      };

      updateSymbolBatch(classNodes, classInstancedMeshRef.current);
      updateSymbolBatch(funcNodes, funcInstancedMeshRef.current);
    }

    nodeHeightMapRef.current = nextHeightMap;

    // Position the non-distorting Base Selection Halo Ring
    if (selectionHaloMeshRef.current) {
      if (haloTarget) {
        selectionHaloMeshRef.current.visible = true;
        selectionHaloMeshRef.current.position.set(haloTarget.x, haloTarget.y, haloTarget.z);
        selectionHaloMeshRef.current.scale.set(haloTarget.scale, 1, haloTarget.scale);
        (selectionHaloMeshRef.current.material as THREE.MeshBasicMaterial).color.set(haloTarget.color);
      } else {
        selectionHaloMeshRef.current.visible = false;
      }
    }

    // Populate directional edges + volumetric weighted tubes + instanced arrow cones
    const arrowMesh = arrowConesMeshRef.current;
    const tubeMesh = activeTubesMeshRef.current;
    let arrowCursor = 0;
    let tubeCursor = 0;

    if (edgesLineRef.current && maxEdgeSegmentsRef.current > 0) {
      const posAttr = edgesLineRef.current.geometry.getAttribute('position') as THREE.BufferAttribute;
      const colAttr = edgesLineRef.current.geometry.getAttribute('color') as THREE.BufferAttribute;
      const posArr = posAttr.array as Float32Array;
      const colArr = colAttr.array as Float32Array;

      const cSrc = new THREE.Color();
      const cTgt = new THREE.Color();
      const cMix = new THREE.Color();
      let segCursor = 0;
      const maxSegs = maxEdgeSegmentsRef.current;

      const edgesList = isModuleView ? graphData.moduleEdges : graphData.edges;
      const adjMap = isModuleView ? moduleEdgeAdjacency : edgeAdjacency;

      const candidateIndices: number[] | null =
        edgeMode === 'focused' ? (focusId ? adjMap.get(focusId) ?? [] : []) : null;
      const loopLen = candidateIndices !== null ? candidateIndices.length : edgesList.length;

      for (let eIdx = 0; eIdx < loopLen; eIdx++) {
        const edge = candidateIndices !== null ? edgesList[candidateIndices[eIdx]] : edgesList[eIdx];
        const srcTier = edge.sourceTier;
        const tgtTier = edge.targetTier;

        if (isolatedTier !== null && srcTier !== isolatedTier && tgtTier !== isolatedTier) {
          continue;
        }

        const touchesFocus = Boolean(focusId && (edge.source === focusId || edge.target === focusId));
        const touchesCited = isModuleView
          ? citedModuleIds.has(edge.source) || citedModuleIds.has(edge.target)
          : Boolean(highlightedChunkIds && (highlightedChunkIds.has(edge.source) || highlightedChunkIds.has(edge.target)));
        const isCrossTier = srcTier !== tgtTier;
        const isActive = touchesFocus || touchesCited;

        let shouldDraw = true;
        if (edgeMode === 'focused') shouldDraw = touchesFocus;
        else if (edgeMode === 'cross-tier') shouldDraw = isCrossTier || isActive || isModuleView;

        if (!shouldDraw) continue;

        const weight =
          'weight' in edge && typeof edge.weight === 'number' ? Math.max(1, edge.weight) : 1;
        const isInherits = 'edgeType' in edge && edge.edgeType === 'inherits';

        if (isInherits) {
          cSrc.set(isLightTheme ? '#6d28d9' : '#c4b5fd');
          cTgt.set(isLightTheme ? '#7c3aed' : '#a855f7');
        } else if (focusId && edge.source === focusId) {
          cSrc.set(isLightTheme ? '#0f172a' : '#ffffff');
          cTgt.set(isLightTheme ? '#0284c7' : '#38bdf8');
        } else if (focusId && edge.target === focusId) {
          cSrc.set(isLightTheme ? '#047857' : '#34d399');
          cTgt.set(isLightTheme ? '#0f172a' : '#ffffff');
        } else if (touchesCited) {
          cSrc.set(STRATA_TIER_COLORS[srcTier] || '#64748b');
          cTgt.set(isLightTheme ? '#0284c7' : '#38bdf8');
        } else {
          cSrc.set(isLightTheme ? '#64748b' : '#475569');
          cTgt.set(isLightTheme ? '#94a3b8' : '#334155');
        }

        const srcH = nextHeightMap.get(edge.source) ?? 2.2;
        const tgtH = nextHeightMap.get(edge.target) ?? 2.2;
        const ySrcOffset = srcH * 0.72;
        const yTgtOffset = tgtH * 0.72;
        const pts = edge.points && edge.points.length >= 2 ? edge.points : [edge.sourcePosition, edge.targetPosition];
        const steps = pts.length - 1;
        const arrowStepIdx = Math.min(steps - 1, Math.max(0, Math.floor(steps * 0.62)));
        const drawVolumetric = Boolean(
          tubeMesh && (touchesFocus || touchesCited || (isModuleView && weight >= 3))
        );
        const tubeRadius = Math.min(2.4, Math.max(0.75, 0.75 + Math.log2(weight + 1) * 0.42));

        for (let k = 0; k < steps && segCursor < maxSegs; k++) {
          const t0 = k / steps;
          const t1 = (k + 1) / steps;
          const p0 = pts[k];
          const p1 = pts[k + 1];

          const x0 = p0[0];
          const y0 = p0[1] + ySrcOffset * (1 - t0) + yTgtOffset * t0;
          const z0 = p0[2];
          const x1 = p1[0];
          const y1 = p1[1] + ySrcOffset * (1 - t1) + yTgtOffset * t1;
          const z1 = p1[2];

          const baseIdx = segCursor * 6;
          posArr[baseIdx] = x0;
          posArr[baseIdx + 1] = y0;
          posArr[baseIdx + 2] = z0;
          posArr[baseIdx + 3] = x1;
          posArr[baseIdx + 4] = y1;
          posArr[baseIdx + 5] = z1;

          cMix.lerpColors(cSrc, cTgt, t0);
          colArr[baseIdx] = cMix.r;
          colArr[baseIdx + 1] = cMix.g;
          colArr[baseIdx + 2] = cMix.b;

          cMix.lerpColors(cSrc, cTgt, t1);
          colArr[baseIdx + 3] = cMix.r;
          colArr[baseIdx + 4] = cMix.g;
          colArr[baseIdx + 5] = cMix.b;
          segCursor++;

          // Volumetric tube segment for active / weighted module paths
          if (drawVolumetric && tubeMesh && tubeCursor < MAX_TUBE_SEGMENTS) {
            SEG_DIR.set(x1 - x0, y1 - y0, z1 - z0);
            const segLen = SEG_DIR.length();
            if (segLen > 0.05) {
              SEG_MID.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
              SEG_DIR.divideScalar(segLen);
              SEG_QUAT.setFromUnitVectors(UP_VEC, SEG_DIR);
              dummy.position.copy(SEG_MID);
              dummy.quaternion.copy(SEG_QUAT);
              dummy.scale.set(tubeRadius, segLen, tubeRadius);
              dummy.updateMatrix();
              tubeMesh.setMatrixAt(tubeCursor, dummy.matrix);
              tubeMesh.setColorAt(tubeCursor, cMix);
              tubeCursor++;
            }
          }

          // Place directional arrow cone at ~62% along arc
          if (
            k === arrowStepIdx &&
            arrowMesh &&
            arrowCursor < MAX_ARROW_INSTANCES &&
            (isModuleView || isActive)
          ) {
            SEG_DIR.set(x1 - x0, y1 - y0, z1 - z0);
            const segLen = SEG_DIR.length();
            if (segLen > 0.05) {
              SEG_DIR.divideScalar(segLen);
              SEG_QUAT.setFromUnitVectors(UP_VEC, SEG_DIR);
              dummy.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
              dummy.quaternion.copy(SEG_QUAT);
              const coneScale = touchesFocus ? 1.15 : 0.85;
              dummy.scale.set(coneScale, coneScale, coneScale);
              dummy.updateMatrix();
              arrowMesh.setMatrixAt(arrowCursor, dummy.matrix);
              arrowMesh.setColorAt(arrowCursor, cTgt);
              arrowCursor++;
            }
          }
        }
      }

      edgesLineRef.current.geometry.setDrawRange(0, segCursor * 2);
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
    }

    if (arrowMesh) {
      arrowMesh.count = arrowCursor;
      arrowMesh.instanceMatrix.needsUpdate = true;
      if (arrowMesh.instanceColor) arrowMesh.instanceColor.needsUpdate = true;
    }
    if (tubeMesh) {
      tubeMesh.count = tubeCursor;
      tubeMesh.instanceMatrix.needsUpdate = true;
      if (tubeMesh.instanceColor) tubeMesh.instanceColor.needsUpdate = true;
    }

    markDirty();
  }, [
    hasWebGL,
    granularity,
    graphData.modules,
    graphData.moduleEdges,
    graphData.edges,
    classNodes,
    funcNodes,
    nodeLookup,
    edgeAdjacency,
    moduleLookup,
    moduleEdgeAdjacency,
    selectedChunkId,
    selectedModuleId,
    hoveredId,
    highlightedChunkIds,
    citedModuleIds,
    edgeMode,
    dimUnfocused,
    isolatedTier,
    isLightTheme,
    markDirty,
  ]);

  // Smoothly focus 3D camera onto a specific symbol or its owning module (only on explicit focus actions)
  useEffect(() => {
    if (!hasWebGL || !focusTargetId || !focusNonce) return;
    if (granularity === 'modules') {
      const mId = moduleIdBySymbolId.get(focusTargetId);
      const targetMod = mId ? moduleLookup.get(mId) : undefined;
      if (!targetMod) return;
      transitionCameraTo(
        new THREE.Vector3(targetMod.x + 38, targetMod.y + 30, targetMod.z + 48),
        new THREE.Vector3(targetMod.x, targetMod.y + 2, targetMod.z)
      );
    } else {
      const targetNode = nodeLookup.get(focusTargetId);
      if (!targetNode) return;
      transitionCameraTo(
        new THREE.Vector3(targetNode.x + 42, targetNode.y + 34, targetNode.z + 56),
        new THREE.Vector3(targetNode.x, targetNode.y + 2, targetNode.z)
      );
    }
  }, [hasWebGL, focusTargetId, focusNonce, granularity, moduleIdBySymbolId, moduleLookup, nodeLookup, transitionCameraTo]);

  // 5. Raycasting across active InstancedMeshes
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const mouseCoords = useMemo(() => new THREE.Vector2(), []);

  const getCachedCanvasRect = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    if (!canvasRectRef.current) {
      const r = canvas.getBoundingClientRect();
      canvasRectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
    }
    return canvasRectRef.current;
  }, []);

  const pickAtPointer = useCallback(
    (
      clientX: number,
      clientY: number
    ): { payload: HoverPayload; selectChunkId: string; relX: number; relY: number } | null => {
      const camera = activeCamRef.current;
      const rect = getCachedCanvasRect();
      if (!rect || !camera || rect.width === 0 || rect.height === 0) return null;

      const meshes: THREE.Object3D[] = [];
      if (granularityRef.current === 'modules') {
        if (moduleInstancedMeshRef.current) meshes.push(moduleInstancedMeshRef.current);
      } else {
        if (classInstancedMeshRef.current) meshes.push(classInstancedMeshRef.current);
        if (funcInstancedMeshRef.current) meshes.push(funcInstancedMeshRef.current);
      }
      if (meshes.length === 0) return null;

      mouseCoords.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      mouseCoords.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouseCoords, camera);
      const intersects = raycaster.intersectObjects(meshes, false);
      if (intersects.length === 0 || intersects[0].instanceId === undefined) return null;

      const hit = intersects[0];
      const relX = clientX - rect.left;
      const relY = clientY - rect.top;

      if (granularityRef.current === 'modules') {
        const mod = modulesRef.current[hit.instanceId!];
        if (!mod) return null;
        const clickSym = mod.symbolIds.find((s) => highlightedChunkIds?.has(s)) || mod.symbolIds[0] || mod.id;
        return {
          selectChunkId: clickSym,
          relX,
          relY,
          payload: {
            kind: 'module',
            id: mod.id,
            title: mod.label,
            subtitle: mod.filePath,
            tier: mod.tier,
            color: mod.color,
            metaLeft:
              mod.classCount > 0 && mod.functionCount > 0
                ? `${mod.classCount} cls, ${mod.functionCount} fn · ${mod.loc} lines`
                : `${mod.symbolCount} ${mod.classCount > 0 ? 'classes' : 'funcs'} · ${mod.loc} lines`,
            metaRight: `${mod.inDegree} in · ${mod.outDegree} out`,
            inCycle: mod.inCycle,
          },
        };
      }

      const node =
        hit.object === classInstancedMeshRef.current
          ? classNodesRef.current[hit.instanceId!]
          : funcNodesRef.current[hit.instanceId!];
      if (!node) return null;
      return {
        selectChunkId: node.id,
        relX,
        relY,
        payload: {
          kind: 'symbol',
          id: node.id,
          title: node.identifier,
          subtitle: node.filePath,
          tier: node.tier,
          color: node.color,
          metaLeft: `${node.astNodeType === 'ClassDef' ? 'Class' : node.identifier.includes('.') ? 'Method' : 'Function'} · ${node.loc ?? 1} lines`,
          metaRight: `${node.inDegree ?? 0} in · ${node.outDegree ?? 0} out`,
          inCycle: Boolean(node.inCycle),
        },
      };
    },
    [getCachedCanvasRect, raycaster, mouseCoords, highlightedChunkIds]
  );

  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    canvasRectRef.current = null;
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
  }, []);

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0 || !pointerDownPosRef.current) return;
      const down = pointerDownPosRef.current;
      pointerDownPosRef.current = null;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
      const picked = pickAtPointer(e.clientX, e.clientY);
      if (picked && onSelectNode) {
        onSelectNode(picked.selectChunkId);
      } else if (!picked) {
        onClearSelection?.();
      }
    },
    [pickAtPointer, onSelectNode, onClearSelection]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.pointerType !== 'mouse' || isDraggingRef.current) return;
      latestPointerRef.current = { clientX: e.clientX, clientY: e.clientY };
      if (hoverRafRef.current !== null) return;

      hoverRafRef.current = requestAnimationFrame(() => {
        hoverRafRef.current = null;
        const ptr = latestPointerRef.current;
        const canvas = canvasRef.current;
        if (!ptr || !canvas || isDraggingRef.current) return;

        const picked = pickAtPointer(ptr.clientX, ptr.clientY);
        if (picked) {
          const maxW = (containerRef.current?.clientWidth || 500) - 230;
          const maxH = (containerRef.current?.clientHeight || 500) - 135;
          const tx = Math.max(8, Math.min(picked.relX + 14, maxW));
          const ty = Math.max(8, Math.min(picked.relY + 14, maxH));
          hoverScreenPosRef.current = { x: tx, y: ty };
          if (hoverTooltipRef.current) {
            hoverTooltipRef.current.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
          }
          setHoveredPayload((prev) => (prev?.id === picked.payload.id ? prev : picked.payload));
          setHoveredId((prev) => (prev === picked.payload.id ? prev : picked.payload.id));
          canvas.style.cursor = 'pointer';
          return;
        }

        setHoveredPayload(null);
        setHoveredId(null);
        canvas.style.cursor = 'default';
      });
    },
    [pickAtPointer]
  );

  const handlePointerLeave = useCallback(() => {
    latestPointerRef.current = null;
    if (hoverRafRef.current !== null) {
      cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
    }
    setHoveredPayload(null);
    setHoveredId(null);
  }, []);

  const handleResetCamera = useCallback(() => {
    setIsolatedTier(null);
    transitionCameraTo(
      new THREE.Vector3(...fittedPose.position),
      new THREE.Vector3(...fittedPose.target)
    );
  }, [fittedPose, transitionCameraTo]);

  const handleToggleTierIsolation = useCallback(
    (tierNum: number) => {
      setIsolatedTier((prev) => {
        const next = prev === tierNum ? null : tierNum;
        if (next !== null) {
          const tier = graphData.tiers.find((t) => t.tier === next);
          if (tier) {
            const discR =
              granularity === 'modules' ? (tier.moduleDiscRadius ?? 28) : (tier.discRadius ?? 42);
            transitionCameraTo(
              new THREE.Vector3(discR * 1.15 + 22, tier.yPosition + 46, discR * 1.25 + 28),
              new THREE.Vector3(0, tier.yPosition + 2, 0)
            );
          }
        }
        return next;
      });
      markDirty();
    },
    [graphData.tiers, granularity, transitionCameraTo, markDirty]
  );

  const hasFocusableNodes = useMemo(
    () =>
      graphData.nodes.some(
        (n) => selectedChunkId === n.id || Boolean(highlightedChunkIds?.has(n.id))
      ),
    [graphData.nodes, selectedChunkId, highlightedChunkIds]
  );

  const handleFocusCited = useCallback(() => {
    if (granularity === 'modules') {
      const targets = graphData.modules.filter(
        (m) => selectedModuleId === m.id || citedModuleIds.has(m.id)
      );
      if (targets.length === 0) return;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const m of targets) {
        cx += m.x;
        cy += m.y;
        cz += m.z;
      }
      cx /= targets.length;
      cy /= targets.length;
      cz /= targets.length;
      transitionCameraTo(new THREE.Vector3(cx + 55, cy + 46, cz + 72), new THREE.Vector3(cx, cy + 2, cz));
      return;
    }
    const targets = graphData.nodes.filter(
      (n) => selectedChunkId === n.id || Boolean(highlightedChunkIds?.has(n.id))
    );
    if (targets.length === 0) return;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const n of targets) {
      cx += n.x;
      cy += n.y;
      cz += n.z;
    }
    cx /= targets.length;
    cy /= targets.length;
    cz /= targets.length;
    transitionCameraTo(new THREE.Vector3(cx + 65, cy + 55, cz + 85), new THREE.Vector3(cx, cy + 2, cz));
  }, [granularity, graphData.modules, graphData.nodes, selectedModuleId, citedModuleIds, selectedChunkId, highlightedChunkIds, transitionCameraTo]);

  const visibleHeadlessNodes = useMemo(
    () =>
      isolatedTier === null
        ? graphData.nodes
        : graphData.nodes.filter((n) => n.tier === isolatedTier),
    [graphData.nodes, isolatedTier]
  );

  // JSDOM / CI / Headless fallback when WebGL context cannot be created
  if (!hasWebGL) {
    return (
      <div
        data-testid="strata-canvas"
        className={`relative w-full h-full flex flex-col items-center justify-center bg-canvas text-ink p-6 select-none ${className}`}
      >
        <div className="flex items-center gap-2 mb-2">
          <div className="w-2.5 h-2.5 rounded-full bg-accent" />
          <span className="font-mono text-xs uppercase tracking-wider text-accent font-semibold">
            Code Map Canvas (Headless Mode)
          </span>
        </div>

        <p className="text-xs text-ink-muted mb-3 max-w-md text-center tabular-nums">
          {graphData.nodes.length} nodes · {graphData.edges.length} caller-callee edges · 4 layered tiers
        </p>

        {/* Granularity, Projection, Edge Mode & Contrast Controls */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 mb-3">
          {(['modules', 'symbols'] as StrataGranularity[]).map((g) => (
            <button
              key={g}
              type="button"
              data-testid={`strata-granularity-${g}`}
              onClick={() => setGranularity(g)}
              aria-pressed={granularity === g}
              className={`min-h-[24px] px-2 py-0.5 rounded text-[10px] font-mono border cursor-pointer transition-colors ${
                granularity === g
                  ? 'border-accent-border bg-accent-tint text-accent font-semibold'
                  : 'border-subtle bg-panel text-ink-muted hover:text-ink'
              }`}
            >
              {g === 'modules' ? 'Files' : 'Classes & Funcs'}
            </button>
          ))}
          {(['perspective', 'ortho'] as StrataProjection[]).map((p) => (
            <button
              key={p}
              type="button"
              data-testid={p === 'ortho' ? 'strata-projection-iso' : 'strata-projection-3d'}
              onClick={() => setProjection(p)}
              aria-pressed={projection === p}
              className={`min-h-[24px] px-2 py-0.5 rounded text-[10px] font-mono border cursor-pointer transition-colors ${
                projection === p
                  ? 'border-accent-border bg-accent-tint text-accent font-semibold'
                  : 'border-subtle bg-panel text-ink-muted hover:text-ink'
              }`}
            >
              {p === 'ortho' ? 'Iso' : '3D'}
            </button>
          ))}
          {(['focused', 'cross-tier', 'all'] as StrataEdgeMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              data-testid={`strata-edge-mode-${mode}`}
              onClick={() => setEdgeMode(mode)}
              className={`min-h-[24px] px-2 py-0.5 rounded text-[10px] font-mono border cursor-pointer transition-colors ${
                edgeMode === mode
                  ? 'border-accent-border bg-accent-tint text-accent font-semibold'
                  : 'border-subtle bg-panel text-ink-muted hover:text-ink'
              }`}
            >
              {mode === 'focused' ? 'Focused Edges' : mode === 'cross-tier' ? 'Cross-Tier' : 'All Edges'}
            </button>
          ))}
          <button
            type="button"
            data-testid="strata-toggle-dim-btn"
            onClick={() => setDimUnfocused((prev) => !prev)}
            aria-pressed={dimUnfocused}
            className={`min-h-[24px] px-2 py-0.5 rounded text-[10px] font-mono border cursor-pointer transition-colors ${
              dimUnfocused
                ? 'border-accent-border bg-accent-tint text-accent'
                : 'border-subtle bg-panel text-ink-muted hover:text-ink'
            }`}
          >
            Focus Dim
          </button>
        </div>

        {/* Interactive Tiers List */}
        <div className="grid grid-cols-2 gap-2 max-w-lg w-full mb-4">
          {graphData.tiers.map((t) => {
            const isIsolated = isolatedTier === t.tier;
            const tierTextColor = isLightTheme ? LIGHT_TIER_TEXT_COLORS[t.tier] ?? t.color : t.color;
            return (
              <button
                key={t.tier}
                type="button"
                data-testid={`strata-tier-filter-${t.tier}`}
                onClick={() => handleToggleTierIsolation(t.tier)}
                aria-pressed={isIsolated}
                className={`text-left border p-2.5 rounded text-xs flex flex-col gap-0.5 cursor-pointer transition-colors ${
                  isIsolated
                    ? 'border-accent bg-accent-tint ring-1 ring-accent-border'
                    : 'border-subtle bg-panel hover:border-strong'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <span className="font-mono font-bold" style={{ color: tierTextColor }}>
                    Layer {t.tier}
                  </span>
                  <span className="text-[10px] font-mono text-ink-muted bg-canvas px-1.5 py-0.5 rounded tabular-nums">
                    {t.nodeCount} nodes
                  </span>
                </div>
                <span className="font-medium text-[11px] text-ink">{t.name}</span>
              </button>
            );
          })}
        </div>

        {/* Interactive node chips for testing click selection */}
        <div className="flex flex-wrap gap-1.5 max-w-lg max-h-36 overflow-y-auto p-2 bg-panel border border-subtle rounded">
          {visibleHeadlessNodes.map((node) => {
            const isSelected = selectedChunkId === node.id;
            const isHighlighted = highlightedChunkIds?.has(node.id);
            const hasActiveHighlights = Boolean(highlightedChunkIds && highlightedChunkIds.size > 0);

            return (
              <button
                key={node.id}
                data-testid={`strata-node-${node.id}`}
                onClick={() => onSelectNode?.(node.id)}
                className={`min-h-[24px] text-[10px] font-mono px-2 py-1 rounded border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-accent-solid text-on-solid border-accent-solid font-bold'
                    : isHighlighted
                    ? 'border-accent bg-accent-tint text-accent font-semibold ring-1 ring-accent-border'
                    : hasActiveHighlights
                    ? 'border-subtle text-ink-muted bg-canvas opacity-65 hover:opacity-100 hover:text-ink'
                    : 'border-subtle text-ink-secondary bg-canvas hover:border-accent-border'
                }`}
              >
                {node.identifier}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid="strata-canvas"
      className={`@container relative w-full h-full overflow-hidden bg-canvas select-none ${className}`}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className="w-full h-full block outline-none"
      />

      {/* Floating View, Granularity, Projection & Edge Controls HUD (single-row + View popover) */}
      <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-end gap-1.5 z-10 pointer-events-none">
        {/* Modules | Symbols Granularity Switcher */}
        <div
          role="group"
          aria-label="3D granularity"
          className="inline-flex items-center rounded border border-strong bg-panel/95 p-0.5 text-[10px] @[520px]:text-[11px] font-mono shadow-sm backdrop-blur-xs pointer-events-auto shrink-0"
        >
          {(
            [
              { id: 'modules', label: 'Files' },
              { id: 'symbols', label: 'Classes & Funcs' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`strata-granularity-${opt.id}`}
              onClick={() => {
                setGranularity(opt.id);
                setHoveredPayload(null);
                setHoveredId(null);
              }}
              aria-pressed={granularity === opt.id}
              className={`min-h-[24px] px-2 rounded transition-colors cursor-pointer whitespace-nowrap ${
                granularity === opt.id
                  ? 'bg-accent-tint text-accent font-semibold'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title={
                opt.id === 'modules'
                  ? 'Show one architectural tower per file/module (recommended macro view)'
                  : 'Show individual Class monoliths and Function pillars'
              }
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* 3D Perspective | Iso Orthographic Switcher */}
        <div
          role="group"
          aria-label="Camera projection"
          className="inline-flex items-center rounded border border-strong bg-panel/95 p-0.5 text-[10px] @[520px]:text-[11px] font-mono shadow-sm backdrop-blur-xs pointer-events-auto shrink-0"
        >
          <button
            type="button"
            data-testid="strata-projection-3d"
            onClick={() => setProjection('perspective')}
            aria-pressed={projection === 'perspective'}
            className={`min-h-[24px] px-2 rounded transition-colors cursor-pointer whitespace-nowrap ${
              projection === 'perspective'
                ? 'bg-accent-tint text-accent font-semibold'
                : 'text-ink-muted hover:text-ink'
            }`}
            title="Perspective 3D depth camera"
          >
            3D
          </button>
          <button
            type="button"
            data-testid="strata-projection-iso"
            onClick={() => setProjection('ortho')}
            aria-pressed={projection === 'ortho'}
            className={`min-h-[24px] px-2 rounded transition-colors cursor-pointer whitespace-nowrap ${
              projection === 'ortho'
                ? 'bg-accent-tint text-accent font-semibold'
                : 'text-ink-muted hover:text-ink'
            }`}
            title="Orthographic Isometric camera (zero perspective distortion for accurate height comparison)"
          >
            Iso
          </button>
        </div>

        {/* Secondary Display Options Popover */}
        <div className="relative pointer-events-auto shrink-0">
          <button
            type="button"
            data-testid="strata-view-options-btn"
            aria-expanded={isViewMenuOpen}
            aria-haspopup="true"
            onClick={() => setIsViewMenuOpen((prev) => !prev)}
            className={`min-h-[26px] px-2.5 text-[10px] @[520px]:text-[11px] font-mono rounded border transition-colors cursor-pointer shadow-sm whitespace-nowrap ${
              isViewMenuOpen
                ? 'border-accent-border bg-accent-tint text-accent'
                : 'border-strong bg-panel/95 text-ink-secondary hover:text-ink'
            }`}
          >
            View ▾
          </button>
          {isViewMenuOpen && (
            <div
              data-testid="strata-view-options-popover"
              className="absolute right-0 mt-1.5 w-52 rounded-xl border border-strong bg-panel/98 p-2.5 shadow-xl backdrop-blur-md space-y-2.5 text-[11px] font-mono z-30"
            >
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-ink-muted">Connections</div>
                <div role="group" aria-label="Edge visibility mode" className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'focused', label: 'Focused' },
                      { id: 'cross-tier', label: 'Layers' },
                      { id: 'all', label: 'All' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`strata-edge-mode-${opt.id}`}
                      onClick={() => setEdgeMode(opt.id)}
                      aria-pressed={edgeMode === opt.id}
                      className={`py-1 px-1.5 rounded border text-[10px] transition-colors cursor-pointer ${
                        edgeMode === opt.id
                          ? 'border-accent-border bg-accent-tint text-accent font-semibold'
                          : 'border-subtle bg-canvas text-ink-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-subtle">
                <button
                  type="button"
                  data-testid="strata-toggle-labels-btn"
                  onClick={() => {
                    setShowLandmarks((prev) => !prev);
                    markDirty();
                  }}
                  aria-pressed={showLandmarks}
                  className={`flex-1 py-1 px-2 text-[10px] rounded border transition-colors cursor-pointer ${
                    showLandmarks
                      ? 'border-accent-border bg-accent-tint text-accent'
                      : 'border-subtle bg-canvas text-ink-muted hover:text-ink'
                  }`}
                >
                  Labels
                </button>
                <button
                  type="button"
                  data-testid="strata-toggle-dim-btn"
                  onClick={() => {
                    setDimUnfocused((prev) => !prev);
                    markDirty();
                  }}
                  aria-pressed={dimUnfocused}
                  className={`flex-1 py-1 px-2 text-[10px] rounded border transition-colors cursor-pointer ${
                    dimUnfocused
                      ? 'border-accent-border bg-accent-tint text-accent'
                      : 'border-subtle bg-canvas text-ink-muted hover:text-ink'
                  }`}
                >
                  Focus Dim
                </button>
                <button
                  type="button"
                  data-testid="strata-toggle-eco-btn"
                  onClick={() => setEcoMode((prev) => !prev)}
                  aria-pressed={ecoMode}
                  className={`py-1 px-2 text-[10px] rounded border transition-colors cursor-pointer ${
                    ecoMode
                      ? 'border-ok-border bg-ok-tint text-ok'
                      : 'border-subtle bg-canvas text-ink-muted hover:text-ink'
                  }`}
                >
                  Eco
                </button>
              </div>
            </div>
          )}
        </div>

        {hasFocusableNodes && (
          <button
            type="button"
            data-testid="strata-focus-cited-btn"
            onClick={handleFocusCited}
            className="min-h-[26px] px-2.5 text-[10px] @[520px]:text-xs font-mono font-semibold rounded border border-accent-solid bg-accent-solid text-on-solid hover:bg-accent-solid-hover transition-colors cursor-pointer shadow-sm pointer-events-auto whitespace-nowrap emil-press shrink-0"
          >
            Focus Cited
          </button>
        )}
        <button
          type="button"
          onClick={handleResetCamera}
          className="min-h-[26px] px-2.5 text-[10px] @[520px]:text-xs font-mono font-medium rounded border border-strong bg-panel/95 text-ink hover:border-accent-border hover:text-accent transition-colors cursor-pointer shadow-sm pointer-events-auto whitespace-nowrap emil-press shrink-0"
        >
          Reset View
        </button>
      </div>

      {/* Resting 3D Spatial Landmarks */}
      {showLandmarks && landmarkTargets.length > 0 && (
        <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden">
          {landmarkTargets.map((lm) => {
            const tierNumMatch = lm.kind === 'tier' ? Number(lm.id.replace('tier-badge-', '')) : -1;
            const resolvedTierColor =
              lm.kind === 'tier' && lm.color
                ? isLightTheme
                  ? LIGHT_TIER_TEXT_COLORS[tierNumMatch] ?? lm.color
                  : lm.color
                : undefined;
            return (
              <div
                key={lm.id}
                ref={(el) => {
                  if (el) landmarkElRefs.current.set(lm.id, el);
                  else landmarkElRefs.current.delete(lm.id);
                }}
                style={{
                  left: 0,
                  top: 0,
                  opacity: 0,
                  borderColor: resolvedTierColor ? `${resolvedTierColor}66` : undefined,
                  color: resolvedTierColor,
                }}
                className={`absolute px-1.5 py-0.5 rounded font-mono whitespace-nowrap ${
                  lm.kind === 'tier'
                    ? 'text-[10px] font-bold bg-panel/95 border tracking-wide shadow-sm'
                    : 'text-[9px] text-ink-secondary bg-panel/90 border border-subtle'
                }`}
              >
                <span>{lm.text}</span>
                {lm.subtext && <span className="ml-1 text-ink-muted font-normal">({lm.subtext})</span>}
              </div>
            );
          })}
        </div>
      )}

      {/* Projected Floating 2D Label Pins */}
      {pinnedLabels.length > 0 && (
        <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden">
          {pinnedLabels.map((lbl) => (
            <button
              key={lbl.id}
              ref={(el) => {
                if (el) labelElRefs.current.set(lbl.id, el);
                else labelElRefs.current.delete(lbl.id);
              }}
              type="button"
              data-testid={`strata-floating-label-${lbl.id}`}
              onClick={() => onSelectNode?.(lbl.clickId)}
              style={{ left: 0, top: 0, opacity: 0 }}
              className={`absolute pointer-events-auto min-h-[24px] px-2 py-0.5 rounded text-[10px] font-mono whitespace-nowrap shadow-md transition-colors cursor-pointer ${
                lbl.isSelected
                  ? 'bg-accent-solid text-on-solid font-bold border border-accent-solid'
                  : 'bg-panel/95 text-accent border border-accent-border hover:bg-accent-solid hover:text-on-solid'
              }`}
            >
              {lbl.label}
            </button>
          ))}
        </div>
      )}

      {/* Interactive Architectural Tier & Geometry Legend */}
      <div className="absolute bottom-2.5 left-2.5 max-w-[calc(100%-20px)] flex flex-col gap-1 p-2 @[520px]:p-2.5 rounded bg-panel/95 border border-subtle backdrop-blur-sm z-10 pointer-events-auto text-xs font-mono">
        <div className="flex items-center justify-between gap-2 mb-0.5">
          <span className="text-[10px] uppercase tracking-wider text-accent font-semibold">
            Architecture Layers
          </span>
          {isolatedTier !== null && (
            <button
              type="button"
              data-testid="strata-clear-tier-filter-btn"
              onClick={() => setIsolatedTier(null)}
              className="text-[10px] text-accent hover:text-accent-strong underline cursor-pointer"
            >
              All Layers
            </button>
          )}
        </div>
        {[3, 2, 1, 0].map((tierNum) => {
          const tier = graphData.tiers.find((t) => t.tier === tierNum);
          if (!tier) return null;
          const isIsolated = isolatedTier === tierNum;
          const isDimmed = isolatedTier !== null && !isIsolated;
          const tierTextColor = isLightTheme ? LIGHT_TIER_TEXT_COLORS[tier.tier] ?? tier.color : tier.color;
          const count = granularity === 'modules' ? (tier.moduleCount ?? 0) : tier.nodeCount;
          return (
            <button
              key={tierNum}
              type="button"
              data-testid={`strata-tier-filter-${tierNum}`}
              onClick={() => handleToggleTierIsolation(tierNum)}
              aria-pressed={isIsolated}
              className={`min-h-[24px] flex items-center gap-1.5 @[480px]:gap-2 text-[10px] @[480px]:text-[11px] rounded px-1.5 py-0.5 -mx-1 transition-colors cursor-pointer text-left ${
                isIsolated
                  ? 'bg-accent-tint text-ink ring-1 ring-accent-border'
                  : isDimmed
                  ? 'text-ink-muted hover:text-ink'
                  : 'text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-sm inline-block shrink-0" style={{ backgroundColor: tierTextColor }} />
              <span className="font-semibold shrink-0" style={{ color: tierTextColor }}>
                L{tier.tier}:
              </span>
              <span className="truncate max-w-[120px] @[480px]:max-w-[175px]">{tier.name}</span>
              <span className="text-[10px] text-ink-muted ml-auto shrink-0 tabular-nums">({count})</span>
            </button>
          );
        })}
        <div className="hidden @[400px]:flex mt-1 pt-1 border-t border-subtle items-center justify-between gap-3 text-[9px] text-ink-muted">
          <span>{granularity === 'modules' ? 'Tower: File' : 'Square: Class · Hex: Func'}</span>
          <span>Height: Lines · Width: Links</span>
        </div>
      </div>

      {/* Hover Tooltip */}
      {hoveredPayload && (
        <div
          ref={hoverTooltipRef}
          className="absolute left-0 top-0 z-20 pointer-events-none p-2.5 rounded bg-panel/95 border border-accent-border studio-shadow-elevated text-xs font-mono text-ink max-w-[min(20rem,calc(100%-16px))]"
          style={{
            transform: `translate3d(${hoverScreenPosRef.current.x}px, ${hoverScreenPosRef.current.y}px, 0)`,
          }}
        >
          <div className="flex items-center gap-1.5 mb-1">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{
                backgroundColor: isLightTheme
                  ? LIGHT_TIER_TEXT_COLORS[hoveredPayload.tier] ?? hoveredPayload.color
                  : hoveredPayload.color,
              }}
            />
            <span className="font-bold text-accent truncate">{hoveredPayload.title}</span>
          </div>
          <div className="text-[10px] text-ink-secondary truncate">{hoveredPayload.subtitle}</div>
          <div className="mt-1 flex items-center justify-between gap-3 text-[10px] text-ink-muted border-t border-subtle pt-1 tabular-nums">
            <span>{hoveredPayload.metaLeft}</span>
            <span>{hoveredPayload.metaRight}</span>
          </div>
        </div>
      )}

      {/* Navigation Gesture Hint */}
      <div
        data-testid="strata-gesture-hint"
        className="absolute bottom-2.5 right-2.5 px-2 py-1 rounded bg-panel/90 border border-subtle text-[10px] font-mono text-ink-muted pointer-events-none select-none hidden @[640px]:block backdrop-blur-xs"
      >
        Left-drag: Orbit · Right-drag: Pan · Scroll: Zoom
      </div>

      {/* WebGL Context Lost Overlay */}
      {isContextLost && (
        <div
          data-testid="strata-context-lost-overlay"
          className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-canvas/90 text-center p-4 font-mono select-none"
        >
          <span className="text-warn text-sm font-semibold mb-1">GPU Context Suspended</span>
          <span className="text-ink-secondary text-xs max-w-sm mb-3">
            The browser reclaimed WebGL resources. Restoring scene...
          </span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3 py-1.5 rounded bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs transition-colors cursor-pointer"
          >
            Reload View
          </button>
        </div>
      )}
    </div>
  );
});
