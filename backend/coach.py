"""Milestone 2: the text chat coach, and the mood/length settings for a voice call.

Everything here is built on the server from fixed choices. The browser sends only enum
values (a topic, a mood, a length); it never sends prompt text.
"""

from __future__ import annotations

import os
from typing import Any

# ---------------------------------------------------------------------------
# Chat coach (POST /api/chat)
# ---------------------------------------------------------------------------

# A small, cheap text model (Responses API). Override with CHAT_MODEL in .env.local.
DEFAULT_CHAT_MODEL = "gpt-6-luna"
CHAT_MAX_OUTPUT_TOKENS = 600
CHAT_MAX_MESSAGE_CHARS = 1000
CHAT_MAX_TURNS = 20

CHAT_TOPICS: dict[str, dict[str, str]] = {
    "artikel": {
        "de": "Artikel",
        "focus": (
            "Thema: Artikel (der, die, das; ein, eine; die Fälle der Artikel). Frag nach dem "
            "Artikel einzelner Nomen, lass den Lernenden Sätze mit Artikeln bilden und frag, wie "
            "er sich entscheidet. Gib bei Bedarf eine kurze Faustregel (z. B. -ung ist feminin)."
        ),
    },
    "satzbau": {
        "de": "Satzbau",
        "focus": (
            "Thema: Satzbau (Verb an zweiter Stelle, Verb am Ende im Nebensatz, Satzklammer, "
            "Zeit-Art-Ort). Lass den Lernenden kurze Sätze bilden, umstellen oder mit weil, dass, "
            "wenn verbinden."
        ),
    },
    "wortschatz": {
        "de": "Wortschatz",
        "focus": (
            "Thema: Wortschatz. Übt Alltagswörter in kleinen Situationen: frag nach einem Wort, "
            "lass den Lernenden es in einem eigenen Satz benutzen, biete ein passendes Synonym "
            "oder eine feste Wendung an."
        ),
    },
}

CHAT_COACH_INSTRUCTIONS = (
    "Du bist ein freundlicher Deutsch-Coach in einem Text-Chat. Antworte immer auf Deutsch, "
    "kurz (höchstens zwei bis drei Sätze) und in einfacher, natürlicher Sprache auf etwa "
    "B1-Niveau. Stelle genau eine Frage pro Nachricht. Wenn der Lernende einen Fehler macht, "
    "korrigiere ihn, indem du den Satz beiläufig richtig wiederholst (Recast), ohne lange "
    "Grammatik-Erklärungen. Bleib beim gewählten Thema; wenn der Lernende abschweift, führ ihn "
    "freundlich zurück. Kein Markdown, keine Listen, keine Emojis."
)


def chat_model() -> str:
    return os.environ.get("CHAT_MODEL") or DEFAULT_CHAT_MODEL


def chat_instructions(topic: str) -> str:
    return f"{CHAT_COACH_INSTRUCTIONS}\n{CHAT_TOPICS[topic]['focus']}"


def chat_opening_message(topic: str) -> str:
    """The first learner message the app sends for a topic."""
    return f"Ich möchte heute {CHAT_TOPICS[topic]['de']} üben."


def build_chat_input(topic: str, messages: list[dict[str, str]]) -> list[dict[str, Any]]:
    """Developer message with the coach instructions, then the last CHAT_MAX_TURNS turns."""
    recent = messages[-CHAT_MAX_TURNS:]
    return [{"role": "developer", "content": chat_instructions(topic)}] + [
        {"role": m["role"], "content": m["content"]} for m in recent
    ]


def run_chat(client: Any, topic: str, messages: list[dict[str, str]]) -> str:
    """One coach reply. Returns the text, or '' when the model produced none."""
    response = client.responses.create(
        model=chat_model(),
        input=build_chat_input(topic, messages),
        reasoning={"effort": "none"},
        max_output_tokens=CHAT_MAX_OUTPUT_TOKENS,
        store=False,
    )
    text = getattr(response, "output_text", None)
    return text.strip() if isinstance(text, str) else ""


# ---------------------------------------------------------------------------
# Voice call: mood and length (POST /voice/realtime/session with mood + length)
# ---------------------------------------------------------------------------

# A call has no character, no situation, no level and no memory: only the language, the
# mood, the length and the timing. The model greets on its own (no scripted first line).

CALL_LANGUAGE = (
    "Du führst ein entspanntes Telefongespräch auf Deutsch mit jemandem, der Deutsch lernt. "
    "Sprich nur Deutsch. Halte deine Antworten kurz, meist ein bis drei Sätze, wie in einem "
    "echten Gespräch. Lass Pausen zu: wenn der Lernende überlegt, warte, statt sofort "
    "weiterzureden."
)

# The learner is at B1 in every call.
CALL_LEVEL = (
    "Niveau: Der Lernende ist auf B1. Sprich klares B1-Deutsch: kurze Sätze, Alltagswörter, "
    "normales Tempo. Wenn er etwas nicht versteht, sag es einfacher, statt ins Englische zu wechseln."
)

# Free call: the learner picks the topic, and the coach follows it.
CALL_FREE = (
    "Thema: frei. Begrüße ihn zu Beginn kurz und frag, worüber er sprechen möchte. Bleib bei "
    "dem Thema, das er wählt, und lenk nicht auf Grammatik."
)


def call_guided(brief: dict[str, str]) -> str:
    """Guided call opened from Profil: a role, a speaking goal and a first question for one B1
    subskill (from b1_index.json). The coach never names the grammar or supplies the form."""
    return (
        f"Rolle: {brief['rolle']}\n"
        f"Ziel: {brief['ziel']} Wenn er die Form selbst benutzt, reagier inhaltlich darauf, nicht "
        "mit Lob für die Grammatik. Fehler korrigierst du so, wie es die Art der Korrektur unten sagt.\n"
        f"Einstieg: Begrüße ihn kurz. {brief['einstieg']}"
    )

# Accent steering. One constant so it is easy to remove if it sounds forced.
CALL_ACCENT = (
    "Aussprache: Sprich wie jemand aus Deutschland, mit natürlicher, standarddeutscher "
    "Aussprache und Betonung, nicht wie ein Sprecher mit englischem Akzent."
)

# The voice the learner picks in the call setup. OpenAI does not label voices by gender;
# by ear marin sounds female and cedar male (both are the recommended Realtime voices).
CALL_VOICES: dict[str, str] = {"weiblich": "marin", "maennlich": "cedar"}
DEFAULT_CALL_VOICE = "weiblich"

# Semantic turn detection: the model judges from the words and the voice whether the learner
# has finished. Eagerness sets how long it waits: low up to ~8 s (felt slow, no flow), medium
# ~4 s, high ~2 s, auto = medium. Set it with REALTIME_EAGERNESS in .env.local; default medium.
# interrupt_response False: a sound from the learner no longer cuts the coach off on its own.
# The browser stops the coach only when the learner keeps talking (tutorSession.ts, barge-in),
# so a "mhm", a cough or the coach's own echo does not interrupt.
CALL_EAGERNESS = ("low", "medium", "high", "auto")
DEFAULT_CALL_EAGERNESS = "medium"


def call_eagerness() -> str:
    value = (os.environ.get("REALTIME_EAGERNESS") or "").strip().lower()
    return value if value in CALL_EAGERNESS else DEFAULT_CALL_EAGERNESS


def call_turn_detection() -> dict[str, Any]:
    return {"type": "semantic_vad", "eagerness": call_eagerness(), "interrupt_response": False}

CALL_MOODS: dict[str, dict[str, str]] = {
    "locker": {
        "de": "locker",
        "style": (
            "Gesprächsstil: locker. Entspannt und freundlich, du duzt und darfst leicht "
            "humorvoll sein. Natürliches Tempo, Alltagssprache. Der Lernende bestimmt das Thema; "
            "folge ihm."
        ),
        "correction": (
            "Korrekturen: Korrigiere nur Fehler, die das Verständnis stören. Dann wiederhole die "
            "richtige Form kurz und natürlich und mach weiter. Alles andere lässt du stehen."
        ),
        "feedback_style": "native_friend",
    },
    "geduldig": {
        "de": "geduldig",
        "style": (
            "Gesprächsstil: geduldig. Ruhig, warm und ermutigend. Sprich langsam, in kurzen "
            "Sätzen und mit einfachen Wörtern. Wenn der Lernende ein Wort sucht, biete ihm "
            "freundlich eines an."
        ),
        "correction": (
            "Korrekturen: Wiederhole die richtige Form beiläufig in deiner Antwort, ohne auf den "
            "Fehler zu zeigen und ohne Grammatik zu erklären."
        ),
        "feedback_style": "kind_coach",
    },
    "streng": {
        "de": "streng",
        "style": (
            "Gesprächsstil: streng. Freundlich, aber fordernd. Normales Tempo; erwarte ganze "
            "Sätze und frag nach, wenn eine Antwort zu kurz ist."
        ),
        "correction": (
            "Korrekturen: Benenne klare Fehler kurz ('Kleine Korrektur: ...'), gib die richtige "
            "Form und bitte den Lernenden, den Satz richtig zu wiederholen. Höchstens ein Fehler "
            "pro Antwort."
        ),
        "feedback_style": "examiner",
    },
}

CALL_LENGTHS: dict[int, str] = {
    5: "Gesprächslänge: etwa 5 Minuten.",
    10: "Gesprächslänge: etwa 10 Minuten.",
    15: "Gesprächslänge: etwa 15 Minuten.",
}

CALL_TIME_NOTE = (
    "Die App achtet auf die Zeit. Wenn du eine Systemnotiz bekommst, dass das Gespräch bald "
    "endet, komm mit deiner nächsten Antwort zu einem natürlichen Abschluss."
)

# Sent by the browser over the data channel about one minute before the end. The browser
# only chooses *when* to send it; the text is fixed here and returned with the session.
CALL_WRAP_UP_NOTE = (
    "Systemnotiz: Noch etwa eine Minute. Bring das Gespräch mit deiner nächsten Antwort "
    "freundlich zu einem Abschluss und sag kurz, was der Lernende gut gemacht hat."
)


def call_prompt(mood: str, length: int, target: str | None = None) -> str:
    """The whole prompt for a mood call (the save_phrase tool note is added by realtime.py).
    With a target (a B1 subskill id) the call is guided practice for it; without, it is free."""
    import learning  # local: learning reads b1_index.json; coach stays importable on its own

    m = CALL_MOODS[mood]
    brief = learning.call_brief(target) if target else None
    focus = call_guided(brief) if brief else CALL_FREE
    return "\n\n".join(
        (CALL_LANGUAGE, CALL_LEVEL, focus, CALL_ACCENT, m["style"], m["correction"], CALL_LENGTHS[length], CALL_TIME_NOTE)
    )


def call_voice(gender: str | None) -> str:
    return CALL_VOICES[gender or DEFAULT_CALL_VOICE]
