import React, { useEffect, useMemo, useRef, useState } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-python';
import { CheckCircle, Magnet, Scissors, WarningOctagon } from './ShowcaseIcons';

interface CodeStrip {
  id: string;
  stripClass: string;
  tornBadge: string;
  lines: Array<{ num: string; code: string }>;
}

const FUNCTION_STRIPS: CodeStrip[] = [
  {
    id: 'strip-1',
    stripClass: 'torn-strip-1',
    tornBadge: 'CHUNK #1 · SENT TO AI',
    lines: [
      { num: '01', code: 'def send(self, request, **kwargs):' },
      { num: '02', code: '    """Send a given PreparedRequest."""' },
      { num: '03', code: '    kwargs.setdefault("stream", self.stream)' },
    ],
  },
  {
    id: 'strip-2',
    stripClass: 'torn-strip-2',
    tornBadge: 'DROPPED FRAGMENT',
    lines: [
      { num: '04', code: '    kwargs.setdefault("verify", self.verify)' },
      { num: '05', code: '    adapter = self.get_adapter(url=request.url)' },
      { num: '06', code: '    r = adapter.send(request, **kwargs)' },
    ],
  },
  {
    id: 'strip-3',
    stripClass: 'torn-strip-3',
    tornBadge: 'NEVER READ BY AI',
    lines: [
      { num: '07', code: '    r.elapsed = timedelta(seconds=preferred_clock() - start)' },
      { num: '08', code: '    return dispatch_hook("response", hooks, r, **kwargs)' },
    ],
  },
];

function highlightLine(code: string): string {
  try {
    return Prism.highlight(code, Prism.languages.python, 'python');
  } catch {
    return code;
  }
}

const JaggedTearEdge: React.FC<{ flip?: boolean; hidden: boolean }> = ({ flip = false, hidden }) => (
  <div
    aria-hidden="true"
    className={`seam-collapse-grid ${hidden ? 'is-stitched' : ''}`}
  >
    <div className="seam-collapse-inner">
      <svg
        viewBox="0 0 600 12"
        preserveAspectRatio="none"
        className={`w-full h-2.5 block ${flip ? 'rotate-180' : ''}`}
      >
        <polygon
          points="0,0 600,0 600,3 580,11 558,2 534,10 510,3 485,11 460,2 435,11 410,3 384,10 358,2 332,11 305,3 278,11 252,2 226,10 198,3 172,11 145,2 118,10 92,3 65,11 38,2 16,10 0,3"
          fill="#0a1f10"
        />
        <polyline
          points="0,3 16,10 38,2 65,11 92,3 118,10 145,2 172,11 198,3 226,10 252,2 278,11 305,3 332,11 358,2 384,10 410,3 435,11 460,2 485,11 510,3 534,10 558,2 580,11 600,3"
          fill="none"
          stroke="#f87171"
          strokeOpacity="0.65"
          strokeWidth="1.3"
        />
      </svg>
    </div>
  </div>
);

export const ChunkComparisonVisualizer: React.FC = () => {
  const stageRef = useRef<HTMLDivElement>(null);
  const [isLockedSnapped, setIsLockedSnapped] = useState(false);
  const [isStageHovered, setIsStageHovered] = useState(false);
  // Start intact off-screen in real browsers so the visitor watches the function tear apart upon scrolling into view
  const [hasTornOnScroll, setHasTornOnScroll] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      return true;
    }
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return true;
    }
    return false;
  });

  useEffect(() => {
    if (hasTornOnScroll) return;
    const el = stageRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    let tearTimer: number | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && entry.isIntersecting && entry.intersectionRatio >= 0.15) {
          observer.disconnect();
          tearTimer = window.setTimeout(() => {
            setHasTornOnScroll(true);
          }, 220);
        }
      },
      { threshold: [0.15] }
    );
    observer.observe(el);

    return () => {
      observer.disconnect();
      if (tearTimer !== null) window.clearTimeout(tearTimer);
    };
  }, [hasTornOnScroll]);

  const isSnapped = !hasTornOnScroll || isLockedSnapped || isStageHovered;

  const toggleStageSnap = () => {
    if (!hasTornOnScroll) {
      setHasTornOnScroll(true);
      setIsLockedSnapped(false);
      setIsStageHovered(false);
      return;
    }
    if (isLockedSnapped) {
      setIsLockedSnapped(false);
      setIsStageHovered(false);
    } else {
      setIsLockedSnapped(true);
    }
  };

  const highlightedStrips = useMemo(
    () =>
      FUNCTION_STRIPS.map((strip) => ({
        ...strip,
        renderedLines: strip.lines.map((l) => ({
          ...l,
          html: highlightLine(l.code),
        })),
      })),
    []
  );

  return (
    <section
      id="comparison"
      className="py-16 md:py-24 relative chande-perforated scroll-mt-24"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
          <div className="max-w-2xl text-left">
            <h2 className="text-3xl sm:text-5xl font-black tracking-tight text-[#0a1f10] font-display uppercase leading-[1.02]">
              Stop Feeding AI{' '}
              <span className="highlight-sweep">Shredded Code</span>
            </h2>
            <p className="mt-4 text-base sm:text-lg text-[#243d2c] leading-relaxed font-sans">
              Standard tools slice files at arbitrary character counts, ripping security checks and return values away from the function signature. Hover or snap the strips below to see how CodeSeek reads code.
            </p>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              data-testid="snap-ast-btn"
              aria-pressed={isLockedSnapped}
              onClick={toggleStageSnap}
              className={`inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl font-mono text-xs uppercase tracking-wider cursor-pointer ${
                isLockedSnapped
                  ? 'bg-[#0a1f10] text-[#68f12b] border border-[#0a1f10] font-bold'
                  : 'acid-btn'
              }`}
            >
              {isLockedSnapped ? (
                <>
                  <Scissors size={15} weight="duotone" />
                  <span>Tear Apart Again</span>
                </>
              ) : (
                <>
                  <Magnet size={15} weight="duotone" />
                  <span>Snap Whole Function</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Stationary Outer Hit-Box Stage (prevents pointer-edge hover flicker) */}
        <div
          ref={stageRef}
          role="button"
          tabIndex={0}
          aria-pressed={isSnapped}
          aria-label={isSnapped ? 'Tear function apart to inspect naive slicing' : 'Snap function back together as whole AST node'}
          data-testid="torn-blueprint-stage"
          onPointerEnter={() => setIsStageHovered(true)}
          onPointerLeave={() => setIsStageHovered(false)}
          onClick={toggleStageSnap}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              toggleStageSnap();
            }
          }}
          className={`max-w-4xl mx-auto py-4 px-2 sm:px-6 cursor-pointer select-none ${
            isSnapped ? 'is-snapped' : ''
          }`}
        >
          <div
            className={`rounded-2xl transition-all duration-300 ${
              isSnapped
                ? 'border-2 border-[#68f12b]/80 bg-[#0a1f10] shadow-[0_22px_48px_rgba(10,31,16,0.24)] overflow-hidden'
                : 'border-2 border-transparent'
            }`}
          >
          {/* Strip 1 */}
          <div
            className={`torn-strip torn-strip-1 overflow-hidden ${
              isSnapped
                ? 'bg-[#07160c]'
                : 'bg-[#0a1f10] border border-red-400/50 rounded-t-2xl rounded-b-sm shadow-lg'
            }`}
          >
            <div className="px-4 sm:px-5 py-2.5 bg-[#040e07] border-b border-[#dad0a7]/20 flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
              <div className="flex items-center gap-2 text-[#f4f3eb]">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isSnapped ? 'bg-[#68f12b]' : 'bg-red-400'
                  }`}
                />
                <span className="font-bold">src/requests/sessions.py</span>
                <span className="text-[#dad0a7]/75">· Session.send</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                  isSnapped
                    ? 'bg-[#143520] text-[#68f12b] border border-[#68f12b]/45'
                    : 'bg-red-950 text-red-200 border border-red-400/45'
                }`}
              >
                {isSnapped ? 'Whole Function Blueprint' : highlightedStrips[0].tornBadge}
              </span>
            </div>

            <div className="px-4 sm:px-5 py-3 font-mono text-xs sm:text-[13px] leading-6 overflow-x-auto bg-[#0a1f10] text-[#f4f3eb]">
              {highlightedStrips[0].renderedLines.map((line) => (
                <div key={line.num} className="flex items-start gap-3 whitespace-pre">
                  <span className="w-6 text-right text-[#dad0a7]/60 tabular-nums shrink-0">
                    {line.num}
                  </span>
                  <code className="text-[#f4f3eb]" dangerouslySetInnerHTML={{ __html: line.html }} />
                </div>
              ))}
            </div>

            <JaggedTearEdge hidden={isSnapped} />
          </div>

          {/* Tear Gap #1 */}
          <div
            data-testid="chunk-cut-seam"
            aria-hidden={isSnapped}
            className={`seam-collapse-grid ${isSnapped ? 'is-stitched' : ''}`}
          >
            <div className="seam-collapse-inner">
              <div className="py-2.5 flex items-center justify-center gap-2 font-mono text-[11px] font-bold text-[#991b1b]">
                <span>✂ TORN AT 200-CHAR LIMIT — ADAPTER &amp; VERIFY LOGIC SEVERED</span>
              </div>
            </div>
          </div>

          {/* Strip 2 (Middle Fragment) */}
          <div
            className={`torn-strip torn-strip-2 overflow-hidden ${
              isSnapped
                ? 'bg-[#0a1f10] opacity-100'
                : 'bg-[#14090b] border border-red-400/45 rounded-md opacity-75 shadow-md'
            }`}
          >
            <JaggedTearEdge flip hidden={isSnapped} />

            <div
              className={`seam-collapse-grid ${isSnapped ? 'is-stitched' : ''}`}
              aria-hidden={isSnapped}
            >
              <div className="seam-collapse-inner">
                <div className="px-4 sm:px-5 pt-1.5 flex justify-end font-mono text-[10px]">
                  <span className="px-2 py-0.5 rounded bg-red-950/90 text-red-200 border border-red-400/40 font-bold">
                    {highlightedStrips[1].tornBadge}
                  </span>
                </div>
              </div>
            </div>

            <div className="px-4 sm:px-5 py-2.5 font-mono text-xs sm:text-[13px] leading-6 overflow-x-auto text-[#f4f3eb]">
              {highlightedStrips[1].renderedLines.map((line) => (
                <div key={line.num} className="flex items-start gap-3 whitespace-pre">
                  <span className="w-6 text-right text-[#dad0a7]/60 tabular-nums shrink-0">
                    {line.num}
                  </span>
                  {isSnapped ? (
                    <code className="text-[#f4f3eb]" dangerouslySetInnerHTML={{ __html: line.html }} />
                  ) : (
                    <code className="text-red-200/85 line-through decoration-red-400/60">
                      {line.code}
                    </code>
                  )}
                </div>
              ))}
            </div>

            <JaggedTearEdge hidden={isSnapped} />
          </div>

          {/* Tear Gap #2 */}
          <div
            aria-hidden={isSnapped}
            className={`seam-collapse-grid ${isSnapped ? 'is-stitched' : ''}`}
          >
            <div className="seam-collapse-inner">
              <div className="py-2.5 flex items-center justify-center gap-2 font-mono text-[11px] font-bold text-[#991b1b]">
                <span>✂ RETURN VALUE &amp; HOOKS LOST</span>
              </div>
            </div>
          </div>

          {/* Strip 3 (Bottom Return Fragment + Snapped Call Footer) */}
          <div
            className={`torn-strip torn-strip-3 overflow-hidden ${
              isSnapped
                ? 'bg-[#0a1f10] opacity-100'
                : 'bg-[#14090b] border border-red-400/45 rounded-b-2xl rounded-t-md opacity-65 shadow-md'
            }`}
          >
            <JaggedTearEdge flip hidden={isSnapped} />

            <div
              className={`seam-collapse-grid ${isSnapped ? 'is-stitched' : ''}`}
              aria-hidden={isSnapped}
            >
              <div className="seam-collapse-inner">
                <div className="px-4 sm:px-5 pt-1.5 flex justify-end font-mono text-[10px]">
                  <span className="px-2 py-0.5 rounded bg-red-950/90 text-red-200 border border-red-400/40 font-bold">
                    {highlightedStrips[2].tornBadge}
                  </span>
                </div>
              </div>
            </div>

            <div className="px-4 sm:px-5 py-3 font-mono text-xs sm:text-[13px] leading-6 overflow-x-auto text-[#f4f3eb]">
              {highlightedStrips[2].renderedLines.map((line) => (
                <div key={line.num} className="flex items-start gap-3 whitespace-pre">
                  <span className="w-6 text-right text-[#dad0a7]/60 tabular-nums shrink-0">
                    {line.num}
                  </span>
                  {isSnapped ? (
                    <code className="text-[#f4f3eb]" dangerouslySetInnerHTML={{ __html: line.html }} />
                  ) : (
                    <code className="text-red-200/85 line-through decoration-red-400/60">
                      {line.code}
                    </code>
                  )}
                </div>
              ))}
            </div>

            {/* Consequence & Linked Calls Footer */}
            <div
              data-testid="torn-consequence-banner"
              className={`px-4 sm:px-5 py-3 border-t flex flex-wrap items-center justify-between gap-2 font-mono text-xs transition-colors ${
                isSnapped
                  ? 'bg-[#07160c] border-[#68f12b]/35 text-[#68f12b]'
                  : 'bg-[#1a090c] border-red-400/30 text-red-200'
              }`}
            >
              {isSnapped ? (
                <>
                  <span className="inline-flex items-center gap-1.5 font-bold">
                    <CheckCircle size={15} weight="duotone" />
                    <span>All 8 lines &amp; return path preserved intact</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-[#143520] border border-[#68f12b]/40">
                      get_adapter()
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#143520] border border-[#68f12b]/40">
                      adapter.send()
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#143520] border border-[#68f12b]/40">
                      dispatch_hook()
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5 font-bold">
                    <WarningOctagon size={15} weight="duotone" className="text-red-400 shrink-0" />
                    <span>Standard chunking sends 3 lines — AI guesses the rest</span>
                  </span>
                  <span className="text-[11px] text-[#dad0a7]">Hover or click to snap whole</span>
                </>
              )}
            </div>
          </div>
          </div>
        </div>
      </div>
    </section>
  );
};
