import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowSquareOut,
  ArrowsClockwise,
  Check,
  CheckCircle,
  CircleNotch,
  FileCode,
  FolderOpen,
  FolderPlus,
  FolderSimple,
  GitBranch,
  MagnifyingGlass,
  Play,
  Plus,
  Stack,
  Star,
  Trash,
  UploadSimple,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { apiClient, IndexProgressResponse } from '../../services/apiClient';
import {
  GitHubRepoMetadata,
  GitHubSyncStatusResponse,
  RepoGroup,
  RepositoryItem,
} from '../../types';
import {
  createRepoGroupRecord,
  loadRepoGroups,
  saveRepoGroups,
} from '../../utils/repoGroups';
import { useFocusTrap } from '../../hooks/useFocusTrap';

const SUPPORTED_UPLOAD_EXTENSIONS = new Set([
  '.py',
  '.pyi',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.cpp',
  '.cc',
  '.cxx',
  '.h',
  '.hpp',
  '.c',
  '.cs',
  '.rb',
  '.php',
  '.md',
  '.mdx',
  '.txt',
  '.rst',
  '.yml',
  '.yaml',
  '.toml',
  '.json',
  '.ini',
  '.cfg',
  '.sql',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.css',
  '.scss',
  '.html',
  '.xml',
]);

const MAX_UPLOAD_FILES_CLIENT = 500;
const MAX_UPLOAD_FILE_BYTES_WARN = 512 * 1024;

const SPECIAL_UPLOAD_FILENAMES = new Set([
  'dockerfile',
  'makefile',
  'readme',
  'readme.md',
  'license',
]);

function isSupportedSourceFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (SPECIAL_UPLOAD_FILENAMES.has(lower)) return true;
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx === -1) return false;
  return SUPPORTED_UPLOAD_EXTENSIONS.has(lower.slice(dotIdx));
}

interface ConnectRepoModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRepoId?: string | null;
  onSelectRepo?: (repo: RepositoryItem) => void;
  onDisconnectRepo?: () => void;
  onDeleteRepo?: (repoId: string) => Promise<void> | void;
  onIndexed?: (stats: { files: number; chunks: number; time: number; repoPath: string; repoId?: string }) => void;
  initialTab?: 'existing' | 'groups' | 'add';
  groups?: RepoGroup[];
  activeGroupId?: string | null;
  onCreateGroup?: (name: string, repoIds: string[]) => RepoGroup;
  onDeleteGroup?: (groupId: string) => void;
  onSelectGroup?: (group: RepoGroup) => void;
  onExitGroup?: () => void;
}

export const ConnectRepoModal: React.FC<ConnectRepoModalProps> = ({
  isOpen,
  onClose,
  activeRepoId,
  onSelectRepo,
  onDisconnectRepo,
  onDeleteRepo,
  onIndexed,
  initialTab = 'existing',
  groups: controlledGroups,
  activeGroupId,
  onCreateGroup,
  onDeleteGroup,
  onSelectGroup,
  onExitGroup,
}) => {
  const [activeTab, setActiveTab] = useState<'existing' | 'groups' | 'add'>(initialTab);
  const [internalGroups, setInternalGroups] = useState<RepoGroup[]>(() => loadRepoGroups());
  const [groupNameInput, setGroupNameInput] = useState<string>('');
  const [selectedGroupRepoIds, setSelectedGroupRepoIds] = useState<string[]>([]);
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);
  const [confirmDeleteRepoId, setConfirmDeleteRepoId] = useState<string | null>(null);
  const [deletingRepoId, setDeletingRepoId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [repos, setRepos] = useState<RepositoryItem[]>([]);
  const [isIndexing, setIsIndexing] = useState<boolean>(false);
  const handleSafeClose = React.useCallback(() => {
    if (isIndexing) return;
    onClose();
  }, [isIndexing, onClose]);
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen, handleSafeClose);

  const effectiveGroups = controlledGroups ?? internalGroups;

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setConfirmDeleteGroupId(null);
      setConfirmDeleteRepoId(null);
      setStatusNotice(null);
    }
  }, [isOpen, initialTab]);

  const [isLoadingRepos, setIsLoadingRepos] = useState<boolean>(false);
  const [reposOffline, setReposOffline] = useState<boolean>(false);
  const [retryReposTick, setRetryReposTick] = useState<number>(0);
  const [searchTerm, setSearchTerm] = useState<string>('');

  // Add / Index Form State
  const [addSourceMode, setAddSourceMode] = useState<'local' | 'github'>('local');
  const [repoPath, setRepoPath] = useState<string>('');
  const [githubUrl, setGithubUrl] = useState<string>('');
  const [githubBranch, setGithubBranch] = useState<string>('');
  // Live GitHub API discovery & upstream sync state
  const [ghSearchQuery, setGhSearchQuery] = useState<string>('');
  const [ghSearchLanguage, setGhSearchLanguage] = useState<string>('');
  const [ghSearchResults, setGhSearchResults] = useState<GitHubRepoMetadata[]>([]);
  const [isSearchingGitHub, setIsSearchingGitHub] = useState<boolean>(false);
  const [ghSearchError, setGhSearchError] = useState<string | null>(null);
  const [ghSyncByRepoId, setGhSyncByRepoId] = useState<
    Record<string, GitHubSyncStatusResponse | 'checking'>
  >({});
  const [indexingElapsedSec, setIndexingElapsedSec] = useState<number>(0);
  const [indexingRepoId, setIndexingRepoId] = useState<string | null>(null);
  const [indexProgress, setIndexProgress] = useState<IndexProgressResponse | null>(null);
  const activeIndexJobIdRef = useRef<string | null>(null);
  const indexAbortRef = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickedFolderInfo, setPickedFolderInfo] = useState<{
    name: string;
    fileCount: number;
    pyCount: number;
    oversizedCount?: number;
    exceedsMaxFiles?: boolean;
  } | null>(null);
  const [pickedPythonFiles, setPickedPythonFiles] = useState<File[]>([]);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [successStats, setSuccessStats] = useState<{
    files: number;
    chunks: number;
    time: number;
    repoName?: string;
  } | null>(null);

  useEffect(() => {
    if (!isIndexing) {
      setIndexingElapsedSec(0);
      setIndexProgress(null);
      activeIndexJobIdRef.current = null;
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setIndexingElapsedSec(Math.max(1, Math.round((Date.now() - started) / 1000)));
    }, 1000);

    let cancelled = false;
    const poll = async () => {
      const jobId = activeIndexJobIdRef.current;
      if (!jobId || cancelled) return;
      const snap = await apiClient.getIndexProgress(jobId);
      if (!cancelled && snap) {
        setIndexProgress(snap);
      }
    };
    const pollTimer = window.setInterval(() => {
      void poll();
    }, 500);
    void poll();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearInterval(pollTimer);
    };
  }, [isIndexing]);

  useEffect(() => {
    return () => {
      indexAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    let mounted = true;
    const fetchRepos = async () => {
      setIsLoadingRepos(true);
      setReposOffline(false);
      try {
        const list = await apiClient.getRepositories();
        if (mounted) {
          setRepos(list);
          setReposOffline(false);
        }
      } catch {
        if (mounted) {
          setRepos([]);
          setReposOffline(true);
        }
      } finally {
        if (mounted) setIsLoadingRepos(false);
      }
    };

    void fetchRepos();
    return () => {
      mounted = false;
    };
  }, [isOpen, retryReposTick]);

  if (!isOpen) return null;

  const handleFolderPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const fileArr = Array.from(files);
      const firstRelative = fileArr[0].webkitRelativePath || fileArr[0].name || '';
      const folderName = firstRelative.split('/')[0] || 'uploaded-repo';
      const pyFiles = fileArr.filter((f) => {
        const rel = f.webkitRelativePath || f.name;
        const segments = rel.split(/[\\/]/);
        const isHiddenOrEnv = segments.some(
          (seg) =>
            seg.startsWith('.') ||
            seg === 'node_modules' ||
            seg === '__pycache__' ||
            seg === 'venv' ||
            seg === 'dist' ||
            seg === 'build' ||
            seg === 'target'
        );
        return !isHiddenOrEnv && isSupportedSourceFile(f.name);
      });

      const oversizedCount = pyFiles.filter((f) => f.size > MAX_UPLOAD_FILE_BYTES_WARN).length;
      const exceedsMaxFiles = pyFiles.length > MAX_UPLOAD_FILES_CLIENT;

      setPickedPythonFiles(pyFiles);
      setRepoPath(folderName);
      setPickedFolderInfo({
        name: folderName,
        fileCount: fileArr.length,
        pyCount: pyFiles.length,
        oversizedCount,
        exceedsMaxFiles,
      });
    }
  };

  const handleCancelIndexing = () => {
    indexAbortRef.current?.abort(new DOMException('Indexing cancelled by user', 'AbortError'));
    indexAbortRef.current = null;
    setIsIndexing(false);
    setIndexingRepoId(null);
    setStatusNotice('Indexing cancelled.');
  };

  const handleDeleteRepoClick = async (repo: RepositoryItem) => {
    setConfirmDeleteRepoId(null);
    setDeletingRepoId(repo.id);
    setError(null);
    setStatusNotice(null);
    try {
      if (onDeleteRepo) {
        await onDeleteRepo(repo.id);
      } else {
        await apiClient.deleteRepository(repo.id);
      }
      setRepos((prev) => prev.filter((r) => r.id !== repo.id));
      setSelectedGroupRepoIds((prev) => prev.filter((id) => id !== repo.id));
      setStatusNotice(`Removed repository "${repo.name}" from index.`);
    } catch (err: any) {
      setError(err?.message || `Failed to delete repository "${repo.name}".`);
    } finally {
      setDeletingRepoId(null);
    }
  };

  const finalizeIndexedRepo = async (
    resp: {
      repo_id?: string | null;
      repo_path?: string | null;
      indexed_files: number;
      extracted_chunks: number;
      elapsed_seconds: number;
    },
    effectiveRepoPath: string,
    effectiveRepoName: string
  ) => {
    const normalizedRepoId = resp.repo_id ?? undefined;
    const stats = {
      files: resp.indexed_files,
      chunks: resp.extracted_chunks,
      time: resp.elapsed_seconds,
      repoPath: effectiveRepoPath,
      repoId: normalizedRepoId,
      repoName: effectiveRepoName,
    };
    setSuccessStats(stats);
    setPickedPythonFiles([]);

    const refreshed = await apiClient.getRepositories();
    setRepos(refreshed);

    if (onIndexed) {
      onIndexed(stats);
    }

    const matched: RepositoryItem = refreshed.find(
      (r) =>
        (resp.repo_id && r.id === resp.repo_id) ||
        r.path.toLowerCase() === effectiveRepoPath.toLowerCase() ||
        r.id === stats.repoName
    ) || {
      id: resp.repo_id || stats.repoName || 'indexed-repo',
      name: stats.repoName || effectiveRepoPath,
      path: effectiveRepoPath,
      chunksCount: stats.chunks,
      filesCount: stats.files,
      status: 'indexed',
    };

    if (onSelectRepo) {
      onSelectRepo(matched);
    }
  };

  const handleIndex = async (targetPath?: string) => {
    const isPickedFolderMatch = !targetPath && pickedFolderInfo?.name === repoPath.trim();
    if (isPickedFolderMatch && pickedFolderInfo && pickedFolderInfo.pyCount === 0) {
      setError('No supported source or documentation files were found in the selected folder.');
      return;
    }
    const shouldUploadPicked = isPickedFolderMatch && pickedPythonFiles.length > 0;
    const pathToIndex = (targetPath || repoPath).trim();
    if (!pathToIndex) {
      setError('Please provide a repository directory path.');
      return;
    }

    const ac = new AbortController();
    const jobId = `idx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    activeIndexJobIdRef.current = jobId;
    indexAbortRef.current = ac;
    setIndexProgress({
      job_id: jobId,
      stage: 'scanning',
      message: 'Scanning directory and parsing AST definitions…',
      current: 0,
      total: 0,
      percent: 6,
    });
    setIsIndexing(true);
    setIndexingRepoId(targetPath || null);
    setError(null);
    setStatusNotice(null);
    setSuccessStats(null);

    try {
      let resp;
      let effectiveRepoPath = pathToIndex;
      const effectiveRepoName = pathToIndex.split(/[\\/]/).pop() || pathToIndex;

      if (shouldUploadPicked) {
        const uploadBatch = pickedPythonFiles
          .filter((f) => f.size <= 1_000_000)
          .slice(0, MAX_UPLOAD_FILES_CLIENT);
        const payloads = await Promise.all(
          uploadBatch.map(async (file) => ({
            path: file.webkitRelativePath || file.name,
            content: await file.text(),
          }))
        );
        resp = await apiClient.indexUploadedFiles(effectiveRepoName, payloads, {
          signal: ac.signal,
          jobId,
        });
        effectiveRepoPath = resp.repo_path || effectiveRepoPath;
      } else {
        resp = await apiClient.indexRepository(pathToIndex, {
          includeAllLanguages: true,
          forceReindex: Boolean(targetPath),
          signal: ac.signal,
          jobId,
        });
        effectiveRepoPath = resp.repo_path || pathToIndex;
      }

      await finalizeIndexedRepo(resp, effectiveRepoPath, effectiveRepoName);
      if (targetPath) {
        setStatusNotice(
          `Re-indexed "${effectiveRepoName}" (${resp.extracted_chunks} definitions across ${resp.indexed_files} files).`
        );
      }
    } catch (err: any) {
      if (ac.signal.aborted || err?.name === 'AbortError') {
        setStatusNotice('Indexing cancelled.');
      } else {
        setError(err?.message || 'Failed to index repository. Please verify the folder path.');
      }
    } finally {
      if (indexAbortRef.current === ac) {
        indexAbortRef.current = null;
      }
      setIsIndexing(false);
      setIndexingRepoId(null);
    }
  };

  const handleGitHubIndex = async (
    overrideUrl?: string,
    overrideBranch?: string,
    syncRepoId?: string
  ) => {
    const urlToClone = (overrideUrl ?? githubUrl).trim();
    const branchToClone = (overrideBranch ?? githubBranch).trim() || undefined;
    if (!urlToClone) {
      setError('Please enter a public GitHub repository URL or owner/repo slug.');
      return;
    }

    const ac = new AbortController();
    const jobId = `gh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    activeIndexJobIdRef.current = jobId;
    indexAbortRef.current = ac;
    setIndexProgress({
      job_id: jobId,
      stage: 'cloning',
      message: `Cloning ${urlToClone} from GitHub…`,
      current: 0,
      total: 0,
      percent: 6,
    });
    setIsIndexing(true);
    setIndexingRepoId(syncRepoId ?? null);
    setError(null);
    setStatusNotice(null);
    setSuccessStats(null);

    try {
      const resp = await apiClient.indexGitHubRepo(
        urlToClone,
        branchToClone,
        { signal: ac.signal, jobId }
      );
      const effectiveRepoPath = resp.repo_path || urlToClone;
      const repoLabel = resp.repo_id?.replace('__', '/') || urlToClone;
      await finalizeIndexedRepo(resp, effectiveRepoPath, repoLabel);
      if (resp.repo_id) {
        setGhSyncByRepoId((prev) => {
          const next = { ...prev };
          delete next[resp.repo_id!];
          return next;
        });
      }
      if (overrideUrl) {
        setStatusNotice(`Synced & indexed "${repoLabel}" (${resp.extracted_chunks} definitions).`);
      }
    } catch (err: any) {
      if (ac.signal.aborted || err?.name === 'AbortError') {
        setStatusNotice('GitHub clone & index cancelled.');
      } else {
        setError(
          err?.message ||
            'Failed to clone & index GitHub repository. Ensure git is installed and URL is public.'
        );
      }
    } finally {
      if (indexAbortRef.current === ac) {
        indexAbortRef.current = null;
      }
      setIsIndexing(false);
      setIndexingRepoId(null);
    }
  };

  const handleGitHubDiscoverySearch = async (overrideLang?: string) => {
    const q = ghSearchQuery.trim();
    if (!q) return;
    const lang = overrideLang !== undefined ? overrideLang : ghSearchLanguage;
    setIsSearchingGitHub(true);
    setGhSearchError(null);
    try {
      const resp = await apiClient.searchGitHubRepos(q, {
        ...(lang ? { language: lang } : {}),
        perPage: 6,
      });
      setGhSearchResults(resp.items || []);
    } catch (err: any) {
      setGhSearchResults([]);
      setGhSearchError(err?.message || 'GitHub repository search failed.');
    } finally {
      setIsSearchingGitHub(false);
    }
  };

  const handleCheckGitHubUpdates = async (repo: RepositoryItem) => {
    setGhSyncByRepoId((prev) => ({ ...prev, [repo.id]: 'checking' }));
    setError(null);
    try {
      const status = await apiClient.getRepoGitHubStatus(repo.id);
      setGhSyncByRepoId((prev) => ({ ...prev, [repo.id]: status }));
    } catch (err: any) {
      setGhSyncByRepoId((prev) => {
        const next = { ...prev };
        delete next[repo.id];
        return next;
      });
      setError(err?.message || `Failed to check GitHub updates for "${repo.name}".`);
    }
  };

  const handleOpenRepo = (repo: RepositoryItem) => {
    if (onSelectRepo) {
      onSelectRepo(repo);
    }
    onClose();
  };

  const handleToggleGroupRepo = (repoId: string) => {
    setSelectedGroupRepoIds((prev) =>
      prev.includes(repoId) ? prev.filter((id) => id !== repoId) : [...prev, repoId]
    );
  };

  const handleCreateGroupSubmit = () => {
    const cleanName = groupNameInput.trim();
    if (!cleanName || selectedGroupRepoIds.length < 2) {
      setError('Enter a group name and select at least 2 repositories.');
      return;
    }
    setError(null);
    let created: RepoGroup;
    if (onCreateGroup) {
      created = onCreateGroup(cleanName, selectedGroupRepoIds);
    } else {
      created = createRepoGroupRecord(cleanName, selectedGroupRepoIds);
      const next = [...internalGroups, created];
      setInternalGroups(next);
      saveRepoGroups(next);
    }
    setGroupNameInput('');
    setSelectedGroupRepoIds([]);
    if (onSelectGroup) {
      onSelectGroup(created);
      onClose();
    }
  };

  const handleDeleteGroupClick = (groupId: string) => {
    setConfirmDeleteGroupId(null);
    if (onDeleteGroup) {
      onDeleteGroup(groupId);
    } else {
      const next = internalGroups.filter((g) => g.id !== groupId);
      setInternalGroups(next);
      saveRepoGroups(next);
    }
  };

  const handleOpenGroup = (group: RepoGroup) => {
    if (onSelectGroup) {
      onSelectGroup(group);
    }
    onClose();
  };

  const filteredRepos = repos.filter(
    (r) =>
      r.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.path.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (r.description && r.description.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  return (
    <div
      data-testid="connect-repo-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-repo-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleSafeClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop backdrop-blur-xs p-4 emil-backdrop"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative w-full max-w-2xl rounded-2xl bg-panel border border-strong studio-shadow-popover p-5 sm:p-6 text-ink flex flex-col space-y-4 max-h-[90vh] overflow-hidden focus:outline-none emil-modal"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-subtle">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-canvas border border-subtle flex items-center justify-center text-accent shrink-0">
              <GitBranch size={19} weight="duotone" />
            </div>
            <div className="min-w-0">
              <h3
                id="connect-repo-modal-title"
                className="text-base font-semibold text-ink font-sans"
              >
                Repositories
              </h3>
              <p className="text-xs text-ink-muted truncate">
                Open indexed repositories, group related repos, or index a local or GitHub codebase
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="close-connect-repo-modal-btn"
            disabled={isIndexing}
            onClick={handleSafeClose}
            aria-label="Close repository modal"
            title={isIndexing ? 'Cancel indexing before closing' : 'Close repository modal'}
            className="text-ink-muted hover:text-ink transition-colors w-8 h-8 flex items-center justify-center rounded-lg hover:bg-elevated cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        {/* Navigation Tabs (wraps cleanly on narrow screens) */}
        <div
          role="tablist"
          aria-label="Repository modal views"
          className="flex flex-wrap items-center gap-1.5 border-b border-subtle pb-2.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'existing'}
            data-testid="tab-existing-repos"
            onClick={() => {
              setActiveTab('existing');
              setError(null);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press ${
              activeTab === 'existing'
                ? 'bg-accent-solid text-on-solid'
                : 'text-ink-muted hover:text-ink hover:bg-elevated'
            }`}
          >
            <FolderSimple size={14} weight={activeTab === 'existing' ? 'duotone' : 'regular'} />
            <span>Existing Repositories</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums ${
                activeTab === 'existing'
                  ? 'bg-black/20 text-on-solid'
                  : 'bg-elevated text-ink-muted'
              }`}
            >
              {repos.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'groups'}
            data-testid="tab-repo-groups"
            onClick={() => {
              setActiveTab('groups');
              setError(null);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press ${
              activeTab === 'groups'
                ? 'bg-accent-solid text-on-solid'
                : 'text-ink-muted hover:text-ink hover:bg-elevated'
            }`}
          >
            <Stack size={14} weight={activeTab === 'groups' ? 'duotone' : 'regular'} />
            <span>Repo Groups</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums ${
                activeTab === 'groups'
                  ? 'bg-black/20 text-on-solid'
                  : 'bg-elevated text-ink-muted'
              }`}
            >
              {effectiveGroups.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'add'}
            data-testid="tab-add-repo"
            onClick={() => {
              setActiveTab('add');
              setError(null);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press ${
              activeTab === 'add'
                ? 'bg-accent-solid text-on-solid'
                : 'text-ink-muted hover:text-ink hover:bg-elevated'
            }`}
          >
            <Plus size={14} weight="bold" />
            <span>Add New Repository</span>
          </button>
        </div>

        {/* Shared Active Indexing Banner (visible across Existing, Groups & Add tabs) */}
        {isIndexing && (() => {
          const pct = Math.min(100, Math.max(4, indexProgress?.percent ?? 6));
          const stageMsg =
            indexProgress?.message || 'Scanning directory and indexing code definitions locally…';
          return (
            <div
              data-testid="indexing-progress-banner"
              role="status"
              aria-live="polite"
              className="p-3 rounded-xl bg-accent-tint border border-accent-border space-y-2 text-xs text-accent shrink-0"
            >
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <CircleNotch size={15} weight="bold" className="animate-spin shrink-0" />
                  <span className="truncate font-medium">{stageMsg}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    data-testid="indexing-progress-percent"
                    className="font-mono text-[11px] font-semibold tabular-nums"
                  >
                    {pct}%
                  </span>
                  {indexingElapsedSec > 0 && (
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      {indexingElapsedSec}s
                    </span>
                  )}
                  <button
                    type="button"
                    data-testid="cancel-index-btn"
                    onClick={handleCancelIndexing}
                    className="px-2.5 py-1 rounded-md bg-panel hover:bg-elevated border border-subtle text-ink-secondary hover:text-ink text-[11px] font-medium cursor-pointer emil-press"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              <div
                role="progressbar"
                aria-label="Repository indexing progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                className="w-full h-1.5 rounded-full bg-canvas border border-subtle overflow-hidden"
              >
                <div
                  data-testid="indexing-progress-bar-fill"
                  className="w-full h-full bg-accent-solid origin-left transition-transform duration-200 ease-linear"
                  style={{ transform: `scaleX(${pct / 100})` }}
                />
              </div>
            </div>
          );
        })()}

        {/* Tab 1: Existing Repositories */}
        {activeTab === 'existing' && (
          <div className="flex-1 flex flex-col space-y-3 overflow-hidden min-h-[280px]">
            <div className="relative">
              <MagnifyingGlass
                size={14}
                weight="regular"
                className="text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                data-testid="search-repos-input"
                data-autofocus="true"
                aria-label="Filter repositories by name or path"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter repositories by name or path..."
                className="w-full bg-canvas border border-subtle rounded-lg pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
              />
            </div>

            {error && (
              <div
                data-testid="existing-repos-error-banner"
                className="p-2.5 rounded-lg bg-danger-tint border border-danger-border flex items-center gap-2 text-xs text-danger"
              >
                <WarningCircle size={15} weight="duotone" className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {statusNotice && !error && (
              <div
                data-testid="existing-repos-status-banner"
                className="p-2.5 rounded-lg bg-ok-tint border border-ok-border flex items-center gap-2 text-xs text-ok"
              >
                <CheckCircle size={15} weight="duotone" className="shrink-0" />
                <span>{statusNotice}</span>
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {isLoadingRepos ? (
                <div className="flex items-center justify-center py-12 text-ink-muted gap-2 text-xs">
                  <CircleNotch size={16} weight="bold" className="animate-spin text-accent" />
                  <span>Loading indexed repositories...</span>
                </div>
              ) : reposOffline ? (
                <div
                  data-testid="modal-backend-offline"
                  className="text-center py-8 px-4 bg-warn-tint rounded-xl border border-warn-border text-ink text-xs space-y-3"
                >
                  <WarningCircle size={28} weight="duotone" className="text-warn mx-auto" />
                  <div className="space-y-1">
                    <p className="font-semibold text-warn">Local Backend Server Offline</p>
                    <p className="text-ink-secondary">
                      Start the FastAPI server on <code className="font-mono text-accent">localhost:8000</code> to list and index repositories:
                    </p>
                  </div>
                  <pre className="inline-block px-3 py-1.5 rounded bg-canvas border border-subtle font-mono text-[11px] text-accent select-all">
                    uvicorn app.main:app --app-dir backend --port 8000
                  </pre>
                  <div>
                    <button
                      type="button"
                      onClick={() => setRetryReposTick((t) => t + 1)}
                      className="px-3.5 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid font-medium text-xs transition-colors cursor-pointer"
                    >
                      Retry Connection
                    </button>
                  </div>
                </div>
              ) : filteredRepos.length === 0 ? (
                <div className="text-center py-10 bg-canvas rounded-xl border border-subtle text-ink-muted text-xs">
                  <FolderOpen size={30} weight="duotone" className="text-ink-muted/70 mx-auto mb-2" />
                  <p>No matching repositories found.</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('add')}
                    className="mt-3 text-accent hover:text-accent-strong font-medium underline cursor-pointer"
                  >
                    Index a new repository now
                  </button>
                </div>
              ) : (
                filteredRepos.map((repo) => {
                  const isActive = activeRepoId === repo.id || activeRepoId === repo.path;
                  const isThisIndexing = isIndexing && indexingRepoId === repo.path;

                  return (
                    <div
                      key={repo.id}
                      data-testid={`repo-card-${repo.id}`}
                      className={`p-3.5 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isActive
                          ? 'bg-accent-tint/50 border-accent-border'
                          : 'bg-canvas border-subtle hover:border-strong'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                            isActive
                              ? 'bg-accent-tint border-accent-border text-accent'
                              : 'bg-panel border-subtle text-ink-muted'
                          }`}
                        >
                          <FolderOpen size={17} weight={isActive ? 'duotone' : 'regular'} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-xs text-ink truncate">
                              {repo.name}
                            </span>
                            {isActive && (
                              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-ok-tint text-ok border border-ok-border">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-ink-muted truncate mt-0.5">
                            {repo.path}
                          </p>
                          {repo.description && (
                            <p className="text-[11px] text-ink-secondary mt-1 line-clamp-1">
                              {repo.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[10px] text-ink-muted font-mono tabular-nums">
                            <span className="flex items-center gap-1">
                              <FileCode size={12} weight="regular" />
                              <span>
                                {repo.chunksCount ?? repo.chunks_count ?? 0} definitions
                                <span className="sr-only"> ({repo.chunksCount ?? repo.chunks_count ?? 0} AST chunks)</span>
                              </span>
                            </span>
                            {(repo.filesCount ?? repo.files_count) !== undefined && (
                              <span>• {repo.filesCount ?? repo.files_count} files</span>
                            )}
                            {repo.github_meta && (
                              <>
                                {repo.github_meta.stars > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-warn">
                                    <Star size={11} weight="fill" />
                                    <span>{repo.github_meta.stars.toLocaleString()}</span>
                                  </span>
                                )}
                                {repo.github_meta.language && (
                                  <span>• {repo.github_meta.language}</span>
                                )}
                                {repo.github_meta.indexed_commit_sha && (
                                  <span title={`Indexed commit ${repo.github_meta.indexed_commit_sha}`}>
                                    • @{repo.github_meta.indexed_commit_sha.slice(0, 7)}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
                        {repo.github_meta && (() => {
                          const syncState = ghSyncByRepoId[repo.id];
                          if (syncState === 'checking') {
                            return (
                              <span className="px-2 py-1.5 rounded-lg bg-panel border border-subtle text-[11px] font-mono text-ink-muted inline-flex items-center gap-1">
                                <CircleNotch size={12} weight="bold" className="animate-spin text-accent" />
                                <span>Checking…</span>
                              </span>
                            );
                          }
                          if (syncState && syncState.is_outdated) {
                            return (
                              <button
                                type="button"
                                data-testid={`sync-github-repo-btn-${repo.id}`}
                                disabled={isIndexing}
                                onClick={() =>
                                  void handleGitHubIndex(
                                    repo.github_meta!.html_url,
                                    repo.github_meta!.default_branch,
                                    repo.id
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-warn-tint hover:bg-warn-solid text-warn hover:text-on-solid border border-warn-border text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 emil-press"
                                title={`Upstream HEAD ${syncState.latest_sha?.slice(0, 7)} has new commits. Click to re-clone & sync.`}
                              >
                                {isThisIndexing ? (
                                  <CircleNotch size={13} weight="bold" className="animate-spin" />
                                ) : (
                                  <ArrowsClockwise size={13} weight="bold" />
                                )}
                                <span>Sync</span>
                              </button>
                            );
                          }
                          if (syncState && !syncState.is_outdated) {
                            return (
                              <span
                                data-testid={`github-up-to-date-${repo.id}`}
                                className="px-2 py-1 rounded-lg bg-ok-tint border border-ok-border text-ok text-[11px] font-mono inline-flex items-center gap-1"
                              >
                                <Check size={11} weight="bold" />
                                <span>Up to date</span>
                              </span>
                            );
                          }
                          return (
                            <button
                              type="button"
                              data-testid={`check-github-updates-btn-${repo.id}`}
                              disabled={isIndexing}
                              onClick={() => void handleCheckGitHubUpdates(repo)}
                              className="px-2 py-1.5 rounded-lg bg-panel hover:bg-elevated border border-subtle text-ink-secondary hover:text-ink text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                              title="Check GitHub API for newer upstream commits"
                            >
                              <GitBranch size={12} weight="regular" />
                              <span>Check Updates</span>
                            </button>
                          );
                        })()}
                        {confirmDeleteRepoId === repo.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              data-testid={`confirm-delete-repo-btn-${repo.id}`}
                              onClick={() => handleDeleteRepoClick(repo)}
                              disabled={deletingRepoId === repo.id}
                              className="px-2.5 py-1.5 rounded-lg bg-danger-solid hover:bg-danger-solid-hover text-on-solid text-xs font-medium cursor-pointer disabled:opacity-50"
                            >
                              {deletingRepoId === repo.id ? 'Removing...' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRepoId(null)}
                              aria-label="Cancel repository deletion"
                              className="w-7 h-7 rounded-lg bg-panel hover:bg-elevated border border-subtle text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer"
                            >
                              <X size={13} weight="bold" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            data-testid={`delete-repo-btn-${repo.id}`}
                            onClick={() => setConfirmDeleteRepoId(repo.id)}
                            disabled={isIndexing || deletingRepoId === repo.id}
                            aria-label={`Delete repository ${repo.name}`}
                            title="Remove repository from index (external local folders are never deleted from disk)"
                            className="w-8 h-8 rounded-lg bg-panel hover:bg-danger-tint border border-subtle hover:border-danger-border text-ink-muted hover:text-danger flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            <Trash size={14} weight="regular" />
                          </button>
                        )}

                        <button
                          type="button"
                          data-testid={`reindex-repo-btn-${repo.id}`}
                          onClick={() => handleIndex(repo.path)}
                          disabled={isIndexing || deletingRepoId === repo.id}
                          className="px-2.5 py-1.5 rounded-lg bg-panel hover:bg-elevated text-ink-secondary hover:text-ink text-xs font-medium transition-colors border border-subtle hover:border-strong flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 emil-press"
                          title="Re-scan and update code index"
                        >
                          {isThisIndexing ? (
                            <CircleNotch size={13} weight="bold" className="animate-spin text-warn" />
                          ) : (
                            <ArrowsClockwise size={13} weight="regular" />
                          )}
                          <span>Re-index</span>
                        </button>

                        {isActive && onDisconnectRepo && (
                          <button
                            type="button"
                            data-testid={`disconnect-repo-btn-${repo.id}`}
                            onClick={() => {
                              onDisconnectRepo();
                              onClose();
                            }}
                            disabled={isIndexing}
                            className="px-2.5 py-1.5 rounded-lg bg-panel hover:bg-danger-tint text-ink-secondary hover:text-danger border border-subtle hover:border-danger-border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 emil-press"
                            title="Disconnect active repository"
                          >
                            Disconnect
                          </button>
                        )}

                        <button
                          type="button"
                          data-testid={`open-repo-btn-${repo.id}`}
                          disabled={isIndexing}
                          onClick={() => handleOpenRepo(repo)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed emil-press ${
                            isActive
                              ? 'bg-panel hover:bg-elevated text-accent border border-accent-border'
                              : 'bg-accent-solid hover:bg-accent-solid-hover text-on-solid'
                          }`}
                        >
                          <Play size={12} weight="fill" />
                          <span>{isActive ? 'Currently Open' : 'Open & Query'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Tab 2: Multi-Repository Groups */}
        {activeTab === 'groups' && (
          <div
            data-testid="repo-groups-panel"
            className="flex-1 flex flex-col space-y-4 overflow-y-auto pr-1 min-h-[280px]"
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-ink-muted uppercase tracking-wider">
                  Saved Repository Groups ({effectiveGroups.length})
                </span>
                <div className="flex items-center gap-2">
                  {activeGroupId && onExitGroup && (
                    <button
                      type="button"
                      data-testid="exit-group-btn"
                      disabled={isIndexing}
                      onClick={() => {
                        onExitGroup();
                        onClose();
                      }}
                      className="px-2.5 py-1 rounded-md bg-panel hover:bg-elevated border border-subtle text-[11px] font-medium text-ink-secondary hover:text-ink cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      Exit Active Group
                    </button>
                  )}
                  <span className="text-[11px] text-ink-muted">
                    Group related repos for focused multi-repo search
                  </span>
                </div>
              </div>

              {effectiveGroups.length === 0 ? (
                <div className="p-4 rounded-xl bg-canvas border border-subtle text-xs text-ink-muted">
                  No repository groups yet. Combine 2 or more indexed repositories below to search across them together without noise from unrelated codebases.
                </div>
              ) : (
                <div className="space-y-2">
                  {effectiveGroups.map((group) => {
                    const isGroupActive = activeGroupId === group.id;
                    const isConfirmingDelete = confirmDeleteGroupId === group.id;
                    const memberRepos = group.repoIds
                      .map((id) => repos.find((r) => r.id === id))
                      .filter(Boolean) as RepositoryItem[];
                    const totalChunks = memberRepos.reduce(
                      (sum, r) => sum + (r.chunksCount ?? r.chunks_count ?? 0),
                      0
                    );

                    return (
                      <div
                        key={group.id}
                        data-testid={`repo-group-card-${group.id}`}
                        className={`p-3 rounded-xl border transition-colors flex flex-wrap items-center justify-between gap-3 ${
                          isGroupActive
                            ? 'bg-accent-tint/50 border-accent-border'
                            : 'bg-canvas border-subtle hover:border-strong'
                        }`}
                      >
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex items-center gap-2">
                            <Stack size={14} weight="duotone" className="text-accent shrink-0" />
                            <span className="font-semibold text-xs text-ink truncate">
                              {group.name}
                            </span>
                            {isGroupActive && (
                              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-ok-tint text-ok border border-ok-border">
                                Active Group
                              </span>
                            )}
                            <span className="text-[10px] font-mono text-ink-muted tabular-nums">
                              {group.repoIds.length} repos · {totalChunks} defs
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {group.repoIds.map((rid) => {
                              const found = repos.find((r) => r.id === rid);
                              return (
                                <span
                                  key={rid}
                                  className="px-1.5 py-0.5 rounded bg-panel border border-subtle font-mono text-[10px] text-accent"
                                >
                                  {found?.name || rid}
                                </span>
                              );
                            })}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid={`open-group-btn-${group.id}`}
                            disabled={isIndexing}
                            onClick={() => handleOpenGroup(group)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed emil-press ${
                              isGroupActive
                                ? 'bg-panel hover:bg-elevated text-accent border border-accent-border'
                                : 'bg-accent-solid hover:bg-accent-solid-hover text-on-solid'
                            }`}
                          >
                            <Play size={12} weight="fill" />
                            <span>{isGroupActive ? 'Active' : 'Open Group'}</span>
                          </button>

                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                data-testid={`confirm-delete-group-btn-${group.id}`}
                                onClick={() => handleDeleteGroupClick(group.id)}
                                className="px-2 py-1.5 rounded-lg bg-danger-solid hover:bg-danger-solid-hover text-on-solid text-xs font-medium cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteGroupId(null)}
                                aria-label="Cancel delete group"
                                className="w-7 h-7 rounded-lg bg-panel hover:bg-elevated border border-subtle text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer"
                              >
                                <X size={13} weight="bold" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              data-testid={`delete-group-btn-${group.id}`}
                              onClick={() => setConfirmDeleteGroupId(group.id)}
                              aria-label={`Delete group ${group.name}`}
                              className="w-8 h-8 rounded-lg bg-panel hover:bg-danger-tint border border-subtle hover:border-danger-border text-ink-muted hover:text-danger flex items-center justify-center transition-colors cursor-pointer"
                              title="Delete group"
                            >
                              <Trash size={14} weight="regular" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Create New Group Builder */}
            <div className="p-3.5 rounded-xl bg-canvas border border-subtle space-y-3">
              <div className="flex items-center justify-between">
                <label htmlFor="group-name-input" className="text-xs font-semibold text-ink">
                  Create New Group
                </label>
                <span className="text-[11px] font-mono text-ink-muted tabular-nums">
                  {selectedGroupRepoIds.length} selected (min 2)
                </span>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleCreateGroupSubmit();
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  id="group-name-input"
                  type="text"
                  data-testid="group-name-input"
                  aria-label="Repository group name"
                  value={groupNameInput}
                  onChange={(e) => setGroupNameInput(e.target.value)}
                  placeholder="Group name (e.g. Full-Stack App, HTTP Clients)"
                  className="flex-1 bg-panel border border-strong rounded-lg px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                />
                <button
                  type="submit"
                  data-testid="create-group-btn"
                  disabled={!groupNameInput.trim() || selectedGroupRepoIds.length < 2}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 shrink-0 transition-colors ${
                    !groupNameInput.trim() || selectedGroupRepoIds.length < 2
                      ? 'bg-elevated text-ink-muted opacity-60 cursor-not-allowed'
                      : 'bg-accent-solid hover:bg-accent-solid-hover text-on-solid cursor-pointer emil-press'
                  }`}
                >
                  <Plus size={14} weight="bold" />
                  <span>Create &amp; Open Group</span>
                </button>
              </form>

              {repos.length < 2 ? (
                <p className="text-[11px] text-warn">
                  Index at least 2 repositories first (in &ldquo;Add New Repository&rdquo;) to build a multi-repo group.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
                  {repos.map((repo) => {
                    const checked = selectedGroupRepoIds.includes(repo.id);
                    return (
                      <button
                        key={repo.id}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        data-testid={`group-repo-checkbox-${repo.id}`}
                        onClick={() => handleToggleGroupRepo(repo.id)}
                        className={`p-2 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          checked
                            ? 'bg-accent-tint border-accent-border text-accent'
                            : 'bg-panel border-subtle hover:border-strong text-ink-secondary'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{repo.name}</div>
                          <div className="text-[10px] font-mono text-ink-muted tabular-nums">
                            {repo.chunksCount ?? repo.chunks_count ?? 0} defs
                          </div>
                        </div>
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-accent-solid border-accent-solid text-on-solid'
                              : 'border-strong bg-canvas'
                          }`}
                        >
                          {checked && <Check size={11} weight="bold" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-lg bg-danger-tint border border-danger-border flex items-center gap-2 text-xs text-danger">
                  <WarningCircle size={15} weight="duotone" className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 3: Add New Repository */}
        {activeTab === 'add' && (
          <div className="flex-1 flex flex-col space-y-4 overflow-y-auto pr-1">
            <div
              data-testid="add-source-mode-toggle"
              className="flex items-center gap-1 p-1 rounded-lg bg-canvas border border-subtle self-start"
            >
              <button
                type="button"
                data-testid="source-mode-local-btn"
                onClick={() => {
                  setAddSourceMode('local');
                  setError(null);
                }}
                className={`px-3 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  addSourceMode === 'local'
                    ? 'bg-accent-tint text-accent border border-accent-border'
                    : 'text-ink-muted hover:text-ink border border-transparent'
                }`}
              >
                <FolderSimple size={14} weight={addSourceMode === 'local' ? 'duotone' : 'regular'} />
                <span>Local Path / Folder</span>
              </button>
              <button
                type="button"
                data-testid="source-mode-github-btn"
                onClick={() => {
                  setAddSourceMode('github');
                  setError(null);
                }}
                className={`px-3 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  addSourceMode === 'github'
                    ? 'bg-accent-tint text-accent border border-accent-border'
                    : 'text-ink-muted hover:text-ink border border-transparent'
                }`}
              >
                <GitBranch size={14} weight={addSourceMode === 'github' ? 'duotone' : 'regular'} />
                <span>Clone GitHub URL</span>
              </button>
            </div>

            {addSourceMode === 'github' ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleGitHubIndex();
                }}
                className="space-y-3"
                data-testid="github-clone-panel"
              >
                <div className="space-y-2">
                  <label htmlFor="github-url-input" className="text-xs font-medium text-ink-secondary block">
                    Public GitHub URL or <code className="font-mono text-accent">owner/repo</code>:
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="github-url-input"
                      type="text"
                      data-testid="github-url-input"
                      value={githubUrl}
                      onChange={(e) => setGithubUrl(e.target.value)}
                      placeholder="https://github.com/psf/requests or psf/requests"
                      disabled={isIndexing}
                      className="flex-1 bg-canvas border border-strong rounded-lg px-3 py-2 text-xs font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent disabled:opacity-50"
                    />
                    <input
                      id="github-branch-input"
                      type="text"
                      data-testid="github-branch-input"
                      aria-label="Git branch or tag (optional)"
                      value={githubBranch}
                      onChange={(e) => setGithubBranch(e.target.value)}
                      placeholder="Branch/tag (optional)"
                      disabled={isIndexing}
                      className="sm:w-40 bg-canvas border border-strong rounded-lg px-3 py-2 text-xs font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent disabled:opacity-50"
                    />
                    <button
                      type="submit"
                      data-testid="trigger-github-index-btn"
                      disabled={isIndexing || !githubUrl.trim()}
                      className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 shrink-0 ${
                        isIndexing || !githubUrl.trim()
                          ? 'bg-elevated text-ink-muted opacity-60 cursor-not-allowed'
                          : 'bg-accent-solid hover:bg-accent-solid-hover text-on-solid cursor-pointer'
                      }`}
                    >
                      {isIndexing ? (
                        <>
                          <CircleNotch size={14} weight="bold" className="animate-spin" />
                          <span>Cloning...</span>
                        </>
                      ) : (
                        <>
                          <GitBranch size={14} weight="duotone" />
                          <span>Clone &amp; Index</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                  <span>Quick OSS examples:</span>
                  {['psf/requests', 'pallets/click', 'encode/httpx'].map((slug) => (
                    <button
                      key={slug}
                      type="button"
                      onClick={() => setGithubUrl(slug)}
                      className="px-2 py-0.5 rounded bg-canvas border border-subtle hover:border-accent-border text-accent font-mono cursor-pointer transition-colors"
                    >
                      {slug}
                    </button>
                  ))}
                </div>

                <p className="text-[11px] text-ink-muted leading-relaxed">
                  Performs a shallow <code className="font-mono text-ink-secondary">git clone --depth 1</code> into your local workspace, enriches repository metadata via the public GitHub REST API, and indexes source files locally.
                </p>

                {/* Live Public GitHub Repository Discovery */}
                <div
                  data-testid="github-discovery-section"
                  className="pt-3 border-t border-subtle space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">
                      Discover Public GitHub Repositories
                    </span>
                    <div className="flex items-center gap-1 flex-wrap">
                      {[
                        { label: 'All', value: '' },
                        { label: 'Python', value: 'python' },
                        { label: 'TypeScript', value: 'typescript' },
                        { label: 'Go', value: 'go' },
                        { label: 'Rust', value: 'rust' },
                      ].map((lang) => (
                        <button
                          key={lang.label}
                          type="button"
                          data-testid={`gh-lang-filter-${lang.value || 'all'}`}
                          onClick={() => {
                            setGhSearchLanguage(lang.value);
                            if (ghSearchQuery.trim()) {
                              void handleGitHubDiscoverySearch(lang.value);
                            }
                          }}
                          className={`px-2 py-0.5 rounded text-[10.5px] font-mono border transition-colors cursor-pointer ${
                            ghSearchLanguage === lang.value
                              ? 'bg-accent-tint text-accent border-accent-border font-semibold'
                              : 'bg-canvas text-ink-muted border-subtle hover:text-ink'
                          }`}
                        >
                          {lang.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <MagnifyingGlass
                        size={13}
                        weight="regular"
                        className="text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      />
                      <input
                        type="text"
                        data-testid="github-search-input"
                        aria-label="Search public GitHub repositories"
                        value={ghSearchQuery}
                        onChange={(e) => setGhSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleGitHubDiscoverySearch();
                          }
                        }}
                        placeholder="Search GitHub (e.g. python http client, go router)..."
                        disabled={isIndexing}
                        className="w-full bg-canvas border border-subtle rounded-lg pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                      />
                    </div>
                    <button
                      type="button"
                      data-testid="github-search-btn"
                      disabled={isSearchingGitHub || !ghSearchQuery.trim() || isIndexing}
                      onClick={() => void handleGitHubDiscoverySearch()}
                      className="px-3 py-1.5 rounded-lg bg-panel hover:bg-elevated border border-strong text-xs font-medium text-ink cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 inline-flex items-center gap-1.5"
                    >
                      {isSearchingGitHub ? (
                        <CircleNotch size={13} weight="bold" className="animate-spin text-accent" />
                      ) : (
                        <MagnifyingGlass size={13} weight="regular" />
                      )}
                      <span>Search GitHub</span>
                    </button>
                  </div>

                  {ghSearchError && (
                    <div
                      data-testid="github-search-error"
                      className="p-2 rounded-lg bg-danger-tint border border-danger-border text-[11px] text-danger"
                    >
                      {ghSearchError}
                    </div>
                  )}

                  {ghSearchResults.length > 0 && (
                    <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                      {ghSearchResults.map((item) => {
                        const sizeMb = (item.size_kb ?? 0) / 1024;
                        const isLarge = sizeMb > 50;
                        return (
                          <div
                            key={item.full_name}
                            data-testid={`github-result-${item.full_name}`}
                            className="p-2.5 rounded-lg bg-canvas border border-subtle hover:border-strong flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <a
                                  href={item.html_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-xs font-mono font-semibold text-accent hover:underline inline-flex items-center gap-1"
                                >
                                  <span>{item.full_name}</span>
                                  <ArrowSquareOut size={11} weight="bold" />
                                </a>
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-warn tabular-nums">
                                  <Star size={11} weight="fill" />
                                  <span>{item.stars.toLocaleString()}</span>
                                </span>
                                {item.language && (
                                  <span className="px-1.5 py-0.5 rounded bg-panel border border-subtle text-[10px] font-mono text-ink-secondary">
                                    {item.language}
                                  </span>
                                )}
                                {item.license && (
                                  <span className="text-[10px] font-mono text-ink-muted">
                                    {item.license}
                                  </span>
                                )}
                                {sizeMb > 0 && (
                                  <span
                                    className={`text-[10px] font-mono tabular-nums ${
                                      isLarge
                                        ? 'px-1.5 py-0.5 rounded bg-warn-tint text-warn border border-warn-border'
                                        : 'text-ink-muted'
                                    }`}
                                    title={
                                      isLarge
                                        ? 'Large repository (>50 MB) — cloning and indexing may take longer'
                                        : 'Approximate GitHub repository size'
                                    }
                                  >
                                    {sizeMb >= 1 ? `${sizeMb.toFixed(1)} MB` : `${item.size_kb} KB`}
                                    {isLarge ? ' · Large' : ''}
                                  </span>
                                )}
                              </div>
                              {item.description && (
                                <p className="text-[11px] text-ink-secondary line-clamp-1">
                                  {item.description}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              data-testid={`clone-github-result-${item.full_name}`}
                              disabled={isIndexing}
                              onClick={() => {
                                setGithubUrl(item.html_url);
                                setGithubBranch(item.default_branch || '');
                                void handleGitHubIndex(item.html_url, item.default_branch);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-[11px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              <GitBranch size={12} weight="duotone" />
                              <span>Clone &amp; Index</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </form>
            ) : (
              <>
                <input
                  type="file"
                  ref={folderInputRef}
                  // @ts-ignore
                  webkitdirectory=""
                  directory=""
                  multiple
                  onChange={handleFolderPicked}
                  className="hidden"
                  data-testid="native-folder-input"
                />

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleIndex();
                  }}
                  className="space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <label htmlFor="repo-path-input" className="text-xs font-medium text-ink-secondary">
                      Local Repository Path:
                    </label>
                    <button
                      type="button"
                      data-testid="browse-folder-btn"
                      onClick={() => folderInputRef.current?.click()}
                      className="text-xs text-accent hover:text-accent-strong flex items-center gap-1 cursor-pointer hover:underline"
                      title="Open system folder picker to choose a repository directory"
                    >
                      <UploadSimple size={14} weight="regular" />
                      <span>Browse Folder...</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-ink-muted">
                    Paste a local path for unlimited repo size, or use <span className="text-ink-secondary">Browse Folder</span> to upload up to 500 files (≤ 512 KB each).
                  </p>

                  <div className="flex items-center gap-2">
                    <input
                      id="repo-path-input"
                      type="text"
                      data-testid="repo-path-input"
                      value={repoPath}
                      onChange={(e) => {
                        setRepoPath(e.target.value);
                        setPickedFolderInfo(null);
                        setPickedPythonFiles([]);
                      }}
                      placeholder="e.g. C:/repos/my-project or /path/to/repo"
                      disabled={isIndexing}
                      className="flex-1 bg-canvas border border-strong rounded-lg px-3 py-2 text-xs font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent disabled:opacity-50"
                    />
                    <button
                      type="submit"
                      data-testid="trigger-index-btn"
                      disabled={
                        isIndexing ||
                        !repoPath.trim() ||
                        Boolean(
                          pickedFolderInfo &&
                            pickedFolderInfo.name === repoPath.trim() &&
                            pickedFolderInfo.pyCount === 0
                        )
                      }
                      className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 shrink-0 ${
                        isIndexing ||
                        !repoPath.trim() ||
                        Boolean(
                          pickedFolderInfo &&
                            pickedFolderInfo.name === repoPath.trim() &&
                            pickedFolderInfo.pyCount === 0
                        )
                          ? 'bg-elevated text-ink-muted opacity-60 cursor-not-allowed'
                          : 'bg-accent-solid hover:bg-accent-solid-hover text-on-solid cursor-pointer'
                      }`}
                    >
                      {isIndexing ? (
                        <>
                          <CircleNotch size={14} weight="bold" className="animate-spin" />
                          <span>Parsing...</span>
                        </>
                      ) : (
                        <>
                          <FolderPlus size={14} weight="duotone" />
                          <span>Index Repo</span>
                        </>
                      )}
                    </button>
                  </div>

                  {pickedFolderInfo && (
                    <div
                      data-testid="picked-folder-banner"
                      className={`text-[11px] rounded-md px-2.5 py-1.5 flex items-center gap-1.5 border ${
                        pickedFolderInfo.pyCount === 0
                          ? 'text-warn bg-warn-tint border-warn-border'
                          : 'text-accent bg-accent-tint border-accent-border'
                      }`}
                    >
                      {pickedFolderInfo.pyCount === 0 ? (
                        <WarningCircle size={14} weight="duotone" className="shrink-0" />
                      ) : (
                        <CheckCircle size={14} weight="duotone" className="shrink-0" />
                      )}
                      <span>
                        {pickedFolderInfo.pyCount === 0 ? (
                          <>
                            Selected <strong className="font-mono text-ink">{pickedFolderInfo.name}</strong> ({pickedFolderInfo.fileCount} files), but no supported source or documentation files were found.
                          </>
                        ) : (
                          <>
                            Selected folder: <strong className="font-mono text-ink">{pickedFolderInfo.name}</strong> ({pickedFolderInfo.pyCount} source/doc files ready to upload &amp; index locally
                            {pickedFolderInfo.exceedsMaxFiles
                              ? `; only the first ${MAX_UPLOAD_FILES_CLIENT} files will be uploaded`
                              : ''}
                            {pickedFolderInfo.oversizedCount
                              ? `; ${pickedFolderInfo.oversizedCount} large file(s) >512 KB`
                              : ''}
                            ).
                          </>
                        )}
                      </span>
                    </div>
                  )}
                </form>

                <div className="space-y-2 pt-1">
                  <span className="text-[11px] font-medium text-ink-muted uppercase tracking-wider">
                    Discovered in Workspace
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      data-testid="preset-requests-btn"
                      onClick={() => {
                        setRepoPath('fixtures/requests');
                        setPickedFolderInfo(null);
                      }}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        repoPath === 'fixtures/requests'
                          ? 'bg-accent-tint border-accent-border text-ink'
                          : 'bg-canvas border-subtle hover:border-strong text-ink-secondary'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-xs text-accent">psf/requests</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-panel border border-subtle text-ink-muted font-mono">
                          fixtures/requests
                        </span>
                      </div>
                      <p className="text-[11px] text-ink-muted">
                        Production HTTP client repository with 17 Python modules and 284 code definitions.
                      </p>
                    </button>

                    <button
                      type="button"
                      data-testid="preset-sample-btn"
                      onClick={() => {
                        setRepoPath('backend/sample_codebase');
                        setPickedFolderInfo(null);
                      }}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        repoPath === 'backend/sample_codebase'
                          ? 'bg-accent-tint border-accent-border text-ink'
                          : 'bg-canvas border-subtle hover:border-strong text-ink-secondary'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-semibold text-xs text-ok">sample_codebase</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-panel border border-subtle text-ink-muted font-mono">
                          backend/sample
                        </span>
                      </div>
                      <p className="text-[11px] text-ink-muted">
                        FastAPI microservice sample codebase with math utilities and decorators.
                      </p>
                    </button>
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="p-3 rounded-xl bg-danger-tint border border-danger-border flex items-center gap-2.5 text-xs text-danger">
                <WarningCircle size={16} weight="duotone" className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {statusNotice && !isIndexing && !error && !successStats && (
              <div className="p-3 rounded-xl bg-canvas border border-subtle flex items-center gap-2 text-xs text-ink-secondary">
                <span>{statusNotice}</span>
              </div>
            )}

            {successStats && (
              <div
                data-testid="index-success-stats"
                className="p-3.5 rounded-xl bg-ok-tint border border-ok-border flex flex-col space-y-2 text-xs text-ok emil-success-pop"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-ok">
                    <CheckCircle size={16} weight="duotone" />
                    <span>Repository Successfully Indexed &amp; Ready for Queries!</span>
                  </div>
                  <button
                    type="button"
                    data-testid="open-indexed-workspace-btn"
                    onClick={onClose}
                    className="px-2.5 py-1 rounded-md bg-ok-solid hover:bg-ok-solid-hover text-on-solid text-[11px] font-medium cursor-pointer shrink-0 emil-press"
                  >
                    Open Workspace
                  </button>
                </div>
                <div className="text-[11px] text-ink-secondary pl-5.5 space-y-0.5 font-mono tabular-nums">
                  <p>• Repository: {successStats.repoName}</p>
                  <p>• Scanned Files: {successStats.files}</p>
                  <p>• Code Definitions Indexed: {successStats.chunks}</p>
                  <p>• Ingestion Latency: {successStats.time.toFixed(2)}s</p>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="pt-3 flex justify-between items-center border-t border-subtle text-xs">
          <span className="text-[11px] text-ink-muted font-mono tabular-nums">
            {repos.length} {repos.length === 1 ? 'repository' : 'repositories'}
          </span>
          <button
            type="button"
            disabled={isIndexing}
            onClick={handleSafeClose}
            className="px-4 py-1.5 rounded-lg bg-elevated hover:bg-strong/40 text-ink border border-subtle transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
