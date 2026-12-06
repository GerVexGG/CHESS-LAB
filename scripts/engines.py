"""Assemble the verified Windows UCI resources from official release ZIPs."""
import hashlib
from pathlib import Path
import shutil
import zipfile

downloads = Path(".downloads")
output = Path("src-tauri/resources/engines")
expected = {
    "stockfish": "3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7",
    "lc0": "b2caa8443f0e0cb15cf76c335c53985f2973cd6438e77d3e2366cd21d2effa38",
}
for name, digest in expected.items():
    with (downloads / f"{name}.zip").open("rb") as source:
        assert hashlib.file_digest(source, "sha256").hexdigest() == digest

stockfish = output / "stockfish"
stockfish.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(downloads / "stockfish.zip") as archive:
    for source, target in [
        ("stockfish-windows-x86-64-universal.exe", "stockfish.exe"),
        ("Copying.txt", "COPYING"),
        ("AUTHORS", "AUTHORS"),
    ]:
        with archive.open("stockfish/" + source) as file, (stockfish / target).open("wb") as destination:
            shutil.copyfileobj(file, destination)

maia = output / "maia"
maia.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(downloads / "lc0.zip") as archive:
    for file in archive.namelist():
        if not file.endswith(".pb.gz"):
            archive.extract(file, maia)
for rating in (1100, 1300, 1500, 1700, 1900):
    file = f"maia-{rating}.pb.gz"
    if (downloads / file).is_file():
        shutil.copy2(downloads / file, maia / file)
