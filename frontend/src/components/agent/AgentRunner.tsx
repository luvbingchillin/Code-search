import React, { useState } from 'react';
import {
  Brain,
  Search,
  Cpu,
  CheckCircle2,
  AlertCircle,
  Clock,
  StopCircle,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  Terminal,
  Layers,
  Sparkles,
  Zap,
  Code2,
  Download,
} from 'lucide-react';
import { AgentStatus, ReActState } from '../../types';
import { WorkflowTraceDrawer } from '@nemoir/web-ui';
import type { CoalescedTimelineItem } from '@nemoir/web-ui';

export type NormalizedAgentState =
  | 'idle'
  | 'thinking'
  | 'searching'
  | 'synthesizing'
  | 'complete'
  | 'error';

export interface AgentExecutionStep {
  id: string;
  name: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  message?: string;
  durationMs?: number;
}

export interface AgentRunnerProps {
  status?: AgentStatus;
  state?: ReActState | string;
  currentStepMessage?: string;
  elapsedMs?: number;
  activeChunkCount?: number;
  error?: string;
  streamingTokens?: string;
  steps?: AgentExecutionStep[];
  timeline?: readonly CoalescedTimelineItem[];
  traceBytes?: Uint8Array | null;
  onExportTrace?: () => void;
  onCancel?: () => void;
  onReset?: () => void;
  compact?: boolean;
  embedded?: boolean;
  showTokenStream?: boolean;
  className?: string;
  isExpanded?: boolean;
  onToggleExpanded?: () => void;
}

export function normalizeAgentState(state?: string): NormalizedAgentState {
  if (!state) return 'idle';
  const lower = state.trim().toLowerCase();
  if (lower.startsWith('think')) return 'thinking';
  if (lower.startsWith('search')) return 'searching';
  if (lower.startsWith('synth')) return 'synthesizing';
  if (lower.startsWith('complete') || lower.startsWith('done') || lower.startsWith('success'))
    return 'complete';
  if (lower.startsWith('err') || lower.startsWith('fail')) return 'error';
  return 'idle';
}

export function getDisplayStateLabel(norm: NormalizedAgentState): string {
  switch (norm) {
    case 'thinking':
      return 'Thinking';
    case 'searching':
      return 'Searching AST';
    case 'synthesizing':
      return 'Synthesizing';
    case 'complete':
      return 'Complete';
    case 'error':
      return 'Error';
    case 'idle':
    default:
      return 'Idle';
  }
}

export const AgentRunner: React.FC<AgentRunnerProps> = ({
  status,
  state: propState,
  currentStepMessage: propMessage,
  elapsedMs: propElapsed,
  activeChunkCount: propChunks,
  error: propError,
  streamingTokens,
  steps: customSteps,
  timeline,
  traceBytes,
  onExportTrace,
  onCancel,
  onReset,
  compact = false,
  embedded = false,
  showTokenStream: propShowTokenStream,
  className = '',
  isExpanded: propIsExpanded,
  onToggleExpanded,
}) => {
  // Resolve active properties merging explicit props and status object
  const rawState = propState ?? status?.state ?? 'Idle';
  const normState = normalizeAgentState(rawState);
  const displayLabel = getDisplayStateLabel(normState);
  const stepMessage = propMessage ?? status?.currentStepMessage ?? (normState === 'idle' ? 'NemoIR ReAct Agent Ready' : '');
  const elapsedMs = propElapsed ?? status?.elapsedMs ?? 0;
  const chunkCount = propChunks ?? status?.activeChunkCount ?? 0;
  const errorMsg = propError ?? status?.error;

  const prevNormStateRef = React.useRef<NormalizedAgentState>(normState);

  // In embedded mode, expand during active work (thinking, searching, synthesizing)
  // and automatically collapse on complete/idle so the answer takes center stage!
  const isControlled = propIsExpanded !== undefined;
  const [internalIsExpanded, setInternalIsExpanded] = useState<boolean>(
    !compact && (!embedded ? true : (normState !== 'idle' && normState !== 'complete'))
  );
  const isExpanded = isControlled ? propIsExpanded : internalIsExpanded;

  const toggleExpanded = () => {
    if (isControlled && onToggleExpanded) {
      onToggleExpanded();
    } else {
      setInternalIsExpanded((prev) => !prev);
    }
  };

  React.useEffect(() => {
    if (embedded && !isControlled) {
      const prev = prevNormStateRef.current;
      if (prev !== normState) {
        if (normState === 'thinking' || normState === 'searching' || normState === 'synthesizing') {
          setInternalIsExpanded(true);
        } else if (normState === 'complete' || normState === 'idle') {
          setInternalIsExpanded(false);
        }
        prevNormStateRef.current = normState;
      }
    }
  }, [embedded, isControlled, normState]);

  // Raw token stream terminal is hidden by default when embedded to avoid duplicating the chat response
  const [isTokenStreamExpanded, setIsTokenStreamExpanded] = useState<boolean>(
    propShowTokenStream ?? !embedded
  );

  const isBusy =
    normState === 'thinking' ||
    normState === 'searching' ||
    normState === 'synthesizing';

  // Build default ReAct steps if not supplied by caller
  const defaultSteps: AgentExecutionStep[] = [
    {
      id: 'step-thinking',
      name: 'Intent & Planning',
      status:
        normState === 'error' && !isBusy
          ? 'error'
          : normState === 'thinking'
          ? 'running'
          : normState === 'searching' || normState === 'synthesizing' || normState === 'complete'
          ? 'completed'
          : 'pending',
      message: normState === 'thinking' ? stepMessage : 'Query intent analyzed',
    },
    {
      id: 'step-searching',
      name: 'Code Search',
      status:
        normState === 'searching'
          ? 'running'
          : normState === 'synthesizing' || normState === 'complete'
          ? 'completed'
          : 'pending',
      message:
        normState === 'searching'
          ? stepMessage
          : chunkCount > 0
          ? `${chunkCount} code definitions retrieved`
          : undefined,
    },
    {
      id: 'step-synthesizing',
      name: 'Synthesizing Answer',
      status:
        normState === 'synthesizing'
          ? 'running'
          : normState === 'complete'
          ? 'completed'
          : 'pending',
      message: normState === 'synthesizing' ? stepMessage : undefined,
    },
    {
      id: 'step-complete',
      name: 'Response Verified',
      status: normState === 'complete' ? 'completed' : 'pending',
      message: normState === 'complete' ? stepMessage : undefined,
    },
  ];

  const activeSteps = customSteps && customSteps.length > 0 ? customSteps : defaultSteps;

  const getStateBadgeStyle = () => {
    switch (normState) {
      case 'thinking':
        return 'text-amber-300 bg-amber-950/80 border-amber-600/70 shadow-amber-950/30';
      case 'searching':
        return 'text-sky-300 bg-sky-950/80 border-sky-600/70 shadow-sky-950/30';
      case 'synthesizing':
        return 'text-teal-300 bg-teal-950/80 border-teal-600/70 shadow-teal-950/30';
      case 'complete':
        return 'text-emerald-300 bg-emerald-950/80 border-emerald-600/70 shadow-emerald-950/30';
      case 'error':
        return 'text-rose-300 bg-rose-950/80 border-rose-600/70 shadow-rose-950/30';
      case 'idle':
      default:
        return 'text-slate-300 bg-slate-800/90 border-slate-700';
    }
  };

  const getStateIcon = () => {
    switch (normState) {
      case 'thinking':
        return <Brain className="w-3.5 h-3.5 animate-pulse text-amber-400" />;
      case 'searching':
        return <Search className="w-3.5 h-3.5 animate-pulse text-sky-400" />;
      case 'synthesizing':
        return <Code2 className="w-3.5 h-3.5 animate-pulse text-teal-400" />;
      case 'complete':
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />;
      case 'error':
        return <AlertCircle className="w-3.5 h-3.5 text-rose-400" />;
      case 'idle':
      default:
        return <Zap className="w-3.5 h-3.5 text-slate-400" />;
    }
  };

  const getStepStatusIcon = (stepStatus: AgentExecutionStep['status']) => {
    switch (stepStatus) {
      case 'completed':
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />;
      case 'running':
        return <Cpu className="w-3.5 h-3.5 text-sky-400 animate-spin" />;
      case 'error':
        return <AlertCircle className="w-3.5 h-3.5 text-rose-400" />;
      case 'pending':
      default:
        return <div className="w-2 h-2 rounded-full bg-slate-600 my-0.5 ml-0.5" />;
    }
  };

  const tokenCount = streamingTokens ? streamingTokens.trim().split(/\s+/).filter(Boolean).length : 0;
  const showBody = !compact && (isExpanded || normState === 'error');

  return (
    <div
      data-testid="agent-runner"
      className={`bg-slate-900 ${embedded && !showBody ? '' : 'border-b border-slate-800'} transition-all ${className} ${
        embedded && normState === 'idle' ? 'hidden' : ''
      }`}
    >
      {/* Top Header / Status Control Bar */}
      <div
        className={`px-3 py-1 flex items-center justify-between border-b border-slate-800/80 bg-slate-950/70 min-h-[30px] ${
          embedded ? 'sr-only' : ''
        }`}
      >
        <div className="flex items-center space-x-2 min-w-0">
          {embedded ? (
            <>
              {/* Preserved in DOM with sr-only for accessibility & test selectors; eliminates duplicate Idle/Ready status */}
              <div data-testid="agent-status-badge" className="sr-only">
                <span data-testid="agent-status-label">{displayLabel}</span>
              </div>
              {stepMessage && (
                <span data-testid="agent-step-message" className="sr-only">
                  {stepMessage}
                </span>
              )}
              <div className="flex items-center space-x-1.5 text-xs">
                <Terminal className="w-3 h-3 text-sky-400 shrink-0" />
                <span className="font-mono text-[11px] text-slate-300 font-medium">
                  {normState === 'idle'
                    ? 'Execution Traces & Engine Metrics'
                    : normState === 'complete'
                    ? 'ReAct Execution Traces'
                    : `${displayLabel} Pipeline`}
                </span>
              </div>
            </>
          ) : (
            <>
              {/* Agent State Badge */}
              <div
                data-testid="agent-status-badge"
                className={`flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full border text-xs font-semibold shadow-xs shrink-0 ${getStateBadgeStyle()}`}
              >
                {getStateIcon()}
                <span data-testid="agent-status-label">{displayLabel}</span>
              </div>

              {/* Active Step Description in Status Rail */}
              {stepMessage && (
                <span
                  data-testid="agent-step-message"
                  className="truncate font-mono text-xs text-slate-300 max-w-[160px] sm:max-w-[240px]"
                  title={stepMessage}
                >
                  {stepMessage}
                </span>
              )}
            </>
          )}

          {/* Elapsed Timer - visually hidden when embedded to prevent duplicate timers */}
          {elapsedMs > 0 && (
            <div
              data-testid="agent-elapsed-time"
              className={`flex items-center space-x-1 text-[11px] font-mono text-slate-300 bg-slate-900 px-2 py-0.5 rounded border border-slate-700 shrink-0 ${
                embedded ? 'sr-only' : ''
              }`}
            >
              <Clock className="w-3 h-3 text-slate-400" />
              <span data-testid="agent-elapsed-timer">{(elapsedMs / 1000).toFixed(1)}s</span>
            </div>
          )}

          {/* Active Chunks Badge */}
          {chunkCount > 0 && (
            <div
              data-testid="agent-chunk-count"
              className="flex items-center space-x-1 text-[11px] font-mono text-sky-300 bg-sky-950/60 px-2 py-0.5 rounded border border-sky-700/60 shrink-0"
            >
              <Layers className="w-3 h-3 text-sky-400" />
              <span data-testid="agent-active-chunks">{chunkCount} chunks</span>
            </div>
          )}
        </div>

        {/* Action Controls (omitted when embedded since AgenticLoopBanner owns controls) */}
        {!embedded && (
          <div data-testid="agent-controls" className="flex items-center space-x-1.5 shrink-0 ml-2">
            {isBusy && onCancel && (
              <button
                onClick={onCancel}
                data-testid="agent-cancel-btn"
                className="flex items-center space-x-1 text-xs text-rose-300 hover:text-white bg-rose-950 hover:bg-rose-900 border border-rose-700 px-2 py-0.5 rounded transition-colors cursor-pointer shadow-xs"
                title="Cancel current query"
              >
                <StopCircle className="w-3 h-3" />
                <span>Stop</span>
              </button>
            )}

            {(normState === 'complete' || normState === 'error') && onReset && (
              <button
                onClick={onReset}
                data-testid="agent-reset-btn"
                className="flex items-center space-x-1 text-xs text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-600 px-2 py-0.5 rounded transition-colors cursor-pointer shadow-xs emil-press active:scale-95"
                title="Reset agent state"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}

            <button
              onClick={toggleExpanded}
              data-testid="agent-toggle-traces-btn"
              className="flex items-center space-x-1 text-xs text-slate-300 hover:text-white px-2 py-0.5 rounded bg-slate-800/80 hover:bg-slate-700 border border-slate-700 transition-colors cursor-pointer shadow-xs emil-press active:scale-95"
              title={isExpanded ? 'Collapse agent traces' : 'Expand agent traces'}
            >
              <span className="text-[11px] font-sans">Traces</span>
              {isExpanded ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
            </button>
          </div>
        )}
      </div>

      {/* Expandable Body */}
      {showBody && (
        <div className="p-3 space-y-2.5 bg-slate-950/40">
          {/* Execution Steps / Traces */}
          <div data-testid="agent-steps-list" className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {activeSteps.map((step, idx) => (
              <div
                key={step.id || `step-${idx}`}
                data-testid="agent-step-item"
                data-step-id={step.id || `step-${idx}`}
                className={`flex items-center justify-between p-2 rounded text-xs border transition-colors ${
                  step.status === 'running'
                    ? 'bg-sky-950/60 border-sky-600/70 text-sky-200 shadow-xs'
                    : step.status === 'completed'
                    ? 'bg-slate-900 border-slate-700/80 text-slate-200'
                    : step.status === 'error'
                    ? 'bg-rose-950/60 border-rose-600/70 text-rose-200 shadow-xs'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                <div className="flex items-center space-x-2 min-w-0">
                  <span className="shrink-0">{getStepStatusIcon(step.status)}</span>
                  <span
                    data-testid={`agent-step-name-${step.id || idx}`}
                    className={`truncate font-medium text-xs ${
                      step.status === 'running'
                        ? 'text-sky-300 font-semibold'
                        : step.status === 'completed'
                        ? 'text-slate-200'
                        : step.status === 'error'
                        ? 'text-rose-300'
                        : 'text-slate-400'
                    }`}
                  >
                    {step.name}
                  </span>
                </div>

                <span
                  data-testid="agent-step-status"
                  className="text-[11px] uppercase font-mono tracking-wider text-slate-400 shrink-0 ml-1 font-semibold"
                >
                  {step.status}
                </span>
              </div>
            ))}
          </div>

          {/* Streaming Tokens Display */}
          {(Boolean(streamingTokens) || normState === 'synthesizing') && (
            <div
              data-testid="agent-streaming-output"
              className="mt-2 p-2.5 rounded bg-slate-950 border border-slate-700/80 text-xs font-mono shadow-xs"
            >
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-800 text-[11px] text-slate-300">
                <span className="flex items-center space-x-1.5 text-sky-400 font-semibold">
                  <Terminal className="w-3.5 h-3.5" />
                  <span>WebLLM Token Stream</span>
                </span>
                <div className="flex items-center space-x-2">
                  {tokenCount > 0 && (
                    <span data-testid="agent-token-count" className="text-slate-300 font-mono font-medium">
                      {tokenCount} tokens
                    </span>
                  )}
                  <button
                    onClick={() => setIsTokenStreamExpanded((prev) => !prev)}
                    data-testid="agent-toggle-token-stream-btn"
                    className="text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 hover:border-slate-700"
                    title={isTokenStreamExpanded ? 'Hide raw token stream' : 'Show raw token stream'}
                  >
                    {isTokenStreamExpanded ? 'Hide stream' : 'Show stream'}
                  </button>
                </div>
              </div>

              <div
                data-testid="agent-streaming-tokens"
                className={`mt-2 text-slate-100 leading-relaxed whitespace-pre-wrap break-words max-h-36 overflow-y-auto ${
                  isTokenStreamExpanded ? 'block' : 'hidden'
                }`}
              >
                {streamingTokens ? (
                  <>
                    {streamingTokens}
                    {isBusy && (
                      <span
                        data-testid="streaming-cursor"
                        className="inline-block w-1.5 h-3.5 ml-0.5 bg-sky-400 animate-pulse align-middle"
                      />
                    )}
                  </>
                ) : (
                  <span
                    data-testid="agent-streaming-placeholder"
                    className="text-slate-400 italic flex items-center space-x-1.5"
                  >
                    <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                    <span>Awaiting initial token from WebLLM SLM engine...</span>
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Error Banner */}
          {normState === 'error' && errorMsg && (
            <div
              data-testid="agent-error-banner"
              className="p-2.5 rounded bg-rose-950/70 border border-rose-600/80 flex items-start space-x-2 text-xs text-rose-200 shadow-xs"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <span className="font-semibold block text-rose-200">ReAct Loop Execution Failed</span>
                <span data-testid="agent-error-message" className="text-rose-200/90 break-words font-mono text-[11px]">
                  {errorMsg}
                </span>
              </div>
            </div>
          )}

          {/* Live NemoIR WorkflowTraceDrawer Integration */}
          {timeline && timeline.length > 0 && (
            <div data-testid="agent-trace-drawer" className="pt-2 border-t border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                <span className="text-sky-300 font-semibold">NemoIR Event Trace</span>
                {traceBytes && onExportTrace && (
                  <button
                    type="button"
                    data-testid="export-nemotrace-btn"
                    onClick={onExportTrace}
                    className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-sky-300 hover:text-sky-200 transition-colors cursor-pointer emil-press"
                    title="Download verifiable NemoTrace audit archive (.nemotrace)"
                  >
                    <Download className="w-3 h-3" />
                    <span>Export .nemotrace</span>
                  </button>
                )}
              </div>
              <WorkflowTraceDrawer items={timeline} maxHeight="180px" className="nemoir-trace-dark" />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
