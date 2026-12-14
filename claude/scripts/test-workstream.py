"""Self-test for the workstream engine's session mode (run the route back to back, no scheduler).

Drives the shared engine directly with an explicit clock, in throwaway checkouts, so it never
touches a real tracker. Usage: python -B claude/scripts/test-workstream.py [path/to/workstream/scripts]
"""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
import tempfile

REPO = Path(__file__).resolve().parents[2]
SCRIPTS = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else REPO / "claude/skills/workstream/scripts"
sys.path.insert(0, str(SCRIPTS))
import engine  # noqa: E402

ZONE = timezone(timedelta(hours=-6))
NOW = datetime(2026, 12, 14, 9, 0, tzinfo=ZONE)
failures = []


def check(name, ok, detail=""):
    print(("ok   " if ok else "FAIL ") + name + (f" · {detail}" if detail and not ok else ""))
    if not ok:
        failures.append(name)


def raises(fn):
    try:
        fn()
    except ValueError as error:
        return str(error)
    return None


def plan(folder, **schedule):
    base = {"mode": "session", "zone": "America/Chicago", "minutes": 30,
            "start": "09:00", "startAt": NOW.isoformat(),
            "cutoff": "", "cutoffAt": "", "until": "", "limit": 0}
    base.update(schedule)
    return {"name": "Test", "title": "Session", "subtitle": "Back to back", "goal": "Clear the route",
            "workspace": str(folder), "delivery": "Local only", "checkpoint": "clean",
            "schedule": base, "questions": [],
            "sections": [
                {"id": "P01", "title": "One", "needs": [], "review": False, "parts": ["a", "b"],
                 "task": "Do one", "verify": "Check one"},
                {"id": "P02", "title": "Two", "needs": ["P01"], "review": False, "parts": ["c"],
                 "task": "Do two", "verify": "Check two"},
                {"id": "R1", "title": "Owner", "needs": ["P02"], "review": True, "parts": [],
                 "task": "Look", "verify": "Ask the owner"}]}


def fresh(name, live=True, **schedule):
    folder = Path(tempfile.mkdtemp(prefix="ws-test-")).resolve()
    os.chdir(folder)
    db = folder / "tracker" / f"{name}.sqlite3"
    state = engine.create(db, plan(folder, **schedule), dry=not live)
    return db, state


def at(minutes):
    return (NOW + timedelta(minutes=minutes)).timestamp()


def activate(db, state, when=0, **extra):
    return engine.transact(db, "activate", {"answers": {}, "version": state["version"], **extra}, now=at(when))


def finish(db, ticket, when):
    return engine.transact(db, "finish", {"ticket": ticket, "checkpoint": "abc123", "result": "Done",
                                          "evidence": ["log"], "next": "Continue"}, now=at(when))


def run_back_to_back(db, start=1, step=1):
    """Pickup and finish with no gap between them, the way one sitting works."""
    claimed, minute = [], start
    while True:
        state = engine.transact(db, "pickup", {}, now=at(minute))
        if not state.get("ticket"):
            return claimed, state
        claimed.append((state["active"]["id"], state["active"]["part"]))
        state = finish(db, state["ticket"], minute)
        minute += step
        if len(claimed) > 10:
            return claimed, state


# 1. A live session activates without an automation ID and runs every part back to back.
db, state = fresh("plain")
state = activate(db, state)
check("session activates with no automation", state["phase"] != "draft" and state["automation"] is None)
claimed, state = run_back_to_back(db)
check("session claims each part one minute apart, not every 30",
      claimed == [("P01", 1), ("P01", 2), ("P02", 1)], claimed)
check("session holds at the open review instead of ending",
      state["phase"] == "waiting" and "R1" in state["reason"], (state["phase"], state["reason"]))
state = engine.apply_action(db, {"action": "approve", "id": "R1", "version": state["version"]})
check("approving the last review ends the session", state["phase"] == "ended"
      and state["reason"] == "All sections cleared", state["reason"])

# 2. A stop target ends the session as soon as that review opens.
db, state = fresh("target", until="R1")
activate(db, state)
claimed, state = run_back_to_back(db)
check("target review ends the session", state["phase"] == "ended"
      and state["reason"] == "Owner ready for review", state["reason"])

# 3. A run limit caps verified runs.
db, state = fresh("limit", limit=2)
state = activate(db, state)
check("forecast caps slots at the run limit", state["forecast"]["slots"] == 2, state["forecast"])
claimed, state = run_back_to_back(db)
check("run limit stops after two parts", len(claimed) == 2 and state["reason"] == "Verified run limit reached",
      (claimed, state["reason"]))

# 4. A cutoff ends the session; it does not size the forecast by a cadence.
cutoff = NOW + timedelta(minutes=5)
db, state = fresh("cutoff", cutoff=cutoff.strftime("%H:%M"), cutoffAt=cutoff.isoformat())
state = activate(db, state)
check("cutoff alone leaves forecast slots open", state["forecast"]["slots"] is None, state["forecast"])
claimed, state = run_back_to_back(db, start=1, step=3)
check("cutoff ends the session", state["phase"] == "ended" and state["reason"] == "Work window closed",
      (claimed, state["reason"]))

# 5. A session never claims before its start, and still needs the recorded checkout.
db, state = fresh("early")
activate(db, state)
state = engine.transact(db, "pickup", {}, now=at(-5))
check("no pickup before startAt", not state.get("ticket"))
os.chdir(tempfile.gettempdir())
error = raises(lambda: engine.transact(db, "pickup", {}, now=at(1)))
check("pickup refuses the wrong checkout", error == "Open the recorded checkout before pickup", error)

# 6. An unknown stop target is refused for a session, as for until.
db, state = fresh("badtarget", until="NOPE")
error = raises(lambda: activate(db, state))
check("unknown stop target is refused", error == "Unknown stop target", error)

# 7. Scheduled modes still need a verified automation, and still pace live pickups.
db, state = fresh("until", mode="until", until="R1")
error = raises(lambda: activate(db, state))
check("until mode still needs an automation", error is not None and "before activation" in error, error)
state = engine.read_state(db)
activate(db, state, automation="task-1")
first = engine.transact(db, "pickup", {}, now=at(1))
finish(db, first["ticket"], 1)
second = engine.transact(db, "pickup", {}, now=at(2))
check("until mode still waits for the next check", not second.get("ticket"))

# 8. A dry-run session ticks through on the simulated clock.
db, state = fresh("dry", live=False)
state = activate(db, state)
claimed = []
for _ in range(8):
    state = engine.apply_action(db, {"action": "tick", "version": state["version"]})
    if state["active"]:
        claimed.append(state["active"]["id"])
check("dry session runs every part and holds at the review",
      claimed == ["P01", "P01", "P02"] and state["phase"] == "waiting", (claimed, state["phase"]))

# 9. A dry-run session clamps its simulated clock to the cutoff, as until does.
db, state = fresh("drycut", live=False, cutoff="09:15")
state = activate(db, state)
for _ in range(3):
    state = engine.apply_action(db, {"action": "tick", "version": state["version"]})
check("dry session closes the window at the cutoff time",
      state["phase"] == "ended" and state["reason"] == "Work window closed" and state["clock"] == "09:15",
      (state["phase"], state["reason"], state["clock"]))

os.chdir(REPO)
print(json.dumps({"failed": failures}) if failures else "workstream self-test: all checks passed")
sys.exit(1 if failures else 0)
