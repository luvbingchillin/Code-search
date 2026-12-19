import { AgentStatus, ChatMessage, RepositoryItem, UseWebLLMReturn } from '../../types';
import { buildSynthesisPrompt } from '../../utils/astDistillation';
import {
  getSlmShortLabel,
  resolveModelTokenBudget,
  stripReasoningThinkTags,
} from '../../utils/slmCatalog';
import { buildGeneralChatHistory, formatClockTimestamp } from './agentFormatters';
import { filterGroundedCitations } from './citationGrounding';

export interface GeneralChatLaneParams {
  prompt: string;
  currentLLM: UseWebLLMReturn | undefined;
  messages: ChatMessage[];
  currentStatus: AgentStatus;
  isCancelled: () => boolean;
  onStatus: (status: AgentStatus) => void;
  onStreamTokens: (accumulated: string, force?: boolean) => void;
  onAppendMessage: (msg: ChatMessage) => void;
  onImmediateReply: (
    content: string,
    opts?: {
      synthesisMode?: ChatMessage['synthesisMode'];
      modelLabel?: string;
      stepMessage?: string;
      latencyMs?: number;
    }
  ) => void;
}

export async function runGeneralChatTurn({
  prompt,
  currentLLM,
  messages,
  currentStatus,
  isCancelled,
  onStatus,
  onStreamTokens,
  onAppendMessage,
  onImmediateReply,
}: GeneralChatLaneParams): Promise<void> {
  const hasReadyLLM =
    Boolean(currentLLM) &&
    typeof currentLLM?.generate === 'function' &&
    currentLLM?.status === 'ready';

  if (!hasReadyLLM) {
    const isLoading = currentLLM?.status === 'loading';
    const pct = Math.min(100, Math.max(0, Math.round(currentLLM?.progress || 0)));
    const activeLabel = getSlmShortLabel(currentLLM?.currentModel);
    onImmediateReply(
      isLoading
        ? `### Local SLM Initializing (${pct}%)\n\n**${activeLabel}** is still loading onto WebGPU. \`/chat\` will be ready as soon as initialization hits 100%. In the meantime, switch to **\`/search\`** for instant AST retrieval.`
        : `### Local WebGPU SLM Required for \`/chat\`\n\n\`/chat\` sends your prompt directly to your local browser SLM without searching repository code. Load **${activeLabel}** below (or in the top header) to start chatting locally.`,
      {
        synthesisMode: 'chat',
        stepMessage: isLoading
          ? `Loading ${activeLabel} (${pct}%)...`
          : 'Load a local WebGPU SLM to use /chat',
      }
    );
    return;
  }

  const chatStartTime = Date.now();
  const activeLabel = getSlmShortLabel(currentLLM!.currentModel);
  const modelBudget = resolveModelTokenBudget(currentLLM!.currentModel, false);

  onStatus({
    ...currentStatus,
    state: 'Synthesizing',
    elapsedMs: 0,
    currentStepMessage: `General chat via WebLLM (${activeLabel})...`,
  });

  const priorHistory = buildGeneralChatHistory(messages, modelBudget.maxPromptTokens);

  try {
    const rawReply = await currentLLM!.generate(
      [
        {
          role: 'system',
          content:
            'You are CodeSeek AI in General Chat mode, running 100% locally in the browser on WebGPU. Answer directly and concisely in clean Markdown using the conversation history. Do not invent repository files or citations.',
        },
        ...priorHistory,
        { role: 'user', content: prompt },
      ],
      (_chunk, accumulated) => {
        if (!isCancelled()) {
          onStreamTokens(accumulated);
        }
      },
      {
        maxTokens: modelBudget.maxOutputTokens,
        temperature: 0.4,
      }
    );

    if (isCancelled()) {
      throw new Error('Query cancelled by user');
    }

    const cleanReply = stripReasoningThinkTags(rawReply).trim() || 'No response generated.';
    onStreamTokens(cleanReply, true);
    const totalElapsedMs = Date.now() - chatStartTime;

    onAppendMessage({
      id: `asst-${Date.now()}`,
      role: 'assistant',
      content: cleanReply,
      timestamp: formatClockTimestamp(),
      reActState: 'Complete',
      synthesisMode: 'chat',
      modelLabel: activeLabel,
      citedChunks: [],
      metrics: {
        latencyMs: totalElapsedMs,
        tokensGenerated: cleanReply.split(/\s+/).filter(Boolean).length,
        astNodesSearched: 0,
      },
    });

    onStatus({
      ...currentStatus,
      state: 'Complete',
      elapsedMs: totalElapsedMs,
      currentStepMessage: `Completed in ${(totalElapsedMs / 1000).toFixed(1)}s`,
    });
  } catch (err: any) {
    const cancelled =
      isCancelled() ||
      err?.name === 'AbortError' ||
      String(err?.message || '').toLowerCase().includes('cancel');
    const msg = String(err?.message || 'Local WebGPU chat failed');
    onStatus({
      ...currentStatus,
      state: cancelled ? 'Idle' : 'Error',
      currentStepMessage: cancelled ? 'Query cancelled by user' : msg,
      error: cancelled ? undefined : msg,
    });
    if (!cancelled) {
      onImmediateReply(`### ❌ Local Chat Failed\n\n**${msg}**`, {
        synthesisMode: 'system',
        stepMessage: msg,
      });
    }
  }
}

export interface InPlaceExplainParams {
  messageId: string;
  messages: ChatMessage[];
  currentLLM: UseWebLLMReturn | undefined;
  activeRepo: RepositoryItem | null | undefined;
  currentStatus: AgentStatus;
  isCancelled: () => boolean;
  onStartExplaining: (messageId: string) => void;
  onFinishExplaining: () => void;
  onStatus: (status: AgentStatus) => void;
  onStreamTokens: (accumulated: string, force?: boolean) => void;
  onUpdateMessage: (messageId: string, updater: (msg: ChatMessage) => ChatMessage) => void;
}

export async function runInPlaceExplanation({
  messageId,
  messages,
  currentLLM,
  activeRepo,
  currentStatus,
  isCancelled,
  onStartExplaining,
  onFinishExplaining,
  onStatus,
  onStreamTokens,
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

  const startTime = Date.now();
  const modelLabel = getSlmShortLabel(currentLLM.currentModel);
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
    ...currentStatus,
    state: 'Synthesizing',
    elapsedMs: 0,
    currentStepMessage: `Explaining ${hits.length} matched definitions via ${modelLabel}...`,
    activeChunkCount: hits.length,
  });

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

    const chatMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      {
        role: 'system',
        content:
          'You are CodeSeek AI, an expert software architect. Explain the supplied matched code definitions clearly and concisely in Markdown. Reference concrete symbols, file paths, and line ranges from the matches.',
      },
      {
        role: 'user',
        content: prompt,
      },
    ];

    let streamedText = '';
    const rawOut = await currentLLM.generate(
      chatMessages,
      (_chunk, accumulated) => {
        if (isCancelled()) return;
        streamedText = accumulated;
        onStreamTokens(stripReasoningThinkTags(accumulated));
      },
      {
        maxTokens: budget.maxOutputTokens,
        temperature: 0.15,
      }
    );

    if (isCancelled()) return;

    const cleanedAnswer = stripReasoningThinkTags(rawOut || streamedText).trim();
    const elapsedMs = Date.now() - startTime;
    const groundedIds = filterGroundedCitations(cleanedAnswer, hits, currentLLM);

    onUpdateMessage(messageId, (m) => ({
      ...m,
      content: cleanedAnswer || m.content,
      synthesisMode: 'slm',
      modelLabel,
      citedChunks: groundedIds,
      thoughts: [
        ...(m.thoughts ?? []),
        `Explained ${hits.length} ${m.searchMatcher || 'direct'} matches in-place via ${modelLabel}.`,
      ],
      metrics: {
        latencyMs: elapsedMs,
        tokensGenerated: cleanedAnswer.split(/\s+/).filter(Boolean).length,
        astNodesSearched: hits.length,
      },
    }));

    onStatus({
      ...currentStatus,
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
      ...currentStatus,
      state: cancelled ? 'Idle' : 'Error',
      currentStepMessage: cancelled
        ? 'Explanation cancelled by user'
        : String(err?.message || 'Failed to explain matches'),
      error: cancelled ? undefined : String(err?.message || 'Failed to explain matches'),
    });
  } finally {
    onFinishExplaining();
    onStreamTokens('', true);
  }
}
