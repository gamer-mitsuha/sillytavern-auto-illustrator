/**
 * Prompt Generation Status Store
 * Tracks independent-API prompt generation runs so the status panel can show
 * live progress, raw LLM output, and failure details.
 */

import type {PromptParseDiagnostics} from './services/prompt_generation_service';

export type PromptGenerationStage =
  | 'preparing'
  | 'requesting'
  | 'streaming'
  | 'parsing'
  | 'inserting'
  | 'done'
  | 'failed';

export type PromptGenerationOutcome = 'success' | 'warning' | 'failed';

export interface PromptGenerationFailure {
  stage: PromptGenerationStage;
  message: string;
}

export interface PromptGenerationRun {
  runId: string;
  messageId: number;
  source: 'automatic' | 'manual';
  stage: PromptGenerationStage;
  model: string;
  /** Set once the transport is resolved (onTransport), not at run start. */
  streaming?: boolean;
  startedAt: number;
  endedAt?: number;
  output: string;
  reasoning: string;
  diagnostics?: PromptParseDiagnostics;
  warning?: string;
  promptCount: number;
  insertedCount: number;
  outcome?: PromptGenerationOutcome;
  failure?: PromptGenerationFailure;
}

export type PromptGenerationRunPatch = Partial<
  Pick<
    PromptGenerationRun,
    | 'stage'
    | 'model'
    | 'streaming'
    | 'output'
    | 'reasoning'
    | 'diagnostics'
    | 'warning'
    | 'promptCount'
    | 'insertedCount'
  >
>;

const runs = new Map<string, PromptGenerationRun>();
const listeners = new Set<() => void>();
let nextRunSeq = 0;

function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

export function startPromptGenerationRun(init: {
  messageId: number;
  source: 'automatic' | 'manual';
}): string {
  nextRunSeq += 1;
  const runId = `prompt-gen-${Date.now()}-${nextRunSeq}`;
  runs.set(runId, {
    runId,
    messageId: init.messageId,
    source: init.source,
    stage: 'preparing',
    model: '',
    startedAt: Date.now(),
    output: '',
    reasoning: '',
    promptCount: 0,
    insertedCount: 0,
  });
  notify();
  return runId;
}

/** Unknown or dismissed runIds are ignored (late callbacks after chat change). */
export function updatePromptGenerationRun(
  runId: string,
  patch: PromptGenerationRunPatch
): void {
  const run = runs.get(runId);
  if (!run) {
    return;
  }
  Object.assign(run, patch);
  notify();
}

export function finishPromptGenerationRun(
  runId: string,
  result: {
    outcome: 'success' | 'warning';
    promptCount: number;
    insertedCount: number;
    warning?: string;
  }
): void {
  const run = runs.get(runId);
  if (!run) {
    return;
  }
  run.stage = 'done';
  run.outcome = result.outcome;
  run.promptCount = result.promptCount;
  run.insertedCount = result.insertedCount;
  if (result.warning !== undefined) {
    run.warning = result.warning;
  }
  run.endedAt = Date.now();
  notify();
}

export function failPromptGenerationRun(
  runId: string,
  failure: PromptGenerationFailure
): void {
  const run = runs.get(runId);
  if (!run) {
    return;
  }
  run.stage = 'failed';
  run.outcome = 'failed';
  run.failure = failure;
  run.endedAt = Date.now();
  notify();
}

export function dismissPromptGenerationRun(runId: string): void {
  if (runs.delete(runId)) {
    notify();
  }
}

export function dismissAllPromptGenerationRuns(): void {
  if (runs.size === 0) {
    return;
  }
  runs.clear();
  notify();
}

export function getPromptGenerationRun(
  runId: string
): PromptGenerationRun | undefined {
  return runs.get(runId);
}

/** Newest first. */
export function getPromptGenerationRuns(): PromptGenerationRun[] {
  return [...runs.values()].reverse();
}

export function subscribePromptGenerationRuns(
  listener: () => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function formatPromptGenerationError(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name;
  }
  if (typeof error === 'string') {
    return error;
  }
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}
