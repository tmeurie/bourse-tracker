"""Icône Windows (.ico) du logo « Consensus », dessinée en Python pur (sans Pillow).

Le logo : carré arrondi vert menthe, trois traits (les sources) qui convergent vers
un point laiton (la médiane). Chaque taille est rastérisée avec suréchantillonnage
puis encodée en PNG, et les PNG sont regroupés dans un conteneur ICO.
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

MINT = (0x7C, 0xC4, 0xA4)
NIGHT = (0x0C, 0x17, 0x14)
BRASS = (0xD9, 0xA4, 0x41)
SIZES = (16, 24, 32, 48, 64, 256)


def _seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def _rounded_inside(x, y, size, r):
    cx = min(max(x, r), size - r)
    cy = min(max(y, r), size - r)
    return math.hypot(x - cx, y - cy) <= r


def _sample(x, y):
    """Couleur et opacité du logo au point (x, y) d'un repère 48 × 48."""
    if not _rounded_inside(x, y, 48, 11):
        return None
    if math.hypot(x - 25, y - 24) <= 4.5:
        return BRASS
    if math.hypot(x - 25, y - 24) <= 6.5:
        return NIGHT
    for ax, ay in ((11, 14), (11, 24), (11, 34)):
        if _seg_dist(x, y, ax, ay, 25, 24) <= 1.7:
            return NIGHT
    if _seg_dist(x, y, 25, 24, 37, 24) <= 1.7:
        return NIGHT
    return MINT


def render_rgba(size: int, ss: int = 4) -> bytes:
    """Pixels RGBA du logo à la taille demandée (anticrénelage par suréchantillonnage ss × ss)."""
    out = bytearray()
    scale = 48 / size
    for py in range(size):
        for px in range(size):
            r = g = b = a = 0
            for sy in range(ss):
                for sx in range(ss):
                    c = _sample((px + (sx + 0.5) / ss) * scale, (py + (sy + 0.5) / ss) * scale)
                    if c:
                        r, g, b, a = r + c[0], g + c[1], b + c[2], a + 1
            n = ss * ss
            out += bytes((r // a, g // a, b // a, 255 * a // n) if a else (0, 0, 0, 0))
    return bytes(out)


def png_bytes(size: int, rgba: bytes) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + rgba[y * size * 4:(y + 1) * size * 4] for y in range(size))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def ico_bytes(sizes=SIZES) -> bytes:
    images = [png_bytes(s, render_rgba(s)) for s in sizes]
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = 6 + 16 * len(images)
    entries = b""
    for s, img in zip(sizes, images):
        dim = 0 if s >= 256 else s  # 0 signifie 256 dans le format ICO
        entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(img), offset)
        offset += len(img)
    return header + entries + b"".join(images)


def write_icon(path: str | Path) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(ico_bytes())
    return path


if __name__ == "__main__":
    print(write_icon(Path(__file__).parent / "templates" / "bourse-tracker.ico"))
