import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  DownloadSimple,
  ShieldCheck,
  TerminalWindow,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { WorkflowTraceDrawer, type CoalescedTimelineItem } from '@nemoir/web-ui';
import {
  canDownloadTraceArchive,
  downloadTraceArchive,
  verifyArchive,
  type HostProvenance,
  type VerificationReport,
} from '@nemoir/web-runtime';
import { useFocusTrap } from '../../hooks/useFocusTrap';

export interface TraceAuditModalProps {
  isOpen: boolean;
  onClose: () => void;
  timeline?: readonly CoalescedTimelineItem[];
  traceBytes?: Uint8Array | null;
  provenance?: HostProvenance | null;
  onExportTrace?: () => void;
}

function extractStageSummary(timeline: readonly CoalescedTimelineItem[]): {
  stages: string[];
  retryCount: number;
} {
  const stages: string[] = [];
  let retryCount = 0;
  for (const item of timeline) {
    if (item.kind !== 'event') continue;
    const ev = item.event;
    if (ev.kind === 'stage_started' && ev.stageId) {
      if (stages[stages.length - 1] !== ev.stageId) {
        stages.push(ev.stageId);
      }
    } else if (ev.kind === 'model_retry') {
      retryCount += 1;
    }
  }
  return { stages, retryCount };
}

export const TraceAuditModal: React.FC<TraceAuditModalProps> = ({
  isOpen,
  onClose,
  timeline = [],
  traceBytes,
  provenance,
  onExportTrace,
}) => {
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen, onClose);
  const [verification, setVerification] = useState<VerificationReport | null>(null);

  useEffect(() => {
    if (!isOpen || !traceBytes) {
      setVerification(null);
      return;
    }
    let active = true;
    verifyArchive(traceBytes)
      .then((report) => {
        if (active) setVerification(report);
      })
      .catch(() => {
        if (active) setVerification(null);
      });
    return () => {
      active = false;
    };
  }, [isOpen, traceBytes]);

  const { stages, retryCount } = useMemo(() => extractStageSummary(timeline), [timeline]);

  if (!isOpen) return null;

  return (
    <div
      data-testid="trace-audit-modal"
      role="dialog"
      aria-modal="true"
      aria-label="NemoIR Workflow Execution Trace"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-backdrop backdrop-blur-xs emil-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl bg-panel border border-strong studio-shadow-popover overflow-hidden focus:outline-none emil-modal"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-subtle bg-chrome space-y-1">
          <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <TerminalWindow size={16} weight="duotone" className="text-accent shrink-0" />
            <h2 className="text-sm font-semibold text-ink truncate">
              Workflow Execution Trace
            </h2>
            {verification && (
              <span
                data-testid="trace-verification-badge"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-mono shrink-0 ${
                  verification.ok
                    ? 'bg-ok-tint border-ok-border text-ok'
                    : 'bg-warn-tint border-warn-border text-warn'
                }`}
                title={
                  verification.ok
                    ? `Archive verified (integrity: ${verification.integrity}, structural: ${verification.structural})`
                    : `Verification issue (integrity: ${verification.integrity}, structural: ${verification.structural})`
                }
              >
                {verification.ok ? (
                  <ShieldCheck size={12} weight="duotone" />
                ) : (
                  <WarningCircle size={12} weight="duotone" />
                )}
                <span>{verification.ok ? 'Verified' : 'Unverified'}</span>
              </span>
            )}
            {provenance?.irSha256 && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-canvas border border-subtle text-[10px] font-mono text-ink-muted shrink-0">
                <span>IR {provenance.irSha256.slice(0, 12)}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {traceBytes && (
              <button
                type="button"
                data-testid="export-nemotrace-btn"
                onClick={() => {
                  if (traceBytes && canDownloadTraceArchive()) {
                    downloadTraceArchive(traceBytes, 'codeseek-run');
                  } else {
                    onExportTrace?.();
                  }
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-canvas hover:bg-elevated border border-strong text-xs font-mono text-accent hover:text-accent-strong transition-colors cursor-pointer emil-press"
                title="Download verifiable NemoTrace archive (.nemotrace)"
              >
                <DownloadSimple size={14} weight="bold" />
                <span>Export .nemotrace</span>
              </button>
            )}
            <button
              type="button"
              data-testid="close-trace-audit-btn"
              onClick={onClose}
              aria-label="Close audit trace"
              className="w-7 h-7 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated flex items-center justify-center cursor-pointer transition-colors"
            >
              <X size={15} weight="bold" />
            </button>
          </div>
          </div>
          <p className="text-[11px] text-ink-muted">
            Verifiable local execution log showing every search step and confirming policy-checked local-only retrieval.
          </p>
        </div>

        {/* Compact Executed Stage Path Strip */}
        {stages.length > 0 && (
          <div
            data-testid="trace-stage-path"
            className="px-4 py-2 border-b border-subtle bg-panel flex flex-wrap items-center gap-1.5 text-[11px] font-mono"
          >
            {stages.map((stage, idx) => (
              <React.Fragment key={`${stage}-${idx}`}>
                {idx > 0 && <ArrowRight size={11} className="text-ink-muted shrink-0" />}
                <span className="px-2 py-0.5 rounded bg-canvas border border-subtle text-ink-secondary">
                  {stage}
                </span>
              </React.Fragment>
            ))}
            {retryCount > 0 && (
              <span className="ml-auto px-2 py-0.5 rounded bg-warn-tint border border-warn-border text-[10px] text-warn">
                {retryCount} grounding {retryCount === 1 ? 'retry' : 'retries'}
              </span>
            )}
          </div>
        )}

        {/* Body */}
        <div className="p-4 overflow-y-auto flex-1 bg-canvas">
          {timeline.length > 0 ? (
            <WorkflowTraceDrawer items={timeline} maxHeight="420px" className="nemoir-trace-dark" />
          ) : (
            <div className="py-10 text-center text-xs font-mono text-ink-muted">
              No workflow events recorded yet. Submit a Codebase search to capture a verifiable NemoIR trace.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
