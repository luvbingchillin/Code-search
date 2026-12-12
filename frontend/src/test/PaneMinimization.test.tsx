import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import App from '../App';

describe('Studio Workspace Toggle, Expand & Keyboard Shortcut Suite', () => {
  beforeEach(() => {
    window.innerWidth = 1280;
  });

  it('starts in focused Reading & Q&A mode with the unified Code panel closed by default', () => {
    render(<App />);

    expect(screen.getByTestId('research-canvas')).toBeInTheDocument();
    expect(screen.queryByTestId('files-rail-container')).not.toBeInTheDocument();
    expect(screen.queryByTestId('evidence-inspector-pane')).not.toBeInTheDocument();
    expect(screen.queryByTestId('toggle-files-rail-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('toggle-source-inspector-btn')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('toggle-source-inspector-btn')).toHaveTextContent('Code');
    expect(screen.queryByTestId('toggle-atlas-inspector-btn')).not.toBeInTheDocument();
  });

  it('opens unified Code panel with Files tab and remembers last active tab across close/reopen', async () => {
    const user = userEvent.setup();
    render(<App />);

    const codeBtn = screen.getByTestId('toggle-source-inspector-btn');
    await user.click(codeBtn);

    expect(screen.getByTestId('evidence-inspector-pane')).toBeInTheDocument();
    expect(codeBtn).toHaveAttribute('aria-pressed', 'true');

    // Switch to Files tab inside unified Code panel
    await user.click(screen.getByTestId('view-mode-files-btn'));
    expect(screen.getByTestId('files-rail-container')).toBeInTheDocument();
    expect(screen.getByTestId('view-mode-files-btn')).toHaveAttribute('aria-pressed', 'true');

    // Close panel via header close button, then reopen -> remembers Files tab
    await user.click(screen.getByTestId('close-inspector-btn'));
    expect(screen.queryByTestId('evidence-inspector-pane')).not.toBeInTheDocument();
    expect(codeBtn).toHaveAttribute('aria-pressed', 'false');

    await user.click(codeBtn);
    expect(screen.getByTestId('files-rail-container')).toBeInTheDocument();
    expect(screen.getByTestId('view-mode-files-btn')).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens Source Evidence Inspector, expands to Full-Canvas focus, restores, and closes cleanly', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('toggle-source-inspector-btn'));
    expect(screen.getByTestId('evidence-inspector-pane')).toBeInTheDocument();
    expect(screen.getByTestId('research-canvas')).not.toHaveClass('hidden');

    // Expand Inspector (Full-Canvas) hides desktop research canvas
    await user.click(screen.getByTestId('toggle-maximize-inspector-btn'));
    expect(screen.getByTestId('evidence-inspector-pane')).toHaveStyle({ width: '100%' });

    // Restore split inspector + research canvas
    await user.click(screen.getByTestId('toggle-maximize-inspector-btn'));
    expect(screen.getByTestId('research-canvas')).toBeInTheDocument();

    // Close inspector
    await user.click(screen.getByTestId('close-inspector-btn'));
    expect(screen.queryByTestId('evidence-inspector-pane')).not.toBeInTheDocument();
  });

  it('switches cleanly between Source and 3D Strata modes inside the Inspector', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByTestId('toggle-source-inspector-btn'));
    expect(screen.getByTestId('evidence-inspector-pane')).toBeInTheDocument();
    expect(screen.getByTestId('toggle-source-inspector-btn')).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByTestId('view-mode-strata-btn'));
    expect(screen.getByTestId('view-mode-strata-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('view-mode-code-btn')).toHaveAttribute('aria-pressed', 'false');

    // Clicking active Inspector toggle in topbar closes the inspector cleanly
    await user.click(screen.getByTestId('toggle-source-inspector-btn'));
    expect(screen.queryByTestId('evidence-inspector-pane')).not.toBeInTheDocument();
  });

  it('supports Ctrl+\\ (Files rail), Ctrl+E (Evidence Inspector), and Escape (Exit Expand)', () => {
    render(<App />);

    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    expect(screen.getByTestId('files-rail-container')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    expect(screen.queryByTestId('files-rail-container')).not.toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'e', ctrlKey: true });
    expect(screen.getByTestId('evidence-inspector-pane')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('toggle-maximize-inspector-btn'));
    expect(screen.getByTestId('evidence-inspector-pane')).toHaveStyle({ width: '100%' });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('evidence-inspector-pane')).not.toHaveStyle({ width: '100%' });

    fireEvent.keyDown(window, { key: 'e', ctrlKey: true });
    expect(screen.queryByTestId('evidence-inspector-pane')).not.toBeInTheDocument();
  });
});
