/**
 * Drives the real src/voice/tutorSession.ts with fake WebRTC + a fake OpenAI, while the
 * phrase writes go to the REAL FastAPI backend (and its SQLite file). Replays the smoke test:
 * greeting, a learner turn, an interruption, "Speichere bitte den Ausdruck 'Das kommt darauf an'",
 * the same tool call delivered twice, hang-up, mic release, readback.
 *
 * Usage (with the API running on port 8787, ideally with TUTOR_DB_PATH set to a scratch file):
 *   npx tsx scripts/session-harness.mts
 */
const BACKEND = process.env.BACKEND ?? 'http://127.0.0.1:8787';
const modulePath = process.argv[2] ?? new URL('../src/voice/tutorSession.ts', import.meta.url).href;

const sent: any[] = []; // client events the session sent to "OpenAI"
const httpLog: string[] = [];
let channel: FakeChannel;
let micStopped = 0;
let pcClosed = false;
let audioPaused = false;

class FakeTrack {
  kind = 'audio';
  enabled = true;
  readyState = 'live';
  stop() {
    if (this.readyState !== 'ended') micStopped += 1;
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
  createDataChannel(name: string) {
    if (name !== 'oai-events') throw new Error(`unexpected channel ${name}`);
    channel = new FakeChannel();
    return channel;
  }
  async createOffer() { return { type: 'offer', sdp: 'v=0 fake-offer' }; }
  async setLocalDescription() {}
  async setRemoteDescription(desc: any) {
    if (desc.type !== 'answer' || !desc.sdp.includes('fake-answer')) throw new Error('bad answer');
    setTimeout(() => channel.open(), 10);
  }
  close() { pcClosed = true; }
}

const realFetch = globalThis.fetch;
(globalThis as any).fetch = async (url: string, init: any = {}) => {
  httpLog.push(`${init.method ?? 'GET'} ${url}`);
  if (url === '/voice/realtime/session') {
    // The backend's session endpoint is unit-tested; here OpenAI is faked.
    return new Response(JSON.stringify({
      clientSecret: 'ek_fake', callsUrl: 'https://api.openai.com/v1/realtime/calls',
      model: 'gpt-realtime', voice: 'marin', opener: 'Na, auch noch wach?',
    }), { status: 200 });
  }
  if (url === 'https://api.openai.com/v1/realtime/calls') {
    if (init.headers.Authorization !== 'Bearer ek_fake') throw new Error('missing client secret');
    if (init.headers['Content-Type'] !== 'application/sdp') throw new Error('wrong content type');
    return new Response('v=0 fake-answer', { status: 201 });
  }
  if (url.startsWith('/voice/')) return realFetch(BACKEND + url, init); // the real FastAPI
  throw new Error(`unexpected fetch ${url}`);
};
(globalThis as any).window = { setTimeout, clearTimeout };
(globalThis as any).RTCPeerConnection = FakePC;
Object.defineProperty(globalThis, 'navigator', {
  value: { mediaDevices: { getUserMedia: async () => new FakeStream() } },
  configurable: true,
});
(globalThis as any).document = {
  createElement: () => ({ style: {}, remove() {}, pause() { audioPaused = true; }, srcObject: null, autoplay: false }),
  body: { appendChild() {} },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(label: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
}

const { TutorSession } = await import(modulePath);
const statuses: string[] = [];
const toolResults: any[] = [];
const events: string[] = [];
const session = new TutorSession(
  { state: 'running', resume: async () => {} } as any,
  { onStatus: (s: string) => statuses.push(s), onToolResult: (r: any) => toolResults.push(r) },
  { scenario: 'spaeti_nacht', level: 'B1', vibe: 'der_nachbar' },
);
session.subscribeEvents((e: any) => events.push(e.type));

// 1. Connect
await session.init();
check('connects: session -> SDP offer with client secret -> data channel open', session.getStatus() === 'ready');
check('greets with the scene opener', sent[0]?.type === 'response.create' && sent[0].response.instructions.includes('Na, auch noch wach?'));

// 2. Greeting, then the learner asks about the weekend
channel.server({ type: 'response.created' });
channel.server({ type: 'output_audio_buffer.started' });
channel.server({ type: 'response.output_audio_transcript.delta', item_id: 'a1', delta: 'Na, auch ' });
channel.server({ type: 'response.output_audio_transcript.delta', item_id: 'a1', delta: 'noch wach?' });
check('partner speaking while audio plays', session.getStatus() === 'speaking');
channel.server({ type: 'response.output_audio_transcript.done', item_id: 'a1', transcript: 'Na, auch noch wach?' });
channel.server({ type: 'response.done', response: { output: [] } });
channel.server({ type: 'output_audio_buffer.stopped' });
check('ready after the greeting', session.getStatus() === 'ready');

channel.server({ type: 'input_audio_buffer.speech_started', item_id: 'u1' });
check('listening while the learner speaks', session.getStatus() === 'listening');
channel.server({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1' });
channel.server({ type: 'response.created' });
channel.server({ type: 'output_audio_buffer.started' });
channel.server({ type: 'response.output_audio_transcript.delta', item_id: 'a2', delta: 'Ich fahre wahrscheinlich' });
// Transcription of the learner arrives after the reply started: it must still sit before it.
channel.server({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: 'Was machst du am Wochenende?' });

// 3. The learner interrupts mid-reply
channel.server({ type: 'input_audio_buffer.speech_started', item_id: 'u2' });
// A sound alone does not take the floor (barge-in, see barge-in-harness.mts): the coach is
// still speaking until its audio is cut.
check('interruption: the coach keeps the floor at the first sound', session.getStatus() === 'speaking', session.getStatus());
channel.server({ type: 'output_audio_buffer.cleared' });
check('interruption: listening once the coach is cut off', session.getStatus() === 'listening', session.getStatus());
channel.server({ type: 'response.done', response: { status: 'cancelled', output: [] } });
channel.server({ type: 'input_audio_buffer.speech_stopped', item_id: 'u2' });
channel.server({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u2', transcript: "Speichere bitte den Ausdruck 'Das kommt darauf an'." });
const msgs = session.getMessages().filter((m: any) => m.content);
check('transcript order: greeting, learner, cut-off reply, learner',
  JSON.stringify(msgs.map((m: any) => m.role)) === JSON.stringify(['assistant', 'user', 'assistant', 'user']),
  msgs.map((m: any) => `${m.role}: ${m.content}`).join(' | '));
check('interrupted reply kept as far as it got', msgs[2]?.content === 'Ich fahre wahrscheinlich');

// 4. The model calls save_phrase; the same call also shows up again in response.done
const before = sent.length;
channel.server({ type: 'response.created' });
const call = { name: 'save_phrase', call_id: 'call_smoke_1', arguments: JSON.stringify({ phrase: 'Das kommt darauf an', meaning: 'Es hängt von der Situation ab.' }) };
channel.server({ type: 'response.function_call_arguments.done', ...call });
await sleep(50);
check('tool output waits until the current response is done', !sent.slice(before).some((e) => e.type === 'response.create'));
channel.server({ type: 'response.done', response: { output: [{ type: 'function_call', status: 'completed', ...call }] } });
await sleep(300);
const out = sent.slice(before);
const outputs = out.filter((e) => e.type === 'conversation.item.create');
check('backend write happened once (client dedupes the repeated call)',
  httpLog.filter((l) => l.endsWith('/voice/tools/save_phrase')).length === 1);
check('model receives ok=true only after the write', outputs.length === 1 &&
  outputs[0].item.type === 'function_call_output' && outputs[0].item.call_id === 'call_smoke_1' &&
  JSON.parse(outputs[0].item.output).ok === true, outputs[0]?.item.output);
check('then a response.create so the partner confirms aloud', out.at(-1)?.type === 'response.create');
check('UI got the tool result', toolResults.length === 1 && toolResults[0].phrase.phrase === 'Das kommt darauf an'
  && events.includes('toolResult'), `status=${toolResults[0]?.status}`);

// 5. A retry of the same call id straight to the backend (e.g. after a page reload)
const retry = await (await realFetch(`${BACKEND}/voice/tools/save_phrase`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ callId: 'call_smoke_1', phrase: 'Das kommt darauf an' }),
})).json();
check('backend replays the same call id without writing', retry.replayed === true);

// 6. Hang up
const farewell = session.sayFarewell();
await sleep(50);
check('mic muted before the goodbye', micTrack.enabled === false);
const bye = sent.at(-1);
check('goodbye requested without tools', bye?.type === 'response.create' && bye.response.tool_choice === 'none');
channel.server({ type: 'response.created' });
channel.server({ type: 'output_audio_buffer.started' });
channel.server({ type: 'response.output_audio_transcript.done', item_id: 'a9', transcript: 'Mach’s gut, bis bald!' });
channel.server({ type: 'response.done', response: { output: [] } });
channel.server({ type: 'output_audio_buffer.stopped' });
await farewell;
session.dispose();
check('ending releases the microphone and closes the call', micStopped === 1 && micTrack.readyState === 'ended' && pcClosed && audioPaused);
check('status back to uninitialized', session.getStatus() === 'uninitialized');

// 7. "Refresh": read the phrase bank back
const rows = (await (await realFetch(`${BACKEND}/voice/phrases`)).json()).phrases;
const hits = rows.filter((r: any) => r.phrase === 'Das kommt darauf an');
check('readback: the phrase exists exactly once', hits.length === 1, `${rows.length} row(s) in the bank`);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
