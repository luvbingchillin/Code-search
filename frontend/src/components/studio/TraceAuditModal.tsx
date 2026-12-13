import React from 'react';
import { DownloadSimple, ShieldCheck, TerminalWindow, X } from '@phosphor-icons/react';
import { WorkflowTraceDrawer, type CoalescedTimelineItem } from '@nemoir/web-ui';
import {
  canDownloadTraceArchive,
  downloadTraceArchive,
  type HostProvenance,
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

export const TraceAuditModal: React.FC<TraceAuditModalProps> = ({
  isOpen,
  onClose,
  timeline = [],
  traceBytes,
  provenance,
  onExportTrace,
}) => {
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div
      data-testid="trace-audit-modal"
      role="dialog"
      aria-modal="true"
      aria-label="NemoIR Workflow Audit Trace"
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
        <div className="px-4 py-3 border-b border-subtle flex items-center justify-between gap-2 bg-chrome">
          <div className="flex items-center gap-2 min-w-0">
            <TerminalWindow size={16} weight="duotone" className="text-accent shrink-0" />
            <h2 className="text-sm font-semibold text-ink truncate">
              NemoIR Verifiable Execution Trace
            </h2>
            {provenance?.irSha256 && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-canvas border border-subtle text-[10px] font-mono text-ok">
                <ShieldCheck size={12} weight="duotone" className="text-ok" />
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
