/** The Studio reply format. Mirrors backend/studio.py (StudioReply). */

import type { NextStep, SavedEvidence } from '../api';

export interface ScoreRow {
  label: string;
  correct: number;
  total: number;
  note?: string | null;
}

export type Block =
  | { type: 'text'; text: string }
  | { type: 'heading'; title: string; meta?: string | null }
  | { type: 'scorecard'; title?: string | null; rows: ScoreRow[]; diagnosis?: string | null }
  | {
      type: 'error_table';
      title?: string | null;
      dimensions: string[];
      rows: { answer: string; correct: string; marks: (boolean | null)[] }[];
    }
  | {
      type: 'comparison';
      title?: string | null;
      original: string;
      corrected: string;
      alternative?: string | null;
      rows: { yours: string; correction: string; problem: string }[];
    }
  | {
      type: 'noun_cards';
      title?: string | null;
      nouns: { article: 'der' | 'die' | 'das'; noun: string; example?: string | null }[];
    }
  | {
      type: 'line_chart';
      title?: string | null;
      labels: string[];
      series: { name: string; values: (number | null)[] }[];
      note?: string | null;
    }
  | { type: 'pipeline'; title?: string | null; steps: { label: string; percent: number }[]; note?: string | null }
  | {
      type: 'progress_log';
      title?: string | null;
      stats: { label: string; value: string }[];
      items: { label: string; status: 'done' | 'developing' | 'repair' | 'upcoming'; note?: string | null }[];
    };

export type Item =
  | { kind: 'choice'; id: string; prompt: string; options: string[]; hint?: string | null; skill?: string | null }
  | { kind: 'gaps'; id: string; prompt: string; fields: string[]; hint?: string | null; skill?: string | null }
  | {
      kind: 'free_text';
      id: string;
      prompt: string;
      bullets: string[];
      placeholder?: string | null;
      hint?: string | null;
      skill?: string | null;
    };

export interface Exercise {
  title: string;
  instructions?: string | null;
  items: Item[];
}

/** The coach's verdict on one item, shown on the worksheet after Abgeben. */
export interface ItemResult {
  id: string;
  verdict: 'right' | 'wrong' | 'partly';
  /** How the answer should read: an option, gap fields joined with " · ", or corrected text. */
  solution?: string | null;
  note?: string | null;
  /** The coach's chat gave this answer away: guided practice, not independent use. */
  assisted?: boolean;
}

/** Two short lines for the top of a graded worksheet. */
export interface ResultSummary {
  good: string;
  practise: string;
}

/** The coach's offer before the worksheet opens; the learner can change it, then Starten. */
export interface Plan {
  subskill?: string | null;
  topic: string;
  style: 'choice' | 'gaps' | 'free_text' | 'mixed';
  items: number;
  minutes: number;
}

export interface StudioReply {
  chat: Block[];
  plan?: Plan | null;
  exercise: Exercise | null;
  /** Only in a reply that grades answers. Older saved replies have no such field. */
  results?: ItemResult[] | null;
  /** Only in a reply that grades answers (newer replies). */
  summary?: ResultSummary | null;
  session_done: boolean;
  profile: unknown;
}

export interface StudioResponse {
  reply: StudioReply;
  raw: string;
  profileSaved: boolean;
  /** On a finish: what went into the B1 profile. */
  learning?: { replayed: boolean; evidence: SavedEvidence[]; nextStep: NextStep | null } | null;
}

/** One turn of the conversation as the server needs it; `display` is what the chat shows. */
export interface StudioTurn {
  role: 'user' | 'assistant';
  content: string;
  display?: string;
  reply?: StudioReply;
  /** Learner turns: set by the "Sitzung beenden" button, kept for a retry of the same finish. */
  finishId?: string;
  /** Coach turns: the server confirmed it wrote the learner profile with this reply. */
  profileSaved?: boolean;
  /** Coach turns that finished a session: what the server wrote to the B1 profile. */
  learning?: StudioResponse['learning'];
}

/** Answers per item id: one value per choice/free text, one per field for gaps. */
export type Answers = Record<string, string[]>;
