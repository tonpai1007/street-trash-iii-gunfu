"""
Generate 4-direction isometric character sheets from the side-view sprite art.

The source art (public/sprites/player, public/sprites/enemies) is drawn in side
profile. In a true isometric camera the same character should turn with the
ground direction, so each frame is built by:

  - mirroring when the character faces left on screen,
  - narrowing the silhouette when it faces toward/away from the camera
    (profile is widest, front/back are compressed around the body axis),
  - a bottom-anchored lean shear along the facing direction,
  - baked key-light shading (front frames lit, back frames darkened).

Frames are ordered SE, SW, NW, NE - the same order the renderer's
frameIndexForAngle() expects for a 4-frame sheet.

Usage: python scripts/gen_iso_sprites.py
Output: public/sprites/iso/<name>.png (4-frame horizontal strip)
"""

from __future__ import annotations

import os

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "public", "sprites")
OUT = os.path.join(SRC, "iso")

# name -> (source path, kind)
CHARACTERS = {
    "operator": ("player/operator.png", "player"),
    "walker": ("enemies/walker.png", "enemy"),
    "sprinter": ("enemies/sprinter.png", "enemy"),
    "bruiser": ("enemies/bruiser.png", "enemy"),
    "lunger": ("enemies/lunger.png", "enemy"),
    "volatile": ("enemies/volatile.png", "enemy"),
    "screamer": ("enemies/walker.png", "enemy"),
    "crawler": ("enemies/lunger.png", "enemy"),
    "boss": ("enemies/boss.png", "enemy"),
}

# Per-direction warp. Order: SE, SW, NW, NE (screen quadrants).
#  mirror: face left on screen
#  sx:     silhouette width factor (1 = profile, lower = turning toward/away)
#  lean:   bottom shear in px at the feet, signed along screen x
#  shade:  baked light multiplier (back-facing frames darker)
DIRECTIONS = [
    ("SE", {"mirror": False, "sx": 0.82, "lean": +7.0, "shade": 1.00}),
    ("SW", {"mirror": True, "sx": 1.00, "lean": -8.0, "shade": 1.00}),
    ("NW", {"mirror": True, "sx": 0.82, "lean": -7.0, "shade": 0.82}),
    ("NE", {"mirror": False, "sx": 0.82, "lean": +7.0, "shade": 0.82}),
]


def bbox(alpha: np.ndarray) -> tuple[int, int, int, int]:
    ys, xs = np.where(alpha)
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def warp(arr: np.ndarray, cfg: dict) -> np.ndarray:
    """Inverse-map affine warp with nearest sampling, preserving RGBA."""
    img = arr
    if cfg["mirror"]:
        img = np.fliplr(img)

    h, w = img.shape[:2]
    alpha = img[:, :, 3] > 12
    x0, _, x1, _ = bbox(alpha)
    cx = (x0 + x1) / 2.0

    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    # Narrow around the body axis: profile widest, front/back compressed.
    xs = cx + (xx - cx) / cfg["sx"]
    # Bottom-anchored lean: feet shift most, head stays.
    xs -= cfg["lean"] * ((h - 1 - yy) / max(1.0, h - 1))

    xi = np.clip(np.rint(xs), 0, w - 1).astype(np.int32)
    yi = np.clip(np.rint(yy), 0, h - 1).astype(np.int32)
    out = img[yi, xi].astype(np.float64)

    shade = cfg["shade"]
    out[:, :, 0] *= shade
    out[:, :, 1] *= shade
    out[:, :, 2] *= shade
    # Slight cool tint on back-facing frames.
    if shade < 0.8:
        out[:, :, 2] = np.minimum(255, out[:, :, 2] * 1.12 + 12)
    return np.clip(out, 0, 255).astype(np.uint8)


def transform_source(name: str, arr: np.ndarray) -> np.ndarray:
    """Placeholder derivations for archetypes without dedicated source art."""
    if name == "screamer":
        out = arr.astype(np.float64)
        out[:, :, 0] = np.minimum(255, out[:, :, 0] * 1.3)
        out[:, :, 1] *= 0.82
        out[:, :, 2] *= 0.85
        return out.astype(np.uint8)
    if name == "crawler":
        img = Image.fromarray(arr)
        squashed = img.resize(
            (img.width, max(1, round(img.height * 0.62))), Image.NEAREST
        )
        canvas = Image.new("RGBA", img.size, (0, 0, 0, 0))
        canvas.alpha_composite(squashed, (0, img.height - squashed.height))
        return np.array(canvas)
    return arr


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    for name, (rel, _kind) in CHARACTERS.items():
        src = Image.open(os.path.join(SRC, rel)).convert("RGBA")
        arr = transform_source(name, np.array(src))

        frames = [warp(arr, cfg) for _, cfg in DIRECTIONS]
        boxes = [bbox(f[:, :, 3] > 12) for f in frames]

        fw = max(x1 - x0 for x0, _, x1, _ in boxes)
        fh = max(y1 - y0 for _, y0, _, y1 in boxes)
        pad_x, pad_top, pad_bottom = 6, 4, 3
        W = fw + pad_x * 2
        H = fh + pad_top + pad_bottom

        sheet = Image.new("RGBA", (W * len(frames), H), (0, 0, 0, 0))
        for i, (frame, (x0, y0, x1, y1)) in enumerate(zip(frames, boxes)):
            crop = Image.fromarray(frame[y0:y1, x0:x1])
            dx = i * W + pad_x + (fw - crop.width) // 2
            dy = pad_top + (fh - crop.height)
            sheet.alpha_composite(crop, (dx, dy))

        out_path = os.path.join(OUT, f"{name}.png")
        sheet.save(out_path)
        print(f"{name:9s} -> {out_path}  frame={W}x{H} sheet={sheet.width}x{sheet.height}")


if __name__ == "__main__":
    main()
