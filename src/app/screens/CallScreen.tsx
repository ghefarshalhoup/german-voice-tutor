/**
 * Speak · Live Call: frosted-glass stage hovering in the sunrise clouds with a real-time
 * audio waveform driven by TutorSession.getLevels(), countdown timer, phrase-saved toast,
 * optional live captions, and 3 round controls (Mute, Captions, Hang up).
 */

import { useEffect, useRef, useState } from 'react';
import type { CallLength, Mood, VoiceGender } from '../api';
import {
  TutorSession,
  type ChatMessage,
  type ConversationStatus,
  type SavedPhrase,
  type SessionEvent,
} from '../../voice/tutorSession';
import { Button, Card, CaptionsIcon, HangUpIcon, MicIcon } from '../ui';

const WRAP_UP_BEFORE_END_S = 60;
const HARD_STOP_AFTER_END_S = 120;

type Failure = { kind: 'mic' | 'connection'; detail: string };

interface Props {
  mood: Mood;
  length: CallLength;
  voiceGender: VoiceGender;
  target?: string | null;
  targetLabel?: string | null;
  audioCtx: AudioContext;
  onEnd: (messages: ReadonlyArray<ChatMessage>, saved: ReadonlyArray<SavedPhrase>) => void;
  onRetry: () => void;
  onCancel: () => void;
}

function isMicError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name ?? '';
  return ['NotAllowedError', 'NotFoundError', 'NotReadableError', 'SecurityError', 'OverconstrainedError'].includes(
    name,
  );
}

function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

const formatClock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function CallScreen({
  mood,
  length,
  voiceGender,
  target = null,
  targetLabel = null,
  audioCtx,
  onEnd,
  onRetry,
  onCancel,
}: Props) {
  const sessionRef = useRef<TutorSession | null>(null);
  const [status, setStatus] = useState<ConversationStatus>('loading');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [muted, setMuted] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [messages, setMessages] = useState<ReadonlyArray<ChatMessage>>([]);
  const [live, setLive] = useState<{ partner?: string; you?: string }>({});
  const [elapsed, setElapsed] = useState(0);
  const [saved, setSaved] = useState<ReadonlyArray<SavedPhrase>>([]);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const app = document.querySelector('.er-app');
    app?.setAttribute('data-focus', 'call');
    return () => app?.removeAttribute('data-focus');
  }, []);

  const savedRef = useRef(saved);
  savedRef.current = saved;
  const connectedAt = useRef<number | null>(null);
  const wrapUpSent = useRef(false);
  const ended = useRef(false);
  const reducedMotion = usePrefersReducedMotion();

  // ---------------------------------------------------------------- session lifecycle

  useEffect(() => {
    const session = new TutorSession(audioCtx, {}, { mood, length, voiceGender, ...(target ? { target } : {}) });
    sessionRef.current = session;
    const unsubscribe = session.subscribeEvents((event: SessionEvent) => {
      switch (event.type) {
        case 'status':
          setStatus(event.status);
          if (event.status === 'ready' && connectedAt.current === null) connectedAt.current = performance.now();
          if (event.status === 'error' && connectedAt.current !== null && !ended.current) {
            setFailure({ kind: 'connection', detail: event.detail ?? '' });
            window.setTimeout(() => session.dispose(), 0);
          }
          break;
        case 'messages':
          setMessages(event.messages);
          break;
        case 'toolResult': {
          const phrase = event.result.phrase;
          setSaved((prev) => (prev.some((p) => p.id === phrase.id) ? prev : [...prev, phrase]));
          setToast(phrase.phrase);
          break;
        }
        case 'subtitle': {
          const who = event.subtitle.who;
          setLive((prev) => ({ ...prev, [who]: event.subtitle.partial ? event.subtitle.text : undefined }));
          break;
        }
      }
    });

    const timer = window.setTimeout(() => {
      session.init().catch((err: unknown) => {
        session.dispose();
        if (ended.current) return;
        setFailure({
          kind: isMicError(err) ? 'mic' : 'connection',
          detail: err instanceof Error ? err.message : String(err),
        });
      });
    }, 0);

    const onPageHide = () => session.dispose();
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', onPageHide);
      unsubscribe();
      session.dispose();
      sessionRef.current = null;
    };
  }, [audioCtx, mood, length, voiceGender, target]);

  const hangUp = () => {
    if (ended.current) return;
    ended.current = true;
    const session = sessionRef.current;
    const transcript = session?.getMessages() ?? messages;
    session?.dispose();
    onEnd(transcript, savedRef.current);
  };
  const hangUpRef = useRef(hangUp);
  hangUpRef.current = hangUp;

  // ---------------------------------------------------------------- timer

  useEffect(() => {
    const id = window.setInterval(() => {
      if (connectedAt.current === null) return;
      const seconds = (performance.now() - connectedAt.current) / 1000;
      setElapsed(seconds);
      const total = length * 60;
      if (!wrapUpSent.current && seconds >= total - WRAP_UP_BEFORE_END_S) {
        wrapUpSent.current = sessionRef.current?.sendWrapUpNote() ?? false;
      }
      if (seconds >= total + HARD_STOP_AFTER_END_S) hangUpRef.current();
    }, 500);
    return () => window.clearInterval(id);
  }, [length]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  // ---------------------------------------------------------------- live waveform canvas

  const waveRef = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  useEffect(() => {
    const canvas = waveRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = 440;
    const H = 136;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);

    let frame = 0;
    let smooth = 0.06;
    let phase = 0;

    const draw = () => {
      const st = statusRef.current;
      const levels = sessionRef.current?.getLevels() ?? { partner: 0, you: 0 };
      const raw = mutedRef.current
        ? 0.02
        : st === 'speaking'
          ? Math.max(0.14, levels.partner)
          : st === 'listening'
            ? Math.max(0.12, levels.you)
            : Math.max(0.05, levels.you * 0.7, levels.partner * 0.7);
      smooth += (raw - smooth) * 0.2;
      phase += reducedMotion ? 0 : 0.055 + smooth * 0.14;

      ctx.clearRect(0, 0, W, H);
      const midY = H / 2;

      const isPartner = st === 'speaking';
      const primary = isPartner ? 'rgba(168, 59, 59, 0.88)' : 'rgba(52, 39, 68, 0.78)';
      const secondary = isPartner ? 'rgba(200, 90, 83, 0.34)' : 'rgba(116, 86, 152, 0.32)';

      const drawWave = (ampScale: number, freq: number, phaseOff: number, stroke: string, width: number) => {
        ctx.beginPath();
        for (let x = 0; x <= W; x += 4) {
          const norm = x / W;
          // Smooth Hanning envelope so wave tapers gracefully at both edges
          const env = Math.sin(norm * Math.PI);
          const amp = (8 + smooth * 54) * ampScale * env * env;
          const y =
            midY +
            Math.sin(norm * Math.PI * freq + phase + phaseOff) * amp +
            Math.sin(norm * Math.PI * (freq * 1.8) - phase * 0.7 + phaseOff) * (amp * 0.32);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        ctx.stroke();
      };

      drawWave(0.62, 3.2, 1.4, secondary, 2.2);
      drawWave(1.0, 4.4, 0, primary, 2.8);

      if (!reducedMotion) frame = requestAnimationFrame(draw);
    };

    draw();
    return () => cancelAnimationFrame(frame);
  }, [reducedMotion]);

  // ---------------------------------------------------------------- render

  if (failure) {
    const mic = failure.kind === 'mic';
    const learnerSpoke = messages.some((m) => m.role === 'user' && m.content.trim());
    return (
      <Card label="Speak · Connection issue">
        <div className="er-card__head">
          <h1 className="er-title">Speak</h1>
        </div>
        <div className="er-center er-grow" style={{ justifyContent: 'center' }} role="alert">
          <p className="er-lead">{mic ? 'Microphone access blocked' : 'Could not connect'}</p>
          <p className="er-muted" style={{ maxWidth: 380, margin: 0 }}>
            {mic
              ? 'Allow microphone access in your browser address bar, then try again.'
              : 'The voice session could not connect or dropped. Make sure the backend server is running and try again.'}
          </p>
          {import.meta.env.DEV && failure.detail && (
            <p className="er-muted" style={{ fontSize: 'var(--text-sm)', margin: 0 }}>
              {failure.detail.slice(0, 200)}
            </p>
          )}
        </div>
        <div className="er-actions" style={{ justifyContent: 'center' }}>
          <Button onClick={onRetry}>Try again</Button>
          {learnerSpoke ? (
            <Button variant="secondary" onClick={hangUp}>
              View report
            </Button>
          ) : (
            <Button variant="secondary" onClick={onCancel}>
              Back
            </Button>
          )}
        </div>
      </Card>
    );
  }

  const total = length * 60;
  const remaining = total - elapsed;
  const over = remaining < 0;
  const connecting = status === 'loading' || status === 'uninitialized';

  const statusText = connecting
    ? 'Connecting…'
    : muted
      ? 'Muted'
      : status === 'speaking'
        ? 'Coach is speaking'
        : status === 'listening'
          ? 'You are speaking…'
          : status === 'thinking'
            ? 'Thinking…'
            : 'Listening';

  // Newest-first stream (live speech at top, followed by up to 2 recent turns fading downward).
  const captionEntries: Array<{ key: string; who: 'coach' | 'you'; text: string; live?: boolean }> = [];
  if (live.partner && live.partner !== '…') {
    captionEntries.push({ key: 'live-coach', who: 'coach', text: live.partner, live: true });
  }
  if (live.you) {
    captionEntries.push({ key: 'live-you', who: 'you', text: live.you, live: true });
  }
  const recentDone = messages.filter((m) => m.content.trim()).slice(-3).reverse();
  recentDone.forEach((m, i) => {
    captionEntries.push({
      key: `msg-${messages.length - i}-${m.role}`,
      who: m.role === 'assistant' ? 'coach' : 'you',
      text: m.content.trim(),
    });
  });
  const visibleCaptions = captionEntries.slice(0, 3);

  return (
    <Card className="er-call" label="Speak · Live call">
      <div className="er-call__top">
        <div className="er-call__title-group">
          <h1 className="er-title">Speak</h1>
          {target && (
            <span className="er-call__focus" lang="de">
              {targetLabel ?? target}
            </span>
          )}
        </div>
        <span
          className={`er-timer${over ? ' er-timer--over' : ''}`}
          aria-label={over ? `Over by ${formatClock(-remaining)}` : `${formatClock(remaining)} remaining`}
        >
          {connecting ? `${length}:00` : over ? `+${formatClock(-remaining)}` : formatClock(remaining)}
        </span>
      </div>

      <div className="er-center er-grow" style={{ justifyContent: 'center' }}>
        <div className="er-wave-wrap" aria-hidden="true">
          <canvas ref={waveRef} className="er-wave" />
        </div>
        <p className="er-lead er-status" role="status" aria-live="polite">
          {statusText}
        </p>
        <p className={`er-saved-toast${toast ? ' er-saved-toast--on' : ''}`} role="status" aria-live="polite">
          {toast && (
            <>
              Saved: <span lang="de">„{toast}“</span>
            </>
          )}
        </p>
      </div>

      {captionsOn && (
        <div className="er-captions er-captions--floating" aria-label="Live captions" aria-live="polite">
          {visibleCaptions.length === 0 ? (
            <p className="er-caption-empty">Listening…</p>
          ) : (
            visibleCaptions.map((entry, idx) => (
              <p
                key={entry.key}
                className={`er-caption-line er-caption-line--${entry.who}${idx === 0 ? ' er-caption-line--top' : ''}${entry.live ? ' er-caption-line--live' : ''}`}
                data-depth={idx}
                lang="de"
              >
                {entry.who === 'you' && <span className="er-caption-tag">You</span>}
                {entry.text}
              </p>
            ))
          )}
        </div>
      )}

      <div className="er-controls">
        <div className="er-control">
          <button
            type="button"
            className="er-round"
            aria-pressed={muted}
            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
            disabled={connecting}
            onClick={() => {
              const next = !muted;
              sessionRef.current?.setMuted(next);
              setMuted(next);
            }}
          >
            <MicIcon off={muted} />
          </button>
          <span aria-hidden="true">Mute</span>
        </div>
        <div className="er-control">
          <button
            type="button"
            className="er-round"
            aria-pressed={captionsOn}
            aria-label={captionsOn ? 'Hide captions' : 'Show captions'}
            onClick={() => setCaptionsOn((on) => !on)}
          >
            <CaptionsIcon />
          </button>
          <span aria-hidden="true">Captions</span>
        </div>
        <div className="er-control">
          <button type="button" className="er-round er-round--danger" aria-label="Hang up" onClick={hangUp}>
            <HangUpIcon />
          </button>
          <span aria-hidden="true">Hang up</span>
        </div>
      </div>
    </Card>
  );
}
