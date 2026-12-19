# Mobile QA Checklist

Use this on a real phone against a mobile build served over HTTPS (e.g. a Cloudflare quick tunnel in front of `npm run preview -- --outDir dist-mobile`).

Record for each item: device, OS version, browser, pass/fail, and a short note.

## 1. Launch & controls

- [ ] Page loads the 3D arena; title screen shows `DEPLOY`.
- [ ] Touch controls appear after starting: stick zone, `RELOAD`, `SLIDE`, `CQC`, `MORE`.
- [ ] Dragging in the move half moves the player; releasing stops immediately.
- [ ] `MORE` opens the extras tray; tapping an extra closes it and fires the action.
- [ ] Auto-fire shoots only when an enemy is in range and visible; it stops while jammed.
- [ ] `RELOAD` clears a jam and reloads; `SLIDE` slides; `CQC` shoves, hold grabs a shield.

## 2. Settings

- [ ] Pause menu shows `HAND`, `SIZE`, `OPACITY`, `STICK`, `HAPTICS`, `AUTO-SLIDE`.
- [ ] `HAND: LEFT` mirrors the stick zone and the action bar.
- [ ] `SIZE` and `OPACITY` visibly change buttons and the stick.
- [ ] `STICK: HIGH` makes small drags register; `LOW` needs bigger drags.
- [ ] Settings survive a reload (localStorage persistence).

## 3. Assists

- [ ] Auto-slide dodges when a lunger telegraphs a lunge (uses stamina).
- [ ] Auto-pickup collects XP/ammo/molotov drops from a distance; medkits are not vacuumed.
- [ ] Haptics vibrate on shots, hits, jam, slide, shove, damage (Android; iOS Safari has no vibration API).

## 4. Install & standalone

- [ ] Chrome/Edge Android offers `INSTALL APP` (or the browser's Install menu).
- [ ] iOS Safari shows `INSTALL: SHARE > ADD TO HOME`; Add to Home Screen works.
- [ ] Installed app launches standalone (no browser chrome).
- [ ] Safe areas respected: HUD/buttons not under the notch, status bar, or home indicator.
- [ ] Portrait and landscape both usable; rotating does not break layout.

## 5. Offline & lifecycle

- [ ] Load once online in the installed app, then enable airplane mode and relaunch: game still loads and plays.
- [ ] Switching away (Home / app switcher) auto-pauses the run and silences audio.
- [ ] Returning resumes audio; the run stays paused until resumed manually.
- [ ] Screen wake lock: display stays on during play (Android Chrome; unsupported browsers may dim).
- [ ] After backgrounding for minutes, music does not lag or burst-catch-up.

## 6. Performance

- [ ] Frame rate is playable in a dense wave; note approximate FPS.
- [ ] Try `RES: ECO` vs `HIGH` in the pause menu; note which is needed.
- [ ] No console errors (remote-debug the phone if possible).
