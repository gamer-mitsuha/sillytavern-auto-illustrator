/**
 * LLM Generation Service
 * Wraps SillyTavern text generation with an optional per-call model override.
 *
 * Chat Completion APIs are requested with streaming enabled so callers can show
 * live output. Other APIs fall back to SillyTavern's non-streaming generateRaw.
 * A failed stream surfaces its error directly (a deterministic HTTP failure
 * would fail again). When a stream completes without any output, one
 * non-streaming retry is issued to surface errors SillyTavern swallows
 * mid-stream. Both requests honor an optional AbortSignal.
 */

export interface LlmGenerationOptions {
  /** Cumulative text and reasoning after every streamed chunk. */
  onDelta?: (text: string, reasoning: string) => void;
  /** Resolved transport; reported whenever it changes (request start, retry). */
  onTransport?: (info: {streaming: boolean; model: string}) => void;
  /** Request phase change. */
  onStage?: (stage: 'requesting' | 'streaming') => void;
  /** Aborts the in-flight request; an aborted call never triggers the retry. */
  signal?: AbortSignal;
}

type StreamChunk = {
  text?: string;
  swipes?: string[];
  state?: {reasoning?: string};
};

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new DOMException('Prompt generation aborted', 'AbortError');
  }
}

async function requestChatCompletion(
  context: SillyTavernContext,
  systemPrompt: string,
  userPrompt: string,
  modelId: string,
  stream: boolean,
  signal: AbortSignal | undefined
): Promise<
  {content: string; reasoning?: string} | (() => AsyncGenerator<StreamChunk>)
> {
  const service = context.ChatCompletionService;
  if (!service?.presetToGeneratePayload || !service?.sendRequest) {
    throw new Error('SillyTavern ChatCompletionService is not available');
  }

  const messages = [
    {role: 'system', content: systemPrompt},
    {role: 'user', content: userPrompt},
  ];
  // `model` must be omitted (not undefined): createRequestData deletes
  // undefined keys.
  const override: Record<string, unknown> = {messages, stream};
  if (modelId) {
    override.model = modelId;
  }

  const payload = await service.presetToGeneratePayload({}, {}, override);
  return service.sendRequest(payload, true, signal);
}

export async function generateTextWithOptionalModelOverride(
  context: SillyTavernContext,
  systemPrompt: string,
  userPrompt: string,
  modelId?: string,
  options: LlmGenerationOptions = {}
): Promise<string> {
  const trimmedModelId = (modelId ?? '').trim();
  const canUseChatCompletion =
    context.mainApi === 'openai' &&
    !!context.ChatCompletionService?.presetToGeneratePayload &&
    !!context.ChatCompletionService?.sendRequest;

  if (!canUseChatCompletion) {
    if (trimmedModelId !== '') {
      if (context.mainApi !== 'openai') {
        throw new Error(
          'Prompt model override requires SillyTavern Chat Completion/OpenAI-compatible API'
        );
      }
      throw new Error('SillyTavern ChatCompletionService is not available');
    }
    if (!context.generateRaw) {
      throw new Error('LLM generation not available');
    }
    throwIfAborted(options.signal);
    options.onTransport?.({streaming: false, model: ''});
    options.onStage?.('requesting');
    return context.generateRaw({systemPrompt, prompt: userPrompt});
  }

  const resolvedModel =
    trimmedModelId || (context.getChatCompletionModel?.() ?? '');
  // generateRaw applied ST macro substitution; keep that behavior on this path.
  const substitute = (text: string): string =>
    context.substituteParams ? context.substituteParams(text) : text;
  const system = substitute(systemPrompt);
  const user = substitute(userPrompt);

  throwIfAborted(options.signal);
  options.onTransport?.({streaming: true, model: resolvedModel});
  options.onStage?.('requesting');

  let streamedText = '';
  let streamError: unknown = null;
  let streamStageReported = false;
  try {
    const result = await requestChatCompletion(
      context,
      system,
      user,
      resolvedModel,
      true,
      options.signal
    );
    if (typeof result === 'function') {
      for await (const chunk of result()) {
        const text = typeof chunk?.text === 'string' ? chunk.text : '';
        const reasoning =
          typeof chunk?.state?.reasoning === 'string'
            ? chunk.state.reasoning
            : '';
        streamedText = text;
        if (!streamStageReported) {
          streamStageReported = true;
          options.onStage?.('streaming');
        }
        options.onDelta?.(text, reasoning);
      }
    } else {
      streamedText = result?.content ?? '';
      if (streamedText) {
        options.onStage?.('streaming');
        options.onDelta?.(streamedText, result?.reasoning ?? '');
      }
    }
  } catch (error) {
    streamError = error;
  }

  // Surface stream errors directly: deterministic HTTP failures (400/401/429)
  // would fail again, so retrying would only double-charge the API. Partial
  // output already shown to the user is also surfaced this way.
  if (streamError) {
    throw streamError;
  }
  if (streamedText.trim() !== '') {
    return streamedText;
  }

  // The stream completed with no text and no error (SillyTavern swallows some
  // mid-stream API errors): retry once without streaming.
  throwIfAborted(options.signal);
  options.onTransport?.({streaming: false, model: resolvedModel});
  options.onStage?.('requesting');
  try {
    const retry = await requestChatCompletion(
      context,
      system,
      user,
      resolvedModel,
      false,
      options.signal
    );
    if (typeof retry === 'function') {
      throw new Error(
        'Chat Completion API returned a streaming response unexpectedly'
      );
    }
    const content = retry?.content ?? '';
    if (!content) {
      throw new Error('No message generated');
    }
    options.onStage?.('streaming');
    options.onDelta?.(content, retry?.reasoning ?? '');
    return content;
  } catch (retryError) {
    if (options.signal?.aborted) {
      throw retryError;
    }
    throw new Error(
      `Empty streaming response; non-streaming retry failed: ${toErrorMessage(retryError)}`
    );
  }
}
