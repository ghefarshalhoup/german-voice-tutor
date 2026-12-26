"""The shared B1 learning loop: evidence rules, the next step, Studio and Stimme evidence.

Every OpenAI call is faked: nothing here reaches the network or costs money.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

os.environ.setdefault("OPENAI_API_KEY", "sk-test-dummy")

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402

import coach  # noqa: E402
import learning  # noqa: E402
import realtime  # noqa: E402
import server  # noqa: E402
import tutor_memory  # noqa: E402

DEM = "dativ_mit_bestimmt"
POSS = "dativ_mit_possessiv"
D1, D2, D3 = "2026-12-08", "2026-12-09", "2026-12-10"


def ob(example: str, day: str = D1, outcome: str = "correct", help: bool = False, channel: str = "written", seq: int = 0) -> dict:
    return {"subskill": DEM, "example": example, "date": day, "outcome": outcome, "help": help, "channel": channel, "seq": seq}


class TempStore(unittest.TestCase):
    """Each test gets its own learning.json and Studio profile."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.env = patch.dict(
            os.environ,
            {
                "LEARNING_PATH": str(Path(self.tmp.name) / "learning.json"),
                "STUDIO_PROFILE_PATH": str(Path(self.tmp.name) / "profile.json"),
            },
        )
        self.env.start()

    def tearDown(self) -> None:
        self.env.stop()
        self.tmp.cleanup()


# ---------------------------------------------------------------------------
# The rules
# ---------------------------------------------------------------------------


class StatusRulesTest(unittest.TestCase):
    def test_nothing_is_untested(self) -> None:
        st = learning.subskill_status([])
        self.assertEqual((st["status"], st["label"]), ("untested", "Noch nicht geprüft"))

    def test_two_independent_correct_examples_are_shown(self) -> None:
        st = learning.subskill_status([ob("Ich fahre mit dem Bruder.", seq=1)])
        self.assertEqual((st["status"], st["needed"]), ("building", 1))
        st = learning.subskill_status([ob("Ich fahre mit dem Bruder.", seq=1), ob("ich fahre mit dem zug", channel="spoken", seq=2)])
        self.assertEqual((st["status"], st["shown_on"]), ("shown", D1))
        self.assertEqual(st["counts"]["written"]["independent"], 1)
        self.assertEqual(st["counts"]["spoken"]["independent"], 1)

    def test_the_same_example_twice_is_not_two_uses(self) -> None:
        st = learning.subskill_status([ob("Ich fahre mit dem Zug.", seq=1), ob("ich fahre mit dem Zug", seq=2)])
        self.assertEqual(st["status"], "building")

    def test_guided_correct_does_not_count_as_independent(self) -> None:
        st = learning.subskill_status([ob("mit dem Zug", seq=1), ob("mit der Bahn", help=True, seq=2)])
        self.assertEqual(st["status"], "building")
        self.assertEqual(st["counts"]["written"]["guided"], 1)

    def test_confirmed_needs_a_fresh_unaided_success_on_a_later_day(self) -> None:
        shown = [ob("mit dem Zug", seq=1), ob("mit der Bahn", seq=2)]
        same_day = learning.subskill_status(shown + [ob("mit dem Chef", seq=3)])
        self.assertEqual(same_day["status"], "shown")
        old_example = learning.subskill_status(shown + [ob("mit dem Zug", day=D2, seq=3)])
        self.assertEqual(old_example["status"], "shown")
        guided = learning.subskill_status(shown + [ob("mit dem Chef", day=D2, help=True, seq=3)])
        self.assertEqual(guided["status"], "shown")
        later = learning.subskill_status(shown + [ob("mit dem Chef", day=D2, seq=3)])
        self.assertEqual((later["status"], later["label"], later["confirmed_on"]), ("confirmed", "Später bestätigt", D2))

    def test_an_unaided_mistake_after_shown_asks_for_a_recheck(self) -> None:
        shown = [ob("mit dem Zug", seq=1), ob("mit der Bahn", seq=2)]
        st = learning.subskill_status(shown + [ob("mit den Bus", day=D2, outcome="wrong", seq=3)])
        self.assertTrue(st["recheck"])
        self.assertEqual(learning.rule_for(DEM, {**learning.statuses([]), DEM: st})["activity"], "studio")
        st = learning.subskill_status(shown + [ob("mit den Bus", day=D2, outcome="wrong", seq=3), ob("mit dem Bus", day=D3, seq=4)])
        self.assertFalse(st["recheck"])

    def test_rules_pick_the_activity(self) -> None:
        def rule(*obs: dict) -> dict:
            return learning.rule_for(DEM, {**learning.statuses([]), DEM: learning.subskill_status(list(obs))})

        self.assertEqual(rule()["activity"], "studio")
        self.assertEqual(rule(ob("mit dem Bruder"))["activity"], "stimme")  # written once: use it in a call
        self.assertEqual(rule(ob("mit dem Zug", channel="spoken"))["activity"], "studio")
        both = rule(ob("mit dem Bruder", seq=1), ob("mit dem Zug", channel="spoken", seq=2))
        self.assertEqual((both["activity"], both["due"]), ("studio", D2))
        written_only = rule(ob("mit dem Bruder", seq=1), ob("mit der Bahn", seq=2))
        self.assertEqual(written_only["activity"], "stimme")


class NextStepTest(unittest.TestCase):
    def setUp(self) -> None:
        self.st = learning.statuses([{**ob("mit dem Bruder"), "subskill": DEM}])
        self.current = {"subskill": DEM, "activity": "studio", "reason": "alt", "due": None, "since": D1}

    def test_a_session_that_does_not_touch_the_target_keeps_it(self) -> None:
        self.assertEqual(learning.next_step_after(self.current, [], self.st, D2), self.current)
        self.assertEqual(learning.next_step_after(self.current, [POSS], self.st, D2), self.current)

    def test_touching_the_target_applies_the_rule(self) -> None:
        step = learning.next_step_after(self.current, [DEM], self.st, D2)
        self.assertEqual((step["subskill"], step["activity"], step["since"]), (DEM, "stimme", D2))

    def test_the_coach_reason_is_used_only_when_it_agrees_with_the_rule(self) -> None:
        agree = {"subskill": DEM, "activity": "stimme", "reason": "Erzähl im Gespräch, wie du zur Arbeit kommst."}
        step = learning.next_step_after(self.current, [DEM], self.st, D2, agree)
        self.assertEqual(step["reason"], agree["reason"])
        disagree = {"subskill": POSS, "activity": "studio", "reason": "Lieber Possessiv."}
        step = learning.next_step_after(self.current, [DEM], self.st, D2, disagree)
        self.assertEqual((step["subskill"], step["activity"]), (DEM, "stimme"))
        self.assertNotEqual(step["reason"], disagree["reason"])


class StoreTest(TempStore):
    def test_a_retry_never_records_twice(self) -> None:
        obs = [{**ob("mit dem Bruder"), "key": "u1#1"}]
        first = learning.record_session("s1", "studio", obs, today=date(2026, 12, 8))
        again = learning.record_session("s1", "studio", obs, today=date(2026, 12, 8))
        self.assertTrue(first["saved"])
        self.assertTrue(again["replayed"])
        self.assertEqual(len(learning.load_state()["evidence"]), 1)
        self.assertEqual(len(learning.load_state()["sessions"]), 1)

    def test_a_session_without_evidence_is_saved_and_changes_no_skill(self) -> None:
        learning.record_session("s1", "studio", [{**ob("mit dem Bruder"), "key": "u1#1"}], today=date(2026, 12, 8))
        before = learning.overview(date(2026, 12, 8))
        saved = learning.record_session("call-1", "stimme", [], mode="free", today=date(2026, 12, 8))
        after = learning.overview(date(2026, 12, 8))
        self.assertTrue(saved["saved"])
        self.assertEqual(saved["session"]["evidence"], 0)
        self.assertEqual(before["next_step"], after["next_step"])
        self.assertEqual(before["areas"], after["areas"])
        self.assertEqual(after["sessions"][0]["id"], "call-1")

    def test_overview_lists_the_index_and_untested_skills(self) -> None:
        view = learning.overview(date(2026, 12, 8))
        self.assertEqual(view["level"], "B1")
        skills = {s["id"]: s for a in view["areas"] for s in a["skills"]}
        self.assertEqual(skills["dativ_mit"]["statusLabel"], "Noch nicht geprüft")
        self.assertEqual(skills["praeteritum"]["statusLabel"], "Noch nicht geprüft")
        self.assertEqual(view["next_step"]["subskill"], DEM)
        self.assertEqual(view["next_step"]["label"], "Dativ nach „mit“ · bestimmter Artikel")


# ---------------------------------------------------------------------------
# Studio evidence: only what each item tested
# ---------------------------------------------------------------------------

EXERCISE = {
    "title": "Übung 001 — mit + Dativ",
    "instructions": "Ergänze.",
    "items": [
        {"kind": "gaps", "id": "1", "prompt": "Ich fahre mit ___ Bruder.", "fields": ["Artikel"], "hint": "der Bruder", "skill": DEM},
        {"kind": "gaps", "id": "2", "prompt": "Ich gehe mit ___ Schwester ins Kino.", "fields": ["Artikel"], "hint": None, "skill": DEM},
        {"kind": "gaps", "id": "3", "prompt": "Ich wohne mit ___ Freundin.", "fields": ["Possessiv"], "hint": None, "skill": POSS},
        {"kind": "choice", "id": "4", "prompt": "Das ist ___ Auto.", "options": ["ein", "eine"], "hint": None, "skill": None},
        {"kind": "gaps", "id": "5", "prompt": "Sie spricht mit ___ Chef.", "fields": ["Artikel"], "hint": None, "skill": DEM},
    ],
}

PLAN_REPLY = {
    "chat": [{"type": "text", "text": "Heute: **mit + Dativ**, 5 Lücken, 10 Minuten. Wollen wir starten?"}],
    "plan": {"subskill": DEM, "topic": "Unterwegs mit Familie", "style": "gaps", "items": 5, "minutes": 10},
    "exercise": None,
    "session_done": False,
    "profile": None,
}

LESSON_REPLY = {
    "chat": [{"type": "heading", "title": "Lektion 001 — mit + Dativ", "meta": "10 Minuten"}],
    "exercise": EXERCISE,
    "session_done": False,
    "profile": None,
}

ANSWERS = (
    "ANTWORTEN zu „Übung 001 — mit + Dativ“\n"
    "1. [id 1] Ich fahre mit ___ Bruder. → Artikel: dem\n"
    "2. [id 2] Ich gehe mit ___ Schwester ins Kino. → Artikel: der\n"
    "3. [id 3] Ich wohne mit ___ Freundin. → Possessiv: meiner\n"
    "4. [id 4] Das ist ___ Auto. → ein\n"
    "5. [id 5] Sie spricht mit ___ Chef. → Artikel: (keine Antwort)\n"
    "(Zeit bisher: 4 Min.)"
)

GRADED_REPLY = {
    "chat": [{"type": "text", "text": "Gut!"}],
    "exercise": None,
    "results": [
        {"id": "1", "verdict": "right", "solution": None, "note": None, "assisted": False},
        {"id": "2", "verdict": "right", "solution": None, "note": None, "assisted": True},  # a chat hint helped
        {"id": "3", "verdict": "right", "solution": None, "note": None, "assisted": False},
        {"id": "4", "verdict": "right", "solution": None, "note": None, "assisted": False},
        {"id": "5", "verdict": "wrong", "solution": "dem", "note": None, "assisted": False},
    ],
    "session_done": False,
    "profile": None,
}

FINISH_REPLY = {
    "chat": [{"type": "text", "text": "Fertig für heute."}],
    "exercise": None,
    "session_done": True,
    "profile": {
        "notes": "- mit + Dativ: dem sitzt",
        "skills": [],
        "next_step": "Im Gespräch benutzen.",
        "next_target": {"subskill": DEM, "activity": "stimme", "reason": "Erzähl im Gespräch, wie du zur Arbeit kommst."},
        "next_review": None,
        "exercise_counter": 1,
        "session_entry": {"title": "Lektion 001", "results": [{"label": "mit + Dativ", "correct": 2, "total": 3}]},
    },
}


def studio_conversation() -> list[dict]:
    return [
        {"role": "assistant", "content": json.dumps(PLAN_REPLY)},
        {"role": "user", "content": "PLAN ANGENOMMEN: Unterwegs mit Familie · Lücken · 5 Aufgaben · 10 Min."},
        {"role": "assistant", "content": json.dumps(LESSON_REPLY)},
        {"role": "user", "content": ANSWERS},
        {"role": "assistant", "content": json.dumps(GRADED_REPLY)},
        {"role": "user", "content": "Ich möchte die Sitzung jetzt beenden."},
    ]


class StudioObservationsTest(unittest.TestCase):
    def test_scores_only_tagged_answered_items(self) -> None:
        obs = learning.studio_observations(studio_conversation())
        by_id = {o["key"].rsplit("#", 1)[1]: o for o in obs}
        self.assertEqual(sorted(by_id), ["1", "2", "3"])  # 4 untagged, 5 skipped
        self.assertEqual(by_id["1"]["subskill"], DEM)
        self.assertEqual(by_id["1"]["example"], "Ich fahre mit dem Bruder.")
        self.assertEqual((by_id["1"]["outcome"], by_id["1"]["help"], by_id["1"]["channel"]), ("correct", False, "written"))
        self.assertTrue(by_id["2"]["help"])  # the hint counts for item 2 only
        self.assertEqual(by_id["3"]["subskill"], POSS)  # „mit meiner Freundin“ is another subskill


class StudioRouteTest(TempStore):
    def setUp(self) -> None:
        super().setUp()
        self.http = TestClient(server.app)

    def post(self, replies: list[dict], messages: list[dict], **extra) -> tuple[MagicMock, object]:
        fake = MagicMock()
        fake.responses.create.side_effect = [SimpleNamespace(output_text=json.dumps(r)) for r in replies]
        with patch.object(server, "get_openai_client", return_value=fake):
            return fake, self.http.post("/api/studio", json={"messages": messages, **extra})

    def test_quick_start_shows_only_the_plan_with_the_target(self) -> None:
        early = {**PLAN_REPLY, "exercise": EXERCISE}  # the coach jumps ahead
        fake, res = self.post([early], [], target=DEM, quick=True)
        self.assertEqual(res.status_code, 200, res.text)
        reply = res.json()["reply"]
        self.assertIsNone(reply["exercise"])
        self.assertEqual(reply["plan"]["subskill"], DEM)
        developer = fake.responses.create.call_args.kwargs["input"][0]["content"]
        self.assertIn("Dativ nach „mit“ · bestimmter Artikel", developer)
        self.assertIn("shared_next_step", developer)

    def test_a_normal_start_talks_before_it_offers_a_plan(self) -> None:
        early = {**PLAN_REPLY, "exercise": EXERCISE}  # the coach jumps ahead
        _, res = self.post([early], [], target=DEM)
        self.assertEqual(res.status_code, 200, res.text)
        reply = res.json()["reply"]
        self.assertIsNone(reply["exercise"])
        self.assertIsNone(reply["plan"])
        self.assertTrue(reply["chat"])

    def test_the_worksheet_opens_after_starten(self) -> None:
        messages = studio_conversation()[:2]
        _, res = self.post([LESSON_REPLY], messages, target=DEM)
        self.assertEqual(res.json()["reply"]["exercise"]["items"][0]["skill"], DEM)

    def test_an_unknown_target_is_refused(self) -> None:
        _, res = self.post([PLAN_REPLY], [], target="nope")
        self.assertEqual(res.status_code, 400)

    def test_finish_records_written_evidence_once(self) -> None:
        _, res = self.post([FINISH_REPLY], studio_conversation(), target=DEM, finishId="finish-1")
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertTrue(body["profileSaved"])
        self.assertEqual([e["example"] for e in body["learning"]["evidence"] if e["subskill"] == DEM][0], "Ich fahre mit dem Bruder.")
        self.assertEqual(body["learning"]["nextStep"]["activity"], "stimme")
        self.assertEqual(body["learning"]["nextStep"]["reason"], "Erzähl im Gespräch, wie du zur Arbeit kommst.")

        _, again = self.post([FINISH_REPLY], studio_conversation(), target=DEM, finishId="finish-1")
        self.assertTrue(again.json()["learning"]["replayed"])
        self.assertEqual(len(learning.load_state()["evidence"]), 3)

        view = self.http.get("/api/learning").json()
        sub = next(s for a in view["areas"] for k in a["skills"] for s in k["subskills"] if s["id"] == DEM)
        self.assertEqual(sub["status"], "building")
        self.assertEqual((sub["counts"]["written"]["independent"], sub["counts"]["written"]["guided"]), (1, 1))


# ---------------------------------------------------------------------------
# Stimme evidence: a model proposes, the code verifies
# ---------------------------------------------------------------------------


def call(*lines: tuple[str, str]) -> list[dict]:
    return [{"role": "user" if who == "L" else "assistant", "content": text} for who, text in lines]


def cand(quote: str, subskill: str = DEM, outcome: str = "correct") -> dict:
    return {"subskill": subskill, "quote": quote, "outcome": outcome, "note": ""}


class VerifyCallEvidenceTest(unittest.TestCase):
    def test_an_unaided_quote_from_the_learner_counts(self) -> None:
        msgs = call(("C", "Wie kommst du zur Arbeit?"), ("L", "Ich fahre mit dem Zug."))
        obs = learning.verify_call_evidence([cand("Ich fahre mit dem Zug")], msgs)
        self.assertEqual(len(obs), 1)
        self.assertEqual((obs[0]["channel"], obs[0]["help"], obs[0]["source"]), ("spoken", False, "stimme"))

    def test_repeating_the_coach_is_guided_practice(self) -> None:
        msgs = call(("C", "Fährst du mit dem Zug?"), ("L", "Ja, mit dem Zug."))
        obs = learning.verify_call_evidence([cand("mit dem Zug")], msgs)
        self.assertTrue(obs[0]["help"])

    def test_quotes_that_are_not_in_the_transcript_or_do_not_match_are_dropped(self) -> None:
        msgs = call(("C", "Wie kommst du zur Arbeit?"), ("L", "Ich laufe."))
        self.assertEqual(learning.verify_call_evidence([cand("Ich fahre mit dem Zug")], msgs), [])
        self.assertEqual(learning.verify_call_evidence([cand("Ich laufe")], msgs), [])
        coach_line = call(("C", "Ich fahre mit dem Zug."), ("L", "Ich laufe."))
        self.assertEqual(learning.verify_call_evidence([cand("Ich fahre mit dem Zug")], coach_line), [])
        brother = call(("L", "Ich fahre mit meinem Bruder."))
        self.assertEqual(learning.verify_call_evidence([cand("mit meinem Bruder")], brother), [])
        self.assertEqual(learning.verify_call_evidence([cand("mit meinem Bruder", subskill=POSS)], brother)[0]["subskill"], POSS)


FEEDBACK = json.dumps(
    {
        "vibe_check": "Gut.",
        "level_estimate": "B1",
        "one_big_win": "Du hast frei erzählt.",
        "strengths": [],
        "corrections": [],
        "fresh_words": [],
        "repeat_after_me": [],
        "next_scene": "",
        "memory_note": {"summary": "", "learned": "", "life_detail": "", "left_off": ""},
    }
)


class RueckblickEvidenceTest(TempStore):
    def setUp(self) -> None:
        super().setUp()
        self.http = TestClient(server.app)
        self.fake = MagicMock()
        self.fake.chat.completions.create.return_value = SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=FEEDBACK))]
        )
        self.patchers = [
            patch.object(server, "get_openai_client", return_value=self.fake),
            patch.object(tutor_memory, "save_character_note"),
        ]
        for p in self.patchers:
            p.start()

    def tearDown(self) -> None:
        for p in self.patchers:
            p.stop()
        super().tearDown()

    def evidence_says(self, *candidates: dict) -> None:
        self.fake.responses.create.return_value = SimpleNamespace(output_text=json.dumps({"evidence": list(candidates)}))

    def post(self, messages: list[dict], **extra) -> dict:
        res = self.http.post("/api/rueckblick", json={"mood": "locker", "length": 5, "messages": messages, **extra})
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()

    def test_a_guided_call_adds_spoken_evidence_once(self) -> None:
        self.evidence_says(cand("Ich fahre mit dem Zug"))
        msgs = call(("C", "Wie kommst du zur Arbeit?"), ("L", "Ich fahre mit dem Zug."))
        body = self.post(msgs, callId="call-1", target=DEM)
        self.assertTrue(body["profileSaved"])
        self.assertEqual([(e["channel"], e["help"]) for e in body["evidence"]], [("spoken", False)])
        self.assertEqual(body["oneBigWin"], "Du hast frei erzählt.")

        again = self.post(msgs, callId="call-1", target=DEM)
        self.assertEqual(again["evidence"], body["evidence"])
        self.assertEqual(again["oneBigWin"], body["oneBigWin"])
        self.assertEqual(self.fake.responses.create.call_count, 1)  # the retry ran no model
        self.assertEqual(len(learning.load_state()["evidence"]), 1)
        session = learning.find_session("call-1")
        self.assertEqual((session["mode"], session["target"]), ("guided", DEM))

    def test_ich_laufe_saves_the_call_and_leaves_the_skill(self) -> None:
        self.evidence_says(cand("Ich fahre mit dem Zug"))  # the model is wrong; the check drops it
        body = self.post(call(("C", "Wie kommst du zur Arbeit?"), ("L", "Ich laufe.")), callId="call-2", target=DEM)
        self.assertTrue(body["profileSaved"])
        self.assertEqual(body["evidence"], [])
        self.assertIsNotNone(learning.find_session("call-2"))
        sub = learning.statuses(learning.load_state()["evidence"])[DEM]
        self.assertEqual(sub["status"], "untested")

    def test_a_failed_evidence_model_shows_feedback_but_saves_nothing(self) -> None:
        self.fake.responses.create.side_effect = RuntimeError("boom")
        body = self.post(call(("L", "Ich fahre mit dem Zug.")), callId="call-3")
        self.assertFalse(body["profileSaved"])
        self.assertEqual(body["oneBigWin"], "Du hast frei erzählt.")
        self.assertIsNone(learning.find_session("call-3"))

    def test_a_free_call_is_saved_as_free(self) -> None:
        self.evidence_says()
        self.post(call(("L", "Ich koche gern.")), callId="call-4")
        self.assertEqual(learning.find_session("call-4")["mode"], "free")

    def test_without_call_id_nothing_is_stored(self) -> None:
        self.post(call(("L", "Ich fahre mit dem Zug.")))
        self.fake.responses.create.assert_not_called()
        self.assertEqual(learning.load_state()["sessions"], [])

    def test_studio_then_stimme_reaches_gezeigt(self) -> None:
        """The acceptance path: „mit ___ Bruder“ → dem in Studio, „mit dem Zug“ in a call."""
        fake = MagicMock()
        fake.responses.create.side_effect = [SimpleNamespace(output_text=json.dumps(FINISH_REPLY))]
        with patch.object(server, "get_openai_client", return_value=fake):
            self.http.post("/api/studio", json={"messages": studio_conversation(), "target": DEM, "finishId": "f1"})
        self.evidence_says(cand("Ich fahre mit dem Zug"))
        body = self.post(call(("C", "Wie kommst du zur Arbeit?"), ("L", "Ich fahre mit dem Zug.")), callId="c1", target=DEM)
        self.assertEqual(body["nextStep"]["subskill"], DEM)
        view = self.http.get("/api/learning").json()
        sub = next(s for a in view["areas"] for k in a["skills"] for s in k["subskills"] if s["id"] == DEM)
        self.assertEqual(sub["label"], "Dativ nach „mit“ · bestimmter Artikel")
        self.assertEqual(sub["status"], "shown")
        self.assertEqual({e["channel"] for e in sub["evidence"]}, {"written", "spoken"})
        self.assertEqual(view["next_step"]["activity"], "studio")
        self.assertIsNotNone(view["next_step"]["due"])  # checked again on a later day


# ---------------------------------------------------------------------------
# The call prompt
# ---------------------------------------------------------------------------


class CallPromptTest(unittest.TestCase):
    def test_guided_call_has_b1_role_goal_and_opener(self) -> None:
        prompt = coach.call_prompt("locker", 5, DEM)
        self.assertIn(coach.CALL_LEVEL, prompt)
        self.assertIn("Rolle: Du bist ein freundlicher Kollege", prompt)
        self.assertIn("Frag ihn, wie er zur Arbeit kommt.", prompt)
        self.assertIn("Sag ihm die Form nicht vor", prompt)
        self.assertNotIn(coach.CALL_FREE, prompt)

    def test_free_call_follows_the_learner(self) -> None:
        prompt = coach.call_prompt("locker", 5)
        self.assertIn(coach.CALL_LEVEL, prompt)
        self.assertIn(coach.CALL_FREE, prompt)
        self.assertNotIn("Rolle:", prompt)


class GuidedSessionRouteTest(unittest.TestCase):
    def setUp(self) -> None:
        self.http = TestClient(server.app)
        self.calls: list[dict] = []
        self._orig = realtime.post_json

        def fake_post(url: str, body: dict, api_key: str) -> dict:
            self.calls.append(body["session"])
            return {"value": "ek_test", "expires_at": 1}

        realtime.post_json = fake_post

    def tearDown(self) -> None:
        realtime.post_json = self._orig

    def test_target_reaches_the_realtime_prompt(self) -> None:
        res = self.http.post("/voice/realtime/session", json={"mood": "locker", "length": 5, "target": DEM})
        self.assertEqual(res.status_code, 200, res.text)
        self.assertIn("Frag ihn, wie er zur Arbeit kommt.", self.calls[-1]["instructions"])

    def test_bad_targets_are_refused(self) -> None:
        self.assertEqual(self.http.post("/voice/realtime/session", json={"mood": "locker", "length": 5, "target": "x"}).status_code, 400)
        self.assertEqual(self.http.post("/voice/realtime/session", json={"target": DEM}).status_code, 400)
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
