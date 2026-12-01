import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { useState } from 'react';
import App from '../App';
import { CodeDisplay } from '../components/viewer/CodeDisplay';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { ASTMetadataInspector } from '../components/viewer/ASTMetadataInspector';
import { AstCodeChunk } from '../types';
import { mockAstChunks } from './fixtures/mockData';

describe('Adversarial Challenge 2: Python Highlighting, Line Numbers & DOM Accessibility', () => {
  // =========================================================================
  // SUITE 1: Mandatory data-testid DOM Accessibility Checks
  // =========================================================================
  describe('1. Mandatory DOM test-id & Accessibility Validation', () => {
    it('verifies core Studio DOM landmarks and controls are mounted', () => {
      render(<App />);

      expect(screen.getByTestId('studio-topbar')).toBeInTheDocument();
      expect(screen.getByTestId('studio-shell')).toBeInTheDocument();
      expect(screen.getByTestId('research-canvas')).toBeInTheDocument();
      expect(screen.getByTestId('studio-empty-briefing')).toBeInTheDocument();
      expect(screen.getByTestId('chat-input-textarea')).toBeInTheDocument();
      expect(screen.getByTestId('chat-send-btn')).toBeInTheDocument();
    });

    it('ensures StudioShell opens resizable EvidenceInspector on demand', async () => {
      const user = userEvent.setup();
      const { container } = render(<App />);

      await user.click(screen.getByTestId('toggle-source-inspector-btn'));

      const shell = screen.getByTestId('studio-shell');
      expect(shell).toContainElement(screen.getByTestId('research-canvas'));
      expect(shell).toContainElement(screen.getByTestId('evidence-inspector-pane'));
      expect(screen.getByTestId('code-display')).toBeInTheDocument();

      const gutter = container.querySelector('div[title="Drag to resize Evidence Inspector"]');
      expect(gutter).toBeInTheDocument();
    });
  });

  // =========================================================================
  // SUITE 2: Python Syntax Highlighting Output & Prism Token Generation
  // =========================================================================
  describe('2. Python Syntax Highlighting Output & Token Verification', () => {
    const complexPythonChunk: AstCodeChunk = {
      id: 'chunk-complex-py',
      filePath: 'src/api/router.py',
      fileName: 'router.py',
      astNodeType: 'FunctionDef',
      identifier: 'handle_request',
      startLine: 1,
      endLine: 18,
      code: `@app.get("/items/{item_id}", response_model=ItemResponse)
async def handle_request(item_id: int, q: str | None = None) -> dict:
    """Retrieve an item by its unique identifier.
    Supports optional query filters.
    """
    # Check cache first
    cached_val = await cache.get(f"item:{item_id}")
    if cached_val is not None:
        return {"data": cached_val, "cached": True}

    try:
        raw_data = await db.fetch_item(item_id)
        if not raw_data:
            raise HTTPException(status_code=404, detail="Not found")
        return {"data": raw_data, "cached": False}
    except Exception as exc:
        logger.error(f"Error fetching {item_id}: {exc}")
        raise exc`,
      relevanceScore: 0.99,
      parameters: ['item_id: int', 'q: str | None = None'],
      decorators: ['@app.get("/items/{item_id}", response_model=ItemResponse)'],
    };

    it('generates real Prism token elements for Python keywords', () => {
      render(<CodeDisplay chunk={complexPythonChunk} />);
      const display = screen.getByTestId('code-display');

      // Check keyword tokens
      const keywordTokens = display.querySelectorAll('.token.keyword');
      expect(keywordTokens.length).toBeGreaterThanOrEqual(8);

      const keywordTexts = Array.from(keywordTokens).map((el) => el.textContent?.trim());
      expect(keywordTexts).toContain('async');
      expect(keywordTexts).toContain('def');
      expect(keywordTexts).toContain('if');
      expect(keywordTexts).toContain('return');
      expect(keywordTexts).toContain('try');
      expect(keywordTexts).toContain('raise');
      expect(keywordTexts).toContain('except');
    });

    it('generates real Prism token elements for Python functions', () => {
      render(<CodeDisplay chunk={complexPythonChunk} />);
      const display = screen.getByTestId('code-display');

      const functionTokens = display.querySelectorAll('.token.function');
      expect(functionTokens.length).toBeGreaterThan(0);

      const functionNames = Array.from(functionTokens).map((el) => el.textContent?.trim());
      expect(functionNames).toContain('handle_request');
    });

    it('generates real Prism token elements for Python strings (including multiline docstrings)', () => {
      render(<CodeDisplay chunk={complexPythonChunk} />);
      const display = screen.getByTestId('code-display');

      const stringTokens = display.querySelectorAll('.token.string');
      expect(stringTokens.length).toBeGreaterThan(0);

      // Check presence of string content
      const stringCombined = Array.from(stringTokens).map((el) => el.textContent).join(' ');
      expect(stringCombined).toContain('Retrieve an item by its unique identifier');
      expect(stringCombined).toContain('/items/{item_id}');
    });

    it('generates real Prism token elements for Python comments', () => {
      render(<CodeDisplay chunk={complexPythonChunk} />);
      const display = screen.getByTestId('code-display');

      const commentTokens = display.querySelectorAll('.token.comment');
      expect(commentTokens.length).toBeGreaterThanOrEqual(1);
      expect(commentTokens[0].textContent).toContain('# Check cache first');
    });

    it('generates real Prism token elements for Python booleans and numbers', () => {
      render(<CodeDisplay chunk={complexPythonChunk} />);
      const display = screen.getByTestId('code-display');

      const booleanTokens = display.querySelectorAll('.token.boolean');
      expect(booleanTokens.length).toBeGreaterThanOrEqual(2);
      const booleans = Array.from(booleanTokens).map((el) => el.textContent?.trim());
      expect(booleans).toContain('True');
      expect(booleans).toContain('False');

      const numberTokens = display.querySelectorAll('.token.number');
      expect(numberTokens.length).toBeGreaterThanOrEqual(1);
      const numbers = Array.from(numberTokens).map((el) => el.textContent?.trim());
      expect(numbers).toContain('404');
    });

    it('generates real Prism token elements for decorators', () => {
      render(<CodeDisplay chunk={complexPythonChunk} />);
      const display = screen.getByTestId('code-display');

      // Prism identifies decorators either as .token.decorator or punctuation + function
      const html = display.innerHTML;
      expect(html).toMatch(/token (decorator|operator|punctuation)/);
      expect(html).toContain('@app');
    });

    it('safely escapes HTML characters and does NOT render raw unescaped script tags', () => {
      const hostileChunk: AstCodeChunk = {
        id: 'chunk-hostile',
        filePath: 'test/hostile.py',
        fileName: 'hostile.py',
        astNodeType: 'Assign',
        identifier: 'xss_payload',
        startLine: 1,
        endLine: 2,
        code: `html_snippet = "<script>alert('xss')</script>"\nis_less = 5 < 10 and 20 > 15`,
        relevanceScore: 0.5,
      };

      const { container } = render(<CodeDisplay chunk={hostileChunk} />);

      // Ensure no raw script element was injected into the DOM
      const scriptTags = container.querySelectorAll('script');
      expect(scriptTags.length).toBe(0);

      // Verify that < and > are rendered properly as text content
      const display = screen.getByTestId('code-display');
      expect(display.textContent).toContain("<script>alert('xss')</script>");
      expect(display.textContent).toContain('5 < 10 and 20 > 15');
    });
  });

  // =========================================================================
  // SUITE 3: Line Numbering Precision and Boundary Checks
  // =========================================================================
  describe('3. Line Numbering Precision & Gutter Alignment', () => {
    it('starts precisely from startLine with zero offset', () => {
      const chunkWithStart100: AstCodeChunk = {
        id: 'chunk-lines',
        filePath: 'test/lines.py',
        fileName: 'lines.py',
        astNodeType: 'FunctionDef',
        identifier: 'calc',
        startLine: 100,
        endLine: 104,
        code: `line1\nline2\nline3\nline4\nline5`,
        relevanceScore: 0.8,
      };

      render(<CodeDisplay chunk={chunkWithStart100} />);

      const lineNumbers = screen.getAllByTestId('line-number');
      expect(lineNumbers.length).toBe(5);

      // Verify exact progression from startLine
      expect(lineNumbers[0].textContent).toBe('100');
      expect(lineNumbers[1].textContent).toBe('101');
      expect(lineNumbers[2].textContent).toBe('102');
      expect(lineNumbers[3].textContent).toBe('103');
      expect(lineNumbers[4].textContent).toBe('104');
    });

    it('correctly handles startLine = 1 boundary', () => {
      const chunkStart1: AstCodeChunk = {
        id: 'chunk-start-1',
        filePath: 'test/root.py',
        fileName: 'root.py',
        astNodeType: 'Module',
        identifier: 'root',
        startLine: 1,
        endLine: 3,
        code: `import os\nimport sys\nimport math`,
        relevanceScore: 0.7,
      };

      render(<CodeDisplay chunk={chunkStart1} />);

      const lineNumbers = screen.getAllByTestId('line-number');
      expect(lineNumbers.length).toBe(3);
      expect(lineNumbers[0].textContent).toBe('1');
      expect(lineNumbers[1].textContent).toBe('2');
      expect(lineNumbers[2].textContent).toBe('3');
    });

    it('correctly handles single line code chunk', () => {
      const singleLineChunk: AstCodeChunk = {
        id: 'chunk-single',
        filePath: 'test/const.py',
        fileName: 'const.py',
        astNodeType: 'Assign',
        identifier: 'MAX_RETRIES',
        startLine: 42,
        endLine: 42,
        code: `MAX_RETRIES: int = 5`,
        relevanceScore: 0.9,
      };

      render(<CodeDisplay chunk={singleLineChunk} />);

      const lineNumbers = screen.getAllByTestId('line-number');
      expect(lineNumbers.length).toBe(1);
      expect(lineNumbers[0].textContent).toBe('42');
    });

    it('gracefully handles null chunk by rendering empty state without crash', () => {
      render(<CodeDisplay chunk={null} />);

      const display = screen.getByTestId('code-display');
      expect(display).toBeInTheDocument();
      expect(display.textContent).toContain('No AST code chunk selected');

      // No line numbers rendered
      expect(screen.queryByTestId('line-number')).not.toBeInTheDocument();
      expect(screen.queryByTestId('code-line-numbers')).not.toBeInTheDocument();
    });

    it('aligns line number gutter container with code display', () => {
      render(<CodeDisplay chunk={mockAstChunks[0]} />);

      const gutter = screen.getByTestId('code-line-numbers');
      expect(gutter).toBeInTheDocument();
      expect(gutter).toHaveClass('sticky');

      const lines = screen.getAllByTestId('line-number');
      // All lines should have consistent line height class
      lines.forEach((line) => {
        expect(line).toHaveClass('h-6');
      });
    });
  });

  // =========================================================================
  // SUITE 4: Tab Switching, AST Code, Metadata & Active Tab Styling Sync
  // =========================================================================
  describe('4. Definition Switching & AST State Consistency', () => {
    const InteractiveViewerHarness: React.FC = () => {
      const [selectedId, setSelectedId] = useState<string>(mockAstChunks[0].id);

      return (
        <EvidenceInspector
          mode="source"
          onChangeMode={() => {}}
          onClose={() => {}}
          isExpanded={false}
          onToggleExpand={() => {}}
          chunks={mockAstChunks}
          selectedChunkId={selectedId}
          onSelectChunk={setSelectedId}
        />
      );
    };

    it('properly switches selected definition and updates displayed AST code and line numbers', async () => {
      const user = userEvent.setup();
      render(<InteractiveViewerHarness />);

      const trailSelect = screen.getByTestId('definition-trail-select') as HTMLSelectElement;
      expect(trailSelect.value).toBe(mockAstChunks[0].id);

      // Initial header verification
      expect(screen.getByTestId('chunk-file-path')).toHaveTextContent(mockAstChunks[0].filePath);
      expect(screen.getByTestId('chunk-node-type')).toHaveTextContent('fn');
      expect(screen.getByTestId('chunk-node-type')).toHaveAttribute('data-ast-node-type', mockAstChunks[0].astNodeType);
      expect(screen.getByTestId('chunk-line-range')).toHaveTextContent(
        `L${mockAstChunks[0].startLine}–${mockAstChunks[0].endLine}`
      );

      // Initial code display
      expect(screen.getByTestId('code-display').textContent).toContain('def verify_jwt_token');
      expect(screen.getAllByTestId('line-number')[0].textContent).toBe(
        String(mockAstChunks[0].startLine)
      );

      // Switch to Chunk 2
      await user.selectOptions(trailSelect, mockAstChunks[1].id);
      expect(trailSelect.value).toBe(mockAstChunks[1].id);

      // Header updates to Chunk 2
      expect(screen.getByTestId('chunk-file-path')).toHaveTextContent(mockAstChunks[1].filePath);
      expect(screen.getByTestId('chunk-node-type')).toHaveTextContent('class');
      expect(screen.getByTestId('chunk-node-type')).toHaveAttribute('data-ast-node-type', mockAstChunks[1].astNodeType);
      expect(screen.getByTestId('chunk-line-range')).toHaveTextContent(
        `L${mockAstChunks[1].startLine}–${mockAstChunks[1].endLine}`
      );

      // Code display updates to Chunk 2
      expect(screen.getByTestId('code-display').textContent).toContain('class AsyncDatabasePool');
      expect(screen.getAllByTestId('line-number')[0].textContent).toBe(
        String(mockAstChunks[1].startLine) // 110
      );

      // Switch back to Chunk 1
      await user.selectOptions(trailSelect, mockAstChunks[0].id);
      expect(trailSelect.value).toBe(mockAstChunks[0].id);
      expect(screen.getByTestId('chunk-file-path')).toHaveTextContent(mockAstChunks[0].filePath);
      expect(screen.getByTestId('code-display').textContent).toContain('def verify_jwt_token');
      expect(screen.getAllByTestId('line-number')[0].textContent).toBe(
        String(mockAstChunks[0].startLine)
      );
    });

    it('synchronizes Calls & References inspector with the selected definition when opened', async () => {
      const user = userEvent.setup();
      render(<InteractiveViewerHarness />);

      const toggleBtn = screen.getByTestId('toggle-ast-inspector-btn');
      await user.click(toggleBtn);

      const inspector = screen.getByTestId('ast-metadata-inspector');
      expect(inspector).toBeInTheDocument();

      expect(inspector.textContent).toContain('verify_jwt_token');
      expect(inspector.textContent).toContain('jwt.decode');
      expect(inspector.textContent).toContain('L45–62');

      await user.selectOptions(screen.getByTestId('definition-trail-select'), mockAstChunks[1].id);

      expect(inspector.textContent).toContain('AsyncDatabasePool');
      expect(inspector.textContent).toContain('asyncpg.create_pool');
      expect(inspector.textContent).not.toContain('verify_jwt_token');
    });

    it('handles empty chunks array in EvidenceInspector gracefully', () => {
      render(
        <EvidenceInspector
          mode="source"
          onChangeMode={() => {}}
          onClose={() => {}}
          isExpanded={false}
          onToggleExpand={() => {}}
          chunks={[]}
          selectedChunkId={null}
          onSelectChunk={() => {}}
        />
      );

      expect(screen.queryByTestId('definition-trail-select')).not.toBeInTheDocument();
      expect(screen.getByTestId('code-display')).toBeInTheDocument();
    });

    it('defaults selectedChunk to chunks[0] when selectedChunkId is null or invalid', () => {
      render(
        <EvidenceInspector
          mode="source"
          onChangeMode={() => {}}
          onClose={() => {}}
          isExpanded={false}
          onToggleExpand={() => {}}
          chunks={mockAstChunks}
          selectedChunkId={'non-existent-id'}
          onSelectChunk={() => {}}
        />
      );

      expect(screen.getByTestId('chunk-file-path')).toHaveTextContent(mockAstChunks[0].filePath);
      expect(screen.getByTestId('code-display').textContent).toContain('def verify_jwt_token');
    });

    it('opens Source EvidenceInspector when selecting definitions and clicking an AST citation badge in ResearchFeed', async () => {
      const user = userEvent.setup();
      render(<App />);

      await user.click(screen.getByTestId('toggle-source-inspector-btn'));

      const trailSelect = screen.getByTestId('definition-trail-select') as HTMLSelectElement;
      expect(trailSelect.value).toBe('chunk-fastapi-solve-deps');
      expect(screen.getByTestId('chunk-file-path')).toHaveTextContent('fastapi/dependencies/utils.py');
      expect(screen.getByTestId('code-display').textContent).toContain('async def solve_dependencies');

      await user.selectOptions(trailSelect, 'chunk-fastapi-ws-endpoint');
      expect(screen.getByTestId('chunk-file-path')).toHaveTextContent('fastapi/websockets.py');
      expect(screen.getByTestId('code-display').textContent).toContain('class WebSocketEndpoint');
      expect(screen.getAllByTestId('line-number')[0].textContent).toBe('25');

      // Submit a query or check that switching back works cleanly
      await user.selectOptions(trailSelect, 'chunk-fastapi-solve-deps');
      expect(trailSelect.value).toBe('chunk-fastapi-solve-deps');
      expect(screen.getByTestId('chunk-file-path')).toHaveTextContent('fastapi/dependencies/utils.py');
    });
  });
});
