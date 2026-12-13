"""Repeat the Last Fare rehearsal using a fresh worker process at each boundary."""
import argparse
import json
from pathlib import Path
from subprocess import check_output
import sys
import tempfile

HERE = Path(__file__).resolve().parent
TOOL = HERE.parents[2] / "codex/skills/workstream/scripts/workstream.py"


def run(folder):
    db = folder / "rehearsal.sqlite3"
    if db.exists():
        raise FileExistsError("Use a fresh folder. This rehearsal already exists.")

    def call(command, *args):
        return json.loads(check_output([sys.executable, "-B", str(TOOL), command,
                                        "--db", str(db), *map(str, args)], text=True))

    def save(name, value):
        path = folder / name
        path.write_text(json.dumps(value, indent=2, ensure_ascii=False)+"\n", encoding="utf-8")
        return path

    initial = call("init", "--dry-run", "--input", HERE / "plan.json")
    print("Kickoff ·",len(initial["questions"]),"choices including prior kiosk answer")
    print("Forecast",call("forecast","--input",HERE/"answers.json"))
    state = call("activate","--input",HERE/"answers.json","--version",initial["version"])
    for number in range(1,5):
        state = call("pickup")
        assert state["dry"] and state["ticket"]
        save(f"pickup-{number}.json",state["active"])
        if number == 1:
            note = {"action":"note","id":"P02","text":"Let me hear the train before I see anything move."}
            state = call("control","--version",state["version"],"--input",save("late-note.json",note))
            assert not state["active"]["notes"]
        state = call("tick","--version",state["version"])
        print("Checkpoint",number,state["clock"],state["phase"],state["reason"] or state["next"])
    end = call("status","--full")
    claims = [row["handoff"] for row in end["history"] if "handoff" in row]
    assert [(c["id"],c["part"]) for c in claims] == [("P02",1),("P02",2),("P03",1),("P04",1)]
    assert claims[1]["notes"] == [note["text"]] and claims[1]["checkpoint"] == "Sample P02.1 · run 1"
    assert end["items"]["P02"]["notes"][0]["status"] == "Addressed"
    assert end["items"]["R1"]["status"] == "Condition met" and "Fallback" in end["items"]["R1"]["result"]
    assert end["phase"] == "ended" and end["items"]["R2"]["status"] == "Needs you"
    assert end["automation"] is None and end["runs"] == 4 and not end["active"]
    save("receipt.json",end)
    print("Rehearsal saved in",folder)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="New or empty folder for a persistent rehearsal")
    args = parser.parse_args()
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
        if any(args.out.iterdir()):
            parser.error("Choose an empty output directory")
        run(args.out)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            run(Path(tmp))
