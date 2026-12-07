/**
 * Milestone 2 call mechanics, on the real src/voice/tutorSession.ts with fake WebRTC and a fake
 * OpenAI. No backend, no microphone, no cost:
 *   mood + length + voiceGender are the only session settings sent; with no scripted opener
 *   the first response.create carries no instructions (the model greets on its own);
 *   mute toggles `enabled` on the mic track; the wrap-up note goes out as a hidden system
 *   message and does not trigger a reply; an interruption while the tutor speaks; hang-up
 *   closes the channel and the peer connection, stops every track and pauses the audio.
 *
 * Usage:  npx tsx scripts/m2-call-harness.mts
 */
const sent: any[] = [];
let sessionBody: any = null;
let channel: FakeChannel;
let pcClosed = false;
let audioPaused = false;
let audioRemoved = false;

class FakeTrack {
  kind = 'audio';
  enabled = true;
  readyState = 'live';
  stop() {
    this.readyState = 'ended';
  }
}
const micTrack = new FakeTrack();
class FakeStream {
  getTracks() { return [micTrack]; }
  getAudioTracks() { return [micTrack]; }
}
class FakeChannel {
  readyState = 'connecting';
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  send(data: string) { sent.push(JSON.parse(data)); }
  close() { this.readyState = 'closed'; }
  open() { this.readyState = 'open'; this.onopen?.(); }
  server(event: any) { this.onmessage?.({ data: JSON.stringify(event) }); }
}
class FakePC {
  connectionState = 'new';
  ontrack: any = null;
  onconnectionstatechange: any = null;
  private senders: { track: FakeTrack }[] = [];
  addTrack(track: FakeTrack) { this.senders.push({ track }); }
  getSenders() { return this.senders; }
  createDataChannel() { channel = new FakeChannel(); return channel; }
  async createOffer() { return { type: 'offer', sdp: 'v=0 fake-offer' }; }
  async setLocalDescription() {}
  async setRemoteDescription() { setTimeout(() => channel.open(), 10); }
  close() { pcClosed = true; }
}

const WRAP_UP = 'Systemnotiz: Noch etwa eine Minute.';
(globalThis as any).fetch = async (url: string, init: any = {}) => {
  if (url === '/voice/realtime/session') {
    sessionBody = JSON.parse(init.body);
    return new Response(JSON.stringify({
      clientSecret: 'ek_fake', callsUrl: 'https://api.openai.com/v1/realtime/calls',
      model: 'gpt-realtime', voice: 'cedar', opener: '', wrapUpNote: WRAP_UP,
    }), { status: 200 });
  }
  if (url === 'https://api.openai.com/v1/realtime/calls') return new Response('v=0 fake-answer', { status: 201 });
  throw new Error(`unexpected fetch ${url}`);
};
(globalThis as any).window = { setTimeout, clearTimeout };
(globalThis as any).RTCPeerConnection = FakePC;
Object.defineProperty(globalThis, 'navigator', {
  value: { mediaDevices: { getUserMedia: async () => new FakeStream() } },
  configurable: true,
});
(globalThis as any).document = {
  createElement: () => ({
    style: {}, srcObject: null, autoplay: false,
    pause() { audioPaused = true; },
    remove() { audioRemoved = true; },
  }),
  body: { appendChild() {} },
};

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
}

const { TutorSession } = await import(new URL('../src/voice/tutorSession.ts', import.meta.url).href);
// An AudioContext without analyser support: levels must degrade to 0, never break the call.
const session = new TutorSession({ state: 'running', resume: async () => {} } as any, {}, { mood: 'streng', length: 5, voiceGender: 'maennlich' });

await session.init();
check('session request carries only mood + length + voice (no prompt text)',
  JSON.stringify(sessionBody) === JSON.stringify({ mood: 'streng', length: 5, voiceGender: 'maennlich' }), JSON.stringify(sessionBody));
check('connects and asks for an unscripted greeting',
  session.getStatus() === 'ready' && JSON.stringify(sent[0]) === JSON.stringify({ type: 'response.create' }), JSON.stringify(sent[0]));
check('levels work without analysers (0, no throw)',
  JSON.stringify(session.getLevels()) === JSON.stringify({ partner: 0, you: 0 }));

// Mute / unmute
session.setMuted(true);
check('mute: mic track disabled, track still live', micTrack.enabled === false && micTrack.readyState === 'live' && session.isMuted());
session.setMuted(false);
check('unmute: mic track enabled again', micTrack.enabled === true && !session.isMuted());

// Tutor speaks, learner interrupts
channel.server({ type: 'response.created', response: { id: 'r1' } });
channel.server({ type: 'output_audio_buffer.started' });
channel.server({ type: 'response.output_audio_transcript.delta', item_id: 'a1', delta: 'Erzähl mir' });
check('tutor speaking', session.getStatus() === 'speaking');
channel.server({ type: 'input_audio_buffer.speech_started', item_id: 'u1' });
channel.server({ type: 'output_audio_buffer.cleared' });
channel.server({ type: 'response.done', response: { status: 'cancelled', status_details: { reason: 'turn_detected' }, output: [] } });
check('interruption: listening', session.getStatus() === 'listening');
channel.server({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
channel.server({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'Ich war mit mein Bruder im Park.' });
const msgs = session.getMessages();
check('transcript keeps the cut-off reply and the learner turn',
  msgs.map((m: any) => `${m.role}:${m.content}`).join('|') === 'assistant:Erzähl mir|user:Ich war mit mein Bruder im Park.');

// Wrap-up note
const before = sent.length;
check('wrap-up note sent', session.sendWrapUpNote() === true);
const note = sent[before];
check('note is a hidden system message with the server text',
  note?.type === 'conversation.item.create' && note.item.role === 'system' && note.item.content[0].text === WRAP_UP);
check('note does not trigger a reply by itself', sent.length === before + 1);

// Hang up
session.dispose();
check('hang-up: channel closed, peer connection closed', channel.readyState === 'closed' && pcClosed);
check('hang-up: mic track stopped (mic light goes off)', micTrack.readyState === 'ended');
check('hang-up: audio paused and removed', audioPaused && audioRemoved);
check('after hang-up nothing more is sent', session.sendWrapUpNote() === false);
check('transcript still readable for the Rückblick', session.getMessages().length === 2);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
