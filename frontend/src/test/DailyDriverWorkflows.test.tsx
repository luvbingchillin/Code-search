import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { RepoBriefing } from '../components/studio/RepoBriefing';
import { ModelManagerModal } from '../components/model/ModelManagerModal';
import { ResearchNotesPanel } from '../components/studio/ResearchNotesPanel';
import { ResearchComposer } from '../components/studio/ResearchComposer';
import { StudioTopbar } from '../components/studio/StudioTopbar';
import { unwrapWebLLMSynthesisRequest } from '../services/nemoRuntimeBridge';
import {
  generateAgentContextMarkdown,
  generateHumanOnboardingMarkdown,
  getNotesExportFilename,
} from '../utils/notesExport';
import type { RepositoryItem, ResearchNoteItem, UseWebLLMReturn } from '../types';
import type { UseExternalLLMReturn } from '../hooks/useExternalLLM';

const mockRepo: RepositoryItem = {
  id: 'requests',
  name: 'psf/requests',
  path: 'C:/repos/requests',
  chunksCount: 284,
  manifest:
    'psf/requests is a human-friendly HTTP library for Python.\nCore components:\n- Session (sessions.py)\n- HTTPAdapter (adapters.py)\n- PreparedRequest (models.py)',
  github_meta: {
    owner: 'psf',
    repo: 'requests',
    full_name: 'psf/requests',
    html_url: 'https://github.com/psf/requests',
    stars: 52000,
    default_branch: 'main',
    indexed_commit_sha: 'abc1234',
  },
};

const sampleNotes: ResearchNoteItem[] = [
  {
    id: 'note-1',
    sourceId: 'sessions.py:Session.send:100',
    repoId: 'requests',
    kind: 'symbol',
    title: 'Session.send',
    filePath: 'src/requests/sessions.py',
    startLine: 100,
    endLine: 132,
    astNodeType: 'FunctionDef',
    language: 'python',
    code: 'def send(self, request, **kwargs):\n    adapter = self.get_adapter(url=request.url)\n    return adapter.send(request, **kwargs)',
    layerName: 'Layer 2: Core Flows',
    callers: ['Session.request'],
    callees: ['Session.get_adapter', 'HTTPAdapter.send'],
    userNote: 'Main HTTP dispatch choke point',
    createdAt: '2026-12-22T12:00:00.000Z',
  },
  {
    id: 'note-2',
    sourceId: 'trace:sessions.py:Session.send:100',
    repoId: 'requests',
    kind: 'trace',
    title: 'Session.send',
    filePath: 'src/requests/sessions.py',
    startLine: 100,
    endLine: 132,
    callers: ['Session.request', 'api.request'],
    callees: ['HTTPAdapter.send', 'Session.resolve_redirects'],
    createdAt: '2026-12-22T12:01:00.000Z',
  },
  {
    id: 'note-3',
    sourceId: 'asst-123',
    repoId: 'requests',
    kind: 'answer',
    title: 'How are redirects handled?',
    query: 'How are redirects handled?',
    summary: 'Session.send calls resolve_redirects when allow_redirects is enabled.',
    citedSymbols: [
      {
        id: 'sessions.py:Session.send:100',
        identifier: 'Session.send',
        filePath: 'src/requests/sessions.py',
        startLine: 100,
        endLine: 132,
      },
    ],
    createdAt: '2026-12-22T12:02:00.000Z',
  },
];

const baseWebLLM: UseWebLLMReturn = {
  status: 'unloaded',
  progress: 0,
  progressText: 'Idle',
  currentModel: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
  error: null,
  isWebGPUSupported: true,
  engine: null,
  loadModel: vi.fn(),
  initEngine: vi.fn(),
  generate: vi.fn(),
  generateStream: vi.fn(),
  interrupt: vi.fn(),
  unload: vi.fn(),
  cachedModels: [],
  models: [],
};

describe('Daily-Driver Workflows (Phases 1, 2, 4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders instant manifest overview and clickable core component chips in RepoBriefing', () => {
    const onSelectPrompt = vi.fn();
    render(
      <RepoBriefing
        activeRepo={mockRepo}
        webLLMStatus="unloaded"
        selectedModelLabel="Qwen 1.5B"
        onSelectPrompt={onSelectPrompt}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onLoadWebLLM={vi.fn()}
      />
    );

    expect(screen.getByTestId('briefing-instant-overview')).toBeInTheDocument();
    expect(screen.getByText(/human-friendly HTTP library/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Session' }));
    expect(onSelectPrompt).toHaveBeenCalledWith('How does Session work?', { searchMode: 'hybrid' });
  });

  it('removes the General /chat pill from ResearchComposer for a focused codebase workbench', () => {
    render(
      <ResearchComposer
        status={{ state: 'Idle', currentStepMessage: 'Ready', activeChunkCount: 0, elapsedMs: 0 }}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        hasActiveRepo={true}
        activeRepoName="psf/requests"
      />
    );

    expect(screen.queryByTestId('mode-pill-chat')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chat-mode-selector')).not.toBeInTheDocument();
    expect(screen.getByTestId('search-options-toggle-btn')).toBeInTheDocument();
  });

  it('supports switching to Ollama / OpenAI-compatible provider inside ModelManagerModal', () => {
    const mockExternal: UseExternalLLMReturn = {
      config: {
        activeProvider: 'webgpu',
        preset: 'ollama',
        baseUrl: 'http://localhost:11434/v1',
        apiKey: '',
        model: 'qwen2.5-coder:7b',
      },
      isActive: false,
      status: 'unloaded',
      availableModels: ['qwen2.5-coder:7b', 'deepseek-coder:6.7b'],
      isProbing: false,
      probeError: null,
      providerBadgeLabel: 'Ollama · qwen2.5-coder:7b',
      updateConfig: vi.fn(),
      selectPreset: vi.fn(),
      activateExternal: vi.fn(),
      deactivateExternal: vi.fn(),
      probeModels: vi.fn().mockResolvedValue(['qwen2.5-coder:7b']),
      asWebLLMInterface: baseWebLLM,
    };

    render(
      <ModelManagerModal
        isOpen={true}
        onClose={vi.fn()}
        webLLM={baseWebLLM}
        externalLLM={mockExternal}
      />
    );

    fireEvent.click(screen.getByTestId('provider-tab-external'));
    expect(screen.getByTestId('external-llm-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('external-preset-lmstudio'));
    expect(mockExternal.selectPreset).toHaveBeenCalledWith('lmstudio');

    fireEvent.click(screen.getByTestId('probe-external-models-btn'));
    expect(mockExternal.probeModels).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('activate-external-llm-btn'));
    expect(mockExternal.activateExternal).toHaveBeenCalled();
  });

  it('generates both AI-Agent Context Pack and Human Onboarding Brief Markdown cleanly', () => {
    const agentMd = generateAgentContextMarkdown({
      repo: mockRepo,
      notes: sampleNotes,
    });
    expect(agentMd).toContain('format: codeseek-agent-context/v1');
    expect(agentMd).toContain('commit_sha: "abc1234"');
    expect(agentMd).toContain('<architecture_overview>');
    expect(agentMd).toContain('<verified_symbols>');
    expect(agentMd).toContain('src/requests/sessions.py:L100-L132');
    expect(agentMd).toContain('developer_note: Main HTTP dispatch choke point');
    expect(agentMd).toContain('<call_traces>');
    expect(agentMd).toContain('<verified_findings>');
    expect(getNotesExportFilename('agent', 'psf/requests')).toBe('psf-requests-AGENT_CONTEXT.md');

    const humanMd = generateHumanOnboardingMarkdown({
      repo: mockRepo,
      notes: sampleNotes,
    });
    expect(humanMd).toContain('# psf/requests — Onboarding & Research Notes');
    expect(humanMd).toContain('## Key Classes & Functions');
    expect(humanMd).toContain('## Call-Chain Traces');
    expect(humanMd).toContain('## Research Findings & Explanations');
    expect(getNotesExportFilename('human', 'psf/requests')).toBe('psf-requests-onboarding-notes.md');
  });

  it('renders ResearchNotesPanel with format toggle, preview mode, comment edits, and removal', () => {
    const onRemoveNote = vi.fn();
    const onUpdateComment = vi.fn();
    render(
      <ResearchNotesPanel
        repo={mockRepo}
        notes={sampleNotes}
        onRemoveNote={onRemoveNote}
        onUpdateComment={onUpdateComment}
        onClearNotes={vi.fn()}
        onOpenSymbol={vi.fn()}
      />
    );

    expect(screen.getByTestId('notes-token-estimate')).toHaveTextContent(/tokens/);
    expect(screen.getByTestId('pinned-note-card-sessions.py:Session.send:100')).toBeInTheDocument();

    const commentInput = screen.getByTestId('note-comment-input-sessions.py:Session.send:100');
    fireEvent.change(commentInput, { target: { value: 'Check timeout handling here' } });
    expect(onUpdateComment).toHaveBeenCalledWith('note-1', 'Check timeout handling here');

    // Toggle preview and switch between AI Agent Context and Human Brief
    fireEvent.click(screen.getByTestId('notes-toggle-preview-btn'));
    expect(screen.getByTestId('notes-markdown-preview')).toHaveTextContent(
      'format: codeseek-agent-context/v1'
    );

    fireEvent.click(screen.getByTestId('notes-format-human-btn'));
    expect(screen.getByTestId('notes-markdown-preview')).toHaveTextContent(
      'Onboarding & Research Notes'
    );

    // Switch back to cards and remove a note
    fireEvent.click(screen.getByTestId('notes-toggle-preview-btn'));
    fireEvent.click(screen.getByTestId('remove-note-btn-asst-123'));
    expect(onRemoveNote).toHaveBeenCalledWith('note-3');
  });

  it('displays external provider badge accurately in StudioTopbar and uses language-agnostic synthesis prompts', () => {
    const externalWebLLM: UseWebLLMReturn = {
      ...baseWebLLM,
      status: 'ready',
      currentModel: 'qwen2.5-coder:7b',
      providerKind: 'external',
      providerLabel: 'Ollama · qwen2.5-coder:7b',
    };

    render(
      <StudioTopbar
        webLLM={externalWebLLM}
        agentStatus={{ state: 'Idle', currentStepMessage: 'Ready', elapsedMs: 0, activeChunkCount: 0 }}
        apiClient={{ getHealth: vi.fn().mockResolvedValue({ status: 'healthy', total_chunks: 10 }) }}
      />
    );

    const quickBtn = screen.getByTestId('quick-load-slm-btn');
    expect(quickBtn).toHaveTextContent('Ollama · qwen2.5-coder:7b');
    expect(quickBtn).toHaveTextContent('Ready');
    expect(quickBtn.getAttribute('title')).toContain('External AI provider ready');
    expect(quickBtn.getAttribute('title')).not.toContain('on WebGPU');

    const unwrapped = unwrapWebLLMSynthesisRequest({
      stageId: 'Synthesizing',
      messages: [
        { role: 'system', content: 'sys' },
        {
          role: 'user',
          content:
            'Readable context:\n{"EnrichCallees.synthesisPrompt":"Explain App.tsx"}\n\nAllowed capabilities:',
        },
      ],
    } as any);
    expect(String(unwrapped.messages[0].content)).not.toContain('expert Python');
  });
});
