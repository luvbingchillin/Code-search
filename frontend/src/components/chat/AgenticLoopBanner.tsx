import React from 'react';
import {
  Brain,
  Search,
  Cpu,
  CheckCircle,
  AlertTriangle,
  Clock,
  XSquare,
  PanelLeftClose,
  RotateCcw,
  Layers,
  Terminal,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { AgentStatus, ReActState } from '../../types';

export interface AgenticLoopBannerProps {
  status: AgentStatus;
  onCancel?: () => void;
  onMinimize?: () => void;
  onClearChat?: () => void;
  chunkCount?: number;
  isTracesExpanded?: boolean;
  onToggleTraces?: () => void;
}

interface StepItem {
  id: string;
  name: ReActState | 'Input';
  label: string;
}

const STEPS: StepItem[] = [
  { id: 'step-1', name: 'Input', label: 'Query' },
  { id: 'step-2', name: 'Thinking', label: 'Thinking' },
  { id: 'step-3', name: 'Searching AST', label: 'Code Search' },
  { id: 'step-4', name: 'Synthesizing', label: 'Synthesizing' },
];

export const AgenticLoopBanner: React.FC<AgenticLoopBannerProps> = ({
  status,
  onCancel,
  onMinimize,
  onClearChat,
  chunkCount,
  isTracesExpanded = false,
  onToggleTraces,
}) => {
  const getStepStatus = (stepName: StepItem['name']): 'upcoming' | 'current' | 'completed' => {
    if (status.state === 'Error') {
      return 'upcoming';
    }

    const order: Array<ReActState | 'Input'> = [
      'Input',
      'Thinking',
      'Searching AST',
      'Synthesizing',
      'Complete',
    ];
    const currentIndex = order.indexOf(status.state);
    const stepIndex = order.indexOf(stepName);

    if (status.state === 'Complete') {
      return 'completed';
    }
    if (stepIndex < currentIndex) {
      return 'completed';
    }
    if (stepIndex === currentIndex) {
      return 'current';
    }
    return 'upcoming';
  };

  const getStateColor = (state: ReActState) => {
    switch (state) {
      case 'Thinking':
        return 'text-amber-300 bg-amber-950/80 border-amber-600/70 shadow-amber-950/30';
      case 'Searching AST':
        return 'text-sky-300 bg-sky-950/80 border-sky-600/70 shadow-sky-950/30';
      case 'Synthesizing':
        return 'text-teal-300 bg-teal-950/80 border-teal-600/70 shadow-teal-950/30';
      case 'Complete':
        return 'text-emerald-300 bg-emerald-950/80 border-emerald-600/70 shadow-emerald-950/30';
      case 'Error':
        return 'text-rose-300 bg-rose-950/80 border-rose-600/70 shadow-rose-950/30';
      case 'Idle':
      default:
        return 'text-slate-300 bg-slate-800/90 border-slate-700';
    }
  };

  const getStateIcon = (state: ReActState) => {
    switch (state) {
      case 'Thinking':
        return <Brain className="w-4 h-4 animate-pulse text-amber-400" />;
      case 'Searching AST':
        return <Search className="w-4 h-4 animate-pulse text-sky-400" />;
      case 'Synthesizing':
        return <Cpu className="w-4 h-4 animate-spin text-teal-400" />;
      case 'Complete':
        return <CheckCircle className="w-4 h-4 text-emerald-400" />;
      case 'Error':
        return <AlertTriangle className="w-4 h-4 text-rose-400" />;
      case 'Idle':
      default:
        return <div className="w-2 h-2 rounded-full bg-slate-400" />;
    }
  };

  const isBusy = status.state === 'Thinking' || status.state === 'Searching AST' || status.state === 'Synthesizing';

  // Localized elapsed stopwatch: ticks only inside this banner during active work
  // instead of re-rendering the entire App tree at 10Hz.
  const [liveElapsedMs, setLiveElapsedMs] = React.useState<number>(status.elapsedMs);
  const startWallRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!isBusy) {
      startWallRef.current = null;
      setLiveElapsedMs(status.elapsedMs);
      return;
    }
    const baseElapsed = status.elapsedMs > 0 ? status.elapsedMs : 0;
    startWallRef.current = Date.now() - baseElapsed;
    setLiveElapsedMs(baseElapsed);
    const id = window.setInterval(() => {
      if (startWallRef.current !== null) {
        setLiveElapsedMs(Date.now() - startWallRef.current);
      }
    }, 100);
    return () => {
      window.clearInterval(id);
    };
  }, [isBusy, status.elapsedMs]);

  const displayedElapsedMs = isBusy ? Math.max(status.elapsedMs, liveElapsedMs) : status.elapsedMs;

  return (
    <div
      data-testid="agentic-loop-banner"
      className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex flex-nowrap items-center justify-between gap-2 text-xs select-none shrink-0 overflow-hidden"
    >
      {/* Left: State Badge & Step Description */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="flex items-center space-x-2 min-w-0 flex-1 overflow-hidden"
      >
        <div className={`flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full border text-xs font-semibold shrink-0 shadow-xs ${getStateColor(status.state)}`}>
          {getStateIcon(status.state)}
          <span data-testid="agentic-state-label">{status.state}</span>
        </div>

        <span
          data-testid="agentic-step-description"
          className="hidden @[380px]:inline text-slate-200 font-mono text-xs truncate min-w-0 leading-tight"
          title={status.error || status.currentStepMessage}
        >
          {status.error ? (
            <span className="text-rose-300 font-semibold">{status.error}</span>
          ) : (
            status.currentStepMessage
          )}
        </span>
      </div>

      {/* Right: Stepper (only when container width >= 760px), Timer, Traces, Clear, Minimize */}
      <div className="flex items-center space-x-2 shrink-0 ml-auto">
        {/* Horizontal 4-step Mini Stepper (hidden below 760px pane width so it never collides with left status text) */}
        {status.state !== 'Idle' && (
          <div data-testid="agentic-stepper" className="hidden @[760px]:flex items-center space-x-2">
            {STEPS.map((step, idx) => {
              const stepStatus = getStepStatus(step.name);
              return (
                <div key={step.id} className="flex items-center space-x-1 text-[11px]">
                  <span
                    className={`w-4 h-4 rounded-full flex items-center justify-center font-mono font-bold text-[11px] ${
                      stepStatus === 'completed'
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/70'
                        : stepStatus === 'current'
                        ? 'bg-sky-600 text-white shadow-xs shadow-sky-500/50 emil-beacon ring-2 ring-sky-400/60'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                    }`}
                  >
                    {stepStatus === 'completed' ? '✓' : idx + 1}
                  </span>
                  <span
                    className={`font-medium ${
                      stepStatus === 'completed'
                        ? 'text-emerald-300 font-medium'
                        : stepStatus === 'current'
                        ? 'text-sky-300 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    {step.label}
                  </span>
                  {idx < STEPS.length - 1 && (
                    <span className="text-slate-400 select-none">→</span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Elapsed Timer */}
        {displayedElapsedMs > 0 && (
          <div
            data-testid="agentic-elapsed-timer"
            className="flex items-center space-x-1 text-[11px] font-mono text-slate-200 bg-slate-950 px-2 py-0.5 rounded border border-slate-700"
          >
            <Clock className="w-3 h-3 text-slate-400" />
            <span>{(displayedElapsedMs / 1000).toFixed(1)}s</span>
          </div>
        )}

        {/* Active Definitions Badge (shown once a query runs or completes) */}
        {status.state !== 'Idle' && chunkCount !== undefined && chunkCount > 0 && (
          <div
            data-testid="banner-chunk-count"
            className="hidden @[480px]:flex items-center space-x-1 text-[11px] font-mono text-sky-300 bg-sky-950/60 px-2 py-0.5 rounded border border-sky-700/60 shrink-0"
            title={`${chunkCount} code definitions retrieved`}
          >
            <Layers className="w-3 h-3 text-sky-400" />
            <span>{chunkCount} definitions</span>
          </div>
        )}

        {/* Traces Expand/Collapse Toggle */}
        {onToggleTraces && (
          <button
            type="button"
            data-testid="banner-toggle-traces-btn"
            onClick={onToggleTraces}
            className="flex items-center space-x-1 text-[11px] font-mono text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2 min-h-[28px] py-1 rounded transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
            title={isTracesExpanded ? 'Hide execution traces' : 'Show execution traces'}
            aria-label="Toggle execution traces"
          >
            <Terminal className="w-3 h-3 text-sky-400" />
            <span>Traces</span>
            {isTracesExpanded ? (
              <ChevronUp className="w-3 h-3 text-slate-400" />
            ) : (
              <ChevronDown className="w-3 h-3 text-slate-400" />
            )}
          </button>
        )}

        {/* Cancel Action */}
        {isBusy && onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="flex items-center space-x-1 text-[11px] font-semibold text-rose-300 hover:text-white transition-colors px-2 min-h-[28px] py-1 rounded bg-rose-950 hover:bg-rose-900 border border-rose-700 cursor-pointer shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 emil-press"
            title="Cancel current query"
          >
            <XSquare className="w-3.5 h-3.5 text-rose-400" />
            <span>Cancel</span>
          </button>
        )}

        {/* Clear / New Chat Action */}
        {onClearChat && !isBusy && (
          <button
            type="button"
            data-testid="clear-chat-btn"
            onClick={onClearChat}
            className="p-1.5 min-w-[28px] min-h-[28px] flex items-center justify-center rounded text-slate-400 hover:text-sky-300 hover:bg-slate-800 transition-colors cursor-pointer border border-transparent hover:border-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
            title="Clear conversation"
            aria-label="Clear conversation"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Minimize Chat Pane Action (Desktop md+ only) */}
        {onMinimize && (
          <button
            type="button"
            data-testid="minimize-chat-btn"
            onClick={onMinimize}
            className="hidden md:flex p-1.5 min-w-[28px] min-h-[28px] items-center justify-center rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer border border-transparent hover:border-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press"
            title="Minimize chat pane (Ctrl+B)"
            aria-label="Minimize chat pane"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
