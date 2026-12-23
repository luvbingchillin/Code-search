import { coalesceTimeline, type CoalescedTimelineItem } from '@nemoir/web-ui';
import type { HostProvenance, WorkflowEvent } from '@nemoir/web-runtime';
import { AgentStatus, ChatMessage, RepositoryItem, UseWebLLMReturn } from '../../types';
import { buildSynthesisPrompt } from '../../utils/astDistillation';
import {
  getSlmShortLabel,
  resolveModelTokenBudget,
  stripReasoningThinkTags,
} from '../../utils/slmCatalog';
import {
  createWebLLMModelAdapter,
  executeExplainMatchesWorkflowStream,
  extractAnswerPreview,
} from '../../services/nemoRuntimeBridge';
import { filterGroundedCitations } from './citationGrounding';

export interface InPlaceExplainParams {
  messageId: string;
  messages: ChatMessage[];
  currentLLM: UseWebLLMReturn | undefined;
  activeRepo: RepositoryItem | null | undefined;
  getCurrentStatus: () => AgentStatus;
  isCancelled: () => boolean;
  onAbortController?: (ac: AbortController | null) => void;
  onStartExplaining: (messageId: string) => void;
  onFinishExplaining: () => void;
  onStatus: (status: AgentStatus) => void;
  onStreamTokens: (accumulated: string, force?: boolean) => void;
  onWorkflowEvents?: (
    events: WorkflowEvent[],
    timeline: readonly CoalescedTimelineItem[]
  ) => void;
  onTraceBytes?: (bytes: Uint8Array | null) => void;
  onUpdateMessage: (messageId: string, updater: (msg: ChatMessage) => ChatMessage) => void;
}

export async function runInPlaceExplanation({
  messageId,
  messages,
  currentLLM,
  activeRepo,
  getCurrentStatus,
  isCancelled,
  onAbortController,
  onStartExplaining,
  onFinishExplaining,
  onStatus,
  onStreamTokens,
  onWorkflowEvents,
  onTraceBytes,
  onUpdateMessage,
}: InPlaceExplainParams): Promise<void> {
  const targetMsg = messages.find((m) => m.id === messageId);
  const hits = targetMsg?.searchHits;
  if (!targetMsg || !hits || hits.length === 0) return;

  if (!currentLLM || typeof currentLLM.generate !== 'function' || currentLLM.status !== 'ready') {
    return;
  }

  onStartExplaining(messageId);
  onStreamTokens('', true);

  const ac = new AbortController();
  onAbortController?.(ac);

  const startTime = Date.now();
  const modelLabel =
    currentLLM.providerLabel || getSlmShortLabel(currentLLM.currentModel);
  const queryLabel =
    targetMsg.searchQuery?.trim() ||
    (() => {
      const idx = messages.findIndex((m) => m.id === messageId);
      for (let i = idx - 1; i >= 0; i--) {
        if (messages[i].role === 'user') {
          return messages[i].content.replace(/^\/(?:search|ask)\s+/i, '').trim();
        }
      }
      return hits[0]?.identifier || 'matched code';
    })();

  onStatus({
    ...getCurrentStatus(),
    state: 'Synthesizing',
    elapsedMs: 0,
    currentStepMessage: `Explaining ${hits.length} matched definitions via ${modelLabel}...`,
    activeChunkCount: hits.length,
  });

  const collectedEvents: WorkflowEvent[] = [];
  let capturedTraceBytes: Uint8Array | null = null;
  let capturedProvenance: HostProvenance | null = null;

  try {
    const budget = resolveModelTokenBudget(currentLLM.currentModel, false);
    const { prompt } = buildSynthesisPrompt({
      query: `Explain the ${targetMsg.searchMatcher || 'exact'} code search matches for: ${queryLabel}`,
      chunks: hits,
      isOverview: false,
      manifest: activeRepo?.manifest ?? null,
      maxPromptTokens: budget.maxPromptTokens,
      focalMaxChars: budget.focalMaxChars,
      maxCandidateChunks: budget.maxCandidateChunks,
    });

    const modelAdapter = createWebLLMModelAdapter(currentLLM);
    let streamedBuffer = '';
    let rawAnswerOutput = '';

    for await (const ev of executeExplainMatchesWorkflowStream({
      query: queryLabel,
      synthesisPrompt: prompt,
      chunks: hits,
      modelAdapter,
      activeModelId: currentLLM.currentModel,
      maxOutputTokens: budget.maxOutputTokens,
      temperature: 0.15,
      signal: ac.signal,
      onBundleReady: (bundle) => {
        capturedProvenance = bundle.provenance;
      },
      onTraceCaptured: (bytes) => {
        capturedTraceBytes = bytes;
        onTraceBytes?.(bytes);
      },
    })) {
      if (isCancelled()) {
        ac.abort();
        break;
      }
      collectedEvents.push(ev);
      if (ev.kind !== 'model_delta') {
        onWorkflowEvents?.([...collectedEvents], coalesceTimeline(collectedEvents));
      }
      if (ev.kind === 'model_retry') {
        // Clear previous rejected draft so retry streams cleanly instead of concatenating two JSON objects
        streamedBuffer = '';
        onStreamTokens('', true);
      } else if (ev.kind === 'model_delta' && ev.text) {
        streamedBuffer += ev.text;
        const preview = extractAnswerPreview(streamedBuffer);
        if (preview) {
          onStreamTokens(preview);
        }
      } else if (ev.kind === 'stage_completed' && ev.output && typeof ev.output === 'object') {
        const outObj = ev.output as Record<string, unknown>;
        if (typeof outObj.answer === 'string' && outObj.answer.trim()) {
          rawAnswerOutput = outObj.answer;
        }
      } else if (ev.kind === 'run_completed' && ev.result && typeof ev.result === 'object') {
        const resOut = (ev.result as { output?: Record<string, unknown> }).output;
        if (resOut && typeof resOut.answer === 'string' && resOut.answer.trim()) {
          rawAnswerOutput = resOut.answer;
        }
      }
    }

    if (isCancelled()) return;

    const finalTimeline = coalesceTimeline(collectedEvents);
    onWorkflowEvents?.([...collectedEvents], finalTimeline);

    const cleanedAnswer = stripReasoningThinkTags(
      rawAnswerOutput || extractAnswerPreview(streamedBuffer)
    ).trim();
    const elapsedMs = Date.now() - startTime;
    const groundedIds = filterGroundedCitations(cleanedAnswer, hits, currentLLM);

    onUpdateMessage(messageId, (m) => ({
      ...m,
      content: cleanedAnswer || m.content,
      synthesisMode: 'slm',
      modelLabel,
      citedChunks: groundedIds,
      traceSnapshot:
        finalTimeline.length > 0 || capturedTraceBytes
          ? {
              timeline: [...finalTimeline],
              traceBytes: capturedTraceBytes,
              provenance: capturedProvenance,
            }
          : m.traceSnapshot,
      thoughts: [
        ...(m.thoughts ?? []),
        `Explained ${hits.length} ${m.searchMatcher || 'direct'} matches in-place via ${modelLabel} (NemoIR ExplainMatchesAgent).`,
      ],
      metrics: {
        latencyMs: elapsedMs,
        tokensGenerated: cleanedAnswer.split(/\s+/).filter(Boolean).length,
        astNodesSearched: hits.length,
      },
    }));

    onStatus({
      ...getCurrentStatus(),
      state: 'Complete',
      elapsedMs,
      currentStepMessage: `Explained ${hits.length} matches in ${(elapsedMs / 1000).toFixed(1)}s`,
      activeChunkCount: hits.length,
    });
  } catch (err: any) {
    const cancelled =
      isCancelled() ||
      err?.name === 'AbortError' ||
      String(err?.message || '').toLowerCase().includes('cancel');
    onStatus({
      ...getCurrentStatus(),
      state: cancelled ? 'Idle' : 'Error',
      currentStepMessage: cancelled
        ? 'Explanation cancelled by user'
        : String(err?.message || 'Failed to explain matches'),
      error: cancelled ? undefined : String(err?.message || 'Failed to explain matches'),
    });
  } finally {
    onAbortController?.(null);
    onFinishExplaining();
    onStreamTokens('', true);
  }
}
