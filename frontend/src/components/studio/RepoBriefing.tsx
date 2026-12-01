import React from 'react';
import {
  Boxes,
  FolderTree,
  FolderPlus,
  ArrowUpRight,
  Cpu,
  ShieldCheck,
  Database,
} from 'lucide-react';
import { RepositoryItem, WebLLMLoadingStatus } from '../../types';
import { buildRepoStarterQueries } from '../../utils/repoSuggestions';

export interface RepoBriefingProps {
  activeRepo?: RepositoryItem | null;
  webLLMStatus: WebLLMLoadingStatus;
  selectedModelLabel: string;
  onSelectPrompt: (query: string) => void;
  onOpenConnectRepo: () => void;
  onOpenFiles: () => void;
  onOpenAtlas: () => void;
  onLoadWebLLM: () => void;
  disabled?: boolean;
}

function extractManifestSummary(manifest?: string | null): string | null {
  if (!manifest) return null;
  const lines = manifest
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('- ') && !l.startsWith('* '));
  return lines[0] || null;
}

function extractManifestComponents(manifest?: string | null): string[] {
  if (!manifest) return [];
  return manifest
    .split('\n')
    .filter((line) => line.trim().startsWith('- '))
    .map((line) => line.replace(/^-\s*`?([A-Za-z0-9_.]+)`?.*/, '$1').trim())
    .filter((comp) => comp.length > 1 && !comp.includes(' '))
    .slice(0, 5);
}

export const RepoBriefing: React.FC<RepoBriefingProps> = ({
  activeRepo,
  webLLMStatus,
  selectedModelLabel,
  onSelectPrompt,
  onOpenConnectRepo,
  onOpenFiles,
  onOpenAtlas,
  onLoadWebLLM,
  disabled = false,
}) => {
  const starters = buildRepoStarterQueries(
    activeRepo?.id,
    activeRepo?.name,
    activeRepo?.manifest
  );
  const summaryLine = extractManifestSummary(activeRepo?.manifest);
  const coreComponents = extractManifestComponents(activeRepo?.manifest);

  if (!activeRepo) {
    return (
      <div
        data-testid="studio-empty-briefing"
        className="w-full max-w-[68ch] mx-auto px-4 sm:px-6 py-12 flex flex-col items-start justify-center"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-slate-100 mb-2">
          Private Python Codebase Research Studio
        </h1>
        <p className="text-sm text-slate-300 leading-relaxed mb-6">
          Explore software architecture, trace Tree-sitter call graphs, and synthesize grounded explanations locally in your browser without sending source code to cloud APIs.
        </p>

        <div className="flex flex-wrap items-center gap-2.5 mb-8">
          <button
            type="button"
            data-testid="briefing-connect-repo-btn"
            onClick={onOpenConnectRepo}
            className="px-4 h-9 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center space-x-2 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
          >
            <FolderPlus className="w-4 h-4" />
            <span>Connect or Index Repository</span>
          </button>

          {webLLMStatus === 'unloaded' && (
            <button
              type="button"
              data-testid="briefing-load-slm-btn"
              onClick={onLoadWebLLM}
              className="px-3.5 h-9 rounded-lg bg-[#0c111d] hover:bg-[#121929] border border-slate-700/80 text-slate-200 text-xs font-medium flex items-center space-x-2 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
            >
              <Cpu className="w-3.5 h-3.5 text-sky-400" />
              <span>Load {selectedModelLabel}</span>
            </button>
          )}
        </div>

        <div className="w-full border-t border-slate-800/80 pt-5">
          <p className="text-xs font-medium text-slate-400 mb-3">Quick Start</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {starters.map((prompt) => (
              <button
                key={prompt}
                type="button"
                data-testid="briefing-starter-btn"
                disabled={disabled}
                onClick={() => onSelectPrompt(prompt)}
                className="group text-left px-3.5 py-2.5 rounded-xl bg-[#0c111d] hover:bg-[#121929] border border-slate-800/90 hover:border-sky-500/40 text-xs text-slate-200 flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
              >
                <span className="truncate">{prompt}</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-400 shrink-0 transition-colors" />
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="studio-repo-briefing"
      className="w-full max-w-[68ch] mx-auto px-4 sm:px-6 py-8 sm:py-10 flex flex-col"
    >
      {/* Repository Header & Grounding Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
          {activeRepo.name}
        </h1>
        <div className="flex items-center flex-wrap gap-2 text-[11px] font-mono text-slate-300">
          <span className="inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-md bg-[#0c111d] border border-slate-800">
            <Database className="w-3 h-3 text-sky-400" />
            <span>{activeRepo.chunksCount ?? 0} AST definitions</span>
          </span>
          <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-[#0c111d] border border-slate-800 text-emerald-300">
            <ShieldCheck className="w-3 h-3 text-emerald-400" />
            <span>100% Local</span>
          </span>
        </div>
      </div>

      <p className="text-sm text-slate-300 leading-relaxed mb-5">
        {summaryLine ||
          activeRepo.description ||
          `Connected local Python index at ${activeRepo.path}. Ask architectural questions, look up definitions, or explore dependencies in 3D.`}
      </p>

      {/* Core Components Strip (from Architecture Manifest when indexed) */}
      {coreComponents.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 mb-5">
          <span className="text-xs text-slate-400 mr-1">Key symbols:</span>
          {coreComponents.map((comp) => (
            <button
              key={comp}
              type="button"
              onClick={() => onSelectPrompt(`/search Explain ${comp}`)}
              disabled={disabled}
              className="px-2 py-0.5 rounded-md bg-[#0c111d] hover:bg-[#121929] border border-slate-800 hover:border-sky-500/40 text-xs font-mono text-sky-300 transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400"
            >
              {comp}
            </button>
          ))}
        </div>
      )}

      {/* Primary Workspace Actions */}
      <div className="flex flex-wrap items-center gap-2 mb-8">
        <button
          type="button"
          data-testid="briefing-open-atlas-btn"
          onClick={onOpenAtlas}
          className="px-3.5 h-8 rounded-lg bg-[#0c111d] hover:bg-[#121929] border border-sky-500/40 hover:border-sky-400/70 text-sky-300 text-xs font-medium flex items-center space-x-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
        >
          <Boxes className="w-3.5 h-3.5" />
          <span>Explore 3D Strata Atlas</span>
        </button>

        <button
          type="button"
          data-testid="briefing-open-files-btn"
          onClick={onOpenFiles}
          className="px-3.5 h-8 rounded-lg bg-[#0c111d] hover:bg-[#121929] border border-slate-700/80 text-slate-200 text-xs font-medium flex items-center space-x-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
        >
          <FolderTree className="w-3.5 h-3.5 text-slate-400" />
          <span>Browse Files &amp; Symbols</span>
        </button>

        {webLLMStatus === 'unloaded' && (
          <button
            type="button"
            data-testid="briefing-load-slm-btn"
            onClick={onLoadWebLLM}
            className="px-3.5 h-8 rounded-lg bg-[#0c111d] hover:bg-[#121929] border border-slate-700/80 text-slate-300 hover:text-sky-300 text-xs font-medium flex items-center space-x-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
          >
            <Cpu className="w-3.5 h-3.5 text-sky-400" />
            <span>Load {selectedModelLabel}</span>
          </button>
        )}
      </div>

      {/* Starter Research Prompts */}
      <div className="border-t border-slate-800/80 pt-5">
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-medium text-slate-400">Starter Research Questions</span>
          <button
            type="button"
            data-testid="briefing-overview-btn"
            disabled={disabled}
            onClick={() => onSelectPrompt('/overview')}
            className="text-xs font-mono text-sky-400 hover:text-sky-300 cursor-pointer transition-colors disabled:opacity-40"
          >
            Run /overview &rarr;
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {starters.map((prompt) => (
            <button
              key={prompt}
              type="button"
              data-testid="briefing-starter-btn"
              disabled={disabled}
              onClick={() => onSelectPrompt(prompt)}
              className="group text-left px-3.5 py-2.5 rounded-xl bg-[#0c111d] hover:bg-[#121929] border border-slate-800/90 hover:border-sky-500/40 text-xs text-slate-200 flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
            >
              <span className="leading-snug">{prompt}</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-400 shrink-0 transition-colors" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
