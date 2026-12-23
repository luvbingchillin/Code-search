import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { ArrowCounterClockwise } from './ShowcaseIcons';
import type {
  ShowcaseStrataEdge,
  ShowcaseStrataNode,
  StrataBuildPhase,
} from './StrataShowcaseCanvas';

const LazyStrataShowcaseCanvas = lazy(() =>
  import('./StrataShowcaseCanvas').then((mod) => ({ default: mod.StrataShowcaseCanvas }))
);

interface StrataShowcaseProps {
  externalReplaySeq?: number;
}

const STRATA_NODES: ShowcaseStrataNode[] = [
  { id: 'session-send', label: 'Session.send', kind: 'fn', tier: 3, x: -6, z: 4, height: 4.5, accent: true },
  { id: 'async-send', label: 'AsyncClient.send', kind: 'fn', tier: 3, x: 7, z: -4, height: 4.7 },
  { id: 'gin-serve-http', label: 'Engine.ServeHTTP', kind: 'fn', tier: 3, x: 1, z: -9, height: 4.9 },
  { id: 'http-adapter', label: 'HTTPAdapter', kind: 'class', tier: 2, x: -7, z: -2, height: 6.4, accent: true },
  { id: 'redirect-mixin', label: 'SessionRedirectMixin', kind: 'class', tier: 2, x: 0, z: 7, height: 5.5 },
  { id: 'http-transport', label: 'HTTPTransport', kind: 'class', tier: 2, x: 8, z: 3, height: 5.9 },
  { id: 'gin-router-group', label: 'RouterGroup', kind: 'class', tier: 2, x: 2, z: -6, height: 5.1 },
  { id: 'prepare-request', label: 'PreparedRequest.prepare', kind: 'fn', tier: 1, x: -3, z: 6, height: 3.7 },
  { id: 'cert-verify', label: 'HTTPAdapter.cert_verify', kind: 'fn', tier: 1, x: -9, z: -6, height: 3.3 },
  { id: 'cookie-jar', label: 'Cookies.extract_cookies', kind: 'fn', tier: 1, x: 9, z: -5, height: 3.4 },
  { id: 'pool-urlopen', label: 'PoolManager.urlopen', kind: 'fn', tier: 0, x: -4, z: -3, height: 3.2, accent: true },
  { id: 'httpcore-pool', label: 'AsyncConnectionPool', kind: 'class', tier: 0, x: 6, z: 2, height: 3.9 },
];

const STRATA_EDGES: ShowcaseStrataEdge[] = [
  { source: 'session-send', target: 'http-adapter', primary: true },
  { source: 'session-send', target: 'redirect-mixin', primary: true },
  { source: 'redirect-mixin', target: 'prepare-request' },
  { source: 'http-adapter', target: 'cert-verify' },
  { source: 'http-adapter', target: 'pool-urlopen', primary: true },
  { source: 'async-send', target: 'http-transport', primary: true },
  { source: 'async-send', target: 'cookie-jar' },
  { source: 'http-transport', target: 'httpcore-pool' },
  { source: 'gin-serve-http', target: 'gin-router-group', primary: true },
];

const STORY_CAPTIONS: Record<StrataBuildPhase, string> = {
  parsing: 'Raw syntax tokens stream into the local parser...',
  stamping: 'Four architecture layers form from foundations up to entrypoints...',
  linking: 'Every caller and cross-file dependency link lights up in 3D...',
  ready: 'Raw syntax enters → 4 architecture layers form → Every call link lights up.',
};

function supportsWebGL(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      (window.WebGL2RenderingContext && canvas.getContext('webgl2')) ||
        (window.WebGLRenderingContext && canvas.getContext('webgl'))
    );
  } catch {
    return false;
  }
}

const IsometricStrataFallback: React.FC<{
  nodes: ShowcaseStrataNode[];
  edges: ShowcaseStrataEdge[];
}> = ({ nodes, edges }) => {
  const project = (n: ShowcaseStrataNode) => ({
    sx: 370 + n.x * 16 - n.z * 8.5,
    sy: 305 - n.tier * 64 + n.z * 3.5,
  });

  const posById = new Map(nodes.map((n) => [n.id, project(n)]));

  return (
    <div
      data-testid="strata-isometric-fallback"
      className="relative w-full h-[400px] sm:h-[480px] rounded-xl overflow-hidden bg-[#07160c] flex items-center justify-center p-4"
    >
      <svg
        viewBox="0 0 740 375"
        className="w-full h-full max-w-[740px]"
        role="img"
        aria-label="4-layer 3D codebase map constructed from parsed syntax"
      >
        {/* Overhead Parser Vortex Crown + Swirling Syntax Tokens */}
        <g aria-hidden="true">
          <ellipse
            cx="370"
            cy="36"
            rx="68"
            ry="13"
            fill="#143520"
            fillOpacity="0.52"
            stroke="#68f12b"
            strokeOpacity="0.85"
            strokeWidth="1.6"
          />
          <ellipse
            cx="370"
            cy="36"
            rx="105"
            ry="20"
            fill="none"
            stroke="#dad0a7"
            strokeOpacity="0.35"
            strokeDasharray="6 5"
            strokeWidth="1.1"
          />
          <text x="235" y="25" fill="#68f12b" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            def
          </text>
          <text x="486" y="23" fill="#f4f3eb" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">
            class
          </text>
          <text x="262" y="54" fill="#dad0a7" fontSize="10" fontFamily="JetBrains Mono, monospace">
            async
          </text>
          <text x="464" y="54" fill="#68f12b" fontSize="10" fontFamily="JetBrains Mono, monospace">
            -&gt; {'{ }'}
          </text>

          {/* Vertical Stamping Beams */}
          {nodes
            .filter((n) => n.accent)
            .map((n) => {
              const p = posById.get(n.id)!;
              return (
                <line
                  key={`beam-${n.id}`}
                  x1="370"
                  y1="38"
                  x2={p.sx}
                  y2={p.sy - Math.round(n.height * 5.2)}
                  stroke="#68f12b"
                  strokeOpacity="0.38"
                  strokeWidth="1.8"
                  strokeDasharray="4 4"
                />
              );
            })}
        </g>

        {[0, 1, 2, 3].map((tier) => {
          const y = 315 - tier * 64;
          return (
            <ellipse
              key={tier}
              cx="370"
              cy={y}
              rx="235"
              ry="32"
              fill="#0a1f10"
              fillOpacity="0.72"
              stroke={tier === 3 ? '#f4f3eb' : tier === 2 ? '#dad0a7' : '#309d47'}
              strokeOpacity="0.48"
              strokeWidth="1.25"
            />
          );
        })}

        {edges.map((e, i) => {
          const p0 = posById.get(e.source);
          const p1 = posById.get(e.target);
          if (!p0 || !p1) return null;
          const mx = (p0.sx + p1.sx) / 2;
          const my = Math.min(p0.sy, p1.sy) - 24;
          return (
            <path
              key={`${e.source}-${e.target}-${i}`}
              d={`M ${p0.sx} ${p0.sy - 14} Q ${mx} ${my} ${p1.sx} ${p1.sy - 14}`}
              fill="none"
              stroke={e.primary ? '#68f12b' : '#dad0a7'}
              strokeOpacity={e.primary ? 0.92 : 0.28}
              strokeWidth={e.primary ? 2 : 1.1}
            />
          );
        })}

        {nodes.map((node) => {
          const pos = posById.get(node.id)!;
          const h = Math.round(node.height * 5.2);
          const fill = node.accent
            ? '#68f12b'
            : node.tier === 3
            ? '#f4f3eb'
            : node.tier === 2
            ? '#dad0a7'
            : node.tier === 1
            ? '#309d47'
            : '#195f2d';
          return (
            <rect
              key={node.id}
              x={pos.sx - 10}
              y={pos.sy - h}
              width="20"
              height={h}
              rx={node.kind === 'class' ? '2' : '6'}
              fill={fill}
              stroke="#07160c"
              strokeWidth="1.3"
            />
          );
        })}
      </svg>
    </div>
  );
};

export const StrataShowcase: React.FC<StrataShowcaseProps> = ({ externalReplaySeq = 0 }) => {
  const sectionRef = useRef<HTMLElement>(null);
  const [shouldLoad3D, setShouldLoad3D] = useState(false);
  const [hasWebGL] = useState<boolean>(() => supportsWebGL());
  const [buildRunId, setBuildRunId] = useState<number>(1);
  const [buildPhase, setBuildPhase] = useState<StrataBuildPhase>('ready');

  const handleReplayBuild = () => {
    setBuildPhase('parsing');
    setBuildRunId((prev) => prev + 1);
  };

  useEffect(() => {
    if (externalReplaySeq > 0) {
      setBuildPhase('parsing');
      setBuildRunId((prev) => prev + 1);
    }
  }, [externalReplaySeq]);

  useEffect(() => {
    if (hasWebGL && shouldLoad3D) return;
    if (buildPhase === 'ready') return;
    const t = window.setTimeout(() => setBuildPhase('ready'), 450);
    return () => window.clearTimeout(t);
  }, [hasWebGL, shouldLoad3D, buildPhase]);

  useEffect(() => {
    if (!hasWebGL) return;
    const target = sectionRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setShouldLoad3D(true);
          observer.disconnect();
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasWebGL]);

  return (
    <section
      id="strata"
      ref={sectionRef}
      data-testid="strata-showcase-section"
      className="py-16 md:py-24 relative chande-perforated scroll-mt-24"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-8">
        <div className="max-w-3xl mb-8 text-left">
          <h2 className="text-3xl sm:text-5xl font-black tracking-tight text-[#0a1f10] font-display uppercase leading-[1.02]">
            Watch Raw Code{' '}
            <span className="highlight-sweep">Become Architecture</span>
          </h2>
          <p className="mt-4 text-base sm:text-lg text-[#243d2c] leading-relaxed font-sans">
            Inside the studio, every repo opens into a crisp 2D Layered Flow with a 3-column Call-Chain Trace — and flips to this interactive 3D architecture map on demand. Drag below to orbit.
          </p>
        </div>

        {/* Full-Bleed Cinema 3D Stage */}
        <div className="editorial-plate-dark rounded-2xl p-3 sm:p-4">
          <div className="relative">
            {hasWebGL && shouldLoad3D ? (
              <Suspense
                fallback={
                  <IsometricStrataFallback nodes={STRATA_NODES} edges={STRATA_EDGES} />
                }
              >
                <LazyStrataShowcaseCanvas
                  nodes={STRATA_NODES}
                  edges={STRATA_EDGES}
                  buildRunId={buildRunId}
                  onBuildPhaseChange={setBuildPhase}
                />
              </Suspense>
            ) : (
              <IsometricStrataFallback nodes={STRATA_NODES} edges={STRATA_EDGES} />
            )}

            {/* Quiet Corner Replay Button */}
            <button
              type="button"
              data-testid="strata-replay-build-btn"
              onClick={handleReplayBuild}
              aria-label="Replay 3D construction animation"
              className="absolute top-3 right-3 z-10 inline-flex items-center gap-1.5 px-3 min-h-[34px] rounded-lg bg-[#0a1f10]/90 hover:bg-[#143520] border border-[#dad0a7]/35 hover:border-[#68f12b] text-[#f4f3eb] hover:text-[#68f12b] font-mono text-xs cursor-pointer transition-colors"
            >
              <ArrowCounterClockwise size={13} weight="bold" className="text-[#68f12b]" />
              <span>Replay</span>
            </button>
          </div>

          {/* Single Clean Synced Story Bar */}
          <div className="mt-3 px-2 py-1.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p
              data-testid="strata-story-caption"
              aria-live="polite"
              className="font-mono text-xs sm:text-sm text-[#f4f3eb] flex items-center gap-2.5"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 bg-[#68f12b] ${
                  buildPhase === 'ready' ? '' : 'animate-pulse'
                }`}
              />
              <span>{STORY_CAPTIONS[buildPhase]}</span>
            </p>

            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-[#dad0a7] shrink-0">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-[#f4f3eb]" /> Entrypoints
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-[#dad0a7]" /> Core Flows
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-[#309d47]" /> Shared Modules
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-[#195f2d] border border-[#dad0a7]/40" /> Foundations
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
