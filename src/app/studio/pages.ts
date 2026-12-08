/**
 * The Studio's rounds, derived from the conversation (nothing extra is stored).
 *
 * A round is one Übung: the coach turn that brought it, whether it was handed in (an ANTWORTEN
 * message follows it) and the coach's per-item results once graded. The worksheet on the left
 * shows one round at a time; earlier rounds stay reachable with the pager, answers and
 * corrections included.
 *
 * The visual blocks of the reply that graded a round (scorecard, tables, cards) belong to that
 * round: the worksheet shows them in its report, and the chat only links there. The visuals of
 * the session's last reply form the Rückblick page after the last round.
 */

import type { Block, Exercise, ItemResult, ResultSummary, StudioTurn } from './types';

export const VISUAL_TYPES = new Set<Block['type']>([
  'scorecard',
  'error_table',
  'comparison',
  'noun_cards',
  'line_chart',
  'pipeline',
  'progress_log',
]);

export function isVisual(block: Block): boolean {
  return VISUAL_TYPES.has(block.type);
}

export interface Round {
  round: number; // 0-based number of the Übung in this session
  turn: number; // the coach turn that brought it
  exercise: Exercise;
  submitted: boolean;
  gradedBy: number | null; // the coach turn that graded it
  results: Record<string, ItemResult> | null;
  summary: ResultSummary | null;
  report: Block[]; // the visual blocks of the grading reply
}

export const ANSWERS_PREFIX = 'ANTWORTEN';
/** The Starten button on the coach's plan: the worksheet may open only after this turn. */
export const PLAN_PREFIX = 'PLAN ANGENOMMEN';

export function isPlanTurn(turn: StudioTurn): boolean {
  return turn.role === 'user' && turn.content.startsWith(PLAN_PREFIX);
}

export function isAnswersTurn(turn: StudioTurn): boolean {
  return turn.role === 'user' && turn.content.startsWith(ANSWERS_PREFIX);
}

/** The "Sitzung beenden" button's turn: it carries a finish id, which typed text never has. */
export function isFinishTurn(turn: StudioTurn): boolean {
  return turn.role === 'user' && !!turn.finishId;
}

export interface Derived {
  rounds: Round[];
  /** For each coach turn that brought an Übung or graded one: that round. */
  roundOfTurn: Map<number, number>;
}

export function deriveRounds(turns: ReadonlyArray<StudioTurn>): Derived {
  const rounds: Round[] = [];
  const roundOfTurn = new Map<number, number>();

  turns.forEach((turn, index) => {
    const last = rounds[rounds.length - 1];
    if (isAnswersTurn(turn)) {
      if (last) last.submitted = true;
      return;
    }
    if (turn.role !== 'assistant' || !turn.reply) return;

    const results = turn.reply.results;
    if (results && results.length > 0 && last?.submitted && !last.results) {
      last.results = Object.fromEntries(results.map((r) => [r.id, r]));
      last.gradedBy = index;
      last.summary = turn.reply.summary ?? null;
      last.report = turn.reply.chat.filter(isVisual);
      roundOfTurn.set(index, rounds.length - 1);
    }

    if (turn.reply.exercise) {
      rounds.push({
        round: rounds.length,
        turn: index,
        exercise: turn.reply.exercise,
        submitted: false,
        gradedBy: null,
        results: null,
        summary: null,
        report: [],
      });
      // A reply that grades one round and brings the next points at the graded one first.
      if (!roundOfTurn.has(index)) roundOfTurn.set(index, rounds.length - 1);
    }
  });

  return { rounds, roundOfTurn };
}

/** "Übung 031 — Genus erkennen" → "Übung 031". */
export function roundLabel(round: Round | undefined): string {
  if (!round) return '';
  return round.exercise.title.split(/\s+[—–-]\s+/)[0] || `Übung ${round.round + 1}`;
}
