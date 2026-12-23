import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ResearchNoteItem } from '../types';

export const RESEARCH_NOTES_STORAGE_KEY = 'codeseek_research_notes_v1';

const VALID_NOTE_KINDS = new Set<ResearchNoteItem['kind']>(['symbol', 'answer', 'trace']);

const isTestEnv =
  (typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) ||
  (typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.MODE === 'test'));

function isValidResearchNote(item: unknown): item is ResearchNoteItem {
  if (!item || typeof item !== 'object') return false;
  const obj = item as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.length > 0 &&
    typeof obj.sourceId === 'string' &&
    obj.sourceId.length > 0 &&
    typeof obj.repoId === 'string' &&
    obj.repoId.length > 0 &&
    typeof obj.title === 'string' &&
    typeof obj.kind === 'string' &&
    VALID_NOTE_KINDS.has(obj.kind as ResearchNoteItem['kind'])
  );
}

export function loadAllNotesFromStorage(): ResearchNoteItem[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(RESEARCH_NOTES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidResearchNote);
  } catch {
    return [];
  }
}

function loadAllNotes(): ResearchNoteItem[] {
  if (isTestEnv) return [];
  return loadAllNotesFromStorage();
}

function saveAllNotes(items: ResearchNoteItem[]): void {
  if (isTestEnv || typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(RESEARCH_NOTES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export type PinNoteInput = Omit<ResearchNoteItem, 'id' | 'repoId' | 'createdAt'>;

export interface UseResearchNotesReturn {
  notes: ResearchNoteItem[];
  pinnedSourceIds: ReadonlySet<string>;
  isPinned: (sourceId: string) => boolean;
  togglePinNote: (input: PinNoteInput) => boolean;
  removeNote: (noteId: string) => void;
  updateNoteComment: (noteId: string, comment: string) => void;
  clearRepoNotes: () => void;
  purgeRepoNotes: (repoId: string) => void;
}

export function useResearchNotes(activeRepoId?: string | null): UseResearchNotesReturn {
  const [allNotes, setAllNotes] = useState<ResearchNoteItem[]>(loadAllNotes);
  const allNotesRef = useRef<ResearchNoteItem[]>(allNotes);
  allNotesRef.current = allNotes;
  const didMountRef = useRef(false);
  const effectiveRepoId = activeRepoId || '__workspace__';

  // Persist changes asynchronously (debounced to avoid excessive localStorage writes while typing comments)
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      saveAllNotes(allNotes);
    }, 150);
    return () => clearTimeout(timer);
  }, [allNotes]);

  const notes = useMemo(
    () => allNotes.filter((n) => n.repoId === effectiveRepoId),
    [allNotes, effectiveRepoId]
  );

  const pinnedSourceIds = useMemo(
    () => new Set(notes.map((n) => n.sourceId)),
    [notes]
  );

  const isPinned = useCallback(
    (sourceId: string) => pinnedSourceIds.has(sourceId),
    [pinnedSourceIds]
  );

  const togglePinNote = useCallback(
    (input: PinNoteInput): boolean => {
      const exists = allNotesRef.current.some(
        (n) => n.repoId === effectiveRepoId && n.sourceId === input.sourceId
      );
      const willAdd = !exists;
      setAllNotes((prev) => {
        const existingIdx = prev.findIndex(
          (n) => n.repoId === effectiveRepoId && n.sourceId === input.sourceId
        );
        if (existingIdx !== -1) {
          return prev.filter((_, idx) => idx !== existingIdx);
        }
        const newItem: ResearchNoteItem = {
          ...input,
          id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          repoId: effectiveRepoId,
          createdAt: new Date().toISOString(),
        };
        return [...prev, newItem];
      });
      return willAdd;
    },
    [effectiveRepoId]
  );

  const removeNote = useCallback((noteId: string) => {
    setAllNotes((prev) => prev.filter((n) => n.id !== noteId));
  }, []);

  const updateNoteComment = useCallback((noteId: string, comment: string) => {
    setAllNotes((prev) =>
      prev.map((n) => (n.id === noteId ? { ...n, userNote: comment } : n))
    );
  }, []);

  const clearRepoNotes = useCallback(() => {
    setAllNotes((prev) => prev.filter((n) => n.repoId !== effectiveRepoId));
  }, [effectiveRepoId]);

  const purgeRepoNotes = useCallback((repoId: string) => {
    const cleanId = repoId.trim();
    if (!cleanId) return;
    setAllNotes((prev) => prev.filter((n) => n.repoId !== cleanId));
  }, []);

  return useMemo(
    () => ({
      notes,
      pinnedSourceIds,
      isPinned,
      togglePinNote,
      removeNote,
      updateNoteComment,
      clearRepoNotes,
      purgeRepoNotes,
    }),
    [
      notes,
      pinnedSourceIds,
      isPinned,
      togglePinNote,
      removeNote,
      updateNoteComment,
      clearRepoNotes,
      purgeRepoNotes,
    ]
  );
}
