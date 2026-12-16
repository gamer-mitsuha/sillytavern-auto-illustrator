/**
 * LLM Generation Service
 * Wraps SillyTavern text generation with an optional per-call model override.
 *
 * Chat Completion APIs are requested with streaming enabled so callers can show
 * live output. Other APIs fall back to SillyTavern's non-streaming generateRaw.
 * When a streaming attempt fails or returns nothing, one non-streaming retry is
 * issued to capture the API's detailed error message.
 */

export interface LlmGenerationOptions {
  /** Cumulative text and reasoning after every streamed chunk. */
  onDelta?: (text: string, reasoning: string) => void;
  /** Resolved transport, reported once before the request starts. */
  onTransport?: (info: {streaming: boolean; model: string}) => void;
  /** Request phase change. */
  onStage?: (stage: 'requesting' | 'streaming') => void;
}

type StreamChunk = {
  text?: string;
  swipes?: string[];
  state?: {reasoning?: string};
};

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function requestChatCompletion(
  context: SillyTavernContext,
  systemPrompt: string,
  userPrompt: string,
  modelId: string,
  stream: boolean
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
  return service.sendRequest(payload, true);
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
      true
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

  // Partial output already shown to the user: do not retry, surface the error.
  if (streamedText.trim() !== '') {
    if (streamError) {
      throw streamError;
    }
    return streamedText;
  }

  // Streaming produced nothing (HTTP error, swallowed mid-stream API error, or
  // empty output): retry once without streaming to get the API's real message.
  try {
    const retry = await requestChatCompletion(
      context,
      system,
      user,
      resolvedModel,
      false
    );
    if (typeof retry === 'function') {
      throw new Error(
        'Prompt model override returned a streaming response unexpectedly'
      );
    }
    const content = retry?.content ?? '';
    if (!content) {
      throw new Error('No message generated');
    }
    options.onDelta?.(content, retry?.reasoning ?? '');
    return content;
  } catch (retryError) {
    const streamMessage = streamError
      ? toErrorMessage(streamError)
      : 'empty response';
    throw new Error(
      `Streaming request failed: ${streamMessage}; non-streaming retry failed: ${toErrorMessage(retryError)}`
    );
  }
}
