"""Command line entry point for the Workstream skill. JSON input/output, no scheduler calls."""
import argparse
import json
from pathlib import Path
import sqlite3
import sys

import engine
from route import require
from worker import packet


def dispatch(args):
    db = args.db
    data = json.loads(args.input.read_text(encoding="utf-8-sig")) if args.input else {}
    require(isinstance(data, dict), "Supply one JSON object")
    if args.command == "init":
        state = engine.create(db, data, args.dry_run)
    elif args.command == "status":
        state = engine.read_state(db)
    elif args.command == "forecast":
        return engine.preview(engine.read_state(db), data)
    elif args.command == "tick":
        state = engine.apply_action(db, {"version":args.version, "action":"tick"})
    elif args.command == "recover":
        require(args.version is not None and args.confirm_inactive, "Confirm no writer remains")
        state = engine.recover(db, args.version, data)
    else:
        if args.version is not None:
            data["version"] = args.version
        if args.manual:
            data["manual"] = True
        state = engine.transact(db, args.command, data)
    if args.full:
        return state
    summary = {k:state.get(k) for k in ("version","dry","phase","clock","runs","reason","next","automation")}
    for key in ("ticket","duplicate"):
        if key in state:
            summary[key] = state[key]
    summary["holds"] = {k:i["status"] for k,i in state["items"].items()
                        if i["status"] in engine.REQUESTS | {"Needs you"}}
    if state["active"]:
        summary["active"] = state["active"]
    elif state["next"] and state["phase"] != "draft":
        summary["preview"] = packet(state, state["next"])
    if args.command in ("init","activate"):
        summary["forecast"] = state["forecast"]
        summary["questions"] = state["plan"]["questions"]
    return summary


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("command", choices=("init","status","forecast","activate","pickup","finish",
                                         "block","recover","control","resolve","tick"))
    cli.add_argument("--db", type=Path, required=True, help="A dedicated tracker database")
    cli.add_argument("--input", type=Path, help="UTF-8 JSON payload")
    cli.add_argument("--version", type=int, help="Version of the displayed review or plan")
    cli.add_argument("--dry-run", action="store_true", help="Create a simulation database")
    cli.add_argument("--manual", action="store_true", help="Manual in-chat pickup between checks")
    cli.add_argument("--confirm-inactive", action="store_true", help="The interrupted writer is confirmed gone")
    cli.add_argument("--full", action="store_true", help="Include plan, decisions and event history")
    args = cli.parse_args()
    try:
        require(not args.dry_run or args.command == "init", "Mode is fixed when the tracker is created")
        require(not args.manual or args.command == "pickup", "Use --manual with pickup")
        print(json.dumps(dispatch(args), indent=2, ensure_ascii=True))
    except (KeyError, TypeError, ValueError, OSError, sqlite3.Error) as error:
        cli.exit(1, "Workstream: "+str(error)+"\n")


if __name__ == "__main__":
    main()
