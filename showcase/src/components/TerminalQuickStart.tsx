import React, { useEffect, useRef, useState } from 'react';
import { ArrowSquareOut, Check, Copy, TerminalWindow } from './ShowcaseIcons';
import { GITHUB_REPO_URL } from './Navbar';

const SETUP_BLOCKS = [
  {
    id: 'install',
    title: '1. Clone & Install',
    commands: [
      `git clone ${GITHUB_REPO_URL}.git`,
      'cd Code-search && pip install -r backend/requirements.txt',
      'npm --prefix frontend install',
    ],
  },
  {
    id: 'backend',
    title: '2. Terminal 1 — Local Backend',
    commands: ['python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000'],
  },
  {
    id: 'frontend',
    title: '3. Terminal 2 — Studio UI',
    commands: ['npm --prefix frontend run dev'],
  },
];

export const TerminalQuickStart: React.FC = () => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const fullScript = SETUP_BLOCKS.map(
    (block) => `# ${block.title}\n${block.commands.join('\n')}`
  ).join('\n\n');

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(id);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <section
      id="quickstart"
      className="py-16 md:py-24 relative chande-perforated scroll-mt-24"
    >
      <div className="max-w-4xl mx-auto px-4 sm:px-8">
        <div className="mb-8 text-left">
          <h2 className="text-3xl sm:text-5xl font-black tracking-tight text-[#0a1f10] font-display uppercase leading-[1.02]">
            Run It Locally{' '}
            <span className="highlight-sweep">On Your Machine</span>
          </h2>
          <p className="mt-4 text-base sm:text-lg text-[#243d2c] leading-relaxed font-sans">
            No accounts, no required cloud keys — install once, start the local backend and studio UI in two terminals, and export <code className="font-mono text-sm">AGENT_CONTEXT.md</code> for your coding agent.
          </p>
        </div>

        <div className="editorial-plate-dark rounded-2xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3 bg-[#07160c] border-b border-[#dad0a7]/25 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-mono text-xs text-[#f4f3eb] font-bold">
              <TerminalWindow size={16} weight="duotone" className="text-[#68f12b]" />
              <span>Local Setup (Python 3.11+ &amp; React)</span>
            </div>

            <button
              type="button"
              onClick={() => void handleCopy('all', fullScript)}
              data-testid="copy-terminal-btn"
              className="inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg bg-[#143520] hover:bg-[#1e4b2e] border border-[#68f12b]/45 text-[#68f12b] text-xs font-mono font-bold cursor-pointer shrink-0"
            >
              {copiedId === 'all' ? <Check size={14} weight="bold" /> : <Copy size={14} weight="regular" />}
              <span aria-live="polite">{copiedId === 'all' ? 'Copied' : 'Copy All Steps'}</span>
            </button>
          </div>

          <div className="p-4 sm:p-6 bg-[#040e07] space-y-3">
            {SETUP_BLOCKS.map((block) => (
              <div
                key={block.id}
                role="region"
                aria-label={block.title}
                tabIndex={0}
                className="p-3.5 rounded-xl bg-[#07160c] border border-[#dad0a7]/25 font-mono text-xs sm:text-sm text-[#f4f3eb] overflow-x-auto space-y-2"
              >
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#dad0a7]/15">
                  <span className="text-[11px] font-bold text-[#68f12b] uppercase tracking-wider">
                    {block.title}
                  </span>
                  <button
                    type="button"
                    data-testid={`copy-step-${block.id}`}
                    onClick={() => void handleCopy(block.id, block.commands.join('\n'))}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#143520] hover:bg-[#1e4b2e] border border-[#68f12b]/35 text-[#dad0a7] hover:text-[#68f12b] text-[10.5px] cursor-pointer shrink-0"
                  >
                    {copiedId === block.id ? <Check size={12} weight="bold" /> : <Copy size={12} weight="regular" />}
                    <span aria-live="polite">{copiedId === block.id ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                {block.commands.map((cmd, idx) => (
                  <div key={idx} className="flex items-start gap-2.5 whitespace-pre">
                    <span className="text-[#68f12b] select-none font-bold">$</span>
                    <code className="select-all">{cmd}</code>
                  </div>
                ))}
              </div>
            ))}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 pt-4 chande-perforated-dark text-xs font-mono text-[#dad0a7]">
              <span>Works with Chrome / Edge · Python 3.11+ · Node 18+ · Optional Ollama</span>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[#68f12b] hover:underline font-bold"
              >
                <span>Read Architecture &amp; Setup in README</span>
                <ArrowSquareOut size={13} weight="bold" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
