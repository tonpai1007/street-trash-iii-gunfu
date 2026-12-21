# Changelog

All notable changes to **STREET TRASH III: DEZOMBIFIER** (`realistic-gunfu`) are documented in this file.

## [Unreleased]

### Added

- **Swept projectile collision** (`src/systems/physics.js`, `src/systems/projectiles.js`): bullets, mags, acid and bottles now test the whole travelled segment per step against walls, drums, corpses and enemies (`segmentCircleHit`/`segmentAabbHit`), so fast rounds (308 at 44 u/s) cannot tunnel through thin targets when frame time spikes. Penetration hits resolve nearest-first.
- **Layout reachability guarantee** (`src/systems/navigation.js`): generated fuses and melee pickups are BFS-checked from the spawn point and resampled if a building would wall them off.
- **Fixed-timestep simulation** (`src/core/fixedStep.js`, `src/main.js`): variable frame time is consumed as whole 1/60s steps with a bounded remainder (max 5 steps/frame), so physics and bot/replay results no longer depend on frame rate.
- **Crowd separation** (`separateBodies` in `src/systems/physics.js`): overlapping zombies push apart positionally, mass-weighted so bosses barely budge while walkers give way.
- **Screamer stun diminishing returns** (`applyScreechStun`): a screech stuns 0.5s, but any screech within the next 2.5s only nudges 0.15s - packs can no longer chain-lock the player.
- **Skill-degraded balance bot** (`scripts/balance_bot.mjs --skill=0..1`): aim error and a reaction clock simulate a human-like player (same seeds at skill 0.45: hits/shot 0.675 -> 0.517, 121 damage taken vs 0).

### Balance

- Re-measured the PDW reserve concern with the current economy: fallback to the 9MM now happens at ~44s (matching the 12G at ~45s, trailing the 308 at ~62s), so no reserve change was made.

### Added

- **Mobile performance pass** (`src/core/perf.js`, `src/systems/isoRenderer.js`, `vite.config.js`): adaptive render resolution lowers the pixel-ratio scale (1 → 0.75 in 0.125 steps) after ~1.5s of sustained slow frames and restores it after ~5s of headroom, multiplying the user's `RES: ECO/HIGH` cap; ECO mode now also halves the shadow map (1024 → 512); three.js is split into a long-lived vendor chunk (~123 kB gzip vs ~59 kB gzip of game code) for parallel loading and deploy-friendly caching.
- **GitHub Pages deployment** (`.github/workflows/deploy-pages.yml`): pushes to `main` run the test suite, build with the repository sub-path base, and deploy to https://tonpai1007.github.io/street-trash-iii-gunfu/. Public assets (sprites, props) and the PWA manifest/service worker now resolve against `import.meta.env.BASE_URL`, so the game works both at a domain root and under a sub-path.
- **Mobile/PWA polish**: the service worker now pre-caches the built hashed JS/CSS referenced by `index.html` during install, so a single online visit is enough to launch offline (cache bumped to `v2`, old app caches cleaned up, `/sw.js` and partial responses skipped, other origins' caches left untouched). Touch action buttons and `MORE` now use Pointer Events with pointer capture (work with touch, pen, and mouse debugging in `?touch=1`; no sticky pressed state when a finger slides off). `SIZE` and `OPACITY` also scale/dim the virtual stick and `MORE` button; iOS Safari shows an `INSTALL: SHARE > ADD TO HOME` title hint; standalone launches hide the install button; unmuting audio resumes a suspended context; touch pause/draft circuit hints say `TAP`; extra PWA/meta tags (`id`, `lang`, `color-scheme`, description, iOS app title) added.
- **Mobile feel pass + installable PWA** (`src/core/touch.js`, `src/systems/simulation.js`, `src/main.js`, `src/core/audio.js`, `public/manifest.webmanifest`, `public/sw.js`, `public/icons/`): haptics via throttled `navigator.vibrate` patterns on shots/hits/kills/jams/shoves/slams/slides/throws/damage; auto-slide that sidesteps telegraphed lunger bites and boss slams (respecting stamina/cooldown, chooses the side with more room); auto-pickup that vacuums small XP/ammo/bottle drops from 9 units with a wider collect radius (medkits and gear still need walking over); persisted touch settings in the pause menu for handedness (left/right mirrored stick zone and action bar), button size, opacity, stick sensitivity, haptics, and auto-slide. PWA support adds a manifest, generated app icons (incl. maskable), and a production service worker caching the app shell and hashed assets offline; the title screen offers `INSTALL APP` when the browser fires `beforeinstallprompt`. Backgrounding the app now auto-pauses, suspends/resumes WebAudio (with music scheduler catch-up), and releases/acquirer a screen wake lock for active touch play.
- **Mobile / touch mode + PC/mobile builds** (`src/core/touch.js`, `src/systems/simulation.js`): touch mode is auto-fire — the player auto-aims and automatically shoots the nearest enemy in range (including auto-swinging held melee props), so there is no right-side drag/fire zone and no aim toggle. Controls are a left-side dynamic virtual stick (mapped to WASD) plus a compact bottom-right action bar: `RELOAD` (clear jam / active reload / mag throw), `SLIDE`, `CQC` (tap shove, hold for shield), and a `MORE` tray for `FOCUS`, `WALL` (timed barricade), `SWAP`, and `MOLOTOV` with live charge counts. Auto-fire skips targets hidden behind solid cover. Touch HUD is reduced to compact vitals + objective/wave/time with safe-area insets; weapon click-bar, minimap, XP/flow labels and top-right aim button are hidden. Separate bundles come from one codebase: `npm run build` (`dist/`, runtime detection), `npm run build:pc` (`dist-pc/` via `.env.pc`), and `npm run build:mobile` (`dist-mobile/` via `.env.mobile`); `?touch=1|0` still overrides for debugging. Includes touch-aware onboarding/prompts, `touch-action`/viewport hardening, and `RES: ECO` default on touch.
- **Unified explosions & burning oil** (`src/systems/explosions.js`): drums, Volatile deaths, and boss slams resolve through one `applyExplosion()` — drum chain-detonation, Volatile blasts now ignite drums, and blasts overlapping oil slicks leave 6s fire zones that damage anything standing in them.
- **Endless Holdout**: victory screen offers `STAY // ENDLESS [E]` — rooftop timer loops at 60s with wave scaling as score attack; the run record is saved once (extraction time), not double-counted on the eventual death.
- **Molotovs & timed barricades**: `G` hurls a Molotov that lands at the aimed point and leaves a burning pool (4.2s; 9 dmg ticks / 0.6s; ignites oil slicks) — auto-targeted at the nearest enemy on mobile. `C` deploys a visible, chest-high barricade across the aim direction for 8s: enemies are blocked and can be wall-slammed into it, enemy acid is stopped, and player shots pass over it.
- **New zombie archetypes**: **Screamer** (telegraphed 0.7s screech that stuns + damages the player in 9 units; tinted red while chanting) and **Crawler** (low/fast; knee-slides pass straight through without staggering). Both join the wave-2+/3+ spawn director; iso sheets are procedural derivations like the rest of the cast.
- **308 DMR rifle** (`[4]`): data-driven 4th firearm — 55 dmg, 8-round mag, long falloff band, +2 penetration bonus, finite 32-round reserve with kinetic refunds.
- **Street arena enlarged**: street half-extent 26 → 34 (fuses pushed to ±21, corner buildings to ±24); Molotovs fly to the aimed point within 4.5–18 units, and zombies investigate per-type hearing radii around car alarms instead of stacking on one point.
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
