"""Exercise resource maintenance against an isolated library and SQLite profile."""
from hashlib import sha256
from contextlib import closing
from pathlib import Path
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time

project = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as temporary:
    folder = Path(temporary)
    root = folder / "library"
    marker = folder / "engine-library.json"
    install = root / "ct800" / "1.46"
    install.mkdir(parents=True)
    payload = b"isolated test"
    file = install / "sample.exe"
    file.write_bytes(payload)
    (install / "entry.json").write_text(json.dumps({"id": "ct800", "relativeExe": file.name,
        "files": [{"path": file.name, "bytes": len(payload), "sha256": sha256(payload).hexdigest()}]}), encoding="utf-8")
    sqlite = folder / "chess-lab.sqlite3"
    with closing(sqlite3.connect(sqlite)) as connection, connection:
        connection.execute("CREATE TABLE records(collection TEXT, payload TEXT)")
        connection.execute("INSERT INTO records VALUES(?,?)", ("engineEntries", '{"id":"ct800","removed":true,"disabled":true}'))

    def call(action, argument=""):
        process = subprocess.run([sys.executable, str(project / "scripts/engine-storage.py"),
                                  str(root), str(project / "src-tauri/resources"), str(folder), str(marker), action, str(argument)],
                                 check=True, text=True, capture_output=True)
        return json.loads(process.stdout)

    assert call("verify") == [{"id": "ct800", "version": "1.46", "issues": []}]
    file.write_bytes(b"changed")
    assert call("verify") == [{"id": "ct800", "version": "1.46", "issues": ["sample.exe"]}]
    assert not call("unused")
    file.write_bytes(payload)
    with closing(sqlite3.connect(sqlite)) as connection, connection:
        connection.execute("INSERT INTO records VALUES(?,?)", ("games", '{"config":{"engine":"ct800"}}'))
    restored = sqlite.read_bytes()
    assert not call("unused")
    assert "error" in call("remove-unused", install)
    assert sqlite.read_bytes() == restored
    old = root / ".stage-old"
    recent = root / ".stage-recent"
    for stage in (old, recent):
        stage.mkdir()
        (stage / "download.tmp").write_bytes(payload)
    timestamp = time.time() - 48 * 60 * 60
    os.utime(old, (timestamp, timestamp))
    assert [row["path"] for row in call("preview")] == [str(old)]
    assert "error" in call("cleanup", recent)
    assert call("cleanup", old) == {"removed": len(payload)}
    assert recent.is_dir() and not old.exists()
    target = folder / "volume"
    target.mkdir()
    moved = Path(call("move", target)["path"])
    assert (moved / file.relative_to(root)).read_bytes() == payload and file.read_bytes() == payload
    assert json.loads(marker.read_text("utf-8")) == str(moved)
    assert sqlite.read_bytes() == restored
    with closing(sqlite3.connect(sqlite)) as connection, connection:
        connection.execute("DELETE FROM records WHERE collection='games'")
    file.with_suffix(".txt").write_text("user file", encoding="utf-8")
    assert not call("unused")
    file.with_suffix(".txt").unlink()
    assert [row["path"] for row in call("unused")] == [str(install)]
    assert "removed" in call("remove-unused", install)
    assert not install.exists() and moved.is_dir()
print("Verified hashes, protected references, cleanup, managed removal and verified copy")
