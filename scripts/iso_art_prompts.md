# Isometric Character Sheet Art Prompts

The cast currently uses procedurally warped placeholders (`scripts/gen_iso_sprites.py`).
When real art is available, generate one sheet per character and save it over
`public/sprites/iso/<name>.png`. No code changes are needed.

## Hard requirements (every sheet)

- **4 frames**, left to right, in this order: **SE, SW, NW, NE**
  (world angles 0, PI/2, PI, 3PI/2 as mapped by `src/systems/facing.js`).
- Equal frame width; one horizontal strip, transparent or flat magenta background.
- Same canvas height per frame, feet on the same baseline row in every frame.
- True isometric camera: orthographic, 35.264 degrees above the ground, 45 degree
  diagonal - the same projection as the Pixel Worlds prop pack.
- Pixel art, hard edges, no anti-aliasing, no blur, no text, no grid lines.
- Front-facing frames (SE, SW) lit; back-facing frames (NW, NE) darker/cooler.
- Character faces the direction of travel; the silhouette narrows when facing
  toward or away from the camera and is widest in profile.

## Prompt template

> Pixel-art isometric character sprite sheet of {SUBJECT}, single horizontal strip of
> exactly FOUR frames, each frame the same size, full body, feet on the same ground
> baseline. Frame order left to right: facing bottom-right (front three-quarter, lit),
> facing bottom-left (mirrored profile, lit), facing top-left (back three-quarter,
> shaded), facing top-right (back three-quarter, shaded). TRUE ISOMETRIC view: seen
> from 35 degrees above at a 45 degree diagonal, top of the head, shoulders and ground
> footprint visible. {STYLE_AND_PALETTE}. Solid flat magenta (#FF00FF) background,
> no shadows on the background, no text, no labels, no borders, crisp hard pixels,
> nearest-neighbor pixel art, no anti-aliasing, no blur.

## Per-character values

| Name | SUBJECT | STYLE_AND_PALETTE |
|---|---|---|
| operator | a human survivor operator with a pistol, combat stance | dark navy and charcoal tactical gear, orange visor glasses, headphones, brown hair, gritty urban palette |
| walker | a shambling zombie | pale rotten skin, torn dark clothes, hunched posture, muted green-grey palette |
| sprinter | a fast lean zombie | emaciated frame, ragged bright clothes, forward lunge, desaturated red accents |
| bruiser | a huge armored zombie | bulky silhouette, improvised armor plates, heavy steps, rust and dark brown palette |
| lunger | a lanky lunging zombie | long arms, crouched coil pose, tattered jacket, sickly yellow-green palette |
| volatile | a bloated unstable zombie | swollen torso, glowing cracks, toxic green highlights on a dark palette |
| boss | an apex juggernaut zombie boss | massive towering build, carapace-like hide, glowing eyes, dark crimson and black palette |

## Validation

After replacing a sheet:

1. Frame count and order unchanged (4 frames, SE/SW/NW/NE).
2. Run `npm test` - the facing tests in `tests/gunfu.test.js` cover the angle mapping.
3. Run the game (`play.bat`) and walk in all four screen directions: the character
   should turn to match, without mirroring artifacts.

## Generation status (2026-12-17) - blocked on account billing

Real-art generation was attempted via the image tool with every reachable model;
all failed before producing pixels:

| Model tried | Result |
|---|---|
| `opencode/gemini-nano-banana-3` (default) | balance empty |
| `opencode/grok-imagine-image-2.0` ($0 in catalog) | balance empty |
| `opencode/seedream-5.5` | balance empty |
| `openai/gpt-image-2.6-sunburst` | proxy path not recognized |
| `openrouter/black-forest-labs/flux-3-1-image` | insufficient OpenRouter credits |

Web search (HTTP 402) and OpenGameArt (403) were also unavailable, so no
downloadable CC0 alternative could be sourced from this environment either.

### To finish step 4 (one-time unblock, then one command)

1. Add balance at https://opencode.ai/console (OpenCode) **or** credits at
   https://openrouter.ai/settings/credits - then re-run the 7 generations with
   the prompt template above (reference images in `public/sprites/player/` and
   `public/sprites/enemies/`).
2. Convert the raw strips (saved under `%TEMP%/opencode/iso_raw_<name>.png`):

   ```
   python scripts/process_iso_sheets.py
   ```

   This keys out the magenta background, splits the 4 frames, aligns feet
   baselines, and writes game-ready sheets to `public/sprites/iso/` at the
   current in-game proportions. Validated on synthetic strips.
3. `npm test && npm run build`, then playtest all four facing directions.
