#!/usr/bin/env python3
"""Put the lived-in fixture's set into an Admin backup, for a test instance's baseline.

    python3 tools/lived_in_backup.py <backup.json.gz from Admin> <out.json.gz>

The output is the input with the fixture's set (fixtures/lived-in.sql: a simulated round of real use) in place of the
instance's own copy of that set. People, roles and the admin log stay the instance's: the fixture's people are fingerprints under the
e2e key, so nobody could sign in as them; their names stay on what they wrote. Restore the output in Admin.
"""
import gzip
import json
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KEEP = {"members", "memberRoles", "auditLog"}  # the instance's own people, and its log of what was done to them
COUNTED = {"comments", "statusEvents", "reportRationales"}  # ids are one sequence for the whole instance


def main(source: str, out: str) -> None:
    raw = Path(source).read_bytes()
    backup = json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)

    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.executescript((ROOT / "app/worker/schema.sql").read_text())
    db.executescript((ROOT / "fixtures/lived-in.sql").read_text())
    ((set_id, new_term),) = db.execute("SELECT id, new_term_json FROM sets").fetchall()  # one set, or this stops
    if new_term is not None:
        sys.exit("The fixture holds a new-term receipt: it names proposal numbers, which the shift below would break.")

    def of_set(table: str, row: dict) -> bool:
        return (row["id"] if table == "sets" else row.get("set_id")) == set_id

    taken: list[int] = []  # the other sets' proposal numbers, known once the loop reaches proposals (editions come later)

    def moved(number: int | None) -> int | None:
        if number is None or not taken or number < min(taken):
            return number
        return number + max(taken) - min(taken) + 1

    for table, rows in backup.items():
        if not isinstance(rows, list) or table in KEEP:
            continue
        sql = re.sub(r"[A-Z]", lambda m: "_" + m[0].lower(), table)
        kept = [row for row in rows if not of_set(table, row)]
        new = [dict(row) for row in db.execute(f"SELECT * FROM {sql}")]
        if table == "proposals":
            # A proposal number is unique across the instance: move the fixture's past the other sets'.
            taken = [row["number"] for row in kept if row["number"] is not None]
            for row in new:
                row["number"] = moved(row["number"])
        if table == "editions":  # an edition froze the numbers too
            for row in new:
                frozen = json.loads(row["snapshot_json"])
                for proposal in frozen["proposals"] + frozen.get("cut", []):
                    proposal["number"] = moved(proposal["number"])
                row["snapshot_json"] = json.dumps(frozen, ensure_ascii=False, separators=(",", ":"))
        # shortcut: refuses when another set has comments, decisions or rationales; renumber ids (and the columns naming them) when that first happens.
        if table in COUNTED and {row["id"] for row in kept} & {row["id"] for row in new}:
            sys.exit(f"{table}: another set's rows share ids with the fixture's. Not written.")
        backup[table] = kept + new

    if list(backup).index("proposals") > list(backup).index("editions"):
        sys.exit("The backup lists editions before proposals: the editions were not renumbered. Not written.")
    text = json.dumps(backup, ensure_ascii=False, separators=(",", ":"))
    Path(out).write_bytes(gzip.compress(text.encode()))
    print(f"{out}: set {set_id} replaced; restore it in Admin.")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
