import React, { useRef, useState } from 'react';
import { ArrowSquareOut, Check, Copy, TerminalWindow } from './ShowcaseIcons';
import { GITHUB_REPO_URL } from './Navbar';

const QUICKSTART_COMMANDS = [
  `git clone ${GITHUB_REPO_URL}.git`,
  'cd Code-search && pip install -r backend/requirements.txt',
  'python -m uvicorn app.main:app --app-dir backend --port 8000',
  'npm --prefix frontend install && npm --prefix frontend run dev',
];

export const TerminalQuickStart: React.FC = () => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  const fullScript = QUICKSTART_COMMANDS.join('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(fullScript);
      setCopied(true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <section
      id="quickstart"
      className="py-16 md:py-24 relative chande-perforated"
    >
      <div className="max-w-4xl mx-auto px-4 sm:px-8">
        <div className="mb-8 text-left">
          <h2 className="text-3xl sm:text-5xl font-black tracking-tight text-[#0a1f10] font-display uppercase leading-[1.02]">
            Try It Locally{' '}
            <span className="highlight-sweep">in Two Minutes</span>
          </h2>
          <p className="mt-4 text-base sm:text-lg text-[#243d2c] leading-relaxed font-sans">
            No accounts, no cloud keys — clone the repo, point it at your code, and explore in your browser.
          </p>
        </div>

        <div className="editorial-plate-dark rounded-2xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3 bg-[#07160c] border-b border-[#dad0a7]/25 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-mono text-xs text-[#f4f3eb] font-bold">
              <TerminalWindow size={16} weight="duotone" className="text-[#68f12b]" />
              <span>Local Setup (Python + React)</span>
            </div>

            <button
              type="button"
              onClick={handleCopy}
              data-testid="copy-terminal-btn"
              className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-[#143520] hover:bg-[#1e4b2e] border border-[#68f12b]/45 text-[#68f12b] text-xs font-mono font-bold cursor-pointer shrink-0"
            >
              {copied ? <Check size={14} weight="bold" /> : <Copy size={14} weight="regular" />}
              <span>{copied ? 'Copied' : 'Copy Setup'}</span>
            </button>
          </div>

          <div className="p-4 sm:p-6 bg-[#040e07]">
            <div
              tabIndex={0}
              aria-label="Local setup commands"
              className="p-4 rounded-xl bg-[#07160c] border border-[#dad0a7]/25 font-mono text-xs sm:text-sm text-[#f4f3eb] overflow-x-auto space-y-2"
            >
              {QUICKSTART_COMMANDS.map((cmd, idx) => (
                <div key={idx} className="flex items-start gap-2.5 whitespace-pre">
                  <span className="text-[#68f12b] select-none font-bold">$</span>
                  <code className="select-all">{cmd}</code>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 pt-4 chande-perforated-dark text-xs font-mono text-[#dad0a7]">
              <span>Works with Chrome / Edge · Python 3.10+ · Node 18+</span>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[#68f12b] hover:underline font-bold"
              >
                <span>Read Architecture &amp; Benchmarks in README</span>
                <ArrowSquareOut size={13} weight="bold" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
