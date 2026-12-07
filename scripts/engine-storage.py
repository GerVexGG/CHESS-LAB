"""Audit and maintain the managed engine library without modifying workspace data."""
from collections import defaultdict
from hashlib import file_digest
from pathlib import Path
import json
import os
import shutil
import sqlite3
import stat
import subprocess
import sys
import sysconfig
import tempfile
import time

PROJECT = Path(__file__).resolve().parents[1]
ROOT, BUNDLED, DATA, MARKER = (Path(p).resolve() for p in sys.argv[1:5])
ACTION, SELECTION = sys.argv[5:]
CATALOG = json.loads((PROJECT / "src-tauri/engine-catalog.json").read_text(encoding="utf-8"))
STAGING = PROJECT / ".downloads/engine-hub"


def reparse(info):
    return getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)


def files(path):
    try:
        info = path.lstat()
        if reparse(info) or stat.S_ISLNK(info.st_mode):
            return
        if stat.S_ISREG(info.st_mode):
            yield path, info
        elif stat.S_ISDIR(info.st_mode):
            for child in path.iterdir():
                yield from files(child)
    except (FileNotFoundError, PermissionError):
        return


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def installed():
    for row in CATALOG:
        folder = ROOT / row["id"] / row["version"]
        entry = folder / "entry.json"
        if entry.is_file() and folder.resolve().is_relative_to(ROOT):
            yield folder, json.loads(entry.read_text(encoding="utf-8"))


def verify():
    result = []
    for folder, entry in installed():
        issues = []
        for record in entry["files"]:
            path = folder / record["path"]
            if (not path.resolve().is_relative_to(folder) or not path.is_file()
                    or path.stat().st_size != record["bytes"] or digest(path) != record["sha256"]):
                issues.append(record["path"])
        result.append({"id": entry["id"], "version": folder.name, "issues": issues})
    return result


def preview():
    cutoff = time.time() - 24 * 60 * 60
    result = []
    for directory in ROOT.glob(".stage-*"):
        info = directory.lstat()
        if directory.is_symlink() or reparse(info) or not stat.S_ISDIR(info.st_mode) or info.st_mtime > cutoff:
            continue
        items = [{"path": str(path), "bytes": info.st_size} for path, info in files(directory)]
        result.append({"path": str(directory), "bytes": sum(item["bytes"] for item in items), "files": items})
    return result


def unused():
    database = DATA / "chess-lab.sqlite3"
    if not database.is_file():
        return []
    connection = sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)
    try:
        records = [(collection, json.loads(payload)) for collection, payload in connection.execute(
            "SELECT collection, payload FROM records WHERE collection IN ('engineEntries','games','settings','opponentPresets','opponents','tournaments','tournamentGames')"
        )]
    finally:
        connection.close()
    disabled = {r["id"] for collection, r in records if collection == "engineEntries" and r.get("removed") and r.get("disabled")}
    referenced = set()
    for collection, record in records:
        if collection == "engineEntries":
            continue
        configs = [record.get("game", {})] if collection == "settings" else [record.get("config", {}), record.get("blackConfig", {})]
        if collection == "tournamentGames":
            configs = [record.get("game", {}).get(key) or {} for key in ("config", "blackConfig")]
        if collection == "tournaments":
            configs += [item.get("config", {}) for item in record.get("options", {}).get("participants", [])]
            referenced.update(item.get("policy", {}).get("auxiliary") for item in record.get("options", {}).get("participants", []))
        referenced.add(record.get("policy", {}).get("auxiliary"))
        for config in configs:
            config = config or {}
            referenced.update((config.get("engine"), config.get("blackEngine"), (config.get("opponent") or {}).get("auxiliary")))
    eligible = []
    for folder, entry in installed():
        if entry["id"] not in disabled - referenced:
            continue
        expected = {row["path"]: row for row in entry["files"]}
        expected["entry.json"] = None
        actual = list(files(folder))
        if {path.relative_to(folder).as_posix() for path, _ in actual} != expected.keys():
            continue
        if any(record and digest(folder / path) != record["sha256"] for path, record in expected.items()):
            continue
        items = [{"path": str(path), "bytes": info.st_size} for path, info in actual]
        eligible.append({"path": str(folder), "bytes": sum(row["bytes"] for row in items), "files": items})
    return eligible


def snapshot(path):
    return {item.relative_to(path).as_posix(): digest(item) for item, _ in files(path)}


def move():
    parent = Path(SELECTION)
    if not parent.is_absolute() or not parent.is_dir():
        raise ValueError("Choose an existing destination directory.")
    parent = parent.resolve()
    destination = parent / "chess-lab-engines"
    if destination.exists() or destination.is_relative_to(ROOT) or ROOT.is_relative_to(destination):
        raise ValueError("The destination must be a new directory outside the current library.")
    if not ROOT.is_dir():
        raise ValueError("The managed library is empty.")
    before = snapshot(ROOT)
    with tempfile.TemporaryDirectory(dir=parent, prefix=".chess-lab-copy-") as temporary:
        staging = Path(temporary) / "library"
        staging.mkdir()
        for relative in before:
            source = ROOT / relative
            dest = staging / relative
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, dest)
        for directory, state in installed():
            if not state.get("relativeExe"):
                previous = Path(state["exe"])
                state["relativeExe"] = previous.relative_to(directory).as_posix()
                # Ensure old-style manifests have a portable executable location.
                entry = staging / directory.relative_to(ROOT) / "entry.json"
                entry.write_text(json.dumps(state), encoding="utf-8")
                before[entry.relative_to(staging).as_posix()] = digest(entry)
        if before != snapshot(staging):
            raise ValueError("Copy verification failed.")
        staging.rename(destination)
    temporary_marker = MARKER.with_suffix(".tmp")
    temporary_marker.write_text(json.dumps(str(destination)), encoding="utf-8")
    temporary_marker.replace(MARKER)
    return {"path": str(destination), "previous": str(ROOT)}


def repair():
    engine, _, version = SELECTION.partition("@")
    row = next((r for r in CATALOG if r["id"] == engine and (not version or r["version"] == version)), None)
    if row is None:
        raise ValueError("Unknown engine.")
    if not any(item["id"] == engine and item["version"] == row["version"] and item["issues"] for item in verify()):
        return {"restored": False}
    folder = ROOT / engine / row["version"]
    target = SELECTION if row.get("previous") else engine
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".stage-") as temporary:
        downloaded = subprocess.run([sys.executable, str(Path(__file__).with_name("engine-library.py")), temporary, target],
                                    capture_output=True, text=True)
        if downloaded.returncode:
            raise ValueError(downloaded.stdout or downloaded.stderr)
        staged = Path(temporary) / engine / row["version"]
        manifest = staged / "entry.json"
        new = json.loads(manifest.read_text(encoding="utf-8"))
        new["exe"] = str(folder / new["relativeExe"])
        manifest.write_text(json.dumps(new), encoding="utf-8")
        backup = folder.with_name(f"{folder.name}.backup-{time.time_ns()}")
        folder.rename(backup)
        try:
            staged.rename(folder)
        except OSError:
            backup.rename(folder)
            raise
    return {"restored": True, "backup": str(backup)}


def audit():
    categories = defaultdict(int)
    engine_sizes = defaultdict(int)
    dedup = defaultdict(list)
    seen = set()
    scopes = [("managed", ROOT), ("engineHub", STAGING), ("downloads", PROJECT / "engine-downloads"),
              ("bundled", BUNDLED), ("data", DATA)]
    executable = PROJECT / "src-tauri/target/debug/chess-lab.exe"
    corpora = PROJECT / "public/data"
    site = Path(sysconfig.get_path("purelib"))
    python = Path(sys.base_prefix)
    prefix = (python / "python.exe", python / "python314.dll", python / "Lib", python / "DLLs")
    scopes += [("runtime", path) for path in prefix if path.name != "Lib"]
    scopes += [("runtime", next(site.glob(pattern), site / pattern)) for pattern in (
        "maia3", "torch", "einops", "numpy", "numpy.libs", "chess", "pytorch_lightning", "lightning_utilities",
        "torchmetrics", "huggingface_hub", "transformers", "safetensors", "tqdm", "packaging")]
    scopes += [("corpus", corpora), ("runtimeApp", executable), ("frontend", PROJECT / "dist")]
    for scope, base in scopes:
        for path, info in files(base):
            key = str(path).casefold()
            if key in seen:
                continue
            seen.add(key)
            parts = path.relative_to(base).parts if path != base else ()
            name = path.name.lower()
            temporary = any(part.startswith(".stage-") for part in parts)
            backup = any(".backup-" in part or part == "setup-download" for part in parts)
            if scope == "data":
                if name.startswith("chess-lab.sqlite3"):
                    categories["sqlite"] += info.st_size
                continue
            if scope == "managed" and parts and not temporary and not backup:
                engine_sizes[parts[0]] += info.st_size
            if scope in ("managed", "engineHub", "downloads", "bundled"):
                if info.st_size and (scope != "bundled" or path.is_relative_to(BUNDLED / "engines")):
                    dedup[info.st_size].append(path)
                if temporary:
                    categories["temporary"] += info.st_size
                elif backup:
                    categories["backups"] += info.st_size
                elif path.suffix in (".pt", ".onnue", ".nnue", ".onnx") or name.endswith(".pb.gz"):
                    categories["weights"] += info.st_size
                elif name.startswith(("cudnn", "cublas", "cudart", "nvrtc", "cufft", "cusparse", "c10_cuda", "torch_cuda")):
                    categories["cuda"] += info.st_size
                elif scope == "bundled" and not path.is_relative_to(BUNDLED / "engines"):
                    categories["runtimeApp"] += info.st_size
                elif path.suffix.lower() in (".zip", ".7z", ".xz", ".bz2"):
                    categories["archives"] += info.st_size
                else:
                    categories["engines"] += info.st_size
            elif scope == "corpus":
                categories["puzzles" if "puzzle" in name else "openings" if "opening" in name else "runtimeApp"] += info.st_size
            elif scope == "frontend" and "data" in parts[:1]:
                continue
            elif scope == "runtime" and name.startswith(("cudnn", "cublas", "cudart", "nvrtc", "cufft", "cusparse", "c10_cuda", "torch_cuda")):
                categories["cuda"] += info.st_size
            else:
                categories["runtime" if scope == "runtime" else "runtimeApp"] += info.st_size
    duplicates = []
    for size, candidates in dedup.items():
        if len(candidates) < 2:
            continue
        groups = defaultdict(list)
        for path in candidates:
            groups[digest(path)].append(str(path))
        duplicates.extend({"sha256": sha, "paths": paths, "bytes": size} for sha, paths in groups.items() if len(paths) > 1)
    for path in (BUNDLED / "engines").glob("*"):
        engine_sizes["stockfish" if "stockfish" in path.name.lower() else "maia"] += sum(info.st_size for _, info in files(path))
    old_manifest = STAGING / "library.json"
    if old_manifest.is_file():
        for row in json.loads(old_manifest.read_text(encoding="utf-8")):
            exe = Path(row["exe"])
            sizes = [info.st_size for _, info in files(exe)]
            if row.get("weights"):
                sizes += [info.st_size for _, info in files(Path(row["weights"]))]
            if row["id"] in ("leela", "rodent"):
                sizes = [info.st_size for _, info in files(STAGING / row["id"])]
            engine_sizes[row["id"]] = sum(sizes)
    volume = ROOT if ROOT.exists() else ROOT.anchor
    return {"categories": dict(categories), "engines": dict(engine_sizes), "duplicates": duplicates,
            "free": shutil.disk_usage(volume).free, "library": str(ROOT),
            "locations": [{"kind": kind, "path": str(path)} for kind, path in scopes[:5]]}


try:
    if ACTION in ("cleanup", "remove-unused"):
        candidates = preview() if ACTION == "cleanup" else unused()
        current = next((record for record in candidates if record["path"] == SELECTION), None)
        if not current:
            raise ValueError("The directory is no longer eligible for cleanup.")
        shutil.rmtree(current["path"])
        result = {"removed": current["bytes"]}
    else:
        result = {"audit": audit, "verify": verify, "preview": preview, "move": move, "repair": repair, "unused": unused}[ACTION]()
    print(json.dumps(result, ensure_ascii=True))
except (ValueError, OSError) as error:
    print(json.dumps({"error": str(error)}, ensure_ascii=True))
