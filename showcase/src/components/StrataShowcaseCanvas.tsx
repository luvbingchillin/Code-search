import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type StrataBuildPhase = 'parsing' | 'stamping' | 'linking' | 'ready';

export interface ShowcaseStrataNode {
  id: string;
  label: string;
  kind: 'class' | 'fn';
  tier: 0 | 1 | 2 | 3;
  x: number;
  z: number;
  height: number;
  accent?: boolean;
}

export interface ShowcaseStrataEdge {
  source: string;
  target: string;
  primary?: boolean;
}

export interface StrataShowcaseCanvasProps {
  nodes: ShowcaseStrataNode[];
  edges: ShowcaseStrataEdge[];
  buildRunId: number;
  onBuildPhaseChange?: (phase: StrataBuildPhase) => void;
}

const TIER_Y: Record<number, number> = {
  0: 0,
  1: 10.5,
  2: 21,
  3: 31.5,
};

const PARSER_RING_Y = 43;
const BUILD_DURATION_MS = 2800;
const EDGE_SEGMENTS = 26;

// Strictly Part A Neo-Tactile Editorial Brutalism Palette
const PART_A_TIER_COLORS: Record<number, string> = {
  0: '#195f2d', // Foundations: Deep Moss
  1: '#309d47', // Helpers: Forest Leaf
  2: '#dad0a7', // Core Logic: Aged Brass
  3: '#f4f3eb', // Entrypoints: Parchment Ivory
};

const ACID_LIME = '#68f12b';

const VORTEX_TOKENS = [
  { text: 'def', color: '#68f12b' },
  { text: 'class', color: '#f4f3eb' },
  { text: 'async', color: '#dad0a7' },
  { text: 'return', color: '#68f12b' },
  { text: '->', color: '#68f12b' },
  { text: '{ }', color: '#dad0a7' },
  { text: '( )', color: '#f4f3eb' },
  { text: 'import', color: '#dad0a7' },
  { text: 'send()', color: '#68f12b' },
  { text: 'await', color: '#f4f3eb' },
  { text: 'urlopen', color: '#dad0a7' },
  { text: 'ServeHTTP', color: '#68f12b' },
];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(t: number): number {
  const u = clamp01(t);
  return 1 - Math.pow(1 - u, 3);
}

function createSteppedMonolithGeometry(): THREE.BufferGeometry {
  const geom = new THREE.BoxGeometry(2.7, 1, 2.7);
  geom.translate(0, 0.5, 0);
  return geom;
}

function createHexPillarGeometry(): THREE.BufferGeometry {
  const geom = new THREE.CylinderGeometry(1.2, 1.38, 1, 6);
  geom.translate(0, 0.5, 0);
  return geom;
}

function createTokenTexture(text: string, color: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = 'rgba(10, 31, 16, 0.92)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  const r = 14;
  ctx.beginPath();
  ctx.moveTo(4 + r, 6);
  ctx.lineTo(188 - r, 6);
  ctx.quadraticCurveTo(188, 6, 188, 6 + r);
  ctx.lineTo(188, 66 - r);
  ctx.quadraticCurveTo(188, 66, 188 - r, 66);
  ctx.lineTo(4 + r, 66);
  ctx.quadraticCurveTo(4, 66, 4, 66 - r);
  ctx.lineTo(4, 6 + r);
  ctx.quadraticCurveTo(4, 6, 4 + r, 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.font = '700 28px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

interface VortexSpriteSlot {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  baseAngle: number;
  startRadius: number;
  spinRate: number;
  delayMs: number;
}

interface NodeAnimSlot {
  node: ShowcaseStrataNode;
  group: THREE.Group;
  beamMesh: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  pulseMesh: THREE.Mesh;
  pulseMat: THREE.MeshBasicMaterial;
  startMs: number;
}

export const StrataShowcaseCanvas: React.FC<StrataShowcaseCanvasProps> = ({
  nodes,
  edges,
  buildRunId,
  onBuildPhaseChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [contextLost, setContextLost] = useState(false);

  const onPhaseRef = useRef(onBuildPhaseChange);
  onPhaseRef.current = onBuildPhaseChange;
  const lastBuildRunRef = useRef(buildRunId);

  const triggerBuildRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' });
    } catch {
      return;
    }

    const width = container.clientWidth || 860;
    const height = container.clientHeight || 460;
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;

    const domEl = renderer.domElement;
    domEl.style.width = '100%';
    domEl.style.height = '100%';
    domEl.style.display = 'block';
    container.appendChild(domEl);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#07160c');

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.5, 600);
    camera.position.set(42, 46, 52);

    const controls = new OrbitControls(camera, domEl);
    controls.enableDamping = !prefersReducedMotion;
    controls.dampingFactor = 0.07;
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 0.72;
    controls.minDistance = 28;
    controls.maxDistance = 110;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.target.set(0, 17, 0);

    // Warm parchment + acid-lime rim lighting
    scene.add(new THREE.AmbientLight('#f4f3eb', 0.46));
    scene.add(new THREE.HemisphereLight('#f4f3eb', '#040e07', 0.68));
    const keyLight = new THREE.DirectionalLight('#f4f3eb', 1.5);
    keyLight.position.set(36, 72, 42);
    scene.add(keyLight);
    const limeRim = new THREE.DirectionalLight(ACID_LIME, 0.65);
    limeRim.position.set(-42, 30, -32);
    scene.add(limeRim);

    const disposables: Array<{ dispose: () => void }> = [];

    // Overhead Parser Ring Crown (y = 43)
    const crownGroup = new THREE.Group();
    crownGroup.position.set(0, PARSER_RING_Y, 0);
    scene.add(crownGroup);

    const innerRingGeom = new THREE.RingGeometry(4.4, 5.1, 48);
    innerRingGeom.rotateX(-Math.PI / 2);
    const innerRingMat = new THREE.MeshBasicMaterial({
      color: ACID_LIME,
      transparent: true,
      opacity: 0.3,
      side: THREE.DoubleSide,
    });
    crownGroup.add(new THREE.Mesh(innerRingGeom, innerRingMat));
    disposables.push(innerRingGeom, innerRingMat);

    const outerHexGeom = new THREE.RingGeometry(7.2, 7.8, 6);
    outerHexGeom.rotateX(-Math.PI / 2);
    const outerHexMat = new THREE.MeshBasicMaterial({
      color: '#dad0a7',
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
    });
    const outerHexMesh = new THREE.Mesh(outerHexGeom, outerHexMat);
    crownGroup.add(outerHexMesh);
    disposables.push(outerHexGeom, outerHexMat);

    const coreDiscGeom = new THREE.CircleGeometry(4.3, 32);
    coreDiscGeom.rotateX(-Math.PI / 2);
    const coreDiscMat = new THREE.MeshBasicMaterial({
      color: ACID_LIME,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
    });
    crownGroup.add(new THREE.Mesh(coreDiscGeom, coreDiscMat));
    disposables.push(coreDiscGeom, coreDiscMat);

    // Central parser spine beam
    const spineGeom = new THREE.CylinderGeometry(0.18, 0.48, PARSER_RING_Y, 12);
    spineGeom.translate(0, PARSER_RING_Y / 2, 0);
    const spineMat = new THREE.MeshBasicMaterial({
      color: ACID_LIME,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const spineMesh = new THREE.Mesh(spineGeom, spineMat);
    scene.add(spineMesh);
    disposables.push(spineGeom, spineMat);

    // 4 Architectural Tier Discs
    const tierDiscSlots: Array<{
      disc: THREE.Mesh;
      ring: THREE.Mesh;
      ringMat: THREE.MeshBasicMaterial;
      startMs: number;
    }> = [];

    [0, 1, 2, 3].forEach((tier) => {
      const y = TIER_Y[tier];
      const discGeom = new THREE.CylinderGeometry(20.5, 20.5, 0.35, 56);
      const discMat = new THREE.MeshBasicMaterial({
        color: '#0a1f10',
        transparent: true,
        opacity: 0.74,
      });
      const disc = new THREE.Mesh(discGeom, discMat);
      disc.position.set(0, y - 0.25, 0);
      scene.add(disc);
      disposables.push(discGeom, discMat);

      const ringGeom = new THREE.RingGeometry(20.1, 20.6, 64);
      ringGeom.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: PART_A_TIER_COLORS[tier],
        transparent: true,
        opacity: 0.58,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.position.set(0, y - 0.05, 0);
      scene.add(ring);
      disposables.push(ringGeom, ringMat);

      tierDiscSlots.push({
        disc,
        ring,
        ringMat,
        startMs: 420 + tier * 310,
      });
    });

    // Cached Monospace Syntax Token Sprites (42 billboards)
    const tokenTextures: THREE.CanvasTexture[] = [];
    VORTEX_TOKENS.forEach((tok) => {
      const tex = createTokenTexture(tok.text, tok.color);
      if (tex) {
        tokenTextures.push(tex);
        disposables.push(tex);
      }
    });

    const vortexSprites: VortexSpriteSlot[] = [];
    for (let i = 0; i < 42; i++) {
      const tex = tokenTextures[i % Math.max(1, tokenTextures.length)] ?? null;
      const mat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      scene.add(sprite);
      disposables.push(mat);
      vortexSprites.push({
        sprite,
        mat,
        baseAngle: (i / 42) * Math.PI * 6.5 + (i % 5) * 0.42,
        startRadius: 18 + (i % 4) * 2.4,
        spinRate: 4.8 + (i % 3) * 0.9,
        delayMs: (i / 42) * 580,
      });
    }

    // Sculpted Monoliths + Architectural Wireframes + Stamping Beams
    const classGeom = createSteppedMonolithGeometry();
    const fnGeom = createHexPillarGeometry();
    const classEdgesGeom = new THREE.EdgesGeometry(classGeom);
    const fnEdgesGeom = new THREE.EdgesGeometry(fnGeom);
    const unitBeamGeom = new THREE.CylinderGeometry(0.18, 0.55, 1, 8);
    unitBeamGeom.translate(0, 0.5, 0);
    const pulseRingGeom = new THREE.RingGeometry(1.15, 1.85, 24);
    pulseRingGeom.rotateX(-Math.PI / 2);
    disposables.push(classGeom, fnGeom, classEdgesGeom, fnEdgesGeom, unitBeamGeom, pulseRingGeom);

    const nodeSlots: NodeAnimSlot[] = [];
    const nodePosMap = new Map<string, THREE.Vector3>();
    const tierCounters: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };

    const sortedNodes = [...nodes].sort((a, b) => a.tier - b.tier);
    for (const node of sortedNodes) {
      const y = TIER_Y[node.tier];
      const slotIdx = tierCounters[node.tier] ?? 0;
      tierCounters[node.tier] = slotIdx + 1;

      const isAccent = Boolean(node.accent);
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(isAccent ? ACID_LIME : PART_A_TIER_COLORS[node.tier]),
        emissive: new THREE.Color(isAccent ? '#245e0f' : '#091a0e'),
        roughness: 0.52,
        metalness: 0.08,
        flatShading: true,
      });

      const edgeMat = new THREE.LineBasicMaterial({
        color: isAccent ? '#e4ffd4' : '#dad0a7',
        transparent: true,
        opacity: isAccent ? 0.65 : 0.35,
      });

      const group = new THREE.Group();
      group.position.set(node.x, y, node.z);
      group.scale.set(1, node.height, 1);

      const mesh = new THREE.Mesh(node.kind === 'class' ? classGeom : fnGeom, mat);
      const wire = new THREE.LineSegments(
        node.kind === 'class' ? classEdgesGeom : fnEdgesGeom,
        edgeMat
      );
      group.add(mesh);
      group.add(wire);
      scene.add(group);
      disposables.push(mat, edgeMat);

      nodePosMap.set(node.id, new THREE.Vector3(node.x, y + node.height * 0.78, node.z));

      const beamMat = new THREE.MeshBasicMaterial({
        color: ACID_LIME,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const beamMesh = new THREE.Mesh(unitBeamGeom, beamMat);
      beamMesh.position.set(node.x, y, node.z);
      beamMesh.visible = false;
      scene.add(beamMesh);
      disposables.push(beamMat);

      const pulseMat = new THREE.MeshBasicMaterial({
        color: ACID_LIME,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const pulseMesh = new THREE.Mesh(pulseRingGeom, pulseMat);
      pulseMesh.position.set(node.x, y + 0.08, node.z);
      pulseMesh.visible = false;
      scene.add(pulseMesh);
      disposables.push(pulseMat);

      nodeSlots.push({
        node,
        group,
        beamMesh,
        beamMat,
        pulseMesh,
        pulseMat,
        startMs: 560 + node.tier * 310 + slotIdx * 85,
      });
    }

    // Curved Call-Graph Arcs
    const edgeLines: THREE.Line[] = [];
    for (const edge of edges) {
      const p0 = nodePosMap.get(edge.source);
      const p2 = nodePosMap.get(edge.target);
      if (!p0 || !p2) continue;
      const mid = p0.clone().add(p2).multiplyScalar(0.5);
      mid.y += 4.8;
      const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
      const pts = curve.getPoints(EDGE_SEGMENTS);
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: edge.primary ? ACID_LIME : '#dad0a7',
        transparent: true,
        opacity: edge.primary ? 0.88 : 0.34,
      });
      const line = new THREE.Line(geom, mat);
      scene.add(line);
      edgeLines.push(line);
      disposables.push(geom, mat);
    }

    let rafId = 0;
    let isDisposed = false;
    let isInRenderFrame = false;
    let isVisible = false;
    let isDirty = true;
    let hasStartedInitialBuild = prefersReducedMotion;
    let buildStartAt = -BUILD_DURATION_MS;
    let isBuildActive = false;
    let showcaseOrbitUntil = 0;
    let lastEmittedPhase: StrataBuildPhase = prefersReducedMotion ? 'ready' : 'parsing';

    const emitPhase = (phase: StrataBuildPhase) => {
      if (lastEmittedPhase !== phase) {
        lastEmittedPhase = phase;
        onPhaseRef.current?.(phase);
      }
    };

    const setupPreBuildPoise = () => {
      innerRingMat.opacity = 0.85;
      outerHexMat.opacity = 0.72;
      coreDiscMat.opacity = 0.25;
      spineMat.opacity = 0;
      spineMesh.visible = false;

      for (let i = 0; i < vortexSprites.length; i++) {
        const s = vortexSprites[i];
        if (i < 14) {
          s.sprite.visible = true;
          const r = s.startRadius * 0.85;
          s.sprite.position.set(
            Math.cos(s.baseAngle) * r,
            PARSER_RING_Y + 9 - (i % 4) * 1.4,
            Math.sin(s.baseAngle) * r
          );
          s.sprite.scale.set(5.2, 1.95, 1);
          s.mat.opacity = 0.82;
        } else {
          s.sprite.visible = false;
          s.mat.opacity = 0;
        }
      }
      for (const td of tierDiscSlots) {
        td.disc.visible = false;
        td.ring.visible = false;
      }
      for (const slot of nodeSlots) {
        slot.group.visible = false;
        slot.beamMesh.visible = false;
        slot.pulseMesh.visible = false;
      }
      for (const line of edgeLines) {
        line.geometry.setDrawRange(0, 0);
      }
      controls.autoRotate = false;
    };

    const resetSettledState = (enablePostBuildGlide: boolean) => {
      innerRingMat.opacity = 0.28;
      outerHexMat.opacity = 0.22;
      coreDiscMat.opacity = 0.06;
      spineMat.opacity = 0;
      spineMesh.visible = false;

      for (const s of vortexSprites) {
        s.sprite.visible = false;
        s.mat.opacity = 0;
      }
      for (const td of tierDiscSlots) {
        td.disc.visible = true;
        td.ring.visible = true;
        td.disc.scale.set(1, 1, 1);
        td.ring.scale.set(1, 1, 1);
        td.ringMat.opacity = 0.58;
      }
      for (const slot of nodeSlots) {
        slot.group.visible = true;
        slot.group.scale.set(1, slot.node.height, 1);
        slot.beamMesh.visible = false;
        slot.pulseMesh.visible = false;
      }
      for (const line of edgeLines) {
        line.geometry.setDrawRange(0, EDGE_SEGMENTS + 1);
      }
      showcaseOrbitUntil =
        enablePostBuildGlide && !prefersReducedMotion ? performance.now() + 2400 : 0;
      controls.autoRotate = showcaseOrbitUntil > 0;
    };

    if (prefersReducedMotion) {
      resetSettledState(false);
      onPhaseRef.current?.('ready');
    } else {
      setupPreBuildPoise();
      onPhaseRef.current?.('parsing');
    }

    const wake = () => {
      if (isDisposed) return;
      isDirty = true;
      if (!isInRenderFrame && rafId === 0 && isVisible && !document.hidden) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    let pendingReplay = false;
    const startBuildSequence = () => {
      if (!isVisible && !prefersReducedMotion) {
        pendingReplay = true;
        return;
      }
      pendingReplay = false;
      hasStartedInitialBuild = true;
      if (prefersReducedMotion) {
        resetSettledState(false);
        emitPhase('ready');
        wake();
        return;
      }
      showcaseOrbitUntil = 0;
      controls.autoRotate = false;
      buildStartAt = performance.now();
      isBuildActive = true;
      emitPhase('parsing');
      wake();
    };

    triggerBuildRef.current = startBuildSequence;

    const updateBuildAnimation = (now: number): boolean => {
      if (!isBuildActive) return false;
      const elapsed = now - buildStartAt;

      if (elapsed >= BUILD_DURATION_MS) {
        isBuildActive = false;
        resetSettledState(true);
        emitPhase('ready');
        return true;
      }

      if (elapsed < 550) emitPhase('parsing');
      else if (elapsed < 1900) emitPhase('stamping');
      else emitPhase('linking');

      const crownPulse = 1 - clamp01((elapsed - 2050) / 750);
      crownGroup.rotation.y = elapsed * 0.0024;
      outerHexMesh.rotation.z = -elapsed * 0.0015;
      innerRingMat.opacity = 0.28 + 0.65 * crownPulse;
      outerHexMat.opacity = 0.22 + 0.58 * crownPulse;
      coreDiscMat.opacity = 0.06 + 0.3 * crownPulse;

      const spineEnv =
        elapsed < 260 || elapsed > 2050
          ? 0
          : Math.sin(clamp01((elapsed - 260) / 1790) * Math.PI);
      spineMesh.visible = spineEnv > 0.02;
      spineMat.opacity = spineEnv * 0.38;

      for (const s of vortexSprites) {
        const localT = clamp01((elapsed - s.delayMs) / 1150);
        if (localT <= 0 || localT >= 1) {
          s.sprite.visible = false;
          continue;
        }
        s.sprite.visible = true;
        const p = easeOutCubic(localT);
        const radius = s.startRadius * Math.pow(1 - p, 1.12) + 0.9;
        const angle = s.baseAngle + localT * s.spinRate;
        const y = PARSER_RING_Y + 11.5 * (1 - p);
        s.sprite.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);

        const scaleFactor = 1.18 - p * 0.65;
        s.sprite.scale.set(5.5 * scaleFactor, 2.05 * scaleFactor, 1);
        const fadeIn = clamp01(localT / 0.18);
        const fadeOut = 1 - clamp01((localT - 0.8) / 0.2);
        s.mat.opacity = fadeIn * fadeOut * 0.96;
      }

      for (const td of tierDiscSlots) {
        const dp = easeOutCubic((elapsed - td.startMs) / 380);
        if (dp <= 0.01) {
          td.disc.visible = false;
          td.ring.visible = false;
        } else {
          td.disc.visible = true;
          td.ring.visible = true;
          td.disc.scale.set(dp, 1, dp);
          td.ring.scale.set(dp, 1, dp);
          td.ringMat.opacity = 0.58 + (1 - dp) * 0.42;
        }
      }

      for (const slot of nodeSlots) {
        const np = clamp01((elapsed - slot.startMs) / 480);
        const nodeY = TIER_Y[slot.node.tier];
        const totalBeamLen = PARSER_RING_Y - nodeY;

        if (np <= 0) {
          slot.group.visible = false;
          slot.beamMesh.visible = false;
          slot.pulseMesh.visible = false;
          continue;
        }

        const shootFrac = clamp01(np / 0.36);
        const fadeOut = 1 - clamp01((np - 0.68) / 0.32);
        if (fadeOut > 0.02) {
          slot.beamMesh.visible = true;
          const activeLen = Math.max(0.5, totalBeamLen * shootFrac);
          slot.beamMesh.position.set(slot.node.x, PARSER_RING_Y - activeLen, slot.node.z);
          slot.beamMesh.scale.set(1, activeLen, 1);
          slot.beamMat.opacity = 0.74 * fadeOut;
        } else {
          slot.beamMesh.visible = false;
        }

        const growP = easeOutCubic((np - 0.28) / 0.72);
        if (growP > 0.01) {
          slot.group.visible = true;
          slot.group.scale.set(1, Math.max(0.06, slot.node.height * growP), 1);
        } else {
          slot.group.visible = false;
        }

        const ringP = clamp01((np - 0.3) / 0.65);
        if (ringP > 0 && ringP < 1) {
          slot.pulseMesh.visible = true;
          const sc = 0.55 + ringP * 2.15;
          slot.pulseMesh.scale.set(sc, 1, sc);
          slot.pulseMat.opacity = (1 - ringP) * 0.85;
        } else {
          slot.pulseMesh.visible = false;
        }
      }

      edgeLines.forEach((line, idx) => {
        const ep = easeOutCubic((elapsed - (1850 + idx * 50)) / 520);
        if (ep <= 0.01) {
          line.geometry.setDrawRange(0, 0);
        } else {
          const count = Math.max(2, Math.round(ep * (EDGE_SEGMENTS + 1)));
          line.geometry.setDrawRange(0, count);
        }
      });

      return true;
    };

    const renderFrame = () => {
      rafId = 0;
      if (isDisposed || !isVisible || document.hidden) return;

      isInRenderFrame = true;
      try {
        const now = performance.now();
        const buildMoving = updateBuildAnimation(now);
        const isPostBuildGliding = !buildMoving && now < showcaseOrbitUntil;
        controls.autoRotate = isPostBuildGliding;
        if (isPostBuildGliding) {
          crownGroup.rotation.y += 0.0028;
        }

        const controlsMoved = controls.update();
        if (isDirty || controlsMoved || buildMoving || isPostBuildGliding) {
          renderer.render(scene, camera);
          isDirty = false;
        }

        if ((controlsMoved || buildMoving || isPostBuildGliding) && rafId === 0) {
          rafId = requestAnimationFrame(renderFrame);
        }
      } finally {
        isInRenderFrame = false;
      }
    };

    const handleUserInteractStart = () => {
      showcaseOrbitUntil = 0;
      controls.autoRotate = false;
    };
    controls.addEventListener('start', handleUserInteractStart);
    controls.addEventListener('change', wake);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
      wake();
    };
    domEl.addEventListener('webglcontextlost', handleContextLost);
    domEl.addEventListener('webglcontextrestored', handleContextRestored);

    const handleVisibility = () => {
      if (!document.hidden && isVisible) wake();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        const w = container.clientWidth || 860;
        const h = container.clientHeight || 460;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        wake();
      });
      resizeObserver.observe(container);
    }

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          const ratio = entry?.intersectionRatio ?? 0;
          isVisible = Boolean(entry?.isIntersecting && ratio >= 0.05);

          if (entry?.isIntersecting && ratio >= 0.25 && (!hasStartedInitialBuild || pendingReplay)) {
            startBuildSequence();
            return;
          }

          if (isVisible) {
            wake();
          } else if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
          }
        },
        { threshold: [0.05, 0.25] }
      );
      intersectionObserver.observe(container);
    } else {
      isVisible = true;
      startBuildSequence();
    }

    // Paint initial pre-build poise frame once while offscreen
    renderer.render(scene, camera);

    return () => {
      isDisposed = true;
      triggerBuildRef.current = null;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      controls.removeEventListener('start', handleUserInteractStart);
      controls.removeEventListener('change', wake);
      controls.dispose();
      domEl.removeEventListener('webglcontextlost', handleContextLost);
      domEl.removeEventListener('webglcontextrestored', handleContextRestored);
      document.removeEventListener('visibilitychange', handleVisibility);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (domEl.parentNode === container) {
        container.removeChild(domEl);
      }
    };
  }, [nodes, edges]);

  useEffect(() => {
    if (buildRunId === lastBuildRunRef.current) return;
    lastBuildRunRef.current = buildRunId;
    triggerBuildRef.current?.();
  }, [buildRunId]);

  return (
    <div
      ref={containerRef}
      data-testid="strata-showcase-webgl"
      className="relative w-full h-[400px] sm:h-[480px] rounded-xl overflow-hidden bg-[#07160c] cursor-grab active:cursor-grabbing"
    >
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#07160c]/90 text-[#dad0a7] font-mono text-xs p-4 text-center">
          WebGL context suspended — click Replay to restore.
        </div>
      )}
    </div>
  );
};
