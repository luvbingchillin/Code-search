import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Prism from 'prismjs';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { CodeDisplay } from '../components/viewer/CodeDisplay';
import { mockAstChunks } from './fixtures/mockData';

describe('EvidenceInspector & Syntax Highlighting Suite', () => {
  it('renders definition trail selector and switches active chunk on change', () => {
    const handleSelect = vi.fn();
    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockAstChunks}
        selectedChunkId={mockAstChunks[0].id}
        onSelectChunk={handleSelect}
      />
    );

    const trailSelect = screen.getByTestId('definition-trail-select') as HTMLSelectElement;
    expect(trailSelect).toBeInTheDocument();
    expect(trailSelect.value).toBe(mockAstChunks[0].id);

    fireEvent.change(trailSelect, { target: { value: mockAstChunks[1].id } });
    expect(handleSelect).toHaveBeenCalledWith(mockAstChunks[1].id);
  });

  it('renders Python syntax tokens via Prism in code-display', () => {
    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockAstChunks}
        selectedChunkId={mockAstChunks[0].id}
        onSelectChunk={() => {}}
      />
    );

    const codeDisplay = screen.getByTestId('code-display');
    expect(codeDisplay).toBeInTheDocument();
    // Verify Python keyword token was rendered by Prism
    expect(codeDisplay.innerHTML).toContain('class="token keyword"');
    expect(codeDisplay.innerHTML).toContain('def');
  });

  it('displays accurate line numbers starting from AST startLine', () => {
    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockAstChunks}
        selectedChunkId={mockAstChunks[0].id}
        onSelectChunk={() => {}}
      />
    );

    const lineNumbers = screen.getAllByTestId('line-number');
    expect(lineNumbers[0]).toHaveTextContent(String(mockAstChunks[0].startLine)); // 45
  });

  it('copies code to clipboard when copy button is clicked', async () => {
    const user = userEvent.setup();
    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockAstChunks}
        selectedChunkId={mockAstChunks[0].id}
        onSelectChunk={() => {}}
      />
    );

    const copyBtn = screen.getByTestId('copy-code-btn');
    await user.click(copyBtn);

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(mockAstChunks[0].code);
    expect(copyBtn).toHaveAttribute('title', 'Copied!');
    expect(copyBtn.className).toContain('text-ok');
  });

  it('highlights matching search terms with <mark> tags inside code display without corrupting Prism tokens', async () => {
    const user = userEvent.setup();
    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockAstChunks}
        selectedChunkId={mockAstChunks[0].id}
        onSelectChunk={() => {}}
      />
    );

    // Click open search
    const openSearchBtn = screen.getByTestId('open-code-search-btn');
    await user.click(openSearchBtn);

    const searchInput = screen.getByTestId('code-search-input');
    expect(searchInput).toBeInTheDocument();

    // Type "token"
    await user.type(searchInput, 'token');

    // Match count pill reflects 7 occurrences in mockAstChunks[0]
    const matchCountPill = screen.getByTestId('search-match-count');
    expect(matchCountPill).toHaveTextContent('1/7');

    // Verify <mark> tags highlight occurrences in code display
    const codeDisplay = screen.getByTestId('code-display');
    expect(codeDisplay.innerHTML).toContain('<mark class="bg-warn-mark text-warn-mark-fg border-b border-warn font-semibold px-0.5 rounded">token</mark>');

    // Crucial: verify HTML tag attributes were NOT corrupted by the search term
    // Prism's keyword class should be intact: <span class="token keyword">def</span>, NOT <span class="<mark>token</mark> keyword">
    expect(codeDisplay.innerHTML).toContain('class="token keyword"');
    expect(codeDisplay.innerHTML).not.toContain('class="<mark');
  });

  it('displays "1 match" for singular match and "0 matches" for non-matching search', async () => {
    const user = userEvent.setup();
    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockAstChunks}
        selectedChunkId={mockAstChunks[0].id}
        onSelectChunk={() => {}}
      />
    );

    await user.click(screen.getByTestId('open-code-search-btn'));
    const searchInput = screen.getByTestId('code-search-input');

    // Singular match
    await user.type(searchInput, 'verify');
    expect(screen.getByTestId('search-match-count')).toHaveTextContent('1/1');

    // Clear and type non-matching term
    await user.clear(searchInput);
    await user.type(searchInput, 'nonexistent_symbol_123');
    expect(screen.getByTestId('search-match-count')).toHaveTextContent('0');

    const codeDisplay = screen.getByTestId('code-display');
    expect(codeDisplay.innerHTML).not.toContain('<mark');
  });

  it('safely handles special regex characters in search term without throwing errors', async () => {
    const user = userEvent.setup();
    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockAstChunks}
        selectedChunkId={mockAstChunks[0].id}
        onSelectChunk={() => {}}
      />
    );

    await user.click(screen.getByTestId('open-code-search-btn'));
    const searchInput = screen.getByTestId('code-search-input');

    // Test bracket metacharacter '['
    fireEvent.change(searchInput, { target: { value: '[' } });
    expect(screen.getByTestId('search-match-count')).toHaveTextContent('1/1');
    const codeDisplay = screen.getByTestId('code-display');
    expect(codeDisplay.innerHTML).toContain('<mark class="bg-warn-mark text-warn-mark-fg border-b border-warn font-semibold px-0.5 rounded">[</mark>');

    // Test asterisk '*' (no match, does not throw SyntaxError)
    fireEvent.change(searchInput, { target: { value: '*' } });
    expect(screen.getByTestId('search-match-count')).toHaveTextContent('0');

    // Test parenthesis '(' (metacharacter, does not throw SyntaxError)
    fireEvent.change(searchInput, { target: { value: '(' } });
    expect(screen.getByTestId('search-match-count')).toHaveTextContent('1/2');

    // Test dot '.' (metacharacter, safely matches literal dots, not wildcard for every char)
    fireEvent.change(searchInput, { target: { value: '.' } });
    expect(screen.getByTestId('search-match-count')).toHaveTextContent('1/4');
  });

  it('clears highlights and match count when search is closed or cleared', async () => {
    const user = userEvent.setup();
    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={mockAstChunks}
        selectedChunkId={mockAstChunks[0].id}
        onSelectChunk={() => {}}
      />
    );

    await user.click(screen.getByTestId('open-code-search-btn'));
    const searchInput = screen.getByTestId('code-search-input');
    await user.type(searchInput, 'token');

    expect(screen.getByTestId('search-match-count')).toBeInTheDocument();
    const codeDisplay = screen.getByTestId('code-display');
    expect(codeDisplay.innerHTML).toContain('<mark');

    // Click close/clear button
    const clearBtn = screen.getByTestId('clear-code-search-btn');
    await user.click(clearBtn);

    // Search bar is closed, open button restored
    expect(screen.queryByTestId('code-search-input')).not.toBeInTheDocument();
    expect(screen.queryByTestId('search-match-count')).not.toBeInTheDocument();
    expect(screen.getByTestId('open-code-search-btn')).toBeInTheDocument();

    // Highlighting is cleared
    expect(codeDisplay.innerHTML).not.toContain('<mark');
  });

  it('escapes HTML safely in CodeDisplay fallback when Prism Python grammar is unavailable', () => {
    const xssChunk = {
      ...mockAstChunks[0],
      id: 'xss-fallback-chunk',
      code: 'def unsafe_str():\n    return "<script>alert(1)</script>"',
    };
    const originalPython = Prism.languages.python;
    delete Prism.languages.python;

    try {
      render(
        <EvidenceInspector
          mode="source"
          onChangeMode={vi.fn()}
          onClose={vi.fn()}
          isExpanded={false}
          onToggleExpand={vi.fn()}
          chunks={[xssChunk]}
          selectedChunkId={xssChunk.id}
          onSelectChunk={() => {}}
        />
      );

      const codeDisplay = screen.getByTestId('code-display');
      expect(codeDisplay.querySelector('script')).toBeNull();
      expect(codeDisplay.innerHTML).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    } finally {
      Prism.languages.python = originalPython;
    }
  });

  it('locks 24px line-height across breakpoints and omits phantom trailing EOF line in Full File mode', () => {
    const { container } = render(
      <CodeDisplay
        chunk={mockAstChunks[0]}
        isFullFileMode={true}
        fullFileContent={'line1\r\nline2\r\nline3\r\nline4\r\n'}
      />
    );

    // 4 real lines ending in CRLF must render exactly 4 line numbers (no phantom line 5)
    const lineNumbers = screen.getAllByTestId('line-number');
    expect(lineNumbers).toHaveLength(4);
    expect(lineNumbers[0]).toHaveTextContent('1');
    expect(lineNumbers[3]).toHaveTextContent('4');

    // <pre> and <code> must lock exact 24px line-height at both mobile and sm+ breakpoints to match h-6 gutter rows
    const pre = container.querySelector('pre');
    const code = container.querySelector('code');
    expect(pre?.className).toContain('leading-[24px]');
    expect(pre?.className).toContain('sm:leading-[24px]');
    expect(code?.className).toContain('leading-[24px]');
    expect(code?.className).toContain('sm:leading-[24px]');
  });
});
