"""Install pinned upstream engine assets into the local CHESS LAB library."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest, sha1
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from zipfile import ZipFile

PROJECT = Path(__file__).resolve().parents[1]
CATALOG = json.loads((PROJECT / "src-tauri/engine-catalog.json").read_text(encoding="utf-8"))
ROOT = Path(sys.argv[1]).resolve()
ROOT.mkdir(parents=True, exist_ok=True)


def sha256(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def fetch(url, target, size, digest="", blob=""):
    if not url.startswith(("https://github.com/", "https://raw.githubusercontent.com/")):
        raise ValueError("Invalid pinned source")
    subprocess.run(["curl.exe", "--fail", "--silent", "--show-error", "--location", "--proto", "=https",
                    "--proto-redir", "=https", "--max-time", "110", "--output", str(target), url], check=True)
    if target.stat().st_size != size or digest and sha256(target) != digest:
        raise ValueError(f"Release asset size or SHA-256 mismatch: {url}")
    if blob and sha1(b"blob " + str(size).encode() + b"\0" + target.read_bytes()).hexdigest() != blob:
        raise ValueError(f"Pinned Git blob mismatch: {url}")


def destination(root, name):
    path = PurePosixPath(name.replace("\\", "/"))
    if path.is_absolute() or any(p in ("..", ".") or ":" in p for p in path.parts):
        raise ValueError(name)
    return root.joinpath(*path.parts)


def x64(path):
    try:
        with path.open("rb") as file:
            head = file.read(64)
            if not head.startswith(b"MZ") or len(head) != 64:
                return False
            file.seek(int.from_bytes(head[60:64], "little"))
            return file.read(6) in (b"PE\0\0\x64\x86", b"PE\0\0\x4c\x01")
    except OSError:
        return False


def install(row):
    final = ROOT / row["id"] / row["version"]
    entry = final / "entry.json"
    if entry.is_file():
        state = json.loads(entry.read_text(encoding="utf-8"))
        relative = state.get("relativeExe") or Path(state["exe"]).relative_to(final)
        return row["id"], str(final / relative)
    final.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".stage-") as temp:
        temp = Path(temp)
        payload = temp / "payload"
        payload.mkdir()
        if "files" in row:
            for asset in row["files"]:
                target = destination(payload, asset["path"])
                target.parent.mkdir(parents=True, exist_ok=True)
                fetch(asset["url"], target, asset["size"], blob=asset["gitBlob"])
            selected = destination(payload, row["exe"])
        else:
            name = row["url"].rsplit("/", 1)[-1]
            asset = temp / name
            fetch(row["url"], asset, row["downloadBytes"], row.get("sha256", ""))
            if name.endswith(".exe"):
                selected = payload / name
                asset.replace(selected)
            else:
                def extract(name, stream):
                    target = destination(payload, name)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with stream as src, target.open("wb") as out:
                        shutil.copyfileobj(src, out)
                total = 0
                if name.endswith(".zip"):
                    with ZipFile(asset) as package:
                        for info in package.infolist():
                            total += info.file_size
                            if total > 500_000_000: raise ValueError("Archive expands beyond limit")
                            if not info.is_dir(): extract(info.filename, package.open(info))
                elif name.endswith(".tar.bz2"):
                    with tarfile.open(asset, "r:bz2") as package:
                        for info in package:
                            total += info.size
                            if total > 500_000_000: raise ValueError("Archive expands beyond limit")
                            if info.isfile(): extract(info.name, package.extractfile(info))
                else:
                    raise ValueError("Archive format not supported")
                exe = [p for p in payload.rglob("*.exe") if x64(p) and not re.search("install|setup|tune|bench|client|test", p.name, re.I)]
                def rank(path):
                    stem = path.stem.lower()
                    return (int(row["id"] in stem), int("64" in stem), int("avx2" in stem),
                            int("bmi2" in stem), -int("512" in stem), -len(stem))
                if not exe: raise ValueError("No compatible Windows EXE in archive")
                selected = max(exe, key=rank)
        if not x64(selected):
            raise ValueError("Invalid Windows executable")
        files = [{"path": file.relative_to(payload).as_posix(), "bytes": file.stat().st_size, "sha256": sha256(file)}
                 for file in payload.rglob("*") if file.is_file()]
        result = {k: row[k] for k in ("id", "name", "version", "category", "license", "source")}
        result.update(adapter="uci", exe=str(final / selected.relative_to(payload)), relativeExe=selected.relative_to(payload).as_posix(), disabled=False,
                      bytes=sum(file["bytes"] for file in files), files=files)
        (payload / "entry.json").write_text(json.dumps(result), encoding="utf-8")
        payload.replace(final)
    return row["id"], result["exe"]


def main():
    wanted = set(sys.argv[2:])
    def key(row):
        return row["id"] + ("@" + row["version"] if row.get("previous") else "")
    if not wanted or any(target not in {key(row) for row in CATALOG} | {"all", "light"} for target in wanted):
        return 2
    selected = [row for row in CATALOG if key(row) in wanted or not row.get("previous")
                and ("all" in wanted or "light" in wanted and row["category"] in ("Lightweight", "Classic"))]
    def safely(row):
        try: return key(row), install(row)[1], None
        except Exception as error: return key(row), None, str(error)
    with ThreadPoolExecutor(max_workers=4) as pool:
        result = list(pool.map(safely, selected))
    print(json.dumps(result, ensure_ascii=True))
    return 1 if any(error for _, _, error in result) else 0


if __name__ == "__main__":
    raise SystemExit(main())
