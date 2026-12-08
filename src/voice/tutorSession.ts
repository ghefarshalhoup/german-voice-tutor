/**
 * One live voice session with the German conversation partner, on OpenAI Realtime.
 *
 *   1. POST /voice/realtime/session  -> FastAPI builds the character prompt and returns a
 *      short-lived client secret (the server's API key never reaches the browser).
 *   2. The browser opens a WebRTC call straight to OpenAI: the microphone goes up, the
 *      partner's voice comes back as a remote audio track, and JSON events flow over the
 *      "oai-events" data channel (captions, turn-taking, tool calls).
 *   3. When the model calls `save_phrase`, the browser sends it to FastAPI, which stores it
 *      (idempotent per call id). Only after the write succeeds does the model get ok=true,
 *      so it confirms out loud only what was really saved.
 *
 * Everything the UI needs goes through this class: see docs/voice-session-interface.md.
 */

import { AudioEventLog } from './audioDebug';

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

export interface SavedPhrase {
  id: number;
  phrase: string;
  meaning: string;
  character: string;
  createdAt: string;
}

/** A tool call that the backend applied successfully. */
export interface ToolResultEvent {
  tool: 'save_phrase';
  callId: string;
  /** 'saved': a new row. 'already_saved': the phrase was in the bank already. */
  status: 'saved' | 'already_saved';
  /** True when the backend had applied this call id before (a retry); nothing new was written. */
  replayed: boolean;
  phrase: SavedPhrase;
}

/** One stream with everything a widget may want; see subscribeEvents(). */
export type SessionEvent =
  | { type: 'status'; status: ConversationStatus; detail?: string }
  | { type: 'subtitle'; subtitle: SubtitleEvent }
  | { type: 'messages'; messages: ReadonlyArray<ChatMessage> }
  | { type: 'toolResult'; result: ToolResultEvent }
  | { type: 'toolError'; tool: string; callId: string; error: string }
  | { type: 'error'; error: string };

export interface SessionListeners {
  onStatus?: (status: ConversationStatus, detail?: string) => void;
  onSubtitle?: (sub: SubtitleEvent) => void;
  onError?: (err: string) => void;
  onToolResult?: (result: ToolResultEvent) => void;
}

/** Session settings sent to `/voice/realtime/session`; the backend builds the prompt from them. */
export interface SessionOptions {
  /** Required by the original screen; a Milestone 2 call sends only mood + length. */
  scenario?: string;
  level?: string;
  vibe?: string;
  correctionMode?: string;
  stretch?: string;
  /** Kept for the legacy LiveKit pipeline; Realtime speaks with one configured voice. */
  voiceProvider?: 'cartesia' | 'inworld' | 'piper';
  voiceKey?: string;
  voiceId?: string;
  promptMode?: 'default' | 'appendContext' | 'custom';
  preparedContext?: string;
  extraRuntimeInstructions?: string;
  finalPrompt?: string;
  /** Milestone 2 call: the server builds the tutor's instructions from these enums. */
  mood?: 'locker' | 'geduldig' | 'streng';
  length?: 5 | 10 | 15;
  /** Milestone 2 call: which of the two voices speaks (fixed for the whole call). */
  voiceGender?: 'weiblich' | 'maennlich';
  /** Guided call opened from Profil: the B1 subskill (the server adds its role and goal). */
  target?: string;
}

/** Speech loudness 0..1 for each side, for a ripple that follows the voice. */
export interface SpeechLevels {
  partner: number;
  you: number;
}

interface RealtimeSessionInfo {
  clientSecret: string;
  expiresAt?: number | null;
  callsUrl: string;
  model: string;
  voice: string;
  /** The character's first line; empty for a mood call, where the model greets on its own. */
  opener: string;
  /** Mood calls only: a fixed note from the server, sent near the end of the call. */
  wrapUpNote?: string | null;
}

interface TranscriptEntry extends ChatMessage {
  itemId?: string;
}

type ServerEvent = { type: string; [key: string]: any };

const CONNECT_TIMEOUT_MS = 15000;
const FAREWELL_TIMEOUT_MS = 8000;
const AUDIO_TAIL_MS = 600;
const TOOL_WRITE_ATTEMPTS = 2;

/**
 * Barge-in. A mood call sets interrupt_response false, so the server no longer cuts the coach
 * off at any sound. When the server hears the learner start while the coach is talking, the
 * browser listens to its own microphone: only if the learner keeps talking (about half a second
 * of voice within a second and a half) does it stop the coach. A "mhm", a cough or a bit of the
 * coach's own echo stays below that and the coach goes on.
 */
const BARGE_IN_TICK_MS = 50;
const BARGE_IN_VOICED_MS = 500;
const BARGE_IN_WINDOW_MS = 1500;
/** Mic level (see levelOf) above which a tick counts as voice: about RMS 0.02. */
const BARGE_IN_VOICE_LEVEL = 0.12;
/** Played audio is measured by the clock; stay a little under it so truncate never overshoots. */
const TRUNCATE_MARGIN_MS = 250;

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export class TutorSession {
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private mic: MediaStream | null = null;
  private audioEl: HTMLAudioElement | null = null;

  private status: ConversationStatus = 'uninitialized';
  private transcript: TranscriptEntry[] = [];
  private subscribers = new Set<(msgs: ReadonlyArray<ChatMessage>) => void>();
  private eventSubscribers = new Set<(event: SessionEvent) => void>();

  private assistantDrafts = new Map<string, string>();
  private userDrafts = new Map<string, string>();
  private handledCalls = new Set<string>();
  private responseActive = false;
  private idleWaiters: Array<() => void> = [];
  private audioPlaying = false;
  private disposed = false;
  private muted = false;
  private wrapUpNote: string | null = null;
  private analysers: { partner?: AnalyserNode; you?: AnalyserNode } = {};
  private audioNodes: AudioNode[] = [];
  private levelBuffer: Float32Array<ArrayBuffer> | null = null;
  private readonly audioLog = new AudioEventLog();
  /** The coach's current audio item and when its sound started, for truncate on barge-in. */
  private audioItemId: string | null = null;
  private audioStartedAt = 0;
  private bargeInTimer: number | null = null;
  /** Between the server's speech_started and speech_stopped for the learner. */
  private learnerSpeaking = false;
  /** Client events whose error is expected and harmless (a truncate that raced the audio). */
  private quietEventIds = new Set<string>();

  constructor(
    private readonly audioCtx: AudioContext,
    private readonly listeners: SessionListeners,
    private readonly options: SessionOptions,
  ) {}

  getMessages(): ReadonlyArray<ChatMessage> {
    return this.transcript.map(({ role, content }) => ({ role, content }));
  }

  getStatus(): ConversationStatus {
    return this.status;
  }

  subscribeMessages(fn: (msgs: ReadonlyArray<ChatMessage>) => void): () => void {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  }

  /** Every session event (status, captions, messages, tool results, errors). Returns unsubscribe. */
  subscribeEvents(fn: (event: SessionEvent) => void): () => void {
    this.eventSubscribers.add(fn);
    return () => {
      this.eventSubscribers.delete(fn);
    };
  }

  /** Get a client secret, open the microphone, connect over WebRTC, and let the partner greet. */
  async init(): Promise<void> {
    if (this.status !== 'uninitialized') return;
    this.setStatus('loading');
    try {
      const response = await fetch('/voice/realtime/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.options),
      });
      if (!response.ok) {
        throw new Error(`/voice/realtime/session ${response.status}: ${await response.text().catch(() => '')}`);
      }
      const session = (await response.json()) as RealtimeSessionInfo;
      this.wrapUpNote = session.wrapUpNote ?? null;

      const pc = new RTCPeerConnection();
      this.pc = pc;
      const audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      audioEl.style.display = 'none';
      document.body.appendChild(audioEl);
      this.audioEl = audioEl;
      pc.ontrack = (event) => {
        audioEl.srcObject = event.streams[0];
        this.analysers.partner = this.makeAnalyser(event.streams[0]);
      };
      pc.onconnectionstatechange = () => {
        if (this.disposed) return;
        // 'disconnected' can recover on its own; 'failed' cannot.
        if (pc.connectionState === 'failed') this.fail('The connection to OpenAI failed.');
      };

      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      this.mic = mic;
      if (this.disposed) return this.releaseMedia();
      mic.getAudioTracks().forEach((track) => pc.addTrack(track, mic));
      this.analysers.you = this.makeAnalyser(mic);

      const channel = pc.createDataChannel('oai-events');
      this.channel = channel;
      channel.onmessage = (event) => this.onServerEvent(event.data);
      const opened = new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('Timed out connecting to OpenAI.')), CONNECT_TIMEOUT_MS);
        channel.onopen = () => {
          window.clearTimeout(timer);
          resolve();
        };
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const answer = await fetch(session.callsUrl, {
        method: 'POST',
        body: offer.sdp,
        headers: { Authorization: `Bearer ${session.clientSecret}`, 'Content-Type': 'application/sdp' },
      });
      if (!answer.ok) {
        throw new Error(`OpenAI Realtime call ${answer.status}: ${await answer.text().catch(() => '')}`);
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: await answer.text() });
      await opened;

      // Created on a click, but resume anyway in case the browser suspended it.
      if (this.audioCtx.state === 'suspended') await this.audioCtx.resume().catch(() => undefined);

      this.setStatus('ready');
      this.audioLog.begin();
      this.emitSubtitle({ who: 'partner', text: '…' });
      // A mood call has no scripted first line: the session prompt tells the model to greet.
      this.send(
        session.opener
          ? {
              type: 'response.create',
              response: {
                instructions:
                  `Sag diesen Eröffnungssatz natürlich auf Deutsch: "${session.opener}" ` +
                  'Sage nur diesen Satz, ohne Markdown und ohne Regieanweisungen.',
              },
            }
          : { type: 'response.create' },
      );
    } catch (err) {
      const msg = errorText(err);
      this.setStatus('error', msg);
      this.emitError(msg);
      throw err;
    }
  }

  /**
   * Mute or unmute the learner: switches `enabled` on the outgoing mic track. The track keeps
   * running, so the browser's mic indicator stays on while muted (only dispose() stops it).
   */
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.mic?.getAudioTracks().forEach((track) => (track.enabled = !muted));
  }

  isMuted(): boolean {
    return this.muted;
  }

  /**
   * Mood calls: give the partner the server's fixed wrap-up note as a hidden system message.
   * It does not trigger a reply by itself; the partner uses it in its next answer.
   * Returns false when the session has no note or is not open.
   */
  sendWrapUpNote(): boolean {
    if (!this.wrapUpNote || !this.isOpen()) return false;
    this.send({
      type: 'conversation.item.create',
      item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: this.wrapUpNote }] },
    });
    this.audioLog.add('wrap_up_note.sent', this.audioPlaying);
    return true;
  }

  /** Current loudness of both sides (0..1). Cheap; meant to be read every animation frame. */
  getLevels(): SpeechLevels {
    return {
      partner: this.levelOf(this.analysers.partner),
      you: this.muted ? 0 : this.levelOf(this.analysers.you),
    };
  }

  /** Mute the learner, ask the partner to say goodbye out loud, and wait until it has finished. */
  async sayFarewell(): Promise<void> {
    if (!this.isOpen()) return;
    this.mic?.getAudioTracks().forEach((track) => (track.enabled = false));
    await this.waitForIdle(3000);
    if (!this.isOpen()) return;

    let started = false;
    this.send({
      type: 'response.create',
      response: {
        tool_choice: 'none',
        instructions:
          'Der Lernende beendet jetzt das Gespräch. Verabschiede dich in einem kurzen, ' +
          'natürlichen Satz auf Deutsch, passend zu deiner Rolle.',
      },
    });
    const deadline = Date.now() + FAREWELL_TIMEOUT_MS;
    while (Date.now() < deadline && this.isOpen()) {
      if (this.audioPlaying || this.responseActive) started = true;
      else if (started) break;
      await sleep(100);
    }
    await sleep(AUDIO_TAIL_MS);
  }

  /** Close the call and release the microphone. Safe to call more than once. */
  dispose(): void {
    this.disposed = true;
    this.stopBargeInWatch();
    try {
      this.channel?.close();
    } catch {
      /* already closed */
    }
    this.channel = null;
    this.releaseMedia();
    this.pc?.close();
    this.pc = null;
    this.audioNodes.splice(0).forEach((node) => {
      try {
        node.disconnect();
      } catch {
        /* already disconnected */
      }
    });
    this.analysers = {};
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.srcObject = null;
      this.audioEl.remove();
      this.audioEl = null;
    }
    this.idleWaiters.splice(0).forEach((resolve) => resolve());
    this.setStatus('uninitialized');
  }

  // ---------------------------------------------------------------------------
  // Server events
  // ---------------------------------------------------------------------------

  private onServerEvent(raw: string): void {
    let event: ServerEvent;
    try {
      event = JSON.parse(raw);
    } catch {
      return;
    }
    switch (event.type) {
      case 'input_audio_buffer.speech_started':
        this.audioLog.add('speech_started', this.audioPlaying, event.item_id);
        // Hold the learner's place in the transcript; the text arrives a little later.
        if (event.item_id) this.placeholder('user', event.item_id);
        this.learnerSpeaking = true;
        // While the coach is audible it keeps the floor until the learner really takes it.
        if (this.audioPlaying) this.watchForBargeIn();
        else this.setStatus('listening');
        break;
      case 'input_audio_buffer.speech_stopped':
        this.audioLog.add('speech_stopped', this.audioPlaying, event.item_id);
        this.learnerSpeaking = false;
        this.stopBargeInWatch();
        // A short sound while the coach talked did not take the floor: the coach is still speaking.
        if (!this.audioPlaying) this.setStatus('thinking');
        break;

      case 'conversation.item.input_audio_transcription.delta': {
        const text = (this.userDrafts.get(event.item_id) ?? '') + (event.delta ?? '');
        this.userDrafts.set(event.item_id, text);
        if (text.trim()) this.emitSubtitle({ who: 'you', text: text.trim(), partial: true });
        break;
      }
      case 'conversation.item.input_audio_transcription.completed':
        this.userDrafts.delete(event.item_id);
        this.finalize('user', event.item_id, event.transcript ?? '');
        break;

      case 'response.created':
        this.audioLog.add('response.started', this.audioPlaying, event.response?.id);
        this.responseActive = true;
        this.audioItemId = null;
        break;
      case 'response.output_audio_transcript.delta': {
        // Take the partner's place in the transcript at the first word, so a reply that the
        // learner interrupts still sits before the learner's next turn.
        if (event.item_id) {
          this.placeholder('assistant', event.item_id);
          this.audioItemId = event.item_id;
        }
        const text = (this.assistantDrafts.get(event.item_id) ?? '') + (event.delta ?? '');
        this.assistantDrafts.set(event.item_id, text);
        if (text.trim()) this.emitSubtitle({ who: 'partner', text: text.trim(), partial: true });
        if (this.status !== 'speaking' && this.status !== 'listening') this.setStatus('speaking');
        break;
      }
      case 'response.output_audio_transcript.done':
        this.assistantDrafts.delete(event.item_id);
        this.finalize('assistant', event.item_id, event.transcript ?? '');
        break;

      case 'output_audio_buffer.started':
        this.audioLog.add('tutor_audio.started', this.audioPlaying);
        this.audioPlaying = true;
        this.audioStartedAt = Date.now();
        // The reply began while the learner was still talking: they can still take the floor.
        if (this.learnerSpeaking) this.watchForBargeIn();
        if (this.status !== 'listening') this.setStatus('speaking');
        break;
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared': // the learner interrupted (barge-in, or the server's VAD)
        this.audioLog.add(
          event.type === 'output_audio_buffer.cleared' ? 'tutor_audio.cleared (interrupted)' : 'tutor_audio.stopped',
          this.audioPlaying,
        );
        this.audioPlaying = false;
        this.stopBargeInWatch();
        if (this.learnerSpeaking) this.setStatus('listening');
        else if (this.status === 'speaking') this.setStatus('ready');
        break;

      case 'response.function_call_arguments.done':
        void this.handleToolCall(event.name, event.call_id, event.arguments);
        break;

      case 'response.done': {
        const outcome = event.response?.status ?? 'unknown';
        this.audioLog.add(
          outcome === 'cancelled' ? 'response.cancelled' : 'response.done',
          this.audioPlaying,
          outcome === 'cancelled' ? event.response?.status_details?.reason : outcome,
        );
        this.responseActive = false;
        const output: any[] = event.response?.output ?? [];
        // Fallback: a completed function call we did not see as its own event.
        output
          .filter((item) => item?.type === 'function_call' && item.status === 'completed')
          .forEach((item) => void this.handleToolCall(item.name, item.call_id, item.arguments));
        // An interrupted reply never gets its transcript.done: keep what was said so far.
        this.assistantDrafts.forEach((text, itemId) => this.finalize('assistant', itemId, text));
        this.assistantDrafts.clear();
        if (!this.audioPlaying && (this.status === 'speaking' || this.status === 'thinking')) {
          this.setStatus('ready');
        }
        this.idleWaiters.splice(0).forEach((resolve) => resolve());
        break;
      }

      case 'error': {
        const msg = event.error?.message ?? 'Realtime error';
        // A barge-in's cancel or truncate that raced the end of the reply is harmless too.
        if (event.error?.event_id && this.quietEventIds.delete(event.error.event_id)) {
          this.audioLog.add('error.ignored', this.audioPlaying, event.error?.code ?? msg);
          break;
        }
        // A response.create that raced an active response is harmless; anything else is shown.
        if (event.error?.code !== 'conversation_already_has_active_response') this.emitError(msg);
        break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Barge-in
  // ---------------------------------------------------------------------------

  /**
   * The learner started while the coach is audible. Sample the microphone every tick; once
   * there is BARGE_IN_VOICED_MS of voice within the last BARGE_IN_WINDOW_MS, stop the coach.
   * The watch ends at speech_stopped, when the coach falls silent, or at the barge-in.
   */
  private watchForBargeIn(): void {
    if (this.bargeInTimer !== null) return;
    this.audioLog.add('barge_in.watch', this.audioPlaying);
    const windowTicks = Math.round(BARGE_IN_WINDOW_MS / BARGE_IN_TICK_MS);
    const neededTicks = Math.round(BARGE_IN_VOICED_MS / BARGE_IN_TICK_MS);
    const recent: boolean[] = [];
    const tick = () => {
      this.bargeInTimer = null;
      if (!this.isOpen() || !this.audioPlaying) return;
      recent.push(!this.muted && this.levelOf(this.analysers.you) >= BARGE_IN_VOICE_LEVEL);
      if (recent.length > windowTicks) recent.shift();
      if (recent.filter(Boolean).length >= neededTicks) return this.bargeIn();
      this.bargeInTimer = window.setTimeout(tick, BARGE_IN_TICK_MS);
    };
    this.bargeInTimer = window.setTimeout(tick, BARGE_IN_TICK_MS);
  }

  private stopBargeInWatch(): void {
    if (this.bargeInTimer === null) return;
    window.clearTimeout(this.bargeInTimer);
    this.bargeInTimer = null;
  }

  /** Stop the coach: end the reply, cut its audio, and tell the server how much was heard. */
  private bargeIn(): void {
    this.audioLog.add('barge_in', this.audioPlaying, this.audioItemId ?? undefined);
    const quiet = (type: string) => {
      const id = `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      this.quietEventIds.add(id);
      return id;
    };
    if (this.responseActive) this.send({ type: 'response.cancel', event_id: quiet('cancel') });
    this.send({ type: 'output_audio_buffer.clear', event_id: quiet('clear') });
    if (this.audioItemId) {
      this.send({
        type: 'conversation.item.truncate',
        event_id: quiet('truncate'),
        item_id: this.audioItemId,
        content_index: 0,
        audio_end_ms: Math.max(0, Date.now() - this.audioStartedAt - TRUNCATE_MARGIN_MS),
      });
    }
    this.setStatus('listening');
  }

  // ---------------------------------------------------------------------------
  // Tools
  // ---------------------------------------------------------------------------

  private async handleToolCall(name: string, callId: string, argsJson: string): Promise<void> {
    if (!callId || this.handledCalls.has(callId)) return;
    this.handledCalls.add(callId);

    if (name !== 'save_phrase') {
      return this.returnToolOutput(callId, { ok: false, error: `Unknown tool: ${name}` });
    }
    let args: { phrase?: string; meaning?: string };
    try {
      args = JSON.parse(argsJson || '{}');
    } catch {
      return this.returnToolOutput(callId, { ok: false, error: 'Arguments were not valid JSON.' });
    }

    try {
      const result = await this.writePhrase(callId, args.phrase ?? '', args.meaning ?? '');
      const toolResult: ToolResultEvent = { tool: 'save_phrase', callId, ...result };
      this.listeners.onToolResult?.(toolResult);
      this.emit({ type: 'toolResult', result: toolResult });
      await this.returnToolOutput(callId, {
        ok: true,
        status: result.status,
        phrase: result.phrase.phrase,
      });
    } catch (err) {
      const msg = errorText(err);
      this.emit({ type: 'toolError', tool: name, callId, error: msg });
      await this.returnToolOutput(callId, { ok: false, error: msg });
    }
  }

  /** POST the write; a network failure is retried with the same call id (the backend dedupes). */
  private async writePhrase(
    callId: string,
    phrase: string,
    meaning: string,
  ): Promise<Omit<ToolResultEvent, 'tool' | 'callId'>> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= TOOL_WRITE_ATTEMPTS; attempt += 1) {
      let response: Response;
      try {
        response = await fetch('/voice/tools/save_phrase', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callId, phrase, meaning, character: this.options.vibe ?? '' }),
        });
      } catch (err) {
        lastError = err; // network: safe to retry, the write is idempotent
        continue;
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`save_phrase ${response.status}: ${detail}`);
      }
      const body = await response.json();
      return { status: body.status, replayed: body.replayed, phrase: body.phrase };
    }
    throw new Error(`save_phrase failed: ${errorText(lastError)}`);
  }

  /** Give the model the tool's result, then let it speak again (after its current response ends). */
  private async returnToolOutput(callId: string, output: Record<string, unknown>): Promise<void> {
    if (!this.isOpen()) return;
    this.send({
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(output) },
    });
    await this.waitForIdle(5000);
    if (this.isOpen()) this.send({ type: 'response.create' });
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private placeholder(role: ChatMessage['role'], itemId: string): void {
    if (this.transcript.some((entry) => entry.itemId === itemId)) return;
    this.transcript.push({ role, content: '', itemId });
  }

  private finalize(role: ChatMessage['role'], itemId: string | undefined, text: string): void {
    const content = text.trim();
    const existing = itemId ? this.transcript.find((entry) => entry.itemId === itemId) : undefined;
    if (existing) existing.content = content;
    else if (content) this.transcript.push({ role, content, itemId });
    if (content) this.emitSubtitle({ who: role === 'user' ? 'you' : 'partner', text: content });
    const snapshot = this.getMessages();
    this.subscribers.forEach((fn) => fn(snapshot));
    this.emit({ type: 'messages', messages: snapshot });
  }

  private waitForIdle(timeoutMs: number): Promise<void> {
    if (!this.responseActive) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = window.setTimeout(resolve, timeoutMs);
      this.idleWaiters.push(() => {
        window.clearTimeout(timer);
        resolve();
      });
    });
  }

  /** An analyser on a stream, for levels only: it is not connected to the speakers. */
  private makeAnalyser(stream: MediaStream): AnalyserNode | undefined {
    try {
      const source = this.audioCtx.createMediaStreamSource(stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);
      this.audioNodes.push(source, analyser);
      return analyser;
    } catch {
      return undefined; // levels are cosmetic; never fail a call over them
    }
  }

  private levelOf(analyser: AnalyserNode | undefined): number {
    if (!analyser) return 0;
    if (!this.levelBuffer || this.levelBuffer.length !== analyser.fftSize) {
      this.levelBuffer = new Float32Array(analyser.fftSize);
    }
    analyser.getFloatTimeDomainData(this.levelBuffer);
    let sum = 0;
    for (let i = 0; i < this.levelBuffer.length; i += 1) sum += this.levelBuffer[i] * this.levelBuffer[i];
    const rms = Math.sqrt(sum / this.levelBuffer.length);
    return Math.min(1, rms * 6); // speech RMS sits around 0.02–0.15
  }

  private isOpen(): boolean {
    return !this.disposed && this.channel?.readyState === 'open';
  }

  private send(event: Record<string, unknown>): void {
    if (this.isOpen()) this.channel!.send(JSON.stringify(event));
  }

  private releaseMedia(): void {
    this.mic?.getTracks().forEach((track) => track.stop());
    this.mic = null;
    this.pc?.getSenders().forEach((sender) => sender.track?.stop());
  }

  private fail(msg: string): void {
    this.setStatus('error', msg);
    this.emitError(msg);
  }

  private emitSubtitle(sub: SubtitleEvent): void {
    this.listeners.onSubtitle?.(sub);
    this.emit({ type: 'subtitle', subtitle: sub });
  }

  private emitError(msg: string): void {
    this.listeners.onError?.(msg);
    this.emit({ type: 'error', error: msg });
  }

  private emit(event: SessionEvent): void {
    this.eventSubscribers.forEach((fn) => fn(event));
  }

  private setStatus(status: ConversationStatus, detail?: string): void {
    this.status = status;
    this.listeners.onStatus?.(status, detail);
    this.emit({ type: 'status', status, detail });
  }
}
