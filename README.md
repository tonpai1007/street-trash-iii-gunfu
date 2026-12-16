# STREET TRASH III: DEZOMBIFIER (Realistic 3D Isometric Gun-Fu)

Concept 1: **Realistic Human vs. Zombie in a Realistic Urban Environment** — zero magic, pure kinetic choreography in **True 3D Orthographic Isometric** (`Three.js` + `Vite`).

## How to Play

Double-click `play.bat` (or run `npm install` then `npm run dev` inside `realistic-gunfu/`):

- `WASD` — Move (watch out for **Oil Slicks**, which drop ground grip to `1.5` vs `8.5` dry asphalt)
- `Mouse + LMB` — Aim & Fire (over-penetration, Steel-Jacket Ricochet, point-blank stagger)
- `R` (or click `LMB` at `0` ammo) — **Empty-Mag Throw** (staggers hit zombie for `1.1s`) + Reload
- `SPACE` — **Combat Knee-Slide** (preserves i-frames, trips zombies)
- `RMB / Q` — **CQC Shove** (launches zombies into **Domino Knockback** and **Wall-Slam Crush** against buildings/cars/walls)
- `F` — Toggle Manual Aim vs. Auto-Aim
- `G` — Throw **Noisemaker Bottle** (confuses zombies in hearing for 4s — they lose your trail and mill around where they heard it; gunfire snaps them back. Slip past, collect fuses, backstab from behind)
- Victory screen: `E` — **Stay for Endless Holdout** instead of extracting
- Title screen: pick **CAMPAIGN** (3 acts, extraction) or **SURVIVAL** (endless streets, score attack). Street layouts are randomized per run seed; every run end earns **scrap** — spend it in the Field Workshop on permanent upgrades.

## Archived Original Prototype

- [street_trash_iii_dezombifier.html](street_trash_iii_dezombifier.html) is preserved as the original single-file prototype.

## Design Doc

See [docs/superpowers/specs/2026-12-15-realistic-gunfu-game-design.md](docs/superpowers/specs/2026-12-15-realistic-gunfu-game-design.md).
