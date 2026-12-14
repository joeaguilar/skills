"""A single versioned workstream per database. Never create a tracker on pickup."""
from contextlib import closing
from copy import deepcopy
from datetime import datetime
import json
from pathlib import Path
import sqlite3
import time

from route import (REQUESTS, UNSCHEDULED, evaluate, event, forecast, instant, minute, present,
                   refresh, require, section, validate, validate_start)
from worker import affected, claim, finish, resolve, sample_result


class Conflict(ValueError):
    pass


def initial(plan, dry):
    validate(plan, dry)
    if not dry:
        require(Path(plan["workspace"]).is_absolute() and Path(plan["workspace"]).samefile(Path.cwd()),
                "Initialize in the named checkout")
    schedule = plan["schedule"]
    st = dict(version=0, plan=plan, dry=dry, answers={}, schedule=schedule, phase="draft",
              clock=schedule["start"], runs=0, next=None, reason="Confirm kickoff answers",
              forecast={"best":[],"holds":[],"slots":None}, items={}, active=None, history=[],
              checkpoint=plan["checkpoint"], handoff=None, completed=[], automation=None)
    for s in plan["sections"]:
        st["items"][s["id"]] = dict(status="Waiting", parts=0, blocked=[], result="", next="",
                                      evidence=[], notes=[], revision=1, checks={})
    refresh(st)
    return st


def connect(db, mode):
    return sqlite3.connect(Path(db).resolve().as_uri()+"?mode="+mode, uri=True, timeout=8)


def load(conn):
    return json.loads(conn.execute("SELECT body FROM stream WHERE rowid=1").fetchone()[0])


def public(st):
    return {k:v for k,v in st.items() if k not in ("ticket","completed")}


def read_state(db):
    with closing(connect(db, "ro")) as conn:
        return public(load(conn))


def create(db, plan, dry):
    st = initial(plan, dry)
    path = Path(db)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.touch(exist_ok=False)
    with closing(connect(path, "rw")) as conn, conn:
        conn.execute("CREATE TABLE stream(body TEXT NOT NULL)")
        conn.execute("INSERT INTO stream VALUES (?)", (json.dumps(st),))
    return public(st)


def prepare(st, data, now):
    require(st["phase"] == "draft", "This kickoff has already been recorded")
    answers, schedule = data["answers"], data.get("schedule", st["schedule"])
    validate_start(st, answers, schedule)
    if not st["dry"]:
        require(schedule["mode"] in UNSCHEDULED or present(data.get("automation")),
                "Verify the scheduled task before activation")
        st["automation"] = data.get("automation") if schedule["mode"] not in UNSCHEDULED else None
    st.update(answers=answers, schedule=schedule, phase="ready", reason="")
    if st["dry"]:
        st.update(clock=schedule["start"], elapsed=minute(schedule["start"]), due=minute(schedule["start"]))
    else:
        st["due"] = instant(schedule["startAt"])
    st["forecast"] = forecast(st)
    event(st, "Kickoff confirmed", " · ".join(f"{k} — {v}" for k,v in answers.items()) or "No open questions")
    event(st, "Schedule preview" if st["dry"] else "Start confirmed",
          f'{schedule["start"]} {schedule["zone"]} · '+("Run once" if schedule["mode"]=="once"
            else "Back to back in one session" if schedule["mode"]=="session"
            else f'Every {schedule["minutes"]} min')+" · "+" → ".join(st["forecast"]["best"]))
    evaluate(st, now)


def control(st, data, now):
    action = data["action"]
    phase, key = st["phase"], data.get("id")
    if action == "reset" and st["dry"]:
        old = st["answers"], st["schedule"], st["version"]
        fresh = initial(st["plan"], True)
        st.clear()
        st.update(fresh)
        st["answers"], st["schedule"], st["version"] = old
        return
    if action == "start" and st["dry"]:
        prepare(st, data, now)
        return
    if action == "tick" and st["dry"]:
        if st["active"]:
            finish(st, sample_result(st), now)
        else:
            claim(st, now)
        return
    if action == "pause":
        require(phase in ("running","ready","waiting"), "No work to pause")
        st["phase"] = "pausing" if st["active"] else "paused"
        event(st, "Pause requested" if st["active"] else "Paused", "No new pickups")
    elif action == "resume":
        require(phase == "paused", "Work is not paused")
        st["phase"] = "ready"
        event(st, "Resumed", "Existing holds still apply")
    elif action == "stop":
        require(phase not in ("ended","draft"), "No active schedule")
        st["stopRequested"] = True
        if st["active"]:
            st["phase"] = "pausing"
            event(st, "Stopping", "Stop after the current checkpoint")
    elif action in ("note","change","undo","approve"):
        require(key in st["items"], "Choose a section")
        item, spec = st["items"][key], section(st, key)
        text = data.get("text", "")
        if action == "approve":
            require(spec["review"] and item["status"] == "Needs you" and not item["blocked"],
                    "Approve only the open review")
            item.update(status="Approved", result=text or "Owner approved this review")
            event(st, "Approved", item["result"], key)
        elif action == "note":
            require(present(text), "Write a note")
            item["notes"].append({"id":len(item["notes"])+1, "text":text, "status":"Queued"})
            event(st, "Note queued", text, key)
        else:
            require(not st["active"] or st["active"]["id"] not in affected(st, key),
                    "Wait for this checkpoint or add a note")
            require(item["status"] not in REQUESTS, "A request is already open")
            require(action == "undo" or present(text), "Describe the change")
            require(isinstance(text, str), "Invalid request")
            item["previous"] = item["status"]
            item["status"] = "Undo requested" if action == "undo" else "Change requested"
            item["request"] = text
            event(st, item["status"], text or "Review the checkpoint in chat", key)
            if action == "undo" and phase not in ("draft","ended"):
                st["phase"] = "pausing" if st["active"] else "paused"
    else:
        raise ValueError("This action is unavailable")
    evaluate(st, now)


def transact(db, action, data, now=None):
    """Serialize a short state transition. A ticket survives unrelated note writes."""
    now = time.time() if now is None else now
    with closing(connect(db, "rw")) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        st = load(conn)
        if action in ("finish","block") and data.get("ticket") in st["completed"]:
            return {**public(st), "duplicate":True}
        if action in ("control","resolve","activate","recover") and data.get("version") != st["version"]:
            raise Conflict("Tracker changed. Read it again before confirming.")
        if not st["dry"]:
            st["clock"] = datetime.fromtimestamp(now).astimezone().strftime("%H:%M")
        prior_ticket = st.get("ticket")
        if action == "control":
            control(st, data, now)
        elif action == "activate":
            prepare(st, data, now)
        elif action == "pickup":
            claim(st, now, data.get("manual", False))
        elif action in ("finish","block"):
            finish(st, data, now, action=="block")
        elif action == "recover":
            require(st["active"] and present(data.get("reason")), "Describe the confirmed interruption")
            event(st, "Interrupted worker", data["reason"], st["active"]["id"])
            finish(st, {**data, "ticket":st["ticket"]}, now, blocked=True)
        elif action == "resolve":
            resolve(st, data, now)
        else:
            raise ValueError("Unknown command")
        if action == "pickup" and (prior_ticket or st["phase"] in ("ended","paused","ready","waiting")):
            # Unchanged polls should not invalidate a review the owner is typing.
            original = load(conn)
            if all(st[k] == original[k] for k in ("phase","reason","next","history")):
                if st.get("due") != original.get("due"):
                    conn.execute("UPDATE stream SET body=?", (json.dumps(st),))
                return public(st)
        st["version"] += 1
        conn.execute("UPDATE stream SET body=?", (json.dumps(st),))
        result = public(st)
        if st.get("ticket") and not prior_ticket:
            result["ticket"] = st["ticket"]
        return result


def apply_action(db, payload):
    return public(transact(db, "control", payload))


def recover(db, version, data):
    return transact(db, "recover", {**data, "version":version})


def preview(st, data):
    copy = deepcopy(st)
    answers = data["answers"]
    schedule = data.get("schedule", st["schedule"])
    validate_start(copy, answers, schedule)
    copy.update(answers=answers, schedule=schedule)
    return forecast(copy)
