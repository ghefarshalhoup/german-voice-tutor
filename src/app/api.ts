/** Calls to the FastAPI backend for the Milestone 2 screens. */

import type { ChatMessage } from '../voice/tutorSession';
import type { StudioResponse } from './studio/types';

export type Topic = 'artikel' | 'satzbau' | 'wortschatz';
export type Mood = 'locker' | 'geduldig' | 'streng';
export type CallLength = 5 | 10 | 15;
/** The tutor's voice in a call: weiblich → marin, maennlich → cedar (mapped on the server). */
export type VoiceGender = 'weiblich' | 'maennlich';

export const TOPICS: ReadonlyArray<{ id: Topic; label: string }> = [
  { id: 'artikel', label: 'Artikel' },
  { id: 'satzbau', label: 'Satzbau' },
  { id: 'wortschatz', label: 'Wortschatz' },
];

/** The first learner message for a topic (same text as coach.chat_opening_message). */
export function openingMessage(topic: Topic): string {
  const label = TOPICS.find((t) => t.id === topic)?.label ?? topic;
  return `Ich möchte heute ${label} üben.`;
}

export const CHAT_MAX_MESSAGE_CHARS = 1000;

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = '';
    try {
      const parsed = await response.json();
      detail = typeof parsed?.detail === 'string' ? parsed.detail : JSON.stringify(parsed?.detail ?? parsed);
    } catch {
      detail = await response.text().catch(() => '');
    }
    throw new Error(`${response.status}${detail ? `: ${detail}` : ''}`);
  }
  return (await response.json()) as T;
}

export async function sendChat(topic: Topic, messages: ChatMessage[]): Promise<string> {
  const body = await postJson<{ reply: string }>('/api/chat', { topic, messages });
  return body.reply;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as T;
}

/** The Studio learner profile as saved by backend/studio.py ({} for a new learner). */
export interface StudioProfile {
  notes?: string;
  skills?: { label: string; status: 'unknown' | 'developing' | 'independent' | 'retained'; evidence: string }[];
  next_step?: string | null;
  next_review?: string | null;
  exercise_counter?: number;
  sessions_completed?: number;
  history?: { title: string; date: string; results: { label: string; correct: number; total: number }[] }[];
  updated_at?: string;
}

export interface SavedPhrase {
  id: number;
  phrase: string;
  meaning: string;
  createdAt: string;
}

export const fetchProfile = () => getJson<StudioProfile>('/api/studio/profile');

export const fetchPhrases = () => getJson<{ phrases: SavedPhrase[] }>('/voice/phrases').then((r) => r.phrases);

/** Start over in the Studio. The server keeps the old profile as a backup file. */
export const resetProfile = () => postJson<{ ok: boolean; backup: string | null }>('/api/studio/profile/reset', {});

/**
 * One Studio turn: the whole conversation so far (empty to start a session). finishId is set
 * only by the "Sitzung beenden" button; a retry sends the same id, so the session is saved once.
 * feedbackLanguage is the language of the coach's explanations; exercises stay German.
 */
export type FeedbackLanguage = 'de' | 'en';

export function sendStudio(
  messages: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
  finishId?: string,
  feedbackLanguage: FeedbackLanguage = 'en',
) {
  return postJson<StudioResponse>('/api/studio', finishId ? { messages, finishId, feedbackLanguage } : { messages, feedbackLanguage });
}

export interface Correction {
  category: string;
  said: string;
  better: string;
  why: string;
}

export interface Rueckblick {
  tooShort: boolean;
  corrections: Correction[];
  oneBigWin: string;
  levelEstimate: string;
}

export function fetchRueckblick(mood: Mood, length: CallLength, messages: ReadonlyArray<ChatMessage>) {
  return postJson<Rueckblick>('/api/rueckblick', {
    mood,
    length,
    messages: messages.filter((m) => m.content.trim()),
  });
}
