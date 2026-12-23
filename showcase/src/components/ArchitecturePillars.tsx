import React, { useState } from 'react';
import { TrackingEye } from './TrackingEye';
import { MosaicTileReveal } from './MosaicTileReveal';
import { CallGraphIcon, MagnifyingGlass, Stack } from './ShowcaseIcons';

const REPO_GROUPS = [
  {
    id: 'all',
    label: 'All Grouped (3)',
    items: [
      { lang: 'Python', path: 'sessions.py · Session.send', badge: 'psf/requests' },
      { lang: 'TS + Go', path: 'nemoRuntimeBridge.ts · gin.go', badge: 'multi-lang' },
    ],
  },
  {
    id: 'requests',
    label: 'psf/requests',
    items: [
      { lang: 'Python', path: 'sessions.py · Session.send', badge: 'Redirects' },
      { lang: 'Python', path: 'adapters.py · HTTPAdapter', badge: 'Retries & TLS' },
    ],
  },
  {
    id: 'httpx',
    label: 'encode/httpx',
    items: [
      { lang: 'Python', path: '_client.py · AsyncClient.send', badge: 'Async HTTP/2' },
      { lang: 'Python', path: '_models.py · Cookies', badge: 'Cookie Jar' },
    ],
  },
  {
    id: 'gin',
    label: 'gin-gonic/gin',
    items: [
      { lang: 'Go', path: 'gin.go · Engine.ServeHTTP', badge: 'Entrypoint' },
      { lang: 'Go', path: 'routergroup.go · RouterGroup', badge: 'Middleware' },
    ],
  },
];

export const ArchitecturePillars: React.FC = () => {
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const activeGroup = REPO_GROUPS.find((g) => g.id === selectedGroupId) ?? REPO_GROUPS[0];

  return (
    <section
      id="architecture"
      className="py-16 md:py-24 relative chande-perforated scroll-mt-24"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-8">
        <div className="max-w-3xl mb-12 text-left">
          <h2 className="text-3xl sm:text-5xl font-black tracking-tight text-[#0a1f10] font-display uppercase leading-[1.02]">
            Built for Speed, Clarity, and{' '}
            <span className="highlight-sweep">Total Privacy</span>
          </h2>
          <p className="mt-4 text-base sm:text-lg text-[#243d2c] leading-relaxed font-sans">
            Stop uploading proprietary code to third-party servers or sifting through broken chat snippets.
          </p>
        </div>

        {/* 3 Clean Benefit Pillars in an Asymmetric Editorial Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Pillar 1 (7 cols): 100% Private + TrackingEye Blast Shutter */}
          <article
            data-testid="pillar-card-01"
            className="lg:col-span-7 chande-card-hover editorial-plate-dark rounded-2xl p-6 sm:p-7 flex flex-col justify-between"
          >
            <div className="chande-card-surface">
              <h3 className="text-2xl sm:text-3xl font-black text-[#f4f3eb] font-display uppercase tracking-tight mb-3">
                Private by Design
              </h3>
              <p className="text-sm sm:text-base text-[#dad0a7] leading-relaxed font-sans mb-6 max-w-xl">
                Indexing, embeddings, and per-repo SQLite conversation threads stay on your machine. Run AI inside your browser via WebGPU or point it at local Ollama / LM Studio — offline-ready once models are cached.
              </p>

              <div className="mb-6">
                <TrackingEye
                  label="Cloud AI Snooping"
                  sublabel="Hover or click to lock privacy shutter"
                  size="md"
                  className="w-full sm:w-auto"
                />
              </div>
            </div>

            <div className="chande-perforated-dark pt-3.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#dad0a7]">
              <span className="text-[#68f12b] font-bold">0 SOURCE BYTES UPLOADED</span>
              <span>WebGPU · Ollama · LM Studio</span>
            </div>
          </article>

          {/* Pillar 2 (5 cols): Search Multiple Repos Instantly */}
          <article
            data-testid="pillar-card-02"
            className="lg:col-span-5 chande-card-hover editorial-plate-light rounded-2xl p-6 sm:p-7 flex flex-col justify-between"
          >
            <div className="chande-card-surface">
              <div className="flex items-center justify-between gap-2 mb-5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#0a1f10] text-[#68f12b] text-[11px] font-mono font-bold uppercase">
                  <MagnifyingGlass size={13} weight="bold" />
                  <span>Instant Search</span>
                </span>
                <Stack size={18} weight="duotone" className="text-[#0a1f10]" />
              </div>

              <h3 className="text-2xl font-black text-[#0a1f10] font-display uppercase tracking-tight mb-3">
                Search Across Grouped Repos
              </h3>
              <p className="text-sm text-[#243d2c] leading-relaxed font-sans mb-4">
                Look up exact symbols, regex patterns, or natural questions across one project or group related repos together — with instant results before loading any AI model.
              </p>

              {/* Interactive Repo-Group Switcher */}
              <div className="flex flex-wrap gap-1.5 mb-3">
                {REPO_GROUPS.map((group) => {
                  const isActive = group.id === activeGroup.id;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      data-testid={`pillar-repo-pill-${group.id}`}
                      aria-pressed={isActive}
                      onClick={() => setSelectedGroupId(group.id)}
                      className={`px-2.5 min-h-[28px] rounded-md font-mono text-[11px] border cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#0a1f10] text-[#68f12b] border-[#0a1f10] font-bold'
                          : 'bg-[#f4f3eb] text-[#0a1f10] border-[#0a1f10]/20 hover:border-[#0a1f10]'
                      }`}
                    >
                      {group.label}
                    </button>
                  );
                })}
              </div>

              <ul
                data-testid="pillar-repo-preview-list"
                className="space-y-2 text-xs font-mono text-[#0a1f10] mb-5"
              >
                {activeGroup.items.map((item) => (
                  <li
                    key={item.path}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#f4f3eb] border border-[#0a1f10]/15"
                  >
                    <span className="truncate">
                      <strong className="text-[#195f2d]">{item.lang}</strong> · {item.path}
                    </span>
                    <span className="font-bold shrink-0">{item.badge}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="chande-perforated pt-3.5 flex items-center justify-between text-xs font-mono text-[#0a1f10] font-bold">
              <span>WORKS WITHOUT A GPU</span>
              <span>REPO GROUPS</span>
            </div>
          </article>

          {/* Pillar 3 (12 cols): Full Call-Chain Context + MosaicTileReveal */}
          <article
            data-testid="pillar-card-03"
            className="lg:col-span-12 chande-card-hover editorial-plate-dark rounded-2xl p-6 sm:p-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center"
          >
            <div className="lg:col-span-6 space-y-3 chande-card-surface">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#143520] border border-[#68f12b]/40 text-[#68f12b] text-[11px] font-mono font-bold uppercase tracking-wider">
                <CallGraphIcon size={13} />
                <span>Complete Context</span>
              </span>
              <h3 className="text-2xl sm:text-3xl font-black text-[#f4f3eb] font-display uppercase tracking-tight">
                Trace Every Caller and Dependency
              </h3>
              <p className="text-sm sm:text-base text-[#dad0a7] leading-relaxed font-sans">
                Inspect full files, trace upstream callers and downstream callees in 2D or 3D, and pin verified symbols into a token-estimated <code className="font-mono text-xs text-[#68f12b]">AGENT_CONTEXT.md</code> pack for Cursor, Claude Code, or onboarding teammates.
              </p>
            </div>

            <div className="lg:col-span-6">
              <MosaicTileReveal />
            </div>
          </article>
        </div>
      </div>
    </section>
  );
};
