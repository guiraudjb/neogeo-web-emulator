#!/usr/bin/env python3
"""
Convert a Neo Geo cartridge ROM directory or .zip archive (ngdevkit / MAME layout)
into a single-file TerraOnion .neo cartridge image compatible with Geolith.

SPDX-License-Identifier: BSD-3-Clause
"""

import argparse
import os
import re
import struct
import sys
import zipfile
from pathlib import Path


def read_sources(input_path: Path) -> dict[str, bytes]:
    files: dict[str, bytes] = {}
    if input_path.is_dir():
        for entry in sorted(input_path.iterdir()):
            if entry.is_file():
                files[entry.name.lower()] = entry.read_bytes()
    elif zipfile.is_zipfile(input_path):
        with zipfile.ZipFile(input_path, "r") as zf:
            for info in zf.infolist():
                if not info.is_dir():
                    name = os.path.basename(info.filename).lower()
                    files[name] = zf.read(info)
    else:
        raise SystemExit(f"Unsupported input: {input_path}")
    return files


def pick_matching(files: dict[str, bytes], pattern: str) -> list[tuple[str, bytes]]:
    rx = re.compile(pattern)
    matched = [(k, v) for k, v in files.items() if rx.search(k)]
    matched.sort(key=lambda item: item[0])
    return matched


def interleave_c_pair(c_odd: bytes, c_even: bytes) -> bytes:
    """Interleave odd (C1/C3/...) and even (C2/C4/...) sprite ROMs byte-by-byte."""
    size = max(len(c_odd), len(c_even))
    if len(c_odd) < size:
        c_odd = c_odd + b"\x00" * (size - len(c_odd))
    if len(c_even) < size:
        c_even = c_even + b"\x00" * (size - len(c_even))
    out = bytearray(size * 2)
    out[0::2] = c_odd
    out[1::2] = c_even
    return bytes(out)


def build_neo(
    files: dict[str, bytes],
    name: str,
    manufacturer: str = "Homebrew",
    year: int = 2026,
    ngh: int = 0x0999,
) -> bytes:
    # Program ROMs (p1, p2, ...)
    p_roms = pick_matching(files, r"(^|[-_.])p\d+(\.p\d+|\.rom|\.bin)?$|\.p\d+$")
    if not p_roms:
        raise SystemExit(f"No P-ROM found in input files: {sorted(files.keys())}")
    p_data = b"".join(data for _, data in p_roms)

    # Fix layer ROMs (s1, ...)
    s_roms = pick_matching(files, r"(^|[-_.])s\d+(\.s\d+|\.rom|\.bin)?$|\.s\d+$")
    s_data = b"".join(data for _, data in s_roms) if s_roms else b"\x00" * 131072

    # Z80 Sound driver ROM (m1, ...)
    m_roms = pick_matching(files, r"(^|[-_.])m\d+(\.m\d+|\.rom|\.bin)?$|\.m\d+$")
    m_data = b"".join(data for _, data in m_roms) if m_roms else b"\x00" * 131072

    # ADPCM Voice ROMs (v1, v2, ...)
    v_roms = pick_matching(files, r"(^|[-_.])v\d+(\.v\d+|\.rom|\.bin)?$|\.v\d+$")
    v1_data = b"".join(data for _, data in v_roms) if v_roms else b"\x00" * 65536
    v2_data = b""

    # Sprite C ROMs (c1+c2, c3+c4, ...)
    c_roms = pick_matching(files, r"(^|[-_.])c\d+(\.c\d+|\.rom|\.bin)?$|\.c\d+$")
    c_chunks: list[bytes] = []
    if c_roms:
        if len(c_roms) % 2 != 0:
            raise SystemExit(f"Odd number of C-ROM files found: {[n for n, _ in c_roms]}")
        for idx in range(0, len(c_roms), 2):
            c_chunks.append(interleave_c_pair(c_roms[idx][1], c_roms[idx + 1][1]))
        c_data = b"".join(c_chunks)
    else:
        c_data = b"\x00" * 131072

    # Construct 4096-byte TerraOnion .neo header
    header = bytearray(4096)
    header[0:4] = b"NEO\x01"
    struct.pack_into(
        "<IIIIIIIIII",
        header,
        4,
        len(p_data),
        len(s_data),
        len(m_data),
        len(v1_data),
        len(v2_data),
        len(c_data),
        year,
        0,  # genre
        0,  # screenshot
        ngh,
    )
    name_bytes = name.encode("latin-1", errors="replace")[:32]
    manu_bytes = manufacturer.encode("latin-1", errors="replace")[:16]
    header[44 : 44 + len(name_bytes)] = name_bytes
    header[77 : 77 + len(manu_bytes)] = manu_bytes

    return bytes(header) + p_data + s_data + m_data + v1_data + v2_data + c_data


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert Neo Geo ROM dir/zip to .neo")
    parser.add_argument("input", type=Path, help="Input directory or .zip archive")
    parser.add_argument("-o", "--output", type=Path, required=True, help="Output .neo file")
    parser.add_argument("--name", default="Neo Geo Homebrew", help="Game title (max 32 chars)")
    parser.add_argument("--manu", default="ngdevkit", help="Manufacturer (max 16 chars)")
    parser.add_argument("--year", type=int, default=2026, help="Release year")
    parser.add_argument("--ngh", type=lambda v: int(v, 0), default=0x0999, help="NGH id")
    args = parser.parse_args()

    files = read_sources(args.input)
    neo_bytes = build_neo(files, args.name, args.manu, args.year, args.ngh)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(neo_bytes)
    print(f"Wrote {args.output} ({len(neo_bytes)} bytes) — {args.name}")


if __name__ == "__main__":
    main()
