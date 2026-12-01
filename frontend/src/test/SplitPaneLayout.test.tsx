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
    expect(screen.getByTestId('chat-mode-selector')).toBeInTheDocument();

    // Progressive disclosure: Files rail and Evidence Inspector start closed
    expect(screen.queryByTestId('files-rail-container')).not.toBeInTheDocument();
    expect(screen.queryByTestId('evidence-inspector-pane')).not.toBeInTheDocument();
  });

  it('opens Source Evidence Inspector, 3D Atlas, and Files rail on topbar toggle clicks', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('toggle-files-rail-btn'));
    expect(screen.getByTestId('files-rail-container')).toBeInTheDocument();
    expect(screen.getByTestId('repo-file-tree')).toBeInTheDocument();

    await user.click(screen.getByTestId('toggle-source-inspector-btn'));
    expect(screen.getByTestId('evidence-inspector-pane')).toBeInTheDocument();
    expect(screen.getByTestId('code-display')).toBeInTheDocument();

    await user.click(screen.getByTestId('toggle-atlas-inspector-btn'));
    expect(screen.getByTestId('toggle-atlas-inspector-btn')).toHaveAttribute('aria-pressed', 'true');
  });
});
