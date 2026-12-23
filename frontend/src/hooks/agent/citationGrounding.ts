import { AstCodeChunk, ChatMessage, UseWebLLMReturn } from '../../types';
import { formatClockTimestamp } from './agentFormatters';

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function containsWholeTerm(haystack: string, term: string): boolean {
  if (!term) return false;
  const pattern = new RegExp(`(?<![a-z0-9_])${escapeRegExp(term)}(?![a-z0-9_])`, 'i');
  return pattern.test(haystack);
}

export function isRealWebLLMEngine(webLLM?: UseWebLLMReturn): boolean {
  if (!webLLM) return false;
  if (webLLM.providerKind === 'external') return true;
  if (typeof webLLM.createModelAdapter === 'function') return true;
  const engine = webLLM.engine as
    | { chat?: { completions?: { create?: unknown } }; complete?: unknown; stream?: unknown }
    | null
    | undefined;
  return Boolean(
    engine &&
      (typeof engine.chat?.completions?.create === 'function' ||
        typeof engine.complete === 'function' ||
        typeof engine.stream === 'function')
  );
}

export function filterGroundedCitations(
  answer: string,
  chunks: AstCodeChunk[],
  webLLM?: UseWebLLMReturn
): string[] {
  if (chunks.length === 0 || !answer) return [];

  const matchedIds = chunks
    .filter((chunk) => {
      const ident = chunk.identifier.trim();
      const shortIdent = ident.includes('.') ? ident.split('.').pop()!.trim() : ident;
      const fileName = chunk.fileName.trim();
      return (
        (ident.length >= 2 && containsWholeTerm(answer, ident)) ||
        (shortIdent.length > 3 && containsWholeTerm(answer, shortIdent)) ||
        (fileName.length > 3 && containsWholeTerm(answer, fileName))
      );
    })
    .map((chunk) => chunk.id);

  if (matchedIds.length > 0) {
    return matchedIds;
  }

  const isUnrelatedOrBoilerplate =
    /\b(?:ai\s+language\s+model|cannot\s+find|no\s+matching\s+code|not\s+(?:found|present|defined|related)\s+in|outside\s+the\s+codebase)\b/i.test(
      answer
    );
  if (isUnrelatedOrBoilerplate || isRealWebLLMEngine(webLLM)) {
    return [];
  }

  return chunks.map((chunk) => chunk.id);
}

export function createImmediateAssistantMessage(
  content: string,
  opts?: {
    synthesisMode?: ChatMessage['synthesisMode'];
    modelLabel?: string;
    latencyMs?: number;
  }
): ChatMessage {
  return {
    id: `asst-${Date.now()}`,
    role: 'assistant',
    content,
    timestamp: formatClockTimestamp(),
    reActState: 'Complete',
    synthesisMode: opts?.synthesisMode ?? 'system',
    modelLabel: opts?.modelLabel,
    citedChunks: [],
    metrics: {
      latencyMs: opts?.latencyMs ?? 8,
      tokensGenerated: content.split(/\s+/).filter(Boolean).length,
      astNodesSearched: 0,
    },
  };
}
