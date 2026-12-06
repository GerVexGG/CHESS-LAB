"""Draw the CHESS LAB Windows icon using only Python's standard library."""
from pathlib import Path
import struct
import zlib

root = Path(__file__).resolve().parents[1]
outline = [(70, 183), (85, 164), (91, 134), (75, 141), (59, 120),
           (105, 69), (105, 45), (127, 61), (154, 67), (182, 93),
           (192, 126), (189, 183)]

def inside(x, y):
    crossed = False
    for a, b in zip(outline, outline[1:] + outline[:1]):
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            crossed = not crossed
    return crossed

def pixel(x, y):
    dx = max(0, 37 - x, x - 218)
    dy = max(0, 37 - y, y - 218)
    if dx * dx + dy * dy > 37 * 37:
        return bytes(4)
    base = (32, 51, 46, 255)
    if (x - 122) ** 2 + (y - 93) ** 2 < 7 ** 2:
        return bytes(base)
    if inside(x, y) or (62 < x < 196 and 192 < y < 207):
        return bytes((209, 248, 132, 255))
    return bytes(base)

def chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

rows = b"".join(b"\0" + b"".join(pixel(x, y) for x in range(256)) for y in range(256))
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 256, 256, 8, 6, 0, 0, 0))
png += chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")
out = root / "src-tauri" / "icons"
out.mkdir(exist_ok=True)
(out / "icon.ico").write_bytes(struct.pack("<HHHBBBBHHII", 0, 1, 1, 0, 0, 0, 0, 1, 32, len(png), 22) + png)
(root / "public" / "mark.png").write_bytes(png)
