import React, { useState, useEffect, useRef } from 'react';
import {
  FolderCode,
  FolderGit2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  Sparkles,
  Plus,
  Search,
  Database,
  RefreshCw,
  Play,
  FileCode,
  FolderUp,
  FolderPlus,
  Layers,
  Trash2,
  Check,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { RepoGroup, RepositoryItem } from '../../types';
import {
  createRepoGroupRecord,
  loadRepoGroups,
  saveRepoGroups,
} from '../../utils/repoGroups';

const SUPPORTED_UPLOAD_EXTENSIONS = new Set([
  '.py',
  '.pyi',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.go',
  '.rs',
  '.java',
  '.md',
  '.yml',
  '.yaml',
  '.toml',
  '.json',
  '.sql',
  '.sh',
]);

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
  onIndexed?: (stats: { files: number; chunks: number; time: number; repoPath: string; repoId?: string }) => void;
  initialTab?: 'existing' | 'groups' | 'add';
  groups?: RepoGroup[];
  activeGroupId?: string | null;
  onCreateGroup?: (name: string, repoIds: string[]) => RepoGroup;
  onDeleteGroup?: (groupId: string) => void;
  onSelectGroup?: (group: RepoGroup) => void;
}

export const ConnectRepoModal: React.FC<ConnectRepoModalProps> = ({
  isOpen,
  onClose,
  activeRepoId,
  onSelectRepo,
  onIndexed,
  initialTab = 'existing',
  groups: controlledGroups,
  activeGroupId,
  onCreateGroup,
  onDeleteGroup,
  onSelectGroup,
}) => {
  const [activeTab, setActiveTab] = useState<'existing' | 'groups' | 'add'>(initialTab);
  const [internalGroups, setInternalGroups] = useState<RepoGroup[]>(() => loadRepoGroups());
  const [groupNameInput, setGroupNameInput] = useState<string>('');
  const [selectedGroupRepoIds, setSelectedGroupRepoIds] = useState<string[]>([]);
  const [repos, setRepos] = useState<RepositoryItem[]>([]);

  const effectiveGroups = controlledGroups ?? internalGroups;

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);
  const [isLoadingRepos, setIsLoadingRepos] = useState<boolean>(false);
  const [reposOffline, setReposOffline] = useState<boolean>(false);
  const [retryReposTick, setRetryReposTick] = useState<number>(0);
  const [searchTerm, setSearchTerm] = useState<string>('');

  // Add / Index Form State
  const [addSourceMode, setAddSourceMode] = useState<'local' | 'github'>('local');
  const [repoPath, setRepoPath] = useState<string>('fixtures/requests');
  const [githubUrl, setGithubUrl] = useState<string>('');
  const [githubBranch, setGithubBranch] = useState<string>('');
  const [isIndexing, setIsIndexing] = useState<boolean>(false);
  const [indexingRepoId, setIndexingRepoId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickedFolderInfo, setPickedFolderInfo] = useState<{
    name: string;
    fileCount: number;
    pyCount: number;
  } | null>(null);
  const [pickedPythonFiles, setPickedPythonFiles] = useState<File[]>([]);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [successStats, setSuccessStats] = useState<{
    files: number;
    chunks: number;
    time: number;
    repoName?: string;
  } | null>(null);

  // Load repositories on modal open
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

    fetchRepos();
    return () => {
      mounted = false;
    };
  }, [isOpen, retryReposTick]);

  // Dismiss modal on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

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

      setPickedPythonFiles(pyFiles);
      setRepoPath(folderName);
      setPickedFolderInfo({ name: folderName, fileCount: fileArr.length, pyCount: pyFiles.length });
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
    const shouldUploadPicked = !targetPath && pickedPythonFiles.length > 0 && pickedFolderInfo?.name === repoPath.trim();
    const pathToIndex = (targetPath || repoPath).trim();
    if (!pathToIndex) {
      setError('Please provide a repository directory path.');
      return;
    }

    setIsIndexing(true);
    setIndexingRepoId(targetPath || null);
    setError(null);
    setSuccessStats(null);

    try {
      let resp;
      let effectiveRepoPath = pathToIndex;
      const effectiveRepoName = pathToIndex.split(/[\\/]/).pop() || pathToIndex;

      if (shouldUploadPicked) {
        const payloads = await Promise.all(
          pickedPythonFiles.map(async (file) => ({
            path: file.webkitRelativePath || file.name,
            content: await file.text(),
          }))
        );
        resp = await apiClient.indexUploadedFiles(effectiveRepoName, payloads);
        effectiveRepoPath = resp.repo_path || effectiveRepoPath;
      } else {
        resp = await apiClient.indexRepository(pathToIndex, { includeAllLanguages: true });
        effectiveRepoPath = resp.repo_path || pathToIndex;
      }

      await finalizeIndexedRepo(resp, effectiveRepoPath, effectiveRepoName);
    } catch (err: any) {
      setError(err?.message || 'Failed to index repository. Please verify the folder path.');
    } finally {
      setIsIndexing(false);
      setIndexingRepoId(null);
    }
  };

  const handleGitHubIndex = async () => {
    const urlToClone = githubUrl.trim();
    if (!urlToClone) {
      setError('Please enter a public GitHub repository URL or owner/repo slug.');
      return;
    }

    setIsIndexing(true);
    setError(null);
    setSuccessStats(null);

    try {
      const resp = await apiClient.indexGitHubRepo(
        urlToClone,
        githubBranch.trim() || undefined
      );
      const effectiveRepoPath = resp.repo_path || urlToClone;
      const repoLabel = resp.repo_id?.replace('__', '/') || urlToClone;
      await finalizeIndexedRepo(resp, effectiveRepoPath, repoLabel);
    } catch (err: any) {
      setError(
        err?.message ||
          'Failed to clone & index GitHub repository. Ensure git is installed and URL is public.'
      );
    } finally {
      setIsIndexing(false);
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
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
    >
      <div className="relative w-full max-w-2xl rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl p-6 text-slate-100 flex flex-col space-y-4 max-h-[90vh] overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-slate-950 border border-slate-700/80 flex items-center justify-center text-sky-400 shadow-inner">
              <FolderGit2 className="w-5 h-5" />
            </div>
            <div>
              <h3
                id="connect-repo-modal-title"
                className="text-base font-semibold text-slate-100 font-sans"
              >
                Repositories
              </h3>
              <p className="text-xs text-slate-400">
                Open indexed repositories, group related repos, or index a local or GitHub codebase
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="close-connect-repo-modal-btn"
            onClick={onClose}
            aria-label="Close repository modal"
            className="text-slate-400 hover:text-slate-200 transition-colors p-1.5 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div role="tablist" aria-label="Repository modal views" className="flex items-center space-x-2 border-b border-slate-800/80 pb-2">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'existing'}
            data-testid="tab-existing-repos"
            onClick={() => {
              setActiveTab('existing');
              setError(null);
            }}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press ${
              activeTab === 'existing'
                ? 'bg-sky-700 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Existing Repositories</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                activeTab === 'existing'
                  ? 'bg-sky-800 text-white'
                  : 'bg-slate-800 text-slate-400'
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
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press ${
              activeTab === 'groups'
                ? 'bg-sky-700 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Repo Groups</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                activeTab === 'groups'
                  ? 'bg-sky-800 text-white'
                  : 'bg-slate-800 text-slate-400'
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
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press ${
              activeTab === 'add'
                ? 'bg-sky-700 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add New Repository</span>
          </button>
        </div>

        {/* Tab 1: Existing Repositories */}
        {activeTab === 'existing' && (
          <div className="flex-1 flex flex-col space-y-3 overflow-hidden min-h-[300px]">
            {/* Search filter bar */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                data-testid="search-repos-input"
                aria-label="Filter repositories by name or path"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter repositories by name or path..."
                className="w-full bg-slate-950 border border-slate-700/80 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-400 focus:outline-hidden focus:border-sky-500"
              />
            </div>

            {/* Repositories List */}
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {isLoadingRepos ? (
                <div className="flex items-center justify-center py-12 text-slate-400 space-x-2 text-xs">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                  <span>Loading indexed repositories...</span>
                </div>
              ) : reposOffline ? (
                <div
                  data-testid="modal-backend-offline"
                  className="text-center py-8 px-4 bg-amber-950/20 rounded-xl border border-amber-700/50 text-slate-200 text-xs space-y-3"
                >
                  <AlertCircle className="w-7 h-7 text-amber-400 mx-auto" />
                  <div className="space-y-1">
                    <p className="font-semibold text-amber-200">Local Backend Server Offline</p>
                    <p className="text-slate-400">
                      Start the FastAPI server on <code className="font-mono text-sky-300">localhost:8000</code> to list and index repositories:
                    </p>
                  </div>
                  <pre className="inline-block px-3 py-1.5 rounded bg-slate-950 border border-slate-800 font-mono text-[11px] text-sky-300 select-all">
                    uvicorn app.main:app --app-dir backend --port 8000
                  </pre>
                  <div>
                    <button
                      type="button"
                      onClick={() => setRetryReposTick((t) => t + 1)}
                      className="px-3.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white font-medium text-xs transition-colors cursor-pointer"
                    >
                      Retry Connection
                    </button>
                  </div>
                </div>
              ) : filteredRepos.length === 0 ? (
                <div className="text-center py-10 bg-slate-950/50 rounded-xl border border-slate-800 text-slate-400 text-xs">
                  <FolderCode className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                  <p>No matching repositories found.</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('add')}
                    className="mt-3 text-sky-400 hover:text-sky-300 font-medium underline cursor-pointer"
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
                      onMouseMove={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        e.currentTarget.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`);
                        e.currentTarget.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`);
                      }}
                      className={`p-3.5 rounded-xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 emil-spotlight ${
                        isActive
                          ? 'bg-sky-950/20 border-sky-500/60 shadow-sm shadow-sky-950/30'
                          : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start space-x-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                            isActive
                              ? 'bg-sky-900/40 border-sky-500/70 text-sky-300'
                              : 'bg-slate-900 border-slate-800 text-slate-400'
                          }`}
                        >
                          <FolderCode className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="font-semibold text-xs text-slate-100 truncate">
                              {repo.name}
                            </span>
                            {isActive && (
                              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-emerald-950 text-emerald-300 border border-emerald-600/60">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                            {repo.path}
                          </p>
                          {repo.description && (
                            <p className="text-[11px] text-slate-400 mt-1 line-clamp-1">
                              {repo.description}
                            </p>
                          )}
                          <div className="flex items-center space-x-3 mt-1.5 text-[10px] text-slate-400 font-mono">
                            <span className="flex items-center space-x-1">
                              <FileCode className="w-3 h-3 text-slate-400" />
                              <span>
                                {repo.chunksCount ?? repo.chunks_count ?? 0} definitions
                                <span className="sr-only"> ({repo.chunksCount ?? repo.chunks_count ?? 0} AST chunks)</span>
                              </span>
                            </span>
                            {(repo.filesCount ?? repo.files_count) !== undefined && (
                              <span>• {repo.filesCount ?? repo.files_count} files</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center space-x-2 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          data-testid={`reindex-repo-btn-${repo.id}`}
                          onClick={() => handleIndex(repo.path)}
                          disabled={isIndexing}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors border border-slate-700 flex items-center space-x-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 emil-press"
                          title="Re-scan and update code index"
                        >
                          {isThisIndexing ? (
                            <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                          ) : (
                            <RefreshCw className="w-3 h-3 text-slate-400" />
                          )}
                          <span>Re-index</span>
                        </button>

                        <button
                          type="button"
                          data-testid={`open-repo-btn-${repo.id}`}
                          onClick={() => handleOpenRepo(repo)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center space-x-1.5 cursor-pointer emil-press ${
                            isActive
                              ? 'bg-slate-800 text-sky-300 border border-slate-700 hover:bg-slate-700'
                              : 'bg-sky-600 hover:bg-sky-500 text-white shadow-xs'
                          }`}
                        >
                          <Play className="w-3 h-3 fill-current" />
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
            className="flex-1 flex flex-col space-y-4 overflow-y-auto pr-1 min-h-[300px]"
          >
            {/* Existing Groups */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                  Saved Repository Groups ({effectiveGroups.length})
                </span>
                <span className="text-[11px] text-slate-400">
                  Group related repos (e.g. frontend + backend) for focused multi-repo search
                </span>
              </div>

              {effectiveGroups.length === 0 ? (
                <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800/80 text-xs text-slate-400">
                  No repository groups yet. Combine 2 or more indexed repositories below to search across them together without noise from unrelated codebases.
                </div>
              ) : (
                <div className="space-y-2">
                  {effectiveGroups.map((group) => {
                    const isGroupActive = activeGroupId === group.id;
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
                        className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                          isGroupActive
                            ? 'bg-sky-950/30 border-sky-500/60'
                            : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex items-center space-x-2">
                            <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            <span className="font-semibold text-xs text-slate-100 truncate">
                              {group.name}
                            </span>
                            {isGroupActive && (
                              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-emerald-950 text-emerald-300 border border-emerald-600/60">
                                Active Group
                              </span>
                            )}
                            <span className="text-[10px] font-mono text-slate-400">
                              {group.repoIds.length} repos · {totalChunks} defs
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {group.repoIds.map((rid) => {
                              const found = repos.find((r) => r.id === rid);
                              return (
                                <span
                                  key={rid}
                                  className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 font-mono text-[10px] text-sky-300"
                                >
                                  {found?.name || rid}
                                </span>
                              );
                            })}
                          </div>
                        </div>

                        <div className="flex items-center space-x-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid={`open-group-btn-${group.id}`}
                            onClick={() => handleOpenGroup(group)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center space-x-1.5 cursor-pointer emil-press ${
                              isGroupActive
                                ? 'bg-slate-800 text-sky-300 border border-slate-700 hover:bg-slate-700'
                                : 'bg-sky-600 hover:bg-sky-500 text-white shadow-xs'
                            }`}
                          >
                            <Play className="w-3 h-3 fill-current" />
                            <span>{isGroupActive ? 'Active' : 'Open Group'}</span>
                          </button>
                          <button
                            type="button"
                            data-testid={`delete-group-btn-${group.id}`}
                            onClick={() => handleDeleteGroupClick(group.id)}
                            aria-label={`Delete group ${group.name}`}
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-800 hover:border-rose-700/60 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
                            title="Delete group"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Create New Group Builder */}
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">
                  Create New Group
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  {selectedGroupRepoIds.length} selected (min 2)
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  data-testid="group-name-input"
                  value={groupNameInput}
                  onChange={(e) => setGroupNameInput(e.target.value)}
                  placeholder="Group name (e.g. Full-Stack App, HTTP Clients)"
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200 placeholder-slate-400 focus:outline-hidden focus:border-sky-500"
                />
                <button
                  type="button"
                  data-testid="create-group-btn"
                  onClick={handleCreateGroupSubmit}
                  disabled={!groupNameInput.trim() || selectedGroupRepoIds.length < 2}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center space-x-1.5 shrink-0 transition-colors ${
                    !groupNameInput.trim() || selectedGroupRepoIds.length < 2
                      ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                      : 'bg-sky-600 hover:bg-sky-500 text-white cursor-pointer emil-press'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create &amp; Open Group</span>
                </button>
              </div>

              {repos.length < 2 ? (
                <p className="text-[11px] text-amber-300/90">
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
                            ? 'bg-sky-950/50 border-sky-500/60 text-sky-200'
                            : 'bg-slate-900/70 border-slate-800 hover:border-slate-700 text-slate-300'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{repo.name}</div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {repo.chunksCount ?? repo.chunks_count ?? 0} defs
                          </div>
                        </div>
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-sky-500 border-sky-400 text-slate-950'
                              : 'border-slate-600 bg-slate-950'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-800/60 flex items-center space-x-2 text-xs text-rose-300">
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 3: Add New Repository */}
        {activeTab === 'add' && (
          <div className="flex-1 flex flex-col space-y-4 overflow-y-auto pr-1">
            {/* Source Mode Switcher: Local Directory vs Clone Public GitHub Repo */}
            <div
              data-testid="add-source-mode-toggle"
              className="flex items-center space-x-1 p-1 rounded-lg bg-slate-950 border border-slate-800 self-start"
            >
              <button
                type="button"
                data-testid="source-mode-local-btn"
                onClick={() => {
                  setAddSourceMode('local');
                  setError(null);
                }}
                className={`px-3 py-1 rounded-md text-xs font-medium flex items-center space-x-1.5 transition-colors cursor-pointer ${
                  addSourceMode === 'local'
                    ? 'bg-sky-950/90 text-sky-300 border border-sky-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <FolderCode className="w-3.5 h-3.5" />
                <span>Local Path / Folder</span>
              </button>
              <button
                type="button"
                data-testid="source-mode-github-btn"
                onClick={() => {
                  setAddSourceMode('github');
                  setError(null);
                }}
                className={`px-3 py-1 rounded-md text-xs font-medium flex items-center space-x-1.5 transition-colors cursor-pointer ${
                  addSourceMode === 'github'
                    ? 'bg-sky-950/90 text-sky-300 border border-sky-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <FolderGit2 className="w-3.5 h-3.5" />
                <span>Clone GitHub URL</span>
              </button>
            </div>

            {addSourceMode === 'github' ? (
              <div className="space-y-3" data-testid="github-clone-panel">
                <div className="space-y-2">
                  <label htmlFor="github-url-input" className="text-xs font-medium text-slate-300 block">
                    Public GitHub URL or <code className="font-mono text-sky-300">owner/repo</code>:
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
                      className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 placeholder-slate-400 focus:outline-hidden focus:border-sky-500 disabled:opacity-50"
                    />
                    <input
                      type="text"
                      data-testid="github-branch-input"
                      value={githubBranch}
                      onChange={(e) => setGithubBranch(e.target.value)}
                      placeholder="Branch/tag (optional)"
                      disabled={isIndexing}
                      className="sm:w-40 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 placeholder-slate-400 focus:outline-hidden focus:border-sky-500 disabled:opacity-50"
                    />
                    <button
                      type="button"
                      data-testid="trigger-github-index-btn"
                      onClick={handleGitHubIndex}
                      disabled={isIndexing || !githubUrl.trim()}
                      className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors shadow-sm flex items-center justify-center space-x-1.5 shrink-0 ${
                        isIndexing || !githubUrl.trim()
                          ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                          : 'bg-sky-600 hover:bg-sky-500 text-white cursor-pointer'
                      }`}
                    >
                      {isIndexing ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Cloning...</span>
                        </>
                      ) : (
                        <>
                          <FolderGit2 className="w-3.5 h-3.5" />
                          <span>Clone &amp; Index</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                  <span>Quick OSS examples:</span>
                  {['psf/requests', 'pallets/click', 'encode/httpx'].map((slug) => (
                    <button
                      key={slug}
                      type="button"
                      onClick={() => setGithubUrl(slug)}
                      className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 hover:border-sky-500/50 text-sky-300 font-mono cursor-pointer transition-colors"
                    >
                      {slug}
                    </button>
                  ))}
                </div>

                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Performs a shallow <code className="font-mono text-slate-300">git clone --depth 1</code> into your local workspace and indexes Python code structure plus TypeScript, JavaScript, Go, Rust, Markdown, YAML, JSON, and SQL files for fast local search.
                </p>
              </div>
            ) : (
              <>
            {/* Hidden Native Directory Picker */}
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

            {/* Path Input Form with Native Browse Button */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="repo-path-input" className="text-xs font-medium text-slate-300">
                  Local Repository Path:
                </label>
                <button
                  type="button"
                  data-testid="browse-folder-btn"
                  onClick={() => folderInputRef.current?.click()}
                  className="text-xs text-sky-400 hover:text-sky-300 flex items-center space-x-1 cursor-pointer hover:underline"
                  title="Open native Windows Explorer to choose a repository directory"
                >
                  <FolderUp className="w-3.5 h-3.5" />
                  <span>Browse Folder (Explorer)...</span>
                </button>
              </div>

              <div className="flex items-center space-x-2">
                <input
                  type="text"
                  data-testid="repo-path-input"
                  value={repoPath}
                  onChange={(e) => {
                    setRepoPath(e.target.value);
                    setPickedFolderInfo(null);
                    setPickedPythonFiles([]);
                  }}
                  placeholder="e.g. fixtures/requests or C:/repos/my-oss-project"
                  disabled={isIndexing}
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 placeholder-slate-400 focus:outline-hidden focus:border-sky-500 disabled:opacity-50"
                />
                <button
                  type="button"
                  data-testid="trigger-index-btn"
                  onClick={() => handleIndex()}
                  disabled={isIndexing || !repoPath.trim()}
                  className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors shadow-sm flex items-center space-x-1.5 shrink-0 ${
                    isIndexing || !repoPath.trim()
                      ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                      : 'bg-sky-600 hover:bg-sky-500 text-white cursor-pointer'
                  }`}
                >
                  {isIndexing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Parsing...</span>
                    </>
                  ) : (
                    <>
                      <FolderPlus className="w-3.5 h-3.5" />
                      <span>Index Repo</span>
                    </>
                  )}
                </button>
              </div>

              {pickedFolderInfo && (
                <div
                  data-testid="picked-folder-banner"
                  className={`text-[11px] rounded-md px-2.5 py-1.5 flex items-center space-x-1.5 border ${
                    pickedFolderInfo.pyCount === 0
                      ? 'text-amber-200 bg-amber-950/40 border-amber-700/60'
                      : 'text-sky-300 bg-sky-950/40 border-sky-800/60'
                  }`}
                >
                  {pickedFolderInfo.pyCount === 0 ? (
                    <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  )}
                  <span>
                    {pickedFolderInfo.pyCount === 0 ? (
                      <>
                        Selected <strong className="font-mono text-white">{pickedFolderInfo.name}</strong> ({pickedFolderInfo.fileCount} files), but no supported source or documentation files were found.
                      </>
                    ) : (
                      <>
                        Selected via File Explorer: <strong className="font-mono text-white">{pickedFolderInfo.name}</strong> ({pickedFolderInfo.pyCount} source/doc files ready to upload &amp; index locally).
                      </>
                    )}
                  </span>
                </div>
              )}
            </div>

            {/* Workspace Auto-Discovered Packages */}
            <div className="space-y-2 pt-1">
              <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">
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
                  className={`p-2.5 rounded-lg border text-left cursor-pointer transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    repoPath === 'fixtures/requests'
                      ? 'bg-slate-800 border-sky-500 text-white shadow-xs'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700 text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-xs text-sky-300">psf/requests</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-400 font-mono">fixtures/requests</span>
                  </div>
                  <p className="text-[11px] text-slate-400">Production HTTP client repository with 17 Python modules and 284 code definitions.</p>
                </button>

                <button
                  type="button"
                  data-testid="preset-sample-btn"
                  onClick={() => {
                    setRepoPath('backend/sample_codebase');
                    setPickedFolderInfo(null);
                  }}
                  className={`p-2.5 rounded-lg border text-left cursor-pointer transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                    repoPath === 'backend/sample_codebase'
                      ? 'bg-slate-800 border-sky-500 text-white shadow-xs'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700 text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-xs text-emerald-300">sample_codebase</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-400 font-mono">backend/sample</span>
                  </div>
                  <p className="text-[11px] text-slate-400">FastAPI microservice sample codebase with math utilities and decorators.</p>
                </button>
              </div>
            </div>
              </>
            )}

            {/* Indexing Feedback */}
            {isIndexing && (
              <div className="p-3.5 rounded-xl bg-sky-950/40 border border-sky-800/60 flex items-center space-x-2.5 text-xs text-sky-300">
                <Loader2 className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
                <span>
                  Scanning directory, indexing functions, classes, and source files locally...
                </span>
              </div>
            )}

            {/* Error Feedback */}
            {error && (
              <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/60 flex items-center space-x-2.5 text-xs text-rose-300">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Success Feedback */}
            {successStats && (
              <div
                data-testid="index-success-stats"
                className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-800/60 flex flex-col space-y-1 text-xs text-emerald-300"
              >
                <div className="flex items-center space-x-1.5 font-semibold text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span>Repository Successfully Indexed & Ready for Queries!</span>
                </div>
                <div className="text-[11px] text-emerald-300/90 pl-5.5 space-y-0.5 font-mono">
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
        <div className="pt-3 flex justify-between items-center border-t border-slate-800 text-xs">
          <span className="text-[11px] text-slate-400 font-mono">
            {repos.length} {repos.length === 1 ? 'repository' : 'repositories'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
