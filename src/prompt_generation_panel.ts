/**
 * Prompt Generation Status Panel
 * Floating panel showing live LLM prompt-generation runs: stage, elapsed time,
 * model, streaming raw output, and failure/refusal diagnostics.
 */

import {t} from './i18n';
import {
  dismissPromptGenerationRun,
  getPromptGenerationRuns,
  type PromptGenerationRun,
  subscribePromptGenerationRuns,
} from './prompt_generation_status';

const RENDER_INTERVAL_MS = 100;
const ELAPSED_INTERVAL_MS = 1000;
const AUTO_HIDE_DELAY_MS = 8000;
const COPIED_FEEDBACK_MS = 2000;

interface CardRefs {
  root: HTMLElement;
  title: HTMLElement;
  stage: HTMLElement;
  stageSpinner: HTMLElement | null;
  stageLabel: HTMLElement;
  elapsed: HTMLElement;
  meta: HTMLElement;
  warning: HTMLElement;
  error: HTMLElement;
  errorStage: HTMLElement;
  errorMessage: HTMLElement;
  diagnostics: HTMLElement;
  outputLabel: HTMLElement;
  output: HTMLElement;
  reasoningLabel: HTMLElement;
  reasoning: HTMLElement;
  copyButton: HTMLElement;
  dismissButton: HTMLElement;
  autoHideTimer: ReturnType<typeof setTimeout> | undefined;
  copiedResetTimer: ReturnType<typeof setTimeout> | undefined;
}

let initialized = false;
let root: HTMLElement | null = null;
const cards = new Map<string, CardRefs>();
let renderTimer: ReturnType<typeof setTimeout> | null = null;
let elapsedTimer: ReturnType<typeof setInterval> | null = null;

function scheduleRender(): void {
  if (renderTimer !== null) {
    return;
  }
  renderTimer = setTimeout(() => {
    renderTimer = null;
    render();
  }, RENDER_INTERVAL_MS);
}

function buildCard(): CardRefs {
  const runRoot = document.createElement('div');
  runRoot.className = 'ai-prompt-gen-run';

  const header = document.createElement('div');
  header.className = 'ai-prompt-gen-header';

  const title = document.createElement('span');
  title.className = 'ai-prompt-gen-title';
  const stage = document.createElement('span');
  stage.className = 'ai-prompt-gen-stage';
  const stageSpinner = document.createElement('i');
  stageSpinner.className = 'fa-solid fa-spinner fa-spin';
  const stageLabel = document.createElement('span');
  stageLabel.className = 'ai-prompt-gen-stage-label';
  const elapsed = document.createElement('span');
  elapsed.className = 'ai-prompt-gen-elapsed';

  const actions = document.createElement('div');
  actions.className = 'ai-prompt-gen-actions';
  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'menu_button menu_button_icon ai-prompt-gen-btn-copy';
  copyButton.dataset.action = 'copy';
  const copyIcon = document.createElement('i');
  copyIcon.className = 'fa-solid fa-copy';
  copyButton.appendChild(copyIcon);
  const dismissButton = document.createElement('button');
  dismissButton.type = 'button';
  dismissButton.className =
    'menu_button menu_button_icon ai-prompt-gen-btn-dismiss';
  dismissButton.dataset.action = 'dismiss';
  const dismissIcon = document.createElement('i');
  dismissIcon.className = 'fa-solid fa-xmark';
  dismissButton.appendChild(dismissIcon);
  actions.appendChild(copyButton);
  actions.appendChild(dismissButton);

  header.appendChild(title);
  header.appendChild(stage);
  stage.appendChild(stageSpinner);
  stage.appendChild(stageLabel);
  header.appendChild(elapsed);
  header.appendChild(actions);

  const meta = document.createElement('div');
  meta.className = 'ai-prompt-gen-meta';

  const warning = document.createElement('div');
  warning.className = 'ai-prompt-gen-warning';
  warning.hidden = true;

  const error = document.createElement('div');
  error.className = 'ai-prompt-gen-error';
  error.hidden = true;
  const errorStage = document.createElement('div');
  errorStage.className = 'ai-prompt-gen-error-stage';
  const errorMessage = document.createElement('div');
  errorMessage.className = 'ai-prompt-gen-error-message';
  error.appendChild(errorStage);
  error.appendChild(errorMessage);

  const diagnostics = document.createElement('div');
  diagnostics.className = 'ai-prompt-gen-diagnostics';
  diagnostics.hidden = true;

  const outputLabel = document.createElement('div');
  outputLabel.className = 'ai-prompt-gen-output-label';
  const output = document.createElement('pre');
  output.className = 'ai-prompt-gen-output';
  output.setAttribute('aria-live', 'off');

  const reasoningLabel = document.createElement('div');
  reasoningLabel.className = 'ai-prompt-gen-reasoning-label';
  reasoningLabel.hidden = true;
  const reasoning = document.createElement('pre');
  reasoning.className = 'ai-prompt-gen-reasoning';
  reasoning.setAttribute('aria-live', 'off');
  reasoning.hidden = true;

  runRoot.appendChild(header);
  runRoot.appendChild(meta);
  runRoot.appendChild(warning);
  runRoot.appendChild(error);
  runRoot.appendChild(diagnostics);
  runRoot.appendChild(outputLabel);
  runRoot.appendChild(output);
  runRoot.appendChild(reasoningLabel);
  runRoot.appendChild(reasoning);

  return {
    root: runRoot,
    title,
    stage,
    stageSpinner,
    stageLabel,
    elapsed,
    meta,
    warning,
    error,
    errorStage,
    errorMessage,
    diagnostics,
    outputLabel,
    output,
    reasoningLabel,
    reasoning,
    copyButton,
    dismissButton,
    autoHideTimer: undefined,
    copiedResetTimer: undefined,
  };
}

function renderDiagnostics(run: PromptGenerationRun, card: CardRefs): void {
  const diagnostics = run.diagnostics;
  if (!diagnostics) {
    card.diagnostics.hidden = true;
    card.diagnostics.textContent = '';
    return;
  }
  let text: string;
  if (!diagnostics.hasPromptMarker) {
    text = t('promptGen.diagnostics.noMarker');
  } else {
    text = t('promptGen.diagnostics.blocks', {
      blockCount: diagnostics.blockCount,
      validCount: diagnostics.validCount,
    });
    if (diagnostics.skipped.length > 0) {
      const reasons = [
        ...new Set(
          diagnostics.skipped.map(skipped =>
            t(
              skipped.reason === 'missing-fields'
                ? 'promptGen.diagnostics.reasonMissingFields'
                : 'promptGen.diagnostics.reasonEmptyFields'
            )
          )
        ),
      ].join(', ');
      text += ` · ${t('promptGen.diagnostics.skipped', {
        count: diagnostics.skipped.length,
        reasons,
      })}`;
    }
    if (diagnostics.parseError) {
      text += ` · ${diagnostics.parseError}`;
    }
  }
  card.diagnostics.textContent = text;
  card.diagnostics.hidden = false;
}

function renderCard(run: PromptGenerationRun, card: CardRefs): void {
  card.root.dataset.runId = run.runId;

  card.title.textContent = `${t('promptGen.title')} · ${t('promptGen.message', {
    messageId: run.messageId,
  })}`;

  const finished = run.stage === 'done' || run.stage === 'failed';
  if (card.stageSpinner) {
    card.stageSpinner.hidden = finished;
  }
  card.stage.classList.toggle('is-active', !finished);
  card.stage.classList.toggle('is-done', run.stage === 'done');
  card.stage.classList.toggle('is-failed', run.stage === 'failed');
  card.stageLabel.textContent = t(`promptGen.stage.${run.stage}`);

  const elapsedSeconds = Math.max(
    0,
    Math.floor(((run.endedAt ?? Date.now()) - run.startedAt) / 1000)
  );
  card.elapsed.textContent = t('promptGen.elapsed', {
    seconds: elapsedSeconds,
  });

  const modelLabel = run.model
    ? t('promptGen.model', {model: run.model})
    : t('promptGen.modelDefault');
  // The transport label only renders once onTransport resolved it.
  card.meta.textContent =
    run.streaming === undefined
      ? modelLabel
      : `${modelLabel} · ${run.streaming ? t('promptGen.streaming') : t('promptGen.nonStreaming')}`;

  if (run.warning) {
    card.warning.textContent = t('promptGen.warning', {message: run.warning});
    card.warning.hidden = false;
  } else {
    card.warning.hidden = true;
    card.warning.textContent = '';
  }

  if (run.failure) {
    card.errorStage.textContent = t('promptGen.failedAt', {
      stage: t(`promptGen.stage.${run.failure.stage}`),
    });
    card.errorMessage.textContent = run.failure.message;
    card.error.hidden = false;
  } else {
    card.error.hidden = true;
    card.errorStage.textContent = '';
    card.errorMessage.textContent = '';
  }

  renderDiagnostics(run, card);

  card.outputLabel.textContent = t('promptGen.output');
  // textContent rewrites reset scrollTop: preserve the reader's position and
  // follow the stream only while they are already at the bottom.
  const output = card.output;
  const nearBottom =
    output.scrollHeight - output.scrollTop - output.clientHeight < 4;
  const previousScrollTop = output.scrollTop;
  output.textContent = run.output || t('promptGen.noOutput');
  output.scrollTop =
    run.stage === 'streaming' && nearBottom
      ? output.scrollHeight
      : previousScrollTop;

  const hasReasoning = run.reasoning !== '';
  card.reasoningLabel.hidden = !hasReasoning;
  card.reasoning.hidden = !hasReasoning;
  if (hasReasoning) {
    card.reasoningLabel.textContent = t('promptGen.reasoning');
    card.reasoning.textContent = run.reasoning;
  }

  const copyLabel =
    card.copiedResetTimer !== undefined
      ? t('promptGen.copied')
      : t('promptGen.copy');
  card.copyButton.title = copyLabel;
  card.copyButton.setAttribute('aria-label', copyLabel);
  card.dismissButton.title = t('promptGen.dismiss');
  card.dismissButton.setAttribute('aria-label', t('promptGen.dismiss'));
}

function syncElapsedTimer(runs: PromptGenerationRun[]): void {
  const hasActive = runs.some(
    run => run.stage !== 'done' && run.stage !== 'failed'
  );
  if (hasActive && elapsedTimer === null) {
    elapsedTimer = setInterval(() => {
      render();
    }, ELAPSED_INTERVAL_MS);
  } else if (!hasActive && elapsedTimer !== null) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}

function syncAutoHide(runs: PromptGenerationRun[]): void {
  for (const run of runs) {
    const card = cards.get(run.runId);
    if (!card) {
      continue;
    }
    if (run.outcome === 'success' && card.autoHideTimer === undefined) {
      card.autoHideTimer = setTimeout(() => {
        dismissPromptGenerationRun(run.runId);
      }, AUTO_HIDE_DELAY_MS);
    }
  }
}

function render(): void {
  if (!root) {
    return;
  }
  const runs = getPromptGenerationRuns();

  const seen = new Set<string>();
  for (const run of runs) {
    seen.add(run.runId);
    let card = cards.get(run.runId);
    if (!card) {
      card = buildCard();
      cards.set(run.runId, card);
    }
    renderCard(run, card);
  }

  for (const [runId, card] of [...cards]) {
    if (!seen.has(runId)) {
      clearTimeout(card.autoHideTimer);
      clearTimeout(card.copiedResetTimer);
      card.root.remove();
      cards.delete(runId);
    }
  }

  for (let i = 0; i < runs.length; i += 1) {
    const card = cards.get(runs[i].runId);
    if (card && root.children[i] !== card.root) {
      root.appendChild(card.root);
    }
  }

  syncAutoHide(runs);
  syncElapsedTimer(runs);

  root.classList.toggle('is-visible', runs.length > 0);
}

function handleCopy(runId: string): void {
  const card = cards.get(runId);
  const text =
    getPromptGenerationRuns().find(run => run.runId === runId)?.output ?? '';
  if (!card || !navigator.clipboard?.writeText) {
    return;
  }
  navigator.clipboard
    .writeText(text)
    .then(() => {
      if (cards.get(runId) !== card) {
        return;
      }
      // A second copy restarts the feedback window; drop the stale timer.
      clearTimeout(card.copiedResetTimer);
      card.copiedResetTimer = setTimeout(() => {
        card.copiedResetTimer = undefined;
        scheduleRender();
      }, COPIED_FEEDBACK_MS);
      scheduleRender();
    })
    .catch(() => {
      // Clipboard may be unavailable (insecure context); ignore.
    });
}

function handleClick(event: Event): void {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  const actionButton = target.closest<HTMLElement>('[data-action]');
  if (!actionButton) {
    return;
  }
  const runRoot = actionButton.closest('.ai-prompt-gen-run');
  const runId = runRoot?.getAttribute('data-run-id');
  if (!runId) {
    return;
  }
  const action = actionButton.getAttribute('data-action');
  if (action === 'copy') {
    handleCopy(runId);
  } else if (action === 'dismiss') {
    dismissPromptGenerationRun(runId);
  }
}

export function initializePromptGenerationPanel(): void {
  if (initialized) {
    return;
  }
  initialized = true;

  root = document.createElement('div');
  root.id = 'ai-prompt-gen-panel';
  root.className = 'ai-prompt-gen-panel';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.addEventListener('click', handleClick);
  document.body.appendChild(root);

  subscribePromptGenerationRuns(scheduleRender);
  render();
}
