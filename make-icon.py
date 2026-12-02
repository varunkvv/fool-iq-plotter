#!/usr/bin/env python3
"""Generate icon128.png for the Fool IQ Plotter extension.

Pure standard library — no Pillow needed. (The repo already contains a
ready-made icon128.png; this script documents how it is drawn and can
regenerate it.) Draws at 4x and downsamples by keeping the max-coverage
sample for a simple anti-aliased result.

Run:  python3 make-icon.py
"""
import struct
import zlib

S = 4            # supersampling factor
SIZE = 128
W = SIZE * S

INDIGO = (84, 87, 214)
WHITE = (255, 255, 255)


def inside_rounded(x, y):
    """Point (in supersampled px) inside the rounded square?"""
    m = 16 * S           # margin
    r = 28 * S           # corner radius
    if x < m or y < m or x >= W - m or y >= W - m:
        return False
    cx = min(max(x, m + r), W - m - r)
    cy = min(max(y, m + r), W - m - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    t = 0 if L2 == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2))
    qx, qy = ax + t * dx, ay + t * dy
    return ((px - qx) ** 2 + (py - qy) ** 2) ** 0.5


PTS = [(28, 86), (50, 60), (68, 72), (100, 38)]


def on_chart(x, y):
    """Point (in final-image px) on the white polyline or its dots?"""
    pts = [(px * S, py * S) for (px, py) in PTS]
    for i in range(len(pts) - 1):
        if seg_dist(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= 5.5 * S:
            return True
    for (cx, cy) in pts:
        if (x - cx) ** 2 + (y - cy) ** 2 <= (8 * S) ** 2:
            return True
    return False


def render():
    """Returns rows of (r, g, b, a) at final resolution."""
    rows = []
    for fy in range(SIZE):
        row = []
        for fx in range(SIZE):
            cov_in = cov_chart = 0
            for sy in range(S):
                for sx in range(S):
                    x = fx * S + sx
                    y = fy * S + sy
                    if inside_rounded(x, y):
                        cov_in += 1
                        if on_chart(x, y):
                            cov_chart += 1
            n = S * S
            if cov_in == 0:
                row.append((0, 0, 0, 0))
            elif cov_chart > 0:
                a = 255 * cov_in // n
                mix = cov_chart / cov_in
                r = int(INDIGO[0] * (1 - mix) + WHITE[0] * mix)
                g = int(INDIGO[1] * (1 - mix) + WHITE[1] * mix)
                b = int(INDIGO[2] * (1 - mix) + WHITE[2] * mix)
                row.append((r, g, b, a))
            else:
                row.append((INDIGO[0], INDIGO[1], INDIGO[2], 255 * cov_in // n))
        rows.append(row)
    return rows


def write_png(rows, path):
    raw = bytearray()
    for row in rows:
        raw.append(0)  # filter: none
        for (r, g, b, a) in row:
            raw += bytes((r, g, b, a))

    def chunk(typ, data):
        c = struct.pack(">I", len(data)) + typ + data
        return c + struct.pack(">I", zlib.crc32(typ + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)
    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) +
           chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(png)


if __name__ == "__main__":
    write_png(render(), "icon128.png")
    print("wrote icon128.png")
