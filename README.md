# STREET TRASH III: DEZOMBIFIER (Realistic 3D Isometric Gun-Fu)

Concept 1: **Realistic Human vs. Zombie in a Realistic Urban Environment** — zero magic, pure kinetic choreography in **True 3D Orthographic Isometric** (`Three.js` + `Vite`).

## How to Play

Double-click `play.bat` (or run `npm install` then `npm run dev` inside `realistic-gunfu/`):

- `WASD` — Move (watch out for **Oil Slicks**, which drop ground grip to `1.5` vs `8.5` dry asphalt)
- `Mouse + LMB` — Aim & Fire (over-penetration, Steel-Jacket Ricochet, point-blank stagger)
- `R` (or click `LMB` at `0` ammo) — **Empty-Mag Throw** (staggers hit zombie for `0.5s`; skips reload lock when reserve is empty) + Reload
- `SPACE` — **Combat Knee-Slide** (preserves i-frames, trips zombies)
- `RMB / Q` — **CQC Shove** (launches zombies into **Domino Knockback** and **Wall-Slam Crush** against buildings/cars/walls)
- `F` — Toggle Manual Aim vs. Auto-Aim
- `G` — Throw **Molotov** — lands at the aimed point and leaves a burning pool (also ignites oil slicks); auto-fire targets the nearest enemy in mobile mode
- `C` — Deploy a **Timed Barricade** — chest-high cover that blocks enemies (and enemy acid) for 8s, but your own shots pass over it so you can keep firing from behind it
- Victory screen: `E` — **Stay for Endless Holdout** instead of extracting
- Title screen: pick **CAMPAIGN** (3 acts, extraction) or **SURVIVAL** (endless streets, score attack). Street layouts are randomized per run seed; every run end earns **scrap** — spend it in the Field Workshop on permanent upgrades.

## Mobile / Touch Controls

Touch-first devices (or anything built with `npm run build:mobile`) get dedicated on-screen controls automatically. Use `?touch=1` to force mobile mode on desktop or `?touch=0` to disable it:

- **Auto-fire** — Aiming and shooting are automatic: the player locks onto the nearest enemy in range with a clear line of fire and fires; no fire button or right-side dragging needed.
- **Move stick** — Drag in the move half of the screen to move (dynamic virtual stick mapped to WASD). Default is the left half; `HAND: LEFT` mirrors it to the right for left-handed play.
- **Action buttons** — `RELOAD` (clear jam / active reload / mag throw), `SLIDE`, `CQC` (tap shove, hold for human shield), plus `MORE` to expand `FOCUS`, `WALL` (timed barricade), and `MOLOTOV`; the tray shows live charges (`WALL 1`, `MOLOTOV 3`)
- **Mobile assists** — **Auto-slide** dodges sideways just before a telegraphed lunger bite or boss slam lands (uses stamina and normal slide cooldown). **Auto-pickup** pulls small drops (XP, ammo, bottles) from farther away and collects them at a wider radius; medkits and other supplies still require walking over them. Both can be toggled in the pause menu.
- **Haptics** — Throttled vibration feedback on shots, hits, kills, jams, slides, shoves, wall slams, throws and damage (`HAPTICS: ON/OFF` in the pause menu; depends on device support).
- **Touch settings (pause menu)** — `HAND`, `SIZE`, `OPACITY`, `STICK` sensitivity, `HAPTICS`, and `AUTO-SLIDE`; saved to `localStorage` and applied immediately.
- **Minimal HUD** — Compact vitals (HP, ammo, flow); weapon click-bar, minimap, XP row and secondary counters are hidden on touch. Top-right is just `PAUSE`; guide, resolution and audio toggles live in the pause menu.
- Touch devices start in `RES: ECO` (1× pixel ratio, half-size shadow map) and can switch back to `HIGH` in the pause menu. Resolution also adapts automatically: it drops in 0.125 steps when frames stay slow and recovers when there is headroom. Portrait and landscape both work; modals scroll.
- **PWA (installable / offline)** — Production builds ship a web app manifest, 192/512/maskable icons, and a service worker (`public/sw.js`) that caches the app shell and hashed assets for offline play. Browsers that support installation show an `INSTALL APP` button on the title screen. Backgrounding the tab/app auto-pauses the run and suspends audio; supported touch browsers hold a screen wake lock during play.

## Installable PWA

Play it at **https://tonpai1007.github.io/street-trash-iii-gunfu/** (GitHub Pages, deployed by `.github/workflows/deploy-pages.yml` on every push to `main`). Serve a production build (`dist/`, `dist-mobile/`, or `dist-pc/`) over HTTPS or `localhost`, then use the browser's **Install app / Add to Home Screen** action (or the `INSTALL APP` button when offered; iOS Safari shows a Share-sheet install hint). The installed app launches standalone, and the service worker registered in production builds pre-caches the built bundles plus the app shell so one online visit is enough to play offline afterwards.

## PC & Mobile Builds

One codebase serves both versions — only the input/HUD mode changes (desktop manual aim + full HUD vs. mobile auto-fire + tap actions + minimal HUD).

| Command | Output | Mode |
| --- | --- | --- |
| `npm run build` | `dist/` | Auto-detects touch at runtime |
| `npm run build:pc` | `dist-pc/` | Desktop controls + HUD forced |
| `npm run build:mobile` | `dist-mobile/` | Mobile auto-fire + touch controls forced |

`build:pc` / `build:mobile` load `.env.pc` / `.env.mobile` (`VITE_GAME_TARGET=pc|mobile`), so each deployment is a separate static bundle without forking the source. For local testing use `npm run dev:pc` or `npm run dev:mobile`. Serve over HTTPS or localhost to test on a phone.

To test on a real phone, run a preview of the mobile build and expose it through an HTTPS tunnel (the Vite config allows `trycloudflare.com` / `ngrok` / `loca.lt` hostnames):

```powershell
npm run preview -- --outDir dist-mobile --port 4173 --strictPort
cloudflared tunnel --url http://localhost:4173
```

Open the printed `https://…trycloudflare.com` URL on the phone and work through [MOBILE_QA.md](MOBILE_QA.md).

## Archived Original Prototype

- [street_trash_iii_dezombifier.html](street_trash_iii_dezombifier.html) is preserved as the original single-file prototype.

## Design Doc

See [docs/superpowers/specs/2026-12-15-realistic-gunfu-game-design.md](docs/superpowers/specs/2026-12-15-realistic-gunfu-game-design.md).
