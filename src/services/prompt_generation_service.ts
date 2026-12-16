/**
 * Prompt Generation Service
 * Generates image prompts using a separate LLM call
 */

import {buildCharacterReference} from '../character_reference';
import {createLogger} from '../logger';
import promptGenerationTemplate from '../presets/prompt_generation.md';
import type {PromptSuggestion} from '../prompt_insertion';
import {generateTextWithOptionalModelOverride} from './llm_generation_service';

const logger = createLogger('PromptGenService');

/**
 * Builds user prompt with context from previous messages
 * Format: === CONTEXT === ... === CURRENT MESSAGE === ...
 *
 * @param context - SillyTavern context
 * @param currentMessageText - The message to generate prompts for
 * @param contextMessageCount - Number of previous messages to include as context
 * @returns Formatted user prompt with context
 */
function buildUserPromptWithContext(
  context: SillyTavernContext,
  currentMessageText: string,
  contextMessageCount: number,
  targetMessageId?: number
): string {
  // Get recent chat history before the target message.
  const chat = context.chat || [];
  const fallbackMessageId = chat.length - 1;
  const currentMessageId =
    targetMessageId !== undefined &&
    targetMessageId >= 0 &&
    targetMessageId < chat.length
      ? targetMessageId
      : fallbackMessageId;
  const startIndex = Math.max(0, currentMessageId - contextMessageCount);
  const recentMessages = chat.slice(startIndex, currentMessageId);

  let contextText = '';
  if (recentMessages.length > 0 && contextMessageCount > 0) {
    contextText = recentMessages
      .map(msg => {
        const name = msg.name || (msg.is_user ? 'User' : 'Assistant');
        const text = msg.mes || '';
        return `${name}: ${text}`;
      })
      .join('\n\n');
  } else {
    contextText = '(No previous messages)';
  }

  return `=== CONTEXT ===
${contextText}

=== CURRENT MESSAGE ===
${currentMessageText}`;
}

/**
 * Parses LLM response and extracts prompt suggestions
 * Expects plain text delimiter format:
 * ---PROMPT---
 * TEXT: ...
 * INSERT_AFTER: ...
 * INSERT_BEFORE: ...
 * REASONING: ...
 * ---END---
 *
 * @param llmResponse - Raw LLM response text
 * @returns Parsed suggestions plus diagnostics for the status panel
 */
function parsePromptSuggestions(llmResponse: string): {
  suggestions: PromptSuggestion[];
  diagnostics: PromptParseDiagnostics;
} {
  const diagnostics: PromptParseDiagnostics = {
    hasPromptMarker: false,
    blockCount: 0,
    validCount: 0,
    skipped: [],
  };
  try {
    // Strip markdown code blocks if present
    let cleanedResponse = llmResponse.trim();
    if (cleanedResponse.startsWith('```')) {
      cleanedResponse = cleanedResponse.replace(/^```[a-z]*\s*\n?/, '');
      cleanedResponse = cleanedResponse.replace(/\n?```\s*$/, '');
      cleanedResponse = cleanedResponse.trim();
    }
    diagnostics.hasPromptMarker = cleanedResponse.includes('---PROMPT---');

    // Split by ---PROMPT--- delimiter
    const promptBlocks = cleanedResponse.split('---PROMPT---');
    const validSuggestions: PromptSuggestion[] = [];

    for (const block of promptBlocks) {
      // Skip empty blocks or the part before first ---PROMPT---
      if (!block.trim() || !block.includes('TEXT:')) {
        continue;
      }
      diagnostics.blockCount += 1;

      // Stop at ---END--- marker if present
      const blockContent = block.split('---END---')[0];

      // Extract fields using regex - more robust than split
      const textMatch = blockContent.match(/^TEXT:\s*(.+?)$/m);
      const insertAfterMatch = blockContent.match(/^INSERT_AFTER:\s*(.+?)$/m);
      const insertBeforeMatch = blockContent.match(/^INSERT_BEFORE:\s*(.+?)$/m);
      const reasoningMatch = blockContent.match(/^REASONING:\s*(.+?)$/m);

      // Check required fields
      if (!textMatch || !insertAfterMatch || !insertBeforeMatch) {
        const missingFields = [];
        if (!textMatch) missingFields.push('TEXT');
        if (!insertAfterMatch) missingFields.push('INSERT_AFTER');
        if (!insertBeforeMatch) missingFields.push('INSERT_BEFORE');
        logger.warn(
          `Skipping prompt block with missing required fields: ${missingFields.join(', ')}`
        );
        logger.debug('Block content preview:', blockContent.substring(0, 200));
        diagnostics.skipped.push({
          reason: 'missing-fields',
          fields: missingFields,
          preview: blockContent.substring(0, 200),
        });
        continue;
      }

      const text = textMatch[1].trim();
      const insertAfter = insertAfterMatch[1].trim();
      const insertBefore = insertBeforeMatch[1].trim();
      const reasoning = reasoningMatch ? reasoningMatch[1].trim() : undefined;

      // Check non-empty
      if (!text || !insertAfter || !insertBefore) {
        const emptyFields = [];
        if (!text) emptyFields.push('TEXT');
        if (!insertAfter) emptyFields.push('INSERT_AFTER');
        if (!insertBefore) emptyFields.push('INSERT_BEFORE');
        logger.warn(
          `Skipping prompt block with empty fields: ${emptyFields.join(', ')}`
        );
        logger.debug('Block content preview:', blockContent.substring(0, 200));
        diagnostics.skipped.push({
          reason: 'empty-fields',
          fields: emptyFields,
          preview: blockContent.substring(0, 200),
        });
        continue;
      }

      validSuggestions.push({
        text,
        insertAfter,
        insertBefore,
        reasoning,
      });
    }

    logger.info(
      `Parsed ${validSuggestions.length} valid suggestions from LLM response`
    );
    diagnostics.validCount = validSuggestions.length;
    return {suggestions: validSuggestions, diagnostics};
  } catch (error) {
    logger.error('Failed to parse LLM response:', error);
    logger.debug('Raw response:', llmResponse);
    diagnostics.parseError =
      error instanceof Error ? error.message : String(error);
    return {suggestions: [], diagnostics};
  }
}

/**
 * Generates image prompts for a message using separate LLM call
 *
 * Uses context.generateRaw() to analyze the message text and suggest
 * image prompts with context-based insertion points.
 *
 * @param messageText - The complete message text to analyze
 * @param context - SillyTavern context
 * @param settings - Extension settings
 * @returns Array of prompt suggestions, or empty array on failure
 *
 * @example
 * const suggestions = await generatePromptsForMessage(
 *   "She walked through the forest under the pale moonlight.",
 *   context,
 *   settings
 * );
 * // Returns: [{
 * //   text: "1girl, forest, moonlight, highly detailed",
 * //   insertAfter: "through the forest",
 * //   insertBefore: "under the pale"
 * // }]
 */
export interface PromptParseDiagnostics {
  hasPromptMarker: boolean;
  blockCount: number;
  validCount: number;
  skipped: Array<{
    reason: 'missing-fields' | 'empty-fields';
    fields: string[];
    preview: string;
  }>;
  parseError?: string;
}

export interface PromptGenerationCallbacks {
  onStage?: (
    stage: 'preparing' | 'requesting' | 'streaming' | 'parsing'
  ) => void;
  onTransport?: (info: {streaming: boolean; model: string}) => void;
  onDelta?: (text: string, reasoning: string) => void;
  onRawResponse?: (raw: string) => void;
  onDiagnostics?: (diagnostics: PromptParseDiagnostics) => void;
}

export interface GeneratePromptsForMessageOptions {
  targetMessageId?: number;
  callbacks?: PromptGenerationCallbacks;
  /** Aborts the in-flight LLM request. */
  signal?: AbortSignal;
}

export async function generatePromptsForMessage(
  messageText: string,
  context: SillyTavernContext,
  settings: AutoIllustratorSettings,
  options: GeneratePromptsForMessageOptions = {}
): Promise<PromptSuggestion[]> {
  const callbacks = options.callbacks;
  callbacks?.onStage?.('preparing');
  logger.info('Generating image prompts using separate LLM call');
  logger.debug(`Message length: ${messageText.length} characters`);

  // Build system prompt with all instructions from template
  let systemPrompt = promptGenerationTemplate;

  // Replace FREQUENCY_GUIDELINES with user's custom or default
  const frequencyGuidelines = settings.llmFrequencyGuidelines || '';
  systemPrompt = systemPrompt.replace(
    '{{FREQUENCY_GUIDELINES}}',
    frequencyGuidelines
  );

  // Replace PROMPT_WRITING_GUIDELINES with user's custom or default
  const promptWritingGuidelines = settings.llmPromptWritingGuidelines || '';
  systemPrompt = systemPrompt.replace(
    '{{PROMPT_WRITING_GUIDELINES}}',
    promptWritingGuidelines
  );

  const contextMessageCount = settings.contextMessageCount || 10;
  const messagePrompt = buildUserPromptWithContext(
    context,
    messageText,
    contextMessageCount,
    options.targetMessageId
  );
  const characterReference = await buildCharacterReference(context);
  const userPrompt = characterReference
    ? `${characterReference}\n\n${messagePrompt}`
    : messagePrompt;

  logger.debug('Calling LLM for prompt generation');
  logger.debug('Context message count:', contextMessageCount);
  logger.debug('User prompt length:', userPrompt.length);
  logger.trace('User prompt:', userPrompt);

  // Call LLM without chat context.
  let llmResponse: string;
  try {
    llmResponse = await generateTextWithOptionalModelOverride(
      context,
      systemPrompt,
      userPrompt,
      settings.llmPromptModelId,
      {
        signal: options.signal,
        onTransport: info => callbacks?.onTransport?.(info),
        onStage: stage => callbacks?.onStage?.(stage),
        onDelta: (text, reasoning) => callbacks?.onDelta?.(text, reasoning),
      }
    );

    logger.debug('LLM response received');
    logger.trace('Raw LLM response:', llmResponse);
  } catch (error) {
    logger.error('LLM generation failed:', error);
    throw error;
  }

  // Parse response
  callbacks?.onRawResponse?.(llmResponse);
  callbacks?.onStage?.('parsing');
  const {suggestions, diagnostics} = parsePromptSuggestions(llmResponse);
  callbacks?.onDiagnostics?.(diagnostics);

  if (suggestions.length === 0) {
    logger.warn('LLM returned no valid suggestions');
    return [];
  }

  // Apply maxPromptsPerMessage limit
  const maxPrompts = settings.maxPromptsPerMessage || 5;
  if (suggestions.length > maxPrompts) {
    logger.info(
      `Limiting prompts from ${suggestions.length} to ${maxPrompts} (maxPromptsPerMessage)`
    );
    return suggestions.slice(0, maxPrompts);
  }

  logger.info(
    `Successfully generated ${suggestions.length} prompt suggestions`
  );

  // Log suggestions for debugging
  suggestions.forEach((s, i) => {
    logger.debug(`Suggestion ${i + 1}:`, {
      text: s.text.substring(0, 60) + (s.text.length > 60 ? '...' : ''),
      after: s.insertAfter.substring(0, 30),
      before: s.insertBefore.substring(0, 30),
      reasoning: s.reasoning,
    });
  });

  return suggestions;
}
