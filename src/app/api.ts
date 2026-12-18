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
export const resetProfile = () =>
  postJson<{ ok: boolean; backup: string | null; learningBackup?: string | null }>('/api/studio/profile/reset', {});

// ---------------------------------------------------------------- B1 learning profile (learning.py)

export type SkillStatus = 'untested' | 'building' | 'shown' | 'confirmed';
export type Channel = 'written' | 'spoken';
export type Activity = 'studio' | 'stimme';

/** One observation: what the learner actually wrote or said, and whether help was given. */
export interface Evidence {
  id: string;
  session_id: string;
  date: string;
  subskill: string;
  source: 'studio' | 'stimme';
  channel: Channel;
  example: string;
  answer: string;
  expected: string;
  outcome: 'correct' | 'wrong' | 'partly';
  help: boolean;
  note: string;
}

export interface ChannelCounts {
  independent: number;
  guided: number;
  wrong: number;
}

export interface Subskill {
  id: string;
  label: string;
  short: string;
  status: SkillStatus;
  statusLabel: string;
  recheck: boolean;
  counts: Record<Channel, ChannelCounts>;
  shown_on: string | null;
  confirmed_on: string | null;
  needed: number;
  evidence: Evidence[];
}

export interface IndexSkill {
  id: string;
  label: string;
  vhs: number[];
  status: SkillStatus;
  statusLabel: string;
  subskills: Subskill[];
}

/** The one shared next step both agents read. */
export interface NextStep {
  subskill: string;
  activity: Activity;
  reason: string;
  due: string | null;
  since?: string;
  label?: string;
  skill_label?: string;
  short?: string;
}

export interface LearningSession {
  id: string;
  kind: 'studio' | 'stimme';
  mode: 'guided' | 'free' | null;
  target: string | null;
  title: string;
  date: string;
  evidence: number;
  subskills: string[];
}

export interface LearningOverview {
  level: string;
  next_step: NextStep | null;
  areas: { id: string; label: string; skills: IndexSkill[] }[];
  sessions: LearningSession[];
}

/** What a finished session added (Studio finish or Rückblick). */
export interface SavedEvidence {
  subskill: string;
  label: string;
  example: string;
  channel: Channel;
  outcome: Evidence['outcome'];
  help: boolean;
}

export const fetchLearning = () => getJson<LearningOverview>('/api/learning');

/** The subskill with this id from an overview, with its skill. */
export function findSubskill(view: LearningOverview, id: string | null | undefined): Subskill | null {
  if (!id) return null;
  for (const area of view.areas) for (const skill of area.skills) for (const sub of skill.subskills) if (sub.id === id) return sub;
  return null;
}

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
  target?: string | null,
  quick = false,
) {
  return postJson<StudioResponse>('/api/studio', {
    messages,
    feedbackLanguage,
    ...(finishId ? { finishId } : {}),
    ...(target ? { target } : {}),
    ...(quick ? { quick: true } : {}),
  });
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
  /** True only after the server wrote the call to the B1 profile. */
  profileSaved?: boolean;
  /** What the call added; empty: every skill stayed as it was. */
  evidence?: SavedEvidence[];
  nextStep?: NextStep | null;
}

/** callId: one per call, so a retry never records twice. target: the subskill of a guided call. */
export function fetchRueckblick(
  mood: Mood,
  length: CallLength,
  messages: ReadonlyArray<ChatMessage>,
  callId?: string,
  target?: string | null,
) {
  return postJson<Rueckblick>('/api/rueckblick', {
    mood,
    length,
    messages: messages.filter((m) => m.content.trim()),
    ...(callId ? { callId } : {}),
    ...(target ? { target } : {}),
  });
}
