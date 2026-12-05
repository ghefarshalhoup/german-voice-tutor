"""save_phrase writes: idempotent per tool call, one row per phrase, readable back."""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path

os.environ.setdefault("OPENAI_API_KEY", "sk-test-dummy")

_BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402

import phrase_bank  # noqa: E402
import server  # noqa: E402

PHRASE = "Das kommt darauf an"


class PhraseBankTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.mkdtemp()
        self._orig = os.environ.get("TUTOR_DB_PATH")
        os.environ["TUTOR_DB_PATH"] = str(Path(self.tmp) / "phrases.sqlite3")
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        if self._orig is None:
            os.environ.pop("TUTOR_DB_PATH", None)
        else:
            os.environ["TUTOR_DB_PATH"] = self._orig
        shutil.rmtree(self.tmp, ignore_errors=True)

    def save(self, call_id: str, phrase: str = PHRASE, **extra):
        return self.client.post(
            "/voice/tools/save_phrase", json={"callId": call_id, "phrase": phrase, **extra}
        )

    def readback(self) -> list[dict]:
        res = self.client.get("/voice/phrases")
        self.assertEqual(res.status_code, 200)
        return res.json()["phrases"]

    def test_save_then_read_back(self) -> None:
        res = self.save("call_1", meaning="Es hängt von der Situation ab.", character="cottbus_neighbor")
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertEqual((body["ok"], body["status"], body["replayed"]), (True, "saved", False))
        rows = self.readback()
        self.assertEqual([r["phrase"] for r in rows], [PHRASE])
        self.assertEqual(rows[0]["character"], "cottbus_neighbor")

    def test_duplicate_write_with_same_call_id_is_applied_once(self) -> None:
        first = self.save("call_retry").json()
        second = self.save("call_retry").json()
        self.assertEqual(first["status"], "saved")
        self.assertTrue(second["replayed"])
        self.assertEqual(second["phrase"]["id"], first["phrase"]["id"])
        self.assertEqual(len(self.readback()), 1)

    def test_concurrent_retries_of_one_call_write_one_row(self) -> None:
        results: list[dict] = []
        threads = [
            threading.Thread(target=lambda: results.append(phrase_bank.save("call_race", PHRASE)))
            for _ in range(8)
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(sum(not r["replayed"] for r in results), 1)
        self.assertEqual(len(phrase_bank.list_phrases()), 1)

    def test_same_phrase_from_a_new_call_is_not_stored_twice(self) -> None:
        self.save("call_a")
        again = self.save("call_b", phrase="  „das kommt  darauf an“ ").json()
        self.assertEqual((again["status"], again["replayed"]), ("already_saved", False))
        self.assertEqual([r["phrase"] for r in self.readback()], [PHRASE])

    def test_quotes_and_spaces_are_cleaned(self) -> None:
        body = self.save("call_q", phrase=" 'Na  klar' ").json()
        self.assertEqual(body["phrase"]["phrase"], "Na klar")

    def test_empty_or_too_long_phrase_is_rejected_without_a_write(self) -> None:
        self.assertEqual(self.save("call_empty", phrase=" „“ ").status_code, 400)
        self.assertEqual(self.save("call_long", phrase="x" * 201).status_code, 400)
        self.assertEqual(self.client.post("/voice/tools/save_phrase", json={"phrase": PHRASE}).status_code, 422)
        self.assertEqual(self.readback(), [])

    def test_saved_phrases_survive_a_new_connection(self) -> None:
        self.save("call_persist")
        self.assertEqual([r["phrase"] for r in phrase_bank.list_phrases()], [PHRASE])


if __name__ == "__main__":
    unittest.main()
