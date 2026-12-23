import type { RepositoryItem, ResearchNoteItem } from '../types';
import type { StrataGraphData } from '../services/strata/strataLayout';

export type NotesExportFormat = 'agent' | 'human';

export interface ExportNotesContext {
  repo?: RepositoryItem | null;
  notes: readonly ResearchNoteItem[];
  strataGraph?: StrataGraphData | null;
}

export function estimateTokenCount(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function formatTokenEstimate(tokens: number): string {
  if (tokens >= 1000) {
    return `~${(tokens / 1000).toFixed(1)}k tokens`;
  }
  return `~${tokens} tokens`;
}

function formatLocation(filePath?: string, startLine?: number, endLine?: number): string {
  if (!filePath) return '';
  if (startLine && endLine) return `${filePath}:L${startLine}-L${endLine}`;
  if (startLine) return `${filePath}:L${startLine}`;
  return filePath;
}

function truncateCodeBlock(code: string, maxLines: number): string {
  const lines = code.split(/\r?\n/);
  if (lines.length <= maxLines) return code.trimEnd();
  const kept = lines.slice(0, maxLines).join('\n');
  return `${kept}\n// ... (${lines.length - maxLines} more lines omitted; open file at line range for full source)`;
}

function formatCodeFence(code: string, lang: string): string {
  const matches = code.match(/`+/g);
  const longestRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  return `${fence}${lang}\n${code}\n${fence}`;
}

function formatKindLabel(astNodeType?: string, title?: string): string {
  if (astNodeType === 'ClassDef') return 'Class';
  if (title?.includes('.')) return 'Method';
  if (astNodeType === 'AsyncFunctionDef') return 'Async Function';
  if (astNodeType === 'FunctionDef') return 'Function';
  return 'Definition';
}

function buildLayerTopologyLines(strataGraph?: StrataGraphData | null): string[] {
  if (!strataGraph || strataGraph.modules.length === 0) return [];
  const tierNames: Record<number, string> = {
    3: 'Layer 3 — Entrypoints',
    2: 'Layer 2 — Core Flows',
    1: 'Layer 1 — Shared Modules',
    0: 'Layer 0 — Foundations',
  };
  const lines: string[] = [];
  for (const tier of [3, 2, 1, 0]) {
    const mods = strataGraph.modules
      .filter((m) => m.tier === tier)
      .sort((a, b) => b.inDegree + b.outDegree - (a.inDegree + a.outDegree));
    if (mods.length === 0) continue;
    const sample = mods
      .slice(0, 8)
      .map((m) => `\`${m.filePath}\` (${m.inDegree} in, ${m.outDegree} out)`)
      .join(', ');
    const overflow = mods.length > 8 ? `, +${mods.length - 8} more` : '';
    lines.push(`- **${tierNames[tier]}**: ${sample}${overflow}`);
  }
  return lines;
}

/**
 * Generates a token-efficient, deterministic Markdown context pack engineered for
 * AI coding agents (Cursor, Claude Code, Codex, Antigravity). Every symbol and path
 * is AST-verified with exact `file:Lstart-Lend` coordinates and call relationships.
 */
export function generateAgentContextMarkdown({
  repo,
  notes,
  strataGraph,
}: ExportNotesContext): string {
  const repoName = repo?.name || 'Workspace';
  const generatedAt = new Date().toISOString().split('T')[0];
  const symbolNotes = notes.filter((n) => n.kind === 'symbol');
  const traceNotes = notes.filter((n) => n.kind === 'trace');
  const answerNotes = notes.filter((n) => n.kind === 'answer');
  const topologyLines = buildLayerTopologyLines(strataGraph);

  const sections: string[] = [];

  // YAML frontmatter for instant machine parsing by coding agents
  const frontmatter = [
    '---',
    'format: codeseek-agent-context/v1',
    `repository: ${JSON.stringify(repoName)}`,
    ...(repo?.github_meta?.html_url ? [`repo_url: ${JSON.stringify(repo.github_meta.html_url)}`] : []),
    ...(repo?.github_meta?.indexed_commit_sha
      ? [`commit_sha: ${JSON.stringify(repo.github_meta.indexed_commit_sha)}`]
      : []),
    `generated_at: ${JSON.stringify(generatedAt)}`,
    `pinned_items: ${notes.length}`,
    '---',
  ].join('\n');
  sections.push(frontmatter);

  sections.push(
    `# Agent Context Pack: ${repoName}\n\n> All file paths, line ranges (\`path:Lstart-Lend\`), architecture layers, and call relationships below were extracted via Tree-sitter AST analysis in CodeSeek. Inspect these verified locations first before running broad repository searches.`
  );

  // Architecture overview + topological file map
  const archParts: string[] = [];
  if (repo?.manifest?.trim()) {
    archParts.push(repo.manifest.trim());
  }
  if (topologyLines.length > 0) {
    archParts.push('### Dependency Layers (Top-Down)\n' + topologyLines.join('\n'));
  }
  if (archParts.length > 0) {
    sections.push(`<architecture_overview>\n${archParts.join('\n\n')}\n</architecture_overview>`);
  }

  // Verified pinned symbols
  if (symbolNotes.length > 0) {
    const blocks = symbolNotes.map((item) => {
      const loc = formatLocation(item.filePath, item.startLine, item.endLine);
      const kind = formatKindLabel(item.astNodeType, item.title);
      const metaLines = [
        `### \`${item.title}\``,
        `- location: \`${loc || item.filePath || 'unknown'}\``,
        `- kind: ${kind}${item.layerName ? ` | layer: ${item.layerName}` : ''}`,
      ];
      if (item.callers && item.callers.length > 0) {
        metaLines.push(`- called_by: ${item.callers.slice(0, 10).map((c) => `\`${c}\``).join(', ')}`);
      }
      if (item.callees && item.callees.length > 0) {
        metaLines.push(`- calls: ${item.callees.slice(0, 10).map((c) => `\`${c}\``).join(', ')}`);
      }
      if (item.userNote?.trim()) {
        metaLines.push(`- developer_note: ${item.userNote.trim()}`);
      }
      if (item.code?.trim()) {
        const lang = item.language || 'python';
        metaLines.push(formatCodeFence(truncateCodeBlock(item.code, 42), lang));
      }
      return metaLines.join('\n');
    });
    sections.push(`<verified_symbols>\n${blocks.join('\n\n')}\n</verified_symbols>`);
  }

  // Call-chain execution traces
  if (traceNotes.length > 0) {
    const traceBlocks = traceNotes.map((item) => {
      const loc = formatLocation(item.filePath, item.startLine, item.endLine);
      const callers = item.callers?.length
        ? item.callers.slice(0, 8).map((c) => `\`${c}\``).join(', ')
        : 'none (entrypoint)';
      const callees = item.callees?.length
        ? item.callees.slice(0, 8).map((c) => `\`${c}\``).join(', ')
        : 'none (leaf)';
      return [
        `### Trace: \`${item.title}\`${loc ? ` (\`${loc}\`)` : ''}`,
        `- upstream_callers: ${callers}`,
        `- downstream_callees: ${callees}`,
        ...(item.userNote?.trim() ? [`- developer_note: ${item.userNote.trim()}`] : []),
      ].join('\n');
    });
    sections.push(`<call_traces>\n${traceBlocks.join('\n\n')}\n</call_traces>`);
  }

  // Verified research Q&A findings
  if (answerNotes.length > 0) {
    const answerBlocks = answerNotes.map((item) => {
      const cites = item.citedSymbols?.length
        ? item.citedSymbols
            .map((c) => `\`${c.identifier}\` (${formatLocation(c.filePath, c.startLine, c.endLine) || c.id})`)
            .join(', ')
        : '';
      return [
        `### Finding: ${item.query || item.title}`,
        ...(cites ? [`- cited_locations: ${cites}`] : []),
        ...(item.userNote?.trim() ? [`- developer_note: ${item.userNote.trim()}`] : []),
        '',
        (item.summary || '').trim(),
      ].join('\n');
    });
    sections.push(`<verified_findings>\n${answerBlocks.join('\n\n')}\n</verified_findings>`);
  }

  return sections.join('\n\n').trim() + '\n';
}

/**
 * Generates a clean, readable Markdown onboarding brief for humans/teammates.
 */
export function generateHumanOnboardingMarkdown({
  repo,
  notes,
  strataGraph,
}: ExportNotesContext): string {
  const repoName = repo?.name || 'Codebase';
  const generatedAt = new Date().toISOString().split('T')[0];
  const symbolNotes = notes.filter((n) => n.kind === 'symbol');
  const traceNotes = notes.filter((n) => n.kind === 'trace');
  const answerNotes = notes.filter((n) => n.kind === 'answer');
  const topologyLines = buildLayerTopologyLines(strataGraph);

  const sections: string[] = [];

  const headerLines = [
    `# ${repoName} — Onboarding & Research Notes`,
    '',
    `Generated with **CodeSeek** on ${generatedAt}${
      repo?.github_meta?.html_url ? ` · [View on GitHub](${repo.github_meta.html_url})` : ''
    }`,
  ];
  sections.push(headerLines.join('\n'));

  if (repo?.manifest?.trim() || topologyLines.length > 0) {
    const overview: string[] = ['## Architecture Overview'];
    if (repo?.manifest?.trim()) {
      overview.push('', repo.manifest.trim());
    }
    if (topologyLines.length > 0) {
      overview.push('', '### Codebase Layers', ...topologyLines);
    }
    sections.push(overview.join('\n'));
  }

  if (symbolNotes.length > 0) {
    const blocks = symbolNotes.map((item) => {
      const loc = formatLocation(item.filePath, item.startLine, item.endLine);
      const lines = [
        `### \`${item.title}\``,
        loc ? `**File:** \`${loc}\`${item.layerName ? ` · **Layer:** ${item.layerName}` : ''}` : '',
      ].filter(Boolean);

      if (item.userNote?.trim()) {
        lines.push('', `> **Note:** ${item.userNote.trim()}`);
      }
      if (item.callers?.length) {
        lines.push('', `- **Called by:** ${item.callers.map((c) => `\`${c}\``).join(', ')}`);
      }
      if (item.callees?.length) {
        lines.push(`- **Calls:** ${item.callees.map((c) => `\`${c}\``).join(', ')}`);
      }
      if (item.code?.trim()) {
        const lang = item.language || 'python';
        lines.push('', formatCodeFence(truncateCodeBlock(item.code, 65), lang));
      }
      return lines.join('\n');
    });
    sections.push(`## Key Classes & Functions\n\n${blocks.join('\n\n')}`);
  }

  if (traceNotes.length > 0) {
    const blocks = traceNotes.map((item) => {
      const loc = formatLocation(item.filePath, item.startLine, item.endLine);
      return [
        `### Call Chain: \`${item.title}\`${loc ? ` (\`${loc}\`)` : ''}`,
        ...(item.userNote?.trim() ? [`> **Note:** ${item.userNote.trim()}`] : []),
        `- **Upstream callers:** ${
          item.callers?.length ? item.callers.map((c) => `\`${c}\``).join(', ') : '*None*'
        }`,
        `- **Downstream callees:** ${
          item.callees?.length ? item.callees.map((c) => `\`${c}\``).join(', ') : '*None*'
        }`,
      ].join('\n');
    });
    sections.push(`## Call-Chain Traces\n\n${blocks.join('\n\n')}`);
  }

  if (answerNotes.length > 0) {
    const blocks = answerNotes.map((item) => {
      const cites = item.citedSymbols?.length
        ? `\n\n**Sources:** ${item.citedSymbols
            .map((c) => `\`${c.identifier}\` (${formatLocation(c.filePath, c.startLine, c.endLine) || c.id})`)
            .join(', ')}`
        : '';
      return [
        `### ${item.query || item.title}`,
        ...(item.userNote?.trim() ? [`> **Note:** ${item.userNote.trim()}`] : []),
        '',
        (item.summary || '').trim() + cites,
      ].join('\n');
    });
    sections.push(`## Research Findings & Explanations\n\n${blocks.join('\n\n')}`);
  }

  return sections.join('\n\n').trim() + '\n';
}

export function generateNotesMarkdown(
  format: NotesExportFormat,
  ctx: ExportNotesContext
): string {
  return format === 'agent'
    ? generateAgentContextMarkdown(ctx)
    : generateHumanOnboardingMarkdown(ctx);
}

export function getNotesExportFilename(
  format: NotesExportFormat,
  repoName?: string | null
): string {
  const slug = (repoName || 'codebase')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'codebase';
  return format === 'agent'
    ? `${slug}-AGENT_CONTEXT.md`
    : `${slug}-onboarding-notes.md`;
}
