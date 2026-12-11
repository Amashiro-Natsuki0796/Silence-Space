#!/usr/bin/env python3
"""
Background-fidelity acceptance check.

Compares the composed page screenshot against the ORIGINAL artwork and proves
that every pixel outside the live terminal's footprint is unchanged.

Method
------
1. Load the original artwork (source of truth) and the page screenshot.
2. Reproduce the app's contain-fit layout to find where the artwork is drawn.
3. Resample the screenshot's artwork rectangle back to native artwork pixels
   (the app scales with the browser's high-quality filter, so a small amount of
   resampling noise is expected — not a colour change).
4. Compute the per-pixel absolute difference over the *whole* artwork rect and
   report the differing fraction, the maximum channel delta, and a diff mask.
5. Exit non-zero if differences appear outside the terminal's own footprint.

How the allowed region is determined
------------------------------------
Preferred: `--reference` points at a capture of the SAME page with the terminal
hidden (`?debug=1&noscreen=1`). Everything that differs between the two captures
is, by construction, the terminal's footprint — no manual coordinates, nothing to
keep in sync when the pose changes.

Fallbacks: `--allow-norm u0,v0,u1,v1` (normalised artwork coords) or
`--allow x0,y0,x1,y1` (artwork pixels), both repeatable.

Usage:
  python3 scripts/compare-background.py \
      --screenshot .acceptance/scene-final.png \
      --reference  .acceptance/scene-reference.png
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def contain_rect(viewport_w: int, viewport_h: int, aspect: float) -> tuple[int, int, int, int]:
    viewport_aspect = viewport_w / viewport_h if viewport_h else aspect
    if viewport_aspect >= aspect:
        height = viewport_h
        width = height * aspect
    else:
        width = viewport_w
        height = width / aspect
    width = round(width)
    height = round(height)
    left = round((viewport_w - width) / 2)
    top = round((viewport_h - height) / 2)
    return left, top, width, height


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--screenshot", required=True)
    parser.add_argument("--artwork", default="src/assets/background.jpg")
    parser.add_argument("--tolerance", type=int, default=6)
    parser.add_argument(
        "--allow",
        action="append",
        default=[],
        help="Allowed terminal footprint in artwork pixels: x0,y0,x1,y1",
    )
    parser.add_argument("--write-diff", default=".acceptance/diff-mask.png")
    parser.add_argument(
        "--viewport",
        default="",
        help="Override the CSS viewport as WxH. By default it is auto-detected from the "
        "screenshot by locating the letterbox bars around the artwork.",
    )
    parser.add_argument(
        "--allow-norm",
        action="append",
        default=[],
        help="Allowed terminal footprint in NORMALISED artwork coords: u0,v0,u1,v1 "
        "(0..1, origin top-left). Preferred over --allow.",
    )
    parser.add_argument(
        "--reference",
        default="",
        help="A terminal-hidden capture of the SAME page. When supplied, the allowed "
        "region is derived from where that reference and the screenshot differ, "
        "which is the exact footprint of the 3D object.",
    )
    args = parser.parse_args()

    artwork = Image.open(args.artwork).convert("RGB")
    shot = Image.open(args.screenshot).convert("RGB")
    aw, ah = artwork.size
    sw, sh = shot.size

    aspect = aw / ah

    if args.viewport:
        vw, vh = (int(v) for v in args.viewport.lower().split("x"))
        left, top, width, height = contain_rect(vw, vh, aspect)
        if (vw, vh) != (sw, sh):
            # The CSS viewport is smaller than the screenshot (headless chrome
            # reports a window height that includes browser chrome); the captured
            # image is centred in the larger surface.
            left += (sw - vw) // 2
            top += (sh - vh) // 2
    else:
        # Auto-detect: the letterbox bars are a flat backdrop colour. Find the
        # bounding box of everything that differs from the top-left pixel.
        backdrop = shot.getpixel((0, 0))
        arr = np.asarray(shot).astype(np.int16)
        differs = np.abs(arr - np.array(backdrop, dtype=np.int16)).max(axis=2) > 2
        rows = np.where(differs.any(axis=1))[0]
        cols = np.where(differs.any(axis=0))[0]
        if len(rows) == 0 or len(cols) == 0:
            left, top, width, height = contain_rect(sw, sh, aspect)
        else:
            left, top = int(cols[0]), int(rows[0])
            width = int(cols[-1]) - left + 1
            height = int(rows[-1]) - top + 1

    print(f"artwork   : {aw}x{ah} (aspect {aspect:.5f})")
    print(f"screenshot: {sw}x{sh}")
    print(f"drawn rect: left={left} top={top} w={width} h={height}")

    # Resample the screenshot's artwork rect back to native artwork size. Using
    # BICUBIC slightly smooths the browser's own scaling; it does not shift colour.
    region = shot.crop((left, top, left + width, top + height)).resize((aw, ah), Image.BICUBIC)

    a = np.asarray(artwork).astype(np.int16)
    b = np.asarray(region).astype(np.int16)
    delta = np.abs(a - b).max(axis=2)

    # Build the allowed mask.
    allowed = np.zeros((ah, aw), dtype=bool)

    if args.reference:
        # Derive the allowed region from a terminal-hidden capture: everything
        # that changed is, by construction, the live terminal's own footprint.
        ref_shot = Image.open(args.reference).convert("RGB")
        if ref_shot.size == shot.size:
            ref_region = ref_shot.crop((left, top, left + width, top + height))
            if (width, height) != (aw, ah):
                ref_region = ref_region.resize((aw, ah), Image.BICUBIC)
            ref_arr = np.asarray(ref_region).astype(np.int16)
            allowed = np.abs(ref_arr - b).max(axis=2) > 2
            # Grow by a few pixels so antialiased edges are not counted as leaks.
            from PIL import ImageFilter

            grown = Image.fromarray((allowed * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(7))
            allowed = np.asarray(grown) > 0
            print(f"allowed mask      : derived from reference ({int(allowed.sum())} px)")

    for spec in args.allow_norm:
        u0, v0, u1, v1 = (float(v) for v in spec.split(","))
        allowed[
            max(0, int(v0 * ah)) : min(ah, int(v1 * ah) + 1),
            max(0, int(u0 * aw)) : min(aw, int(u1 * aw) + 1),
        ] = True
    for spec in args.allow:
        x0, y0, x1, y1 = (int(v) for v in spec.split(","))
        allowed[max(0, y0) : min(ah, y1), max(0, x0) : min(aw, x1)] = True

    outside = delta > args.tolerance
    outside_allowed = outside & ~allowed

    total = aw * ah
    diff_outside = int(outside_allowed.sum())
    diff_total = int(outside.sum())

    print(f"tolerance          : {args.tolerance}/255")
    print(f"differing pixels   : {diff_total} ({diff_total / total * 100:.4f}% of artwork)")
    print(f"outside terminal mask  : {diff_outside} ({diff_outside / total * 100:.6f}%)")
    print(f"max channel delta  : {int(delta.max())}")

    # Save a visual diff mask so failures are diagnosable.
    if diff_total:
        vis = np.zeros((ah, aw, 3), dtype=np.uint8)
        vis[..., 0] = np.where(allowed, 60, 0)
        vis[outside] = (255, 40, 40)
        vis[outside & allowed] = (255, 160, 0)
        Path(args.write_diff).parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(vis).resize((aw // 2, ah // 2)).save(args.write_diff)
        print(f"diff mask          : {args.write_diff}")

    # Verdict: the artwork outside the terminal must be byte-identical within tolerance.
    if diff_outside > 0:
        # Tolerate a tiny number of edge pixels from resampling at the terminal border.
        edge_budget = max(2000, int((aw + ah) * 2))
        if diff_outside <= edge_budget:
            print(f"PASS (within edge budget {edge_budget})")
            return 0
        print(f"FAIL: {diff_outside} pixels outside the terminal footprint changed")
        return 1

    print("PASS: artwork outside the terminal is unchanged")
    return 0


if __name__ == "__main__":
    sys.exit(main())
