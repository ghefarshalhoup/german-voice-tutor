/**
 * Voice path: Start (mood, length, voice) → Anruf (live call) → Rückblick.
 * The call itself runs through TutorSession (src/voice/tutorSession.ts).
 */

import { useEffect, useRef, useState } from 'react';
import type { CallLength, Mood, VoiceGender } from '../api';
import { navigate } from '../router';
import { BackLink, Button, Card, StillOrb } from '../ui';
import type { ChatMessage } from '../../voice/tutorSession';
import { CallScreen } from './CallScreen';
import { RueckblickCard } from './RueckblickCard';

const MOODS: ReadonlyArray<{ id: Mood; label: string; hint: string }> = [
  { id: 'locker', label: 'locker', hint: 'Entspannt, Alltagssprache. Du bestimmst das Thema.' },
  { id: 'geduldig', label: 'geduldig', hint: 'Langsam, einfach, ermutigend.' },
  { id: 'streng', label: 'streng', hint: 'Ganze Sätze, Fehler werden benannt.' },
];

const LENGTHS: ReadonlyArray<CallLength> = [5, 10, 15];

const VOICES: ReadonlyArray<{ id: VoiceGender; label: string }> = [
  { id: 'weiblich', label: 'weiblich' },
  { id: 'maennlich', label: 'männlich' },
];

type Step =
  | { name: 'start' }
  | { name: 'call'; attempt: number }
  | { name: 'rueckblick'; messages: ReadonlyArray<ChatMessage> };

export function StimmeFlow() {
  const [mood, setMood] = useState<Mood>('geduldig');
  const [length, setLength] = useState<CallLength>(10);
  const [voiceGender, setVoiceGender] = useState<VoiceGender>('weiblich');
  const [step, setStep] = useState<Step>({ name: 'start' });
  const audioCtx = useRef<AudioContext | null>(null);

  // Close the AudioContext when the voice path is left entirely.
  useEffect(
    () => () => {
      void audioCtx.current?.close().catch(() => undefined);
      audioCtx.current = null;
    },
    [],
  );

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
        onEnd={(messages) => setStep({ name: 'rueckblick', messages })}
      />
    );
  }

  if (step.name === 'rueckblick') {
    return (
      <RueckblickCard
        mood={mood}
        length={length}
        messages={step.messages}
        onNewCall={() => setStep({ name: 'start' })}
      />
    );
  }

  const moodHint = MOODS.find((m) => m.id === mood)?.hint;

  return (
    <Card label="Stimme">
      <div className="er-card__head">
        <h1 className="er-title">Stimme</h1>
        <BackLink onClick={() => navigate('home')} />
      </div>

      <div className="er-center">
        <StillOrb />
      </div>

      <fieldset className="er-field">
        <legend>Stimmung</legend>
        <div className="er-segments">
          {MOODS.map((m) => (
            <label key={m.id} className="er-segment">
              <input
                type="radio"
                name="er-mood"
                value={m.id}
                checked={mood === m.id}
                onChange={() => setMood(m.id)}
              />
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
              <input
                type="radio"
                name="er-length"
                value={min}
                checked={length === min}
                onChange={() => setLength(min)}
              />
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
                onChange={() => setVoiceGender(v.id)}
              />
              <span>{v.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="er-center">
        <Button wide onClick={startCall}>
          Gespräch starten
        </Button>
      </div>
    </Card>
  );
}
