/**
 * Tests for Prompt Generation Status Panel
 */

type StatusModule = typeof import('./prompt_generation_status');
type PanelModule = typeof import('./prompt_generation_panel');

interface PanelModules {
  status: StatusModule;
  panel: PanelModule;
}

async function loadModules(): Promise<PanelModules> {
  // Dynamic import is required: vi.resetModules() only affects future
  // imports, so static imports would freeze the panel's `initialized` flag
  // and the status store across tests.
  vi.resetModules();
  const status = await import('./prompt_generation_status');
  const panel = await import('./prompt_generation_panel');
  return {status, panel};
}

describe('prompt_generation_panel', () => {
  let modules: PanelModules;

  beforeEach(async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    modules = await loadModules();
  });

  afterEach(async () => {
    modules.status.dismissAllPromptGenerationRuns();
    // Let the throttled render run so timers/intervals get cleaned up.
    await vi.advanceTimersByTimeAsync(150);
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('renders a visible panel with the run output', () => {
    const runId = modules.status.startPromptGenerationRun({
      messageId: 3,
      source: 'manual',
    });
    modules.status.updatePromptGenerationRun(runId, {
      stage: 'streaming',
      output: 'streamed output',
      model: 'kimi',
      streaming: true,
    });
    modules.panel.initializePromptGenerationPanel();

    const root = document.getElementById('ai-prompt-gen-panel');
    expect(root).not.toBeNull();
    expect(root?.classList.contains('is-visible')).toBe(true);
    // t() is not initialized in tests, so it returns the key itself.
    expect(root?.textContent).toContain('promptGen.message');
    expect(root?.querySelector('.ai-prompt-gen-output')?.textContent).toBe(
      'streamed output'
    );
  });

  it('keeps failed runs visible with error details and no spinner', () => {
    const runId = modules.status.startPromptGenerationRun({
      messageId: 1,
      source: 'automatic',
    });
    modules.status.failPromptGenerationRun(runId, {
      stage: 'requesting',
      message: 'API exploded',
    });
    modules.panel.initializePromptGenerationPanel();

    const root = document.getElementById('ai-prompt-gen-panel');
    const card = root?.querySelector('.ai-prompt-gen-run');
    expect(root?.classList.contains('is-visible')).toBe(true);
    expect(card).not.toBeNull();
    const error = card?.querySelector(
      '.ai-prompt-gen-error'
    ) as HTMLElement | null;
    expect(error?.hidden).toBe(false);
    expect(
      card?.querySelector('.ai-prompt-gen-error-message')?.textContent
    ).toBe('API exploded');
    const spinner = card?.querySelector('.fa-spinner') as HTMLElement | null;
    expect(spinner?.hidden).toBe(true);
  });

  it('auto-dismisses successful runs after 8 seconds', async () => {
    const runId = modules.status.startPromptGenerationRun({
      messageId: 1,
      source: 'automatic',
    });
    modules.status.finishPromptGenerationRun(runId, {
      outcome: 'success',
      promptCount: 1,
      insertedCount: 1,
    });
    modules.panel.initializePromptGenerationPanel();

    await vi.advanceTimersByTimeAsync(7999);
    expect(modules.status.getPromptGenerationRun(runId)).toBeDefined();

    await vi.advanceTimersByTimeAsync(1);
    // The panel render is throttled to 100ms after the dismissal.
    await vi.advanceTimersByTimeAsync(100);

    expect(modules.status.getPromptGenerationRun(runId)).toBeUndefined();
    const root = document.getElementById('ai-prompt-gen-panel');
    expect(root?.classList.contains('is-visible')).toBe(false);
  });

  it('keeps warning runs after 8 seconds', async () => {
    const runId = modules.status.startPromptGenerationRun({
      messageId: 1,
      source: 'automatic',
    });
    modules.status.finishPromptGenerationRun(runId, {
      outcome: 'warning',
      promptCount: 0,
      insertedCount: 0,
      warning: 'promptGen.warning.noPrompts',
    });
    modules.panel.initializePromptGenerationPanel();

    await vi.advanceTimersByTimeAsync(8100);

    expect(modules.status.getPromptGenerationRun(runId)).toBeDefined();
    const root = document.getElementById('ai-prompt-gen-panel');
    expect(root?.classList.contains('is-visible')).toBe(true);
    expect(
      root?.querySelector('.ai-prompt-gen-warning')?.textContent
    ).toContain('promptGen.warning');
  });

  it('dismisses a card on dismiss button click', async () => {
    const runId = modules.status.startPromptGenerationRun({
      messageId: 1,
      source: 'manual',
    });
    modules.panel.initializePromptGenerationPanel();

    const button = document.querySelector(
      '[data-action="dismiss"]'
    ) as HTMLButtonElement;
    button.click();

    await vi.advanceTimersByTimeAsync(100);

    expect(modules.status.getPromptGenerationRun(runId)).toBeUndefined();
    expect(document.querySelector('.ai-prompt-gen-run')).toBeNull();
  });

  it('writes LLM output as text, never as HTML', () => {
    const malicious = '<img onerror="alert(1)" src=x> plain text';
    const runId = modules.status.startPromptGenerationRun({
      messageId: 1,
      source: 'manual',
    });
    modules.status.updatePromptGenerationRun(runId, {
      stage: 'streaming',
      output: malicious,
    });
    modules.panel.initializePromptGenerationPanel();

    const root = document.getElementById('ai-prompt-gen-panel');
    expect(root?.querySelectorAll('img')).toHaveLength(0);
    expect(root?.querySelector('.ai-prompt-gen-output')?.textContent).toBe(
      malicious
    );
  });

  it('hides the transport label until the transport is resolved', async () => {
    const runId = modules.status.startPromptGenerationRun({
      messageId: 1,
      source: 'manual',
    });
    modules.panel.initializePromptGenerationPanel();

    const root = document.getElementById('ai-prompt-gen-panel');
    expect(
      root?.querySelector('.ai-prompt-gen-meta')?.textContent
    ).not.toContain('promptGen.nonStreaming');

    modules.status.updatePromptGenerationRun(runId, {
      streaming: false,
      model: 'kimi',
    });
    await vi.advanceTimersByTimeAsync(100);

    expect(root?.querySelector('.ai-prompt-gen-meta')?.textContent).toContain(
      'promptGen.nonStreaming'
    );
  });

  it('shows copied feedback on the copy button and restores it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: {writeText},
      configurable: true,
    });
    const runId = modules.status.startPromptGenerationRun({
      messageId: 1,
      source: 'manual',
    });
    modules.status.updatePromptGenerationRun(runId, {
      stage: 'streaming',
      output: 'abc',
      streaming: true,
    });
    modules.panel.initializePromptGenerationPanel();

    const button = document.querySelector(
      '[data-action="copy"]'
    ) as HTMLButtonElement;
    button.click();

    await vi.advanceTimersByTimeAsync(100);
    expect(button.title).toBe('promptGen.copied');
    expect(button.getAttribute('aria-label')).toBe('promptGen.copied');

    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(100);
    expect(button.title).toBe('promptGen.copy');
    expect(button.getAttribute('aria-label')).toBe('promptGen.copy');
  });

  it('preserves the output scroll position after streaming ends', async () => {
    const runId = modules.status.startPromptGenerationRun({
      messageId: 1,
      source: 'manual',
    });
    modules.status.updatePromptGenerationRun(runId, {
      stage: 'streaming',
      output: 'streamed output',
      streaming: true,
    });
    modules.panel.initializePromptGenerationPanel();
    await vi.advanceTimersByTimeAsync(100);

    // jsdom has no layout: scrollHeight/clientHeight stay 0, so set a manual
    // offset representing the reader's scroll position.
    const output = document.querySelector(
      '.ai-prompt-gen-output'
    ) as HTMLElement;
    output.scrollTop = 42;

    modules.status.updatePromptGenerationRun(runId, {
      stage: 'inserting',
      promptCount: 1,
    });
    // The elapsed timer re-renders active runs every second.
    await vi.advanceTimersByTimeAsync(1000);

    expect(output.scrollTop).toBe(42);
  });

  it('restarts the copied feedback window on a second copy click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: {writeText},
      configurable: true,
    });
    const runId = modules.status.startPromptGenerationRun({
      messageId: 1,
      source: 'manual',
    });
    modules.status.failPromptGenerationRun(runId, {
      stage: 'requesting',
      message: 'boom',
    });
    modules.status.updatePromptGenerationRun(runId, {output: 'abc'});
    modules.panel.initializePromptGenerationPanel();

    const button = document.querySelector(
      '[data-action="copy"]'
    ) as HTMLButtonElement;

    button.click();
    await vi.advanceTimersByTimeAsync(100);
    expect(button.title).toBe('promptGen.copied');

    await vi.advanceTimersByTimeAsync(1500);
    button.click();
    await vi.advanceTimersByTimeAsync(100);

    // 2.2s since the first click: the first timer would have restored the
    // label by now if the second click had not cleared it.
    await vi.advanceTimersByTimeAsync(500);
    expect(button.title).toBe('promptGen.copied');

    // 2s after the second click: the restarted window ends.
    await vi.advanceTimersByTimeAsync(1400);
    await vi.advanceTimersByTimeAsync(100);
    expect(button.title).toBe('promptGen.copy');
  });
});
