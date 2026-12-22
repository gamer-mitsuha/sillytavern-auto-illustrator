import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {
  removeGeneratedImagesFromText,
  clearAllGeneratedImages,
  updateClearChatImagesButton,
  removeClearChatImagesButton,
  CLEAR_CHAT_IMAGES_BUTTON_CLASS,
} from './clear_chat_images';
import {sessionManager} from './session_manager';
import {hasAnyIndependentApiGenerationPending} from './message_handler';
import {getRegistry} from './prompt_manager';
import {renderMessageUpdate} from './utils/message_renderer';
import {saveMetadata} from './metadata';

vi.mock('./logger', () => ({
  createLogger: () => ({
    trace: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock('./i18n', () => ({
  t: vi.fn((key: string) => key),
}));

vi.mock('./session_manager', () => ({
  sessionManager: {
    isActive: vi.fn(),
  },
}));

vi.mock('./message_handler', () => ({
  hasAnyIndependentApiGenerationPending: vi.fn(),
}));

vi.mock('./prompt_manager', () => ({
  getRegistry: vi.fn(),
}));

vi.mock('./utils/message_renderer', () => ({
  renderMessageUpdate: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./metadata', () => ({
  saveMetadata: vi.fn().mockResolvedValue(undefined),
}));

import type {PromptRegistry} from './prompt_manager';

const mockSillyTavern = {
  getContext: vi.fn(),
} as unknown as typeof SillyTavern;

global.SillyTavern = mockSillyTavern;

const GENERATED_IMG =
  '<img src="/user/images/test%20img.png" alt="a cat" title="AI generated image: a cat" class="auto-illustrator-img" data-prompt-id="p1" style="width: 100%;" />';
// createMarker stores the already-normalized (decoded) URL, so real markers
// contain a literal space here, not %20.
const MARKER =
  '<!-- auto-illustrator:promptId=p1,imageUrl=/user/images/test img.png -->';
const PROMPT_TAG = '<!--img-prompt="a cat"-->';
const FAILED_IMG =
  '<img src="data:image/svg+xml;utf8,#p2" alt="a dog" title="Image generation failed" class="auto-illustrator-img" data-prompt-id="p2" data-failed-placeholder="true" style="width: 10%;" />';

function createRegistry(imageUrl: string, promptId: string): PromptRegistry {
  return {
    nodes: {
      [promptId]: {
        id: promptId,
        messageId: 0,
        promptIndex: 0,
        text: 'a cat',
        parentId: null,
        childIds: [],
        generatedImages: [imageUrl],
        metadata: {createdAt: 0, lastUsedAt: 0, source: 'streaming'},
      },
    },
    imageToPromptId: {[imageUrl]: promptId},
    rootPromptIds: [promptId],
  };
}

describe('removeGeneratedImagesFromText', () => {
  it('removes the generated img tag and its marker but keeps the prompt tag', () => {
    const text = `Story text.\n${MARKER}\n${GENERATED_IMG}\nMore text. ${PROMPT_TAG}`;

    const result = removeGeneratedImagesFromText(text);

    expect(result.removedCount).toBe(1);
    expect(result.text).not.toContain('auto-illustrator-img');
    expect(result.text).not.toContain('auto-illustrator:promptId');
    expect(result.text).toContain(PROMPT_TAG);
    expect(result.text).toContain('Story text.');
    expect(result.text).toContain('More text.');
  });

  it('removes failed placeholders together with successful images', () => {
    const text = `${PROMPT_TAG}\n${FAILED_IMG}`;

    const result = removeGeneratedImagesFromText(text);

    expect(result.removedCount).toBe(1);
    expect(result.text).not.toContain('auto-illustrator-img');
  });

  it('collects normalized URLs of removed images (decoding HTML entities)', () => {
    const text = `${MARKER}\n${GENERATED_IMG}`;

    const result = removeGeneratedImagesFromText(text);

    expect(result.removedUrls).toEqual(['/user/images/test img.png']);
  });

  it('removes orphaned markers even when no plugin image is present', () => {
    const text = `Text. ${MARKER} Tail.`;

    const result = removeGeneratedImagesFromText(text);

    expect(result.removedCount).toBe(0);
    expect(result.text).not.toContain('auto-illustrator:promptId');
    // The marker's URL is still collected so the registry gets unlinked
    expect(result.removedUrls).toEqual(['/user/images/test img.png']);
  });

  it('collects the marker URL even when it differs from the img src', () => {
    // Replace-mode regeneration replaces the img but leaves the old marker;
    // both URLs must be collected so neither can be restored.
    const staleMarker =
      '<!-- auto-illustrator:promptId=p1,imageUrl=/user/images/old img.png -->';
    const text = `${staleMarker}\n${GENERATED_IMG}`;

    const result = removeGeneratedImagesFromText(text);

    expect(result.removedUrls).toEqual([
      '/user/images/old img.png',
      '/user/images/test img.png',
    ]);
  });

  it('returns the original text unchanged when there is nothing to remove', () => {
    const text = `Plain story. ${PROMPT_TAG} <img src="/other.png" class="inline-image">`;

    const result = removeGeneratedImagesFromText(text);

    expect(result.text).toBe(text);
    expect(result.removedCount).toBe(0);
    expect(result.removedUrls).toEqual([]);
  });

  it('does not touch images without the plugin class', () => {
    const text = '<img src="/user-upload.png" class="mes_img">';

    const result = removeGeneratedImagesFromText(text);

    expect(result.text).toBe(text);
    expect(result.removedCount).toBe(0);
  });
});

describe('clearAllGeneratedImages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    vi.mocked(sessionManager.isActive).mockReturnValue(false);
    vi.mocked(hasAnyIndependentApiGenerationPending).mockReturnValue(false);
    vi.mocked(renderMessageUpdate).mockResolvedValue(undefined);
    vi.mocked(saveMetadata).mockResolvedValue(undefined);
    global.toastr = {
      success: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
    } satisfies Toastr;
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  function createContextWithImage() {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);

    const message = {
      mes: `Story. ${MARKER}\n${GENERATED_IMG}`,
      is_user: false,
    };
    const context = {
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext;
    mockSillyTavern.getContext = vi.fn().mockReturnValue(context);
    return {context, message, registry};
  }

  it('clears images, unlinks registry entries, and saves once at the end', async () => {
    const {message, registry} = createContextWithImage();

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 1, affectedMessages: 1});
    expect(message.mes).not.toContain('auto-illustrator-img');
    // Registry unlinked so reconciliation does not restore the image
    expect(registry.nodes['p1'].generatedImages).toEqual([]);
    expect(registry.imageToPromptId).toEqual({});
    // Rendered without per-message saves; one save after the loop
    expect(renderMessageUpdate).toHaveBeenCalledTimes(1);
    expect(renderMessageUpdate).toHaveBeenCalledWith(0, {skipSave: true});
    expect(saveMetadata).toHaveBeenCalledTimes(1);
  });

  it('renders every affected message with a single final save', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const messages = [
      {mes: `Story. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
      {mes: `More. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
    ];
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: messages,
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 2, affectedMessages: 2});
    expect(renderMessageUpdate).toHaveBeenCalledTimes(2);
    expect(renderMessageUpdate).toHaveBeenNthCalledWith(1, 0, {skipSave: true});
    expect(renderMessageUpdate).toHaveBeenNthCalledWith(2, 1, {skipSave: true});
    expect(saveMetadata).toHaveBeenCalledTimes(1);
  });

  it('unlinks marker URLs from the registry even when the img is already gone', async () => {
    const registry = createRegistry('/user/images/old img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    // Replace-mode regeneration leaves a marker carrying the old URL; the
    // user may later delete the img in the ST editor, orphaning the marker.
    const markerOnly =
      '<!-- auto-illustrator:promptId=p1,imageUrl=/user/images/old img.png -->';
    const message = {mes: `Story. ${markerOnly}`, is_user: false};
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 0, affectedMessages: 1});
    expect(message.mes).not.toContain('auto-illustrator:promptId');
    // Registry must be unlinked so reconciliation does not restore the image
    expect(registry.nodes['p1'].generatedImages).toEqual([]);
    expect(registry.imageToPromptId).toEqual({});
  });

  it('clears generated images from every swipe variant without double-counting mirrors', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    // SillyTavern reloads mes from swipes[swipe_id] when the user swipes;
    // uncleared variants would bring the images back. swipes[0] mirrors mes
    // (syncMesToSwipe, swipe_id = 0) and must not be counted twice; swipes[1]
    // is a genuinely different variant with its own image occurrence.
    const displayed = `V0. ${MARKER}\n${GENERATED_IMG}`;
    const message = {
      mes: displayed,
      swipes: [displayed, `V2. ${MARKER}\n${GENERATED_IMG}`],
      swipe_id: 0,
      is_user: false,
    };
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 2, affectedMessages: 1});
    expect(message.mes).not.toContain('auto-illustrator-img');
    expect(message.swipes[0]).not.toContain('auto-illustrator-img');
    expect(message.swipes[1]).not.toContain('auto-illustrator-img');
    expect(registry.imageToPromptId).toEqual({});
  });

  it('reports images that exist only in a non-active swipe variant', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    // Current variant is plain; the image only exists in swipe #1
    // (swipe_id = 0, so swipes[0] is the active mirror and has no image)
    const message = {
      mes: 'V0 plain.',
      swipes: ['V0 plain.', `V2. ${MARKER}\n${GENERATED_IMG}`],
      swipe_id: 0,
      is_user: false,
    };
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 1, affectedMessages: 1});
    expect(message.swipes[1]).not.toContain('auto-illustrator-img');
    expect(registry.imageToPromptId).toEqual({});
  });

  it('counts an identical-text swipe that is not the active mirror', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    // ST mirrors mes into swipes[swipe_id] only. swipes[0] coincidentally has
    // the same text as mes but is a separate variant (swipe_id = 1): its
    // images are genuinely removed and must be counted, not skipped as a
    // mirror.
    const displayed = `V0. ${MARKER}\n${GENERATED_IMG}`;
    const message = {
      mes: displayed,
      swipes: [displayed, 'Other variant without images.'],
      swipe_id: 1,
      is_user: false,
    };
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 2, affectedMessages: 1});
    expect(message.mes).not.toContain('auto-illustrator-img');
    expect(message.swipes[0]).not.toContain('auto-illustrator-img');
    expect(registry.imageToPromptId).toEqual({});
  });

  it('does not re-normalize marker URLs containing a literal percent sign', async () => {
    // createMarker normalizes once (%25 -> %), so a filename with a literal
    // '%' is stored raw in the marker. Re-running normalizeImageUrl on the
    // parsed value would throw URIError / double-decode and either abort the
    // clear or miss the registry key.
    const percentUrl = '/user/images/100% sure.png';
    const registry = createRegistry(percentUrl, 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const markerOnly = `<!-- auto-illustrator:promptId=p1,imageUrl=${percentUrl} -->`;
    const message = {mes: `Story. ${markerOnly}`, is_user: false};
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 0, affectedMessages: 1});
    expect(message.mes).not.toContain('auto-illustrator:promptId');
    expect(registry.nodes['p1'].generatedImages).toEqual([]);
    expect(registry.imageToPromptId).toEqual({});
  });

  it('aborts rendering when the user switches chats mid-clear', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const clearedMessages = [
      {mes: `A. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
      {mes: `B. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
    ];
    const clearedContext = {
      chat: clearedMessages,
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext;
    const otherContext = {
      chat: [{mes: 'New chat message.', is_user: false}],
      chatMetadata: {},
    } as unknown as SillyTavernContext;
    // Entry + render guard for message 0 still see the cleared chat; the
    // render guard for message 1 sees the newly opened chat.
    mockSillyTavern.getContext = vi
      .fn()
      .mockReturnValueOnce(clearedContext)
      .mockReturnValueOnce(clearedContext)
      .mockReturnValue(otherContext);

    const result = await clearAllGeneratedImages();

    expect(result).toBeNull();
    // Only the first message rendered (skipSave); no event/save ran against
    // the newly opened chat.
    expect(renderMessageUpdate).toHaveBeenCalledTimes(1);
    expect(renderMessageUpdate).toHaveBeenCalledWith(0, {skipSave: true});
    expect(saveMetadata).not.toHaveBeenCalled();
  });

  it('aborts rendering when a chat switch reuses the same chat array', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const messages = [
      {mes: `A. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
      {mes: `B. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
    ];
    const context = {
      chat: messages,
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
      chatId: 'chat-a',
    } as unknown as SillyTavernContext;
    // SillyTavern keeps the global chat array and replaces its contents in
    // place when switching chats, reassigning chat_metadata and the chat id.
    // Simulate the switch after the first render.
    vi.mocked(renderMessageUpdate).mockImplementationOnce(async () => {
      messages.splice(0, messages.length, {
        mes: 'New chat message.',
        is_user: false,
      });
      context.chatMetadata = {};
      context.chatId = 'chat-b';
    });
    mockSillyTavern.getContext = vi.fn().mockReturnValue(context);

    const result = await clearAllGeneratedImages();

    expect(result).toBeNull();
    expect(renderMessageUpdate).toHaveBeenCalledTimes(1);
    expect(renderMessageUpdate).toHaveBeenCalledWith(0, {skipSave: true});
    expect(saveMetadata).not.toHaveBeenCalled();
  });

  it('continues clearing when same-chat edits shift message indices', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const messages = [
      {mes: `A. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
      {mes: `B. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
    ];
    const context = {
      chat: messages,
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
      chatId: 'chat-a',
    } as unknown as SillyTavernContext;
    // Inserting a message during the awaited render shifts the remaining
    // affected message to a new index within the same chat.
    vi.mocked(renderMessageUpdate).mockImplementationOnce(async () => {
      messages.unshift({mes: 'Inserted message.', is_user: true});
    });
    mockSillyTavern.getContext = vi.fn().mockReturnValue(context);

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 2, affectedMessages: 2});
    expect(renderMessageUpdate).toHaveBeenCalledTimes(2);
    expect(renderMessageUpdate).toHaveBeenNthCalledWith(1, 0, {skipSave: true});
    expect(renderMessageUpdate).toHaveBeenNthCalledWith(2, 2, {skipSave: true});
    expect(saveMetadata).toHaveBeenCalledTimes(1);
  });

  it('skips messages deleted mid-clear and still saves once', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const messages = [
      {mes: `A. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
      {mes: `B. ${MARKER}\n${GENERATED_IMG}`, is_user: false},
    ];
    const context = {
      chat: messages,
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
      chatId: 'chat-a',
    } as unknown as SillyTavernContext;
    // Deleting the second affected message during the first render leaves it
    // missing from the same chat; the remaining work still saves.
    vi.mocked(renderMessageUpdate).mockImplementationOnce(async () => {
      messages.splice(1, 1);
    });
    mockSillyTavern.getContext = vi.fn().mockReturnValue(context);

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 2, affectedMessages: 2});
    expect(renderMessageUpdate).toHaveBeenCalledTimes(1);
    expect(renderMessageUpdate).toHaveBeenCalledWith(0, {skipSave: true});
    expect(saveMetadata).toHaveBeenCalledTimes(1);
  });

  it('returns zeros without rendering when the chat has no generated images', async () => {
    vi.mocked(getRegistry).mockReturnValue(createRegistry('/x.png', 'p9'));
    const context = {
      chat: [{mes: 'Plain message without images.', is_user: false}],
      chatMetadata: {},
    } as unknown as SillyTavernContext;
    mockSillyTavern.getContext = vi.fn().mockReturnValue(context);

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 0, affectedMessages: 0});
    expect(renderMessageUpdate).not.toHaveBeenCalled();
  });

  it('aborts with a warning while a generation session is active', async () => {
    const {message} = createContextWithImage();
    vi.mocked(sessionManager.isActive).mockReturnValue(true);

    const result = await clearAllGeneratedImages();

    expect(result).toBeNull();
    expect(message.mes).toContain('auto-illustrator-img');
    expect(renderMessageUpdate).not.toHaveBeenCalled();
    expect(toastr.warning).toHaveBeenCalled();
  });

  it('aborts with a warning while Independent API prompt generation is pending', async () => {
    const {message} = createContextWithImage();
    vi.mocked(hasAnyIndependentApiGenerationPending).mockReturnValue(true);

    const result = await clearAllGeneratedImages();

    expect(result).toBeNull();
    expect(message.mes).toContain('auto-illustrator-img');
    expect(renderMessageUpdate).not.toHaveBeenCalled();
    expect(toastr.warning).toHaveBeenCalled();
  });
});

describe('updateClearChatImagesButton', () => {
  function createSettings(enabled: boolean): AutoIllustratorSettings {
    return {enabled} as unknown as AutoIllustratorSettings;
  }

  function appendSendForm(): HTMLElement {
    const form = document.createElement('div');
    form.id = 'rightSendForm';
    document.body.append(form);
    return form;
  }

  beforeEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
    vi.mocked(sessionManager.isActive).mockReturnValue(false);
    vi.mocked(hasAnyIndependentApiGenerationPending).mockReturnValue(false);
    vi.mocked(renderMessageUpdate).mockResolvedValue(undefined);
    global.confirm = vi.fn().mockReturnValue(true);
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('adds the button to the chat input bar when enabled', () => {
    appendSendForm();

    updateClearChatImagesButton(createSettings(true));

    expect(
      document.querySelectorAll(`.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`)
    ).toHaveLength(1);
  });

  it('is idempotent and does not add duplicate buttons', () => {
    appendSendForm();

    updateClearChatImagesButton(createSettings(true));
    updateClearChatImagesButton(createSettings(true));

    expect(
      document.querySelectorAll(`.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`)
    ).toHaveLength(1);
  });

  it('removes the button when the extension is disabled', () => {
    appendSendForm();
    updateClearChatImagesButton(createSettings(true));

    updateClearChatImagesButton(createSettings(false));

    expect(
      document.querySelectorAll(`.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`)
    ).toHaveLength(0);
  });

  it('does not add the button when the container is missing', () => {
    // No #rightSendForm / #nonQRFormItems in the DOM
    updateClearChatImagesButton(createSettings(true));

    expect(
      document.querySelectorAll(`.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`)
    ).toHaveLength(0);
  });

  it('clears chat images on click after confirmation', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const message = {
      mes: `Story. ${MARKER}\n${GENERATED_IMG}`,
      is_user: false,
    };
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);
    global.toastr = {
      success: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
    } satisfies Toastr;

    appendSendForm();
    updateClearChatImagesButton(createSettings(true));
    const button = document.querySelector(
      `.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`
    ) as HTMLButtonElement;
    button.click();
    await vi.waitFor(() => {
      expect(toastr.success).toHaveBeenCalled();
    });
    expect(message.mes).not.toContain('auto-illustrator-img');
    expect(global.confirm).toHaveBeenCalled();
  });

  it('does nothing on click when the user cancels the confirmation', () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const message = {
      mes: `Story. ${MARKER}\n${GENERATED_IMG}`,
      is_user: false,
    };
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);
    global.toastr = {
      success: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
    } satisfies Toastr;
    global.confirm = vi.fn().mockReturnValue(false);

    appendSendForm();
    updateClearChatImagesButton(createSettings(true));
    const button = document.querySelector(
      `.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`
    ) as HTMLButtonElement;
    button.click();

    expect(message.mes).toContain('auto-illustrator-img');
    expect(renderMessageUpdate).not.toHaveBeenCalled();
  });

  it('warns without opening the confirmation dialog while generation is in progress', () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const message = {
      mes: `Story. ${MARKER}\n${GENERATED_IMG}`,
      is_user: false,
    };
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);
    global.toastr = {
      success: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
    } satisfies Toastr;
    vi.mocked(sessionManager.isActive).mockReturnValue(true);

    appendSendForm();
    updateClearChatImagesButton(createSettings(true));
    const button = document.querySelector(
      `.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`
    ) as HTMLButtonElement;
    button.click();

    expect(toastr.warning).toHaveBeenCalledWith(
      'toast.cannotClearImagesWhileGenerating',
      'extensionName'
    );
    expect(global.confirm).not.toHaveBeenCalled();
    expect(renderMessageUpdate).not.toHaveBeenCalled();
  });

  it('shows an info toast without confirmation when there is nothing to clear', () => {
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [{mes: 'Plain message without images.', is_user: false}],
      chatMetadata: {},
    } as unknown as SillyTavernContext);
    global.toastr = {
      success: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
    } satisfies Toastr;

    appendSendForm();
    updateClearChatImagesButton(createSettings(true));
    const button = document.querySelector(
      `.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`
    ) as HTMLButtonElement;
    button.click();

    expect(toastr.info).toHaveBeenCalledWith(
      'toast.noGeneratedImagesInChat',
      'extensionName'
    );
    expect(global.confirm).not.toHaveBeenCalled();
    expect(renderMessageUpdate).not.toHaveBeenCalled();
  });

  it('disables the button while a clear operation is running', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const message = {
      mes: `Story. ${MARKER}\n${GENERATED_IMG}`,
      is_user: false,
    };
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);
    global.toastr = {
      success: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
    } satisfies Toastr;

    const renderGate = Promise.withResolvers<void>();
    vi.mocked(renderMessageUpdate).mockImplementation(() => renderGate.promise);

    appendSendForm();
    updateClearChatImagesButton(createSettings(true));
    const button = document.querySelector(
      `.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`
    ) as HTMLButtonElement;
    button.click();

    await vi.waitFor(() => expect(button.disabled).toBe(true));
    button.click(); // concurrent clicks are ignored while running
    expect(renderMessageUpdate).toHaveBeenCalledTimes(1);

    renderGate.resolve();
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    expect(toastr.success).toHaveBeenCalled();
  });

  it('shows an error toast when clearing fails', async () => {
    const registry = createRegistry('/user/images/test img.png', 'p1');
    vi.mocked(getRegistry).mockReturnValue(registry);
    const message = {
      mes: `Story. ${MARKER}\n${GENERATED_IMG}`,
      is_user: false,
    };
    mockSillyTavern.getContext = vi.fn().mockReturnValue({
      chat: [message],
      chatMetadata: {auto_illustrator: {promptRegistry: registry}},
    } as unknown as SillyTavernContext);
    global.toastr = {
      success: vi.fn(),
      info: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
    } satisfies Toastr;
    vi.mocked(renderMessageUpdate).mockRejectedValue(
      new Error('render failed')
    );

    appendSendForm();
    updateClearChatImagesButton(createSettings(true));
    const button = document.querySelector(
      `.${CLEAR_CHAT_IMAGES_BUTTON_CLASS}`
    ) as HTMLButtonElement;
    button.click();

    await vi.waitFor(() =>
      expect(toastr.error).toHaveBeenCalledWith(
        'toast.failedToClearImages',
        'extensionName'
      )
    );
    expect(button.disabled).toBe(false);
  });
});
