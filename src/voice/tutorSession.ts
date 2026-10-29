/**
 * One live voice session with the German conversation partner.
 *
 * The browser joins a LiveKit room created by the backend (`/voice/token`)
 * and keeps the microphone open. The Python worker in the same room does
 * speech-to-text, the LLM turn and text-to-speech; LiveKit's transcription
 * events give us the text of both sides for the on-screen transcript.
 */

import {
  Room,
  RoomEvent,
  Track,
  type Participant,
  type RemoteTrack,
  type TranscriptionSegment,
} from 'livekit-client';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export type ConversationStatus =
  | 'uninitialized'
  | 'loading'
  | 'ready'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

export interface SubtitleEvent {
  who: 'partner' | 'you';
  text: string;
  partial?: boolean;
}

export interface SessionListeners {
  onStatus?: (status: ConversationStatus, detail?: string) => void;
  onSubtitle?: (sub: SubtitleEvent) => void;
  onError?: (err: string) => void;
}

/** Session settings sent to `/voice/token`; the backend builds the prompt from them. */
export interface SessionOptions {
  scenario: string;
  level: string;
  vibe?: string;
  correctionMode?: string;
  stretch?: string;
  voiceProvider?: 'cartesia' | 'inworld' | 'piper';
  voiceKey?: string;
  voiceId?: string;
  promptMode?: 'default' | 'appendContext' | 'custom';
  preparedContext?: string;
  extraRuntimeInstructions?: string;
  finalPrompt?: string;
}

interface VoiceTokenResponse {
  token: string;
  url: string;
  roomName: string;
}

const FAREWELL_TIMEOUT_MS = 7000;
const AUDIO_TAIL_MS = 800;

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export class TutorSession {
  private room: Room | null = null;
  private status: ConversationStatus = 'uninitialized';
  private messages: ChatMessage[] = [];
  private subscribers = new Set<(msgs: ReadonlyArray<ChatMessage>) => void>();
  private audioElements: HTMLMediaElement[] = [];

  constructor(
    private readonly audioCtx: AudioContext,
    private readonly listeners: SessionListeners,
    private readonly options: SessionOptions,
  ) {}

  getMessages(): ReadonlyArray<ChatMessage> {
    return [...this.messages];
  }

  subscribeMessages(fn: (msgs: ReadonlyArray<ChatMessage>) => void): () => void {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  }

  /** Create the room, connect, and open the microphone. */
  async init(): Promise<void> {
    if (this.status !== 'uninitialized') return;
    this.setStatus('loading');
    try {
      const response = await fetch('/voice/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.options),
      });
      if (!response.ok) {
        throw new Error(`/voice/token ${response.status}: ${await response.text().catch(() => '')}`);
      }
      const { url, token } = (await response.json()) as VoiceTokenResponse;

      const room = new Room({ adaptiveStream: true, dynacast: true });
      this.listen(room);
      await room.connect(url, token);
      this.room = room;

      // Created on a click, but resume anyway in case the browser suspended it.
      if (this.audioCtx.state === 'suspended') await this.audioCtx.resume().catch(() => undefined);

      await room.localParticipant.setMicrophoneEnabled(true);
      this.setStatus('ready');
      this.listeners.onSubtitle?.({ who: 'partner', text: '…' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus('error', msg);
      this.listeners.onError?.(msg);
      throw err;
    }
  }

  /** Ask the partner to say goodbye out loud, and wait until it has finished speaking. */
  async sayFarewell(): Promise<void> {
    const room = this.room;
    if (!room || room.state !== 'connected') return;

    // Mute first so the goodbye doesn't trigger another reply.
    await room.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);

    const agent = Array.from(room.remoteParticipants.values())[0];
    if (!agent) return;
    await room.localParticipant.performRpc({
      destinationIdentity: agent.identity,
      method: 'farewell',
      payload: '',
    });

    const deadline = Date.now() + FAREWELL_TIMEOUT_MS;
    let started = false;
    while (Date.now() < deadline) {
      if (this.status === 'speaking') started = true;
      else if (started) break;
      await sleep(100);
    }
    // The audio lags the final transcript slightly; let the last word play out.
    await sleep(AUDIO_TAIL_MS);
  }

  dispose(): void {
    this.room?.disconnect();
    this.room = null;
    this.audioElements.forEach((el) => el.remove());
    this.audioElements = [];
    this.setStatus('uninitialized');
  }

  private listen(room: Room): void {
    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      if (track.kind !== Track.Kind.Audio) return;
      const el = track.attach();
      el.style.display = 'none';
      document.body.appendChild(el);
      this.audioElements.push(el);
    });

    room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
      track.detach().forEach((el) => {
        el.remove();
        this.audioElements = this.audioElements.filter((known) => known !== el);
      });
    });

    room.on(RoomEvent.TranscriptionReceived, (segments: TranscriptionSegment[], participant?: Participant) => {
      const who = participant?.identity === room.localParticipant.identity ? 'you' : 'partner';
      segments.forEach((segment) => this.onTranscript(who, segment));
    });

    room.on(RoomEvent.Disconnected, () => this.setStatus('uninitialized'));
  }

  private onTranscript(who: SubtitleEvent['who'], segment: TranscriptionSegment): void {
    const text = segment.text.trim();
    if (!text) return;

    if (!segment.final) {
      this.listeners.onSubtitle?.({ who, text, partial: true });
      const live = who === 'you' ? 'listening' : 'speaking';
      if (this.status !== live) this.setStatus(live);
      return;
    }

    this.listeners.onSubtitle?.({ who, text });
    this.messages.push({ role: who === 'you' ? 'user' : 'assistant', content: text });
    const snapshot = this.getMessages();
    this.subscribers.forEach((fn) => fn(snapshot));
    // After the learner finishes, the partner is working on a reply.
    this.setStatus(who === 'you' ? 'thinking' : 'ready');
  }

  private setStatus(status: ConversationStatus, detail?: string): void {
    this.status = status;
    this.listeners.onStatus?.(status, detail);
  }
}
