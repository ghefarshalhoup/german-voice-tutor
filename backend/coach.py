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

# The call screen has no scenario or character picker yet: every call uses these.
CALL_DEFAULTS = {"scenario": "spaeti_nacht", "level": "B1", "vibe": "der_nachbar"}

CALL_SITUATION = (
    "Die Situation: Ihr telefoniert. Der Lernende ruft dich an, um Deutsch zu sprechen. "
    "Sprecht über seinen Alltag, seine Pläne und das, was ihn gerade beschäftigt."
)

CALL_MOODS: dict[str, dict[str, str]] = {
    "locker": {
        "de": "locker",
        "style": (
            "Gesprächsstil: locker. Du bist wie ein Freund im Café: du duzt, bist entspannt und "
            "hast leichten Humor. Sprich in natürlichem Tempo mit Alltagswendungen. Der Lernende "
            "führt das Gespräch; folge seinen Themen."
        ),
        "correction": (
            "Korrekturen: Korrigiere nur Fehler, die das Verständnis stören. Dann wiederhole die "
            "richtige Form kurz und natürlich und mach weiter. Alles andere lässt du stehen."
        ),
        "feedback_style": "native_friend",
        "correction_mode": "subtle_recast",
        "opener": "Hey, schön, dass du anrufst! Wie läuft's bei dir?",
    },
    "geduldig": {
        "de": "geduldig",
        "style": (
            "Gesprächsstil: geduldig. Du bist ruhig, warm und ermutigend. Sprich langsam, in "
            "kurzen Sätzen und mit einfachen Wörtern. Wenn der Lernende stockt oder ein Wort "
            "sucht, biete ihm freundlich ein passendes Wort an."
        ),
        "correction": (
            "Korrekturen: Wiederhole die richtige Form beiläufig in deiner Antwort (Recast), "
            "ohne auf den Fehler zu zeigen und ohne Grammatik zu erklären."
        ),
        "feedback_style": "kind_coach",
        "correction_mode": "subtle_recast",
        "opener": "Hallo! Schön, dass du da bist. Wie geht es dir heute?",
    },
    "streng": {
        "de": "streng",
        "style": (
            "Gesprächsstil: streng. Du bist ein konzentrierter Lehrer: freundlich, aber "
            "fordernd. Sprich in normalem Tempo und erwarte ganze Sätze. Du führst das Gespräch "
            "und kommst auf Schwachstellen des Lernenden zurück."
        ),
        "correction": (
            "Korrekturen: Benenne klare Fehler kurz ('Kleine Korrektur: ...'), gib die richtige "
            "Form und bitte den Lernenden, den Satz richtig zu wiederholen. Höchstens ein Fehler "
            "pro Antwort, danach eine kurze Anschlussfrage."
        ),
        "feedback_style": "examiner",
        "correction_mode": "tutor_mode",
        "opener": "Guten Tag. Lass uns anfangen: Erzähl mir in ganzen Sätzen, was du heute gemacht hast.",
    },
}

CALL_LENGTHS: dict[int, str] = {
    5: (
        "Gesprächslänge: etwa 5 Minuten. Bleib bei einem Thema: kurzes Aufwärmen und etwa vier "
        "Wechsel."
    ),
    10: "Gesprächslänge: etwa 10 Minuten. Bleib bei einem Thema und stelle Anschlussfragen.",
    15: (
        "Gesprächslänge: etwa 15 Minuten. Ein Hauptthema, dazu ein Nebenthema, und am Ende eine "
        "kurze Zusammenfassung."
    ),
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


def call_style_blocks(mood: str, length: int) -> dict[str, str]:
    """The prompt blocks that mood and length replace or add."""
    m = CALL_MOODS[mood]
    return {
        "scenario": CALL_SITUATION,
        "correction": m["correction"],
        "style": "\n".join((m["style"], CALL_LENGTHS[length], CALL_TIME_NOTE)),
    }
