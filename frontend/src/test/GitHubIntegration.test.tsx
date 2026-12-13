import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectRepoModal } from '../components/repo/ConnectRepoModal';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { RepoBriefing } from '../components/studio/RepoBriefing';
import { ASTMetadataInspector } from '../components/viewer/ASTMetadataInspector';
import { apiClient } from '../services/apiClient';
import { AstCodeChunk, GitHubRepoMetadata, RepositoryItem } from '../types';

const sampleGitHubMeta: GitHubRepoMetadata = {
  owner: 'encode',
  repo: 'httpx',
  full_name: 'encode/httpx',
  html_url: 'https://github.com/encode/httpx',
  description: 'A next generation HTTP client for Python.',
  stars: 14200,
  language: 'Python',
  license: 'BSD-3-Clause',
  topics: ['http', 'async', 'python'],
  default_branch: 'master',
  size_kb: 5400,
  indexed_commit_sha: 'abc1234567890',
};

const sampleChunk: AstCodeChunk = {
  id: 'httpx/_client.py:AsyncClient.send:150',
  filePath: 'httpx/_client.py',
  fileName: '_client.py',
  astNodeType: 'AsyncFunctionDef',
  identifier: 'AsyncClient.send',
  startLine: 150,
  endLine: 185,
  code: 'async def send(self, request):\n    return await self._send_handling_redirects(request)\n',
  relevanceScore: 0.94,
  language: 'python',
  repoFullName: 'encode__httpx',
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GitHub REST API Integration & Semantic Similar Code Suite', () => {
  it('discovers public GitHub repos with size warnings and supports 1-click Clone & Index', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'getRepositories').mockResolvedValue([]);
    const searchSpy = vi.spyOn(apiClient, 'searchGitHubRepos').mockResolvedValue({
      query: 'http client',
      total_count: 1,
      items: [
        {
          ...sampleGitHubMeta,
          size_kb: 65000, // > 50 MB -> triggers Large warning
        },
      ],
    });
    const cloneSpy = vi.spyOn(apiClient, 'indexGitHubRepo').mockResolvedValue({
      repo_id: 'encode__httpx',
      repo_path: 'data/cloned_repos/encode__httpx',
      indexed_files: 40,
      extracted_chunks: 320,
      elapsed_seconds: 2.1,
    });

    render(<ConnectRepoModal isOpen={true} onClose={vi.fn()} />);

    await user.click(await screen.findByTestId('tab-add-repo'));
    await user.click(screen.getByTestId('source-mode-github-btn'));

    await user.type(screen.getByTestId('github-search-input'), 'http client');
    await user.click(screen.getByTestId('gh-lang-filter-python'));

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        'http client',
        expect.objectContaining({ language: 'python' })
      );
      expect(screen.getByTestId('github-result-encode/httpx')).toBeInTheDocument();
      expect(screen.getByTestId('github-result-encode/httpx')).toHaveTextContent('Large');
    });

    await user.click(screen.getByTestId('clone-github-result-encode/httpx'));
    await waitFor(() => {
      expect(cloneSpy).toHaveBeenCalledWith(
        'https://github.com/encode/httpx',
        'master',
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });
  });

  it('checks upstream GitHub sync status for cloned repos only and surfaces Sync button when outdated', async () => {
    const user = userEvent.setup();
    const repos: RepositoryItem[] = [
      {
        id: 'encode__httpx',
        name: 'encode/httpx',
        path: 'data/cloned_repos/encode__httpx',
        chunksCount: 320,
        filesCount: 40,
        github_meta: sampleGitHubMeta,
      },
      {
        id: 'private_local',
        name: 'private_local',
        path: 'C:/projects/private_local',
        chunksCount: 20,
        filesCount: 4,
      },
    ];
    vi.spyOn(apiClient, 'getRepositories').mockResolvedValue(repos);
    const statusSpy = vi.spyOn(apiClient, 'getRepoGitHubStatus').mockResolvedValue({
      repo_id: 'encode__httpx',
      full_name: 'encode/httpx',
      branch: 'master',
      indexed_sha: 'abc1234567890',
      latest_sha: 'def9999888877',
      is_outdated: true,
      html_url: 'https://github.com/encode/httpx',
    });

    render(<ConnectRepoModal isOpen={true} onClose={vi.fn()} />);

    // Local private repo never renders Check Updates button
    await screen.findByTestId('repo-card-private_local');
    expect(screen.queryByTestId('check-github-updates-btn-private_local')).not.toBeInTheDocument();

    // Cloned GitHub repo checks upstream HEAD and switches to Sync when outdated
    await user.click(screen.getByTestId('check-github-updates-btn-encode__httpx'));
    await waitFor(() => {
      expect(statusSpy).toHaveBeenCalledWith('encode__httpx');
      expect(screen.getByTestId('sync-github-repo-btn-encode__httpx')).toBeInTheDocument();
    });
  });

  it('renders commit-pinned GitHub deep-link in EvidenceInspector and metadata in RepoBriefing only for GitHub repos', () => {
    const ghRepo: RepositoryItem = {
      id: 'encode__httpx',
      name: 'encode/httpx',
      path: 'data/cloned_repos/encode__httpx',
      chunksCount: 320,
      github_meta: sampleGitHubMeta,
    };
    const localRepo: RepositoryItem = {
      id: 'local_only',
      name: 'local_only',
      path: 'C:/local_only',
      chunksCount: 15,
    };

    const { rerender } = render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={[sampleChunk]}
        selectedChunkId={sampleChunk.id}
        onSelectChunk={vi.fn()}
        activeRepoId={ghRepo.id}
        activeRepo={ghRepo}
      />
    );

    const ghLink = screen.getByTestId('open-on-github-link');
    expect(ghLink).toHaveAttribute(
      'href',
      'https://github.com/encode/httpx/blob/abc1234567890/httpx/_client.py#L150-L185'
    );

    // Local-only repo must NOT expose Open on GitHub link
    rerender(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={[sampleChunk]}
        selectedChunkId={sampleChunk.id}
        onSelectChunk={vi.fn()}
        activeRepoId={localRepo.id}
        activeRepo={localRepo}
      />
    );
    expect(screen.queryByTestId('open-on-github-link')).not.toBeInTheDocument();

    // RepoBriefing renders GitHub link & topics for cloned GitHub repo
    render(
      <RepoBriefing
        activeRepo={ghRepo}
        webLLMStatus="unloaded"
        selectedModelLabel="Qwen 1.5B"
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onLoadWebLLM={vi.fn()}
      />
    );
    expect(screen.getByTestId('briefing-github-link')).toHaveAttribute(
      'href',
      'https://github.com/encode/httpx'
    );
    expect(screen.getByTestId('studio-repo-briefing')).toHaveTextContent('14,200');
  });

  it('loads on-demand Similar Code recommendations and public GitHub Issues inside ASTMetadataInspector', async () => {
    const user = userEvent.setup();
    const similarChunk: AstCodeChunk = {
      ...sampleChunk,
      id: 'requests/sessions.py:Session.send:650',
      filePath: 'requests/sessions.py',
      fileName: 'sessions.py',
      identifier: 'Session.send',
      startLine: 650,
      endLine: 710,
      relevanceScore: 0.87,
    };

    const simSpy = vi.spyOn(apiClient, 'getSimilarChunks').mockResolvedValue({
      source_chunk_id: sampleChunk.id,
      chunks: [similarChunk],
    });
    const issuesSpy = vi.spyOn(apiClient, 'searchGitHubIssues').mockResolvedValue({
      repo_full_name: 'encode/httpx',
      query: 'send',
      total_count: 1,
      items: [
        {
          number: 3102,
          title: 'AsyncClient.send redirect drops auth header',
          state: 'open',
          html_url: 'https://github.com/encode/httpx/issues/3102',
          labels: ['bug'],
          comments: 3,
        },
      ],
    });
    const onSelectSimilar = vi.fn();

    const { rerender } = render(
      <ASTMetadataInspector
        chunk={sampleChunk}
        isOpen={true}
        onClose={vi.fn()}
        githubMeta={sampleGitHubMeta}
        repoScopeId="encode__httpx"
        onSelectSimilarChunk={onSelectSimilar}
      />
    );

    // Neither API fires automatically until user switches tab & clicks
    expect(simSpy).not.toHaveBeenCalled();
    expect(issuesSpy).not.toHaveBeenCalled();

    // Switch to Similar tab, load Similar Code, and click recommended chunk
    await user.click(screen.getByTestId('ast-tab-similar'));
    await user.click(screen.getByTestId('load-similar-code-btn'));
    const simBtn = await screen.findByTestId(`similar-chunk-${similarChunk.id}`);
    expect(simBtn).toHaveTextContent('Session.send');
    expect(simBtn).toHaveTextContent('87%');
    await user.click(simBtn);
    expect(onSelectSimilar).toHaveBeenCalledWith(similarChunk);

    // Switch to Issues tab and load Related GitHub Issues
    await user.click(screen.getByTestId('ast-tab-issues'));
    await user.click(screen.getByTestId('load-github-issues-btn'));
    const issueLink = await screen.findByTestId('github-issue-3102');
    expect(issueLink).toHaveAttribute('href', 'https://github.com/encode/httpx/issues/3102');
    expect(issueLink).toHaveTextContent('AsyncClient.send redirect drops auth header');

    // When githubMeta is absent (local private repo), Issues tab and section must not render
    rerender(
      <ASTMetadataInspector
        chunk={sampleChunk}
        isOpen={true}
        onClose={vi.fn()}
        githubMeta={null}
      />
    );
    expect(screen.queryByTestId('ast-tab-issues')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ast-github-issues-section')).not.toBeInTheDocument();
  });
});
