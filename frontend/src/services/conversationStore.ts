import type { AstCodeChunk, ChatMessage } from '../types';
import { apiClient } from './apiClient';

const MAX_PERSISTED_MESSAGES = 40;
const MAX_PERSISTED_HITS_PER_MESSAGE = 10;
const MAX_HIT_CODE_CHARS = 1200;

function sanitizeChunkForStorage(chunk: AstCodeChunk): AstCodeChunk {
  const trimmedCode =
    typeof chunk.code === 'string' && chunk.code.length > MAX_HIT_CODE_CHARS
      ? `${chunk.code.slice(0, MAX_HIT_CODE_CHARS)}\n// ... (click to open full definition)`
      : chunk.code || '';

  return {
    id: chunk.id,
    filePath: chunk.filePath,
    fileName: chunk.fileName,
    astNodeType: chunk.astNodeType,
    identifier: chunk.identifier,
    startLine: chunk.startLine,
    endLine: chunk.endLine,
    code: trimmedCode,
    relevanceScore: chunk.relevanceScore ?? 0,
    ...(chunk.docstring ? { docstring: chunk.docstring.slice(0, 300) } : {}),
    ...(chunk.language ? { language: chunk.language } : {}),
    ...(chunk.repoFullName ? { repoFullName: chunk.repoFullName } : {}),
    ...(chunk.matchLines ? { matchLines: chunk.matchLines.slice(0, 6) } : {}),
    ...(chunk.matchKind ? { matchKind: chunk.matchKind } : {}),
  };
}

/**
 * Prepares conversation messages for compact Backend SQLite persistence:
 * - Drops welcome/system switch dividers
 * - Strips binary traceBytes / timeline payloads (kept ephemeral or explicitly exported)
 * - Truncates oversized searchHit code previews while keeping matchLines + citation IDs intact
 * - Caps thread length to the latest 40 messages
 */
export function sanitizeMessagesForPersistence(messages: readonly ChatMessage[]): ChatMessage[] {
  const persistable = messages.filter(
    (m) =>
      m &&
      m.id !== 'welcome-msg' &&
      !m.id.startsWith('repo-switch-') &&
      (m.role === 'user' || m.role === 'assistant')
  );

  return persistable.slice(-MAX_PERSISTED_MESSAGES).map((msg) => {
    const clean: ChatMessage = {
      id: msg.id,
      role: msg.role,
      content: msg.content,
      timestamp: msg.timestamp,
      ...(msg.reActState ? { reActState: msg.reActState } : {}),
      ...(msg.synthesisMode ? { synthesisMode: msg.synthesisMode } : {}),
      ...(msg.modelLabel ? { modelLabel: msg.modelLabel } : {}),
      ...(msg.thoughts?.length ? { thoughts: msg.thoughts.slice(0, 12) } : {}),
      ...(msg.citedChunks?.length ? { citedChunks: msg.citedChunks.slice(0, 20) } : {}),
      ...(msg.searchHits?.length
        ? {
            searchHits: msg.searchHits
              .slice(0, MAX_PERSISTED_HITS_PER_MESSAGE)
              .map(sanitizeChunkForStorage),
          }
        : {}),
      ...(msg.searchQuery ? { searchQuery: msg.searchQuery } : {}),
      ...(msg.searchMatcher ? { searchMatcher: msg.searchMatcher } : {}),
      ...(msg.searchScope ? { searchScope: msg.searchScope } : {}),
      ...(msg.searchGroupName ? { searchGroupName: msg.searchGroupName } : {}),
      ...(msg.totalResults !== undefined ? { totalResults: msg.totalResults } : {}),
      ...(msg.appliedOperators !== undefined ? { appliedOperators: msg.appliedOperators } : {}),
      ...(msg.regexError !== undefined ? { regexError: msg.regexError } : {}),
      ...(msg.cancelled ? { cancelled: true } : {}),
      ...(msg.metrics ? { metrics: msg.metrics } : {}),
    };
    return clean;
  });
}

export function buildConversationScopeKey(
  repoId?: string | null,
  groupId?: string | null
): string | null {
  if (groupId && groupId.trim()) return `group:${groupId.trim()}`;
  if (repoId && repoId.trim()) return `repo:${repoId.trim()}`;
  return null;
}

export async function loadPersistedConversation(
  scopeKey: string,
  signal?: AbortSignal
): Promise<ChatMessage[]> {
  try {
    const resp = await apiClient.getWorkspaceConversation(scopeKey, { signal });
    if (!resp || !Array.isArray(resp.messages)) return [];
    return resp.messages.filter(
      (m): m is ChatMessage =>
        Boolean(m) &&
        typeof m.id === 'string' &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string'
    );
  } catch {
    return [];
  }
}

export async function savePersistedConversation(
  scopeKey: string,
  messages: readonly ChatMessage[]
): Promise<void> {
  const sanitized = sanitizeMessagesForPersistence(messages);
  try {
    await apiClient.saveWorkspaceConversation(scopeKey, sanitized);
  } catch {
    // Non-blocking: backend may be offline
  }
}

export async function deletePersistedConversation(scopeKey: string): Promise<void> {
  try {
    await apiClient.deleteWorkspaceConversation(scopeKey);
  } catch {
    // Non-blocking: backend may be offline
  }
}
