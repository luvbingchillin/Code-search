import React, { useMemo, useRef, useState } from 'react';
import { GITHUB_REPO_URL } from './Navbar';
import { GithubIcon } from './GithubIcon';
import {
  ArrowRight,
  Check,
  CheckCircle,
  Copy,
  FileCode,
  GitBranch,
  LocalEngineIcon,
  MagnifyingGlass,
  StrataIcon,
} from './ShowcaseIcons';
import { runLocalShowcaseSearch } from '../data/liveSearchFixtures';

interface HeroProps {
  onExploreStrata?: () => void;
}

const PRESET_QUESTIONS = [
  { label: 'How are redirects handled?', query: 'Session.send redirect' },
  { label: 'Find HTTPAdapter', query: 'HTTPAdapter retry' },
  { label: 'Go router entrypoint', query: 'Engine.ServeHTTP' },
];

export const Hero: React.FC<HeroProps> = ({ onExploreStrata }) => {
  const [copiedClone, setCopiedClone] = useState(false);
  const [query, setQuery] = useState('Session.send redirect');
  const copyTimerRef = useRef<number | null>(null);
  const cloneCommand = `git clone ${GITHUB_REPO_URL}.git`;

  const hasWebGPU = useMemo(() => {
    return (
      typeof navigator !== 'undefined' &&
      'gpu' in navigator &&
      Boolean((navigator as Navigator & { gpu?: unknown }).gpu)
    );
  }, []);

  const handleCopyClone = async () => {
    try {
      await navigator.clipboard?.writeText(cloneCommand);
      setCopiedClone(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedClone(false), 2000);
    } catch {
      // Clipboard may be unavailable
    }
  };

  const { hits, elapsedMs } = useMemo(
    () => runLocalShowcaseSearch(query, 'hybrid'),
    [query]
  );

  return (
    <section
      id="hero"
      className="relative pt-8 pb-16 md:pt-14 md:pb-24 overflow-x-clip"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-8">
        {/* Benefit-First Editorial Top Spread */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start mb-10">
          <div className="lg:col-span-7 text-left">
            <h1 className="text-4xl sm:text-6xl lg:text-[64px] font-black tracking-tight text-[#0a1f10] leading-[1.04] font-display uppercase">
              <span className="block">Understand Any Codebase.</span>
              <span className="highlight-sweep highlight-sweep-intro">
                Never Leave Your Machine.
              </span>
            </h1>
          </div>

          <div className="lg:col-span-5 lg:pt-1.5 space-y-4 text-left">
            <p className="text-base sm:text-lg text-[#243d2c] leading-relaxed font-sans">
              Instant local code search, interactive 3D architecture maps, and optional on-device AI — built for developers who don&apos;t want to upload their code to the cloud.
            </p>

            {/* Primary Actions */}
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="github-hero-cta"
                className="acid-btn inline-flex items-center justify-center gap-2 px-5 h-11 rounded-xl text-sm font-mono uppercase tracking-wide"
              >
                <GithubIcon className="w-4 h-4 text-[#0a1f10]" />
                <span>Get Started on GitHub</span>
                <ArrowRight size={15} weight="bold" />
              </a>

              <a
                href="#strata"
                onClick={() => {
                  window.setTimeout(() => onExploreStrata?.(), 420);
                }}
                className="inline-flex items-center justify-center gap-2 px-5 h-11 rounded-xl bg-[#0a1f10] hover:bg-[#143520] text-[#f4f3eb] border border-[#0a1f10] font-mono font-bold text-xs uppercase tracking-wider transition-colors"
              >
                <StrataIcon size={15} className="text-[#68f12b]" />
                <span>Explore 3D Map</span>
              </a>
            </div>

            {/* Compact Clone Bar */}
            <div className="flex items-center gap-2 p-1.5 rounded-xl bg-[#0a1f10] border border-[#dad0a7]/35 shadow-sm">
              <div className="flex-1 flex items-center gap-2 px-2.5 text-xs font-mono text-[#dad0a7] overflow-x-auto whitespace-nowrap">
                <span className="text-[#68f12b] select-none font-bold">$</span>
                <code className="text-[#f4f3eb] select-all">{cloneCommand}</code>
              </div>
              <button
                type="button"
                onClick={handleCopyClone}
                data-testid="copy-clone-btn"
                aria-label="Copy git clone command"
                className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-[#143520] hover:bg-[#1e4b2e] border border-[#68f12b]/40 text-[#68f12b] text-xs font-mono font-bold cursor-pointer shrink-0"
              >
                {copiedClone ? <Check size={14} weight="bold" /> : <Copy size={14} weight="regular" />}
                <span>{copiedClone ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            {/* Quiet 1-Line Live Browser Readiness Pill */}
            <div
              data-testid="hero-readiness-pill"
              className="inline-flex items-center gap-2 text-xs font-mono text-[#243d2c]"
            >
              {hasWebGPU ? (
                <>
                  <LocalEngineIcon size={14} className="text-[#195f2d] shrink-0" />
                  <span>Your browser supports local GPU AI · 0 bytes sent to cloud</span>
                </>
              ) : (
                <>
                  <CheckCircle size={15} weight="duotone" className="text-[#195f2d] shrink-0" />
                  <span>Instant local search ready · 0 bytes sent to cloud</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Simple, Instant Try-It Search Bar */}
        <div
          data-testid="hero-live-search-console"
          className="editorial-plate-dark rounded-2xl overflow-hidden"
        >
          <div className="p-4 sm:p-5 bg-[#0a1f10] space-y-3">
            <div className="relative flex items-center">
              <MagnifyingGlass
                size={16}
                weight="bold"
                className="text-[#68f12b] absolute left-3.5 pointer-events-none"
              />
              <input
                type="text"
                data-testid="hero-search-input"
                aria-label="Try searching sample open-source repositories"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ask a question or search a symbol (e.g. redirect, HTTPAdapter, ServeHTTP)..."
                className="w-full bg-[#040e07] border border-[#dad0a7]/35 focus:border-[#68f12b] rounded-xl pl-10 pr-32 py-2.5 text-sm font-mono text-[#f4f3eb] placeholder:text-[#dad0a7]/65"
              />
              <span
                data-testid="hero-search-latency"
                className="absolute right-3 px-2 py-0.5 rounded bg-[#143520] text-[#68f12b] font-mono text-[11px] font-bold tabular-nums"
              >
                {hits.length} {hits.length === 1 ? 'hit' : 'hits'} · {elapsedMs}ms
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <span className="text-[#dad0a7]">Try a question:</span>
              {PRESET_QUESTIONS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  data-testid={`hero-preset-${preset.label}`}
                  onClick={() => setQuery(preset.query)}
                  className={`px-3 min-h-[30px] rounded-lg border cursor-pointer transition-colors ${
                    query === preset.query
                      ? 'bg-[#68f12b] text-[#0a1f10] border-[#68f12b] font-bold'
                      : 'bg-[#07160c] hover:bg-[#143520] border-[#dad0a7]/30 text-[#f4f3eb]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Perforated Results Well */}
          <div className="chande-perforated-dark p-4 sm:p-5 bg-[#07160c]">
            {hits.length === 0 ? (
              <div className="p-4 text-center font-mono text-xs text-[#dad0a7]">
                No matches found in this mini preview for &ldquo;{query}&rdquo;. Try one of the preset questions above.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {hits.slice(0, 4).map(({ record }) => (
                  <article
                    key={record.id}
                    data-testid={`hero-hit-${record.id}`}
                    className="rounded-xl bg-[#040e07] border border-[#dad0a7]/30 overflow-hidden flex flex-col"
                  >
                    <div className="px-3 py-2 bg-[#0a1f10] border-b border-[#dad0a7]/20 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <FileCode size={13} weight="duotone" className="text-[#68f12b] shrink-0" />
                        <span className="text-[#68f12b] font-bold truncate">{record.symbol}</span>
                        <span className="text-[#dad0a7]/75 shrink-0 tabular-nums">
                          L{record.startLine}–{record.endLine}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#143520] text-[#dad0a7] text-[10px] shrink-0">
                        <GitBranch size={11} weight="regular" className="text-[#68f12b]" />
                        <span>{record.repo}</span>
                      </span>
                    </div>

                    <div className="px-3 py-2 text-[11.5px] font-mono text-[#f4f3eb] space-y-0.5 overflow-x-auto flex-1">
                      {record.lines.slice(0, 3).map((l) => (
                        <div key={l.line} className="flex items-start gap-2.5 whitespace-pre">
                          <span className="w-8 text-right text-[#dad0a7]/70 select-none tabular-nums shrink-0">
                            {l.line}
                          </span>
                          <code className="text-[#f4f3eb]">{l.text}</code>
                        </div>
                      ))}
                    </div>

                    <div className="px-3 py-2 bg-[#08190e] border-t border-[#dad0a7]/15 text-xs font-sans text-[#dad0a7]">
                      {record.summary}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
