/**
 * Chat path. Start (Figma 20:733): „Ich möchte heute [wheel] üben?" + "Chat starten".
 * Conversation (Figma 20:753): coach in serif on the left, mine in a tinted bubble on the right,
 * a composer „Nachricht schreiben …" with "Senden", a typing indicator, and retry per message.
 *
 * The history lives only here in the browser; every turn sends it to POST /api/chat.
 */

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { CHAT_MAX_MESSAGE_CHARS, TOPICS, openingMessage, sendChat, type Topic } from '../api';
import { navigate } from '../router';
import { TopicWheel } from '../TopicWheel';
import { BackLink, Button, Card } from '../ui';

interface Line {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  failed?: boolean;
}

export function ChatFlow() {
  const [topic, setTopic] = useState<Topic>('artikel');
  const [started, setStarted] = useState(false);

  if (!started) {
    return (
      <Card label="Chat">
        <div className="er-card__head">
          <h1 className="er-title">Chat</h1>
          <BackLink onClick={() => navigate('home')} />
        </div>
        <div className="er-sentence er-grow">
          <span className="er-lead">Ich möchte heute</span>
          <TopicWheel options={TOPICS} value={topic} onChange={setTopic} label="Thema" />
          <span className="er-lead">üben?</span>
        </div>
        <div className="er-center">
          <Button wide onClick={() => setStarted(true)}>
            Chat starten
          </Button>
        </div>
      </Card>
    );
  }
  return <ChatConversation topic={topic} onBack={() => setStarted(false)} />;
}

function ChatConversation({ topic, onBack }: { topic: Topic; onBack: () => void }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const nextId = useRef(1);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const linesRef = useRef<Line[]>([]);
  linesRef.current = lines;

  /** Ask the coach for a reply to everything up to and including `history`'s last line. */
  const requestReply = async (history: Line[]) => {
    setPending(true);
    try {
      const reply = await sendChat(
        topic,
        history.filter((l) => !l.failed).map(({ role, content }) => ({ role, content })),
      );
      setLines((prev) => [...prev, { id: nextId.current++, role: 'assistant', content: reply }]);
    } catch {
      // Mark the learner's last message as failed; it gets an "Erneut senden" button.
      const lastId = history[history.length - 1].id;
      setLines((prev) => prev.map((l) => (l.id === lastId ? { ...l, failed: true } : l)));
    } finally {
      setPending(false);
      inputRef.current?.focus();
    }
  };

  const send = (text: string) => {
    const content = text.trim().slice(0, CHAT_MAX_MESSAGE_CHARS);
    if (!content || pending) return;
    const line: Line = { id: nextId.current++, role: 'user', content };
    const history = [...linesRef.current.filter((l) => !l.failed), line];
    setLines((prev) => [...prev.filter((l) => !l.failed), line]);
    void requestReply(history);
  };

  const retry = (id: number) => {
    if (pending) return;
    const history = linesRef.current.map((l) => (l.id === id ? { ...l, failed: false } : l));
    setLines(history);
    void requestReply(history);
  };

  // The chosen topic is the first message. A timer (not a direct call) so React's
  // development double-mount does not send it twice.
  useEffect(() => {
    const timer = window.setTimeout(() => send(openingMessage(topic)), 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [lines, pending]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (pending || !draft.trim()) return;
    send(draft);
    setDraft('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSubmit(event);
    }
  };

  const topicLabel = TOPICS.find((t) => t.id === topic)?.label;

  return (
    <Card className="er-chat er-card--wide" label={`Chat: ${topicLabel}`}>
      <div className="er-card__head">
        <h1 className="er-title">Chat</h1>
        <BackLink onClick={onBack} label="Thema wechseln" />
      </div>

      <div className="er-messages" ref={listRef} role="log" aria-live="polite" aria-label="Gespräch">
        {lines.map((line) =>
          line.role === 'user' ? (
            <div key={line.id} className="er-line er-line--me">
              <span className="er-line__who">Du</span>
              <div className="er-msg er-msg--me" lang="de">
                {line.content}
              </div>
              {line.failed && (
                <div className="er-msg__retry">
                  <span>Nicht gesendet.</span>
                  <button type="button" className="er-link" onClick={() => retry(line.id)} disabled={pending}>
                    Erneut senden
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div key={line.id} className="er-line er-line--coach">
              <span className="er-line__who">Coach</span>
              <div className="er-msg er-msg--coach" lang="de">
                {line.content}
              </div>
            </div>
          ),
        )}
        {pending && (
          <div className="er-line er-line--coach">
            <span className="er-line__who">Coach</span>
            <div className="er-typing" role="status" aria-label="Der Coach schreibt">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>

      <form className="er-composer" onSubmit={onSubmit}>
        <label htmlFor="er-chat-input" className="er-visually-hidden">
          Nachricht
        </label>
        <textarea
          id="er-chat-input"
          ref={inputRef}
          className="er-composer__input"
          rows={1}
          placeholder="Nachricht schreiben …"
          value={draft}
          maxLength={CHAT_MAX_MESSAGE_CHARS}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          lang="de"
        />
        <button type="submit" className="er-link" disabled={pending || !draft.trim()}>
          Senden <span aria-hidden="true">→</span>
        </button>
      </form>
    </Card>
  );
}
