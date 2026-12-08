/**
 * Barge-in on the real src/voice/tutorSession.ts, with fake WebRTC, a fake OpenAI and a fake
 * microphone level. No backend, no microphone, no cost:
 *   a short sound while the coach talks ("mhm", a cough) does not stop the coach;
 *   talking on for about half a second does: response.cancel, output_audio_buffer.clear and
 *   conversation.item.truncate go out, and the status turns to listening;
 *   a muted learner never stops the coach; an error from a barge-in event is not shown;
 *   the coach finishing on its own while the learner talks needs no barge-in.
 *
 * Usage:  npx tsx scripts/barge-in-harness.mts
 */
const sent: any[] = [];
let channel: FakeChannel;

class FakeTrack {
  kind = 'audio';
  enabled = true;
  readyState = 'live';
  stop() { this.readyState = 'ended'; }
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
  close() {}
}

(globalThis as any).fetch = async (url: string) => {
  if (url === '/voice/realtime/session') {
    return new Response(JSON.stringify({
      clientSecret: 'ek_fake', callsUrl: 'https://api.openai.com/v1/realtime/calls',
      model: 'gpt-realtime', voice: 'marin', opener: '', wrapUpNote: null,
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
  createElement: () => ({ style: {}, srcObject: null, autoplay: false, pause() {}, remove() {} }),
  body: { appendChild() {} },
};

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const { TutorSession } = await import(new URL('../src/voice/tutorSession.ts', import.meta.url).href);
const errors: string[] = [];
const session = new TutorSession(
  { state: 'running', resume: async () => {} } as any,
  { onError: (e: string) => errors.push(e) },
  { mood: 'locker', length: 5, voiceGender: 'weiblich' },
);
// The fake microphone: the level the barge-in watch reads every tick.
let micLevel = 0;
(session as any).levelOf = (analyser: unknown) => (analyser === undefined ? micLevel : 0);
await session.init();

let reply = 0;
function coachStartsTalking(): string {
  reply += 1;
  const itemId = `a${reply}`;
  channel.server({ type: 'response.created', response: { id: `r${reply}` } });
  channel.server({ type: 'output_audio_buffer.started' });
  channel.server({ type: 'response.output_audio_transcript.delta', item_id: itemId, delta: 'Also, ich finde' });
  return itemId;
}
const types = (from: number) => sent.slice(from).map((e) => e.type);
const BARGE_IN = ['response.cancel', 'output_audio_buffer.clear', 'conversation.item.truncate'];

// 1. A short "mhm" while the coach talks: the coach goes on.
let mark = sent.length;
coachStartsTalking();
channel.server({ type: 'input_audio_buffer.speech_started', item_id: 'u1' });
micLevel = 0.5;
await sleep(250);
micLevel = 0;
await sleep(1700);
channel.server({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
check('a short sound does not stop the coach', !types(mark).some((t) => BARGE_IN.includes(t)), types(mark).join(','));
check('the coach keeps the floor (status speaking)', session.getStatus() === 'speaking', session.getStatus());
channel.server({ type: 'output_audio_buffer.stopped' });
channel.server({ type: 'response.done', response: { status: 'completed', output: [] } });

// 2. The learner talks on: the coach is stopped.
mark = sent.length;
const item2 = coachStartsTalking();
await sleep(400); // the coach has been audible for a while
channel.server({ type: 'input_audio_buffer.speech_started', item_id: 'u2' });
micLevel = 0.4;
await sleep(450);
check('not yet stopped after 0.45 s of voice', !types(mark).some((t) => BARGE_IN.includes(t)), types(mark).join(','));
await sleep(300);
const out = sent.slice(mark);
check('talking on stops the coach: cancel, clear, truncate in that order',
  JSON.stringify(out.map((e) => e.type)) === JSON.stringify(BARGE_IN), out.map((e) => e.type).join(','));
const truncate = out.find((e) => e.type === 'conversation.item.truncate');
check('truncate names the coach item and what was heard',
  truncate?.item_id === item2 && truncate.content_index === 0 && truncate.audio_end_ms >= 300 && truncate.audio_end_ms <= 1100,
  JSON.stringify(truncate));
check('status turns to listening', session.getStatus() === 'listening', session.getStatus());
// The server answers the barge-in the usual way.
channel.server({ type: 'output_audio_buffer.cleared' });
channel.server({ type: 'response.done', response: { status: 'cancelled', status_details: { reason: 'client_cancelled' }, output: [] } });
check('still listening while the learner talks', session.getStatus() === 'listening', session.getStatus());
// A truncate that overshot the audio comes back as an error: it is not shown to the learner.
channel.server({ type: 'error', error: { code: 'invalid_value', message: 'audio_end_ms too large', event_id: truncate?.event_id } });
check('an error from a barge-in event is not shown', errors.length === 0, errors.join(' | '));
channel.server({ type: 'error', error: { code: 'server_error', message: 'Something else' } });
check('other errors are still shown', errors.length === 1 && errors[0] === 'Something else', errors.join(' | '));
micLevel = 0;
channel.server({ type: 'input_audio_buffer.speech_stopped', item_id: 'u2' });
check('after the learner: thinking', session.getStatus() === 'thinking', session.getStatus());

// 3. Muted: the coach is never stopped, however loud the room.
mark = sent.length;
coachStartsTalking();
session.setMuted(true);
channel.server({ type: 'input_audio_buffer.speech_started', item_id: 'u3' });
micLevel = 0.9;
await sleep(900);
check('muted: no barge-in', !types(mark).some((t) => BARGE_IN.includes(t)), types(mark).join(','));
micLevel = 0;
session.setMuted(false);
channel.server({ type: 'input_audio_buffer.speech_stopped', item_id: 'u3' });

// 4. The coach finishes on its own while the learner talks: no barge-in needed.
channel.server({ type: 'input_audio_buffer.speech_started', item_id: 'u4' });
mark = sent.length;
channel.server({ type: 'output_audio_buffer.stopped' });
channel.server({ type: 'response.done', response: { status: 'completed', output: [] } });
micLevel = 0.5;
await sleep(700);
check('coach done by itself: nothing sent, listening', types(mark).length === 0 && session.getStatus() === 'listening',
  `${types(mark).join(',')} ${session.getStatus()}`);
micLevel = 0;
channel.server({ type: 'input_audio_buffer.speech_stopped', item_id: 'u4' });

// 5. The coach is silent when the learner starts: plain listening, no watch.
mark = sent.length;
channel.server({ type: 'input_audio_buffer.speech_started', item_id: 'u5' });
micLevel = 0.5;
await sleep(700);
check('coach silent: listening, nothing sent', types(mark).length === 0 && session.getStatus() === 'listening',
  `${types(mark).join(',')} ${session.getStatus()}`);

session.dispose();
console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
