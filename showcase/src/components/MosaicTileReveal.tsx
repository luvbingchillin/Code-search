import React, { useRef, useEffect, useState, useCallback } from 'react';
import { Eye, EyeSlash } from './ShowcaseIcons';

export const MosaicTileReveal: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isRevealed, setIsRevealed] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  });
  const [isHovered, setIsHovered] = useState(false);

  const mouseRef = useRef<{ x: number; y: number; active: boolean }>({
    x: -9999,
    y: -9999,
    active: false,
  });
  const wakeRenderRef = useRef<(() => void) | null>(null);

  const isRevealedRef = useRef<boolean>(isRevealed);
  isRevealedRef.current = isRevealed;

  useEffect(() => {
    wakeRenderRef.current?.();
  }, [isRevealed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let animId = 0;
    let isVisible = true;
    let width = 0;
    let height = 0;
    let cachedRect: DOMRect | null = null;

    const chandePalette = [
      '#07160c',
      '#0a2212',
      '#0e3218',
      '#134721',
      '#195f2d',
      '#21793a',
      '#309d47',
      '#5cf11e',
      '#68f12b',
    ];

    const TILE_SIZE = 22;
    const GAP = 2.5;
    const RADIUS = 3;
    const HOVER_RADIUS = 95;

    // Pre-render the 9 tile variants once onto tiny offscreen canvases for 8x faster blitting
    const createStamp = (fill: string, stud: string, dpr: number): HTMLCanvasElement | null => {
      if (typeof document === 'undefined') return null;
      const off = document.createElement('canvas');
      off.width = Math.ceil(TILE_SIZE * dpr);
      off.height = Math.ceil(TILE_SIZE * dpr);
      const octx = off.getContext('2d');
      if (!octx) return null;
      octx.scale(dpr, dpr);
      octx.beginPath();
      if (typeof octx.roundRect === 'function') {
        octx.roundRect(0.5, 0.5, TILE_SIZE - 1, TILE_SIZE - 1, RADIUS);
      } else {
        octx.rect(0.5, 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
      }
      octx.fillStyle = fill;
      octx.fill();
      octx.lineWidth = 1;
      octx.strokeStyle = 'rgba(233, 255, 209, 0.2)';
      octx.stroke();

      octx.beginPath();
      octx.arc(TILE_SIZE / 2, TILE_SIZE / 2, 1.8, 0, Math.PI * 2);
      octx.fillStyle = stud;
      octx.globalAlpha = 0.75;
      octx.fill();
      return off;
    };

    interface Tile {
      baseX: number;
      baseY: number;
      currX: number;
      currY: number;
      scale: number;
      alpha: number;
      color: string;
      stamp: HTMLCanvasElement | null;
    }

    let tiles: Tile[] = [];

    const initTiles = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = container.clientWidth || 300;
      height = container.clientHeight || 128;
      cachedRect = container.getBoundingClientRect();

      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const stampsLow = chandePalette.map((c) => createStamp(c, '#309d47', dpr));
      const stampsHigh = chandePalette.map((c) => createStamp(c, '#68f12b', dpr));

      const step = TILE_SIZE + GAP;
      const cols = Math.ceil(width / step) + 1;
      const rows = Math.ceil(height / step) + 1;

      tiles = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = c * step;
          const y = r * step;
          const colRatio = c / cols;
          const colorIdx = Math.floor(colRatio * (chandePalette.length - 1)) % chandePalette.length;
          tiles.push({
            baseX: x,
            baseY: y,
            currX: x,
            currY: y,
            scale: 1,
            alpha: 0.98,
            color: chandePalette[colorIdx],
            stamp: colRatio > 0.5 ? stampsHigh[colorIdx] : stampsLow[colorIdx],
          });
        }
      }
    };

    const drawFrame = (force = false) => {
      animId = 0;
      if (!isVisible && !force) return;

      ctx.clearRect(0, 0, width, height);
      if (isRevealedRef.current) return;

      const mx = mouseRef.current.x;
      const my = mouseRef.current.y;
      const mouseActive = mouseRef.current.active && !prefersReducedMotion;
      let stillMoving = false;

      for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i];
        let targetX = t.baseX;
        let targetY = t.baseY;
        let targetScale = 1;
        let targetAlpha = 0.98;

        if (mouseActive) {
          const dx = t.baseX + TILE_SIZE / 2 - mx;
          const dy = t.baseY + TILE_SIZE / 2 - my;
          const dist = Math.hypot(dx, dy);

          if (dist < HOVER_RADIUS) {
            const norm = dist / HOVER_RADIUS;
            const infl = (1 - norm) * (1 - norm);
            const push = infl * 22;
            const dirX = dist > 1e-3 ? dx / dist : 0;
            const dirY = dist > 1e-3 ? dy / dist : 0;
            targetX += dirX * push;
            targetY += dirY * push;
            targetScale = Math.max(0.08, norm * norm);
            targetAlpha = Math.max(0, Math.pow(norm, 2.0) - 0.05);
          }
        }

        const dx = targetX - t.currX;
        const dy = targetY - t.currY;
        const ds = targetScale - t.scale;
        const da = targetAlpha - t.alpha;

        t.currX += dx * 0.22;
        t.currY += dy * 0.22;
        t.scale += ds * 0.22;
        t.alpha += da * 0.25;

        if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1 || Math.abs(ds) > 0.01 || Math.abs(da) > 0.01) {
          stillMoving = true;
        }

        if (t.alpha <= 0.02 || t.scale <= 0.05) continue;

        const size = TILE_SIZE * t.scale;
        const renderX = t.currX + (TILE_SIZE - size) / 2;
        const renderY = t.currY + (TILE_SIZE - size) / 2;

        ctx.globalAlpha = t.alpha;
        if (t.stamp) {
          ctx.drawImage(t.stamp, renderX, renderY, size, size);
        } else {
          ctx.fillStyle = t.color;
          ctx.fillRect(renderX, renderY, size, size);
        }
      }
      ctx.globalAlpha = 1;

      if (stillMoving && isVisible) {
        animId = requestAnimationFrame(() => drawFrame(false));
      }
    };

    const wake = () => {
      if (animId === 0 && isVisible) {
        animId = requestAnimationFrame(() => drawFrame(false));
      }
    };
    wakeRenderRef.current = wake;

    initTiles();
    drawFrame(true);

    const refreshRect = () => {
      if (isVisible) cachedRect = container.getBoundingClientRect();
    };
    window.addEventListener('scroll', refreshRect, { passive: true });

    const onLocalMove = (e: PointerEvent) => {
      if (isRevealed) return;
      const rect = cachedRect ?? container.getBoundingClientRect();
      cachedRect = rect;
      mouseRef.current.x = e.clientX - rect.left;
      mouseRef.current.y = e.clientY - rect.top;
      mouseRef.current.active = true;
      wake();
    };

    const onPointerEnter = () => {
      cachedRect = container.getBoundingClientRect();
    };

    container.addEventListener('pointerenter', onPointerEnter, { passive: true });
    container.addEventListener('pointermove', onLocalMove, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        initTiles();
        drawFrame(true);
      });
      resizeObserver.observe(container);
    }

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          isVisible = Boolean(entries[0]?.isIntersecting);
          if (isVisible) {
            cachedRect = container.getBoundingClientRect();
            wake();
          } else if (animId) {
            cancelAnimationFrame(animId);
            animId = 0;
          }
        },
        { threshold: 0.05 }
      );
      observer.observe(container);
    }

    return () => {
      wakeRenderRef.current = null;
      window.removeEventListener('scroll', refreshRect);
      container.removeEventListener('pointerenter', onPointerEnter);
      container.removeEventListener('pointermove', onLocalMove);
      if (animId) cancelAnimationFrame(animId);
      resizeObserver?.disconnect();
      observer?.disconnect();
    };
  }, []);

  const handlePointerEnter = useCallback(() => {
    setIsHovered(true);
  }, []);

  const handlePointerLeave = useCallback(() => {
    mouseRef.current.active = false;
    setIsHovered(false);
    wakeRenderRef.current?.();
  }, []);

  return (
    <div className="pt-1">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] font-mono">
        <span className="text-[#68f12b] font-bold uppercase tracking-wider">
          {isRevealed ? 'Call Chain Uncovered' : 'Hover or Toggle Mosaic to Reveal'}
        </span>
        <button
          type="button"
          data-testid="mosaic-reveal-toggle"
          aria-pressed={isRevealed}
          onClick={() => setIsRevealed((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-2.5 min-h-[28px] rounded-md bg-[#143520] hover:bg-[#1e4b2e] border border-[#68f12b]/40 text-[#f4f3eb] cursor-pointer transition-colors"
        >
          {isRevealed ? <EyeSlash size={13} weight="bold" /> : <Eye size={13} weight="bold" />}
          <span>{isRevealed ? 'Cover Tiles' : isHovered ? 'Pin Revealed' : 'Reveal'}</span>
        </button>
      </div>

      <div
        ref={containerRef}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        className="relative min-h-[8rem] sm:h-32 rounded-xl bg-[#040e07] border border-[#68f12b]/35 overflow-hidden cursor-crosshair select-none"
        style={{ contain: 'layout paint' }}
      >
        {/* Glowing 3-Hop Call-Circuit Diagram Underneath Tiles */}
        <div
          data-testid="mosaic-circuit-diagram"
          className="relative sm:absolute sm:inset-0 p-3 font-mono flex flex-col justify-center z-0"
        >
          <div className="text-[#68f12b] font-bold text-[10px] uppercase tracking-wider mb-2">
            3-Hop Static Call Circuit
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
            <div className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#0a1f10] border border-[#f4f3eb]/45">
              <div className="text-[11px] font-bold text-[#f4f3eb] truncate">Session.send()</div>
              <div className="text-[9px] text-[#dad0a7] truncate">sessions.py:703</div>
            </div>

            <svg width="26" height="14" viewBox="0 0 26 14" className="hidden sm:block shrink-0" aria-hidden="true">
              <line x1="1" y1="7" x2="21" y2="7" stroke="#68f12b" strokeWidth="1.6" strokeDasharray="3 2" />
              <polygon points="20,3.5 25,7 20,10.5" fill="#68f12b" />
            </svg>

            <div className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#143520] border border-[#68f12b]/75">
              <div className="text-[11px] font-bold text-[#68f12b] truncate">HTTPAdapter.send()</div>
              <div className="text-[9px] text-[#dad0a7] truncate">adapters.py:472</div>
            </div>

            <svg width="26" height="14" viewBox="0 0 26 14" className="hidden sm:block shrink-0" aria-hidden="true">
              <line x1="1" y1="7" x2="21" y2="7" stroke="#68f12b" strokeWidth="1.6" strokeDasharray="3 2" />
              <polygon points="20,3.5 25,7 20,10.5" fill="#68f12b" />
            </svg>

            <div className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#0a1f10] border border-[#dad0a7]/45">
              <div className="text-[11px] font-bold text-[#dad0a7] truncate">urlopen()</div>
              <div className="text-[9px] text-[#dad0a7]/80 truncate">poolmanager.py</div>
            </div>
          </div>
        </div>

        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className={`absolute inset-0 z-10 transition-opacity duration-200 ${
            isRevealed ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
          }`}
        />
      </div>
    </div>
  );
};
