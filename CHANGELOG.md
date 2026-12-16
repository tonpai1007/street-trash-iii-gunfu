# Changelog

All notable changes to **STREET TRASH III: DEZOMBIFIER** (`realistic-gunfu`) are documented in this file.

## [Unreleased]

### Added

- **Unified explosions & burning oil** (`src/systems/explosions.js`): drums, Volatile deaths, and boss slams resolve through one `applyExplosion()` — drum chain-detonation, Volatile blasts now ignite drums, and blasts overlapping oil slicks leave 6s fire zones that damage anything standing in them.
- **Endless Holdout**: victory screen offers `STAY // ENDLESS [E]` — rooftop timer loops at 60s with wave scaling as score attack; the run record is saved once (extraction time), not double-counted on the eventual death.
- **Noisemaker bottles**: `G` throws a bottle that lands as a 4s noise lure (generalized from car alarms into one noise-source system targeting). Start with 3, cap 5; refilled by finishers and an 8% drop chance on kills. Bottles no longer attract zombies to a point at all: zombies in hearing range lose the player's trail for 4s and mill around where they heard it (distracted tint), gunfire breaks the confusion outright, and the first hit on a confused zombie from behind backstabs for +50% before it snaps onto the player — a diversion/objective tool, not a kill magnet.
- **New zombie archetypes**: **Screamer** (telegraphed 0.7s screech that stuns + damages the player in 9 units; tinted red while chanting) and **Crawler** (low/fast; knee-slides pass straight through without staggering). Both join the wave-2+/3+ spawn director; iso sheets are procedural derivations like the rest of the cast.
- **308 DMR rifle** (`[4]`): data-driven 4th firearm — 55 dmg, 8-round mag, long falloff band, +2 penetration bonus, finite 32-round reserve with kinetic refunds.
- **Street arena enlarged + lure rework**: street half-extent 26 → 34 (fuses pushed to ±21, corner buildings to ±24); bottles fly ~23 units; zombies investigate per-type hearing radii around a spread ring at reduced speed instead of stacking on one point — lures now separate/pull subsets for objective plays, not just AoE setup.
- **Seeded RNG** (`src/core/rng.js`, mulberry32 + string hashing): all gameplay rolls (spawns, pellet spread, circuit drafts) run through `sim.rng`; `?seed=` in the URL reproduces a run exactly. Circuit rerolls were already zero-repeat via burned signatures — verified empirically (0 overlaps in 2,000 trials) plus depth/visited/ICD loop brakes.
- **Headless balance bot** (`scripts/balance_bot.mjs`): seeded auto-play reporting per-weapon survival/kills/accuracy/reserve-fallback vs. the theoretical TTK table.

- **Survival mode** (title toggle): endless street holdout from the first second — no fuses/lift/extraction, waves and set-pieces escalate indefinitely; score = kills/wave/time with persistent best time/score on the profile.
- **Seeded layout randomization**: street obstacles (building/car jitter), fuse quadrants, oil-slick and drum placement are generated per run from the seeded RNG (validity-checked against obstacle footprints), so `?seed=` reproduces maps too. Rooftop arena stays fixed.
- **Meta progression**: every run end pays scrap (kills/waves/time/victory) into a persistent profile; the title-screen Field Workshop permanently upgrades Max HP, move speed, or bullet damage (5 ranks each) across runs.

### Fixed

- `rerollDraft()` now charges the 15 HP reroll cost only when the new draft succeeds.

## [0.1.0] - 2026-12-16

### Added

- **Combat & Weapons**
  - Added 3 data-driven urban firearms (`9MM TACTICAL`, `12G BREACHER`, `PDW-9 AUTO`) in `src/systems/weapons.js` with linear range falloff, spread bloom, stagger multipliers, and TTK table calculation.
  - Replaced frame-dependent firing with an FPS-independent scheduled fire clock (`nextShotTime`) verified across 30, 60, and 144 FPS.
  - Added weapon-distinct WebAudio gunshot synthesis (`playShot(weaponId)`) and hit/kill confirm audio ticks (`playHitTick(killed)`) in `src/core/audio.js`.
  - Added **Kinetic Ammo Reserves** for `12G BREACHER` and `PDW-9 AUTO` refilled via Point-Blank Finishers, Wall-Slams, and Dominoes, with automatic fallback to infinite `9MM TACTICAL` when empty.

- **Gun-Fu Choreography & Gameplay Depth**
  - Wired real physical payoffs into **Choreography Circuit** chains (`ON_WALL_SLAM` free ricochet round, `ON_SLIDE` stagger micro-shove, `ON_EMPTY_MAG_THROW` `+3` ammo refund, `ON_KILL` cooldown cut, `CLOSE_RANGE` heal).
  - Added click-to-rewire Circuit slot swapping (`swapCircuitNodes(idxA, idxB)`) in the Draft and Pause modals.
  - Added **Kinetic Flow Meter** (`COLD` → `HOT` → `OVERDRIVE`) granting movement speed, reload speed, and fire-rate bonuses for aggressive choreography.
  - Added directional **Bruiser** armor (`0.25x` frontal block vs. `1.5x` flank crit) and immediate **Volatile** wall-slam grenade detonation.
  - Added `130ms` input buffering for Knee-Slide and CQC Shove.
  - Added rotating mid-run **Horde Set-Pieces** (`SPRINTER_PACK`, `RIOT_PHALANX`, `BLACKOUT`).
  - Added counterable Act 3 **Apex Juggernaut** moves: Bull-Rush wall-crash self-stagger (`2.5s` with `+50%` vulnerability) and a telegraphed Shockwave Slam.

- **Visuals & 3D Isometric Pipeline**
  - Generated and wired 2:1 isometric pixel-art character sprites (`public/sprites/player/operator.png` and 6 zombie archetypes in `public/sprites/enemies/`) with facing flips, walk bobbing, Knee-Slide squash/tilt, and hit/stagger tinting.
  - Wired `Pixel_Worlds_Zombie_Props` isometric street vehicles, leaking hazard fuel barrels, car-battery Lift Fuses, and urban quarantine street/rooftop dressing via `src/systems/spriteProps.js`.
  - Added procedural wet asphalt + puddle roughness textures, `ACESFilmicToneMapping`, dynamic muzzle flash `PointLight`, sodium streetlamp pools, police car alarm red/blue strobe, stretched bullet tracers, batched 180-streak quarantine rain, and camera-to-player building occlusion fade in `src/systems/isoRenderer.js`.
  - Added GPU geometry/material disposal on Act transitions, tab-visibility auto-pause, and WebGL context-loss recovery.

- **UI/UX & Accessibility**
  - Redesigned the UI around a gritty tactical urban Gun-Fu aesthetic (`Barlow Condensed` + `JetBrains Mono`) with `:focus-visible` outlines, `aria-live` announcements, and responsive mobile breakpoints (`390x844`).
  - Added `PAUSED` state (`Esc`/`P`) with `RES: HIGH/ECO`, `SHAKE`, `SFX`, and `GUIDE` toggles, `250ms` draft input-bleed guard, and disabled low-HP reroll state.
  - Added diegetic operator telemetry & active-reload bar, live Choreography Circuit chain ticker, off-screen Fuse/Lift directional arrow, Act 3 Boss HP bar, 3-slot weapon bar, single-step contextual guide, crosshair hit-markers, in-world CQC Finisher/Shield prompts, and `localStorage` run records.

- **Testing**
  - Added 30 Vitest unit tests in `tests/gunfu.test.js` covering kinematics, feel, circuit synthesis/safety, scheduled fire clock, boss counterplay, flow, directional armor, input buffering, and ammo reserves.
