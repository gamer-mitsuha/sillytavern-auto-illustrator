/**
 * Tests for Prompt Generation Status Store
 */

import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {
  startPromptGenerationRun,
  updatePromptGenerationRun,
  finishPromptGenerationRun,
  failPromptGenerationRun,
  dismissPromptGenerationRun,
  dismissAllPromptGenerationRuns,
  getPromptGenerationRun,
  getPromptGenerationRuns,
  subscribePromptGenerationRuns,
  formatPromptGenerationError,
} from './prompt_generation_status';

describe('prompt_generation_status', () => {
  beforeEach(() => {
    dismissAllPromptGenerationRuns();
  });

  afterEach(() => {
    dismissAllPromptGenerationRuns();
  });

  describe('run lifecycle', () => {
    it('starts a run in the preparing stage', () => {
      const runId = startPromptGenerationRun({messageId: 2, source: 'manual'});

      const run = getPromptGenerationRun(runId);
      expect(run).toMatchObject({
        runId,
        messageId: 2,
        source: 'manual',
        stage: 'preparing',
        model: '',
        output: '',
        reasoning: '',
        promptCount: 0,
        insertedCount: 0,
      });
      // The transport is not resolved at run start.
      expect(run?.streaming).toBeUndefined();
      expect(run?.startedAt).toBeGreaterThan(0);
      expect(run?.endedAt).toBeUndefined();
      expect(run?.outcome).toBeUndefined();
    });

    it('applies patches and finishes runs', () => {
      const runId = startPromptGenerationRun({
        messageId: 2,
        source: 'automatic',
      });
      updatePromptGenerationRun(runId, {
        stage: 'streaming',
        model: 'kimi',
        streaming: true,
        output: 'partial',
        reasoning: 'why',
      });
      finishPromptGenerationRun(runId, {
        outcome: 'success',
        promptCount: 3,
        insertedCount: 2,
      });

      const run = getPromptGenerationRun(runId);
      expect(run).toMatchObject({
        stage: 'done',
        outcome: 'success',
        model: 'kimi',
        streaming: true,
        output: 'partial',
        reasoning: 'why',
        promptCount: 3,
        insertedCount: 2,
        endedAt: expect.any(Number),
      });
    });

    it('records failures with the failing stage', () => {
      const runId = startPromptGenerationRun({messageId: 1, source: 'manual'});
      failPromptGenerationRun(runId, {stage: 'requesting', message: 'boom'});

      const run = getPromptGenerationRun(runId);
      expect(run).toMatchObject({
        stage: 'failed',
        outcome: 'failed',
        failure: {stage: 'requesting', message: 'boom'},
        endedAt: expect.any(Number),
      });
    });

    it('ignores updates for unknown or dismissed runs', () => {
      updatePromptGenerationRun('missing', {stage: 'done'});
      expect(getPromptGenerationRun('missing')).toBeUndefined();

      const runId = startPromptGenerationRun({messageId: 1, source: 'manual'});
      dismissPromptGenerationRun(runId);
      updatePromptGenerationRun(runId, {stage: 'streaming'});
      finishPromptGenerationRun(runId, {
        outcome: 'success',
        promptCount: 1,
        insertedCount: 1,
      });
      failPromptGenerationRun(runId, {stage: 'parsing', message: 'late'});

      expect(getPromptGenerationRun(runId)).toBeUndefined();
      expect(getPromptGenerationRuns()).toHaveLength(0);
    });

    it('returns runs newest first', () => {
      const first = startPromptGenerationRun({messageId: 1, source: 'manual'});
      const second = startPromptGenerationRun({messageId: 2, source: 'manual'});

      expect(getPromptGenerationRuns().map(run => run.runId)).toEqual([
        second,
        first,
      ]);
    });

    it('dismisses all runs', () => {
      startPromptGenerationRun({messageId: 1, source: 'manual'});
      startPromptGenerationRun({messageId: 2, source: 'manual'});

      dismissAllPromptGenerationRuns();

      expect(getPromptGenerationRuns()).toHaveLength(0);
    });
  });

  describe('subscriptions', () => {
    it('notifies subscribers on changes and stops after unsubscribe', () => {
      const listener = vi.fn();
      const unsubscribe = subscribePromptGenerationRuns(listener);

      expect(listener).not.toHaveBeenCalled();

      startPromptGenerationRun({messageId: 1, source: 'manual'});
      expect(listener).toHaveBeenCalledTimes(1);

      unsubscribe();
      startPromptGenerationRun({messageId: 2, source: 'manual'});
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe('formatPromptGenerationError', () => {
    it('formats Error instances with message or name', () => {
      expect(formatPromptGenerationError(new Error('detail'))).toBe('detail');
      expect(formatPromptGenerationError(new Error(''))).toBe('Error');
    });

    it('returns strings unchanged', () => {
      expect(formatPromptGenerationError('plain failure')).toBe(
        'plain failure'
      );
    });

    it('serializes plain objects', () => {
      expect(formatPromptGenerationError({code: 500})).toBe('{"code":500}');
    });

    it('falls back for circular objects', () => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;

      expect(formatPromptGenerationError(circular)).toBe(String(circular));
    });
  });
});
