"""Package the PNG renders of the studio mark as a Windows ICO."""
from pathlib import Path
import struct
folder = Path(__file__).resolve().parents[1] / "src-tauri/icons"
sizes = (16, 24, 32, 48, 64, 128, 256)
offset = 6 + 16 * len(sizes)
directory, images = [], []
for size in sizes:
    png = (folder / f"{size}.png").read_bytes()
    directory.append(struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(png), offset))
    images.append(png)
    offset += len(png)
(folder / "icon.ico").write_bytes(struct.pack("<HHH", 0, 1, len(sizes)) + b"".join(directory + images))
