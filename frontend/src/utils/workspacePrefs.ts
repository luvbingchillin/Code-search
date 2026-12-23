import type { SearchMatcherMode } from '../types';
import type { CodeMapViewMode } from '../components/strata/CodeMapPanel';

export const WORKSPACE_PREFS_STORAGE_KEY = 'codeseek_ui_prefs_v1';

const MAX_RECENT_QUERIES_PER_REPO = 15;
const MAX_TRACKED_REPOS = 20;

export interface WorkspacePrefs {
  searchMode: SearchMatcherMode;
  codeMapView: CodeMapViewMode;
  expandedFilesPinned: boolean;
  recentQueriesByRepo: Record<string, string[]>;
}

const DEFAULT_PREFS: WorkspacePrefs = {
  searchMode: 'hybrid',
  codeMapView: 'flow2d',
  expandedFilesPinned: true,
  recentQueriesByRepo: {},
};

const isTestEnv =
  (typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) ||
  (typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.MODE === 'test'));

const VALID_SEARCH_MODES = new Set<SearchMatcherMode>(['hybrid', 'exact', 'regex']);
const VALID_MAP_VIEWS = new Set<CodeMapViewMode>(['flow2d', 'strata3d']);

export function parseWorkspacePrefs(raw: string | null): WorkspacePrefs {
  if (!raw) return { ...DEFAULT_PREFS, recentQueriesByRepo: {} };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_PREFS, recentQueriesByRepo: {} };
    }
    const searchMode = VALID_SEARCH_MODES.has(parsed.searchMode as SearchMatcherMode)
      ? (parsed.searchMode as SearchMatcherMode)
      : DEFAULT_PREFS.searchMode;
    const codeMapView = VALID_MAP_VIEWS.has(parsed.codeMapView as CodeMapViewMode)
      ? (parsed.codeMapView as CodeMapViewMode)
      : DEFAULT_PREFS.codeMapView;
    const expandedFilesPinned =
      typeof parsed.expandedFilesPinned === 'boolean'
        ? parsed.expandedFilesPinned
        : DEFAULT_PREFS.expandedFilesPinned;

    const recentQueriesByRepo: Record<string, string[]> = {};
    if (parsed.recentQueriesByRepo && typeof parsed.recentQueriesByRepo === 'object') {
      for (const [k, v] of Object.entries(parsed.recentQueriesByRepo as Record<string, unknown>)) {
        if (typeof k === 'string' && Array.isArray(v)) {
          const clean = v
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .slice(0, MAX_RECENT_QUERIES_PER_REPO);
          if (clean.length > 0) {
            recentQueriesByRepo[k] = clean;
          }
        }
      }
    }

    return { searchMode, codeMapView, expandedFilesPinned, recentQueriesByRepo };
  } catch {
    return { ...DEFAULT_PREFS, recentQueriesByRepo: {} };
  }
}

export function loadWorkspacePrefs(options?: { ignoreTestEnv?: boolean }): WorkspacePrefs {
  if (
    (!options?.ignoreTestEnv && isTestEnv) ||
    typeof window === 'undefined' ||
    !window.localStorage
  ) {
    return { ...DEFAULT_PREFS, recentQueriesByRepo: {} };
  }
  try {
    return parseWorkspacePrefs(window.localStorage.getItem(WORKSPACE_PREFS_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_PREFS, recentQueriesByRepo: {} };
  }
}

export function saveWorkspacePrefs(
  patch: Partial<WorkspacePrefs>,
  options?: { ignoreTestEnv?: boolean }
): WorkspacePrefs {
  const current = loadWorkspacePrefs(options);
  const next: WorkspacePrefs = {
    ...current,
    ...patch,
    recentQueriesByRepo: patch.recentQueriesByRepo ?? current.recentQueriesByRepo,
  };
  if (
    (!options?.ignoreTestEnv && isTestEnv) ||
    typeof window === 'undefined' ||
    !window.localStorage
  ) {
    return next;
  }
  try {
    window.localStorage.setItem(WORKSPACE_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function recordRecentQuery(
  repoKey: string,
  query: string,
  options?: { ignoreTestEnv?: boolean }
): string[] {
  const cleanKey = repoKey.trim() || '__workspace__';
  const cleanQuery = query.trim();
  if (!cleanQuery) return loadWorkspacePrefs(options).recentQueriesByRepo[cleanKey] ?? [];

  const current = loadWorkspacePrefs(options);
  const prevList = current.recentQueriesByRepo[cleanKey] ?? [];
  const nextList = [cleanQuery, ...prevList.filter((q) => q !== cleanQuery)].slice(
    0,
    MAX_RECENT_QUERIES_PER_REPO
  );
  const nextMap: Record<string, string[]> = {
    ...current.recentQueriesByRepo,
    [cleanKey]: nextList,
  };

  // Bound total tracked repo keys
  const keys = Object.keys(nextMap);
  if (keys.length > MAX_TRACKED_REPOS) {
    for (const oldKey of keys.slice(0, keys.length - MAX_TRACKED_REPOS)) {
      if (oldKey !== cleanKey) delete nextMap[oldKey];
    }
  }

  saveWorkspacePrefs({ recentQueriesByRepo: nextMap }, options);
  return nextList;
}

export function purgeRepoPrefs(
  repoId: string,
  options?: { ignoreTestEnv?: boolean }
): void {
  const cleanId = repoId.trim();
  if (!cleanId) return;
  const current = loadWorkspacePrefs(options);
  const nextMap = { ...current.recentQueriesByRepo };
  let changed = false;
  for (const key of [cleanId, `repo:${cleanId}`]) {
    if (key in nextMap) {
      delete nextMap[key];
      changed = true;
    }
  }
  if (changed) {
    saveWorkspacePrefs({ recentQueriesByRepo: nextMap }, options);
  }
}
