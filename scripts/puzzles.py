"""Select an offline corpus from the head of the Lichess CC0 dump."""
import csv
import json
from itertools import islice
from pathlib import Path
from compression import zstd

with zstd.open(".downloads/puzzles.csv.zst", "rt", encoding="utf-8", newline="") as source:
    rows = csv.DictReader(source)
    puzzles = [
        dict(id=row["PuzzleId"], fen=row["FEN"], moves=row["Moves"].split(),
             rating=int(row["Rating"]), themes=row["Themes"].split())
        for row in islice(rows, 16000)
        if int(row["NbPlays"]) >= 15 and int(row["Popularity"]) >= 75
    ]
Path("public/data/puzzles.json").write_text(json.dumps(puzzles, separators=(",", ":")), encoding="utf-8")
print(f"{len(puzzles)} exercises")
