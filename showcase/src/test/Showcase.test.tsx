import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import App from '../App';
import { GITHUB_REPO_URL } from '../components/Navbar';
import { runLocalShowcaseSearch } from '../data/liveSearchFixtures';

describe('Showcase Marketing Landing Page Suite', () => {
  it('renders unified branding, skip link, GitHub CTA, and accessible mobile menu drawer', () => {
    render(<App />);

    expect(screen.getAllByText(/CODESEEK/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Skip to main content/i)).toHaveAttribute('href', '#main-content');

    const githubNavLink = screen.getByTestId('github-nav-link');
    expect(githubNavLink).toHaveAttribute('href', GITHUB_REPO_URL);
    expect(githubNavLink).toHaveAttribute('target', '_blank');
    expect(githubNavLink).toHaveAttribute('rel', 'noopener noreferrer');

    const menuBtn = screen.getByRole('button', { name: /Open navigation menu/i });
    expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(menuBtn);
    expect(menuBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
  });

  it('renders clean benefit-led Hero search with preset questions and readiness note', () => {
    render(<App />);

    expect(screen.getByText(/Understand Any Codebase\./i)).toBeInTheDocument();
    expect(screen.getByText(/Never Leave Your Machine\./i)).toBeInTheDocument();
    expect(screen.getByTestId('github-hero-cta')).toHaveAttribute('href', GITHUB_REPO_URL);
    expect(screen.getByTestId('copy-clone-btn')).toBeInTheDocument();
    expect(screen.getByTestId('hero-readiness-pill')).toBeInTheDocument();

    expect(screen.getByTestId('hero-hit-req-session-send')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hero-preset-Go router entrypoint'));
    expect(screen.getByTestId('hero-hit-gin-serve-http')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('hero-search-input'), {
      target: { value: 'HTTPAdapter' },
    });
    expect(screen.getByTestId('hero-hit-req-http-adapter')).toBeInTheDocument();
  });

  it('renders interactive privacy shutter, repo-group switcher, and mosaic call-circuit diagram', () => {
    render(<App />);

    expect(within(screen.getByTestId('pillar-card-01')).getByText(/Private by Design/i)).toBeInTheDocument();
    expect(within(screen.getByTestId('pillar-card-02')).getByText(/Search Across Grouped Repos/i)).toBeInTheDocument();
    expect(within(screen.getByTestId('pillar-card-03')).getByText(/Trace Every Caller and Dependency/i)).toBeInTheDocument();

    const shutterBtn = screen.getByTestId('tracking-eye-shutter-toggle');
    expect(shutterBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(shutterBtn);
    expect(shutterBtn).toHaveAttribute('aria-pressed', 'true');
    expect(within(shutterBtn).getByText(/BLOCKED · LOCAL ONLY/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pillar-repo-pill-gin'));
    expect(within(screen.getByTestId('pillar-repo-preview-list')).getByText(/Engine\.ServeHTTP/i)).toBeInTheDocument();

    expect(screen.getByTestId('mosaic-circuit-diagram')).toBeInTheDocument();
    const revealBtn = screen.getByTestId('mosaic-reveal-toggle');
    expect(revealBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(revealBtn);
    expect(revealBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('snaps torn code strips magnetically into a whole-function blueprint without jargon', () => {
    render(<App />);

    const stage = screen.getByTestId('torn-blueprint-stage');
    const seam = screen.getByTestId('chunk-cut-seam');
    const snapBtn = screen.getByTestId('snap-ast-btn');

    expect(stage).not.toHaveClass('is-snapped');
    expect(seam).not.toHaveClass('is-stitched');
    expect(screen.queryByText(/SBIR/i)).not.toBeInTheDocument();

    fireEvent.click(snapBtn);
    expect(stage).toHaveClass('is-snapped');
    expect(seam).toHaveClass('is-stitched');
    expect(screen.getByTestId('torn-consequence-banner')).toHaveTextContent(/All 8 lines/i);
  });

  it('renders distilled full-bleed 3D Astra stage with synced story caption and replay control', () => {
    render(<App />);

    expect(screen.getByTestId('strata-showcase-section')).toBeInTheDocument();
    expect(screen.getByTestId('strata-isometric-fallback')).toBeInTheDocument();
    expect(screen.getByTestId('strata-story-caption')).toBeInTheDocument();
    expect(screen.queryByTestId('strata-specimen-card')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('strata-replay-build-btn'));
    expect(screen.getByTestId('strata-story-caption')).toHaveTextContent(/Raw syntax tokens stream/i);
  });

  it('renders interactive Wi-Fi OFF Faraday laptop cutaway, simple quickstart, and high-level footer', () => {
    render(<App />);

    expect(screen.getByText(/Turn Off Wi-Fi\./i)).toBeInTheDocument();
    expect(screen.getByTestId('flow-airgap-badge')).toBeInTheDocument();
    expect(screen.getByTestId('flow-airgap-deflection')).toBeInTheDocument();
    expect(screen.getAllByText('EXTERNAL CLOUD').length).toBeGreaterThan(0);

    const wifiSwitch = screen.getByTestId('flow-wifi-toggle');
    expect(wifiSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(wifiSwitch);
    expect(wifiSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(/CORD PULLED/i)).toBeInTheDocument();

    expect(screen.queryByTestId('benchmark-proof-ledger')).not.toBeInTheDocument();
    expect(screen.getByTestId('copy-terminal-btn')).toBeInTheDocument();
    expect(screen.getByTestId('copy-step-install')).toBeInTheDocument();
    expect(screen.getByTestId('copy-step-backend')).toBeInTheDocument();
    expect(screen.getByTestId('copy-step-frontend')).toBeInTheDocument();
    expect(screen.getByText(/React, TypeScript & Tailwind CSS/i)).toBeInTheDocument();
    expect(screen.getByText(/Python, FastAPI & SQLite \/ LanceDB/i)).toBeInTheDocument();
    expect(screen.getByTestId('github-footer-link')).toHaveAttribute('href', GITHUB_REPO_URL);
  });

  it('supports Hybrid, Exact, and Regex modes plus TypeScript AST records in Hero live search', () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('hero-preset-TypeScript workflow'));
    expect(screen.getByTestId('hero-hit-ts-workflow-runner')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hero-mode-regex'));
    fireEvent.change(screen.getByTestId('hero-search-input'), { target: { value: '[unclosed' } });
    expect(screen.getByTestId('hero-regex-error')).toBeInTheDocument();

    const tsExact = runLocalShowcaseSearch('executeCodeRetrievalWorkflowStream', 'exact');
    expect(tsExact.hits.length).toBe(1);
    expect(tsExact.hits[0].record.lang).toBe('ts');
  });

  it('toggles torn-blueprint stage via keyboard Enter and Space', () => {
    render(<App />);

    const stage = screen.getByTestId('torn-blueprint-stage');
    expect(stage).not.toHaveClass('is-snapped');
    fireEvent.keyDown(stage, { key: 'Enter' });
    expect(stage).toHaveClass('is-snapped');
    fireEvent.keyDown(stage, { key: ' ' });
    expect(stage).not.toHaveClass('is-snapped');
  });
});
