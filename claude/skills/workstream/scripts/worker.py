"""One pickup. Worker code never runs git, launches a process or calls a scheduler."""
from pathlib import Path
import secrets

from route import (BOUNDED, REQUESTS, display, evaluate, event, instant, minute, present,
                   require, rules, section, strings)


def note_sources(st, key):
    """A dependency's notes supply context without revoking its acceptance."""
    for source in [key, *section(st, key)["needs"]]:
        for note in st["items"][source]["notes"]:
            if note["status"] != "Addressed":
                if source == key:
                    yield note["id"], note, note["text"]
                else:
                    yield f'{source}/{note["id"]}', note, source+" · "+note["text"]


def packet(st, key):
    item, s = st["items"][key], section(st, key)
    follow = item["parts"] == len(s["parts"])
    part = item["parts"] + (0 if follow else 1)
    action = "Resolve outstanding notes against the verified result" if follow else s["parts"][part-1]
    instructions = [f'{q["prompt"]} — {st["answers"][q["id"]]}' for q in st["plan"]["questions"]]
    notes = list(note_sources(st, key))
    gates = []
    for after in st["plan"]["sections"]:
        if key in after["needs"] and after["review"]:
            for index, (_, proof) in enumerate(rules(st, after)):
                label = "Allowed fallback" if index else "Required checks"
                gates.append(f'{after["id"]} · {label} · '+", ".join(proof))
    return {"id":key, "part":part, "followUp":follow, "revision":item["revision"],
            "task":action+" · "+s["task"], "verify":s["verify"], "checkpoint":st["checkpoint"],
            "workspace":st["plan"].get("workspace","Isolated rehearsal"),
            "prior":item["result"], "evidence":list(item["evidence"]),
            "next":item["next"] if item["next"] and not follow else action,
            "notes":[text for _,_,text in notes], "noteIds":[ref for ref,_,_ in notes],
            "decisions":instructions+[st["plan"]["delivery"]]+gates,
            "dependencies":{d:st["items"][d]["result"] for d in s["needs"]}}


def claim(st, now, manual=False):
    require(st["phase"] != "draft", "Collect answers before pickup")
    c = st["schedule"]
    if st["active"] or st["phase"] == "ended":
        return
    if st["dry"]:
        if st["phase"] == "paused":
            return
        st["elapsed"] = st["due"]
        if c["mode"] in BOUNDED and c["cutoff"]:
            st["elapsed"] = min(st["elapsed"], minute(c["cutoff"]))
        st["clock"] = display(st["elapsed"])
    evaluate(st, now)
    if st["phase"] in ("paused","ended"):
        return
    if not st["dry"]:
        start = instant(c["startAt"])
        # A session has no cadence: the next part starts as soon as the last one is recorded.
        paced = c["mode"] != "session"
        if now < start or (paced and not manual and now < st["due"]):
            return
        require(Path(st["plan"]["workspace"]).samefile(Path.cwd()), "Open the recorded checkout before pickup")
        interval = 60 * c["minutes"]
        st["due"] = start + ((now-start)//interval + 1) * interval
    else:
        st["due"] += c["minutes"]
    key = st["next"]
    if not key:
        if st["phase"] != "waiting":
            event(st, "No eligible work", st["reason"])
        st["phase"] = "waiting"
        return
    work = packet(st, key)
    item = st["items"][key]
    for ref, note, _ in note_sources(st, key):
        if ref in work["noteIds"]:
            note["status"] = "Seen"
    item["status"] = "Working"
    st.update(active=work, handoff=work, ticket=secrets.token_hex(16), phase="running", next=None, reason="")
    event(st, "Follow-up" if work["followUp"] else f'Part {work["part"]} picked up', work["next"], key,
          handoff=work)


def sample_result(st):
    """A dry fixture exercises the real completion path without touching project files."""
    require(st["dry"], "Simulation only")
    work = st["active"]
    key, part = work["id"], work["part"]
    s = section(st, key)
    fixtures = s.get("sample", [])
    source = fixtures[part-1] if part <= len(fixtures) else {}
    if work["followUp"]:
        source = {"result":"Rechecked the late guidance against the sample checkpoint."}
    evidence = source.get("evidence", ["Illustrative checkpoint only"])
    return {"ticket":st["ticket"], "checkpoint":f'Sample {key}.{part} · run {st["runs"]+1}',
            "result":"Simulated · "+source.get("result", work["task"]),
            "evidence":["Sample · "+e for e in evidence],
            "next":source.get("next", s["parts"][part] if part < len(s["parts"]) else "Review evidence"),
            "checks":{k:"Sample · "+v for k,v in source.get("checks", {}).items()},
            "addressed":work["noteIds"]}


def finish(st, data, now, blocked=False):
    work = st["active"]
    require(work and data.get("ticket") == st["ticket"], "Wrong or expired claim")
    key = work["id"]
    item, s = st["items"][key], section(st, key)
    require(all(present(data.get(k)) for k in ("checkpoint","result","next")),
            "Supply a checkpoint, result and concrete next step")
    proof, checks = data.get("evidence", []), data.get("checks", {})
    require(strings(proof) and (proof or blocked), "Verified work needs evidence")
    require(isinstance(checks, dict) and all(present(k) and present(v) for k,v in checks.items()),
            "Use named checks and nonempty observations")
    addressed = data.get("addressed", [])
    require(isinstance(addressed, list) and all(n in work["noteIds"] for n in addressed),
            "Only acknowledge notes from this pickup")
    if st["dry"]:
        st["elapsed"] += min(10, st["schedule"]["minutes"] - 1)
        st["clock"] = display(st["elapsed"])
    if not blocked and not work["followUp"]:
        item["parts"] += 1
    if blocked:
        item["status"] = "Blocked"
    else:
        for ref, note, _ in note_sources(st, key):
            if ref in addressed:
                note["status"] = "Addressed"
                note["checkpoint"] = data["checkpoint"]
        pending = any(n["status"] != "Addressed" for n in item["notes"])
        item["status"] = ("Verified" if item["parts"] == len(s["parts"]) and not pending else "Partial")
        # Only a successful final check can release a conditional review.
        item["checks"] = checks if item["status"] == "Verified" else {}
        st["runs"] += 1
    item.update(result=data["result"], next=data["next"])
    if blocked:
        item["request"] = data["result"]
    item["evidence"].extend(proof)
    st.update(checkpoint=data["checkpoint"], active=None,
              phase="paused" if st["phase"] == "pausing" else "waiting")
    st["completed"].append(st.pop("ticket"))
    event(st, "Blocked" if blocked else "Checkpoint saved", data["result"], key,
          checkpoint=data["checkpoint"], evidence=proof, next=data["next"], addressed=addressed)
    evaluate(st, now)
    if st["phase"] == "paused":
        event(st, "Paused", "Checkpoint saved. No new work will start.")


def affected(st, key):
    keys = {key}
    for s in st["plan"]["sections"]:
        if keys.intersection(s["needs"]):
            keys.add(s["id"])
    return keys


def resolve(st, data, now):
    """Record a verified resolution. Restores, if authorized, are handled outside the tracker."""
    key = data["id"]
    item = st["items"][key]
    status = item["status"]
    require(not st["active"] and status in REQUESTS, "Resolve only a stable, pending request")
    require(present(data.get("result")) and present(data.get("checkpoint")), "Describe the resolution")
    if status == "Blocked" or data.get("withdraw"):
        item["status"] = item.pop("previous", "Waiting")
    else:
        require(data.get("confirmed") is True, "Confirm the exact scope in chat before a revision or undo")
        for other in affected(st, key):
            row = st["items"][other]
            require(other == key or row["status"] not in REQUESTS, "Resolve dependent requests first")
            row.update(parts=0, status="Waiting", result="", evidence=[], checks={}, next="",
                       revision=row["revision"]+1)
            row.pop("previous", None)
            if other == key and section(st, key)["review"]:
                row["manual"] = True
        if status == "Undo requested":
            st["phase"] = "paused"
    if not data.get("withdraw"):
        context = "Resolution · " + data["result"]
        if item.get("request"):
            context = item["request"] + " · " + context
        item["notes"].append({"id":len(item["notes"])+1,"text":context,"status":"Queued"})
    item.pop("request", None)
    st["checkpoint"] = data["checkpoint"]
    event(st, "Request resolved", data["result"], key, checkpoint=st["checkpoint"])
    evaluate(st, now)
