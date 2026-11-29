import React, { useState } from 'react';
import { Loader2, AlertCircle, Lightbulb, ChevronUp } from 'lucide-react';
import { AgentStatus, AstCodeChunk, ChatMessage, WebLLMLoadingStatus } from '../../types';
import type { CoalescedTimelineItem } from '@nemoir/web-ui';
import { AgenticLoopBanner } from './AgenticLoopBanner';
import { AgentRunner, AgentExecutionStep } from '../agent/AgentRunner';
import { MessageList } from './MessageList';
import { QuerySuggestions } from './QuerySuggestions';
import { ChatInput } from './ChatInput';
import { getSlmShortLabel } from '../../utils/slmCatalog';

export interface ChatPaneProps {
  status: AgentStatus;
  messages: ChatMessage[];
  chunks: AstCodeChunk[];
  onSelectChunk: (chunkId: string) => void;
  onSubmit: (query: string) => void;
  onCancel: () => void;
  streamingTokens?: string;
  steps?: AgentExecutionStep[];
  timeline?: readonly CoalescedTimelineItem[];
  traceBytes?: Uint8Array | null;
  onExportTrace?: () => void;
  onReset?: () => void;
  isMinimized?: boolean;
  onMinimize?: () => void;
  activeRepoId?: string;
  activeRepoName?: string | null;
  activeRepoManifest?: string | null;
  onClearChat?: () => void;
  isWebLLMLoading?: boolean;
  webLLMProgress?: number;
  webLLMProgressText?: string;
  webLLMStatus?: WebLLMLoadingStatus;
  selectedModelId?: string | null;
  onLoadWebLLM?: () => void;
}

export const ChatPane: React.FC<ChatPaneProps> = ({
  status,
  messages,
  chunks,
  onSelectChunk,
  onSubmit,
  onCancel,
  streamingTokens,
  steps,
  timeline,
  traceBytes,
  onExportTrace,
  onReset,
  onMinimize,
  activeRepoId,
  activeRepoName,
  activeRepoManifest,
  onClearChat,
  isWebLLMLoading = false,
  webLLMProgress = 0,
  webLLMProgressText,
  webLLMStatus,
  selectedModelId,
  onLoadWebLLM,
}) => {
  const isBusy =
    status.state === 'Thinking' ||
    status.state === 'Searching AST' ||
    status.state === 'Synthesizing';

  // Keep detailed execution trace drawer collapsed by default so MessageList never jumps ~180px on query submission.
  // Users can expand it on demand via the "Traces" toggle in AgenticLoopBanner.
  const [isTracesExpanded, setIsTracesExpanded] = useState<boolean>(false);
  const [attemptedWhileLoading, setAttemptedWhileLoading] = useState<boolean>(false);
  const [suggestionsExpanded, setSuggestionsExpanded] = useState<boolean>(false);

  React.useEffect(() => {
    if (!isWebLLMLoading) {
      setAttemptedWhileLoading(false);
    }
  }, [isWebLLMLoading]);

  const handleQuerySubmit = React.useCallback(
    (query: string) => {
      if (isWebLLMLoading) {
        setAttemptedWhileLoading(true);
      }
      onSubmit(query);
    },
    [isWebLLMLoading, onSubmit]
  );

  const activeChunkCount = status.activeChunkCount ?? chunks.length;
  const clampedPct = Math.min(100, Math.max(0, Math.round(webLLMProgress)));
  const selectedModelLabel = getSlmShortLabel(selectedModelId);
  const isSlmReady = webLLMStatus === 'ready';

  const firstUserIdx = messages.findIndex((m) => m.role === 'user');
  const hasCompletedTurn =
    firstUserIdx !== -1 &&
    !isBusy &&
    messages.some((m, idx) => idx > firstUserIdx && m.role === 'assistant');

  return (
    <div className="@container h-full flex flex-col justify-between overflow-hidden">
      {/* Top ReAct Agentic Loop Stepper & Status Banner */}
      <AgenticLoopBanner
        status={status}
        onCancel={onCancel}
        onMinimize={onMinimize}
        onClearChat={onClearChat}
        chunkCount={activeChunkCount}
        isTracesExpanded={isTracesExpanded}
        onToggleTraces={() => setIsTracesExpanded((prev) => !prev)}
      />

      {/* NemoIR ReAct AgentRunner Orchestrator */}
      <AgentRunner
        status={status}
        streamingTokens={streamingTokens}
        steps={steps}
        timeline={timeline}
        traceBytes={traceBytes}
        onExportTrace={onExportTrace}
        onCancel={onCancel}
        onReset={onReset}
        embedded={true}
        isExpanded={isTracesExpanded}
        onToggleExpanded={() => setIsTracesExpanded((prev) => !prev)}
      />

      {/* Scrollable Conversation Stream */}
      <MessageList
        messages={messages}
        chunks={chunks}
        onSelectChunk={onSelectChunk}
        streamingTokens={streamingTokens}
        isSynthesizing={status.state === 'Synthesizing'}
        agentState={status.state}
        activeRepoName={activeRepoName}
        webLLMStatus={webLLMStatus}
        selectedModelLabel={selectedModelLabel}
        onLoadWebLLM={onLoadWebLLM}
      />

      {/* WebLLM Loading Progress Banner (non-blocking: instant AST search stays active) */}
      {isWebLLMLoading && (
        <div
          data-testid="webllm-loading-banner"
          role="status"
          aria-live="polite"
          className={`px-3 py-2 border-t text-xs font-mono flex items-center justify-between gap-2 shrink-0 transition-colors ${
            attemptedWhileLoading
              ? 'bg-sky-950/70 border-sky-700/70 text-sky-200'
              : 'bg-slate-900/95 border-slate-800 text-sky-300'
          }`}
        >
          <div className="flex items-center space-x-2 min-w-0">
            {attemptedWhileLoading ? (
              <AlertCircle className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            ) : (
              <Loader2 className="w-3.5 h-3.5 text-sky-400 shrink-0 animate-spin" />
            )}
            <span className="truncate">
              {attemptedWhileLoading
                ? `Loading ${selectedModelLabel} (${clampedPct}%) — instant AST search stays active in the meantime.`
                : webLLMProgressText || `Loading ${selectedModelLabel} onto WebGPU (${clampedPct}%)...`}
            </span>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 text-[10px] font-semibold shrink-0">
            {clampedPct}%
          </span>
        </div>
      )}

      {/* Contextual Suggested Quick Queries (auto-collapses after first completed turn) */}
      {!hasCompletedTurn || suggestionsExpanded ? (
        <div className="relative">
          <QuerySuggestions
            onSelectSuggestion={(q) => {
              setSuggestionsExpanded(false);
              handleQuerySubmit(q);
            }}
            disabled={isBusy}
            activeRepoId={activeRepoId}
            activeRepoName={activeRepoName}
            activeRepoManifest={activeRepoManifest}
          />
          {hasCompletedTurn && (
            <button
              type="button"
              data-testid="toggle-suggestions-btn"
              onClick={() => setSuggestionsExpanded(false)}
              className="absolute right-2 top-1/2 -translate-y-1/2 z-20 px-2 py-0.5 rounded bg-slate-900/95 hover:bg-slate-800 border border-slate-700 text-[11px] font-mono text-slate-300 hover:text-white flex items-center space-x-1 cursor-pointer shadow-sm"
              title="Hide suggested queries"
            >
              <span>Hide</span>
              <ChevronUp className="w-3 h-3" />
            </button>
          )}
        </div>
      ) : (
        <div
          data-testid="collapsed-suggestions-bar"
          className="px-3 py-1 border-t border-slate-800 bg-slate-950/70 flex items-center justify-between text-[11px] text-slate-400 select-none shrink-0"
        >
          <button
            type="button"
            data-testid="toggle-suggestions-btn"
            onClick={() => setSuggestionsExpanded(true)}
            className="inline-flex items-center space-x-1.5 text-slate-400 hover:text-sky-300 transition-colors cursor-pointer font-mono focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 rounded px-1 py-0.5"
          >
            <Lightbulb className="w-3 h-3 text-amber-400" />
            <span>Suggested queries</span>
            <span className="text-slate-500">• Show</span>
          </button>
        </div>
      )}

      {/* Multi-line Chat Input with Auto-resize */}
      <ChatInput
        status={status}
        onSubmit={handleQuerySubmit}
        onCancel={onCancel}
        activeRepoName={activeRepoName}
        hasActiveRepo={Boolean(activeRepoId || activeRepoName)}
        isSlmReady={isSlmReady}
      />
    </div>
  );
};
