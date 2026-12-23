import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, act, renderHook } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { useWebLLM } from '../hooks/useWebLLM';
import { mockAstChunks } from './fixtures/mockData';
import { apiClient } from '../services/apiClient';
import { getMockStrataGraph } from '../services/mockStrataData';

describe('Performance & Hardware Optimization Regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('defers 3D Strata graph fetch until switching out of plain Source view', async () => {
    const user = userEvent.setup();
    const strataSpy = vi
      .spyOn(apiClient, 'getRepoStrataGraph')
      .mockImplementation(async (repoId: string) => getMockStrataGraph(repoId));

    const Harness: React.FC = () => {
      const [mode, setMode] = React.useState<'files' | 'source' | 'strata' | 'notes'>('source');
      return (
        <EvidenceInspector
          mode={mode}
          onChangeMode={setMode}
          onClose={vi.fn()}
          isExpanded={false}
          onToggleExpand={vi.fn()}
          chunks={mockAstChunks}
          selectedChunkId={mockAstChunks[0].id}
          onSelectChunk={vi.fn()}
          activeRepoId="requests"
        />
      );
    };

    render(<Harness />);
    expect(screen.getByTestId('code-display')).toBeInTheDocument();
    expect(strataSpy).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('view-mode-strata-btn'));
    expect(await screen.findByTestId('architecture-flow-canvas')).toBeInTheDocument();
    expect(strataSpy).toHaveBeenCalledTimes(1);
    expect(strataSpy).toHaveBeenCalledWith('requests', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('unloads WebLLM cleanly when invoked with DOM click event object', async () => {
    const { result } = renderHook(() => useWebLLM({ idleUnloadMs: 0 }));

    await act(async () => {
      // Simulate `<button onClick={webLLM.unload}>` passing an object
      await (result.current.unload as unknown as (e: unknown) => Promise<void>)({ type: 'click' });
    });

    expect(result.current.status).toBe('unloaded');
    expect(result.current.progressText).toBe('WebLLM Engine unloaded');
  });
});
