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

import type {PromptRegistry} from './prompt_manager';

const mockSillyTavern = {
  getContext: vi.fn(),
} as unknown as typeof SillyTavern;

global.SillyTavern = mockSillyTavern;

const GENERATED_IMG =
  '<img src="/user/images/test%20img.png" alt="a cat" title="AI generated image: a cat" class="auto-illustrator-img" data-prompt-id="p1" style="width: 100%;" />';
const MARKER =
  '<!-- auto-illustrator:promptId=p1,imageUrl=/user/images/test%20img.png -->';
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

  it('clears images, unlinks registry entries, and saves once on the last message', async () => {
    const {message, registry} = createContextWithImage();

    const result = await clearAllGeneratedImages();

    expect(result).toEqual({removedImages: 1, affectedMessages: 1});
    expect(message.mes).not.toContain('auto-illustrator-img');
    // Registry unlinked so reconciliation does not restore the image
    expect(registry.nodes['p1'].generatedImages).toEqual([]);
    expect(registry.imageToPromptId).toEqual({});
    // Rendered with a single save (skipSave only for non-last messages)
    expect(renderMessageUpdate).toHaveBeenCalledTimes(1);
    expect(renderMessageUpdate).toHaveBeenCalledWith(0, {skipSave: false});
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

  it('removes the button when disabled or container is missing', () => {
    appendSendForm();
    updateClearChatImagesButton(createSettings(true));

    updateClearChatImagesButton(createSettings(false));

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
});
