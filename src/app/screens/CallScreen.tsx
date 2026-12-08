/**
 * Stimme · Anruf (Figma 20:760): one indicator (the orb with a ripple that follows speech, and
 * a status line: Coach spricht / Du sprichst / Coach hört zu), a timer, round Stumm /
 * Untertitel / red Auflegen buttons, and captions. A phrase the coach saves shows briefly as
 * "Gespeichert: „…“" and is handed to the Rückblick.
 * Stimme · Fehler: connection failed or microphone blocked, with "Erneut versuchen".
 *
 * Timer (the prompt alone cannot keep time): a visible countdown from the chosen length;
 * about one minute before the end the server's wrap-up note goes to the tutor as a hidden
 * system message; two minutes after the limit the call hangs up and the Rückblick opens.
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
  /** Guided call: the B1 subskill from Profil. Null or absent: a free call. */
  target?: string | null;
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

export function CallScreen({ mood, length, voiceGender, target = null, audioCtx, onEnd, onRetry, onCancel }: Props) {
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

  // A call is a focus mode: the app bar hides its navigation until the call ends.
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
            // The connection dropped mid-call: release the mic now, keep the transcript.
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

    // Start on the next tick: React's development double-mount cancels this timer instead of
    // opening (and immediately closing) a second call.
    const timer = window.setTimeout(() => {
      session.init().catch((err: unknown) => {
        session.dispose(); // release anything init() already opened (the mic above all)
        if (ended.current) return;
        setFailure({
          kind: isMicError(err) ? 'mic' : 'connection',
          detail: err instanceof Error ? err.message : String(err),
        });
      });
    }, 0);

    // Leaving the screen (back button, route change, closing the tab) ends the call.
    const onPageHide = () => session.dispose();
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', onPageHide);
      unsubscribe();
      session.dispose(); // closes data channel + peer connection, stops every track and the audio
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

  // The "Gespeichert" note fades after a few seconds.
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  // ---------------------------------------------------------------- ripple

  const ringA = useRef<HTMLDivElement>(null);
  const ringB = useRef<HTMLDivElement>(null);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    if (reducedMotion) return;
    let frame = 0;
    let smooth = 0;
    const tick = () => {
      const levels = sessionRef.current?.getLevels() ?? { partner: 0, you: 0 };
      const target = statusRef.current === 'speaking' ? levels.partner : Math.max(levels.you, levels.partner);
      smooth += (target - smooth) * 0.25;
      if (ringA.current) {
        ringA.current.style.transform = `scale(${1 + smooth * 0.45})`;
        ringA.current.style.opacity = String(Math.min(1, smooth * 1.6));
      }
      if (ringB.current) {
        ringB.current.style.transform = `scale(${1 + smooth * 0.9})`;
        ringB.current.style.opacity = String(Math.min(0.6, smooth * 0.8));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reducedMotion]);

  // ---------------------------------------------------------------- render

  if (failure) {
    const mic = failure.kind === 'mic';
    const learnerSpoke = messages.some((m) => m.role === 'user' && m.content.trim());
    return (
      <Card label="Stimme · Fehler">
        <h1 className="er-title">Stimme</h1>
        <div className="er-center er-grow" style={{ justifyContent: 'center' }} role="alert">
          <p className="er-lead">{mic ? 'Mikrofon blockiert' : 'Verbindung fehlgeschlagen'}</p>
          <p className="er-muted" style={{ maxWidth: 360, margin: 0 }}>
            {mic
              ? 'Erlaube den Zugriff auf das Mikrofon (Schloss-Symbol in der Adressleiste) und versuche es noch einmal.'
              : 'Die Verbindung zum Gesprächspartner ist nicht zustande gekommen oder abgebrochen. Prüfe, ob das Backend läuft, und versuche es noch einmal.'}
          </p>
          {import.meta.env.DEV && failure.detail && (
            <p className="er-muted" style={{ fontSize: 'var(--text-caption)', margin: 0 }}>
              {failure.detail.slice(0, 200)}
            </p>
          )}
        </div>
        <div className="er-actions" style={{ justifyContent: 'center' }}>
          <Button onClick={onRetry}>Erneut versuchen</Button>
          {learnerSpoke ? (
            <Button variant="secondary" onClick={hangUp}>
              Zum Rückblick
            </Button>
          ) : (
            <Button variant="secondary" onClick={onCancel}>
              Zurück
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
    ? 'Verbinde …'
    : muted
      ? 'Stumm geschaltet'
      : status === 'speaking'
        ? 'Coach spricht'
        : status === 'listening'
          ? 'Du sprichst …'
          : status === 'thinking'
            ? 'Moment …'
            : 'Coach hört zu';

  const recent = messages.filter((m) => m.content.trim()).slice(-6);

  return (
    <Card className="er-call" label="Stimme · Anruf">
      <div className="er-call__top">
        <h1 className="er-title">Stimme</h1>
        <span
          className={`er-timer${over ? ' er-timer--over' : ''}`}
          aria-label={over ? `Überzogen um ${formatClock(-remaining)}` : `Noch ${formatClock(remaining)}`}
        >
          {connecting ? `${length}:00` : over ? `+${formatClock(-remaining)}` : formatClock(remaining)}
        </span>
      </div>

      <div className="er-center er-grow" style={{ justifyContent: 'center' }}>
        {reducedMotion ? (
          // Reduced motion: three still bars, and the status line says who is speaking.
          <div className="er-orb" aria-hidden="true">
            <div className="er-orb__core">
              <span className="er-orb__bar" style={{ height: 12 }} />
              <span className="er-orb__bar" style={{ height: status === 'speaking' ? 28 : 20 }} />
              <span className="er-orb__bar" style={{ height: 12 }} />
            </div>
          </div>
        ) : (
          <div className="er-orb" aria-hidden="true">
            <div className="er-orb__ring" ref={ringB} />
            <div className="er-orb__ring" ref={ringA} />
            <div className="er-orb__core">
              <span className="er-orb__bar" style={{ height: 12 }} />
              <span className="er-orb__bar" style={{ height: 28 }} />
              <span className="er-orb__bar" style={{ height: 12 }} />
            </div>
          </div>
        )}
        <p className="er-lead er-status" role="status" aria-live="polite">
          {statusText}
        </p>
        <p className={`er-saved-toast${toast ? ' er-saved-toast--on' : ''}`} role="status" aria-live="polite">
          {toast && (
            <>
              Gespeichert: <span lang="de">„{toast}“</span>
            </>
          )}
        </p>
      </div>

      {captionsOn && (
        <div className="er-captions" aria-label="Untertitel" aria-live="polite">
          {recent.length === 0 && !live.partner && !live.you && <span className="er-muted">Noch nichts gesagt.</span>}
          {recent.map((m, i) => (
            <div key={i} lang="de">
              <span className="er-caption__who">{m.role === 'assistant' ? 'Coach' : 'Du'}</span>
              {m.content}
            </div>
          ))}
          {live.partner && live.partner !== '…' && (
            <div className="er-caption--live" lang="de">
              <span className="er-caption__who">Coach</span>
              {live.partner}
            </div>
          )}
          {live.you && (
            <div className="er-caption--live" lang="de">
              <span className="er-caption__who">Du</span>
              {live.you}
            </div>
          )}
        </div>
      )}

      <div className="er-controls">
        <div className="er-control">
          <button
            type="button"
            className="er-round"
            aria-pressed={muted}
            aria-label={muted ? 'Stummschaltung aufheben' : 'Stummschalten'}
            disabled={connecting}
            onClick={() => {
              const next = !muted;
              sessionRef.current?.setMuted(next);
              setMuted(next);
            }}
          >
            <MicIcon off={muted} />
          </button>
          <span aria-hidden="true">Stumm</span>
        </div>
        <div className="er-control">
          <button
            type="button"
            className="er-round"
            aria-pressed={captionsOn}
            aria-label={captionsOn ? 'Untertitel aus' : 'Untertitel an'}
            onClick={() => setCaptionsOn((on) => !on)}
          >
            <CaptionsIcon />
          </button>
          <span aria-hidden="true">Untertitel</span>
        </div>
        <div className="er-control">
          <button type="button" className="er-round er-round--danger" aria-label="Auflegen" onClick={hangUp}>
            <HangUpIcon />
          </button>
          <span aria-hidden="true">Auflegen</span>
        </div>
      </div>
    </Card>
  );
}
