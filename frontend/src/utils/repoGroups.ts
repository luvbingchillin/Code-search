import { AstCodeChunk, RepoGroup } from '../types';

export const REPO_GROUPS_STORAGE_KEY = 'codeseek_repo_groups';
export const LAST_GROUP_STORAGE_KEY = 'codeseek_last_group_id';

export function loadRepoGroups(): RepoGroup[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return [];
    }
    const raw = window.localStorage.getItem(REPO_GROUPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (g): g is RepoGroup =>
          Boolean(
            g &&
              typeof g.id === 'string' &&
              typeof g.name === 'string' &&
              Array.isArray(g.repoIds) &&
              g.repoIds.length > 0
          )
      )
      .map((g) => ({
        id: g.id,
        name: g.name.trim(),
        repoIds: Array.from(
          new Set(g.repoIds.map((r: unknown) => String(r).trim()).filter(Boolean))
        ),
        createdAt: typeof g.createdAt === 'string' ? g.createdAt : undefined,
      }));
  } catch {
    return [];
  }
}

export function saveRepoGroups(groups: RepoGroup[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(REPO_GROUPS_STORAGE_KEY, JSON.stringify(groups));
  } catch {
    // Ignore storage restrictions
  }
}

export function createRepoGroupRecord(name: string, repoIds: string[]): RepoGroup {
  const cleanName = name.trim();
  const uniqueIds = Array.from(new Set(repoIds.map((id) => id.trim()).filter(Boolean)));
  const slug =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'group';
  return {
    id: `grp-${slug}-${Date.now().toString(36)}`,
    name: cleanName,
    repoIds: uniqueIds,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Resolves the concrete backend repo_id to use when fetching full source files
 * for a chunk, preferring the chunk's own repo provenance when operating in a
 * multi-repo Group so clicking "Full File" on any member hit loads the right file.
 */
export function resolveChunkRepoId(
  chunk: AstCodeChunk | null,
  activeRepoId?: string | null,
  activeGroup?: RepoGroup | null
): string {
  const rawChunkRepo = (chunk?.repoFullName || '').trim();
  const normalizedChunkRepo =
    rawChunkRepo.toLowerCase() === 'psf/requests' ? 'requests' : rawChunkRepo;

  // In multi-repo Group mode (or when activeRepoId is unset/multi), prefer the chunk's own repo provenance
  if (
    (activeGroup && activeGroup.repoIds.length > 0) ||
    !activeRepoId ||
    activeRepoId.includes(',')
  ) {
    if (normalizedChunkRepo && normalizedChunkRepo.toLowerCase() !== 'local') {
      if (activeGroup && activeGroup.repoIds.length > 0) {
        const matchedMember = activeGroup.repoIds.find(
          (id) => id.toLowerCase() === normalizedChunkRepo.toLowerCase()
        );
        if (matchedMember) return matchedMember;
      }
      return normalizedChunkRepo;
    }
  }

  if (activeRepoId && !activeRepoId.includes(',')) {
    return activeRepoId;
  }
  if (activeGroup && activeGroup.repoIds.length > 0) {
    return activeGroup.repoIds[0];
  }
  return 'requests';
}
