/**
 * The Studio's stack of pages, derived from the conversation (nothing extra is stored).
 *
 * A page pairs what the left panel shows (an Übung) with what the right panel shows (the
 * visuals). Both panels always show the same page, so an exercise sits next to its result.
 *
 *   intro    visuals the coach sent before the first Übung (left panel: empty state)
 *   round    one Übung, then the visuals of its evaluation (and of any later message until the
 *            next Übung, e.g. a table in answer to a question)
 *   review   the session Rückblick (left panel: the list of Übungen of this session)
 *
 * Text and headings stay in the chat; every other block type goes to the visuals panel.
 */

import type { Block, Exercise, StudioTurn } from './types';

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

/** Visual blocks of one coach message, kept together so the panel can label them. */
export interface VisualGroup {
  turn: number;
  blocks: Block[];
}

export type Page =
  | { kind: 'intro'; visuals: VisualGroup[] }
  | {
      kind: 'round';
      round: number; // 0-based number of the Übung in this session
      turn: number; // the coach turn that brought it
      exercise: Exercise;
      submitted: boolean; // an ANTWORTEN message follows it
      visuals: VisualGroup[];
    }
  | { kind: 'review'; visuals: VisualGroup[] };

export const ANSWERS_PREFIX = 'ANTWORTEN';

export function isAnswersTurn(turn: StudioTurn): boolean {
  return turn.role === 'user' && turn.content.startsWith(ANSWERS_PREFIX);
}

export interface Derived {
  pages: Page[];
  /** For each coach turn: the page its visuals or its exercise went to (or undefined). */
  pageOfTurn: Map<number, number>;
}

export function derivePages(turns: ReadonlyArray<StudioTurn>): Derived {
  const pages: Page[] = [];
  const pageOfTurn = new Map<number, number>();
  let rounds = 0;

  const current = () => pages[pages.length - 1];

  turns.forEach((turn, index) => {
    if (isAnswersTurn(turn)) {
      const last = current();
      if (last?.kind === 'round') last.submitted = true;
      return;
    }
    if (turn.role !== 'assistant' || !turn.reply) return;
    const visuals = turn.reply.chat.filter(isVisual);

    if (visuals.length > 0) {
      const group = { turn: index, blocks: visuals };
      if (turn.reply.session_done) {
        pages.push({ kind: 'review', visuals: [group] });
      } else if (current()) {
        current().visuals.push(group);
      } else {
        pages.push({ kind: 'intro', visuals: [group] });
      }
      pageOfTurn.set(index, pages.length - 1);
    }

    if (turn.reply.exercise) {
      pages.push({
        kind: 'round',
        round: rounds++,
        turn: index,
        exercise: turn.reply.exercise,
        submitted: false,
        visuals: [],
      });
      // A message that brings an Übung points at it, even when it also carried visuals.
      if (!pageOfTurn.has(index)) pageOfTurn.set(index, pages.length - 1);
    }
  });

  return { pages, pageOfTurn };
}

export function pageLabel(page: Page): string {
  if (page.kind === 'round') return page.exercise.title.split(/\s+[—–-]\s+/)[0] || `Übung ${page.round + 1}`;
  return page.kind === 'review' ? 'Rückblick' : 'Einstieg';
}
