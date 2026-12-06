/**
 * The Studio's rounds, derived from the conversation (nothing extra is stored).
 *
 * A round is one Übung: the coach turn that brought it, whether it was handed in (an ANTWORTEN
 * message follows it) and the coach's per-item results once graded. The worksheet on the left
 * shows one round at a time; earlier rounds stay reachable with the pager, answers and
 * corrections included. Every block the coach sends stays in the chat.
 */

import type { Exercise, ItemResult, StudioTurn } from './types';

export interface Round {
  round: number; // 0-based number of the Übung in this session
  turn: number; // the coach turn that brought it
  exercise: Exercise;
  submitted: boolean;
  gradedBy: number | null; // the coach turn that graded it
  results: Record<string, ItemResult> | null;
}

export const ANSWERS_PREFIX = 'ANTWORTEN';

export function isAnswersTurn(turn: StudioTurn): boolean {
  return turn.role === 'user' && turn.content.startsWith(ANSWERS_PREFIX);
}

/** The "Sitzung beenden" button's message. Only it can end a session (backend/studio.py). */
export const FINISH_PREFIX = 'SITZUNG BEENDEN';

export function isFinishTurn(turn: StudioTurn): boolean {
  return turn.role === 'user' && turn.content.startsWith(FINISH_PREFIX);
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
