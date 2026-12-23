import type { AstCodeChunk } from '../../types';
import { PYTHON_BUILTINS } from '../../components/viewer/ASTMetadataInspector';

export function extractManifestComponents(manifest?: string | null): string[] {
  if (!manifest) return [];
  const components: string[] = [];
  for (const rawLine of manifest.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('- ')) continue;
    const cleaned = line.slice(2).split(/[(:—–-]/)[0].trim();
    if (cleaned && cleaned.length <= 48 && !components.includes(cleaned)) {
      components.push(cleaned);
    }
    if (components.length >= 6) break;
  }
  return components;
}

export function buildEmptyFallbackMarkdown(
  query: string,
  manifestText?: string | null
): string {
  const components = extractManifestComponents(manifestText);
  const suggestionLine =
    components.length > 0
      ? `- Try searching one of this repository's core components: ${components
          .map((c) => `\`${c}\``)
          .join(', ')}.`
      : '- Try searching for broader terms or exact symbol names (e.g., `send`, `Request`, `Calculator`).';

  return `### No Matching Code Definitions Found for "${query}"<!-- No Matching AST Nodes Found -->\n\nNo indexed functions, classes, or code blocks in the active repository matched your search query.\n\n${suggestionLine}\n- Open the **Files** drawer to browse indexed files and definitions.\n- Type \`/status\` to verify the active repository and indexed chunk count.`;
}

export function getCandidateCalleeNames(chunks: AstCodeChunk[]): string[] {
  if (!chunks.length) return [];
  const focalChunk = chunks[0];
  const focalCalls = focalChunk.calls || [];
  if (!focalCalls.length) return [];

  const existingIdents = new Set(chunks.map((c) => c.identifier));
  const candidates: string[] = [];
  for (const rawCall of focalCalls) {
    const cleanCall = rawCall.replace(/^self\./, '').trim();
    const baseName = cleanCall.split('.').pop() || cleanCall;
    if (!cleanCall || PYTHON_BUILTINS.has(baseName) || existingIdents.has(cleanCall)) {
      continue;
    }
    if (!candidates.includes(cleanCall)) {
      candidates.push(cleanCall);
    }
  }
  return candidates;
}

export function shouldEnrichCallees(
  chunks: AstCodeChunk[],
  opts: { isOverview?: boolean; skipCalleeEnrichment?: boolean }
): boolean {
  if (opts.isOverview || opts.skipCalleeEnrichment || chunks.length === 0) {
    return false;
  }
  return getCandidateCalleeNames(chunks).length > 0;
}

export async function enrichFocalCallees(options: {
  chunks: AstCodeChunk[];
  repoId?: string;
  signal?: AbortSignal;
  lookupEntity: (name: string, opts?: { repoId?: string }) => Promise<AstCodeChunk[]>;
  onCalleeLoaded?: (callee: AstCodeChunk, focalIdentifier: string) => void;
}): Promise<{ chunks: AstCodeChunk[]; addedCount: number }> {
  const { chunks, repoId, signal, lookupEntity, onCalleeLoaded } = options;
  if (!chunks.length) return { chunks: [], addedCount: 0 };

  const enriched: AstCodeChunk[] = [...chunks];
  const focalChunk = chunks[0];
  const focalRepoId = focalChunk.repoFullName || repoId;
  const existingIds = new Set(enriched.map((c) => c.id));
  const candidates = getCandidateCalleeNames(chunks);
  let addedCount = 0;

  for (const cleanCall of candidates) {
    if (addedCount >= 2 || signal?.aborted) break;
    try {
      const hits = await lookupEntity(
        cleanCall,
        focalRepoId ? { repoId: focalRepoId } : undefined
      );
      const firstNew = hits?.find((h) => !existingIds.has(h.id));
      if (firstNew) {
        enriched.push(firstNew);
        existingIds.add(firstNew.id);
        addedCount += 1;
        onCalleeLoaded?.(firstNew, focalChunk.identifier);
      }
    } catch {
      // Ignore unresolvable external symbols
    }
  }

  return { chunks: enriched, addedCount };
}

/**
 * Semantic validator plugged into NemoIR `RunOptions.modelOutputValidators`.
 * Runs inside `ModelStageExecutor`'s retry loop (max 1 retry) to reject empty,
 * schema-echo, generic AI boilerplate, or completely ungrounded answers when
 * real AST chunks were retrieved.
 */
export function validateGroundedSynthesisOutput(
  output: Readonly<Record<string, unknown>>,
  retrievedChunks: readonly AstCodeChunk[],
  enforceSymbolGrounding: boolean
): string | null {
  const answer = typeof output.answer === 'string' ? output.answer.trim() : '';
  if (!answer) {
    return 'Output field "answer" must be a non-empty technical explanation.';
  }
  if (/^\{\s*"type"\s*:\s*"object"/.test(answer)) {
    return 'Do not return the JSON Schema definition; write an actual code explanation.';
  }
  if (
    /^(?:(?:CodeSeek\s+AI|I)\s+(?:is|am)\s+an?\s+AI\s+(?:language\s+)?model|As\s+an\s+AI\s+(?:language\s+)?model)\b/i.test(
      answer
    )
  ) {
    return 'Do not output generic AI model boilerplate. Explain ONLY the retrieved classes, functions, file paths, and execution flow, or state clearly if the retrieved code does not answer the question.';
  }
  if (
    /^(?:(?:the\s+)?(?:provided|given)\s+(?:python\s+)?(?:ast\s+)?(?:context|code(?:\s+snippet)?)|(?:the|this)\s+code\s+snippet(?:\s+provided)?)\s+(?:is\s+a\s+python|describes|outlines|provides|summarizes|contains)\b/i.test(
      answer
    )
  ) {
    return 'Do not describe what the prompt or context contains. Explain the actual classes, functions, file paths, and execution flow directly.';
  }

  if (enforceSymbolGrounding && retrievedChunks.length > 0 && answer.length >= 36) {
    const lowerAnswer = answer.toLowerCase();
    // Allow honest "not found / does not answer" disclaimers without bypassing normal prose like "does not mutate"
    if (
      /\b(?:does not (?:contain|mention|define|answer|appear in|include|show|implement)|doesn't (?:contain|mention|define|answer|appear in|include|show|implement)|not found in|no direct (?:match|evidence|reference)|cannot find|not defined in)\b/i.test(
        answer
      )
    ) {
      return null;
    }

    const referencesAnyChunk = retrievedChunks.some((chunk) => {
      const ident = (chunk.identifier || '').trim().toLowerCase();
      const shortIdent = ident.includes('.') ? ident.split('.').pop() || '' : ident;
      const fileName = (chunk.filePath || '').replace(/\\/g, '/').split('/').pop()?.toLowerCase() || '';
      return (
        (ident.length >= 3 && lowerAnswer.includes(ident)) ||
        (shortIdent.length >= 3 && lowerAnswer.includes(shortIdent)) ||
        (fileName.length >= 4 && lowerAnswer.includes(fileName))
      );
    });

    if (!referencesAnyChunk) {
      const sampleNames = retrievedChunks
        .slice(0, 4)
        .map((c) => `${c.identifier} (${c.filePath})`)
        .join(', ');
      return `Your answer did not reference any retrieved code definitions. Cite the relevant symbols and files directly from: ${sampleNames}.`;
    }
  }

  return null;
}
