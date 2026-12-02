import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { StudioTopbar } from '../components/studio/StudioTopbar';
import { SearchHitCards } from '../components/studio/SearchHitCards';
import { ConnectRepoModal } from '../components/repo/ConnectRepoModal';
import { TraceAuditModal } from '../components/studio/TraceAuditModal';
import { AstCodeChunk, UseWebLLMReturn } from '../types';

const mockWebLLM: UseWebLLMReturn = {
  status: 'unloaded',
  progress: 0,
  progressText: '',
  currentModel: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
  error: null,
  isWebGPUSupported: true,
  engine: null,
  loadModel: vi.fn(),
  generate: vi.fn(),
  generateStream: vi.fn(),
  initEngine: vi.fn(),
  interrupt: vi.fn(),
  unload: vi.fn(),
};

describe('Precision Instrument Audit Remediation Suite', () => {
  it('keeps model-picker-btn accessible on mobile viewports and opens Model Manager safely', async () => {
    const user = userEvent.setup();
    const onOpenModelManager = vi.fn();
    const loadSpy = vi.fn();

    render(
      <StudioTopbar
        webLLM={{ ...mockWebLLM, loadModel: loadSpy }}
        agentStatus={{ state: 'Idle', currentStepMessage: 'Ready', activeChunkCount: 0, elapsedMs: 0 }}
        onOpenModelManager={onOpenModelManager}
      />
    );

    const picker = screen.getByTestId('model-picker-btn');
    expect(picker.className).not.toContain('hidden');
    await user.click(picker);
    expect(onOpenModelManager).toHaveBeenCalledTimes(1);
    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('requires two-step confirmation before clearing a research session', async () => {
    const user = userEvent.setup();
    const onClearSession = vi.fn();

    render(
      <StudioTopbar
        webLLM={mockWebLLM}
        agentStatus={{ state: 'Idle', currentStepMessage: 'Ready', activeChunkCount: 0, elapsedMs: 0 }}
        hasConversation={true}
        onClearSession={onClearSession}
      />
    );

    await user.click(screen.getByTestId('clear-chat-btn'));
    expect(onClearSession).not.toHaveBeenCalled();
    expect(screen.getByTestId('confirm-clear-chat-btn')).toBeInTheDocument();

    await user.click(screen.getByTestId('confirm-clear-chat-btn'));
    expect(onClearSession).toHaveBeenCalledTimes(1);
  });

  it('renders SearchHitCards with flat accessible buttons (zero nested interactive buttons)', () => {
    const hit: AstCodeChunk = {
      id: 'h1',
      filePath: 'src/auth.py',
      fileName: 'auth.py',
      identifier: 'verify_token',
      astNodeType: 'FunctionDef',
      startLine: 10,
      endLine: 25,
      relevanceScore: 0.95,
      code: 'def verify_token(tok):\n    return tok is not None',
      matchLines: [{ lineNumber: 11, lineText: '    return tok is not None', matchSpans: [[11, 14]] }],
    };

    const { container } = render(<SearchHitCards hits={[hit]} onSelectHit={vi.fn()} />);
    const buttons = container.querySelectorAll('button');
    buttons.forEach((btn) => {
      expect(btn.querySelector('button')).toBeNull();
      expect(btn.closest('[role="button"]')).toBeNull();
    });
  });

  it('associates Local Repository Path label with #repo-path-input in ConnectRepoModal', () => {
    render(<ConnectRepoModal isOpen={true} onClose={vi.fn()} initialTab="add" />);
    const input = screen.getByLabelText(/Local Repository Path/i);
    expect(input).toHaveAttribute('id', 'repo-path-input');
  });

  it('traps focus and restores focus on close in TraceAuditModal', async () => {
    const user = userEvent.setup();

    const Wrapper: React.FC = () => {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <button type="button" data-testid="trigger-trace" onClick={() => setOpen(true)}>
            Open Trace
          </button>
          <TraceAuditModal isOpen={open} onClose={() => setOpen(false)} />
        </>
      );
    };

    render(<Wrapper />);
    const trigger = screen.getByTestId('trigger-trace');
    await user.click(trigger);

    const closeBtn = screen.getByTestId('close-trace-audit-btn');
    expect(document.activeElement).toBe(closeBtn);

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('trace-audit-modal')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });
});
