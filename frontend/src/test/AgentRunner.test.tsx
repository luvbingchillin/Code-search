import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { TraceAuditModal } from '../components/studio/TraceAuditModal';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import App from '../App';

describe('TraceAuditModal & Studio Execution Audit Suite', () => {
  it('does not mount dialog when isOpen is false', () => {
    render(<TraceAuditModal isOpen={false} onClose={vi.fn()} />);
    expect(screen.queryByTestId('trace-audit-modal')).not.toBeInTheDocument();
  });

  it('mounts dialog with accessibility semantics, provenance SHA, and triggers onExportTrace', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onExport = vi.fn();

    render(
      <TraceAuditModal
        isOpen={true}
        onClose={onClose}
        traceBytes={new Uint8Array([1, 2, 3])}
        provenance={{
          irSha256: 'deadbeef1234567890abcdef',
          runtimeVersion: '0.1.0',
        } as any}
        onExportTrace={onExport}
      />
    );

    const modal = screen.getByTestId('trace-audit-modal');
    expect(modal).toHaveAttribute('role', 'dialog');
    expect(modal).toHaveAttribute('aria-modal', 'true');
    expect(modal).toHaveTextContent('deadbeef1234');

    const exportBtn = screen.getByTestId('export-nemotrace-btn');
    await user.click(exportBtn);
    expect(onExport).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes cleanly via close button click', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(<TraceAuditModal isOpen={true} onClose={onClose} />);
    await user.click(screen.getByTestId('close-trace-audit-btn'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders open-trace-audit-btn on completed assistant replies in ResearchFeed when trace is available', async () => {
    const user = userEvent.setup();
    const onOpenAudit = vi.fn();

    render(
      <ResearchFeed
        messages={[
          { id: 'u1', role: 'user', content: 'Where is Session.send?', timestamp: '10:00' },
          {
            id: 'a1',
            role: 'assistant',
            content: 'Session.send sends prepared requests.',
            timestamp: '10:01',
            metrics: { latencyMs: 450, astNodesSearched: 3, tokensGenerated: 0 },
          },
        ]}
        chunks={[]}
        status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 450, activeChunkCount: 3 }}
        traceAvailable={true}
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onOpenTraceAudit={onOpenAudit}
      />
    );

    const auditBtn = screen.getByTestId('open-trace-audit-btn');
    expect(auditBtn).toBeInTheDocument();
    await user.click(auditBtn);
    expect(onOpenAudit).toHaveBeenCalledTimes(1);
  });

  it('renders clean studio shell when mounting App', () => {
    render(<App />);
    expect(screen.getByTestId('studio-shell')).toBeInTheDocument();
    expect(screen.getByTestId('studio-topbar')).toBeInTheDocument();
  });
});
