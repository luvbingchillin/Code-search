import { AstCodeChunk } from '../types';

export function condenseCodeSnippet(code: string, maxChars = 650): string {
  if (!code || code.length <= maxChars) return code;
  return code.slice(0, maxChars) + '\n# ... [Truncated for fast local inference]';
}

/**
 * Clean raw Python/Sphinx reST docstrings for UI display by stripping
 * `:param:`, `:rtype:`, `.. deprecated::`, `Usage::`, and `>>>` doctest blocks,
 * unwrapping `:class:`/`:func:` role tags, and collapsing to a concise summary.
 */
export function cleanDocstringSummary(
  docstring: string | null | undefined,
  fallback = '',
  maxChars = 150
): string {
  if (!docstring || !docstring.trim()) return fallback;

  const lines = docstring.split(/\r?\n/);
  const keptLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (keptLines.length > 0) break; // stop after first paragraph
      continue;
    }
    // Stop at Sphinx field lists, directives, or usage/doctest sections
    if (
      /^:(?:param|type|returns?|rtype|raises?|ivar|cvar|var|meta)\b/i.test(trimmed) ||
      /^\.\.\s+[a-z_-]+::/i.test(trimmed) ||
      /^(?:basic\s+)?(?:usage|examples?)::\s*$/i.test(trimmed) ||
      trimmed.startsWith('>>>') ||
      trimmed.startsWith('...')
    ) {
      if (keptLines.length > 0) break;
      continue;
    }
    keptLines.push(trimmed);
    if (keptLines.join(' ').length >= maxChars) break;
  }

  let cleaned = keptLines.join(' ');
  // Unwrap Sphinx roles like :class:`Request <Request>` or :class:`~requests.Session`
  cleaned = cleaned.replace(
    /:(?:class|func|meth|attr|mod|exc|obj|data|const|ref):`([^`]+)`/gi,
    (_m, inner: string) => {
      const labelMatch = inner.match(/^([^<]+)<[^>]+>$/);
      const raw = (labelMatch ? labelMatch[1] : inner).trim();
      const shortName = raw.replace(/^~/, '').split('.').pop();
      return `\`${shortName || raw}\``;
    }
  );
  // Strip any leftover inline reST role prefixes before backticks or words
  cleaned = cleaned.replace(/:(?:class|func|meth|attr|mod|exc|obj|data|const):/gi, '');
  // Normalize whitespace and trailing :: from reST headings
  cleaned = cleaned.replace(/::\s*$/, '').replace(/\s+/g, ' ').trim();

  if (!cleaned || /^[:.,;<>-]+$/.test(cleaned)) {
    return fallback;
  }

  if (cleaned.length <= maxChars) return cleaned;
  const sliced = cleaned.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).replace(/[,:;-\s]+$/, '') + '…';
}

/**
 * Intent-Aware Focal AST Slicing for fast local WebGPU inference.
 * - Focal node (isFocal = true): Retains complete implementation code up to 1,800 chars
 *   so the model has exact line-level visibility into conditionals, branches, loops, and return values.
 * - Supporting nodes (isFocal = false): Extracts class/function signatures, docstrings, and line references,
 *   condensing auxiliary context to keep prompt prefill latency under 1.5s on WebGPU.
 */
export function smartDistillAstChunk(
  chunk: AstCodeChunk,
  isFocal: boolean,
  maxChars = isFocal ? 1800 : 450
): string {
  const code = chunk.code?.trim() || '';
  if (!code) return '';

  if (isFocal) {
    if (code.length <= maxChars) return code;
    return (
      code.slice(0, maxChars) +
      `\n# ... [Implementation continues through line ${chunk.endLine}; truncated for token budget]`
    );
  }

  const lines = code.split('\n');
  const signatureLines: string[] = [];
  let inDocstring = false;
  let docstringDelimiter = '';

  for (let i = 0; i < lines.length && i < 20; i++) {
    const line = lines[i];
    signatureLines.push(line);

    if (!inDocstring) {
      if (line.includes('"""')) {
        inDocstring = true;
        docstringDelimiter = '"""';
        if (line.indexOf('"""') !== line.lastIndexOf('"""')) {
          break;
        }
      } else if (line.includes("'''")) {
        inDocstring = true;
        docstringDelimiter = "'''";
        if (line.indexOf("'''") !== line.lastIndexOf("'''")) {
          break;
        }
      } else if (i > 3 && !line.trim().startsWith('#') && !line.includes(':')) {
        break;
      }
    } else if (line.includes(docstringDelimiter)) {
      break;
    }
  }

  const extracted = signatureLines.join('\n');
  if (extracted.length < code.length * 0.85) {
    return (
      extracted +
      `\n    # ... [Implementation: lines ${chunk.startLine}-${chunk.endLine} condensed for fast inference]`
    );
  }

  if (code.length <= maxChars) return code;
  return code.slice(0, maxChars) + `\n# ... [lines ${chunk.startLine}-${chunk.endLine} condensed]`;
}

export interface BuildSynthesisPromptOptions {
  query: string;
  chunks: AstCodeChunk[];
  isOverview?: boolean;
  manifest?: string | null;
  followUpContext?: string;
  maxPromptTokens?: number;
  focalMaxChars?: number;
  maxCandidateChunks?: number;
}

export function buildSynthesisPrompt({
  query,
  chunks,
  isOverview = false,
  manifest = null,
  followUpContext = '',
  maxPromptTokens = isOverview ? 500 : 900,
  focalMaxChars,
  maxCandidateChunks,
}: BuildSynthesisPromptOptions): {
  prompt: string;
  distilledContext: string;
  primaryIdentifiers: string[];
} {
  const estimateTokens = (text: string): number => Math.ceil(text.length / 4);
  let currentTokens = estimateTokens(query) + estimateTokens(followUpContext) + 100;
  const budgetedChunks: AstCodeChunk[] = [];
  const defaultCandidates = isOverview ? 4 : 6;
  const effectiveCandidates = maxCandidateChunks ?? (maxPromptTokens >= 1400 ? Math.max(defaultCandidates, 7) : defaultCandidates);
  const candidateChunks = chunks.slice(0, effectiveCandidates);
  const effectiveFocalChars =
    focalMaxChars ??
    (maxPromptTokens >= 1800 ? 3400 : maxPromptTokens >= 1300 ? 2600 : maxPromptTokens <= 650 ? 1300 : 1800);

  for (let idx = 0; idx < candidateChunks.length; idx++) {
    const chunk = candidateChunks[idx];
    const isFocal = idx === 0 && !isOverview;
    const condensedCode = smartDistillAstChunk(
      chunk,
      isFocal,
      isFocal ? effectiveFocalChars : maxPromptTokens >= 1400 ? 650 : 450
    );
    const chunkRepresentation = `[Identifier: ${chunk.identifier}, File: ${chunk.filePath}:${chunk.startLine}-${chunk.endLine}, Type: ${chunk.astNodeType}]:\n${condensedCode}`;
    const chunkTokens = estimateTokens(chunkRepresentation);

    if (currentTokens + chunkTokens <= maxPromptTokens) {
      budgetedChunks.push({ ...chunk, code: condensedCode });
      currentTokens += chunkTokens;
    } else {
      const remainingChars = Math.max(0, (maxPromptTokens - currentTokens) * 4);
      if (remainingChars > 120) {
        budgetedChunks.push({
          ...chunk,
          code: condensedCode.slice(0, remainingChars) + '\n# ... [Truncated to fit local token safety budget]',
        });
      }
      break;
    }
  }

  const distilledContext = budgetedChunks
    .map(
      (c) =>
        `[Identifier: ${c.identifier}, File: ${c.filePath}:${c.startLine}-${c.endLine}, Type: ${c.astNodeType}]:\n${c.code}`
    )
    .join('\n\n');

  const manifestContext = isOverview && manifest ? `Architectural Manifest:\n${manifest}\n\n` : '';
  const prompt = isOverview
    ? `${manifestContext}Context AST nodes:\n${distilledContext}\n\nUser Question: ${query}\n\nWrite a concrete architectural explanation directly answering the User Question above (under 180 words). Use the actual repository, class names, functions, file paths, and line ranges shown above under three short Markdown headings:\n### Primary Purpose\n### Core Components\n### Request Pipeline\nDo NOT write meta-commentary like "The provided context describes..."; explain how the codebase itself works.`
    : `${followUpContext}Context AST nodes:\n${distilledContext}\n\nUser Question: ${query}\n\nExplain how this code works to directly answer the User Question (under 160 words). Cite exact class/function names, file paths, parameters, and line numbers from the AST nodes above. Do NOT describe the prompt itself.`;

  return {
    prompt,
    distilledContext,
    primaryIdentifiers: candidateChunks.map((c) => c.identifier).filter(Boolean),
  };
}
