"""Package the already built Windows executable, engines and source distribution."""
from hashlib import file_digest
from pathlib import Path
import json
import shutil
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

root = Path(__file__).resolve().parents[1]
downloads = root / ".downloads"
release = root / "release"
artifacts = root / "src-tauri/target/x86_64-pc-windows-msvc/release"
resources = root / "src-tauri/resources"
release.mkdir(exist_ok=True)
version = json.loads((root / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))["version"]
setup = release / f"CHESS-LAB-{version}-Windows-x64-setup.exe"
shutil.copy2(artifacts / f"bundle/nsis/CHESS LAB_{version}_x64-setup.exe", setup)

portable = release / f"CHESS-LAB-{version}-Windows-x64-portable.zip"
with ZipFile(portable, "w", ZIP_DEFLATED, compresslevel=4) as out:
    out.write(artifacts / "chess-lab.exe", "CHESS LAB.exe")
    out.writestr("portable.flag", "")
    for path in sorted(resources.rglob("*")):
        if path.is_file():
            out.write(path, "resources/" + path.relative_to(resources).as_posix())
    out.write(root / "README.md", "README.md")

source = release / f"CHESS-LAB-{version}-engine-sources.zip"
with ZipFile(source, "w", ZIP_DEFLATED, compresslevel=4) as out:
    with ZipFile(downloads / "stockfish.zip") as stockfish:
        for item in stockfish.infolist():
            if not item.is_dir() and not item.filename.endswith(".exe"):
                out.writestr(item.filename, stockfish.read(item))
    nnue = downloads / "nn-1a298aa575a0.nnue"
    with nnue.open("rb") as net:
        assert file_digest(net, "sha256").hexdigest().startswith("1a298aa575a0")
    out.write(nnue, "stockfish/src/" + nnue.name)
    for name in ("lc0", "maia"):
        out.write(downloads / f"{name}-source.zip", f"{name}-source.zip", compress_type=ZIP_STORED)
    out.write(root / "THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md")

sums = []
for file in (setup, portable, source):
    with file.open("rb") as stream:
        sums.append(file_digest(stream, "sha256").hexdigest() + "  " + file.name)
    print(file.name, file.stat().st_size, "bytes")
(release / f"SHA256SUMS-{version}.txt").write_text("\n".join(sums) + "\n", encoding="ascii")
