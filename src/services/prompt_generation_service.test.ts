/**
 * Tests for Prompt Generation Service
 */

import {describe, it, expect, vi, beforeEach} from 'vitest';
import {
  generatePromptsForMessage,
  type PromptParseDiagnostics,
} from './prompt_generation_service';

describe('prompt_generation_service', () => {
  let mockContext: SillyTavernContext;
  let mockSettings: AutoIllustratorSettings;

  beforeEach(() => {
    // Create mock context with generateRaw
    mockContext = {
      generateRaw: vi.fn(),
    } as unknown as SillyTavernContext;

    // Create mock settings
    mockSettings = {
      maxPromptsPerMessage: 5,
      promptGenerationMode: 'llm-post',
      llmPromptModelId: '',
    } as AutoIllustratorSettings;
  });

  describe('generatePromptsForMessage', () => {
    it('should parse valid plain text response with single prompt', async () => {
      const messageText = 'She walked through the forest under the moonlight.';
      const llmResponse = `---PROMPT---
TEXT: 1girl, forest, moonlight, highly detailed
INSERT_AFTER: through the forest
INSERT_BEFORE: under the moonlight
REASONING: Key visual scene
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('1girl, forest, moonlight, highly detailed');
      expect(result[0].insertAfter).toBe('through the forest');
      expect(result[0].insertBefore).toBe('under the moonlight');
      expect(result[0].reasoning).toBe('Key visual scene');
    });

    it('should parse valid plain text response with multiple prompts', async () => {
      const messageText = 'Complex scene with multiple events.';
      const llmResponse = `---PROMPT---
TEXT: first scene
INSERT_AFTER: event one
INSERT_BEFORE: event two
REASONING: First moment
---PROMPT---
TEXT: second scene
INSERT_AFTER: event two
INSERT_BEFORE: event three
REASONING: Second moment
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(2);
      expect(result[0].text).toBe('first scene');
      expect(result[1].text).toBe('second scene');
    });

    it('should handle response with explanatory text before/after', async () => {
      const messageText = 'Test message.';
      const llmResponse = `Here are the prompts:
---PROMPT---
TEXT: test prompt
INSERT_AFTER: test
INSERT_BEFORE: message
REASONING: Test scene
---END---
Hope this helps!`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('test prompt');
    });

    it('should return empty array when LLM returns no prompts', async () => {
      const messageText = 'No visual content here.';
      const llmResponse = '---END---';

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(0);
    });

    it('should return empty array on malformed response', async () => {
      const messageText = 'Test message.';
      const llmResponse = 'This is not a valid format at all';

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(0);
    });

    it('should return empty array when response missing prompts', async () => {
      const messageText = 'Test message.';
      const llmResponse = `Some text but no prompts
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(0);
    });

    it('should skip prompts with missing required fields', async () => {
      const messageText = 'Test message.';
      const llmResponse = `---PROMPT---
TEXT: valid prompt
INSERT_AFTER: test
INSERT_BEFORE: message
REASONING: Valid
---PROMPT---
TEXT: missing insertAfter
INSERT_BEFORE: message
REASONING: Invalid
---PROMPT---
TEXT: another valid
INSERT_AFTER: another
INSERT_BEFORE: test
REASONING: Valid too
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(2);
      expect(result[0].text).toBe('valid prompt');
      expect(result[1].text).toBe('another valid');
    });

    it('should skip prompts with empty fields', async () => {
      const messageText = 'Test message.';
      const llmResponse = `---PROMPT---
TEXT: valid prompt
INSERT_AFTER: test
INSERT_BEFORE: message
REASONING: Valid
---PROMPT---
INSERT_AFTER: test
INSERT_BEFORE: message
REASONING: Missing TEXT field entirely
---PROMPT---
TEXT: another invalid
INSERT_AFTER: test
REASONING: Missing INSERT_BEFORE field
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('valid prompt');
    });

    it('should respect maxPromptsPerMessage limit', async () => {
      const messageText = 'Test message.';
      const llmResponse = `---PROMPT---
TEXT: prompt1
INSERT_AFTER: a
INSERT_BEFORE: b
REASONING: First
---PROMPT---
TEXT: prompt2
INSERT_AFTER: c
INSERT_BEFORE: d
REASONING: Second
---PROMPT---
TEXT: prompt3
INSERT_AFTER: e
INSERT_BEFORE: f
REASONING: Third
---PROMPT---
TEXT: prompt4
INSERT_AFTER: g
INSERT_BEFORE: h
REASONING: Fourth
---PROMPT---
TEXT: prompt5
INSERT_AFTER: i
INSERT_BEFORE: j
REASONING: Fifth
---PROMPT---
TEXT: prompt6
INSERT_AFTER: k
INSERT_BEFORE: l
REASONING: Sixth (should be cut off)
---PROMPT---
TEXT: prompt7
INSERT_AFTER: m
INSERT_BEFORE: n
REASONING: Seventh (should be cut off)
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      // Settings has maxPromptsPerMessage = 5
      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(5);
      expect(result.map(p => p.text)).toEqual([
        'prompt1',
        'prompt2',
        'prompt3',
        'prompt4',
        'prompt5',
      ]);
    });

    it('should handle maxPromptsPerMessage limit of 1', async () => {
      const messageText = 'Test message.';
      const llmResponse = `---PROMPT---
TEXT: prompt1
INSERT_AFTER: a
INSERT_BEFORE: b
REASONING: First
---PROMPT---
TEXT: prompt2
INSERT_AFTER: c
INSERT_BEFORE: d
REASONING: Second
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      mockSettings.maxPromptsPerMessage = 1;

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('prompt1');
    });

    it('uses ChatCompletionService when model override is configured', async () => {
      mockSettings.llmPromptModelId = 'kimi-k2.6';
      mockContext.mainApi = 'openai';
      const payload = {model: 'kimi-k2.6'};
      const llmResponse = `---PROMPT---
TEXT: moonlit forest, silver fog
INSERT_AFTER: enters
INSERT_BEFORE: forest
REASONING: Override model generated prompt
---END---`;
      const generateRaw = vi.mocked(mockContext.generateRaw);
      mockContext.ChatCompletionService = {
        presetToGeneratePayload: vi.fn().mockResolvedValue(payload),
        sendRequest: vi.fn().mockResolvedValue({content: llmResponse}),
      };

      const result = await generatePromptsForMessage(
        'She enters a moonlit forest with silver fog.',
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('moonlit forest, silver fog');
      expect(generateRaw).not.toHaveBeenCalled();
      expect(
        mockContext.ChatCompletionService.presetToGeneratePayload
      ).toHaveBeenCalledWith(
        {},
        {},
        expect.objectContaining({
          model: 'kimi-k2.6',
          stream: true,
        })
      );
      expect(
        mockContext.ChatCompletionService.sendRequest
      ).toHaveBeenCalledWith(payload, true, undefined);
    });

    it('should reject when generateRaw throws error', async () => {
      const messageText = 'Test message.';

      vi.mocked(mockContext.generateRaw).mockRejectedValue(
        new Error('LLM error')
      );

      await expect(
        generatePromptsForMessage(messageText, mockContext, mockSettings)
      ).rejects.toThrow('LLM error');
    });

    it('should throw error when generateRaw is not available', async () => {
      const messageText = 'Test message.';
      const contextWithoutGenerateRaw = {} as SillyTavernContext;

      await expect(
        generatePromptsForMessage(
          messageText,
          contextWithoutGenerateRaw,
          mockSettings
        )
      ).rejects.toThrow('LLM generation not available');
    });

    it('should trim whitespace from prompt fields', async () => {
      const messageText = 'Test message.';
      const llmResponse = `---PROMPT---
TEXT:    prompt with spaces
INSERT_AFTER:   before
INSERT_BEFORE:   after
REASONING:   reason
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('prompt with spaces');
      expect(result[0].insertAfter).toBe('before');
      expect(result[0].insertBefore).toBe('after');
    });

    it('should handle prompts with special characters', async () => {
      const messageText = 'Test message with "quotes" and special chars.';
      const llmResponse = `---PROMPT---
TEXT: prompt with "quotes" and $pecial chars
INSERT_AFTER: message with "quotes"
INSERT_BEFORE: and special
REASONING: Test special characters
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('prompt with "quotes" and $pecial chars');
      expect(result[0].insertAfter).toBe('message with "quotes"');
    });

    it('should handle Unicode characters in prompts', async () => {
      const messageText = '她走进花园。玫瑰盛开着。';
      const llmResponse = `---PROMPT---
TEXT: 1个女孩，花园，详细
INSERT_AFTER: 走进花园。
INSERT_BEFORE: 玫瑰盛开
REASONING: 中文测试
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('1个女孩，花园，详细');
      expect(result[0].insertAfter).toBe('走进花园。');
      expect(result[0].insertBefore).toBe('玫瑰盛开');
    });

    it('should handle reasoning field being optional', async () => {
      const messageText = 'Test message.';
      const llmResponse = `---PROMPT---
TEXT: prompt without reasoning
INSERT_AFTER: test
INSERT_BEFORE: message
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('prompt without reasoning');
      expect(result[0].reasoning).toBeUndefined();
    });

    it('should handle markdown code blocks', async () => {
      const messageText = 'Test message.';
      const llmResponse = `\`\`\`
---PROMPT---
TEXT: test prompt
INSERT_AFTER: test
INSERT_BEFORE: message
REASONING: Test
---END---
\`\`\``;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('test prompt');
    });

    it('should handle newlines in field values', async () => {
      const messageText = 'Test\n\nmessage with newlines.';
      const llmResponse = `---PROMPT---
TEXT: test prompt
INSERT_AFTER: Test

INSERT_BEFORE: message with newlines
REASONING: Handles newlines naturally
---END---`;

      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      const result = await generatePromptsForMessage(
        messageText,
        mockContext,
        mockSettings
      );

      expect(result).toHaveLength(1);
      expect(result[0].text).toBe('test prompt');
      // The regex captures only the first line for INSERT_AFTER/INSERT_BEFORE
      expect(result[0].insertAfter).toBe('Test');
      expect(result[0].insertBefore).toBe('message with newlines');
    });
    it('uses context messages before the target message only', async () => {
      mockSettings.contextMessageCount = 2;
      mockContext.chat = [
        {mes: 'First user message', is_user: true, name: 'User'},
        {mes: 'Target assistant message', is_user: false, name: 'Assistant'},
        {mes: 'Future user message', is_user: true, name: 'User'},
        {mes: 'Future assistant message', is_user: false, name: 'Assistant'},
      ];
      const llmResponse = `---PROMPT---
TEXT: target prompt
INSERT_AFTER: Target
INSERT_BEFORE: message
REASONING: Target message only
---END---`;
      vi.mocked(mockContext.generateRaw).mockResolvedValue(llmResponse);

      await generatePromptsForMessage(
        'Target assistant message',
        mockContext,
        mockSettings,
        {targetMessageId: 1}
      );

      expect(mockContext.generateRaw).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: expect.stringContaining(
            '=== CONTEXT ===\nUser: First user message'
          ),
        })
      );
      expect(mockContext.generateRaw).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: expect.not.stringContaining('Future user message'),
        })
      );
      expect(mockContext.generateRaw).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: expect.stringContaining(
            '=== CURRENT MESSAGE ===\nTarget assistant message'
          ),
        })
      );
    });

    it('places the character card before context and keeps the tag instruction', async () => {
      mockContext.characterId = 0;
      mockContext.characters = [
        {
          name: 'Elena',
          description: '1girl, elena, silver hair',
        },
      ];
      vi.mocked(mockContext.generateRaw).mockResolvedValue(`---PROMPT---
TEXT: target prompt
INSERT_AFTER: Target
INSERT_BEFORE: message
REASONING: Target message only
---END---`);

      await generatePromptsForMessage(
        'Target assistant message',
        mockContext,
        mockSettings
      );

      const request = vi.mocked(mockContext.generateRaw).mock.calls[0][0];
      const prompt = String(request.prompt);
      expect(prompt.indexOf('=== CHARACTERS ===')).toBeGreaterThanOrEqual(0);
      expect(prompt.indexOf('=== CHARACTERS ===')).toBeLessThan(
        prompt.indexOf('=== CONTEXT ===')
      );
      expect(prompt).toContain('## Elena');
      expect(prompt).toContain('Description:\n1girl, elena, silver hair');
      expect(request.systemPrompt).toContain(
        '**Dedicated NovelAI Tags (Overrides Writing Guidelines for Appearance):**'
      );
      expect(request.systemPrompt).toContain(
        'Copy those dedicated tags verbatim for that character.'
      );
      expect(request.systemPrompt).toContain(
        'Subject count exception (multi-character scenes)'
      );
      expect(request.systemPrompt).toContain(
        'this rule overrides the Character Details, Character Consistency, and multi-character appearance-description instructions'
      );
      expect(request.systemPrompt).toContain(
        'The first prompt copies those tags verbatim without adding new appearance descriptions, then adds scene, lighting, and quality tags.'
      );
      expect(request.systemPrompt).not.toContain(
        "Context provided Elena's appearance, which was used in the first prompt."
      );
    });

    it('omits the character section when no card is available', async () => {
      vi.mocked(mockContext.generateRaw).mockResolvedValue(`---PROMPT---
TEXT: target prompt
INSERT_AFTER: Target
INSERT_BEFORE: message
REASONING: Target message only
---END---`);

      await generatePromptsForMessage(
        'Hello there.',
        mockContext,
        mockSettings
      );

      const request = vi.mocked(mockContext.generateRaw).mock.calls[0][0];
      const prompt = String(request.prompt);
      expect(prompt).not.toContain('=== CHARACTERS ===');
      expect(prompt).toContain('=== CURRENT MESSAGE ===');
    });

    it('reports stage callbacks through the LLM call', async () => {
      vi.mocked(mockContext.generateRaw).mockResolvedValue(
        '---PROMPT---\nTEXT: tag\nINSERT_AFTER: a\nINSERT_BEFORE: b\n---END---'
      );
      const stages: string[] = [];

      await generatePromptsForMessage(
        'message text',
        mockContext,
        mockSettings,
        {
          callbacks: {onStage: stage => stages.push(stage)},
        }
      );

      expect(stages).toEqual(['preparing', 'requesting', 'parsing']);
    });

    it('forwards the abort signal through the LLM call', async () => {
      const sendRequest = vi.fn().mockResolvedValue({
        content:
          '---PROMPT---\nTEXT: tag\nINSERT_AFTER: a\nINSERT_BEFORE: b\n---END---',
      });
      mockContext = {
        mainApi: 'openai',
        ChatCompletionService: {
          presetToGeneratePayload: vi.fn().mockResolvedValue({}),
          sendRequest,
        },
      } as unknown as SillyTavernContext;
      const controller = new AbortController();

      await generatePromptsForMessage(
        'message text',
        mockContext,
        mockSettings,
        {signal: controller.signal}
      );

      expect(sendRequest).toHaveBeenCalledWith({}, true, controller.signal);
    });

    it('reports diagnostics and raw response for refusal-style output', async () => {
      const refusal = 'Sorry, I cannot generate prompts for that.';
      vi.mocked(mockContext.generateRaw).mockResolvedValue(refusal);
      const rawResponses: string[] = [];
      const diagnosticsList: PromptParseDiagnostics[] = [];

      await generatePromptsForMessage(
        'message text',
        mockContext,
        mockSettings,
        {
          callbacks: {
            onRawResponse: raw => rawResponses.push(raw),
            onDiagnostics: diagnostics => diagnosticsList.push(diagnostics),
          },
        }
      );

      expect(rawResponses).toEqual([refusal]);
      expect(diagnosticsList).toEqual([
        {hasPromptMarker: false, blockCount: 0, validCount: 0, skipped: []},
      ]);
    });

    it('reports skipped blocks that miss required fields', async () => {
      vi.mocked(mockContext.generateRaw).mockResolvedValue(
        '---PROMPT---\nTEXT: orphan tag\n---END---'
      );
      const diagnosticsList: PromptParseDiagnostics[] = [];

      const suggestions = await generatePromptsForMessage(
        'message text',
        mockContext,
        mockSettings,
        {callbacks: {onDiagnostics: d => diagnosticsList.push(d)}}
      );

      expect(suggestions).toHaveLength(0);
      const diagnostics = diagnosticsList[0];
      expect(diagnostics.blockCount).toBe(1);
      expect(diagnostics.validCount).toBe(0);
      expect(diagnostics.skipped).toHaveLength(1);
      expect(diagnostics.skipped[0].reason).toBe('missing-fields');
      expect(diagnostics.skipped[0].fields).toContain('INSERT_AFTER');
      expect(diagnostics.skipped[0].fields).toContain('INSERT_BEFORE');
      expect(diagnostics.skipped[0].preview).toContain('orphan tag');
    });
  });
});
