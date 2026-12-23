import React, { useEffect, useRef, useState, useId } from 'react';
import { ShieldCheck } from './ShowcaseIcons';

interface TrackingEyeProps {
  label?: string;
  sublabel?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const TrackingEye: React.FC<TrackingEyeProps> = ({
  label = 'Cloud AI Snooping',
  sublabel = 'Hover or click to block externally',
  size = 'md',
  className = '',
}) => {
  const clipId = useId().replace(/:/g, '');
  const containerRef = useRef<HTMLButtonElement>(null);
  const pupilGroupRef = useRef<SVGGElement>(null);
  const lidRef = useRef<SVGGElement>(null);

  const [isHovered, setIsHovered] = useState(false);
  const [isShutterLocked, setIsShutterLocked] = useState(false);

  const isBlocked = isHovered || isShutterLocked;
  const isBlockedRef = useRef(isBlocked);
  isBlockedRef.current = isBlocked;

  const W = 70;
  const H = 42;
  const CX = 34.2;
  const CY = 21.1;
  const RX = 28.9;
  const RY = 15.3;
  const PR = 12.4;
  const ALMOND = `M${CX - RX} ${CY} Q${CX} ${CY - 2 * RY} ${CX + RX} ${CY} Q${CX} ${CY + 2 * RY} ${CX - RX} ${CY} Z`;
  const DX = RX * 0.42;

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) return;

    let rafId = 0;
    let isVisible = false;
    let targetX = 0;
    let targetY = 0;
    let currentX = 0;
    let currentY = 0;
    let cachedCenter = { x: 0, y: 0 };
    let viewportHalfW = 480;

    const refreshGeometry = () => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      cachedCenter = {
        x: rect.left + (CX / W) * rect.width,
        y: rect.top + (CY / H) * rect.height,
      };
      viewportHalfW = Math.max(240, window.innerWidth * 0.35);
    };

    refreshGeometry();

    if (lidRef.current && typeof lidRef.current.animate === 'function') {
      lidRef.current.animate(
        [
          { transform: 'scaleY(0.05)', opacity: 0 },
          { transform: 'scaleY(0.05)', opacity: 1, offset: 0.15 },
          { transform: 'scaleY(1)', opacity: 1 },
        ],
        { duration: 520, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
    }

    const step = () => {
      rafId = 0;
      if (!isVisible || isBlockedRef.current) return;

      const dx = targetX - currentX;
      const dy = targetY - currentY;
      currentX += dx * 0.18;
      currentY += dy * 0.18;

      if (pupilGroupRef.current) {
        pupilGroupRef.current.style.transform = `translate3d(${currentX.toFixed(2)}px, ${currentY.toFixed(2)}px, 0)`;
      }

      if (Math.abs(dx) >= 0.05 || Math.abs(dy) >= 0.05) {
        rafId = requestAnimationFrame(step);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isVisible || isBlockedRef.current) return;
      const vx = e.clientX - cachedCenter.x;
      const vy = e.clientY - cachedCenter.y;
      const dist = Math.hypot(vx, vy) || 1;
      const damp = Math.min(1, dist / viewportHalfW);
      targetX = (vx / dist) * damp * DX;
      targetY = (vy / dist) * damp * RY * 0.35;
      if (rafId === 0) {
        rafId = requestAnimationFrame(step);
      }
    };

    let scrollRaf = 0;
    const handleScroll = () => {
      if (!isVisible || scrollRaf !== 0) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        refreshGeometry();
      });
    };

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined' && containerRef.current) {
      observer = new IntersectionObserver(
        (entries) => {
          isVisible = Boolean(entries[0]?.isIntersecting);
          if (isVisible) {
            refreshGeometry();
          } else if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
          }
        },
        { threshold: 0.05 }
      );
      observer.observe(containerRef.current);
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      resizeObserver = new ResizeObserver(refreshGeometry);
      resizeObserver.observe(containerRef.current);
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('scroll', handleScroll);
      observer?.disconnect();
      resizeObserver?.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
    };
  }, [CX, CY, DX, H, RY, W]);

  const sizeClasses = {
    sm: 'w-16 h-10',
    md: 'w-24 h-14',
    lg: 'w-32 h-20',
  };

  return (
    <button
      ref={containerRef}
      type="button"
      data-testid="tracking-eye-shutter-toggle"
      aria-pressed={isShutterLocked}
      data-dark-surface="true"
      onClick={() => setIsShutterLocked((prev) => !prev)}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className={`group relative inline-flex items-center gap-3.5 p-3 rounded-xl bg-[#06150b] border text-left cursor-pointer transition-colors ${
        isBlocked ? 'border-[#68f12b]' : 'border-[#68f12b]/40 hover:border-[#68f12b]'
      } shadow-md ${className}`}
    >
      <div className={`relative ${sizeClasses[size]} shrink-0 rounded-lg overflow-hidden bg-[#040e07] border border-[#dad0a7]/25 flex items-center justify-center`}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="w-full h-full overflow-visible"
          aria-hidden="true"
        >
          <defs>
            <clipPath id={`eyeclip-${clipId}`}>
              <path d={ALMOND} />
            </clipPath>
          </defs>

          <g
            ref={lidRef}
            className={`transition-transform duration-150 ${isBlocked ? 'scale-y-[0.05]' : 'scale-y-100'}`}
            style={{
              transformBox: 'view-box',
              transformOrigin: `${CX}px ${CY}px`,
            }}
          >
            <path d={ALMOND} fill="#f8e7bf" stroke="#dad0a7" strokeWidth="0.6" />
            <g clipPath={`url(#eyeclip-${clipId})`}>
              <g ref={pupilGroupRef} className="transition-none">
                <circle cx={CX} cy={CY} r={PR} fill="#0a1f10" />
                <circle
                  cx={CX}
                  cy={CY}
                  r={PR * 0.72}
                  fill="none"
                  stroke="#68f12b"
                  strokeWidth="1.4"
                  opacity="0.9"
                />
                <circle cx={CX} cy={CY} r={PR * 0.45} fill="#0a1f10" />
                <circle cx={CX - 3.5} cy={CY - 3.5} r={2.2} fill="#ffffff" opacity="0.95" />
              </g>
            </g>
          </g>
        </svg>

        {/* Mechanical Air-Gap Blast Shutter */}
        <div
          aria-hidden={!isBlocked}
          className={`absolute inset-0 flex flex-col items-center justify-center bg-[#0a1f10] border-b-2 border-[#68f12b] transition-transform duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
            isBlocked ? 'translate-y-0' : '-translate-y-full'
          }`}
          style={{
            backgroundImage:
              'repeating-linear-gradient(180deg, rgba(104, 241, 43, 0.08) 0px, rgba(104, 241, 43, 0.08) 2px, transparent 2px, transparent 6px)',
          }}
        >
          <ShieldCheck size={16} weight="duotone" className="text-[#68f12b]" />
          <span className="font-mono text-[8px] font-bold text-[#68f12b] uppercase tracking-wider mt-0.5">
            LOCKED
          </span>
        </div>

        <span
          className={`absolute top-1 right-1 z-20 inline-flex rounded-full h-2 w-2 ${
            isBlocked ? 'bg-[#68f12b]' : 'bg-red-400'
          }`}
          aria-hidden="true"
        />
      </div>

      <div className="flex flex-col text-left">
        <span
          className={`text-[11px] font-mono font-bold uppercase tracking-wider ${
            isBlocked ? 'text-[#68f12b]' : 'text-[#f8e7bf]'
          }`}
        >
          {isBlocked ? 'BLOCKED · LOCAL ONLY' : label}
        </span>
        <span className="text-xs font-mono text-[#dad0a7]">
          {isShutterLocked
            ? 'Privacy shutter locked · Click to open'
            : isHovered
            ? 'Cloud tracking blocked · Click to lock'
            : sublabel}
        </span>
      </div>
    </button>
  );
};
