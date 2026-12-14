"""Planning, dependency evaluation and clock rules shared by real and simulated runs."""
from datetime import datetime
import re

PASSED = {"Verified", "Approved", "Condition met"}
REQUESTS = {"Blocked", "Change requested", "Undo requested"}
# Modes that honor a stop target, run limit and cutoff. A session runs back to back with no scheduler.
BOUNDED = ("until", "session")
UNSCHEDULED = ("once", "session")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def present(value):
    return isinstance(value, str) and 0 < len(value.strip()) <= 10000


def strings(values):
    return isinstance(values, list) and all(present(x) for x in values)


def minute(text):
    require(isinstance(text, str) and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", text), "Use HH:MM")
    h, m = map(int, text.split(":"))
    return h * 60 + m


def display(minutes):
    return f"{minutes // 60 % 24:02d}:{minutes % 60:02d}"


def instant(text):
    dt = datetime.fromisoformat(text)
    require(dt.utcoffset() is not None, "Specify an ISO timestamp with UTC offset")
    return dt.timestamp()


def validate(plan, dry):
    for key in ("name", "title", "subtitle", "goal", "delivery", "checkpoint"):
        require(present(plan.get(key)), f"Missing {key}")
    require(isinstance(plan.get("questions"), list) and plan.get("sections"), "Missing route")
    if not dry:
        require(present(plan.get("workspace")), "Supply the absolute project checkout")
        require(not any(s.get("sample") for s in plan["sections"]), "Sample evidence is dry-run only")
    questions = {}
    seen = set()
    for entry in plan["questions"] + plan["sections"]:
        key = entry["id"]
        require(present(key) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", key)
                and key not in seen, "Use unique, simple IDs")
        seen.add(key)
    for q in plan["questions"]:
        options = q["options"]
        require(present(q["prompt"]) and present(q["why"]) and strings(options)
                and options and len(set(options)) == len(options), "Invalid question or options")
        questions[q["id"]] = options

    done = set()
    for s in plan["sections"]:
        require(all(present(s[f]) for f in ("title", "task", "verify")), "Missing task or verification")
        require(strings(s["needs"]) and set(s["needs"]) <= done, "Dependencies must precede consumers")
        require(isinstance(s["review"], bool) and strings(s["parts"])
                and bool(s["parts"]) != s["review"], "Supply parts for work, [] for reviews")
        if "rule" in s:
            require(s["review"] and s["needs"] and present(s["rule"]), "Rule needs a review and dependencies")
            for rule in [s] + ([s["fallback"]] if "fallback" in s else []):
                require(rule["when"] and all(v in questions.get(k, []) for k,v in rule["when"].items()),
                        "A rule must refer to a kickoff choice")
                require(strings(rule["proof"]) and rule["proof"], "List specific checks for each rule")
        done.add(s["id"])


def validate_start(st, answers, schedule):
    plan = st["plan"]
    require(isinstance(answers, dict) and len(answers) == len(plan["questions"]) and
            all(answers.get(q["id"]) in q["options"] for q in plan["questions"]),
            "Confirm all kickoff choices before starting")
    require(schedule["mode"] in ("until", "once", "scheduled", "session"), "Unknown mode")
    period, limit = schedule["minutes"], schedule["limit"]
    require(type(period) is int and 1 <= period <= 1440 and type(limit) is int and limit >= 0,
            "Check cadence and run limit")
    start = minute(schedule["start"])
    require(present(schedule["zone"]), "Specify a time zone")
    if schedule["mode"] in BOUNDED:
        target = schedule["until"]
        require(target == "" or target in st["items"], "Unknown stop target")
        # A session also ends when the route clears or holds, so it needs no explicit stop.
        require(schedule["mode"] == "session" or target or limit or schedule["cutoff"],
                "Choose a stopping condition")
        if schedule["cutoff"]:
            stop = minute(schedule["cutoff"])
            if st["dry"]:
                require(stop > start, "Use a later cutoff on this sample day")
    if not st["dry"]:
        anchor = instant(schedule["startAt"])
        require(schedule["startAt"][11:16] == schedule["start"], "Start times disagree")
        if schedule["mode"] in BOUNDED and schedule["cutoff"]:
            require(instant(schedule["cutoffAt"]) > anchor and
                    schedule["cutoffAt"][11:16] == schedule["cutoff"], "Check cutoff timestamp")


def matching(st, rule):
    return all(st["answers"].get(k) == v for k,v in rule["when"].items())


def rules(st, s):
    if s.get("rule") and matching(st, s):
        yield "Condition met", s["proof"]
        if "fallback" in s and matching(st, s["fallback"]):
            yield "Fallback used", s["fallback"]["proof"]


def forecast(st):
    """Optimistic first pass, in the order the real worker will choose."""
    c = st["schedule"]
    bounded = c["mode"] in BOUNDED
    target = c["until"] if bounded else ""
    best, holds, done = [], [], set()
    for s in st["plan"]["sections"]:
        key = s["id"]
        if not set(s["needs"]) <= done:
            continue
        item = st["items"][key]
        if item["status"] in PASSED:
            done.add(key)
        elif s["review"]:
            if key == target or not list(rules(st, s)):
                holds.append(key)
            else:
                done.add(key)
        else:
            best.extend(f"{key}.{n+1}" for n in range(item["parts"], len(s["parts"])))
            done.add(key)
        if key == target:
            break
    slots = None
    # A session's pace is the worker's, so only a cadence turns a cutoff into a count of starts.
    if c["mode"] == "until" and c["cutoff"]:
        span = (minute(c["cutoff"]) - minute(c["start"])) if st["dry"] else (
            instant(c["cutoffAt"]) - instant(c["startAt"])) / 60
        slots = int(-(-span // c["minutes"]))
    cap = 1 if c["mode"] == "once" else c["limit"] if bounded else 0
    if cap:
        slots = min(slots, cap) if slots is not None else cap
    return {"best":best, "holds":holds, "slots":slots, "fits":slots is None or len(best) <= slots}


def section(st, key):
    return next(s for s in st["plan"]["sections"] if s["id"] == key)


def event(st, title, text, key="", **extra):
    st["history"].append({"time":st["clock"], "title":title, "text":text, "id":key, **extra})


def refresh(st):
    items = st["items"]
    ready = []
    for s in st["plan"]["sections"]:
        key = s["id"]
        item = items[key]
        item["blocked"] = [k for k in s["needs"] if items[k]["status"] not in PASSED or items[k]["blocked"]]
        if item["status"] in PASSED | REQUESTS | {"Working"}:
            continue
        if item["blocked"]:
            item["status"] = "Waiting"
        elif s["review"]:
            item["status"] = "Needs you"
            checks = {k:v for source in s["needs"] for k,v in items[source]["checks"].items()}
            missing = []
            for label, proof in ([] if item.get("manual") else rules(st, s)):
                if all(checks.get(k) for k in proof):
                    item.update(status="Condition met", result=label+" · "+s["rule"],
                                evidence=[k+" · "+checks[k] for k in proof])
                    event(st, label, s["rule"]+" — "+" / ".join(item["evidence"]), key)
                    break
                missing.append(", ".join(k for k in proof if not checks.get(k)))
            else:
                item["result"] = ("Missing evidence · "+" or ".join(missing) if missing
                                  else "Waiting for your review.")
                item["next"] = s["verify"]
        else:
            item["status"] = ("Follow-up" if item["parts"] == len(s["parts"])
                              else "Partial" if item["parts"] else "Ready")
            ready.append(key)
    st["next"] = None if st["active"] else next(
        (k for k in ready if items[k]["parts"]), ready[0] if ready else None)


def stopping(st, now):
    c, items = st["schedule"], st["items"]
    if st.get("stopRequested"):
        return "Stopped by owner"
    if c["mode"] == "once" and st["runs"]:
        return "One verified run finished"
    if c["mode"] in BOUNDED:
        target = c["until"]
        if target and items[target]["status"] in PASSED | {"Needs you"} and not items[target]["blocked"]:
            title = section(st, target)["title"]
            return title + (" ready for review" if items[target]["status"] == "Needs you" else " complete")
        if c["limit"] and st["runs"] >= c["limit"]:
            return "Verified run limit reached"
        if c["cutoff"] and (st["elapsed"] >= minute(c["cutoff"]) if st["dry"] else now >= instant(c["cutoffAt"])):
            return "Work window closed"
    if all(i["status"] in PASSED for i in items.values()):
        return "All sections cleared"
    return ""


def evaluate(st, now):
    refresh(st)
    if st["active"] or st["phase"] in ("draft", "ended"):
        return
    reason = stopping(st, now)
    if reason:
        st.update(phase="ended", reason=reason)
        event(st, "Schedule ended", reason)
    elif st["phase"] != "paused":
        blocked = [k for k,i in st["items"].items() if i["status"] in REQUESTS | {"Needs you"}]
        st["reason"] = "" if st["next"] else "Waiting for "+", ".join(blocked)
