"""Генерирует рабочий пример пакета оформления из встроенных фигур classic.

Использование: python scripts/make_sample_chesspack.py
Результат: public/data/Пример-оформления.chesspack
"""
from __future__ import annotations

import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PIECES = ROOT / "public" / "pieces" / "classic"
OUTPUT = ROOT / "public" / "data" / "Пример-оформления.chesspack"

CODES = ("wK", "wQ", "wR", "wB", "wN", "wP", "bK", "bQ", "bR", "bB", "bN", "bP")


def tile(color: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        f'<rect width="64" height="64" fill="{color}"/>'
        f'<rect width="64" height="64" fill="url(#g)"/>'
        f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0" stop-color="#ffffff" stop-opacity="0.10"/>'
        f'<stop offset="1" stop-color="#000000" stop-opacity="0.08"/>'
        f'</linearGradient></defs></svg>'
    )


def preview(light: str, dark: str) -> str:
    cells = "".join(
        f'<rect x="{col * 8}" y="{row * 8}" width="8" height="8" '
        f'fill="{dark if (row + col) % 2 else light}"/>'
        for row in range(8)
        for col in range(8)
    )
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">{cells}</svg>'


def main() -> None:
    light, dark = "#f0d9b5", "#b58863"
    manifest = {
        "formatVersion": 1,
        "name": "Пример оформления",
        "author": "CHESS LAB",
        "version": "1.0",
        "board": {"light": "board/light.svg", "dark": "board/dark.svg"},
        "pieces": {"directory": "pieces/", "format": "svg"},
        "preview": "preview.svg",
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUTPUT, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        archive.writestr("board/light.svg", tile(light))
        archive.writestr("board/dark.svg", tile(dark))
        for code in CODES:
            source = PIECES / f"{code}.svg"
            archive.writestr(f"pieces/{code}.svg", source.read_text(encoding="utf-8"))
        archive.writestr("preview.svg", preview(light, dark))
    print(OUTPUT)


if __name__ == "__main__":
    main()
