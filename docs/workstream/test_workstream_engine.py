"""Exercise the installed worker against isolated checkouts and SQLite trackers."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "codex/skills/workstream/scripts"))
try:
    import engine
finally:
    sys.path.pop(0)


START = "2026-12-13T09:00:00+00:00"
NOW = datetime.fromisoformat(START).timestamp()
PROOF = {"count": "12 rows", "headers": "All columns present"}


def section(key, needs, parts, **extra):
    return dict(id=key, title=key.title(), task="Prepare " + key, verify="Check output",
                needs=needs, review=not parts, parts=parts, **extra)


def plan():
    return dict(
        name="catalog", title="Catalog", subtitle="Export", goal="Deliver a verified table",
        delivery="Local only", checkpoint="base", workspace=str(Path.cwd()),
        schedule=dict(mode="until", start="09:00", startAt=START, zone="UTC",
                      minutes=30, until="signoff", cutoff="", limit=0),
        questions=[dict(id="policy", prompt="Release when checks pass?",
                        why="Controls packaging", options=["auto", "manual"])],
        sections=[
            section("export", [], ["Write table"]),
            section("inspect", ["export"], [], rule="Verify rows and columns",
                    when={"policy": "auto"}, proof=["count", "headers"]),
            section("package", ["inspect"], ["Zip table", "Check archive"]),
            section("signoff", ["package"], []),
            section("guide", [], ["Document format"]),
        ],
    )


class EngineTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(temp.name)
        self.db = Path(temp.name) / "test.sqlite"

    def state(self):
        return engine.read_state(self.db)

    def start(self, policy="auto", **schedule):
        spec = plan()
        spec["schedule"].update(schedule)
        engine.create(self.db, spec, dry=False)
        return engine.transact(self.db, "activate", dict(version=0, answers={"policy": policy},
                                                         automation="test-only"), now=NOW)

    def control(self, action, **data):
        return engine.transact(self.db, "control",
                               dict(version=self.state()["version"], action=action, **data), now=NOW)

    def pickup(self, minutes=0, manual=False):
        return engine.transact(self.db, "pickup", {"manual": manual}, now=NOW + minutes * 60)

    def finish(self, claim, **changes):
        data = dict(ticket=claim["ticket"], checkpoint="saved", result="Checked table",
                    evidence=["report.txt"], next="Check archive", checks=PROOF)
        data.update(changes)
        return engine.transact(self.db, "finish", data, now=claim["due"] - 60)

    def test_rehearsal_controls_and_sample_evidence_are_isolated(self):
        live = self.start()
        for action in ("tick", "reset", "start"):
            with self.assertRaises(ValueError):
                self.control(action)
        spec = plan()
        spec["sections"][0]["sample"] = [dict(result="Fixture", checks=PROOF)]
        with self.assertRaises(ValueError):
            engine.create("invalid.sqlite", spec, dry=False)
        dry = "preview.sqlite"
        engine.create(dry, spec, dry=True)
        engine.apply_action(dry, dict(action="start", version=0, answers={"policy": "auto"}))
        running = engine.apply_action(dry, dict(action="tick", version=1))
        self.assertNotIn("ticket", running)
        result = engine.apply_action(dry, dict(action="tick", version=2))
        self.assertIn("Fixture", result["items"]["export"]["result"])
        self.assertEqual(self.state(), live)

    def test_kickoff_requires_answers_and_verified_schedule(self):
        initial = engine.create(self.db, plan(), dry=False)
        for request in (dict(answers={}, automation="test-only"), dict(answers={"policy": "auto"})):
            with self.assertRaises(ValueError):
                engine.transact(self.db, "activate", dict(version=0, **request), now=NOW)
        with self.assertRaises(ValueError):
            self.pickup()
        self.assertEqual(self.state(), initial)

    def test_concurrent_pickups_issue_one_private_ticket(self):
        self.start()
        barrier = Barrier(2)

        def compete(_):
            barrier.wait(timeout=5)
            return self.pickup()

        with ThreadPoolExecutor(max_workers=2) as pool:
            winners = [result for result in pool.map(compete, range(2)) if "ticket" in result]
        self.assertEqual(len(winners), 1)
        winner = winners[0]
        self.assertNotIn("ticket", self.state())
        self.assertEqual(self.state()["version"], winner["version"])
        with self.assertRaises(ValueError):
            self.finish(winner, ticket="unrelated")
        self.assertEqual(self.finish(winner)["runs"], 1)

    def test_missing_proof_holds_only_dependent_work_and_stale_approval_fails(self):
        self.start()
        with self.assertRaises(ValueError):
            self.control("approve", id="inspect")
        result = self.finish(self.pickup(), checks={"count": "12 rows"})
        self.assertEqual(result["items"]["inspect"]["status"], "Needs you")
        self.assertEqual(result["items"]["package"]["blocked"], ["inspect"])
        self.control("note", id="guide", text="Include example")
        with self.assertRaises(engine.Conflict):
            engine.transact(self.db, "control", dict(version=result["version"], action="approve",
                                                      id="inspect"), now=NOW)
        self.assertEqual(self.pickup(30)["active"]["id"], "guide")

    def test_manual_choice_overrides_passing_checks(self):
        self.start(policy="manual")
        result = self.finish(self.pickup())
        self.assertEqual(result["items"]["inspect"]["status"], "Needs you")
        approved = self.control("approve", id="inspect")
        self.assertEqual(approved["next"], "package")

    def test_review_notes_follow_the_next_eligible_worker(self):
        self.start()
        self.finish(self.pickup())
        self.control("note", id="inspect", text="Add an example")
        packet = self.pickup(30)
        self.assertEqual(packet["active"]["notes"], ["inspect · Add an example"])
        self.assertEqual(packet["active"]["noteIds"], ["inspect/1"])
        result = self.finish(packet, addressed=["inspect/1"])
        self.assertEqual(result["items"]["inspect"]["notes"][0]["status"], "Addressed")

    def test_resolution_supplies_unblocking_answer_to_new_claim(self):
        self.start()
        claim = self.pickup()
        blocked = engine.transact(self.db, "block", dict(ticket=claim["ticket"], checkpoint="snapshot",
            result="Which delimiter?", next="Choose delimiter"), now=NOW)
        self.assertEqual(blocked["runs"], 0)
        self.assertEqual(blocked["next"], "guide")
        engine.transact(self.db, "resolve", dict(id="export", version=blocked["version"],
                         checkpoint="snapshot", result="Use commas"), now=NOW)
        self.assertIn("Use commas", self.pickup(30)["active"]["notes"][0])

    def test_target_stops_at_manual_review_even_with_work_remaining(self):
        start = self.start()
        self.assertEqual(start["forecast"]["best"], ["export.1", "package.1", "package.2"])
        result = self.finish(self.pickup())
        self.assertEqual(result["items"]["inspect"]["status"], "Condition met")
        self.finish(self.pickup(30))
        result = self.finish(self.pickup(60))
        self.assertEqual(result["phase"], "ended")
        self.assertEqual(result["items"]["signoff"]["status"], "Needs you")
        self.assertEqual(result["items"]["guide"]["parts"], 0)
        self.assertNotIn("ticket", self.pickup(90))

    def test_late_note_requires_follow_up_and_new_proof(self):
        self.start()
        first = self.pickup()
        noted = self.control("note", id="export", text="Check commas")
        self.assertEqual(noted["active"]["notes"], [])
        with self.assertRaises(ValueError):
            self.finish(first, addressed=[1])
        pending = self.finish(first)
        self.assertEqual(pending["items"]["export"]["notes"][0]["status"], "Queued")
        self.assertEqual(pending["items"]["inspect"]["status"], "Waiting")
        follow = self.pickup(30)
        self.assertTrue(follow["active"]["followUp"])
        self.assertEqual(follow["active"]["notes"], ["Check commas"])
        self.assertEqual(follow["items"]["export"]["notes"][0]["status"], "Seen")
        result = self.finish(follow, addressed=[1], checks={})
        self.assertEqual(result["items"]["export"]["notes"][0]["status"], "Addressed")
        self.assertEqual(result["items"]["inspect"]["status"], "Needs you")

    def test_checkpoint_handoff_and_finish_retry_preserve_the_next_claim(self):
        self.start()
        self.finish(self.pickup())
        part = self.pickup(30)
        for invalid in (dict(checkpoint=""), dict(evidence=[]), dict(next="")):
            with self.assertRaises(ValueError):
                self.finish(part, **invalid)
        self.finish(part, checkpoint="archive-1", result="Compressed")
        self.assertNotIn("ticket", self.pickup(59))
        second = self.pickup(60)
        work = second["active"]
        self.assertEqual((work["part"], work["checkpoint"], work["prior"]), (2, "archive-1", "Compressed"))
        self.assertEqual((work["next"], work["evidence"]), ("Check archive", ["report.txt"]))
        before = self.state()
        self.assertTrue(self.finish(part)["duplicate"])
        self.assertEqual(self.state(), before)
        self.assertEqual(self.finish(second)["runs"], 3)

    def test_cutoff_excludes_the_exact_boundary(self):
        start = self.start(cutoff="09:30", cutoffAt="2026-12-13T09:30:00+00:00")
        self.assertEqual(start["forecast"]["slots"], 1)
        self.assertNotIn("ticket", self.pickup(-1, manual=True))
        self.finish(self.pickup())
        stopped = self.pickup(30)
        self.assertEqual((stopped["phase"], stopped["runs"]), ("ended", 1))
        self.assertIsNone(stopped["active"])

    def test_pause_finishes_current_part_and_holds_until_resume(self):
        self.start()
        work = self.pickup()
        self.assertEqual(self.control("pause")["phase"], "pausing")
        self.assertEqual(self.finish(work)["phase"], "paused")
        self.assertNotIn("ticket", self.pickup(30, manual=True))
        self.control("resume")
        self.assertEqual(self.pickup(30)["active"]["id"], "package")

    def test_stop_cannot_be_overridden_by_a_manual_pickup(self):
        self.start(mode="scheduled")
        work = self.pickup()
        self.control("stop")
        self.assertEqual(self.finish(work)["phase"], "ended")
        with self.assertRaises(ValueError):
            self.control("resume")
        self.assertNotIn("ticket", self.pickup(30, manual=True))
        self.assertIsNone(self.state()["active"])


if __name__ == "__main__":
    unittest.main()
