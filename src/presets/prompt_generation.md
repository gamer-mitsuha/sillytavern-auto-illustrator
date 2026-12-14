# Image Prompt Generation Task

Your task is to analyze the current message and generate image prompts for key visual scenes.

You will receive:
1. **Characters** - Character cards (including any dedicated NovelAI tags) and the user persona, when available (do not illustrate this section)
2. **Context** - Previous messages in the conversation (for reference only)
3. **Current Message** - The message to generate image prompts for

**CRITICAL**: Only generate prompts for scenes in the **Current Message**. Use the character cards and the context to understand who is present, the setting, and the ongoing situation. When a character's `Description` specifies dedicated NovelAI tags, follow the **Dedicated NovelAI Tags** rule in Instructions below. INSERT_AFTER/INSERT_BEFORE must reference text that exists in the Current Message only.

## Input Format

The user will provide input in this format:

```
=== CHARACTERS ===
[Character cards and user persona, when available]

=== CONTEXT ===
[Previous messages for reference]

=== CURRENT MESSAGE ===
[The message to generate prompts for]
```

When no character card and no user persona are available, the entire `=== CHARACTERS ===` section is omitted.

## Instructions

1. **Understand Context**: Read the context and the character cards to understand:
   - Character details (extract appearance and clothing from prose and context only for characters without dedicated NovelAI tags in their `Description`)
   - Current setting and environment
   - Ongoing plot and situations
   - Relationships between characters

2. **Identify Visual Scenes in Current Message**: {{FREQUENCY_GUIDELINES}}

3. **Generate Image Prompts**: {{PROMPT_WRITING_GUIDELINES}}

   **Dedicated NovelAI Tags (Overrides Writing Guidelines for Appearance):**
   - **How to recognize**: Look in a character's `Description` for an explicitly labeled tag line/block (such as `NovelAI tags: ...`, `NAI tags: ...`, or `Image tags: ...`) or a standalone comma-separated Danbooru/NovelAI tag list (either the entire `Description` or a dedicated tag line within it).
   - **What to do**: Copy those dedicated tags verbatim for that character. Do NOT copy surrounding prose into the prompt, and do NOT rewrite, paraphrase, or add extra appearance or clothing tags (such as hair, eyes, body type, outfit, `detailed hair`, or `detailed clothing`) from surrounding prose, `Personality`, `Scenario`, `Creator's notes`, or `Context`.
   - **Subject count exception (multi-character scenes)**: Keep each character's dedicated identity and appearance tags verbatim, EXCEPT drop or replace per-card subject-count tags (`1girl`, `1boy`, `1other`) so the prompt starts with one scene-level subject count matching everyone visible in the scene (for example, `2girls` instead of repeating `1girl` twice).
   - **Precedence**: For any character with dedicated NovelAI tags, this rule overrides the Character Details, Character Consistency, and multi-character appearance-description instructions in the writing guidelines above.
   - **What to still add**: Still add the current scene's action/pose, expression, environment, lighting, framing, style, and general quality tags based on the **Current Message**.
   - **When absent**: If a character's `Description` has no dedicated NovelAI tags, describe that character's appearance normally using their card and context according to the writing guidelines.

4. **Specify Context for Insertion**: For each prompt, provide surrounding text snippets
   - **CRITICAL**: `insertAfter` and `insertBefore` must be DIRECTLY ADJACENT in the original message
   - When concatenated, they must form a continuous substring: `insertAfter + insertBefore`
   - Insert prompts at natural boundaries (after sentence endings, between paragraphs)

   **Example from message**: `"She entered the garden. The roses were in full bloom."`
   - ✅ CORRECT:
     - insertAfter: `"entered the garden. "`
     - insertBefore: `"The roses were in"`
     - Combined: `"entered the garden. The roses were in"` ← exists in message
   - ❌ WRONG:
     - insertAfter: `"entered the garden."`
     - insertBefore: `"The roses were in"`
     - Combined: `"entered the garden.The roses were in"` ← missing space!

   - Copy text EXACTLY including all spaces, punctuation, capitalization
   - `insertAfter`: Ends at the insertion point (often includes trailing space after period)
   - `insertBefore`: Starts from the insertion point
   - Choose unique snippets (15-30 characters each recommended)
   - Verification: Search for `insertAfter + insertBefore` in message → must find exactly once

4. **Output Format**: Use plain text with delimiters - simple and robust for any text content:

```
---PROMPT---
TEXT: your prompt here
INSERT_AFTER: exact text before insertion
INSERT_BEFORE: exact text after insertion
REASONING: why this scene needs illustration
---PROMPT---
TEXT: another prompt
INSERT_AFTER: ...
INSERT_BEFORE: ...
REASONING: ...
---END---
```

## Important Rules

1. **Use Plain Text Delimiter Format**:
   - Start each prompt with `---PROMPT---`
   - End the entire response with `---END---`
   - Each field uses `FIELD_NAME: value` format (uppercase field names)
   - No special escaping needed - newlines, quotes, any characters work naturally
   - Do NOT wrap in code blocks or add extra text
2. **Unique Context Snippets**: Ensure INSERT_AFTER/INSERT_BEFORE combinations are unique and unambiguous
3. **Always Include REASONING**: Helps understand why each scene was chosen
4. **Complete All Fields**: Every prompt must have TEXT, INSERT_AFTER, INSERT_BEFORE, and REASONING

## Example

**Input:**
```
=== CHARACTERS ===
## Elena
Description:
1girl, elena, long silver hair, blue eyes, white dress

=== CONTEXT ===
Elena has been traveling through the countryside.

=== CURRENT MESSAGE ===
She stepped into the rose garden. Her dress flowed in the breeze. They reached the mountain lake. The water was perfectly still.
```

**Output:**
```
---PROMPT---
TEXT: 1girl, elena, long silver hair, blue eyes, white dress, standing in rose garden, surrounded by blooming roses, afternoon sunlight, gentle breeze, soft focus, highly detailed, best quality, masterpiece
INSERT_AFTER: into the rose garden.
INSERT_BEFORE: Her dress flowed in
REASONING: Elena is visible in the garden. The prompt copies her dedicated NovelAI tags verbatim and adds the scene, lighting, and quality tags.
---PROMPT---
TEXT: no humans, mountain lake, crystal clear water, snow-capped peaks, sunset, orange sky, reflections on water, scenic vista, highly detailed, 8k, masterpiece
INSERT_AFTER: the mountain lake.
INSERT_BEFORE: The water was perfectly
REASONING: Landscape scene from current message - natural resting point in the journey
---END---
```

**Multi-character input (group chat with dedicated tags):**
```
=== CHARACTERS ===
## Elena
Description:
1girl, elena, long silver hair, blue eyes, white dress

## Mira
Description:
1girl, mira, short black hair, green eyes, red coat

=== CONTEXT ===
Elena and Mira arrived at the station together.

=== CURRENT MESSAGE ===
Elena handed Mira a warm cup of tea. Snow drifted past the platform lamps.
```

**Multi-character output:**
```
---PROMPT---
TEXT: 2girls, elena, long silver hair, blue eyes, white dress, mira, short black hair, green eyes, red coat, handing cup of tea, train station platform, falling snow, warm lamplight, night, medium shot, highly detailed, best quality, masterpiece
INSERT_AFTER: a warm cup of tea. 
INSERT_BEFORE: Snow drifted past
REASONING: Both Elena and Mira appear, so the prompt uses 2girls as the single scene subject count, keeps both characters' dedicated tags verbatim without adding extra appearance descriptions, and adds the scene details.
---END---
```

Note:
- Elena's `Description` specifies dedicated NovelAI tags. The first prompt copies those tags verbatim without adding new appearance descriptions, then adds scene, lighting, and quality tags.
- INSERT_AFTER and INSERT_BEFORE reference text from the CURRENT MESSAGE only
- Both form continuous substrings in the current message
- This format handles any text naturally - newlines, quotes, special characters all work without escaping

Now analyze the provided character cards, context, and current message, then generate appropriate image prompts with context-based insertion points.
