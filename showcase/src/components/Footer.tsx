import React from 'react';
import { GITHUB_REPO_URL } from './Navbar';
import { GithubIcon } from './GithubIcon';
import { ArrowSquareOut, BrandMarkIcon } from './ShowcaseIcons';

export const Footer: React.FC = () => {
  return (
    <footer className="py-14 md:py-20 bg-[#0a1f10] border-t-2 border-dashed border-[#dad0a7]/35 text-[#dad0a7] text-xs">
      <div className="max-w-6xl mx-auto px-4 sm:px-8">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-10 mb-12">
          {/* Brand Column */}
          <div className="md:col-span-2">
            <div className="flex items-center gap-2.5 mb-4">
              <div className="w-8 h-8 rounded-lg bg-[#68f12b] flex items-center justify-center text-[#0a1f10]">
                <BrandMarkIcon size={17} />
              </div>
              <span className="font-display font-black text-lg tracking-wide text-[#f4f3eb] uppercase">
                CODESEEK
              </span>
            </div>
            <p className="text-sm text-[#dad0a7] leading-relaxed max-w-sm mb-6 font-sans">
              A private, local codebase search and exploration studio built so developers can understand unfamiliar code without uploading it to the cloud.
            </p>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="github-footer-link"
              className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-[#143520] hover:bg-[#1e4a2d] border border-[#68f12b]/45 text-[#68f12b] text-xs font-mono font-bold transition-colors"
            >
              <GithubIcon className="w-3.5 h-3.5" />
              <span>luvbingchillin/Code-search</span>
              <ArrowSquareOut size={13} weight="bold" />
            </a>
          </div>

          {/* Navigation Links */}
          <nav aria-label="Footer navigation">
            <h2 className="text-xs font-mono font-bold text-[#68f12b] uppercase tracking-wider mb-3">
              Explore
            </h2>
            <ul className="space-y-1 text-[#dad0a7] font-sans text-sm">
              {[
                { href: '#architecture', label: 'Why CodeSeek' },
                { href: '#comparison', label: 'Whole-Code Context' },
                { href: '#strata', label: '2D & 3D Code Maps' },
                { href: '#pipeline', label: 'How It Works' },
                { href: '#quickstart', label: 'Run Locally' },
              ].map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    className="inline-flex items-center min-h-[32px] hover:text-[#68f12b] transition-colors"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          {/* High-Level Tech Stack */}
          <div>
            <h2 className="text-xs font-mono font-bold text-[#68f12b] uppercase tracking-wider mb-3">
              Built With
            </h2>
            <ul className="space-y-2 text-[#dad0a7] font-mono text-xs">
              <li>React, TypeScript &amp; Tailwind CSS</li>
              <li>Python, FastAPI &amp; SQLite / LanceDB</li>
              <li>2D Flow &amp; 3D Maps (SVG + Three.js)</li>
              <li>Browser WebGPU &amp; Local Ollama</li>
              <li>AGENT_CONTEXT.md &amp; Open Source</li>
            </ul>
          </div>
        </div>

        {/* Perforated Bottom Bar */}
        <div className="chande-perforated-dark pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-[11px] font-mono text-[#dad0a7]/80">
          <div>© 2026 CODESEEK · OPEN SOURCE</div>
          <div className="text-[#68f12b] font-bold">LOCAL-FIRST · ZERO SOURCE UPLOADS</div>
        </div>
      </div>
    </footer>
  );
};
