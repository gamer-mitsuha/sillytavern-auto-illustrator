/**
 * Tests for the character-card reference included in Independent API prompts.
 */

import {describe, expect, it, vi} from 'vitest';
import {buildCharacterReference} from './character_reference';
import {log} from './logger';

function context(
  overrides: Partial<SillyTavernContext> = {}
): SillyTavernContext {
  return overrides as SillyTavernContext;
}

describe('buildCharacterReference', () => {
  it('includes the active character fields and omits empty ones', async () => {
    const result = await buildCharacterReference(
      context({
        characterId: 0,
        name1: 'Alex',
        characters: [
          {
            name: 'Elena',
            description: '1girl, elena, long silver hair',
            personality: '',
            scenario: 'A mountain road',
            data: {creator_notes: 'Keep the silver hair tag'},
          },
        ],
        powerUserSettings: {persona_description: '1boy, short black hair'},
      })
    );

    expect(result).toContain('=== CHARACTERS ===');
    expect(result).toContain('## Elena');
    expect(result).toContain('Description:\n1girl, elena, long silver hair');
    expect(result).not.toContain('Personality:');
    expect(result).toContain('Scenario:\nA mountain road');
    expect(result).toContain("Creator's notes:\nKeep the silver hair tag");
    expect(result).toContain('## User: Alex');
    expect(result).toContain('Description:\n1boy, short black hair');
    expect(result.indexOf('## Elena')).toBeLessThan(
      result.indexOf('## User: Alex')
    );
  });

  it('accepts a numeric string character id and rejects leading zeros', async () => {
    const characters = [
      {name: 'Elena', description: '1girl, elena, silver hair'},
      {name: 'Mira', description: '1girl, mira, black hair'},
    ];

    const selected = await buildCharacterReference(
      context({
        characterId: '0',
        characters,
      })
    );
    expect(selected).toContain('## Elena');
    expect(selected).not.toContain('## Mira');

    const rejected = await buildCharacterReference(
      context({
        characterId: '01',
        characters,
      })
    );
    expect(rejected).toBe('');
  });

  it('uses the chat scenario override for a single character', async () => {
    const result = await buildCharacterReference(
      context({
        this_chid: 0,
        characters: [
          {
            name: 'Elena',
            description: 'A traveler',
            scenario: 'Card scenario',
          },
        ],
        chatMetadata: {scenario: 'Chat scenario'},
      })
    );

    expect(result).toContain('Scenario:\nChat scenario');
    expect(result).not.toContain('Card scenario');
  });

  it('substitutes character and user names in card text', async () => {
    const substituteParams = vi.fn(
      (
        text: string,
        options?: {name1Override?: string | null; name2Override?: string | null}
      ) =>
        text
          .replaceAll('{{char}}', options?.name2Override ?? '')
          .replaceAll('{{user}}', options?.name1Override ?? '')
    );

    const result = await buildCharacterReference(
      context({
        characterId: 0,
        name1: 'Alex',
        characters: [
          {
            name: 'Elena',
            description: '{{char}} stands beside {{user}}',
          },
        ],
        substituteParams,
      })
    );

    expect(result).toContain('Description:\nElena stands beside Alex');
    expect(substituteParams).toHaveBeenCalledWith(
      '{{char}} stands beside {{user}}',
      expect.objectContaining({
        name1Override: 'Alex',
        name2Override: 'Elena',
        replaceCharacterCard: false,
      })
    );
  });

  it('includes enabled group members and loads shallow cards', async () => {
    const characters = [
      {
        name: 'Elena',
        avatar: 'elena.png',
        description: 'stale',
        shallow: true,
      },
      {
        name: 'Disabled',
        avatar: 'off.png',
        description: 'should not appear',
      },
      {
        name: 'Mira',
        avatar: 'mira.png',
        description: 'mira desc',
        scenario: 'Mira scenario',
      },
    ];
    const getOneCharacter = vi.fn(async (avatar: string) => {
      const index = characters.findIndex(
        character => character.avatar === avatar
      );
      characters[index] = {
        ...characters[index],
        shallow: false,
        description: 'full elena',
      };
    });

    const result = await buildCharacterReference(
      context({
        groupId: 'group-1',
        characters,
        groups: [
          {
            id: 'group-1',
            members: ['elena.png', 'off.png', 'mira.png'],
            disabled_members: ['off.png'],
          },
        ],
        chatMetadata: {scenario: 'Shared road'},
        getOneCharacter,
      })
    );

    expect(getOneCharacter).toHaveBeenCalledWith('elena.png');
    expect(result).toContain('Current scenario:\nShared road');
    expect(result).toContain('## Elena');
    expect(result).toContain('Description:\nfull elena');
    expect(result).toContain('## Mira');
    expect(result).toContain('Scenario:\nMira scenario');
    expect(result).not.toContain('should not appear');
    expect(result).not.toContain('## Disabled');
    expect(result.indexOf('Current scenario:')).toBeLessThan(
      result.indexOf('## Elena')
    );
  });

  it('expands macros in a group chat scenario override', async () => {
    const substituteParams = vi.fn(
      (
        text: string,
        options?: {name1Override?: string | null; name2Override?: string | null}
      ) =>
        text
          .replaceAll('{{user}}', options?.name1Override ?? '')
          .replaceAll('{{char}}', options?.name2Override ?? '')
    );

    const result = await buildCharacterReference(
      context({
        groupId: 'group-1',
        name1: 'Alex',
        name2: 'Elena',
        characters: [
          {
            name: 'Elena',
            avatar: 'elena.png',
            description: '1girl, elena',
          },
        ],
        groups: [
          {
            id: 'group-1',
            members: ['elena.png'],
          },
        ],
        chatMetadata: {scenario: '{{user}} travels with {{char}}'},
        substituteParams,
      })
    );

    expect(result).toContain('Current scenario:\nAlex travels with Elena');
    expect(result).not.toContain('{{user}}');
    expect(result).not.toContain('{{char}}');
  });

  it('keeps the available card when loading a shallow character fails', async () => {
    const result = await buildCharacterReference(
      context({
        characterId: 0,
        characters: [
          {
            name: 'Elena',
            avatar: 'elena.png',
            description: 'partial description',
            shallow: true,
          },
        ],
        getOneCharacter: vi.fn(async () => {
          throw new Error('offline');
        }),
      })
    );

    expect(result).toContain('Description:\npartial description');
  });

  it('warns and keeps available fields when getOneCharacter silently leaves the card shallow', async () => {
    const warnSpy = vi
      .spyOn(log.getLogger('auto-illustrator'), 'warn')
      .mockImplementation(() => {});

    try {
      const result = await buildCharacterReference(
        context({
          characterId: 0,
          characters: [
            {
              name: 'Elena',
              avatar: 'elena.png',
              data: {creator_notes: 'Keep silver hair'},
              shallow: true,
            },
          ],
          getOneCharacter: vi.fn(async () => {
            // Matches SillyTavern getOneCharacter returning without replacing on HTTP error
          }),
        })
      );

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Full character card was not loaded'),
        'elena.png'
      );
      expect(result).toContain('## Elena');
      expect(result).toContain("Creator's notes:\nKeep silver hair");
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('returns an empty string when no character or persona is available', async () => {
    const result = await buildCharacterReference(context({}));

    expect(result).toBe('');
  });
});
