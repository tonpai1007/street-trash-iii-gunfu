"""
Turn raw AI-generated isometric sprite strips into game-ready iso sheets.

Input:  one horizontal 4-frame strip per character (SE, SW, NW, NE order),
        on a flat magenta background (or transparent),  e.g. iso_raw_operator.png
Output: public/sprites/iso/<name>.png  - transparent, uniform frame size,
        feet baseline-aligned, frame height matched to the sheet it replaces
        (so in-game proportions do not change).

Usage:
    python scripts/process_iso_sheets.py [--raw-dir DIR] [--out-dir DIR]

Default raw dir is <TEMP>/opencode (where the image tool saves jobs).
See scripts/iso_art_prompts.md for generation status and prompts.
"""

from __future__ import annotations

import argparse
import glob
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = ["operator", "walker", "sprinter", "bruiser", "lunger", "volatile", "boss"]
PAD_X, PAD_TOP, PAD_BOTTOM = 6, 4, 3


def find_raw(raw_dir: str, name: str) -> str | None:
    for pattern in (f"iso_raw_{name}.*", f"{name}.*"):
        hits = [p for p in glob.glob(os.path.join(raw_dir, pattern))
                if p.lower().endswith((".png", ".jpg", ".jpeg", ".webp"))]
        if hits:
            return sorted(hits)[0]
    return None


def key_background(img: Image.Image) -> np.ndarray:
    """RGBA array with the flat background keyed out to transparent."""
    arr = np.array(img.convert("RGBA")).astype(np.float64)
    h, w = arr.shape[:2]
    corners = np.array([arr[0, 0, :3], arr[0, -1, :3], arr[-1, 0, :3], arr[-1, -1, :3]])
    corner_alpha = np.array([arr[0, 0, 3], arr[0, -1, 3], arr[-1, 0, 3], arr[-1, -1, 3]])
    if (corner_alpha < 10).sum() >= 3:
        return arr  # already transparent background

    bg = np.median(corners, axis=0)
    dist = np.sqrt(((arr[:, :, :3] - bg) ** 2).sum(axis=2))
    alpha = np.clip((dist - 48.0) / 48.0, 0.0, 1.0) * 255.0
    # Hard-remove magenta fringe leftovers (models rarely key it perfectly).
    r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
    magenta = (r > 200) & (g < 90) & (b > 200)
    alpha[magenta] = 0
    arr[:, :, 3] = np.minimum(arr[:, :, 3], alpha)
    return arr


def bbox(alpha: np.ndarray):
    ys, xs = np.where(alpha)
    if len(xs) == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def build_sheet(raw_path: str, target_frame_h: int | None) -> Image.Image:
    arr = key_background(Image.open(raw_path))
    h, w = arr.shape[:2]
    frame_w = w // 4
    if frame_w <= 0:
        raise ValueError(f"{raw_path}: width {w} too small for 4 frames")

    crops = []
    for i in range(4):
        frame = arr[:, i * frame_w:(i + 1) * frame_w if i < 3 else w]
        box = bbox(frame[:, :, 3] > 12)
        if box is None:
            raise ValueError(f"{raw_path}: frame {i + 1} has no opaque pixels")
        x0, y0, x1, y1 = box
        crops.append(frame[y0:y1, x0:x1])

    fw = max(c.shape[1] for c in crops) + PAD_X * 2
    fh = max(c.shape[0] for c in crops) + PAD_TOP + PAD_BOTTOM
    sheet = Image.new("RGBA", (fw * 4, fh), (0, 0, 0, 0))
    for i, crop in enumerate(crops):
        crop_img = Image.fromarray(crop.astype(np.uint8))
        dx = i * fw + PAD_X + (fw - PAD_X * 2 - crop_img.width) // 2
        dy = PAD_TOP + (fh - PAD_TOP - PAD_BOTTOM - crop_img.height)
        sheet.alpha_composite(crop_img, (dx, dy))

    if target_frame_h and target_frame_h != fh:
        scale = target_frame_h / fh
        new_w = max(4, round(fw * scale)) * 4
        filt = Image.LANCZOS if scale < 1.0 else Image.NEAREST
        sheet = sheet.resize((new_w, target_frame_h), filt)
        a = np.array(sheet)
        a[:, :, 3] = np.where(a[:, :, 3] < 16, 0, a[:, :, 3])
        sheet = Image.fromarray(a)
    return sheet


def main() -> int:
    default_raw = os.path.join(os.environ.get("TEMP", "/tmp"), "opencode")
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--raw-dir", default=default_raw)
    ap.add_argument("--out-dir", default=os.path.join(ROOT, "public", "sprites", "iso"))
    args = ap.parse_args()

    failed = False
    for name in NAMES:
        raw = find_raw(args.raw_dir, name)
        if not raw:
            print(f"MISSING {name}: no iso_raw_{name}.* in {args.raw_dir}")
            failed = True
            continue
        existing = os.path.join(args.out_dir, f"{name}.png")
        target_h = None
        if os.path.exists(existing):
            with Image.open(existing) as cur:
                target_h = cur.height
        try:
            sheet = build_sheet(raw, target_h)
        except Exception as exc:  # noqa: BLE001 - report per-character and continue
            print(f"ERROR {name}: {exc}")
            failed = True
            continue
        os.makedirs(args.out_dir, exist_ok=True)
        out = os.path.join(args.out_dir, f"{name}.png")
        sheet.save(out)
        print(f"{name:9s} {os.path.basename(raw)} -> {out}  sheet={sheet.width}x{sheet.height}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
