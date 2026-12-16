import './styles/main.css';
import { GunFuSimulation } from './systems/simulation.js';
import { GunFuRenderer } from './systems/isoRenderer.js';
import { UrbanSoundEngine } from './core/audio.js';
import { FeelController } from './core/feel.js';
import { GunFuHudController } from './ui/hud.js';

const canvas = document.getElementById('gameCanvas');
const urlSeed = new URLSearchParams(window.location.search).get('seed');
const PROFILE_KEY = 'street_trash_iii_profile_v1';
function loadStoredProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore storage restrictions
  }
  return null;
}
const storedProfile = loadStoredProfile() || {
  scrap: 0,
  totalScrapEarned: 0,
  upgrades: { hp: 0, speed: 0, damage: 0 },
  bestSurvivalSec: null,
  bestSurvivalScore: 0,
};
const sim = new GunFuSimulation({
  seed: urlSeed || undefined,
  meta: storedProfile.upgrades,
});
const audio = new UrbanSoundEngine();
const feel = new FeelController();
const hud = new GunFuHudController();

let iso = null;
try {
  iso = new GunFuRenderer(canvas, sim.obstacles, sim.oilSlicks, sim.arenaHalf);
} catch (err) {
  const fallback = document.getElementById('webglFallback');
  const msg = document.getElementById('webglFallbackMsg');
  if (msg && err?.message) {
    msg.textContent = `WebGL could not initialize (${err.message}). Enable hardware acceleration or try a modern desktop browser.`;
  }
  if (fallback) fallback.classList.remove('hidden');
}

if (iso) {
  const toggleAimBtn = document.getElementById('toggleAimBtn');
  const toggleShakeBtn = document.getElementById('toggleShakeBtn');
  const toggleAudioBtn = document.getElementById('toggleAudioBtn');
  const resumeBtn = document.getElementById('resumeBtn');
  const weaponBtns = Array.from(document.querySelectorAll('.weapon-btn[data-weapon]'));
  const hudWeaponSlots = Array.from(document.querySelectorAll('.hud-weapon-slot'));
  const weaponOrder = ['pistol_9mm', 'breacher_12g', 'pdw_9', 'rifle_308'];
  const modeBtns = Array.from(document.querySelectorAll('#modeSelectRow .weapon-btn'));
  let selectedMode = 'campaign';
  for (const btn of modeBtns) {
    btn.addEventListener('click', () => {
      selectedMode = btn.dataset.mode;
      for (const b of modeBtns) {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-checked', String(active));
      }
    });
  }
  const RECORDS_KEY = 'street_trash_iii_records_v1';

  let modalOpenedAt = 0;
  let recordSaved = false;
  let lastMouseX = window.innerWidth / 2;
  let lastMouseY = window.innerHeight / 2;

  function loadRecords() {
    try {
      const raw = localStorage.getItem(RECORDS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore storage restrictions
    }
    return { runs: 0, bestWave: 1, bestKills: 0, bestExtractionSec: null };
  }

  function saveRunRecord(won) {
    const rec = loadRecords();
    rec.runs += 1;
    rec.bestWave = Math.max(rec.bestWave, sim.wave);
    rec.bestKills = Math.max(rec.bestKills, sim.kills);
    if (won) {
      rec.bestExtractionSec =
        rec.bestExtractionSec === null
          ? sim.elapsed
          : Math.min(rec.bestExtractionSec, sim.elapsed);
    }
    try {
      localStorage.setItem(RECORDS_KEY, JSON.stringify(rec));
    } catch {
      // ignore storage restrictions
    }
    hud.renderRecords(rec);

    const earned =
      sim.kills * 2 + sim.wave * 25 + Math.floor(sim.elapsed / 10) + (won ? 150 : 0);
    profile.scrap += earned;
    profile.totalScrapEarned = (profile.totalScrapEarned || 0) + earned;
    if (sim.mode === 'survival') {
      profile.bestSurvivalSec = Math.max(profile.bestSurvivalSec || 0, sim.elapsed);
      profile.bestSurvivalScore = Math.max(profile.bestSurvivalScore || 0, sim.getRunScore());
    }
    saveProfile();
    renderMetaShop();
  }

  let profile = storedProfile;

  function saveProfile() {
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    } catch {
      // ignore storage restrictions
    }
  }

  const META_UPGRADES = [
    { id: 'hp', name: 'FIELD DRESSING', desc: '+10 MAX HP', max: 5 },
    { id: 'speed', name: 'LIGHT FRAME', desc: '+3% MOVE SPEED', max: 5 },
    { id: 'damage', name: 'HAND LOADS', desc: '+5% BULLET DAMAGE', max: 5 },
  ];
  const upgradeCost = (rank) => 100 + rank * 75;

  function renderMetaShop() {
    const bal = document.getElementById('scrapBalance');
    if (bal) bal.textContent = `SCRAP: ${profile.scrap}`;
    const best = document.getElementById('profileBests');
    if (best) {
      best.textContent = profile.bestSurvivalSec
        ? `BEST SURVIVAL ${Math.floor(profile.bestSurvivalSec)}s · SCORE ${profile.bestSurvivalScore}`
        : 'NO SURVIVAL RUNS YET';
    }
    const wrap = document.getElementById('metaShop');
    if (!wrap) return;
    wrap.innerHTML = '';
    for (const up of META_UPGRADES) {
      const rank = profile.upgrades[up.id] || 0;
      const maxed = rank >= up.max;
      const cost = upgradeCost(rank);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'weapon-btn';
      btn.disabled = maxed || profile.scrap < cost;
      btn.setAttribute('aria-label', `${up.name} rank ${rank} of ${up.max}`);
      btn.innerHTML =
        `<span class="weapon-btn-name">${up.name}</span>` +
        `<span class="weapon-btn-meta">${up.desc} · RANK ${rank}/${up.max}${maxed ? ' · MAX' : ` · ${cost} SCRAP`}</span>`;
      btn.addEventListener('click', () => {
        if (maxed || profile.scrap < cost) return;
        profile.scrap -= cost;
        profile.upgrades[up.id] = rank + 1;
        saveProfile();
        sim.metaUpgrades = { ...profile.upgrades };
        renderMetaShop();
      });
      wrap.appendChild(btn);
    }
  }

  renderMetaShop();

  hud.renderRecords(loadRecords());

  function handleSwapCircuit(idxA, idxB) {
    if (sim.swapCircuitNodes(idxA, idxB)) {
      if (sim.state === 'LEVEL_UP') {
        hud.renderDraft(sim.pendingDraft, sim.equippedNodes, handlePickNode, handleSwapCircuit);
      } else if (sim.state === 'PAUSED') {
        hud.lastPauseCircuitLen = -1;
        hud.sync(sim);
      }
    }
  }

  hud.onCircuitSwap = handleSwapCircuit;

  function applyWeaponSelection(weaponId, showCallout = false) {
    const weapon = sim.selectWeapon(weaponId);
    for (const btn of weaponBtns) {
      const active = btn.dataset.weapon === weapon.id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    }
    if (showCallout && sim.state === 'PLAYING') {
      hud.spawnCallout(sim.player.x, sim.player.z, weapon.name, '#eab308');
    }
    hud.sync(sim);
  }

  for (const btn of weaponBtns) {
    btn.addEventListener('click', () => {
      applyWeaponSelection(btn.dataset.weapon, false);
    });
  }

  for (const slotBtn of hudWeaponSlots) {
    slotBtn.addEventListener('click', () => {
      if (sim.state === 'PLAYING') {
        applyWeaponSelection(slotBtn.dataset.weapon, true);
      }
    });
  }

  function startNewRun() {
    audio.ensureContext();
    recordSaved = false;
    feel.reset();
    hud.clearCallouts();
    sim.startRun(undefined, selectedMode);
    iso.rebuildArena(sim.obstacles, sim.oilSlicks, sim.arenaHalf, sim.act === 3);
    console.info(`STREET TRASH III run seed: ${sim.runSeed} mode: ${sim.mode}`);
    toggleAimBtn.textContent = sim.player.autoAim ? 'AIM: AUTO [F]' : 'AIM: MANUAL [F]';
    hud.sync(sim);
  }

  function handlePickNode(idx) {
    if (sim.pickNode(idx)) {
      hud.sync(sim);
    }
  }

  function handleReroll() {
    if (sim.rerollDraft()) {
      hud.renderDraft(sim.pendingDraft, sim.equippedNodes, handlePickNode, handleSwapCircuit);
      hud.sync(sim);
    }
  }

  function handleTogglePause() {
    const paused = sim.togglePause();
    hud.sync(sim);
    if (paused && resumeBtn) resumeBtn.focus();
  }

  document.getElementById('startGameBtn').addEventListener('click', startNewRun);
  document.getElementById('restartBtn').addEventListener('click', startNewRun);
  document.getElementById('endlessBtn')?.addEventListener('click', () => {
    if (sim.continueEndless()) hud.sync(sim);
  });
  document.getElementById('pauseRestartBtn').addEventListener('click', startNewRun);
  document.getElementById('pauseBtn').addEventListener('click', handleTogglePause);
  resumeBtn.addEventListener('click', handleTogglePause);
  document.getElementById('rerollBtn').addEventListener('click', handleReroll);

  toggleAimBtn.addEventListener('click', () => {
    const auto = sim.toggleAutoAim();
    toggleAimBtn.textContent = auto ? 'AIM: AUTO [F]' : 'AIM: MANUAL [F]';
  });

  toggleShakeBtn.addEventListener('click', () => {
    const reduced = feel.toggleReduceShake();
    toggleShakeBtn.textContent = reduced ? 'SHAKE: LOW' : 'SHAKE: 100%';
  });

  toggleAudioBtn.addEventListener('click', () => {
    const muted = audio.toggleMute();
    toggleAudioBtn.textContent = muted ? 'SFX: OFF' : 'SFX: ON';
  });

  const toggleGuideBtn = document.getElementById('toggleGuideBtn');
  const toggleResBtn = document.getElementById('toggleResBtn');
  let ecoResolution = false;

  toggleGuideBtn.addEventListener('click', () => {
    sim.toggleGuide();
    hud.sync(sim);
  });

  toggleResBtn.addEventListener('click', () => {
    ecoResolution = !ecoResolution;
    iso.setResolutionMode(ecoResolution);
    toggleResBtn.textContent = ecoResolution ? 'RES: ECO' : 'RES: HIGH';
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && sim.state === 'PLAYING') {
      sim.togglePause();
      hud.sync(sim);
    }
  });

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (sim.state === 'PLAYING') {
      sim.togglePause();
      hud.sync(sim);
    }
  });

  canvas.addEventListener('webglcontextrestored', () => {
    iso.resize();
  });

  window.addEventListener('resize', () => iso.resize());
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('mousemove', (e) => {
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    const hit = iso.screenToGround(e.clientX, e.clientY);
    if (hit) sim.setCursor(hit.x, hit.z);
  });

  canvas.addEventListener('mousedown', (e) => {
    if (sim.state !== 'PLAYING') return;
    audio.ensureContext();
    const hit = iso.screenToGround(e.clientX, e.clientY);
    if (hit) sim.setCursor(hit.x, hit.z);

    if (e.button === 0) {
      sim.setFiringHeld(true);
      sim.firePrimary();
    } else if (e.button === 2) {
      sim.startCqcOrGrab();
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) sim.setFiringHeld(false);
    else if (e.button === 2) sim.releaseHumanShield();
  });

  const keyMap = {
    KeyW: 'w',
    ArrowUp: 'w',
    KeyS: 's',
    ArrowDown: 's',
    KeyA: 'a',
    ArrowLeft: 'a',
    KeyD: 'd',
    ArrowRight: 'd',
  };

  window.addEventListener('keydown', (e) => {
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      if (sim.state === 'PLAYING' || sim.state === 'PAUSED') {
        e.preventDefault();
        handleTogglePause();
        return;
      }
    }

    if (sim.state === 'TITLE') {
      if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4') {
        const idx = Number(e.code.slice(-1)) - 1;
        if (weaponOrder[idx]) applyWeaponSelection(weaponOrder[idx], false);
        return;
      }
      if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
        e.preventDefault();
        startNewRun();
      }
      return;
    }

    if (sim.state === 'GAME_OVER' || sim.state === 'VICTORY') {
      if (sim.state === 'VICTORY' && e.code === 'KeyE' && !e.repeat) {
        e.preventDefault();
        if (sim.continueEndless()) hud.sync(sim);
        return;
      }
      if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
        if (performance.now() - modalOpenedAt >= 350) {
          e.preventDefault();
          startNewRun();
        }
      }
      return;
    }

    if (sim.state === 'PAUSED') {
      if (e.code === 'KeyF' && !e.repeat) {
        const auto = sim.toggleAutoAim();
        toggleAimBtn.textContent = auto ? 'AIM: AUTO [F]' : 'AIM: MANUAL [F]';
      } else if (e.code === 'KeyH' && !e.repeat) {
        sim.toggleGuide();
        hud.sync(sim);
      }
      return;
    }

    if (keyMap[e.code]) {
      sim.setKeys({ [keyMap[e.code]]: true });
      return;
    }

    if (sim.state === 'PLAYING') {
      if ((e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4') && !e.repeat) {
        const idx = Number(e.code.slice(-1)) - 1;
        if (weaponOrder[idx]) applyWeaponSelection(weaponOrder[idx], true);
      } else if (e.code === 'Space') {
        e.preventDefault();
        sim.triggerSlide();
      } else if (e.code === 'KeyQ' && !e.repeat) {
        sim.startCqcOrGrab();
      } else if (e.code === 'KeyG' && !e.repeat) {
        sim.throwBottle();
      } else if (e.code === 'KeyR' && !e.repeat) {
        sim.reloadOrThrowMag();
      } else if (e.code === 'KeyF' && !e.repeat) {
        const auto = sim.toggleAutoAim();
        toggleAimBtn.textContent = auto ? 'AIM: AUTO [F]' : 'AIM: MANUAL [F]';
      } else if (e.code === 'KeyH' && !e.repeat) {
        sim.toggleGuide();
      }
    } else if (sim.state === 'LEVEL_UP') {
      if (performance.now() - modalOpenedAt < 250) return;
      if (e.code === 'Digit1') handlePickNode(0);
      else if (e.code === 'Digit2') handlePickNode(1);
      else if (e.code === 'Digit3') handlePickNode(2);
      else if (e.code === 'KeyR' && !e.repeat) handleReroll();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (keyMap[e.code]) {
      sim.setKeys({ [keyMap[e.code]]: false });
    } else if (e.code === 'KeyQ') {
      sim.releaseHumanShield();
    }
  });

  function processEvents() {
    const events = sim.consumeEvents();
    for (const ev of events) {
      if (ev.type === 'shot') {
        audio.playShot(ev.weaponId);
        iso.triggerMuzzleFlash(ev.x, ev.z, ev.angle);
      } else if (ev.type === 'hitConfirm') {
        audio.playHitTick(ev.killed);
        const hmPos = sim.player.autoAim
          ? iso.projectToScreen(sim.cursor.x, 0.5, sim.cursor.z)
          : { x: lastMouseX, y: lastMouseY };
        hud.flashHitMarker(ev.killed, hmPos.x, hmPos.y);
      }
      else if (ev.type === 'magThrow') audio.playMagThrow();
      else if (ev.type === 'bottleThrow') audio.playMagThrow();
      else if (ev.type === 'bottleLand') audio.playHitTick(false);
      else if (ev.type === 'screech') audio.playCarAlarm();
      else if (ev.type === 'slide') audio.playSlide();
      else if (ev.type === 'cqc') audio.playCqcShove();
      else if (ev.type === 'carAlarm') audio.playCarAlarm();
      else if (ev.type === 'finisher') audio.playFinisher();
      else if (ev.type === 'wallSlam') {
        audio.playWallSlam();
        iso.spawnShockwave(ev.x, ev.z, 2.2, 0xfacc15);
      } else if (ev.type === 'explosion') {
        audio.playExplosion();
        iso.spawnShockwave(ev.x, ev.z, ev.radius, 0xf97316);
      } else if (ev.type === 'reloadDone') audio.playReload();
      else if (ev.type === 'playerHit') audio.playHit();
      else if (ev.type === 'feel') feel.feedback(ev.tier);
      else if (ev.type === 'callout') hud.spawnCallout(ev.x, ev.z, ev.text, ev.color);
      else if (ev.type === 'circuitChain') hud.flashCircuitChain(ev.nodes);
      else if (ev.type === 'actBanner') hud.showActBanner(ev.title, ev.sub);
      else if (ev.type === 'levelUp') {
        modalOpenedAt = performance.now();
        audio.playLevelUp();
        hud.renderDraft(sim.pendingDraft, sim.equippedNodes, handlePickNode, handleSwapCircuit);
      } else if (ev.type === 'victory') {
        modalOpenedAt = performance.now();
        audio.playVictory();
        if (!recordSaved) {
          saveRunRecord(true);
          recordSaved = true;
        }
      } else if (ev.type === 'gameOver') {
        modalOpenedAt = performance.now();
        audio.playGameOver();
        if (!recordSaved) {
          saveRunRecord(false);
          recordSaved = true;
        }
      }
    }
  }

  let lastNow = performance.now();

  hud.sync(sim);

  iso.renderer.setAnimationLoop(() => {
    const now = performance.now();
    const realDt = Math.min(Math.max((now - lastNow) / 1000, 0), 0.1);
    lastNow = now;
    const feelState = feel.update(realDt);
    const simDt = realDt * feelState.timeScale;

    sim.update(simDt);
    processEvents();
    iso.render(sim, realDt, feelState);
    hud.updateTimers(realDt);
    hud.updateCallouts(realDt, iso);
    hud.updateDiegetic(sim, iso);
    hud.sync(sim);
  });
}
