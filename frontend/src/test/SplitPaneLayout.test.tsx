import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';

describe('StudioShell Layout & Progressive Workspace Suite', () => {
  it('renders the calm studio shell with topbar and centered research canvas', () => {
    render(<App />);
    expect(screen.getByTestId('studio-topbar')).toBeInTheDocument();
    expect(screen.getByTestId('studio-shell')).toBeInTheDocument();
    expect(screen.getByTestId('research-canvas')).toBeInTheDocument();
  });

  it('renders starter briefing and research composer with closed inspector by default', () => {
    render(<App />);
    expect(screen.getByTestId('studio-empty-briefing')).toBeInTheDocument();
    expect(screen.getByTestId('chat-input-textarea')).toBeInTheDocument();
    expect(screen.getByTestId('chat-send-btn')).toBeInTheDocument();
    expect(screen.getByTestId('search-options-toggle-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-mode-selector')).not.toBeInTheDocument();

    // Progressive disclosure: Files rail and Evidence Inspector start closed
    expect(screen.queryByTestId('files-rail-container')).not.toBeInTheDocument();
    expect(screen.queryByTestId('evidence-inspector-pane')).not.toBeInTheDocument();
  });

  it('opens unified Code panel with Files, Source, and Code Map tabs on topbar toggle click', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('toggle-source-inspector-btn'));
    expect(screen.getByTestId('evidence-inspector-pane')).toBeInTheDocument();
    expect(screen.getByTestId('code-display')).toBeInTheDocument();

    await user.click(screen.getByTestId('view-mode-files-btn'));
    expect(screen.getByTestId('files-rail-container')).toBeInTheDocument();
    expect(screen.getByTestId('repo-file-tree')).toBeInTheDocument();

    await user.click(screen.getByTestId('view-mode-strata-btn'));
    expect(screen.getByTestId('view-mode-strata-btn')).toHaveAttribute('aria-pressed', 'true');
  });
});
