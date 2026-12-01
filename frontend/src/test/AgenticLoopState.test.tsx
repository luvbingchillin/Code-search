import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import { AgentStatus } from '../types';

describe('Studio Agentic Progress & State Transitions Suite', () => {
  it('renders inline progress indicator for Thinking -> Searching AST -> Synthesizing and hides on Complete', () => {
    const statuses: AgentStatus[] = [
      { state: 'Idle', currentStepMessage: 'System ready', elapsedMs: 0, activeChunkCount: 0 },
      { state: 'Thinking', currentStepMessage: 'Analyzing code semantics & query intent...', elapsedMs: 250, activeChunkCount: 0 },
      { state: 'Searching AST', currentStepMessage: 'Querying NemoIR vector index for Python AST nodes...', elapsedMs: 650, activeChunkCount: 3 },
      { state: 'Synthesizing', currentStepMessage: 'Synthesizing response via WebLLM model...', elapsedMs: 1200, activeChunkCount: 3 },
      { state: 'Complete', currentStepMessage: 'Search completed successfully in 1.4s', elapsedMs: 1400, activeChunkCount: 3 },
    ];

    const { rerender } = render(
      <ResearchFeed
        messages={[]}
        chunks={[]}
        status={statuses[0]}
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );
    expect(screen.queryByTestId('studio-progress-status')).not.toBeInTheDocument();

    // 1. Thinking
    rerender(
      <ResearchFeed
        messages={[]}
        chunks={[]}
        status={statuses[1]}
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );
    expect(screen.getByTestId('studio-progress-status')).toHaveTextContent('Thinking');
    expect(screen.getByTestId('studio-progress-status')).toHaveTextContent('Analyzing code semantics');

    // 2. Searching AST
    rerender(
      <ResearchFeed
        messages={[]}
        chunks={[]}
        status={statuses[2]}
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );
    expect(screen.getByTestId('studio-progress-status')).toHaveTextContent('Searching AST');

    // 3. Synthesizing keeps loading animation visible and hides raw streaming tokens until complete
    rerender(
      <ResearchFeed
        messages={[]}
        chunks={[]}
        status={statuses[3]}
        streamingTokens="Analyzing Session.send..."
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );
    expect(screen.getByTestId('studio-progress-status')).toHaveTextContent('Synthesizing');
    expect(screen.getByTestId('studio-progress-status')).not.toHaveTextContent('Analyzing Session.send...');
    expect(screen.queryByTestId('studio-streaming-preview')).not.toBeInTheDocument();

    // 4. Complete clears inline progress banner
    rerender(
      <ResearchFeed
        messages={[]}
        chunks={[]}
        status={statuses[4]}
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );
    expect(screen.queryByTestId('studio-progress-status')).not.toBeInTheDocument();
  });

  it('transitions into in-flight state on user query submission in full App', async () => {
    const user = userEvent.setup();
    render(<App />);

    const input = screen.getByTestId('chat-input-textarea');
    const sendBtn = screen.getByTestId('chat-send-btn');

    await user.type(input, 'Find JWT token validation');
    await user.click(sendBtn);

    expect(screen.getByTestId('message-list')).toBeInTheDocument();
  });
});
