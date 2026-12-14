/**
 * Builds the character-card reference included in Independent API prompt generation.
 * The block is reference material for appearance and NovelAI tags. It is not a scene.
 */

import {createLogger} from './logger';

const logger = createLogger('CharacterReference');

const SECTION_HEADER = `=== CHARACTERS ===
Reference only. Do not illustrate this section.
Do not use this text for INSERT_AFTER or INSERT_BEFORE.
If a character's Description includes dedicated NovelAI tags, copy those tags verbatim for that character instead of writing new appearance descriptions (adjusting only the scene-level subject count in multi-character scenes).`;

interface CharacterRecord {
  name?: string;
  avatar?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  creatorcomment?: string;
  shallow?: boolean;
  data?: {
    creator_notes?: string;
  };
}

interface GroupRecord {
  id?: string;
  members?: string[];
  disabled_members?: string[];
}

interface MacroOptions {
  name1Override?: string;
  name2Override?: string;
  replaceCharacterCard: false;
}

/**
 * Reads one text field and drops blank values.
 * @param value - Field value from a character card or persona
 * @returns Trimmed text, or an empty string when the field is missing
 */
function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Reads the active chat scenario override.
 * SillyTavern exposes the same object as chatMetadata and chat_metadata.
 * @param context - SillyTavern context
 * @returns Trimmed scenario override, or an empty string
 */
function readChatScenario(context: SillyTavernContext): string {
  const primary = readText(context.chatMetadata?.scenario);
  if (primary) {
    return primary;
  }
  return readText(context.chat_metadata?.scenario);
}

/**
 * Substitutes {{char}} and {{user}} without expanding character-card macros.
 * @param context - SillyTavern context
 * @param text - Raw card text
 * @param characterName - Name used for {{char}}
 * @returns Expanded text, or the original text when substitution is unavailable
 */
function expandMacros(
  context: SillyTavernContext,
  text: string,
  characterName?: string
): string {
  const trimmed = text.trim();
  if (!trimmed || typeof context.substituteParams !== 'function') {
    return trimmed;
  }

  const options: MacroOptions = {replaceCharacterCard: false};
  const userName = readText(context.name1);
  if (userName) {
    options.name1Override = userName;
  }
  if (characterName) {
    options.name2Override = characterName;
  }

  const replaced = context.substituteParams(trimmed, options);
  return typeof replaced === 'string' ? replaced.trim() : trimmed;
}

/**
 * Loads a shallow character card in place.
 * A failed load keeps the fields already present on the character.
 * @param context - SillyTavern context
 * @param character - Character that may still be a shallow list entry
 * @returns The full character when loading succeeds, otherwise the original
 */
async function ensureCharacterLoaded(
  context: SillyTavernContext,
  character: CharacterRecord
): Promise<CharacterRecord> {
  if (!character.shallow || !character.avatar) {
    return character;
  }
  if (typeof context.getOneCharacter !== 'function') {
    return character;
  }

  try {
    await context.getOneCharacter(character.avatar);
  } catch (error) {
    logger.warn('Failed to load full character card:', error);
    return character;
  }

  const refreshed = (context.characters ?? []).find(
    (candidate: CharacterRecord) => candidate?.avatar === character.avatar
  );
  if (!refreshed || refreshed.shallow) {
    logger.warn(
      'Full character card was not loaded (still shallow):',
      character.avatar
    );
    return character;
  }
  return refreshed;
}

/**
 * Formats one character or the user persona.
 * Empty fields are omitted. A card with no remaining text is omitted.
 * @param heading - Block heading, including the leading markdown heading
 * @param fields - Labeled card fields in display order
 * @returns Formatted block, or undefined when every field is empty
 */
function formatBlock(
  heading: string,
  fields: Array<[string, string]>
): string | undefined {
  const filled = fields.filter(([, value]) => value.trim().length > 0);
  if (filled.length === 0) {
    return undefined;
  }

  const body = filled
    .map(([label, value]) => `${label}:\n${value.trim()}`)
    .join('\n\n');
  return `${heading}\n${body}`;
}

/**
 * Formats one character card.
 * Description comes first because dedicated NovelAI tags are written there.
 * @param context - SillyTavern context
 * @param character - Character card to format
 * @param scenario - Scenario text already chosen for this character
 * @returns Formatted character block, or undefined when the card has no text
 */
function formatCharacter(
  context: SillyTavernContext,
  character: CharacterRecord,
  scenario: string
): string | undefined {
  const name = readText(character.name) || 'Character';
  const creatorNotes =
    readText(character.data?.creator_notes) ||
    readText(character.creatorcomment);

  return formatBlock(`## ${name}`, [
    [
      'Description',
      expandMacros(context, readText(character.description), name),
    ],
    [
      'Personality',
      expandMacros(context, readText(character.personality), name),
    ],
    ['Scenario', expandMacros(context, scenario, name)],
    ["Creator's notes", expandMacros(context, creatorNotes, name)],
  ]);
}

/**
 * Returns the selected group when this chat is a group chat.
 * @param context - SillyTavern context
 * @returns The selected group, or undefined for a single-character chat
 */
function selectedGroup(context: SillyTavernContext): GroupRecord | undefined {
  const groupId = readText(context.groupId);
  if (!groupId) {
    return undefined;
  }
  return (context.groups ?? []).find(
    (group: GroupRecord) => String(group?.id ?? '') === groupId
  );
}

/**
 * Resolves a character by SillyTavern's character id.
 * Numeric strings such as "0" are accepted. Leading zeros such as "01" are
 * rejected, matching characters[id] array lookup.
 * @param characters - Loaded character list
 * @param rawId - characterId or this_chid from SillyTavern
 * @returns The character at that index, or undefined when the id is unusable
 */
function characterAt(
  characters: CharacterRecord[],
  rawId: unknown
): CharacterRecord | undefined {
  const index =
    typeof rawId === 'number'
      ? rawId
      : typeof rawId === 'string' && /^(0|[1-9]\d*)$/.test(rawId)
        ? Number(rawId)
        : Number.NaN;
  if (!Number.isInteger(index) || index < 0 || index >= characters.length) {
    return undefined;
  }
  return characters[index];
}

/**
 * Resolves the single active character.
 * @param context - SillyTavern context
 * @returns The active character, or undefined when no character is selected
 */
function soloCharacter(
  context: SillyTavernContext
): CharacterRecord | undefined {
  const characters = context.characters ?? [];
  const rawId =
    context.characterId !== undefined && context.characterId !== null
      ? context.characterId
      : context.this_chid;
  return characterAt(characters, rawId);
}

/**
 * Collects character cards for this request.
 * Group chats contribute each enabled member. Single chats contribute the
 * active character, using the chat scenario override when one is set.
 * @param context - SillyTavern context
 * @returns Character blocks and a group-level scenario override, if any
 */
async function collectCharacters(context: SillyTavernContext): Promise<{
  blocks: string[];
  currentScenario: string;
}> {
  const group = selectedGroup(context);
  const members = group?.members ?? [];

  if (group && members.length > 0) {
    const disabled = new Set(group.disabled_members ?? []);
    const blocks: string[] = [];
    for (const avatar of members) {
      if (disabled.has(avatar)) {
        continue;
      }
      const character = (context.characters ?? []).find(
        (candidate: CharacterRecord) => candidate?.avatar === avatar
      );
      if (!character) {
        continue;
      }
      const loaded = await ensureCharacterLoaded(context, character);
      const block = formatCharacter(context, loaded, readText(loaded.scenario));
      if (block) {
        blocks.push(block);
      }
    }
    return {blocks, currentScenario: readChatScenario(context)};
  }

  const character = soloCharacter(context);
  if (!character) {
    return {blocks: [], currentScenario: ''};
  }

  const loaded = await ensureCharacterLoaded(context, character);
  const scenarioOverride = readChatScenario(context);
  const block = formatCharacter(
    context,
    loaded,
    scenarioOverride || readText(loaded.scenario)
  );
  return {blocks: block ? [block] : [], currentScenario: ''};
}

/**
 * Builds the character reference placed before chat context.
 * @param context - SillyTavern context
 * @returns The characters section, or an empty string when nothing is available
 *
 * @example
 * const reference = await buildCharacterReference(context);
 * // === CHARACTERS ===
 * // ## Elena
 * // Description:
 * // 1girl, elena, long silver hair
 */
export async function buildCharacterReference(
  context: SillyTavernContext
): Promise<string> {
  const {blocks, currentScenario} = await collectCharacters(context);
  const persona = expandMacros(
    context,
    readText(context.powerUserSettings?.persona_description),
    readText(context.name2)
  );
  const userName = readText(context.name1) || 'User';
  const userBlock = formatBlock(`## User: ${userName}`, [
    ['Description', persona],
  ]);

  const parts = [...blocks];
  const expandedScenario = expandMacros(
    context,
    currentScenario,
    readText(context.name2)
  );
  if (expandedScenario && parts.length > 0) {
    parts.unshift(`Current scenario:\n${expandedScenario}`);
  }
  if (userBlock) {
    parts.push(userBlock);
  }
  if (parts.length === 0) {
    return '';
  }

  logger.debug(`Including ${blocks.length} character card(s) in prompt`);
  return [SECTION_HEADER, ...parts].join('\n\n');
}
