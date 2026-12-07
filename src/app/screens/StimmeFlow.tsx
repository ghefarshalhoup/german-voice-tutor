/**
 * Voice path: Start → Anruf (live call) → Rückblick.
 *
 * The start screen is one button: "Gespräch starten". Mood, length and voice sit behind
 * "Einstellungen" and are remembered in localStorage, so most calls start with one click.
 * The call itself runs through TutorSession (src/voice/tutorSession.ts).
 */

import { useEffect, useRef, useState } from 'react';
import type { CallLength, Mood, VoiceGender } from '../api';
import { navigate } from '../router';
import { BackLink, Button, Card, StillOrb } from '../ui';
import type { ChatMessage, SavedPhrase } from '../../voice/tutorSession';
import { CallScreen } from './CallScreen';
import { RueckblickCard } from './RueckblickCard';

const MOODS: ReadonlyArray<{ id: Mood; label: string; hint: string }> = [
  { id: 'locker', label: 'locker', hint: 'Entspannt, Alltagssprache. Du bestimmst das Thema.' },
  { id: 'geduldig', label: 'geduldig', hint: 'Langsam, einfach, ermutigend.' },
  { id: 'streng', label: 'streng', hint: 'Ganze Sätze, Fehler werden benannt.' },
];

const LENGTHS: ReadonlyArray<CallLength> = [5, 10, 15];

const VOICES: ReadonlyArray<{ id: VoiceGender; label: string; summary: string }> = [
  { id: 'weiblich', label: 'weiblich', summary: 'weibliche Stimme' },
  { id: 'maennlich', label: 'männlich', summary: 'männliche Stimme' },
];

const SETTINGS_KEY = 'er-stimme-settings-v1';

interface Settings {
  mood: Mood;
  length: CallLength;
  voiceGender: VoiceGender;
}

const DEFAULTS: Settings = { mood: 'geduldig', length: 10, voiceGender: 'weiblich' };

function loadSettings(): Settings {
  try {
    const raw = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? 'null') as Partial<Settings> | null;
    if (!raw) return DEFAULTS;
    return {
      mood: MOODS.some((m) => m.id === raw.mood) ? (raw.mood as Mood) : DEFAULTS.mood,
      length: LENGTHS.includes(raw.length as CallLength) ? (raw.length as CallLength) : DEFAULTS.length,
      voiceGender: VOICES.some((v) => v.id === raw.voiceGender) ? (raw.voiceGender as VoiceGender) : DEFAULTS.voiceGender,
    };
  } catch {
    return DEFAULTS;
  }
}

type Step =
  | { name: 'start' }
  | { name: 'call'; attempt: number }
  | { name: 'rueckblick'; messages: ReadonlyArray<ChatMessage>; saved: ReadonlyArray<SavedPhrase> };

export function StimmeFlow() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ name: 'start' });
  const audioCtx = useRef<AudioContext | null>(null);
  const { mood, length, voiceGender } = settings;

  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Storage blocked: the settings simply reset next time.
    }
  }, [settings]);

  // Close the AudioContext when the voice path is left entirely.
  useEffect(
    () => () => {
      void audioCtx.current?.close().catch(() => undefined);
      audioCtx.current = null;
    },
    [],
  );

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setSettings((prev) => ({ ...prev, [key]: value }));

  const startCall = () => {
    // Created inside the click, so the browser allows audio.
    if (!audioCtx.current || audioCtx.current.state === 'closed') {
      const AudioCtor = window.AudioContext || (window as any).webkitAudioContext;
      audioCtx.current = new AudioCtor();
    }
    void audioCtx.current.resume().catch(() => undefined);
    setStep((prev) => ({ name: 'call', attempt: prev.name === 'call' ? prev.attempt + 1 : 1 }));
  };

  if (step.name === 'call' && audioCtx.current) {
    return (
      <CallScreen
        key={step.attempt}
        mood={mood}
        length={length}
        voiceGender={voiceGender}
        audioCtx={audioCtx.current}
        onRetry={startCall}
        onCancel={() => setStep({ name: 'start' })}
        onEnd={(messages, saved) => setStep({ name: 'rueckblick', messages, saved })}
      />
    );
  }

  if (step.name === 'rueckblick') {
    return (
      <RueckblickCard
        mood={mood}
        length={length}
        messages={step.messages}
        saved={step.saved}
        onNewCall={() => setStep({ name: 'start' })}
      />
    );
  }

  const moodHint = MOODS.find((m) => m.id === mood)?.hint;
  const voiceSummary = VOICES.find((v) => v.id === voiceGender)?.summary;

  return (
    <Card className="er-stimme" label="Stimme">
      <div className="er-card__head">
        <h1 className="er-title">Stimme</h1>
        <BackLink onClick={() => navigate('home')} label="Startseite" />
      </div>

      <div className="er-center er-grow" style={{ justifyContent: 'center' }}>
        <StillOrb />
        <p className="er-lead">Deutsch sprechen, einfach so.</p>
        <p className="er-muted er-stimme__summary">
          {mood} · {length} Min · {voiceSummary}
        </p>
        <Button wide onClick={startCall}>
          Gespräch starten
        </Button>
        <button
          type="button"
          className="er-link"
          aria-expanded={open}
          aria-controls="er-stimme-settings"
          onClick={() => setOpen((o) => !o)}
        >
          Einstellungen <span aria-hidden="true">{open ? '▴' : '▾'}</span>
        </button>
      </div>

      {open && (
        <div id="er-stimme-settings" className="er-stimme__settings">
          <fieldset className="er-field">
            <legend>Stimmung</legend>
            <div className="er-segments">
              {MOODS.map((m) => (
                <label key={m.id} className="er-segment">
                  <input type="radio" name="er-mood" value={m.id} checked={mood === m.id} onChange={() => set('mood', m.id)} />
                  <span>{m.label}</span>
                </label>
              ))}
            </div>
            <div className="er-segment__hint" aria-live="polite">
              {moodHint}
            </div>
          </fieldset>

          <fieldset className="er-field">
            <legend>Länge</legend>
            <div className="er-segments">
              {LENGTHS.map((min) => (
                <label key={min} className="er-segment">
                  <input type="radio" name="er-length" value={min} checked={length === min} onChange={() => set('length', min)} />
                  <span>{min} Min</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="er-field">
            <legend>Stimme</legend>
            <div className="er-segments">
              {VOICES.map((v) => (
                <label key={v.id} className="er-segment">
                  <input
                    type="radio"
                    name="er-voice"
                    value={v.id}
                    checked={voiceGender === v.id}
                    onChange={() => set('voiceGender', v.id)}
                  />
                  <span>{v.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      )}
    </Card>
  );
}
