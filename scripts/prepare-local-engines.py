"""Verify upstream digests and prepare optional engines for local development."""

from hashlib import file_digest
import json
from pathlib import Path, PurePosixPath
import shutil
import sysconfig
from urllib.request import Request, urlopen
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "engine-downloads"
WORK = ROOT / ".downloads" / "engine-hub"
WORK.mkdir(parents=True, exist_ok=True)
ASSETS = [
    ("plenty", "PlentyChess 8.0", "PlentyChess-8.0.0-windows-avx2.exe", "64a3b305da9c17eab8d628f699d41149e0013ffd6d4cc10cceb5808d98a292e2", "", None),
    ("berserk", "Berserk 14", "berserk-14-avx2-pext.exe", "0a4f120db51b8416bc200d510fb355448406a9bd073f064adf7d2671cbbc36f2", "", None),
    ("rodent", "Rodent V 1.2", "release-1-2.zip", "81c46c45d3f26393b375f6be03d60f4207bb79f4f924156e53fee6ac75a7be6d", "release-1-2/rodent_v_1.2.exe", None),
    ("leela", "Leela Chess Zero 0.32.1", "lc0-v0.32.1-windows-gpu-nvidia-cuda12.zip", "8d0ce17676eb15e303bea9e790742d31c94ce5d24107f6187adc58e820f6d2f7", "lc0.exe", None),
    ("reckless", "Reckless 0.9.0", "reckless-windows-avx2.exe", "b74ead5648cfa7a7a9f51d04566cf00f56dcf90dacd1252990906223bf1891b8", "", "https://github.com/codedeliveryservice/Reckless/releases/download/v0.9.0/reckless-windows-avx2.exe"),
]


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def download(path, url, expected):
    partial = path.with_suffix(".download")
    with urlopen(Request(url, headers={"User-Agent": "CHESS-LAB"}), timeout=30) as src, partial.open("wb") as dest:
        shutil.copyfileobj(src, dest)
    if digest(partial) != expected:
        raise ValueError(f"Invalid release digest: {path.name}")
    partial.replace(path)


def unpack(path, target):
    with ZipFile(path) as archive:
        for item in archive.infolist():
            relative = PurePosixPath(item.filename)
            if relative.is_absolute() or any(p in ("..", ".") or ":" in p or "\\" in p for p in relative.parts):
                raise ValueError(item.filename)
            if item.is_dir():
                continue
            if item.filename.lower().endswith(".exe") and (
                "testers" in item.filename.lower() or "training-client" in item.filename.lower()
            ):
                continue
            dest = target.joinpath(*relative.parts)
            dest.parent.mkdir(parents=True, exist_ok=True)
            if not dest.exists() or dest.stat().st_size != item.file_size:
                with archive.open(item) as src, dest.open("wb") as out:
                    shutil.copyfileobj(src, out)


def is_x64(path):
    with path.open("rb") as f:
        header = f.read(64)
        if len(header) != 64 or header[:2] != b"MZ":
            return False
        f.seek(int.from_bytes(header[60:64], "little"))
        return f.read(6) == b"PE\0\0\x64\x86"


records = []
for key, name, filename, expected, entry, url in ASSETS:
    asset = SOURCE / filename
    if not asset.is_file() and url:
        asset = WORK / filename
        if not asset.is_file():
            download(asset, url, expected)
    if not asset.is_file():
        print(f"Missing optional asset: {filename}")
        continue
    if digest(asset) != expected:
        print(f"Digest mismatch, skipped: {filename}")
        continue
    if entry:
        target = WORK / key
        unpack(asset, target)
        executable = target / entry
    else:
        executable = asset
    if not is_x64(executable):
        print(f"Unexpected executable architecture: {filename}")
        continue
    row = dict(id=key, name=name, exe=str(executable), adapter="leela" if key == "leela" else "uci")
    if key == "leela":
        row["weights"] = str(executable.parent / "791556.pb.gz")
    records.append(row)
    print(f"{key}: SHA-256 and PE x64 verified")

maia = SOURCE / "maia3"
for candidate in [maia / ".venv" / "Scripts" / "maia3-uci.exe",
                  WORK / "maia3-venv" / "Scripts" / "maia3-uci.exe",
                  Path(sysconfig.get_path("scripts")) / "maia3-uci.exe"]:
    if not candidate.is_file():
        continue
    checkpoint = WORK / "maia3" / "maia3-5m.pt"
    expected = "ba14208b2992d85502f5fb501934abf6aaaeb355e9f3fdf90e326911f562524f"
    checkpoint.parent.mkdir(exist_ok=True)
    if not checkpoint.is_file():
        download(checkpoint, "https://huggingface.co/UofTCSSLab/Maia3-5M/resolve/b6559de2398d7140b985f28fd2c19fb5e47ddabe/maia3-5m.pt", expected)
    if digest(checkpoint) == expected and is_x64(candidate):
        records.append(dict(id="maia3", name="Maia-3", exe=str(candidate), adapter="maia3", weights=str(checkpoint)))
        print("maia3: checkpoint SHA-256 and launcher PE x64 verified")
        break
(WORK / "library.json").write_text(json.dumps(records, indent=2), encoding="utf-8")
