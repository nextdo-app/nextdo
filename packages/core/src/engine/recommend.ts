/**
 * recommend(input): EngineOutput — filter → calendar preemption → rank →
 * needsReclarify, with deterministic tie-breaks.
 *
 * Pure: no DB, no clock, no side effects; never mutates its input.
 */
import { hardFilter } from './filters';
import { scoreCandidate } from './rank';
import { QUADRANT_ORDER, quadrantOf } from './quadrant';
import { RECLARIFY_THRESHOLD } from './weights';
import type {
  CandidateAction,
  EngineInput,
  EngineOutput,
  Reason,
  ScoredAction,
} from './types';

interface Entry {
  candidate: CandidateAction;
  scored: ScoredAction;
  /** Overdue deadlines share the first slot. Infinity leaves ordinary work to the matrix. */
  priorityDeadline: number;
  deadlineMs: number;
  quadrantRank: number;
}

export function recommend(input: EngineInput): EngineOutput {
  const { ranked, preempted, filtered } = hardFilter(input);

  // Preempted calendar candidates go first, before ranking; they still
  // get a full score and are internally tie-broken for determinism.
  const preemptedEntries = preempted.map((c) => toEntry(c, input, true)).sort(compareEntries);
  const rankedEntries = ranked.map((c) => toEntry(c, input, false)).sort(compareEntries);
  const [first, second] = rankedEntries;
  if (
    first &&
    second &&
    first.priorityDeadline > input.now.getTime() &&
    first.priorityDeadline < second.priorityDeadline &&
    Number.isFinite(second.priorityDeadline)
  ) {
    // The deadline decided the order even if value contributed more points.
    first.scored.reasons = [
      { type: 'score', code: 'deadline-urgency', detail: 'earliest-deadline' },
      ...first.scored.reasons.filter((reason) => reason.code !== 'deadline-urgency'),
    ];
  }

  const eligible: ScoredAction[] = [...preemptedEntries, ...rankedEntries].map(
    (entry) => entry.scored,
  );

  const needsReclarify = [...preempted, ...ranked]
    .filter((c) => c.consecutiveSkips >= RECLARIFY_THRESHOLD)
    .map((c) => ({ actionId: c.id, consecutiveSkips: c.consecutiveSkips }));

  return {
    recommended: eligible[0] ?? null,
    eligible,
    filtered,
    needsReclarify,
  };
}

function toEntry(candidate: CandidateAction, input: EngineInput, preempted: boolean): Entry {
  const s = scoreCandidate(candidate, input);
  const reasons: Reason[] = [...s.reasons, ...eligibilityReasons(candidate, preempted)];
  const quadrant = quadrantOf(candidate, input);
  const deadlineMs = candidate.deadline === undefined ? Infinity : Date.parse(candidate.deadline);
  // Reuse the matrix's soon window. A soft dueDate alone has no hard cutoff.
  const urgent = quadrant === 'important-urgent' || quadrant === 'urgent';
  return {
    candidate,
    scored: { actionId: candidate.id, score: s.score, reasons },
    priorityDeadline: urgent && !preempted ? Math.max(input.now.getTime(), deadlineMs) : Infinity,
    deadlineMs,
    quadrantRank: QUADRANT_ORDER.indexOf(quadrant),
  };
}

/**
 * Eligibility reasons record *why the action can run right now* (not
 * weighted). Emitted for every hard-filter survivor:
 * context-match (always — empty contextIds means "anywhere"),
 * window-open (only when window fields are set), time-fits (always true
 * for survivors), dependency-clear (always true for survivors),
 * calendar-preempt (preempted calendar candidates only).
 */
function eligibilityReasons(candidate: CandidateAction, preempted: boolean): Reason[] {
  const reasons: Reason[] = [];
  if (preempted) reasons.push({ type: 'eligibility', code: 'calendar-preempt' });
  reasons.push({
    type: 'eligibility',
    code: 'context-match',
    detail: candidate.contextIds.length === 0 ? 'anywhere' : candidate.contextIds.join(','),
  });
  if (
    candidate.windowStart !== undefined ||
    candidate.windowEnd !== undefined ||
    candidate.windowDays !== undefined
  ) {
    reasons.push({ type: 'eligibility', code: 'window-open' });
  }
  reasons.push({ type: 'eligibility', code: 'time-fits' });
  reasons.push({ type: 'eligibility', code: 'dependency-clear' });
  return reasons;
}

/**
 * Near hard deadlines come first, earliest instant first. For equal deadlines
 * and ordinary work, keep the matrix, score and deterministic tie-breaks.
 */
function compareEntries(a: Entry, b: Entry): number {
  if (a.priorityDeadline !== b.priorityDeadline) return a.priorityDeadline - b.priorityDeadline;
  if (a.quadrantRank !== b.quadrantRank) return a.quadrantRank - b.quadrantRank;
  if (b.scored.score !== a.scored.score) return b.scored.score - a.scored.score;

  if (a.deadlineMs !== b.deadlineMs) return a.deadlineMs - b.deadlineMs;

  if (a.candidate.estMinutes !== b.candidate.estMinutes) {
    return a.candidate.estMinutes - b.candidate.estMinutes;
  }

  if (a.candidate.id !== b.candidate.id) return a.candidate.id < b.candidate.id ? -1 : 1;
  return 0;
}
