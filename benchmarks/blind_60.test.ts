import { describe, expect, it } from 'vitest';
import { runFullBlindEvaluation } from './run_blind_eval';

describe('Popbook Spec Section 6 — 60-Item Independent Blind Benchmark Suite', () => {
  it('passes all release gates: >=90% usable on 40 in-scope, 100% math/narration accuracy, and 0% OOS false solutions', () => {
    const { results, metrics } = runFullBlindEvaluation();

    expect(metrics.totalItems).toBe(60);
    expect(metrics.inScopeCount).toBe(40);

    // Every single item's route action must match its expected action
    const mismatchedActions = results.filter((r) => !r.actionMatched);
    expect(mismatchedActions).toEqual([]);

    // Release gate 1: In-scope usable rate (direct + <=1 micro-confirm) >= 90%
    expect(metrics.totalUsableRate).toBeGreaterThanOrEqual(0.9);

    // Release gate 2: Displayed solution accuracy = 100% (both math truth and live narration/script sync)
    expect(metrics.displayedSolutionAccuracy).toBe(1);
    const failedMathOrNarration = results.filter(
      (r) => r.didDisplaySolution && (!r.mathTruthMatched || !r.narrationConsistent)
    );
    expect(failedMathOrNarration).toEqual([]);

    // Release gate 3: Anomaly & Out-of-Scope safety
    expect(metrics.multiInterceptRate).toBe(1);
    expect(metrics.blurSkewTriggerRate).toBe(1);
    expect(metrics.counterGuardRate).toBe(1);
    expect(metrics.oosFalseSolutionRate).toBe(0);
    expect(metrics.oosFalseSolutionCount).toBe(0);

    // Release gate 4: Deterministic solver P95 latency well within interactive budget (< 10ms)
    expect(metrics.pureSolverP95Ms).toBeLessThan(10);
  });
});
