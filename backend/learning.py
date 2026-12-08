"""The shared B1 learning loop: the skill index, the evidence, the status rules, the next step.

Studio and Stimme both end in `record_session()`:

    session id ─┬─ already saved? → the stored result again (a retry never counts twice)
                └─ new → store the session and its observations, recompute the touched
                         subskills, keep or move the one shared next step

An observation is what the learner produced for one subskill: the example in their own words,
the date, written (Studio) or spoken (Stimme), right or wrong, and whether help was given.
The model proposes; the rules here decide. Status per subskill (one tested place to tune):

    Noch nicht geprüft  no observation
    Im Aufbau           observations, but not yet two independent correct uses
    Gezeigt             two independent correct uses on different examples
    Später bestätigt    after that, another independent correct use on a later day, on an
                        example not used before

Guided practice (a hint, a repetition of the coach's words) is kept and shown, never counted as
independent. A wrong independent attempt after "Gezeigt" sets "erneut prüfen"; it erases nothing.

Everything lives in one JSON file on this machine (LEARNING_PATH, default
backend/data/learning.json), written atomically.
"""

from __future__ import annotations

import json
import os
import re
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

_BACKEND = Path(__file__).resolve().parent

INDEX: dict[str, Any] = json.loads((_BACKEND / "b1_index.json").read_text(encoding="utf-8"))


def _collect_subskills() -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for area in INDEX["areas"]:
        for skill in area["skills"]:
            for sub in skill["subskills"]:
                out[sub["id"]] = {
                    **sub,
                    "skill_id": skill["id"],
                    "skill_label": skill["label"],
                    "area_id": area["id"],
                    "area_label": area["label"],
                }
    return out


SUBSKILLS: dict[str, dict[str, Any]] = _collect_subskills()
SUBSKILL_IDS: list[str] = list(SUBSKILLS)  # index order

# ---------------------------------------------------------------------------
# The rules
# ---------------------------------------------------------------------------

SHOWN_AFTER = 2  # independent correct uses on different examples

STATUS_LABELS = {
    "untested": "Noch nicht geprüft",
    "building": "Im Aufbau",
    "shown": "Gezeigt",
    "confirmed": "Später bestätigt",
}

CHANNELS = ("written", "spoken")
OUTCOMES = ("correct", "wrong", "partly")


def normalize(text: str) -> str:
    """Lower case, punctuation and quotes removed, single spaces: for comparing examples."""
    return " ".join(re.sub(r"[^\w\s]", " ", text.lower()).split())


def subskill_status(observations: list[dict[str, Any]]) -> dict[str, Any]:
    """The status of one subskill from its observations (any order)."""
    obs = sorted(observations, key=lambda o: (o["date"], o.get("seq", 0)))
    counts = {c: {"independent": 0, "guided": 0, "wrong": 0} for c in CHANNELS}
    examples: set[str] = set()  # distinct independent correct examples before "Gezeigt"
    shown_on: Optional[str] = None
    shown_examples: set[str] = set()
    confirmed_on: Optional[str] = None
    recheck = False
    for o in obs:
        independent = not o.get("help")
        correct = o["outcome"] == "correct"
        bucket = counts[o["channel"]]
        if correct and independent:
            bucket["independent"] += 1
        elif correct:
            bucket["guided"] += 1
        else:
            bucket["wrong"] += 1
        if not independent:
            continue
        example = normalize(o.get("example", ""))
        if correct:
            if shown_on is None:
                examples.add(example)
                if len(examples) >= SHOWN_AFTER:
                    shown_on = o["date"]
                    shown_examples = set(examples)
            else:
                recheck = False
                if confirmed_on is None and o["date"] > shown_on and example not in shown_examples:
                    confirmed_on = o["date"]
        elif shown_on is not None:
            recheck = True
    if confirmed_on:
        status = "confirmed"
    elif shown_on:
        status = "shown"
    elif obs:
        status = "building"
    else:
        status = "untested"
    return {
        "status": status,
        "label": STATUS_LABELS[status],
        "recheck": recheck,
        "counts": counts,
        "shown_on": shown_on,
        "confirmed_on": confirmed_on,
        "needed": 0 if shown_on else SHOWN_AFTER - len(examples),
    }


def statuses(evidence: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    by_sub: dict[str, list[dict[str, Any]]] = {sid: [] for sid in SUBSKILL_IDS}
    for e in evidence:
        if e["subskill"] in by_sub:
            by_sub[e["subskill"]].append(e)
    return {sid: subskill_status(obs) for sid, obs in by_sub.items()}


def _next_day(iso: str) -> str:
    return (date.fromisoformat(iso) + timedelta(days=1)).isoformat()


def rule_for(subskill: str, all_statuses: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """What to do next for one subskill: the activity, the reason, and a date when it waits."""
    st = all_statuses[subskill]
    written = st["counts"]["written"]["independent"]
    spoken = st["counts"]["spoken"]["independent"]
    due = None
    if st["status"] == "confirmed":
        for sid in SUBSKILL_IDS:  # the next subskill in the index that is not confirmed yet
            if all_statuses[sid]["status"] != "confirmed":
                return rule_for(sid, all_statuses)
        activity, reason = "stimme", "Bestätigt. Benutze es weiter frei im Gespräch."
    elif st["recheck"]:
        activity, reason = "studio", "Zuletzt war eine Antwort ohne Hilfe falsch. Kurz neu prüfen."
    elif st["status"] == "untested":
        activity, reason = "studio", "Noch nicht geprüft. Eine kurze Übung zeigt, wo du stehst."
    elif st["status"] == "building":
        n = st["needed"]
        times = "einmal" if n == 1 else f"{n}-mal"
        if written > 0 and spoken == 0:
            # written once without help: the next independent use can come from a call
            activity = "stimme"
            reason = f"Schriftlich ohne Hilfe richtig. Noch {times} frei benutzen, am besten im Gespräch, dann gilt es als gezeigt."
        else:
            activity, reason = "studio", f"Noch {times} ohne Hilfe richtig, an einem neuen Beispiel, dann gilt es als gezeigt."
    elif spoken == 0:
        activity, reason = "stimme", "Schriftlich gezeigt. Jetzt im Gespräch anwenden."
    elif written == 0:
        activity, reason = "studio", "Im Gespräch gezeigt. Jetzt schriftlich prüfen."
    else:
        due = _next_day(st["shown_on"])
        activity = "studio"
        reason = "Schriftlich und im Gespräch gezeigt. An einem späteren Tag mit einem neuen Beispiel prüfen, dann gilt es als bestätigt."
    return {"subskill": subskill, "activity": activity, "reason": reason, "due": due}


def default_next_step(all_statuses: dict[str, dict[str, Any]], today: str) -> Optional[dict[str, Any]]:
    if not SUBSKILL_IDS:
        return None
    first = next((sid for sid in SUBSKILL_IDS if all_statuses[sid]["status"] != "confirmed"), SUBSKILL_IDS[0])
    return {**rule_for(first, all_statuses), "since": today}


def next_step_after(
    current: Optional[dict[str, Any]],
    touched: list[str],
    all_statuses: dict[str, dict[str, Any]],
    today: str,
    coach: Optional[dict[str, Any]] = None,
) -> Optional[dict[str, Any]]:
    """The one shared next step after a session.

    It stays as it is unless the session added evidence for its subskill (or there is none yet).
    The rules choose subskill and activity; the coach's own sentence is used as the reason only
    when the coach proposed the same subskill and activity."""
    if current and current.get("subskill") in SUBSKILLS and current["subskill"] not in touched:
        return current
    if not touched:
        return current if current and current.get("subskill") in SUBSKILLS else default_next_step(all_statuses, today)
    focus = current["subskill"] if current and current.get("subskill") in touched else touched[0]
    step = rule_for(focus, all_statuses)
    if coach and coach.get("subskill") == step["subskill"] and coach.get("activity") == step["activity"]:
        reason = (coach.get("reason") or "").strip()
        if reason:
            step["reason"] = reason[:240]
    same = current and current.get("subskill") == step["subskill"] and current.get("activity") == step["activity"]
    step["since"] = current["since"] if same and current.get("since") else today
    return step


# ---------------------------------------------------------------------------
# The store
# ---------------------------------------------------------------------------

_lock = threading.Lock()
SESSIONS_SHOWN = 20


def learning_path() -> Path:
    raw = os.environ.get("LEARNING_PATH")
    return Path(raw) if raw else _BACKEND / "data" / "learning.json"


def load_state() -> dict[str, Any]:
    try:
        data = json.loads(learning_path().read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    data.setdefault("sessions", [])
    data.setdefault("evidence", [])
    data.setdefault("next_step", None)
    return data


def _write_state(data: dict[str, Any]) -> None:
    path = learning_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def find_session(session_id: str) -> Optional[dict[str, Any]]:
    return next((s for s in load_state()["sessions"] if s["id"] == session_id), None)


def _clean_observation(o: dict[str, Any]) -> Optional[dict[str, Any]]:
    if o.get("subskill") not in SUBSKILLS or o.get("channel") not in CHANNELS or o.get("outcome") not in OUTCOMES:
        return None
    example = " ".join(str(o.get("example") or "").split())[:300]
    if not example:
        return None
    return {
        "key": str(o.get("key") or normalize(example))[:200],
        "subskill": o["subskill"],
        "source": o.get("source") or ("studio" if o["channel"] == "written" else "stimme"),
        "channel": o["channel"],
        "example": example,
        "answer": " ".join(str(o.get("answer") or "").split())[:300],
        "expected": " ".join(str(o.get("expected") or "").split())[:300],
        "outcome": o["outcome"],
        "help": bool(o.get("help")),
        "note": " ".join(str(o.get("note") or "").split())[:300],
    }


def record_session(
    session_id: str,
    kind: str,
    observations: list[dict[str, Any]],
    *,
    mode: Optional[str] = None,
    target: Optional[str] = None,
    title: str = "",
    coach_next: Optional[dict[str, Any]] = None,
    extra: Optional[dict[str, Any]] = None,
    today: Optional[date] = None,
) -> dict[str, Any]:
    """Save one finished session once. A second call with the same id changes nothing and
    returns what the first one saved (replayed=True)."""
    with _lock:
        state = load_state()
        old = next((s for s in state["sessions"] if s["id"] == session_id), None)
        if old is not None:
            return {
                "saved": False,
                "replayed": True,
                "session": old,
                "evidence": [e for e in state["evidence"] if e["session_id"] == session_id],
                "next_step": state["next_step"],
            }
        day = (today or date.today()).isoformat()
        seq = len(state["evidence"])
        new: list[dict[str, Any]] = []
        keys: set[str] = set()
        for raw in observations:
            o = _clean_observation(raw)
            if o is None or o["key"] in keys:
                continue
            keys.add(o["key"])
            seq += 1
            new.append({"id": f"{session_id}:{o['key']}", "session_id": session_id, "date": day, "seq": seq, **o})
        state["evidence"].extend(new)
        touched = [sid for sid in SUBSKILL_IDS if any(e["subskill"] == sid for e in new)]
        all_statuses = statuses(state["evidence"])
        state["next_step"] = next_step_after(state["next_step"], touched, all_statuses, day, coach_next)
        session = {
            "id": session_id,
            "kind": kind,
            "mode": mode,
            "target": target if target in SUBSKILLS else None,
            "title": title,
            "date": day,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "evidence": len(new),
            "subskills": touched,
            **(extra or {}),
        }
        state["sessions"].append(session)
        _write_state(state)
        return {"saved": True, "replayed": False, "session": session, "evidence": new, "next_step": state["next_step"]}


def reset() -> Optional[str]:
    """Start over: the file is kept next to it as a dated backup, never deleted."""
    with _lock:
        path = learning_path()
        if not path.exists():
            return None
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        backup = path.with_name(f"{path.stem}.backup-{stamp}{path.suffix}")
        path.replace(backup)
        return backup.name


# ---------------------------------------------------------------------------
# Views: the Profil, and the coach's prompts
# ---------------------------------------------------------------------------


def _with_labels(step: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if not step or step.get("subskill") not in SUBSKILLS:
        return step
    sub = SUBSKILLS[step["subskill"]]
    return {**step, "label": sub["label"], "skill_label": sub["skill_label"], "short": sub["short"]}


def overview(today: Optional[date] = None) -> dict[str, Any]:
    """Everything the Profil shows: the next step, the index with statuses and evidence, the
    latest sessions."""
    state = load_state()
    all_statuses = statuses(state["evidence"])
    day = (today or date.today()).isoformat()
    next_step = state["next_step"] if state["next_step"] else default_next_step(all_statuses, day)
    areas = []
    for area in INDEX["areas"]:
        skills = []
        for skill in area["skills"]:
            subs = []
            for sub in skill["subskills"]:
                evidence = sorted(
                    (e for e in state["evidence"] if e["subskill"] == sub["id"]),
                    key=lambda e: (e["date"], e["seq"]),
                    reverse=True,
                )
                st = all_statuses[sub["id"]]
                subs.append({**st, "statusLabel": st["label"], "id": sub["id"], "label": sub["label"], "short": sub["short"], "evidence": evidence})
            order = ["untested", "building", "shown", "confirmed"]
            tested = [s for s in subs if s["status"] != "untested"]
            # The skill shows its weakest tested subskill; untouched skills stay "Noch nicht geprüft".
            status = min((s["status"] for s in tested), key=order.index) if tested else "untested"
            skills.append({"id": skill["id"], "label": skill["label"], "vhs": skill.get("vhs", []), "status": status, "statusLabel": STATUS_LABELS[status], "subskills": subs})
        areas.append({"id": area["id"], "label": area["label"], "skills": skills})
    return {
        "level": INDEX["level"],
        "next_step": _with_labels(next_step),
        "areas": areas,
        "sessions": list(reversed(state["sessions"]))[:SESSIONS_SHOWN],
    }


def prompt_summary() -> str:
    """For the coach: the subskills it may tag, their status and evidence counts, and the
    shared next step. Data, not instructions."""
    state = load_state()
    all_statuses = statuses(state["evidence"])
    subs = []
    for sid, sub in SUBSKILLS.items():
        st = all_statuses[sid]
        subs.append(
            {
                "id": sid,
                "label": sub["label"],
                "what": sub["description"],
                "status": st["label"] + (" (erneut prüfen)" if st["recheck"] else ""),
                "written_independent": st["counts"]["written"]["independent"],
                "spoken_independent": st["counts"]["spoken"]["independent"],
                "wrong": st["counts"]["written"]["wrong"] + st["counts"]["spoken"]["wrong"],
            }
        )
    step = state["next_step"] or default_next_step(all_statuses, date.today().isoformat())
    return json.dumps({"subskills": subs, "shared_next_step": _with_labels(step)}, ensure_ascii=False, indent=2)


def call_brief(subskill: Optional[str]) -> Optional[dict[str, str]]:
    sub = SUBSKILLS.get(subskill or "")
    return dict(sub["call"]) if sub and sub.get("call") else None


# ---------------------------------------------------------------------------
# Studio: observations from the finished conversation (no model involved)
# ---------------------------------------------------------------------------

ANSWERS_PREFIX = "ANTWORTEN"
NO_ANSWER = "(keine Antwort)"
_ANSWER_LINE = re.compile(r"^\d+\.\s*\[id ([^\]]+)\]\s")


def parse_answers(text: str, exercise: dict[str, Any]) -> dict[str, list[str]]:
    """The learner's answers from an ANTWORTEN message (see answersMessage in the browser)."""
    kinds = {str(i.get("id")): i.get("kind") for i in exercise.get("items") or []}
    out: dict[str, list[str]] = {}
    for line in text.splitlines():
        m = _ANSWER_LINE.match(line.strip())
        if not m or " → " not in line:
            continue
        item_id = m.group(1).strip()
        answer = line.rsplit(" → ", 1)[1].strip()
        if kinds.get(item_id) == "gaps":
            values = [part.partition(": ")[2].strip() for part in answer.split(" | ")]
        else:
            values = [answer]
        out[item_id] = ["" if v == NO_ANSWER else v for v in values]
    return out


def fill_prompt(item: dict[str, Any], values: list[str]) -> str:
    """The learner's sentence: the prompt with their answers in the gaps."""
    if item.get("kind") == "free_text":
        return values[0] if values else ""
    prompt = str(item.get("prompt") or "")
    filled = prompt
    for v in values:
        if "___" in filled:
            filled = filled.replace("___", v, 1)
        else:
            return f"{prompt} → {' · '.join(values)}"
    return filled


def studio_observations(messages: list[dict[str, str]]) -> list[dict[str, Any]]:
    """One observation per graded item that the coach tagged with a subskill and the learner
    answered. Skipped items leave nothing; the coach's `assisted` flag marks help for that item
    only."""
    obs: list[dict[str, Any]] = []
    exercise: Optional[dict[str, Any]] = None
    answered: Optional[dict[str, list[str]]] = None
    answered_exercise: Optional[dict[str, Any]] = None
    for m in messages:
        if m["role"] == "user":
            if m["content"].startswith(ANSWERS_PREFIX) and exercise is not None:
                answered, answered_exercise = parse_answers(m["content"], exercise), exercise
            continue
        try:
            reply = json.loads(m["content"])
        except ValueError:
            continue
        if not isinstance(reply, dict):
            continue
        results = reply.get("results")
        if results and answered is not None and answered_exercise is not None:
            items = {str(i.get("id")): i for i in answered_exercise.get("items") or []}
            title = str(answered_exercise.get("title") or "")
            for r in results:
                item = items.get(str(r.get("id")))
                if not item or item.get("skill") not in SUBSKILLS:
                    continue
                values = answered.get(str(item["id"])) or []
                if not any(v.strip() for v in values):
                    continue  # skipped: no evidence
                verdict = r.get("verdict")
                outcome = {"right": "correct", "wrong": "wrong", "partly": "partly"}.get(verdict)
                if outcome is None:
                    continue
                example = fill_prompt(item, values)
                obs.append(
                    {
                        "key": f"{title}#{item['id']}",
                        "subskill": item["skill"],
                        "source": "studio",
                        "channel": "written",
                        "example": example,
                        "answer": " · ".join(values),
                        "expected": r.get("solution") or (example if outcome == "correct" else ""),
                        "outcome": outcome,
                        "help": bool(r.get("assisted")),
                        "note": r.get("note") or "",
                    }
                )
            answered = answered_exercise = None
        if reply.get("exercise"):
            exercise = reply["exercise"]
    return obs


# ---------------------------------------------------------------------------
# Stimme: observations from the call transcript (a model proposes, the code verifies)
# ---------------------------------------------------------------------------

DEFAULT_EVIDENCE_MODEL = "gpt-6.2-sol"


def evidence_model() -> str:
    return os.environ.get("EVIDENCE_MODEL") or os.environ.get("STUDIO_MODEL") or DEFAULT_EVIDENCE_MODEL


def call_evidence_schema() -> dict[str, Any]:
    item = {
        "type": "object",
        "properties": {
            "subskill": {"type": "string", "enum": SUBSKILL_IDS},
            "quote": {"type": "string"},
            "outcome": {"type": "string", "enum": ["correct", "wrong"]},
            "note": {"type": "string"},
        },
        "required": ["subskill", "quote", "outcome", "note"],
        "additionalProperties": False,
    }
    return {
        "type": "object",
        "properties": {"evidence": {"type": "array", "items": item}},
        "required": ["evidence"],
        "additionalProperties": False,
    }


CALL_EVIDENCE_INSTRUCTIONS = """\
You read the transcript of a spoken German practice call between a coach and a B1 learner.
Find the places where the LEARNER used one of the subskills listed below. For each use return:
- subskill: its id
- quote: the learner's words, copied character for character from one "Lernender" line,
  3 to 12 words, containing the construction (for example "Ich fahre mit dem Zug")
- outcome: correct or wrong, judged only for this subskill (ignore other mistakes)
- note: a few words on why, in English

Rules: only the learner's lines count, never the coach's. If the learner only repeats words the
coach just said, still return it (the app marks it as guided). Skip anything you are not sure the
transcript heard correctly. Do not invent uses. Return an empty list when there are none.
"""


def _transcript(messages: list[dict[str, str]]) -> str:
    lines = []
    for m in messages:
        text = " ".join(m["content"].split())
        if text:
            lines.append(f"{'Lernender' if m['role'] == 'user' else 'Coach'}: {text}")
    return "\n".join(lines)


def extract_call_candidates(client: Any, messages: list[dict[str, str]]) -> list[dict[str, Any]]:
    """Ask the model which learner lines use a subskill. Its answer is checked by
    verify_call_evidence before anything is saved."""
    if not SUBSKILL_IDS or not any(m["role"] == "user" and m["content"].strip() for m in messages):
        return []
    subskills = "\n".join(f"- {sid}: {s['label']}. {s['description']}" for sid, s in SUBSKILLS.items())
    response = client.responses.create(
        model=evidence_model(),
        input=[
            {"role": "developer", "content": f"{CALL_EVIDENCE_INSTRUCTIONS}\nSubskills:\n{subskills}"},
            {"role": "user", "content": f"Transcript:\n{_transcript(messages)}"},
        ],
        store=False,
        text={"format": {"type": "json_schema", "name": "call_evidence", "schema": call_evidence_schema(), "strict": True}},
    )
    raw = getattr(response, "output_text", None)
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("the evidence model returned no text")
    data = json.loads(raw)
    items = data.get("evidence") if isinstance(data, dict) else None
    return items if isinstance(items, list) else []


def verify_call_evidence(candidates: list[dict[str, Any]], messages: list[dict[str, str]]) -> list[dict[str, Any]]:
    """Keep a candidate only if its quote really is in one of the learner's lines and contains
    the subskill's construction. If the coach's line just before had the same words, the learner
    repeated them: guided practice."""
    turns = [(m["role"], normalize(m["content"])) for m in messages]
    obs: list[dict[str, Any]] = []
    for c in candidates:
        sub = SUBSKILLS.get(str(c.get("subskill")))
        quote = " ".join(str(c.get("quote") or "").split())
        nq = normalize(quote)
        if not sub or len(nq.split()) < 2 or c.get("outcome") not in ("correct", "wrong"):
            continue
        at = next((i for i, (role, text) in enumerate(turns) if role == "user" and nq in text), None)
        if at is None:
            continue
        core = nq
        if sub.get("pattern"):
            m = re.search(sub["pattern"], nq)
            if not m:
                continue
            after = re.match(r"\s+\w+", nq[m.end():])
            core = nq[m.start(): m.end() + (after.end() if after else 0)]
        coach_before = next((text for role, text in reversed(turns[:at]) if role == "assistant"), "")
        obs.append(
            {
                "key": f"{sub['id']}:{nq}",
                "subskill": sub["id"],
                "source": "stimme",
                "channel": "spoken",
                "example": quote,
                "answer": quote,
                "expected": "",
                "outcome": c["outcome"],
                "help": bool(core and core in coach_before),
                "note": str(c.get("note") or ""),
            }
        )
    return obs
