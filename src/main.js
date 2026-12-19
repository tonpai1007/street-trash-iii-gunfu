import './styles/main.css';
import { consumeFixedSteps } from './core/fixedStep.js';
import { GunFuSimulation } from './systems/simulation.js';
import { GunFuRenderer } from './systems/isoRenderer.js';
import {
  UrbanSoundEngine,
  musicIntensityFor,
  panForOffset,
  proximityVolume,
} from './core/audio.js';
import { FeelController } from './core/feel.js';
import { gamepadToKeys, readGamepad } from './core/gamepad.js';
import { BIND_LABELS, assignBind, codeToActionMap, sanitizeBinds } from './core/binds.js';
import { SPECIALISTS } from './core/specialists.js';
import {
  TouchControls,
  applyTouchSettingsToBody,
  createHaptics,
  cycleTouchSetting,
  detectTouchDevice,
  loadTouchSettings,
  saveTouchSettings,
} from './core/touch.js';
import { GunFuHudController } from './ui/hud.js';

const canvas = document.getElementById('gameCanvas');
const isTouch = detectTouchDevice();
if (isTouch) document.body.classList.add('is-touch');
let touchSettings = loadTouchSettings();
if (isTouch) applyTouchSettingsToBody(touchSettings);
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
  upgrades: { hp: 0, speed: 0, damage: 0, barricade: 0 },
  bestSurvivalSec: null,
  bestSurvivalScore: 0,
};
const sim = new GunFuSimulation({
  seed: urlSeed || undefined,
  meta: storedProfile.upgrades,
  autoShoot: isTouch,
  autoSlide: isTouch && touchSettings.autoSlide,
  autoPickup: isTouch,
});
const audio = new UrbanSoundEngine();
const feel = new FeelController();
const haptics = createHaptics();
haptics.setEnabled(isTouch && touchSettings.haptics);
const hud = new GunFuHudController();
hud.setTouchMode(isTouch);
hud.touchLeftHanded = touchSettings.handedness === 'left';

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

  function refreshAimLabels() {
    toggleAimBtn.textContent = sim.player.autoAim ? 'AIM: AUTO' : 'AIM: MANUAL';
  }

  function toggleAim() {
    sim.toggleAutoAim();
    refreshAimLabels();
  }
  const weaponBtns = Array.from(document.querySelectorAll('.weapon-btn[data-weapon]'));
  const hudWeaponSlots = Array.from(document.querySelectorAll('.hud-weapon-slot'));
  const weaponOrder = ['pistol_9mm', 'breacher_12g', 'pdw_9', 'rifle_308', 'revolver_357'];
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

  let threat = 'normal';
  let pendingSeed;
  const threatBtn = document.getElementById('threatBtn');
  if (threatBtn) {
    threatBtn.addEventListener('click', () => {
      threat = threat === 'normal' ? 'menace' : 'normal';
      const name = threatBtn.querySelector('.weapon-btn-name');
      if (name) name.textContent = threat === 'normal' ? 'THREAT: NORMAL' : 'THREAT: MENACE';
    });
  }
  document.getElementById('dailyBtn')?.addEventListener('click', () => {
    const now = new Date();
    pendingSeed = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
    startNewRun();
  });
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
      sim.kills * 2 +
      sim.wave * 25 +
      Math.floor(sim.elapsed / 10) +
      (won ? 150 : 0) +
      (sim.extractionBonus ? sim.extractionBonus.scrap : 0);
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
    { id: 'barricade', name: 'BARRICADE KIT', desc: '+1 TIMED BARRICADE CHARGE', max: 3 },
  ];
  const SUPPLY_ITEMS = [
    { id: 'hp', name: 'TRAUMA KIT', desc: '+25 MAX HP THIS RUN', cost: 40 },
    { id: 'ammo', name: 'AMMO CACHE', desc: '+12 9MM RESERVE THIS RUN', cost: 30 },
    { id: 'bottle', name: 'MOLOTOV CRATE', desc: '+2 MOLOTOVS THIS RUN', cost: 25 },
  ];
  let selectedSpecialist = 'operator';

  function renderSpecialistRow() {
    const wrap = document.getElementById('specialistSelectRow');
    if (!wrap) return;
    wrap.innerHTML = '';
    for (const spec of SPECIALISTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `weapon-btn${spec.id === selectedSpecialist ? ' is-active' : ''}`;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(spec.id === selectedSpecialist));
      btn.innerHTML =
        `<span class="weapon-btn-name">${spec.name}</span>` +
        `<span class="weapon-btn-meta">${spec.meta}</span>`;
      btn.addEventListener('click', () => {
        selectedSpecialist = spec.id;
        renderSpecialistRow();
      });
      wrap.appendChild(btn);
    }
  }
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

    const supplyWrap = document.getElementById('supplyShop');
    if (!supplyWrap) return;
    supplyWrap.innerHTML = '';
    const boosts = profile.boosts || (profile.boosts = { hp: 0, ammo: 0, bottle: 0 });
    for (const item of SUPPLY_ITEMS) {
      const owned = boosts[item.id] || 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'weapon-btn';
      btn.disabled = profile.scrap < item.cost;
      btn.innerHTML =
        `<span class="weapon-btn-name">${item.name}${owned ? ` ×${owned}` : ''}</span>` +
        `<span class="weapon-btn-meta">${item.desc} · ${item.cost} SCRAP</span>`;
      btn.addEventListener('click', () => {
        if (profile.scrap < item.cost) return;
        profile.scrap -= item.cost;
        boosts[item.id] = owned + 1;
        saveProfile();
        renderMetaShop();
      });
      supplyWrap.appendChild(btn);
    }
  }

  renderMetaShop();
  renderSpecialistRow();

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

  const SAVE_KEY = 'street_trash_iii_save_v1';
  const TUTORIAL_KEY = 'street_trash_iii_tutorial_v1';
  function tutorialSeen() {
    try {
      return localStorage.getItem(TUTORIAL_KEY) === '1';
    } catch {
      return true;
    }
  }
  function markTutorialSeen() {
    try {
      localStorage.setItem(TUTORIAL_KEY, '1');
    } catch {
      // ignore storage restrictions
    }
  }
  function readSave() {
    try {
      return localStorage.getItem(SAVE_KEY);
    } catch {
      return null;
    }
  }
  function refreshContinueBtn() {
    const btn = document.getElementById('continueBtn');
    if (btn) btn.classList.toggle('hidden', !readSave());
  }
  function saveRun() {
    if (!['PLAYING', 'PAUSED', 'LEVEL_UP', 'EXTRACTION'].includes(sim.state)) return;
    try {
      localStorage.setItem(SAVE_KEY, sim.serializeRun());
    } catch {
      // ignore storage restrictions
    }
    refreshContinueBtn();
  }
  function clearSave() {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {
      // ignore storage restrictions
    }
    refreshContinueBtn();
  }

  function startNewRun() {
    audio.ensureContext();
    audio.startMusic();
    audio.startAmbience();
    clearSave();
    recordSaved = false;
    feel.reset();
    hud.clearCallouts();
    sim.threatLevel = threat;
    sim.setSpecialist(selectedSpecialist);
    sim.startRun(pendingSeed, selectedMode);
    pendingSeed = undefined;

    const boosts = profile.boosts || {};
    if (boosts.hp || boosts.ammo || boosts.bottle) {
      if (boosts.hp) {
        sim.player.maxHp += 25 * boosts.hp;
        sim.player.hp += 25 * boosts.hp;
      }
      if (boosts.ammo) {
        sim.player.reserves.pistol_9mm =
          (sim.player.reserves.pistol_9mm || 0) + 12 * boosts.ammo;
      }
      if (boosts.bottle) {
        sim.player.bottles = Math.min(5, (sim.player.bottles || 0) + 2 * boosts.bottle);
      }
      profile.boosts = { hp: 0, ammo: 0, bottle: 0 };
      saveProfile();
      renderMetaShop();
    }
    iso.rebuildArena(sim.obstacles, sim.oilSlicks, sim.arenaHalf, sim.act === 3, sim.roomIndex);
    console.info(`STREET TRASH III run seed: ${sim.runSeed} mode: ${sim.mode}`);
    const firstRun = !tutorialSeen();
    sim.friendlyStart = firstRun;
    if (firstRun) {
      sim.guide.visible = true;
      markTutorialSeen();
    }
    const objective =
      sim.mode === 'survival'
        ? 'SURVIVE THE STREETS'
        : sim.altObjective
          ? 'HOLD THE PLAZA ZONE 12s'
          : `FIND ${sim.fusesTotal} LIFT FUSES`;
    hud.showObjectiveCard(firstRun ? 'FIRST PATROL' : 'OBJECTIVE', objective);
    refreshAimLabels();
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
    if (paused) {
      saveRun();
      renderBindList();
      if (resumeBtn) resumeBtn.focus();
    }
  }

  document.getElementById('startGameBtn').addEventListener('click', startNewRun);
  document.getElementById('restartBtn').addEventListener('click', startNewRun);
  document.getElementById('continueBtn')?.addEventListener('click', () => {
    const raw = readSave();
    if (!raw || !sim.restoreRun(raw)) return;
    audio.ensureContext();
    audio.startMusic();
    audio.startAmbience();
    recordSaved = false;
    feel.reset();
    hud.clearCallouts();
    iso.rebuildArena(sim.obstacles, sim.oilSlicks, sim.arenaHalf, sim.act === 3, sim.roomIndex);
    hud.sync(sim);
  });
  refreshContinueBtn();
  document.getElementById('endlessBtn')?.addEventListener('click', () => {
    if (sim.continueEndless()) hud.sync(sim);
  });
  document.getElementById('pauseRestartBtn').addEventListener('click', startNewRun);
  document.getElementById('pauseBtn').addEventListener('click', handleTogglePause);
  resumeBtn.addEventListener('click', handleTogglePause);
  document.getElementById('rerollBtn').addEventListener('click', handleReroll);

  const bankBtn = document.getElementById('bankBtn');
  const pushBtn = document.getElementById('pushBtn');
  if (bankBtn) {
    bankBtn.addEventListener('click', () => {
      sim.bankExtraction();
      hud.sync(sim);
    });
  }
  if (pushBtn) {
    pushBtn.addEventListener('click', () => {
      sim.pushExtraction();
      hud.sync(sim);
    });
  }

  toggleAimBtn.addEventListener('click', toggleAim);

  toggleShakeBtn.addEventListener('click', () => {
    const reduced = feel.toggleReduceShake();
    toggleShakeBtn.textContent = reduced ? 'SHAKE: LOW' : 'SHAKE: 100%';
  });

  let reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const toggleMotionBtn = document.getElementById('toggleMotionBtn');
  function applyMotionMode() {
    feel.setReduceShake(reducedMotion);
    iso.setRainEnabled(!reducedMotion);
    if (toggleMotionBtn) {
      toggleMotionBtn.textContent = reducedMotion ? 'MOTION: REDUCED' : 'MOTION: FULL';
    }
    toggleShakeBtn.textContent = feel.reduceShake ? 'SHAKE: LOW' : 'SHAKE: 100%';
  }
  toggleMotionBtn?.addEventListener('click', () => {
    reducedMotion = !reducedMotion;
    applyMotionMode();
  });
  applyMotionMode();

  toggleAudioBtn.addEventListener('click', () => {
    const muted = audio.toggleMute();
    toggleAudioBtn.textContent = muted ? 'SFX: OFF' : 'SFX: ON';
  });

  const toggleGuideBtn = document.getElementById('toggleGuideBtn');
  const toggleResBtn = document.getElementById('toggleResBtn');
  // Touch devices start in ECO pixel ratio to protect mobile frame rate.
  let ecoResolution = isTouch;
  if (ecoResolution) {
    iso.setResolutionMode(true);
    toggleResBtn.textContent = 'RES: ECO';
  }

  toggleGuideBtn.addEventListener('click', () => {
    sim.toggleGuide();
    hud.sync(sim);
  });

  toggleResBtn.addEventListener('click', () => {
    ecoResolution = !ecoResolution;
    iso.setResolutionMode(ecoResolution);
    toggleResBtn.textContent = ecoResolution ? 'RES: ECO' : 'RES: HIGH';
  });

  const toggleTelegraphBtn = document.getElementById('toggleTelegraphBtn');
  let telegraphMode = 'color';
  toggleTelegraphBtn?.addEventListener('click', () => {
    telegraphMode = telegraphMode === 'color' ? 'contrast' : 'color';
    iso.setTelegraphMode(telegraphMode);
    toggleTelegraphBtn.textContent =
      telegraphMode === 'color' ? 'TELEGRAPH: COLOR' : 'TELEGRAPH: CONTRAST';
  });

  document.getElementById('musicVolume')?.addEventListener('input', (e) => {
    audio.setMusicVolume(Number(e.target.value) / 100);
  });

  // Keep the screen awake while playing on touch devices (screen wake lock).
  let wakeLock = null;
  let wakeLockPending = false;
  let wakeLockWanted = false;
  const releaseScreenWakeLock = () => {
    if (!wakeLock) return;
    const lock = wakeLock;
    wakeLock = null;
    try {
      const pending = lock.release();
      if (pending?.catch) pending.catch(() => {});
    } catch {
      // ignore release errors
    }
  };
  function updateWakeLock(wanted) {
    wakeLockWanted = Boolean(wanted) && isTouch && !document.hidden;
    if (!wakeLockWanted) {
      releaseScreenWakeLock();
      return;
    }
    if (wakeLock || wakeLockPending || !navigator.wakeLock?.request) return;
    wakeLockPending = true;
    navigator.wakeLock
      .request('screen')
      .then((lock) => {
        wakeLockPending = false;
        if (!wakeLockWanted) {
          try {
            const p = lock.release();
            if (p?.catch) p.catch(() => {});
          } catch {
            // ignore release errors
          }
          return;
        }
        wakeLock = lock;
        lock.addEventListener?.('release', () => {
          if (wakeLock === lock) wakeLock = null;
        });
      })
      .catch(() => {
        wakeLockPending = false;
      });
  }

  function handleAppBackground(hidden) {
    if (hidden) {
      audio.setSuspended(true);
      updateWakeLock(false);
      if (sim.state === 'PLAYING') {
        sim.togglePause();
        hud.sync(sim);
        saveRun();
      }
    } else {
      audio.setSuspended(false);
      updateWakeLock(sim.state === 'PLAYING');
    }
  }

  document.addEventListener('visibilitychange', () => handleAppBackground(document.hidden));
  window.addEventListener('pagehide', () => {
    saveRun();
    audio.setSuspended(true);
    updateWakeLock(false);
  });
  window.addEventListener('pageshow', () => {
    if (!document.hidden) {
      audio.setSuspended(false);
      updateWakeLock(sim.state === 'PLAYING');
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
  window.addEventListener('beforeunload', () => saveRun());
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  function aimAt(clientX, clientY) {
    lastMouseX = clientX;
    lastMouseY = clientY;
    const hit = iso.screenToGround(clientX, clientY);
    if (hit) sim.setCursor(hit.x, hit.z);
    return hit;
  }

  let touchControls = null;
  if (isTouch) {
    touchControls = new TouchControls({
      canvas,
      setKeys: (keys) => sim.setKeys(keys),
      settings: touchSettings,
      onAction: (action) => {
        audio.ensureContext();
        if (sim.state !== 'PLAYING') return;
        if (action === 'slide') sim.triggerSlide();
        else if (action === 'cqc') sim.startCqcOrGrab();
        else if (action === 'reload') sim.reloadOrThrowMag();
        else if (action === 'bottle') sim.throwBottle();
        else if (action === 'focus') sim.triggerFocus();
        else if (action === 'barricade') sim.placeBarricade();
        else if (action === 'swap') cycleWeapon(1);
      },
      onRelease: (action) => {
        if (action === 'cqc') sim.releaseHumanShield();
      },
    });
  }

  function refreshTouchSettingLabels() {
    const setLabel = (id, text) => {
      const btn = document.getElementById(id);
      if (btn) btn.textContent = text;
    };
    setLabel('touchHandBtn', `HAND: ${touchSettings.handedness === 'left' ? 'LEFT' : 'RIGHT'}`);
    setLabel('touchSizeBtn', `SIZE: ${touchSettings.size.toUpperCase()}`);
    setLabel('touchOpacityBtn', `OPACITY: ${touchSettings.opacity.toUpperCase()}`);
    setLabel('touchSensBtn', `STICK: ${touchSettings.sensitivity.toUpperCase()}`);
    setLabel('touchHapticsBtn', `HAPTICS: ${touchSettings.haptics ? 'ON' : 'OFF'}`);
    setLabel('touchAutoSlideBtn', `AUTO-SLIDE: ${touchSettings.autoSlide ? 'ON' : 'OFF'}`);
  }

  function applyTouchSettingsRuntime() {
    if (!isTouch) return;
    applyTouchSettingsToBody(touchSettings);
    if (touchControls) touchControls.setSettings(touchSettings);
    sim.autoSlide = touchSettings.autoSlide;
    haptics.setEnabled(touchSettings.haptics);
    hud.touchLeftHanded = touchSettings.handedness === 'left';
    refreshTouchSettingLabels();
  }

  const touchSettingButtons = [
    ['touchHandBtn', 'handedness'],
    ['touchSizeBtn', 'size'],
    ['touchOpacityBtn', 'opacity'],
    ['touchSensBtn', 'sensitivity'],
    ['touchHapticsBtn', 'haptics'],
    ['touchAutoSlideBtn', 'autoSlide'],
  ];
  for (const [id, key] of touchSettingButtons) {
    const btn = document.getElementById(id);
    if (!btn) continue;
    btn.addEventListener('click', () => {
      touchSettings = cycleTouchSetting(touchSettings, key);
      saveTouchSettings(touchSettings);
      applyTouchSettingsRuntime();
    });
  }
  if (isTouch) applyTouchSettingsRuntime();

  canvas.addEventListener('mousemove', (e) => {
    aimAt(e.clientX, e.clientY);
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

  const BINDS_KEY = 'street_trash_iii_binds_v1';
  function loadBinds() {
    try {
      const raw = localStorage.getItem(BINDS_KEY);
      return sanitizeBinds(raw ? JSON.parse(raw) : {});
    } catch {
      return sanitizeBinds({});
    }
  }
  let binds = loadBinds();
  let codeToAction = codeToActionMap(binds);
  let capturingAction = null;

  function saveBinds() {
    try {
      localStorage.setItem(BINDS_KEY, JSON.stringify(binds));
    } catch {
      // ignore storage restrictions
    }
  }

  function beginRebind(action) {
    capturingAction = action;
    document.getElementById('bindHint')?.classList.remove('hidden');
  }

  function finishRebind(code) {
    if (capturingAction && code) {
      binds = assignBind(binds, capturingAction, code);
      saveBinds();
      codeToAction = codeToActionMap(binds);
    }
    capturingAction = null;
    document.getElementById('bindHint')?.classList.add('hidden');
    hud.renderBinds(BIND_LABELS, binds, beginRebind);
  }

  function renderBindList() {
    hud.renderBinds(BIND_LABELS, binds, beginRebind);
  }

  window.addEventListener('keydown', (e) => {
    if (capturingAction) {
      e.preventDefault();
      finishRebind(e.code === 'Escape' ? null : e.code);
      return;
    }

    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      if (sim.state === 'PLAYING' || sim.state === 'PAUSED') {
        e.preventDefault();
        handleTogglePause();
        return;
      }
    }

    if (sim.state === 'TITLE') {
      if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4' || e.code === 'Digit5') {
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

    if (sim.state === 'EXTRACTION') {
      if (e.code === 'KeyB') {
        e.preventDefault();
        sim.bankExtraction();
        hud.sync(sim);
      } else if (e.code === 'KeyP') {
        e.preventDefault();
        sim.pushExtraction();
        hud.sync(sim);
      }
      return;
    }

    if (sim.state === 'PAUSED') {
      const action = codeToAction[e.code];
      if (action === 'aim' && !e.repeat) {
        toggleAim();
      } else if (action === 'guide' && !e.repeat) {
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
      const action = codeToAction[e.code];
      if (
        (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4' || e.code === 'Digit5') &&
        !e.repeat
      ) {
        const idx = Number(e.code.slice(-1)) - 1;
        if (weaponOrder[idx]) applyWeaponSelection(weaponOrder[idx], true);
      } else if (action === 'slide') {
        e.preventDefault();
        sim.triggerSlide();
      } else if (action === 'cqc' && !e.repeat) {
        sim.startCqcOrGrab();
      } else if (action === 'bottle' && !e.repeat) {
        sim.throwBottle();
      } else if (action === 'focus' && !e.repeat) {
        sim.triggerFocus();
      } else if (action === 'barricade' && !e.repeat) {
        sim.placeBarricade();
      } else if (action === 'switch' && !e.repeat) {
        sim.switchSpecialist();
      } else if (action === 'reload' && !e.repeat) {
        sim.reloadOrThrowMag();
      } else if (action === 'aim' && !e.repeat) {
        toggleAim();
      } else if (action === 'guide' && !e.repeat) {
        sim.toggleGuide();
      }
    } else if (sim.state === 'LEVEL_UP') {
      if (performance.now() - modalOpenedAt < 250) return;
      if (e.code === 'Digit1') handlePickNode(0);
      else if (e.code === 'Digit2') handlePickNode(1);
      else if (e.code === 'Digit3') handlePickNode(2);
      else if (codeToAction[e.code] === 'reload' && !e.repeat) handleReroll();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (keyMap[e.code]) {
      sim.setKeys({ [keyMap[e.code]]: false });
    } else if (codeToAction[e.code] === 'cqc') {
      sim.releaseHumanShield();
    }
  });

  function processEvents() {
    const events = sim.consumeEvents();
    for (const ev of events) {
      if (ev.type === 'shot') {
        audio.playShot(ev.weaponId, panForOffset(ev.x - sim.player.x, ev.z - sim.player.z));
        haptics.pulse('shot');
        iso.triggerMuzzleFlash(ev.x, ev.z, ev.angle);
      } else if (ev.type === 'hitConfirm') {
        audio.playHitTick(ev.killed);
        haptics.pulse(ev.killed ? 'kill' : 'hit');
        const hmPos = sim.autoShoot
          ? iso.projectToScreen(ev.x ?? sim.cursor.x, 0.8, ev.z ?? sim.cursor.z)
          : sim.player.autoAim
            ? iso.projectToScreen(sim.cursor.x, 0.5, sim.cursor.z)
            : { x: lastMouseX, y: lastMouseY };
        hud.flashHitMarker(ev.killed, hmPos.x, hmPos.y);
        if (ev.x !== undefined) {
          iso.spawnImpact(ev.x, ev.z, ev.killed ? 0x991b1b : 0x7f1d1d, ev.killed ? 10 : 5);
        }
      }
      else if (ev.type === 'magThrow') audio.playMagThrow();
      else if (ev.type === 'bottleThrow') {
        audio.playMagThrow();
        haptics.pulse('throw');
      }
      else if (ev.type === 'bottleLand') {
        audio.playHitTick(false);
        iso.spawnImpact(ev.x, ev.z, 0xfb923c, 8);
      }
      else if (ev.type === 'acidSpit') audio.playMagThrow();
      else if (ev.type === 'screech')
        audio.playCarAlarm(panForOffset(ev.x - sim.player.x, ev.z - sim.player.z));
      else if (ev.type === 'slide') {
        audio.playSlide();
        haptics.pulse('slide');
      }
      else if (ev.type === 'cqc') {
        audio.playCqcShove();
        haptics.pulse('shove');
      }
      else if (ev.type === 'carAlarm')
        audio.playCarAlarm(panForOffset(ev.x - sim.player.x, ev.z - sim.player.z));
      else if (ev.type === 'finisher') {
        audio.playFinisher();
        haptics.pulse('finisher');
      }
      else if (ev.type === 'wallSlam') {
        audio.playWallSlam(panForOffset(ev.x - sim.player.x, ev.z - sim.player.z));
        haptics.pulse('slam');
        iso.spawnShockwave(ev.x, ev.z, 2.2, 0xfacc15);
        iso.spawnImpact(ev.x, ev.z, 0xfacc15, 8);
      } else if (ev.type === 'explosion') {
        audio.playExplosion(panForOffset(ev.x - sim.player.x, ev.z - sim.player.z));
        haptics.pulse('explosion');
        iso.spawnShockwave(ev.x, ev.z, ev.radius, 0xf97316);
        iso.spawnImpact(ev.x, ev.z, 0xf97316, 12);
      } else if (ev.type === 'reloadDone') audio.playReload();
      else if (ev.type === 'playerHit') {
        audio.playHit();
        haptics.pulse('hurt');
      }
      else if (ev.type === 'feel') feel.feedback(ev.tier);
      else if (ev.type === 'callout') hud.spawnCallout(ev.x, ev.z, ev.text, ev.color);
      else if (ev.type === 'circuitChain') hud.flashCircuitChain(ev.nodes);
      else if (ev.type === 'roomChanged') {
        iso.rebuildArena(sim.obstacles, sim.oilSlicks, sim.arenaHalf, false, ev.roomIndex);
        iso.camTarget.x = sim.player.x;
        iso.camTarget.z = sim.player.z;
      } else if (ev.type === 'rankChange') {
        if (ev.dropped) audio.playRankDown();
        else audio.playRankUp();
        hud.showRankStamp(ev.rank, ev.dropped);
      } else if (ev.type === 'witchTime') {
        audio.playWitchTime();
        hud.showWitchTime(450);
      } else if (ev.type === 'focusStart') {
        audio.playWitchTime();
        hud.showWitchTime(2000);
      } else if (ev.type === 'specialistSwitch') {
        audio.playWitchTime();
        iso.spawnShockwave(ev.x, ev.z, 1.6, 0x38bdf8);
      } else if (ev.type === 'parry') {
        audio.playParry();
        iso.spawnShockwave(ev.x, ev.z, ev.perfect ? 1.8 : 1.1, ev.perfect ? 0x4ade80 : 0x94a3b8);
      } else if (ev.type === 'stomp') {
        audio.playWallSlam();
        iso.spawnShockwave(ev.x, ev.z, 1.4, 0xf97316);
      } else if (ev.type === 'playerBitten') {
        audio.playHit();
        haptics.pulse('hurt');
      } else if (ev.type === 'knockdown') {
        audio.playHit();
        haptics.pulse('hurt');
      } else if (ev.type === 'barricade') {
        audio.playWallSlam();
        haptics.pulse('wall');
        iso.rebuildArena(sim.obstacles, sim.oilSlicks, sim.arenaHalf, sim.act === 3, sim.roomIndex);
      } else if (ev.type === 'barricadeDown') {
        iso.rebuildArena(sim.obstacles, sim.oilSlicks, sim.arenaHalf, sim.act === 3, sim.roomIndex);
      } else if (ev.type === 'weaponJam') {
        audio.playHitTick(false);
        haptics.pulse('jam');
      } else if (ev.type === 'meleeSwing') {
        audio.playMelee();
        haptics.pulse('melee');
      } else if (ev.type === 'meleePickup') {
        audio.playHitTick(false);
      }
      else if (ev.type === 'actBanner') hud.showActBanner(ev.title, ev.sub);
      else if (ev.type === 'levelUp') {
        modalOpenedAt = performance.now();
        audio.playLevelUp();
        hud.renderDraft(sim.pendingDraft, sim.equippedNodes, handlePickNode, handleSwapCircuit);
      } else if (ev.type === 'victory') {
        audio.stopMusic();
        clearSave();
        modalOpenedAt = performance.now();
        audio.playVictory();
        if (!recordSaved) {
          saveRunRecord(true);
          recordSaved = true;
        }
      } else if (ev.type === 'gameOver') {
        audio.stopMusic();
        clearSave();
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
  let simAccumulator = 0;
  const FIXED_STEP = 1 / 60;
  const MAX_STEPS_PER_FRAME = 5;
  let lastWakeWanted = false;

  let padPrev = {};
  let groanTimer = 1.5;
  function cycleWeapon(dir) {
    const idx = weaponOrder.indexOf(sim.player.weaponId);
    const next = weaponOrder[(idx + dir + weaponOrder.length) % weaponOrder.length];
    applyWeaponSelection(next, true);
  }

  function pollGamepad() {
    if (!navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    const pad = pads && Array.from(pads).find((pd) => pd && pd.connected);
    if (!pad || sim.state !== 'PLAYING') {
      padPrev = {};
      return;
    }
    const st = readGamepad(pad);
    if (!st) return;

    const keys = gamepadToKeys(st);
    const anyKey = keys.w || keys.a || keys.s || keys.d;
    if (anyKey || padPrev.moveActive) sim.setKeys(keys);
    if (st.aimX !== 0 || st.aimZ !== 0) {
      sim.setCursor(sim.player.x + st.aimX * 10, sim.player.z + st.aimZ * 10);
    }

    const edge = (name) => st.buttons[name] && !padPrev[name];
    if (edge('slide')) sim.triggerSlide();
    if (edge('cqc')) sim.startCqcOrGrab();
    if (!st.buttons.cqc && padPrev.cqc) sim.releaseHumanShield();
    if (edge('reload')) sim.reloadOrThrowMag();
    if (edge('bottle')) sim.throwBottle();
    if (edge('pause')) handleTogglePause();
    if (edge('nextWeapon')) cycleWeapon(1);
    if (edge('prevWeapon')) cycleWeapon(-1);
    if (edge('focus')) sim.triggerFocus();
    if (edge('switch')) sim.switchSpecialist();

    sim.setFiringHeld(st.fire);
    if (st.fire) sim.firePrimary();
    padPrev = { ...st.buttons, moveActive: anyKey };
  }

  hud.sync(sim);

  iso.renderer.setAnimationLoop(() => {
    const now = performance.now();
    const realDt = Math.min(Math.max((now - lastNow) / 1000, 0), 0.1);
    lastNow = now;
    const feelState = feel.update(realDt);
    const simDt = realDt * feelState.timeScale;

    pollGamepad();
    if (touchControls) {
      touchControls.setEnabled(sim.state === 'PLAYING');
      touchControls.setActionCounts({
        bottle: sim.player.bottles,
        barricade: sim.player.barricades,
      });
    }
    simAccumulator += simDt;
    if (sim.state !== 'PLAYING') simAccumulator = 0;
    const fixed = consumeFixedSteps(simAccumulator, 0, FIXED_STEP, MAX_STEPS_PER_FRAME);
    simAccumulator = fixed.remainder;
    for (let s = 0; s < fixed.steps; s += 1) {
      sim.update(FIXED_STEP);
      if (sim.state !== 'PLAYING') {
        simAccumulator = 0;
        break;
      }
    }
    const shouldWake = sim.state === 'PLAYING';
    if (shouldWake !== lastWakeWanted) {
      lastWakeWanted = shouldWake;
      updateWakeLock(shouldWake);
    }

    if (sim.state === 'PLAYING') {
      const boss = sim.getActiveBoss();
      let nearest = Infinity;
      let nearestEnemy = null;
      for (const e of sim.enemies) {
        const d = Math.hypot(e.x - sim.player.x, e.z - sim.player.z);
        if (d < nearest) {
          nearest = d;
          nearestEnemy = e;
        }
      }
      audio.setMusicIntensity(
        musicIntensityFor({
          bossActive: Boolean(boss),
          hpRatio: sim.player.hp / sim.player.maxHp,
          grabbed: Boolean(sim.player.grabbedBy),
          nearestEnemyDist: nearest,
          rankMin: sim.getRank().min,
        })
      );
      audio.setMusicMood(sim.act === 3 ? 'boss' : 'street');

      groanTimer -= realDt;
      if (groanTimer <= 0) {
        groanTimer = 1.6 + Math.random() * 1.6;
        if (nearestEnemy && nearest < 18) {
          audio.playGroan({
            volume: proximityVolume(nearest),
            pan: panForOffset(nearestEnemy.x - sim.player.x, nearestEnemy.z - sim.player.z),
            pitch:
              nearestEnemy.type === 'boss'
                ? 45
                : nearestEnemy.type === 'bruiser'
                  ? 60
                  : nearestEnemy.type === 'sprinter'
                    ? 120
                    : 90,
          });
        }
      }
    } else if (sim.state === 'PAUSED' || sim.state === 'LEVEL_UP' || sim.state === 'EXTRACTION') {
      audio.setMusicIntensity(0);
    }

    processEvents();
    iso.render(sim, realDt, feelState);
    hud.updateTimers(realDt);
    hud.updateCallouts(realDt, iso);
    hud.updateDiegetic(sim, iso);
    hud.sync(sim);
  });

  // PWA: install prompt on the title screen + offline shell service worker in production builds.
  const installBtn = document.getElementById('installBtn');
  let deferredInstallPrompt = null;
  const isStandalonePwa = () =>
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    window.navigator.standalone === true;
  const isIosDevice = () => {
    const ua = navigator.userAgent || '';
    return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  };
  if (isStandalonePwa()) {
    installBtn?.classList.add('hidden');
  } else if (isIosDevice() && installBtn) {
    // iOS Safari has no install prompt event: show the Share sheet hint instead.
    installBtn.textContent = 'INSTALL: SHARE > ADD TO HOME';
    installBtn.classList.remove('hidden');
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    if (isStandalonePwa()) return;
    e.preventDefault();
    deferredInstallPrompt = e;
    if (installBtn) installBtn.textContent = 'INSTALL APP';
    installBtn?.classList.remove('hidden');
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installBtn?.classList.add('hidden');
  });
  installBtn?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } catch {
      // ignore prompt errors
    }
    deferredInstallPrompt = null;
    installBtn.classList.add('hidden');
  });
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
      .catch(() => {});
  }
}
