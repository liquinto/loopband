"""Makes a file with the routes and walks of the old LoopBand on the Mac.

    python3 tools/bring_along.py /path/to/old/data "Name" walks.json

Only reads the old data. Choose the file on the website under Account. It holds your
walks and your Mapillary key, so delete it afterwards and don't share it.
"""
import json
import os
import sqlite3
import sys
from pathlib import Path


def collect(data, name):
    db = sqlite3.connect(f"{(data / 'loopband.db').resolve().as_uri()}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    user = db.execute("SELECT id, goal_km FROM users WHERE name = ? COLLATE NOCASE", (name,)).fetchone()
    if not user:
        names = ", ".join(r["name"] for r in db.execute("SELECT name FROM users"))
        sys.exit(f"There is no account called {name}. There is: {names}")
    routes = [dict(r) | {"points": json.loads(r["points"]), "stops": json.loads(r["stops"]) if r["stops"] else None, "use_weather": bool(r["use_weather"])}
              for r in db.execute("SELECT id, start_name, end_name, title, emoji, ready_key, points, stops, total_km, at_km, use_weather,"
                                  " created_at, completed_at, deleted_at FROM routes WHERE user_id = ? ORDER BY id", (user["id"],))]
    walks = [dict(w) | {"weather": json.loads(w["weather"]) if w["weather"] else None}
             for w in db.execute("SELECT route_id, client_id, at, source, belt_km, minutes, from_km, to_km, headwind, weather"
                                 " FROM walks WHERE user_id = ? ORDER BY id", (user["id"],))]
    key = data / "mapillary.key"
    return {"format": "loopband-1", "goal_km": user["goal_km"], "street_key": key.read_text().strip() if key.exists() else None,
            "routes": routes, "walks": walks}


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    found = collect(Path(sys.argv[1]), sys.argv[2])
    with os.fdopen(os.open(sys.argv[3], os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        json.dump(found, f)
    print(f"{len(found['routes'])} routes and {len(found['walks'])} walks in {sys.argv[3]}")
