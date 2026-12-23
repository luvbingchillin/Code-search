import React, { useState, useEffect, useRef } from 'react';
import { GithubIcon } from './GithubIcon';
import { ArrowSquareOut, BrandMarkIcon, List, X } from './ShowcaseIcons';

export const GITHUB_REPO_URL = 'https://github.com/luvbingchillin/Code-search';

const NAV_CHAPTERS = [
  { id: 'architecture', label: 'Why CodeSeek' },
  { id: 'comparison', label: 'Whole-Code Context' },
  { id: 'strata', label: 'Code Map' },
  { id: 'pipeline', label: 'How It Works' },
  { id: 'quickstart', label: 'Run Locally' },
] as const;

export const Navbar: React.FC = () => {
  const [activeSection, setActiveSection] = useState<string>('hero');
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const mobileToggleRef = useRef<HTMLButtonElement>(null);
  const mobileDrawerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let rafId = 0;
    let maxScroll = 1;
    let sectionOffsets: Array<{ id: string; top: number }> = [];
    let lastScrolled = false;
    let lastActive = 'hero';

    const measureLayout = () => {
      maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      sectionOffsets = [];
      for (const chap of NAV_CHAPTERS) {
        const el = document.getElementById(chap.id);
        if (el) {
          sectionOffsets.push({ id: chap.id, top: el.offsetTop });
        }
      }
    };

    const syncScroll = () => {
      rafId = 0;
      const y = window.scrollY;
      const nextScrolled = y > 32;
      if (nextScrolled !== lastScrolled) {
        lastScrolled = nextScrolled;
        setScrolled(nextScrolled);
      }

      const ratio = Math.min(1, Math.max(0, y / maxScroll));
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }

      const scrollPos = y + 220;
      let nextActive = 'hero';
      for (let i = sectionOffsets.length - 1; i >= 0; i--) {
        if (sectionOffsets[i].top <= scrollPos) {
          nextActive = sectionOffsets[i].id;
          break;
        }
      }
      if (nextActive !== lastActive) {
        lastActive = nextActive;
        setActiveSection(nextActive);
      }
    };

    const onScroll = () => {
      if (rafId === 0) {
        rafId = requestAnimationFrame(syncScroll);
      }
    };

    measureLayout();
    syncScroll();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        measureLayout();
        onScroll();
      });
      resizeObserver.observe(document.documentElement);
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', measureLayout, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measureLayout);
      resizeObserver?.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
        mobileToggleRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !mobileDrawerRef.current?.contains(target) &&
        !mobileToggleRef.current?.contains(target)
      ) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [mobileMenuOpen]);

  return (
    <div className="sticky top-0 z-50 pt-3 px-4 pointer-events-none">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-4 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[#68f12b] focus:text-[#0a1f10] focus:font-mono focus:font-bold focus:text-xs pointer-events-auto"
      >
        Skip to main content
      </a>

      <header
        className={`max-w-6xl mx-auto rounded-2xl transition-shadow duration-200 pointer-events-auto flex items-center justify-between px-3.5 sm:px-5 py-2.5 border relative ${
          scrolled
            ? 'bg-[#0a1f10] border-[#dad0a7]/45 shadow-[0_12px_32px_rgba(10,31,16,0.28)]'
            : 'bg-[#0a1f10]/96 border-[#dad0a7]/28 shadow-md'
        }`}
      >
        {/* GPU-Accelerated Reading Progress Bar */}
        <div
          aria-hidden="true"
          className="absolute top-0 left-3 right-3 h-[2px] overflow-hidden rounded-t-2xl pointer-events-none"
        >
          <div
            ref={progressBarRef}
            className="h-full w-full bg-[#68f12b] origin-left"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>

        {/* Unified Brand Mark */}
        <a href="#hero" className="flex items-center gap-2.5 group shrink-0">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-[#143520] border border-[#68f12b]/50 text-[#68f12b] group-hover:border-[#68f12b] transition-colors">
            <BrandMarkIcon size={16} />
          </div>
          <span className="text-sm font-black tracking-tight text-[#f4f3eb] font-display uppercase">
            CODESEEK
          </span>
        </a>

        {/* Desktop Navigation */}
        <nav
          aria-label="Primary sections"
          className="hidden lg:flex items-center gap-1 bg-[#05140b] p-1 rounded-xl border border-[#dad0a7]/25 text-xs font-mono"
        >
          {NAV_CHAPTERS.map((chap) => {
            const isActive = activeSection === chap.id;
            return (
              <a
                key={chap.id}
                href={`#${chap.id}`}
                aria-current={isActive ? 'location' : undefined}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  isActive
                    ? 'bg-[#68f12b] text-[#0a1f10] font-bold'
                    : 'text-[#dad0a7] hover:text-[#f4f3eb] hover:bg-[#143520]'
                }`}
              >
                {chap.label}
              </a>
            );
          })}
        </nav>

        {/* GitHub CTA & Mobile Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="github-nav-link"
            className="inline-flex items-center gap-2 px-3.5 min-h-[38px] rounded-xl bg-[#143520] hover:bg-[#1b442a] border border-[#68f12b]/45 text-[#f4f3eb] text-xs font-medium transition-colors group"
          >
            <GithubIcon className="w-3.5 h-3.5 text-[#68f12b]" />
            <span className="font-mono font-semibold">GitHub</span>
            <ArrowSquareOut size={13} weight="bold" className="text-[#dad0a7] group-hover:text-[#68f12b] transition-colors" />
          </a>

          <button
            ref={mobileToggleRef}
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-nav-drawer"
            className="lg:hidden flex items-center justify-center w-10 h-10 rounded-xl bg-[#143520] border border-[#dad0a7]/35 text-[#68f12b] hover:text-[#f4f3eb] cursor-pointer"
          >
            {mobileMenuOpen ? <X size={18} weight="bold" /> : <List size={18} weight="bold" />}
          </button>
        </div>
      </header>

      {/* Mobile Navigation Drawer (absolutely positioned so opening never pushes page content down) */}
      {mobileMenuOpen && (
        <nav
          ref={mobileDrawerRef}
          id="mobile-nav-drawer"
          data-dark-surface="true"
          aria-label="Mobile sections"
          className="lg:hidden absolute right-4 top-full mt-2 w-[calc(100%-2rem)] max-w-sm p-3 rounded-2xl bg-[#0a1f10] border border-[#dad0a7]/40 shadow-2xl pointer-events-auto"
        >
          <div className="grid grid-cols-1 gap-1 font-mono text-xs">
            {NAV_CHAPTERS.map((chap) => {
              const isActive = activeSection === chap.id;
              return (
                <a
                  key={chap.id}
                  href={`#${chap.id}`}
                  aria-current={isActive ? 'location' : undefined}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`px-3.5 min-h-[42px] rounded-xl flex items-center justify-between transition-colors ${
                    isActive
                      ? 'bg-[#68f12b] text-[#0a1f10] font-bold'
                      : 'text-[#dad0a7] hover:text-[#f4f3eb] hover:bg-[#143520]'
                  }`}
                >
                  <span>{chap.label}</span>
                </a>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
};
