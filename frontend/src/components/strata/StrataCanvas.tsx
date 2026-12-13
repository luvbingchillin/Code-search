import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  StrataGraphData,
  StrataModuleCluster,
  StrataNode,
  STRATA_TIER_COLORS,
} from '../../services/strata/strataLayout';
import {
  createClassMonolithGeometry,
  createFunctionPillarGeometry,
  extractLocalOutlineSegments,
} from './strataGeometry';

export type StrataEdgeMode = 'focused' | 'cross-tier' | 'all';

export interface StrataCanvasProps {
  graphData: StrataGraphData;
  highlightedChunkIds?: Set<string>;
  selectedChunkId?: string | null;
  onSelectNode?: (chunkId: string) => void;
  focusTargetId?: string | null;
  focusNonce?: number;
  className?: string;
  showTierPlanes?: boolean;
}

/**
 * Checks if WebGL is available in the current environment.
 * Gracefully returns false in JSDOM / headless CI test environments.
 */
export function isWebGLAvailable(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof process !== 'undefined' && (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl') || canvas.getContext('experimental-webgl') || canvas.getContext('webgl2'))
    );
  } catch {
    return false;
  }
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

const PROJ_VEC = new THREE.Vector3();
const COLOR_DIM_TARGET_DARK = new THREE.Color('#475569');
const COLOR_DIM_TARGET_LIGHT = new THREE.Color('#cbd5e1');
const COLOR_WHITE = new THREE.Color('#ffffff');
const COLOR_SOFT_WHITE = new THREE.Color('#f8fafc');
const COLOR_SLATE_INK = new THREE.Color('#0f172a');
const COLOR_OUTLINE_MUTED = new THREE.Color('#94a3b8');

// High-contrast WCAG AA+ Light Mode tier hues matching STRATA_TIER_COLORS 1:1
// (T0: Indigo, T1: Violet, T2: Amber, T3: Emerald)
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

function computeBuildingDimensions(
  node: StrataNode,
  isSelected: boolean,
  isHighlighted: boolean,
  isOneHopNeighbor: boolean
): { widthScale: number; heightScale: number } {
  const isClass = node.astNodeType === 'ClassDef';
  const baseHeight = isClass
    ? Math.max(2.4, (node.heightScale ?? 1.5) * 1.75)
    : Math.max(1.3, (node.heightScale ?? 1.1) * 1.45);
  const baseWidth = isClass ? (node.footprintScale ?? 1.0) * 1.08 : (node.footprintScale ?? 1.0);

  const widthBoost = isSelected ? 1.24 : isHighlighted ? 1.12 : isOneHopNeighbor ? 1.06 : 1.0;
  const heightBoost = isSelected ? 1.18 : isHighlighted ? 1.08 : isOneHopNeighbor ? 1.04 : 1.0;

  return {
    widthScale: baseWidth * widthBoost,
    heightScale: baseHeight * heightBoost,
  };
}

export const StrataCanvas: React.FC<StrataCanvasProps> = React.memo(({
  graphData,
  highlightedChunkIds,
  selectedChunkId,
  onSelectNode,
  focusTargetId,
  focusNonce,
  className = '',
  showTierPlanes = true,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [hasWebGL, setHasWebGL] = useState<boolean>(() => isWebGLAvailable());
  const [isLightTheme, setIsLightTheme] = useState<boolean>(() => readIsLightTheme());
  const [isContextLost, setIsContextLost] = useState<boolean>(false);
  const [hoveredNode, setHoveredNode] = useState<StrataNode | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [landmarkTargets, setLandmarkTargets] = useState<LandmarkTarget[]>([]);

  // Interactive visual controls
  const [edgeMode, setEdgeMode] = useState<StrataEdgeMode>('focused');
  const [showLandmarks, setShowLandmarks] = useState<boolean>(true);
  const [dimUnfocused, setDimUnfocused] = useState<boolean>(true);
  const [isolatedTier, setIsolatedTier] = useState<number | null>(null);
  const [ecoMode, setEcoMode] = useState<boolean>(detectDefaultEcoMode);

  // Refs for latest projection inputs without re-creating markDirty (0 React re-renders during orbit)
  const labelTargetsRef = useRef<StrataNode[]>([]);
  const landmarkTargetsRef = useRef<LandmarkTarget[]>([]);
  const showLandmarksRef = useRef<boolean>(showLandmarks);
  showLandmarksRef.current = showLandmarks;
  const selectedIdRef = useRef<string | null | undefined>(selectedChunkId);
  selectedIdRef.current = selectedChunkId;
  const ecoModeRef = useRef<boolean>(ecoMode);
  ecoModeRef.current = ecoMode;
  const nodeHeightMapRef = useRef<Map<string, number>>(new Map());
  const labelElRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const landmarkElRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const hoverTooltipRef = useRef<HTMLDivElement | null>(null);
  const hoverScreenPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const canvasRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const isDraggingRef = useRef<boolean>(false);
  const hoverRafRef = useRef<number | null>(null);
  const latestPointerRef = useRef<{ clientX: number; clientY: number } | null>(null);

  // References for Three.js engine objects
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const classInstancedMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const funcInstancedMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const nodeEdgesLineRef = useRef<THREE.LineSegments | null>(null);
  const classOutlineLocalRef = useRef<Float32Array>(new Float32Array(0));
  const funcOutlineLocalRef = useRef<Float32Array>(new Float32Array(0));
  const maxOutlineSegmentsRef = useRef<number>(0);
  const edgesLineRef = useRef<THREE.LineSegments | null>(null);
  const maxEdgeSegmentsRef = useRef<number>(0);
  const tierHelpersRef = useRef<THREE.Group | null>(null);

  // Demand-driven dirty-flag render loop state
  const isDirtyRef = useRef<boolean>(true);
  const rafIdRef = useRef<number | null>(null);
  const cameraTransitionRef = useRef<{
    startTime: number;
    durationMs: number;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
  } | null>(null);

  // Split nodes cleanly into ClassDef architectural towers vs Function/Method hexagonal pillars
  const { classNodes, funcNodes, classIndexById, funcIndexById } = useMemo(() => {
    const classes: StrataNode[] = [];
    const funcs: StrataNode[] = [];
    const cMap = new Map<string, number>();
    const fMap = new Map<string, number>();

    for (const node of graphData.nodes) {
      if (node.astNodeType === 'ClassDef') {
        cMap.set(node.id, classes.length);
        classes.push(node);
      } else {
        fMap.set(node.id, funcs.length);
        funcs.push(node);
      }
    }

    return { classNodes: classes, funcNodes: funcs, classIndexById: cMap, funcIndexById: fMap };
  }, [graphData.nodes]);

  const classNodesRef = useRef<StrataNode[]>(classNodes);
  classNodesRef.current = classNodes;
  const funcNodesRef = useRef<StrataNode[]>(funcNodes);
  funcNodesRef.current = funcNodes;

  // Pre-index nodes and edges once per graph update for O(degree) focused edge lookups
  const { nodeLookup, edgeAdjacency } = useMemo(() => {
    const nMap = new Map<string, StrataNode>();
    for (const node of graphData.nodes) {
      nMap.set(node.id, node);
    }
    const adj = new Map<string, number[]>();
    graphData.edges.forEach((edge, idx) => {
      let sList = adj.get(edge.source);
      if (!sList) {
        sList = [];
        adj.set(edge.source, sList);
      }
      sList.push(idx);
      if (edge.target !== edge.source) {
        let tList = adj.get(edge.target);
        if (!tList) {
          tList = [];
          adj.set(edge.target, tList);
        }
        tList.push(idx);
      }
    });
    return { nodeLookup: nMap, edgeAdjacency: adj };
  }, [graphData.nodes, graphData.edges]);

  // Pinned label pins (max 12) kept static in React state; 3D->2D coordinates update via DOM transform
  const pinnedLabels = useMemo(() => {
    const list: StrataNode[] = [];
    for (const node of graphData.nodes) {
      if (selectedChunkId === node.id || highlightedChunkIds?.has(node.id)) {
        list.push(node);
        if (list.length >= 12) break;
      }
    }
    return list;
  }, [graphData.nodes, selectedChunkId, highlightedChunkIds]);

  labelTargetsRef.current = pinnedLabels;

  // Build resting landmark anchors (Tier floor badges + Top module island labels)
  useEffect(() => {
    const targets: LandmarkTarget[] = [];
    if (!showLandmarks) {
      landmarkTargetsRef.current = [];
      setLandmarkTargets([]);
      return;
    }

    for (const tier of graphData.tiers) {
      if (tier.nodeCount === 0) continue;
      if (isolatedTier !== null && isolatedTier !== tier.tier) continue;
      const discR = tier.discRadius ?? 38;
      targets.push({
        id: `tier-badge-${tier.tier}`,
        text: `T${tier.tier} · ${tier.name.split(' ')[0]}`,
        subtext: `${tier.nodeCount}`,
        kind: 'tier',
        color: tier.color,
        wx: -(discR + 2),
        wy: tier.yPosition + 1.0,
        wz: 0,
      });
    }

    const moduleClusters: Array<StrataModuleCluster & { tierColor: string; yPos: number }> = [];
    for (const tier of graphData.tiers) {
      if (isolatedTier !== null && isolatedTier !== tier.tier) continue;
      for (const cluster of tier.clusters ?? []) {
        if (cluster.nodeCount >= 2) {
          moduleClusters.push({
            ...cluster,
            tierColor: tier.color,
            yPos: tier.yPosition,
          });
        }
      }
    }
    moduleClusters.sort((a, b) => b.nodeCount - a.nodeCount);
    for (let i = 0; i < Math.min(8, moduleClusters.length); i++) {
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

    landmarkTargetsRef.current = targets;
    setLandmarkTargets(targets);
  }, [graphData.tiers, isolatedTier, showLandmarks]);

  /**
   * Schedules a render frame if marked dirty.
   * Runs at 0 FPS when idle to maximize battery and edge GPU efficiency.
   */
  const markDirty = useCallback(() => {
    isDirtyRef.current = true;
    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;

        if (rendererRef.current && sceneRef.current && cameraRef.current) {
          let isTransitioning = false;
          const transition = cameraTransitionRef.current;
          if (transition && controlsRef.current) {
            const elapsed = performance.now() - transition.startTime;
            const rawT = transition.durationMs <= 0 ? 1 : Math.min(1, elapsed / transition.durationMs);
            const easedT = 1 - Math.pow(1 - rawT, 3);
            controlsRef.current.target.lerpVectors(transition.startTarget, transition.endTarget, easedT);
            cameraRef.current.position.lerpVectors(transition.startPos, transition.endPos, easedT);
            isDirtyRef.current = true;
            if (rawT >= 1) {
              cameraTransitionRef.current = null;
            } else {
              isTransitioning = true;
            }
          }

          let stillMoving = false;
          if (controlsRef.current) {
            stillMoving = controlsRef.current.update();
          }

          if (isDirtyRef.current || stillMoving || isTransitioning) {
            rendererRef.current.render(sceneRef.current, cameraRef.current);
            isDirtyRef.current = false;

            const container = containerRef.current;
            if (container) {
              const w = container.clientWidth || 800;
              const h = container.clientHeight || 600;

              // 1. Project active/selected node pins directly onto DOM transforms (0 React re-renders)
              const targets = labelTargetsRef.current;
              for (let i = 0; i < targets.length; i++) {
                const node = targets[i];
                const el = labelElRefs.current.get(node.id);
                if (!el) continue;
                const topOffset = (nodeHeightMapRef.current.get(node.id) ?? 2.2) + 0.9;
                PROJ_VEC.set(node.x, node.y + topOffset, node.z);
                PROJ_VEC.project(cameraRef.current);
                if (PROJ_VEC.z >= -1 && PROJ_VEC.z <= 1) {
                  const sx = Math.round((PROJ_VEC.x * 0.5 + 0.5) * w);
                  const sy = Math.round((-PROJ_VEC.y * 0.5 + 0.5) * h);
                  if (sx >= 16 && sx <= w - 16 && sy >= 16 && sy <= h - 16) {
                    el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
                    el.style.opacity = '1';
                    el.style.pointerEvents = 'auto';
                    continue;
                  }
                }
                el.style.opacity = '0';
                el.style.pointerEvents = 'none';
              }

              // 2. Project resting Tier Floor & Module Island landmarks directly onto DOM transforms
              const landmarks = landmarkTargetsRef.current;
              if (showLandmarksRef.current && landmarks.length > 0) {
                for (let i = 0; i < landmarks.length; i++) {
                  const lm = landmarks[i];
                  const el = landmarkElRefs.current.get(lm.id);
                  if (!el) continue;
                  PROJ_VEC.set(lm.wx, lm.wy, lm.wz);
                  PROJ_VEC.project(cameraRef.current);
                  if (PROJ_VEC.z >= -1 && PROJ_VEC.z <= 1) {
                    const sx = Math.round((PROJ_VEC.x * 0.5 + 0.5) * w);
                    const sy = Math.round((-PROJ_VEC.y * 0.5 + 0.5) * h);
                    if (sx >= 24 && sx <= w - 24 && sy >= 24 && sy <= h - 24) {
                      el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%)`;
                      el.style.opacity = '1';
                      continue;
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

  // 1. Initialize Three.js scene, camera, renderer, lights, and controls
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

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.5, 3000);
    camera.position.set(115, 132, 155);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = 850;
    controls.minDistance = 14;
    controls.target.set(0, 45, 0);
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

    // 3-point architectural studio lighting for crisp 3-value face separation
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.28);
    scene.add(ambientLight);

    const hemiLight = new THREE.HemisphereLight(0xe2e8f0, 0x0b1120, 0.58);
    scene.add(hemiLight);

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 1.65);
    dirLight1.position.set(75, 150, 85);
    scene.add(dirLight1);

    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.62);
    rimLight.position.set(-85, 45, -75);
    scene.add(rimLight);

    const tierGroup = new THREE.Group();
    scene.add(tierGroup);
    tierHelpersRef.current = tierGroup;

    const resizeObserver = new ResizeObserver((entries) => {
      canvasRectRef.current = null;
      for (const entry of entries) {
        const { width: newWidth, height: newHeight } = entry.contentRect;
        if (newWidth > 0 && newHeight > 0) {
          camera.aspect = newWidth / newHeight;
          camera.updateProjectionMatrix();
          renderer.setSize(newWidth, newHeight, false);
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
      setIsContextLost(true);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };

    const handleContextRestored = () => {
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
      renderer.dispose();
      scene.clear();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
    };
  }, [hasWebGL, markDirty]);

  // Apply adaptive DPR / outline visibility immediately when Eco Mode toggles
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

  // Snap newly mounted label/landmark DOM overlays onto projected 2D coordinates
  useEffect(() => {
    if (hasWebGL) {
      markDirty();
    }
  }, [hasWebGL, pinnedLabels, landmarkTargets, markDirty]);

  // 2. Build Fitted Tier Reference Discs & File/Module Island Baseplates
  useEffect(() => {
    if (!hasWebGL || !sceneRef.current || !tierHelpersRef.current) return;
    const tierGroup = tierHelpersRef.current;

    // Dispose prior child geometries/materials cleanly
    tierGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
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
      const tierRadius = tier.discRadius ?? 38;
      const tierColor = new THREE.Color(tier.color || STRATA_TIER_COLORS[tier.tier]);

      // Subtle fitted floor disc
      const discGeom = new THREE.CircleGeometry(tierRadius, 56);
      discGeom.rotateX(-Math.PI / 2);
      const discMat = new THREE.MeshBasicMaterial({
        color: tierColor,
        transparent: true,
        opacity: isDimmedByFilter ? 0.012 : isFocusedTier ? 0.075 : 0.035,
        depthWrite: false,
      });
      const discMesh = new THREE.Mesh(discGeom, discMat);
      discMesh.position.set(0, tier.yPosition - 0.15, 0);
      tierGroup.add(discMesh);

      // Crisp architectural floor perimeter ring
      const ringGeom = new THREE.RingGeometry(Math.max(0.5, tierRadius - 0.35), tierRadius, 64);
      ringGeom.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: tierColor,
        transparent: true,
        opacity: isDimmedByFilter ? 0.08 : isFocusedTier ? 0.5 : 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(ringGeom, ringMat);
      ringMesh.position.set(0, tier.yPosition - 0.1, 0);
      tierGroup.add(ringMesh);

      // File / Module Island pads on the floor disc (theme-aware contrast)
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

        const borderGeom = new THREE.RingGeometry(Math.max(0.2, cluster.radius - 0.24), cluster.radius, 36);
        borderGeom.rotateX(-Math.PI / 2);
        const borderMat = new THREE.MeshBasicMaterial({
          color: isFocusedTier ? tierColor : new THREE.Color(isLightTheme ? '#94a3b8' : '#334155'),
          transparent: true,
          opacity: isDimmedByFilter ? 0.12 : 0.65,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const borderMesh = new THREE.Mesh(borderGeom, borderMat);
        borderMesh.position.set(cluster.centerX, tier.yPosition - 0.04, cluster.centerZ);
        tierGroup.add(borderMesh);
      }
    }

    markDirty();
  }, [hasWebGL, graphData.tiers, isolatedTier, showTierPlanes, isLightTheme, markDirty]);

  // 3. Build Dual Semantic Stepped InstancedMeshes, Outline Cage & Curved Edge Pool
  useEffect(() => {
    if (!hasWebGL || !sceneRef.current) return;
    const scene = sceneRef.current;

    if (classInstancedMeshRef.current) {
      scene.remove(classInstancedMeshRef.current);
      classInstancedMeshRef.current.geometry.dispose();
      (classInstancedMeshRef.current.material as THREE.Material).dispose();
      classInstancedMeshRef.current = null;
    }
    if (funcInstancedMeshRef.current) {
      scene.remove(funcInstancedMeshRef.current);
      funcInstancedMeshRef.current.geometry.dispose();
      (funcInstancedMeshRef.current.material as THREE.Material).dispose();
      funcInstancedMeshRef.current = null;
    }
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

    classOutlineLocalRef.current = new Float32Array(0);
    funcOutlineLocalRef.current = new Float32Array(0);

    if (classNodes.length > 0) {
      // Classes: 3-part stepped square architectural monoliths (y ∈ [0, 1])
      const classGeom = createClassMonolithGeometry();
      classOutlineLocalRef.current = extractLocalOutlineSegments(classGeom, 24);
      const classMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.42,
        metalness: 0.04,
        flatShading: true,
      });
      const classMesh = new THREE.InstancedMesh(classGeom, classMat, classNodes.length);
      scene.add(classMesh);
      classInstancedMeshRef.current = classMesh;
    }

    if (funcNodes.length > 0) {
      // Functions / Methods: 3-part stepped hexagonal columns (y ∈ [0, 1])
      const funcGeom = createFunctionPillarGeometry();
      funcOutlineLocalRef.current = extractLocalOutlineSegments(funcGeom, 24);
      const funcMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.44,
        metalness: 0.04,
        flatShading: true,
      });
      const funcMesh = new THREE.InstancedMesh(funcGeom, funcMat, funcNodes.length);
      scene.add(funcMesh);
      funcInstancedMeshRef.current = funcMesh;
    }

    // Batched CAD wireframe outlines across all blocks for sharp figure separation
    const classSegsPerNode = classOutlineLocalRef.current.length / 6;
    const funcSegsPerNode = funcOutlineLocalRef.current.length / 6;
    const totalOutlineSegs =
      classNodes.length * classSegsPerNode + funcNodes.length * funcSegsPerNode;
    maxOutlineSegmentsRef.current = totalOutlineSegs;

    if (totalOutlineSegs > 0) {
      const outlinePositions = new Float32Array(totalOutlineSegs * 2 * 3);
      const outlineColors = new Float32Array(totalOutlineSegs * 2 * 3);
      const outlineGeom = new THREE.BufferGeometry();
      const outPosAttr = new THREE.BufferAttribute(outlinePositions, 3);
      const outColAttr = new THREE.BufferAttribute(outlineColors, 3);
      outPosAttr.setUsage(THREE.DynamicDrawUsage);
      outColAttr.setUsage(THREE.DynamicDrawUsage);
      outlineGeom.setAttribute('position', outPosAttr);
      outlineGeom.setAttribute('color', outColAttr);
      outlineGeom.setDrawRange(0, 0);

      const outlineMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const outlineLines = new THREE.LineSegments(outlineGeom, outlineMat);
      outlineLines.frustumCulled = false;
      outlineLines.visible = !ecoModeRef.current;
      scene.add(outlineLines);
      nodeEdgesLineRef.current = outlineLines;
    }

    // Preallocate LineSegments geometry for multi-segment curved arcs
    let totalSegments = 0;
    for (const edge of graphData.edges) {
      totalSegments += Math.max(1, (edge.points?.length ?? 2) - 1);
    }
    maxEdgeSegmentsRef.current = totalSegments;

    if (totalSegments > 0) {
      const positions = new Float32Array(totalSegments * 2 * 3);
      const colors = new Float32Array(totalSegments * 2 * 3);
      const edgeGeometry = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      const colAttr = new THREE.BufferAttribute(colors, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      colAttr.setUsage(THREE.DynamicDrawUsage);
      edgeGeometry.setAttribute('position', posAttr);
      edgeGeometry.setAttribute('color', colAttr);
      edgeGeometry.setDrawRange(0, 0);

      const edgeMaterial = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });

      const edgesLine = new THREE.LineSegments(edgeGeometry, edgeMaterial);
      edgesLine.frustumCulled = false;
      scene.add(edgesLine);
      edgesLineRef.current = edgesLine;
    }

    markDirty();
  }, [hasWebGL, classNodes, funcNodes, graphData.edges, markDirty]);

  // 4. Dynamic Building Heights, 1-Hop Illumination & Curved Directional Edge Filtering
  useEffect(() => {
    if (!hasWebGL) return;

    const focusNodeId = selectedChunkId || hoveredNodeId || null;
    const callerNeighborIds = new Set<string>();
    const calleeNeighborIds = new Set<string>();

    if (focusNodeId) {
      const adjIndices = edgeAdjacency.get(focusNodeId);
      if (adjIndices) {
        for (let idx = 0; idx < adjIndices.length; idx++) {
          const edge = graphData.edges[adjIndices[idx]];
          if (edge.target === focusNodeId) callerNeighborIds.add(edge.source);
          if (edge.source === focusNodeId) calleeNeighborIds.add(edge.target);
        }
      }
    }

    const hasHighlights = Boolean(highlightedChunkIds && highlightedChunkIds.size > 0);
    const hasSelection = Boolean(selectedChunkId);
    const hasFilterContext = hasHighlights || hasSelection || Boolean(hoveredNodeId);

    const dummy = new THREE.Object3D();
    const tempColor = new THREE.Color();
    const outlineColor = new THREE.Color();
    const nextHeightMap = new Map<string, number>();

    const drawOutlines = !ecoMode;
    const outPosAttr = nodeEdgesLineRef.current
      ? (nodeEdgesLineRef.current.geometry.getAttribute('position') as THREE.BufferAttribute)
      : null;
    const outColAttr = nodeEdgesLineRef.current
      ? (nodeEdgesLineRef.current.geometry.getAttribute('color') as THREE.BufferAttribute)
      : null;
    const outPosArr = drawOutlines && outPosAttr ? (outPosAttr.array as Float32Array) : null;
    const outColArr = drawOutlines && outColAttr ? (outColAttr.array as Float32Array) : null;
    let outlineSegCursor = 0;
    const maxOutlineSegs = maxOutlineSegmentsRef.current;

    const updateBatch = (
      nodes: StrataNode[],
      mesh: THREE.InstancedMesh | null,
      localOutline: Float32Array
    ) => {
      if (!mesh) return;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const isSelected = selectedChunkId === node.id;
        const isHovered = hoveredNodeId === node.id;
        const isHighlighted = highlightedChunkIds?.has(node.id) ?? false;
        const isOneHop = callerNeighborIds.has(node.id) || calleeNeighborIds.has(node.id);
        const matchesTier = isolatedTier === null || node.tier === isolatedTier;
        const tierHex = node.color || STRATA_TIER_COLORS[node.tier] || '#818cf8';

        const { widthScale, heightScale } = computeBuildingDimensions(
          node,
          isSelected || isHovered,
          isHighlighted,
          isOneHop
        );
        const finalH = matchesTier ? heightScale : Math.max(0.45, heightScale * 0.45);
        const finalW = matchesTier ? widthScale : widthScale * 0.72;
        nextHeightMap.set(node.id, finalH);

        // Stepped monoliths & pillars have y ∈ [0, 1], so node.y sits flush on the tier disc
        dummy.position.set(node.x, node.y, node.z);
        dummy.scale.set(finalW, finalH, finalW);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);

        if (!matchesTier && !isSelected && !isHighlighted) {
          tempColor.set(isLightTheme ? '#cbd5e1' : '#1e293b');
          outlineColor.set(isLightTheme ? '#94a3b8' : '#334155');
        } else if (isSelected) {
          tempColor.set(isLightTheme ? '#0f172a' : '#ffffff');
          outlineColor.set(isLightTheme ? '#0284c7' : '#38bdf8');
        } else if (isHovered && !hasSelection) {
          tempColor.set(isLightTheme ? '#1e293b' : '#f8fafc');
          outlineColor.set(isLightTheme ? '#0369a1' : '#ffffff');
        } else if (isHighlighted) {
          tempColor.set(isLightTheme ? '#0284c7' : '#38bdf8');
          outlineColor.set(isLightTheme ? '#075985' : '#bae6fd');
        } else if (isOneHop) {
          tempColor.set(tierHex);
          if (drawOutlines) outlineColor.set(tierHex).lerp(isLightTheme ? COLOR_SLATE_INK : COLOR_WHITE, 0.4);
        } else if (dimUnfocused && hasFilterContext) {
          tempColor.set(tierHex).lerp(isLightTheme ? COLOR_DIM_TARGET_LIGHT : COLOR_DIM_TARGET_DARK, 0.64);
          if (drawOutlines) outlineColor.set(tierHex).lerp(COLOR_OUTLINE_MUTED, 0.55);
        } else {
          tempColor.set(tierHex);
          if (drawOutlines) outlineColor.set(tierHex).lerp(isLightTheme ? COLOR_SLATE_INK : COLOR_SOFT_WHITE, 0.4);
        }

        mesh.setColorAt(i, tempColor);

        // Stamp crisp wireframe outline edges for every building silhouette
        if (outPosArr && outColArr && localOutline.length > 0 && matchesTier) {
          for (let k = 0; k < localOutline.length && outlineSegCursor < maxOutlineSegs; k += 6) {
            const baseIdx = outlineSegCursor * 6;
            outPosArr[baseIdx] = localOutline[k] * finalW + node.x;
            outPosArr[baseIdx + 1] = localOutline[k + 1] * finalH + node.y;
            outPosArr[baseIdx + 2] = localOutline[k + 2] * finalW + node.z;

            outPosArr[baseIdx + 3] = localOutline[k + 3] * finalW + node.x;
            outPosArr[baseIdx + 4] = localOutline[k + 4] * finalH + node.y;
            outPosArr[baseIdx + 5] = localOutline[k + 5] * finalW + node.z;

            outColArr[baseIdx] = outlineColor.r;
            outColArr[baseIdx + 1] = outlineColor.g;
            outColArr[baseIdx + 2] = outlineColor.b;
            outColArr[baseIdx + 3] = outlineColor.r;
            outColArr[baseIdx + 4] = outlineColor.g;
            outColArr[baseIdx + 5] = outlineColor.b;

            outlineSegCursor++;
          }
        }
      }

      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
    };

    updateBatch(classNodes, classInstancedMeshRef.current, classOutlineLocalRef.current);
    updateBatch(funcNodes, funcInstancedMeshRef.current, funcOutlineLocalRef.current);
    nodeHeightMapRef.current = nextHeightMap;

    if (drawOutlines && nodeEdgesLineRef.current && outPosAttr && outColAttr) {
      nodeEdgesLineRef.current.geometry.setDrawRange(0, outlineSegCursor * 2);
      outPosAttr.needsUpdate = true;
      outColAttr.needsUpdate = true;
    }

    // Populate directional curved arcs for active EdgeMode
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

      // In 'focused' mode with an active focus, iterate only O(degree) adjacent edges; if no focus, draw 0 edges!
      const candidateEdgeIndices: number[] | null =
        edgeMode === 'focused' ? (focusNodeId ? edgeAdjacency.get(focusNodeId) ?? [] : []) : null;
      const loopLen = candidateEdgeIndices !== null ? candidateEdgeIndices.length : graphData.edges.length;

      for (let eIdx = 0; eIdx < loopLen; eIdx++) {
        const edge =
          candidateEdgeIndices !== null
            ? graphData.edges[candidateEdgeIndices[eIdx]]
            : graphData.edges[eIdx];
        const srcNode = nodeLookup.get(edge.source);
        const tgtNode = nodeLookup.get(edge.target);
        if (!srcNode || !tgtNode) continue;

        if (isolatedTier !== null && srcNode.tier !== isolatedTier && tgtNode.tier !== isolatedTier) {
          continue;
        }

        const touchesFocus = Boolean(focusNodeId && (edge.source === focusNodeId || edge.target === focusNodeId));
        const touchesCited = Boolean(
          highlightedChunkIds && (highlightedChunkIds.has(edge.source) || highlightedChunkIds.has(edge.target))
        );
        const isCrossTier = edge.sourceTier !== edge.targetTier;
        const isActive = touchesFocus || touchesCited;

        let shouldDraw = true;
        if (edgeMode === 'focused') {
          shouldDraw = touchesFocus;
        } else if (edgeMode === 'cross-tier') {
          shouldDraw = isCrossTier || isActive;
        }

        if (!shouldDraw) continue;

        // Assign directional gradient colors: Caller -> Callee (theme-aware)
        if (edge.edgeType === 'inherits') {
          if (focusNodeId && (edge.source === focusNodeId || edge.target === focusNodeId)) {
            cSrc.set(isLightTheme ? '#6d28d9' : '#c4b5fd');
            cTgt.set(isLightTheme ? '#7c3aed' : '#a855f7');
          } else if (touchesCited) {
            cSrc.set(isLightTheme ? '#7c3aed' : '#a855f7');
            cTgt.set(isLightTheme ? '#0284c7' : '#38bdf8');
          } else {
            cSrc.set('#6d28d9');
            cTgt.set(isLightTheme ? '#a78bfa' : '#312e81');
          }
        } else if (focusNodeId && edge.source === focusNodeId) {
          cSrc.set(isLightTheme ? '#0f172a' : '#ffffff');
          cTgt.set(isLightTheme ? '#0284c7' : '#38bdf8');
        } else if (focusNodeId && edge.target === focusNodeId) {
          cSrc.set(isLightTheme ? '#047857' : '#34d399');
          cTgt.set(isLightTheme ? '#0f172a' : '#ffffff');
        } else if (touchesCited) {
          cSrc.set(srcNode.color || '#64748b');
          cTgt.set(isLightTheme ? '#0284c7' : '#38bdf8');
        } else {
          cSrc.set(isLightTheme ? '#64748b' : '#475569');
          cTgt.set(isLightTheme ? '#94a3b8' : '#1e293b');
        }

        const srcH = nextHeightMap.get(srcNode.id) ?? 1.8;
        const tgtH = nextHeightMap.get(tgtNode.id) ?? 1.8;
        const ySrcOffset = srcH * 0.72;
        const yTgtOffset = tgtH * 0.72;

        const pts = edge.points && edge.points.length >= 2 ? edge.points : [edge.sourcePosition, edge.targetPosition];
        const steps = pts.length - 1;

        for (let k = 0; k < steps && segCursor < maxSegs; k++) {
          const t0 = k / steps;
          const t1 = (k + 1) / steps;
          const p0 = pts[k];
          const p1 = pts[k + 1];

          const baseIdx = segCursor * 6;
          posArr[baseIdx] = p0[0];
          posArr[baseIdx + 1] = p0[1] + ySrcOffset * (1 - t0) + yTgtOffset * t0;
          posArr[baseIdx + 2] = p0[2];

          posArr[baseIdx + 3] = p1[0];
          posArr[baseIdx + 4] = p1[1] + ySrcOffset * (1 - t1) + yTgtOffset * t1;
          posArr[baseIdx + 5] = p1[2];

          cMix.lerpColors(cSrc, cTgt, t0);
          colArr[baseIdx] = cMix.r;
          colArr[baseIdx + 1] = cMix.g;
          colArr[baseIdx + 2] = cMix.b;

          cMix.lerpColors(cSrc, cTgt, t1);
          colArr[baseIdx + 3] = cMix.r;
          colArr[baseIdx + 4] = cMix.g;
          colArr[baseIdx + 5] = cMix.b;

          segCursor++;
        }
      }

      edgesLineRef.current.geometry.setDrawRange(0, segCursor * 2);
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
    }

    markDirty();
  }, [
    hasWebGL,
    nodeLookup,
    edgeAdjacency,
    graphData.edges,
    classNodes,
    funcNodes,
    selectedChunkId,
    hoveredNodeId,
    highlightedChunkIds,
    edgeMode,
    dimUnfocused,
    isolatedTier,
    ecoMode,
    isLightTheme,
    markDirty,
  ]);

  // Smoothly focus 3D camera onto a specific node or cited source
  useEffect(() => {
    if (!hasWebGL || !focusTargetId || !cameraRef.current || !controlsRef.current) return;
    const targetNode = graphData.nodes.find((n) => n.id === focusTargetId);
    if (!targetNode) return;

    const endTarget = new THREE.Vector3(targetNode.x, targetNode.y + 2, targetNode.z);
    const endPos = new THREE.Vector3(targetNode.x + 42, targetNode.y + 34, targetNode.z + 56);
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion) {
      cameraTransitionRef.current = null;
      controlsRef.current.target.copy(endTarget);
      cameraRef.current.position.copy(endPos);
      controlsRef.current.update();
      markDirty();
      return;
    }

    cameraTransitionRef.current = {
      startTime: performance.now(),
      durationMs: 400,
      startTarget: controlsRef.current.target.clone(),
      endTarget,
      startPos: cameraRef.current.position.clone(),
      endPos,
    };
    markDirty();
  }, [hasWebGL, focusTargetId, focusNonce, graphData.nodes, markDirty]);

  // 5. Raycasting across Class & Function InstancedMeshes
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

  const pickNodeAtPointer = useCallback(
    (clientX: number, clientY: number): { node: StrataNode; relX: number; relY: number } | null => {
      const camera = cameraRef.current;
      const rect = getCachedCanvasRect();
      if (!rect || !camera || rect.width === 0 || rect.height === 0) return null;

      const meshes: THREE.Object3D[] = [];
      if (classInstancedMeshRef.current) meshes.push(classInstancedMeshRef.current);
      if (funcInstancedMeshRef.current) meshes.push(funcInstancedMeshRef.current);
      if (meshes.length === 0) return null;

      mouseCoords.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      mouseCoords.y = -((clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(mouseCoords, camera);
      const intersects = raycaster.intersectObjects(meshes, false);
      if (intersects.length === 0 || intersects[0].instanceId === undefined) return null;

      const hit = intersects[0];
      const hitNode =
        hit.object === classInstancedMeshRef.current
          ? classNodesRef.current[hit.instanceId!]
          : funcNodesRef.current[hit.instanceId!];

      if (!hitNode) return null;
      return {
        node: hitNode,
        relX: clientX - rect.left,
        relY: clientY - rect.top,
      };
    },
    [getCachedCanvasRect, raycaster, mouseCoords]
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
      // Ignore orbit drag gestures (> 6px pointer travel) so dragging never accidentally selects a building
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) {
        return;
      }
      const picked = pickNodeAtPointer(e.clientX, e.clientY);
      if (picked && onSelectNode) {
        onSelectNode(picked.node.id);
      }
    },
    [pickNodeAtPointer, onSelectNode]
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

        const picked = pickNodeAtPointer(ptr.clientX, ptr.clientY);
        if (picked) {
          const maxW = (containerRef.current?.clientWidth || 500) - 230;
          const maxH = (containerRef.current?.clientHeight || 500) - 135;
          const tx = Math.max(8, Math.min(picked.relX + 14, maxW));
          const ty = Math.max(8, Math.min(picked.relY + 14, maxH));
          hoverScreenPosRef.current = { x: tx, y: ty };
          if (hoverTooltipRef.current) {
            hoverTooltipRef.current.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
          }
          setHoveredNode((prev) => (prev?.id === picked.node.id ? prev : picked.node));
          setHoveredNodeId((prev) => (prev === picked.node.id ? prev : picked.node.id));
          canvas.style.cursor = 'pointer';
          return;
        }

        setHoveredNode((prev) => (prev === null ? null : null));
        setHoveredNodeId((prev) => (prev === null ? prev : null));
        canvas.style.cursor = 'default';
      });
    },
    [pickNodeAtPointer]
  );

  const handlePointerLeave = useCallback(() => {
    latestPointerRef.current = null;
    if (hoverRafRef.current !== null) {
      cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
    }
    setHoveredNode(null);
    setHoveredNodeId(null);
  }, []);

  const transitionCameraTo = useCallback(
    (endPos: THREE.Vector3, endTarget: THREE.Vector3) => {
      if (!cameraRef.current || !controlsRef.current) return;
      const prefersReducedMotion = Boolean(
        typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)')?.matches
      );
      if (prefersReducedMotion) {
        cameraTransitionRef.current = null;
        cameraRef.current.position.copy(endPos);
        controlsRef.current.target.copy(endTarget);
        controlsRef.current.update();
      } else {
        cameraTransitionRef.current = {
          startTime: performance.now(),
          durationMs: 300,
          startTarget: controlsRef.current.target.clone(),
          endTarget,
          startPos: cameraRef.current.position.clone(),
          endPos,
        };
      }
      markDirty();
    },
    [markDirty]
  );

  const handleResetCamera = useCallback(() => {
    setIsolatedTier(null);
    transitionCameraTo(new THREE.Vector3(115, 132, 155), new THREE.Vector3(0, 45, 0));
  }, [transitionCameraTo]);

  const handleToggleTierIsolation = useCallback(
    (tierNum: number) => {
      setIsolatedTier((prev) => {
        const next = prev === tierNum ? null : tierNum;
        if (next !== null) {
          const tier = graphData.tiers.find((t) => t.tier === next);
          if (tier) {
            const discR = tier.discRadius ?? 42;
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
    [graphData.tiers, transitionCameraTo, markDirty]
  );

  const hasFocusableNodes = useMemo(
    () =>
      graphData.nodes.some(
        (n) => selectedChunkId === n.id || Boolean(highlightedChunkIds?.has(n.id))
      ),
    [graphData.nodes, selectedChunkId, highlightedChunkIds]
  );

  const handleFocusCited = useCallback(() => {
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

    transitionCameraTo(
      new THREE.Vector3(cx + 65, cy + 55, cz + 85),
      new THREE.Vector3(cx, cy + 2, cz)
    );
  }, [graphData.nodes, selectedChunkId, highlightedChunkIds, transitionCameraTo]);

  const visibleHeadlessNodes = useMemo(
    () =>
      isolatedTier === null
        ? graphData.nodes
        : graphData.nodes.filter((n) => n.tier === isolatedTier),
    [graphData.nodes, isolatedTier]
  );

  // Also ensure classIndexById / funcIndexById don't flag unused
  void classIndexById;
  void funcIndexById;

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

        {/* Edge Mode & Contrast Filter Controls */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 mb-3">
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
                    Tier {t.tier}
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

      {/* Floating View & Edge Filter Controls HUD */}
      <div className="absolute top-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-end gap-1.5 z-10 pointer-events-none">
        <div
          role="group"
          aria-label="Edge visibility mode"
          className="inline-flex items-center rounded border border-strong bg-panel/95 p-0.5 text-[10px] @[520px]:text-[11px] font-mono shadow-sm backdrop-blur-xs pointer-events-auto shrink-0"
        >
          {(
            [
              { id: 'focused', label: 'Focused' },
              { id: 'cross-tier', label: 'Cross-Tier' },
              { id: 'all', label: 'All' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`strata-edge-mode-${opt.id}`}
              onClick={() => setEdgeMode(opt.id)}
              aria-pressed={edgeMode === opt.id}
              className={`min-h-[24px] px-2 rounded transition-colors cursor-pointer whitespace-nowrap ${
                edgeMode === opt.id
                  ? 'bg-accent-tint text-accent font-semibold'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title={
                opt.id === 'focused'
                  ? 'Show edges only for the hovered or clicked node (none at rest)'
                  : `Show ${opt.label.toLowerCase()} call edges`
              }
            >
              {opt.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          data-testid="strata-toggle-labels-btn"
          onClick={() => {
            setShowLandmarks((prev) => !prev);
            markDirty();
          }}
          aria-pressed={showLandmarks}
          className={`min-h-[26px] px-2 text-[10px] @[520px]:text-[11px] font-mono rounded border transition-colors cursor-pointer shadow-sm pointer-events-auto whitespace-nowrap ${
            showLandmarks
              ? 'border-accent-border bg-accent-tint text-accent'
              : 'border-strong bg-panel/95 text-ink-muted hover:text-ink'
          }`}
          title="Toggle Tier Floor & Module Island Labels"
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
          className={`min-h-[26px] px-2 text-[10px] @[520px]:text-[11px] font-mono rounded border transition-colors cursor-pointer shadow-sm pointer-events-auto whitespace-nowrap ${
            dimUnfocused
              ? 'border-accent-border bg-accent-tint text-accent'
              : 'border-strong bg-panel/95 text-ink-muted hover:text-ink'
          }`}
          title="Toggle dimming of unreferenced background blocks when nodes are focused"
        >
          Focus Dim
        </button>

        <button
          type="button"
          data-testid="strata-toggle-eco-btn"
          onClick={() => setEcoMode((prev) => !prev)}
          aria-pressed={ecoMode}
          className={`min-h-[26px] px-2 text-[10px] @[520px]:text-[11px] font-mono rounded border transition-colors cursor-pointer shadow-sm pointer-events-auto whitespace-nowrap ${
            ecoMode
              ? 'border-ok-border bg-ok-tint text-ok'
              : 'border-strong bg-panel/95 text-ink-muted hover:text-ink'
          }`}
          title="Reduce pixel ratio & wireframe density to lower GPU/VRAM load"
        >
          Eco
        </button>

        {hasFocusableNodes && (
          <button
            type="button"
            data-testid="strata-focus-cited-btn"
            onClick={handleFocusCited}
            className="min-h-[26px] px-2.5 text-[10px] @[520px]:text-xs font-mono font-semibold rounded border border-accent-solid bg-accent-solid text-on-solid hover:bg-accent-solid-hover transition-colors cursor-pointer shadow-sm pointer-events-auto whitespace-nowrap emil-press"
            title="Frame camera on highlighted/selected nodes"
          >
            Focus Cited
          </button>
        )}
        <button
          type="button"
          onClick={handleResetCamera}
          className="min-h-[26px] px-2.5 text-[10px] @[520px]:text-xs font-mono font-medium rounded border border-strong bg-panel/95 text-ink hover:border-accent-border hover:text-accent transition-colors cursor-pointer shadow-sm pointer-events-auto whitespace-nowrap emil-press"
          title="Reset 3D Camera & Filters"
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
          {pinnedLabels.map((lbl) => {
            const isSelected = selectedChunkId === lbl.id;
            return (
              <button
                key={lbl.id}
                ref={(el) => {
                  if (el) labelElRefs.current.set(lbl.id, el);
                  else labelElRefs.current.delete(lbl.id);
                }}
                type="button"
                data-testid={`strata-floating-label-${lbl.id}`}
                onClick={() => onSelectNode?.(lbl.id)}
                style={{
                  left: 0,
                  top: 0,
                  opacity: 0,
                }}
                className={`absolute pointer-events-auto min-h-[24px] px-2 py-0.5 rounded text-[10px] font-mono whitespace-nowrap shadow-md transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-accent-solid text-on-solid font-bold border border-accent-solid'
                    : 'bg-panel/95 text-accent border border-accent-border hover:bg-accent-solid hover:text-on-solid'
                }`}
              >
                {lbl.identifier}
              </button>
            );
          })}
        </div>
      )}

      {/* Interactive Architectural Tier & Geometry Legend */}
      <div className="absolute bottom-2.5 left-2.5 max-w-[calc(100%-20px)] flex flex-col gap-1 p-2 @[520px]:p-2.5 rounded bg-panel/95 border border-subtle backdrop-blur-sm z-10 pointer-events-auto text-xs font-mono">
        <div className="flex items-center justify-between gap-2 mb-0.5">
          <span className="text-[10px] uppercase tracking-wider text-accent font-semibold">
            Code Map Tiers
          </span>
          {isolatedTier !== null && (
            <button
              type="button"
              data-testid="strata-clear-tier-filter-btn"
              onClick={() => setIsolatedTier(null)}
              className="text-[10px] text-accent hover:text-accent-strong underline cursor-pointer"
            >
              All Tiers
            </button>
          )}
        </div>
        {[3, 2, 1, 0].map((tierNum) => {
          const tier = graphData.tiers.find((t) => t.tier === tierNum);
          if (!tier) return null;
          const isIsolated = isolatedTier === tierNum;
          const isDimmed = isolatedTier !== null && !isIsolated;
          const tierTextColor = isLightTheme ? LIGHT_TIER_TEXT_COLORS[tier.tier] ?? tier.color : tier.color;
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
              title={`Click to ${isIsolated ? 'show all tiers' : `isolate Tier ${tier.tier}`}`}
            >
              <span
                className="w-2.5 h-2.5 rounded-sm inline-block shrink-0"
                style={{ backgroundColor: tierTextColor }}
              />
              <span className="font-semibold shrink-0" style={{ color: tierTextColor }}>
                T{tier.tier}:
              </span>
              <span className="truncate max-w-[120px] @[480px]:max-w-[175px]">{tier.name}</span>
              <span className="text-[10px] text-ink-muted ml-auto shrink-0 tabular-nums">({tier.nodeCount})</span>
            </button>
          );
        })}
        <div className="hidden @[400px]:flex mt-1 pt-1 border-t border-subtle items-center justify-between gap-3 text-[9px] text-ink-muted">
          <span>Square: Class · Hex: Func</span>
          <span>Height: LOC</span>
        </div>
      </div>

      {/* Hover Node Tooltip */}
      {hoveredNode && (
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
                  ? LIGHT_TIER_TEXT_COLORS[hoveredNode.tier] ?? hoveredNode.color
                  : hoveredNode.color,
              }}
            />
            <span className="font-bold text-accent truncate">{hoveredNode.identifier}</span>
          </div>
          <div className="text-[10px] text-ink-secondary truncate">
            {hoveredNode.filePath}
          </div>
          <div className="mt-1 flex items-center justify-between gap-3 text-[10px] text-ink-muted border-t border-subtle pt-1 tabular-nums">
            <span>{hoveredNode.astNodeType === 'ClassDef' ? 'Class' : 'Function'} · {hoveredNode.loc ?? 1} LOC</span>
            <span>{hoveredNode.inDegree ?? 0} in · {hoveredNode.outDegree ?? 0} out</span>
          </div>
        </div>
      )}

      {/* 3D Navigation Gesture Hint */}
      <div
        data-testid="strata-gesture-hint"
        className="absolute bottom-2.5 right-2.5 px-2 py-1 rounded bg-panel/90 border border-subtle text-[10px] font-mono text-ink-muted pointer-events-none select-none hidden @[640px]:block backdrop-blur-xs"
      >
        Left-drag: Orbit · Right-drag: Pan · Scroll: Zoom
      </div>

      {/* WebGL Context Suspended / Lost Overlay */}
      {isContextLost && (
        <div
          data-testid="strata-context-lost-overlay"
          className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-canvas/90 text-center p-4 font-mono select-none"
        >
          <span className="text-warn text-sm font-semibold mb-1">GPU Context Suspended</span>
          <span className="text-ink-secondary text-xs max-w-sm mb-3">
            The browser reclaimed WebGL resources (e.g. system sleep or driver reset). Restoring scene...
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
