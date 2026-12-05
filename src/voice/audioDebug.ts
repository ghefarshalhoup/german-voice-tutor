/**
 * Dev-only log of turn-taking events, to reproduce "false turns" (the tutor reacting while
 * the learner is silent). Off in production builds: `import.meta.env.DEV` is false there, so
 * the bundler drops all of it. In `npm run dev` it is on unless VITE_AUDIO_LOG=0.
 *
 * Each entry: seconds since the call connected, wall-clock time, the event, and whether the
 * tutor's voice was playing at that moment. Read it in the browser console:
 *
 *   window.__erAudioLog          // all entries of the current call
 *   console.table(window.__erAudioLog)
 *   copy(JSON.stringify(window.__erAudioLog, null, 2))   // to paste into a note
 */

// The typeof guard is for the Node test harness (scripts/*.mts) runs this file outside Vite.
export const AUDIO_LOG_ENABLED: boolean =
  typeof import.meta.env !== 'undefined' && import.meta.env.DEV && import.meta.env.VITE_AUDIO_LOG !== '0';

export interface AudioLogEntry {
  t: number; // seconds since the call connected
  at: string; // ISO wall-clock time
  event: string;
  tutorSpeaking: boolean;
  detail?: string;
}

declare global {
  interface Window {
    __erAudioLog?: AudioLogEntry[];
  }
}

export class AudioEventLog {
  private start = 0;

  begin(): void {
    if (!AUDIO_LOG_ENABLED) return;
    this.start = performance.now();
    window.__erAudioLog = [];
    console.info('[audio-log] call connected; entries in window.__erAudioLog');
  }

  add(event: string, tutorSpeaking: boolean, detail?: string): void {
    if (!AUDIO_LOG_ENABLED) return;
    const entry: AudioLogEntry = {
      t: Math.round(performance.now() - this.start) / 1000,
      at: new Date().toISOString(),
      event,
      tutorSpeaking,
      ...(detail ? { detail } : {}),
    };
    (window.__erAudioLog ??= []).push(entry);
    const flag = tutorSpeaking ? 'TUTOR SPEAKING' : 'tutor silent';
    console.debug(`[audio-log] +${entry.t.toFixed(2)}s ${event} (${flag})${detail ? ` ${detail}` : ''}`);
  }
}
