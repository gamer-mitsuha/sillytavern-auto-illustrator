import {describe, expect, it, vi} from 'vitest';
import {generateTextWithOptionalModelOverride} from './llm_generation_service';

describe('llm_generation_service', () => {
  it('uses generateRaw when modelId is blank', async () => {
    const context = {
      generateRaw: vi.fn().mockResolvedValue('generated text'),
    } as unknown as SillyTavernContext;

    const result = await generateTextWithOptionalModelOverride(
      context,
      'sys',
      'user',
      ''
    );

    expect(result).toBe('generated text');
    expect(context.generateRaw).toHaveBeenCalledWith({
      systemPrompt: 'sys',
      prompt: 'user',
    });
  });

  it('throws when blank modelId cannot use generateRaw', async () => {
    const context = {} as SillyTavernContext;

    await expect(
      generateTextWithOptionalModelOverride(context, 'sys', 'user', '')
    ).rejects.toThrow('LLM generation not available');
  });

  it('uses ChatCompletionService with trimmed model override', async () => {
    const payload = {messages: [], model: 'kimi-k2.6', stream: true};
    const generateRaw = vi.fn();
    const presetToGeneratePayload = vi.fn().mockResolvedValue(payload);
    const sendRequest = vi.fn().mockResolvedValue(() =>
      (async function* () {
        yield {text: 'override text', swipes: [], state: {reasoning: ''}};
      })()
    );
    const context = {
      mainApi: 'openai',
      generateRaw,
      ChatCompletionService: {
        presetToGeneratePayload,
        sendRequest,
      },
    } as unknown as SillyTavernContext;

    const result = await generateTextWithOptionalModelOverride(
      context,
      'sys',
      'user',
      '  kimi-k2.6  '
    );

    expect(result).toBe('override text');
    expect(presetToGeneratePayload).toHaveBeenCalledWith(
      {},
      {},
      {
        messages: [
          {role: 'system', content: 'sys'},
          {role: 'user', content: 'user'},
        ],
        model: 'kimi-k2.6',
        stream: true,
      }
    );
    expect(sendRequest).toHaveBeenCalledWith(payload, true, undefined);
    expect(generateRaw).not.toHaveBeenCalled();
  });

  it('throws when model override is used with a non-chat-completion API', async () => {
    const context = {
      mainApi: 'kobold',
      generateRaw: vi.fn(),
    } as unknown as SillyTavernContext;

    await expect(
      generateTextWithOptionalModelOverride(context, 'sys', 'user', 'kimi-k2.6')
    ).rejects.toThrow(
      'Prompt model override requires SillyTavern Chat Completion/OpenAI-compatible API'
    );
  });

  it('throws when ChatCompletionService is missing', async () => {
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
    } as unknown as SillyTavernContext;

    await expect(
      generateTextWithOptionalModelOverride(context, 'sys', 'user', 'kimi-k2.6')
    ).rejects.toThrow('SillyTavern ChatCompletionService is not available');
  });

  it('streams cumulative text and reasoning with stage callbacks', async () => {
    const sendRequest = vi.fn().mockResolvedValue(() =>
      (async function* () {
        yield {text: 'Hello', swipes: [], state: {reasoning: 'thinking'}};
        yield {
          text: 'Hello world',
          swipes: [],
          state: {reasoning: 'thinking more'},
        };
      })()
    );
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      ChatCompletionService: {
        presetToGeneratePayload: vi.fn().mockResolvedValue({}),
        sendRequest,
      },
    } as unknown as SillyTavernContext;

    const deltas: Array<{text: string; reasoning: string}> = [];
    const stages: Array<'requesting' | 'streaming'> = [];
    const result = await generateTextWithOptionalModelOverride(
      context,
      'sys',
      'user',
      'kimi-k2.6',
      {
        onDelta: (text, reasoning) => deltas.push({text, reasoning}),
        onStage: stage => stages.push(stage),
      }
    );

    expect(result).toBe('Hello world');
    expect(deltas).toEqual([
      {text: 'Hello', reasoning: 'thinking'},
      {text: 'Hello world', reasoning: 'thinking more'},
    ]);
    expect(stages).toEqual(['requesting', 'streaming']);
  });

  it('reports streaming transport with the model from getChatCompletionModel', async () => {
    const sendRequest = vi.fn().mockResolvedValue(() =>
      (async function* () {
        yield {text: 'ok', swipes: [], state: {reasoning: ''}};
      })()
    );
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      getChatCompletionModel: () => 'current-model',
      ChatCompletionService: {
        presetToGeneratePayload: vi.fn().mockResolvedValue({}),
        sendRequest,
      },
    } as unknown as SillyTavernContext;

    const transports: Array<{streaming: boolean; model: string}> = [];
    await generateTextWithOptionalModelOverride(context, 'sys', 'user', '', {
      onTransport: info => transports.push(info),
    });

    expect(transports).toEqual([{streaming: true, model: 'current-model'}]);
    expect(context.generateRaw).not.toHaveBeenCalled();
  });

  it('retries without streaming when the stream yields no output', async () => {
    const presetCalls: Array<Record<string, unknown>> = [];
    const presetToGeneratePayload = vi
      .fn()
      .mockImplementation((_preset, _presetOverride, overridePayload) => {
        presetCalls.push(overridePayload as Record<string, unknown>);
        return Promise.resolve({});
      });
    const sendRequest = vi
      .fn()
      .mockImplementationOnce(
        async () => () =>
          (async function* () {
            yield {text: '', swipes: [], state: {reasoning: ''}};
          })()
      )
      .mockResolvedValueOnce({content: 'retry content', reasoning: 'why'});
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      ChatCompletionService: {presetToGeneratePayload, sendRequest},
    } as unknown as SillyTavernContext;

    const transports: Array<{streaming: boolean; model: string}> = [];
    const stages: Array<'requesting' | 'streaming'> = [];
    const result = await generateTextWithOptionalModelOverride(
      context,
      'sys',
      'user',
      'kimi-k2.6',
      {
        onTransport: info => transports.push(info),
        onStage: stage => stages.push(stage),
      }
    );

    expect(result).toBe('retry content');
    expect(transports).toEqual([
      {streaming: true, model: 'kimi-k2.6'},
      {streaming: false, model: 'kimi-k2.6'},
    ]);
    expect(stages).toEqual([
      'requesting',
      'streaming',
      'requesting',
      'streaming',
    ]);
    expect(presetCalls).toHaveLength(2);
    expect(presetCalls[0]).toMatchObject({stream: true});
    expect(presetCalls[1]).toMatchObject({stream: false});
    expect(sendRequest).toHaveBeenCalledTimes(2);
  });

  it('throws the original stream error without a non-streaming retry', async () => {
    const sendRequest = vi
      .fn()
      .mockRejectedValueOnce(new Error('stream http 500'));
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      ChatCompletionService: {
        presetToGeneratePayload: vi.fn().mockResolvedValue({}),
        sendRequest,
      },
    } as unknown as SillyTavernContext;

    await expect(
      generateTextWithOptionalModelOverride(context, 'sys', 'user', 'kimi-k2.6')
    ).rejects.toThrow('stream http 500');
    expect(sendRequest).toHaveBeenCalledTimes(1);
  });

  it('reports an empty streaming response when the non-streaming retry fails', async () => {
    const sendRequest = vi
      .fn()
      .mockImplementationOnce(
        async () => () =>
          (async function* () {
            yield {text: '', swipes: [], state: {reasoning: ''}};
          })()
      )
      .mockRejectedValueOnce(new Error('api detail message'));
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      ChatCompletionService: {
        presetToGeneratePayload: vi.fn().mockResolvedValue({}),
        sendRequest,
      },
    } as unknown as SillyTavernContext;

    await expect(
      generateTextWithOptionalModelOverride(context, 'sys', 'user', 'kimi-k2.6')
    ).rejects.toThrow(
      'Empty streaming response; non-streaming retry failed: api detail message'
    );
  });

  it('does not retry when the stream already delivered partial output', async () => {
    const sendRequest = vi.fn().mockImplementationOnce(
      async () => () =>
        (async function* () {
          yield {text: 'partial', swipes: [], state: {reasoning: ''}};
          throw new Error('mid-stream failure');
        })()
    );
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      ChatCompletionService: {
        presetToGeneratePayload: vi.fn().mockResolvedValue({}),
        sendRequest,
      },
    } as unknown as SillyTavernContext;

    await expect(
      generateTextWithOptionalModelOverride(context, 'sys', 'user', 'kimi-k2.6')
    ).rejects.toThrow('mid-stream failure');
    expect(sendRequest).toHaveBeenCalledTimes(1);
  });

  it('passes the abort signal to sendRequest', async () => {
    const sendRequest = vi.fn().mockResolvedValue(() =>
      (async function* () {
        yield {text: 'ok', swipes: [], state: {reasoning: ''}};
      })()
    );
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      ChatCompletionService: {
        presetToGeneratePayload: vi.fn().mockResolvedValue({}),
        sendRequest,
      },
    } as unknown as SillyTavernContext;
    const controller = new AbortController();

    await generateTextWithOptionalModelOverride(context, 'sys', 'user', '', {
      signal: controller.signal,
    });

    expect(sendRequest).toHaveBeenCalledWith({}, true, controller.signal);
  });

  it('throws before requesting when the signal is already aborted', async () => {
    const sendRequest = vi.fn();
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      ChatCompletionService: {
        presetToGeneratePayload: vi.fn().mockResolvedValue({}),
        sendRequest,
      },
    } as unknown as SillyTavernContext;
    const controller = new AbortController();
    controller.abort();

    await expect(
      generateTextWithOptionalModelOverride(
        context,
        'sys',
        'user',
        'kimi-k2.6',
        {signal: controller.signal}
      )
    ).rejects.toThrow('Prompt generation aborted');
    expect(sendRequest).not.toHaveBeenCalled();
  });

  it('does not retry after the signal is aborted mid-stream', async () => {
    const controller = new AbortController();
    const sendRequest = vi.fn().mockImplementationOnce(async () => {
      controller.abort();
      return () =>
        (async function* () {
          yield {text: '', swipes: [], state: {reasoning: ''}};
        })();
    });
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      ChatCompletionService: {
        presetToGeneratePayload: vi.fn().mockResolvedValue({}),
        sendRequest,
      },
    } as unknown as SillyTavernContext;

    await expect(
      generateTextWithOptionalModelOverride(
        context,
        'sys',
        'user',
        'kimi-k2.6',
        {signal: controller.signal}
      )
    ).rejects.toThrow('Prompt generation aborted');
    expect(sendRequest).toHaveBeenCalledTimes(1);
  });

  it('substitutes params on system and user prompts', async () => {
    const presetToGeneratePayload = vi.fn().mockResolvedValue({});
    const sendRequest = vi.fn().mockResolvedValue(() =>
      (async function* () {
        yield {text: 'ok', swipes: [], state: {reasoning: ''}};
      })()
    );
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      substituteParams: (text: string) =>
        text.replace(/\{\{char\}\}/g, 'Alice'),
      ChatCompletionService: {presetToGeneratePayload, sendRequest},
    } as unknown as SillyTavernContext;

    await generateTextWithOptionalModelOverride(
      context,
      'Hello {{char}}',
      'Bye {{char}}',
      'kimi-k2.6'
    );

    expect(presetToGeneratePayload).toHaveBeenCalledWith(
      {},
      {},
      {
        messages: [
          {role: 'system', content: 'Hello Alice'},
          {role: 'user', content: 'Bye Alice'},
        ],
        model: 'kimi-k2.6',
        stream: true,
      }
    );
  });

  it('omits the model key when no override and no getChatCompletionModel', async () => {
    const presetToGeneratePayload = vi.fn().mockResolvedValue({});
    const sendRequest = vi.fn().mockResolvedValue(() =>
      (async function* () {
        yield {text: 'ok', swipes: [], state: {reasoning: ''}};
      })()
    );
    const context = {
      mainApi: 'openai',
      generateRaw: vi.fn(),
      ChatCompletionService: {presetToGeneratePayload, sendRequest},
    } as unknown as SillyTavernContext;

    await generateTextWithOptionalModelOverride(context, 'sys', 'user', '');

    expect(presetToGeneratePayload).toHaveBeenCalledTimes(1);
    const override = presetToGeneratePayload.mock.calls[0][2] as Record<
      string,
      unknown
    >;
    expect(Object.prototype.hasOwnProperty.call(override, 'model')).toBe(false);
    expect(context.generateRaw).not.toHaveBeenCalled();
  });
});
