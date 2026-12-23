import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpenText,
  Check,
  Code,
  Copy,
  DownloadSimple,
  Eye,
  FileCode,
  GitBranch,
  Robot,
  Trash,
} from '@phosphor-icons/react';
import type { RepositoryItem, ResearchNoteItem } from '../../types';
import type { StrataGraphData } from '../../services/strata/strataLayout';
import {
  estimateTokenCount,
  formatTokenEstimate,
  generateNotesMarkdown,
  getNotesExportFilename,
  type NotesExportFormat,
} from '../../utils/notesExport';

export interface ResearchNotesPanelProps {
  repo?: RepositoryItem | null;
  notes: readonly ResearchNoteItem[];
  strataGraph?: StrataGraphData | null;
  onRemoveNote: (noteId: string) => void;
  onUpdateComment: (noteId: string, comment: string) => void;
  onClearNotes: () => void;
  onOpenSymbol?: (chunkId: string) => void;
  onOpenTrace?: (symbolId: string) => void;
}

export const ResearchNotesPanel: React.FC<ResearchNotesPanelProps> = ({
  repo,
  notes,
  strataGraph,
  onRemoveNote,
  onUpdateComment,
  onClearNotes,
  onOpenSymbol,
  onOpenTrace,
}) => {
  const [exportFormat, setExportFormat] = useState<NotesExportFormat>('agent');
  const [showPreview, setShowPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    setConfirmClear(false);
  }, [repo?.id]);

  const generatedMarkdown = useMemo(
    () =>
      generateNotesMarkdown(exportFormat, {
        repo,
        notes,
        strataGraph,
      }),
    [exportFormat, repo, notes, strataGraph]
  );

  const tokenEstimate = useMemo(
    () => formatTokenEstimate(estimateTokenCount(generatedMarkdown)),
    [generatedMarkdown]
  );

  const canExport = notes.length > 0 || Boolean(repo?.manifest) || Boolean(strataGraph?.modules.length);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(generatedMarkdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const handleDownload = () => {
    const filename = getNotesExportFilename(exportFormat, repo?.name);
    const blob = new Blob([generatedMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      data-testid="research-notes-panel"
      className="h-full flex flex-col min-h-0 bg-canvas text-ink overflow-hidden"
    >
      {/* Export Format & Action Bar */}
      <div className="px-3 py-2.5 bg-panel border-b border-subtle space-y-2 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Export format"
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                setExportFormat((prev) => (prev === 'agent' ? 'human' : 'agent'));
              }
            }}
            className="relative inline-grid grid-cols-2 items-center p-0.5 rounded-lg bg-canvas border border-subtle select-none"
          >
            {/* Sliding active pill thumb (GPU-composited transform, interruptible) */}
            <span
              aria-hidden="true"
              className="emil-seg-thumb pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-md bg-accent-tint border border-accent-border"
              style={{
                transform: exportFormat === 'human' ? 'translateX(100%)' : 'translateX(0%)',
              }}
            />
            <button
              type="button"
              role="tab"
              aria-selected={exportFormat === 'agent'}
              data-testid="notes-format-agent-btn"
              onClick={() => setExportFormat('agent')}
              className={`relative z-10 h-6 px-2.5 rounded-md text-[11px] font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                exportFormat === 'agent'
                  ? 'text-accent'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title="Structured, token-efficient context pack for AI coding agents (Cursor, Claude Code, Codex)"
            >
              <Robot size={13} weight={exportFormat === 'agent' ? 'duotone' : 'regular'} className="shrink-0" />
              <span>AI Agent</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={exportFormat === 'human'}
              data-testid="notes-format-human-btn"
              onClick={() => setExportFormat('human')}
              className={`relative z-10 h-6 px-2.5 rounded-md text-[11px] font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                exportFormat === 'human'
                  ? 'text-accent'
                  : 'text-ink-muted hover:text-ink'
              }`}
              title="Readable Markdown onboarding guide for humans and teammates"
            >
              <BookOpenText size={13} weight={exportFormat === 'human' ? 'duotone' : 'regular'} className="shrink-0" />
              <span>Human Brief</span>
            </button>
          </div>

          <span
            data-testid="notes-token-estimate"
            className="text-[10.5px] font-mono text-ink-muted tabular-nums"
          >
            {tokenEstimate}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-ink-muted leading-snug">
            {exportFormat === 'agent'
              ? 'Deterministically formats your curated items + repo layers into structured AGENT_CONTEXT.md (exact file:line paths, callers/callees & code) for coding agents — no LLM needed.'
              : 'Deterministically formats your curated items, notes & repo layers into a readable Markdown guide for teammates — no LLM needed.'}
          </p>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="notes-toggle-preview-btn"
              aria-pressed={showPreview}
              onClick={() => setShowPreview((p) => !p)}
              disabled={!canExport}
              className={`h-7 px-2 rounded-md border text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 ${
                showPreview
                  ? 'bg-accent-tint border-accent-border text-accent'
                  : 'bg-canvas border-subtle text-ink-secondary hover:text-ink hover:border-strong'
              }`}
            >
              <Eye size={13} />
              <span>{showPreview ? 'Cards' : 'Preview'}</span>
            </button>

            <button
              type="button"
              data-testid="notes-copy-md-btn"
              onClick={handleCopy}
              disabled={!canExport}
              className={`h-7 px-2.5 rounded-md border text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 emil-press ${
                copied
                  ? 'bg-ok-tint border-ok-border text-ok'
                  : 'bg-canvas border-subtle text-ink-secondary hover:text-ink hover:border-strong'
              }`}
            >
              {copied ? <Check size={13} weight="bold" /> : <Copy size={13} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>

            <button
              type="button"
              data-testid="notes-export-md-btn"
              onClick={handleDownload}
              disabled={!canExport}
              title={`Download ${getNotesExportFilename(exportFormat, repo?.name)}`}
              className="h-7 px-2.5 rounded-md bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 emil-press"
            >
              <DownloadSimple size={13} weight="bold" />
              <span>Export .md</span>
            </button>
          </div>
        </div>
      </div>

      {/* Body: Raw Markdown Preview OR Pinned Cards List */}
      {showPreview ? (
        <div className="flex-1 min-h-0 overflow-auto p-3">
          <pre
            data-testid="notes-markdown-preview"
            className="p-3.5 rounded-xl bg-code border border-subtle font-mono text-[11.5px] leading-relaxed text-ink-secondary whitespace-pre-wrap break-words select-text"
          >
            {generatedMarkdown}
          </pre>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
          {notes.length === 0 ? (
            <div
              data-testid="notes-empty-state"
              className="rounded-xl bg-panel border border-subtle p-5 text-center space-y-2.5"
            >
              <div className="w-10 h-10 mx-auto rounded-xl bg-canvas border border-subtle flex items-center justify-center text-accent">
                <Robot size={20} weight="duotone" />
              </div>
              <p className="text-xs font-semibold text-ink">
                Build a focused Context Pack as you explore
              </p>
              <p className="text-[11.5px] text-ink-muted leading-relaxed max-w-sm mx-auto">
                Click <strong className="text-ink">Add to Pack</strong> on key functions in Source View, call traces in the Code Map, or answers in Chat. CodeSeek bundles their exact <code className="font-mono text-[10.5px] text-accent">file:line</code> coordinates, callers/callees, code, and your notes into a ready-to-paste Markdown file.
              </p>
              {canExport && (
                <p className="text-[11px] text-accent font-mono">
                  Tip: Click Preview or Export .md above to export the repo&apos;s architecture layer map right now ({tokenEstimate}).
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-[11px] font-mono text-ink-muted px-0.5">
                <span>
                  {notes.length} {notes.length === 1 ? 'item' : 'items'} in Context Pack
                </span>
                {confirmClear ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="confirm-clear-notes-btn"
                      onClick={() => {
                        setConfirmClear(false);
                        onClearNotes();
                      }}
                      className="px-2 py-0.5 rounded bg-danger-solid text-on-solid text-[10.5px] cursor-pointer"
                    >
                      Clear All
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-1.5 py-0.5 rounded bg-panel border border-subtle text-ink-secondary text-[10.5px] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="clear-notes-btn"
                    onClick={() => setConfirmClear(true)}
                    className="text-ink-muted hover:text-danger transition-colors cursor-pointer"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {notes.map((item) => {
                const isCode = item.kind === 'symbol';
                const isTrace = item.kind === 'trace';
                return (
                  <div
                    key={item.id}
                    data-testid={`pinned-note-card-${item.sourceId}`}
                    className="rounded-xl bg-panel border border-subtle p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-mono border ${
                              isTrace
                                ? 'bg-warn-tint border-warn-border text-warn'
                                : isCode
                                ? 'bg-accent-tint border-accent-border text-accent'
                                : 'bg-ok-tint border-ok-border text-ok'
                            }`}
                          >
                            {isTrace ? (
                              <GitBranch size={10} weight="bold" />
                            ) : isCode ? (
                              <FileCode size={10} weight="duotone" />
                            ) : (
                              <Code size={10} weight="duotone" />
                            )}
                            <span>{isTrace ? 'Trace' : isCode ? 'Code' : 'Finding'}</span>
                          </span>
                          {item.layerName && (
                            <span className="text-[10px] font-mono text-ink-muted truncate">
                              {item.layerName}
                            </span>
                          )}
                        </div>

                        {isCode && onOpenSymbol ? (
                          <button
                            type="button"
                            onClick={() => onOpenSymbol(item.sourceId)}
                            className="text-left font-mono text-xs font-semibold text-accent hover:underline truncate block max-w-full cursor-pointer"
                          >
                            {item.title}
                          </button>
                        ) : isTrace && onOpenTrace ? (
                          <button
                            type="button"
                            onClick={() => onOpenTrace(item.sourceId.replace(/^trace:/, ''))}
                            className="text-left font-mono text-xs font-semibold text-accent hover:underline truncate block max-w-full cursor-pointer"
                            title="Open call-chain trace in Code Map"
                          >
                            {item.title}
                          </button>
                        ) : (
                          <div className="font-mono text-xs font-semibold text-ink truncate">
                            {item.title}
                          </div>
                        )}

                        {item.filePath && (
                          <div className="text-[10.5px] font-mono text-ink-muted truncate">
                            {item.filePath}
                            {item.startLine && item.endLine
                              ? ` · L${item.startLine}–${item.endLine}`
                              : ''}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        data-testid={`remove-note-btn-${item.sourceId}`}
                        onClick={() => onRemoveNote(item.id)}
                        aria-label={`Remove ${item.title} from notes`}
                        className="w-6 h-6 rounded-md text-ink-muted hover:text-danger hover:bg-danger-tint flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                      >
                        <Trash size={13} />
                      </button>
                    </div>

                    {(item.callers?.length || item.callees?.length) ? (
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-ink-muted">
                        {item.callers && item.callers.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-canvas border border-subtle text-ok">
                            ← {item.callers.slice(0, 3).join(', ')}
                            {item.callers.length > 3 ? ` +${item.callers.length - 3}` : ''}
                          </span>
                        )}
                        {item.callees && item.callees.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-canvas border border-subtle text-accent">
                            → {item.callees.slice(0, 3).join(', ')}
                            {item.callees.length > 3 ? ` +${item.callees.length - 3}` : ''}
                          </span>
                        )}
                      </div>
                    ) : null}

                    {item.kind === 'answer' && item.summary && (
                      <p className="text-[11.5px] text-ink-secondary line-clamp-3 leading-relaxed">
                        {item.summary}
                      </p>
                    )}

                    <input
                      type="text"
                      data-testid={`note-comment-input-${item.sourceId}`}
                      aria-label={`Developer note for ${item.title}`}
                      value={item.userNote ?? ''}
                      onChange={(e) => onUpdateComment(item.id, e.target.value)}
                      placeholder="Add a note for yourself or your AI agent..."
                      className="w-full bg-canvas border border-subtle rounded-lg px-2.5 py-1 text-[11px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                    />
                  </div>
                );
              })}
            </>
          )}
        </div>
      )}
    </div>
  );
};
