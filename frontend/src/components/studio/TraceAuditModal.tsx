import React, { useEffect } from 'react';
import { Download, ShieldCheck, Terminal, X } from 'lucide-react';
import { WorkflowTraceDrawer, type CoalescedTimelineItem } from '@nemoir/web-ui';
import type { HostProvenance } from '@nemoir/web-runtime';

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
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      data-testid="trace-audit-modal"
      role="dialog"
      aria-modal="true"
      aria-label="NemoIR Workflow Audit Trace"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl bg-[#0c111d] border border-slate-700/80 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2 bg-[#090d16]">
          <div className="flex items-center space-x-2 min-w-0">
            <Terminal className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-100 truncate">
              NemoIR Verifiable Execution Trace
            </h2>
            {provenance?.irSha256 && (
              <span className="hidden sm:inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-[#070a12] border border-slate-800 text-[10px] font-mono text-emerald-300">
                <ShieldCheck className="w-3 h-3 text-emerald-400" />
                <span>IR {provenance.irSha256.slice(0, 12)}</span>
              </span>
            )}
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            {traceBytes && onExportTrace && (
              <button
                type="button"
                data-testid="export-nemotrace-btn"
                onClick={onExportTrace}
                className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-[#070a12] hover:bg-slate-800 border border-slate-700 text-xs font-mono text-sky-300 hover:text-sky-200 transition-colors cursor-pointer emil-press"
                title="Download verifiable NemoTrace archive (.nemotrace)"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export .nemotrace</span>
              </button>
            )}
            <button
              type="button"
              data-testid="close-trace-audit-btn"
              onClick={onClose}
              aria-label="Close audit trace"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto flex-1 bg-[#070a12]">
          {timeline.length > 0 ? (
            <WorkflowTraceDrawer items={timeline} maxHeight="420px" className="nemoir-trace-dark" />
          ) : (
            <div className="py-10 text-center text-xs font-mono text-slate-400">
              No workflow events recorded yet. Submit a Codebase search to capture a verifiable NemoIR trace.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
