/**
 * Mobile touch controls: left-side dynamic stick for movement plus a compact
 * action bar (RELOAD / SLIDE / CQC, with a MORE tray for extras). Aiming and
 * firing are automatic in touch mode (see GunFuSimulation.autoShoot), so the
 * player only moves and taps actions. Pure mapping helpers stay exported so
 * they are testable without a browser.
 */

export const STICK_RADIUS = 56;
export const STICK_KEY_THRESHOLD = 0.35;
export const MOVE_ZONE_RATIO = 0.5;

export const TOUCH_SETTINGS_KEY = 'street_trash_iii_touch_v1';
export const DEFAULT_TOUCH_SETTINGS = Object.freeze({
  handedness: 'right',
  size: 'medium',
  opacity: 'medium',
  sensitivity: 'normal',
  haptics: true,
  autoSlide: true,
});

export const TOUCH_SETTING_CYCLES = {
  handedness: ['right', 'left'],
  size: ['small', 'medium', 'large'],
  opacity: ['low', 'medium', 'full'],
  sensitivity: ['low', 'normal', 'high'],
  haptics: [true, false],
  autoSlide: [true, false],
};

export const TOUCH_SENSITIVITY = {
  low: 0.5,
  normal: STICK_KEY_THRESHOLD,
  high: 0.22,
};

export const TOUCH_BUTTON_SCALES = {
  small: 0.88,
  medium: 1,
  large: 1.14,
};

export const TOUCH_OPACITY = {
  low: 0.55,
  medium: 0.78,
  full: 0.96,
};

export function normalizeTouchSettings(raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const pick = (key, fallback) =>
    TOUCH_SETTING_CYCLES[key].includes(input[key]) ? input[key] : fallback;
  return {
    handedness: pick('handedness', DEFAULT_TOUCH_SETTINGS.handedness),
    size: pick('size', DEFAULT_TOUCH_SETTINGS.size),
    opacity: pick('opacity', DEFAULT_TOUCH_SETTINGS.opacity),
    sensitivity: pick('sensitivity', DEFAULT_TOUCH_SETTINGS.sensitivity),
    haptics: pick('haptics', DEFAULT_TOUCH_SETTINGS.haptics),
    autoSlide: pick('autoSlide', DEFAULT_TOUCH_SETTINGS.autoSlide),
  };
}

export function loadTouchSettings(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!storage) return { ...DEFAULT_TOUCH_SETTINGS };
  try {
    const raw = storage.getItem(TOUCH_SETTINGS_KEY);
    return raw ? normalizeTouchSettings(JSON.parse(raw)) : { ...DEFAULT_TOUCH_SETTINGS };
  } catch {
    return { ...DEFAULT_TOUCH_SETTINGS };
  }
}

export function saveTouchSettings(
  settings,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalized = normalizeTouchSettings(settings);
  try {
    storage?.setItem(TOUCH_SETTINGS_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage restrictions
  }
  return normalized;
}

export function cycleTouchSetting(settings, key) {
  const normalized = normalizeTouchSettings(settings);
  const cycle = TOUCH_SETTING_CYCLES[key];
  if (!cycle) return normalized;
  const idx = Math.max(0, cycle.indexOf(normalized[key]));
  return normalizeTouchSettings({
    ...normalized,
    [key]: cycle[(idx + 1) % cycle.length],
  });
}

export function applyTouchSettingsToBody(settings, body = typeof document !== 'undefined' ? document.body : null) {
  if (!body) return;
  const normalized = normalizeTouchSettings(settings);
  body.classList?.toggle('touch-left-handed', normalized.handedness === 'left');
  const style = body.style;
  if (style?.setProperty) {
    style.setProperty('--touch-btn-scale', String(TOUCH_BUTTON_SCALES[normalized.size]));
    style.setProperty('--touch-btn-opacity', String(TOUCH_OPACITY[normalized.opacity]));
  }
}

// Haptic patterns (ms) with per-kind cooldowns so auto-fire cannot spam vibration.
export const HAPTIC_PATTERNS = {
  shot: { pattern: 8, gap: 45 },
  hit: { pattern: 10, gap: 35 },
  kill: { pattern: [12, 24, 20], gap: 60 },
  jam: { pattern: [35, 40, 35], gap: 150 },
  shove: { pattern: 18, gap: 70 },
  slam: { pattern: [18, 20, 30], gap: 90 },
  hurt: { pattern: [40, 30, 40], gap: 160 },
  slide: { pattern: 12, gap: 100 },
  throw: { pattern: 10, gap: 80 },
  wall: { pattern: 16, gap: 100 },
  melee: { pattern: 14, gap: 60 },
  finisher: { pattern: [15, 25, 25], gap: 120 },
  explosion: { pattern: [30, 30, 45], gap: 150 },
};

export function createHaptics({
  vibrate = (pattern) => {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      // Avoid a blocked-call console error before the first user gesture.
      if (navigator.userActivation && navigator.userActivation.hasBeenActive === false) {
        return false;
      }
      try {
        return navigator.vibrate(pattern);
      } catch {
        return false;
      }
    }
    return false;
  },
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
} = {}) {
  let enabled = true;
  const lastAt = {};
  return {
    setEnabled(value) {
      enabled = Boolean(value);
    },
    isEnabled() {
      return enabled;
    },
    pulse(kind) {
      if (!enabled) return false;
      const spec = HAPTIC_PATTERNS[kind];
      if (!spec) return false;
      const t = now();
      if (lastAt[kind] !== undefined && t - lastAt[kind] < spec.gap) return false;
      lastAt[kind] = t;
      return Boolean(vibrate(spec.pattern));
    },
  };
}

// Always-visible tap actions.
export const PRIMARY_BUTTONS = [
  { action: 'reload', label: 'RELOAD', aria: 'Reload, clear jam, or throw magazine' },
  { action: 'slide', label: 'SLIDE', aria: 'Knee slide' },
  { action: 'cqc', label: 'CQC', aria: 'CQC shove or hold for human shield' },
];

// Situational actions tucked behind the MORE toggle.
export const EXTRA_BUTTONS = [
  { action: 'focus', label: 'FOCUS', aria: 'Focus burst' },
  { action: 'barricade', label: 'WALL', aria: 'Place barricade' },
  { action: 'swap', label: 'SWAP', aria: 'Cycle firearm' },
  { action: 'bottle', label: 'MOLOTOV', aria: 'Throw molotov firebomb' },
];

/** Normalize a drag delta (pixels from stick origin) into the WASD key model. */
export function stickVectorToKeys(dx, dy, radius = STICK_RADIUS, threshold = STICK_KEY_THRESHOLD) {
  const nx = Math.max(-1, Math.min(1, dx / radius));
  const ny = Math.max(-1, Math.min(1, dy / radius));
  return {
    w: ny < -threshold,
    s: ny > threshold,
    a: nx < -threshold,
    d: nx > threshold,
  };
}

/** Left-handed layout mirrors the move zone to the right half of the viewport. */
export function touchZoneFor(clientX, viewportWidth, ratio = MOVE_ZONE_RATIO, handedness = 'right') {
  const move = handedness === 'left'
    ? clientX > viewportWidth * (1 - ratio)
    : clientX < viewportWidth * ratio;
  return move ? 'move' : 'free';
}

/**
 * True for the mobile build / touch-first devices. `?touch=1|0` overrides
 * everything for debugging; buildTarget comes from VITE_GAME_TARGET
 * (`mobile` or `pc` builds via .env.mobile / .env.pc).
 */
export function detectTouchDevice(
  win = typeof window !== 'undefined' ? window : undefined,
  buildTarget = import.meta.env?.VITE_GAME_TARGET
) {
  if (!win) return false;
  try {
    const override = new URLSearchParams(win.location?.search || '').get('touch');
    if (override === '1') return true;
    if (override === '0') return false;
  } catch {
    // ignore URL parsing restrictions
  }
  if (buildTarget === 'mobile') return true;
  if (buildTarget === 'pc') return false;
  const hasMatchMedia = typeof win.matchMedia === 'function';
  const coarse = hasMatchMedia && win.matchMedia('(pointer: coarse)').matches;
  const anyFine = hasMatchMedia && win.matchMedia('(any-pointer: fine)').matches;
  const touchPoints = win.navigator?.maxTouchPoints || 0;
  return Boolean(coarse || (touchPoints > 0 && !anyFine));
}

export class TouchControls {
  constructor({
    canvas,
    setKeys,
    onAction = () => {},
    onRelease = () => {},
    settings = DEFAULT_TOUCH_SETTINGS,
  }) {
    this.canvas = canvas;
    this.setKeys = setKeys;
    this.onAction = onAction;
    this.onRelease = onRelease;
    this.settings = normalizeTouchSettings(settings);

    this.enabled = false;
    this.extrasOpen = false;
    this.actionCounts = {};
    this.moveTouchId = null;
    this.stickOrigin = { x: 0, y: 0 };

    this.root = document.createElement('div');
    this.root.id = 'touchLayer';
    this.root.className = 'touch-layer hidden';
    this.root.setAttribute('aria-hidden', 'true');

    this.stickEl = document.createElement('div');
    this.stickEl.className = 'touch-stick hidden';
    const knob = document.createElement('div');
    knob.className = 'touch-stick-knob';
    this.stickEl.appendChild(knob);
    this.knobEl = knob;
    this.root.appendChild(this.stickEl);

    const actionsEl = document.createElement('div');
    actionsEl.className = 'touch-actions';

    const extrasRow = document.createElement('div');
    extrasRow.className = 'touch-row touch-extras-row';
    this.extraButtons = EXTRA_BUTTONS.map((def) => this.buildButton(def, 'touch-extra'));
    for (const btn of this.extraButtons) extrasRow.appendChild(btn);

    this.moreBtn = document.createElement('button');
    this.moreBtn.type = 'button';
    this.moreBtn.className = 'touch-btn touch-more';
    this.moreBtn.textContent = 'MORE';
    this.moreBtn.setAttribute('aria-label', 'Show or hide extra actions');
    this.moreBtn.setAttribute('aria-expanded', 'false');
    this.moreBtn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      if (!this.enabled) return;
      this.setExtrasOpen(!this.extrasOpen);
    });
    this.moreBtn.addEventListener('contextmenu', (e) => e.preventDefault());
    extrasRow.appendChild(this.moreBtn);

    const primaryRow = document.createElement('div');
    primaryRow.className = 'touch-row touch-primary-row';
    this.primaryButtons = PRIMARY_BUTTONS.map((def) => this.buildButton(def, ''));
    for (const btn of this.primaryButtons) primaryRow.appendChild(btn);

    actionsEl.appendChild(extrasRow);
    actionsEl.appendChild(primaryRow);
    this.root.appendChild(actionsEl);
    document.body.appendChild(this.root);

    this.actionButtons = [...this.extraButtons, ...this.primaryButtons];
    this.setExtrasOpen(false);

    this.canvas.addEventListener('touchstart', (e) => this.handleStart(e), { passive: false });
    this.canvas.addEventListener('touchmove', (e) => this.handleMove(e), { passive: false });
    this.canvas.addEventListener('touchend', (e) => this.handleEnd(e), { passive: false });
    this.canvas.addEventListener('touchcancel', (e) => this.handleEnd(e), { passive: false });
  }

  buildButton(def, extraClass) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `touch-btn${extraClass ? ` ${extraClass}` : ''}`;
    btn.dataset.action = def.action;
    btn.textContent = def.label;
    btn.setAttribute('aria-label', def.aria);
    const press = (e) => {
      e.preventDefault();
      if (!this.enabled) return;
      btn.classList.add('is-pressed');
      this.onAction(def.action);
      if (extraClass) {
        // Extras are one-shot taps: close the tray immediately after firing.
        btn.classList.remove('is-pressed');
        this.setExtrasOpen(false);
      }
    };
    const release = (e) => {
      if (e?.pointerId !== undefined && btn.hasPointerCapture?.(e.pointerId)) {
        try {
          btn.releasePointerCapture(e.pointerId);
        } catch {
          // ignore capture release errors
        }
      }
      if (!btn.classList.contains('is-pressed')) return;
      btn.classList.remove('is-pressed');
      this.onRelease(def.action);
    };
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      press(e);
      try {
        btn.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore capture errors
      }
    });
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    return btn;
  }

  setExtrasOpen(open) {
    this.extrasOpen = Boolean(open);
    for (const btn of this.extraButtons) btn.classList.toggle('hidden', !this.extrasOpen);
    this.moreBtn.classList.toggle('is-open', this.extrasOpen);
    this.moreBtn.textContent = this.extrasOpen ? 'CLOSE' : 'MORE';
    this.moreBtn.setAttribute('aria-expanded', String(this.extrasOpen));
  }

  setSettings(settings) {
    this.settings = normalizeTouchSettings(settings);
  }

  /** Show remaining charges on the extra buttons (e.g. "MOLOTOV 3"). */
  setActionCounts(counts = {}) {
    if (
      this.actionCounts.bottle === counts.bottle &&
      this.actionCounts.barricade === counts.barricade
    ) {
      return;
    }
    this.actionCounts = { bottle: counts.bottle, barricade: counts.barricade };
    for (const def of EXTRA_BUTTONS) {
      const count = this.actionCounts[def.action];
      const btn = this.extraButtons.find((b) => b.dataset.action === def.action);
      if (!btn) continue;
      btn.textContent = Number.isFinite(count) ? `${def.label} ${count}` : def.label;
    }
  }

  /** Show controls only while actively playing; releases any held inputs on exit. */
  setEnabled(active) {
    const next = Boolean(active);
    if (next === this.enabled) return;
    this.enabled = next;
    this.root.classList.toggle('hidden', !next);
    if (!next) this.releaseAll();
  }

  releaseAll() {
    if (this.moveTouchId !== null) this.endStick();
    for (const btn of this.actionButtons) {
      if (!btn.classList.contains('is-pressed')) continue;
      btn.classList.remove('is-pressed');
      this.onRelease(btn.dataset.action);
    }
    this.setExtrasOpen(false);
  }

  handleStart(e) {
    e.preventDefault();
    if (!this.enabled) return;
    for (const t of Array.from(e.changedTouches)) {
      const zone = touchZoneFor(
        t.clientX,
        window.innerWidth,
        MOVE_ZONE_RATIO,
        this.settings.handedness
      );
      if (zone === 'move' && this.moveTouchId === null) {
        this.beginStick(t);
      }
    }
  }

  handleMove(e) {
    e.preventDefault();
    if (!this.enabled) return;
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === this.moveTouchId) this.updateStick(t);
    }
  }

  handleEnd(e) {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === this.moveTouchId) {
        this.endStick();
      }
    }
  }

  beginStick(t) {
    this.moveTouchId = t.identifier;
    this.stickOrigin.x = t.clientX;
    this.stickOrigin.y = t.clientY;
    this.stickEl.style.left = `${t.clientX}px`;
    this.stickEl.style.top = `${t.clientY}px`;
    this.knobEl.style.transform = 'translate(0px, 0px)';
    this.stickEl.classList.remove('hidden');
    this.setKeys({ w: false, a: false, s: false, d: false });
  }

  updateStick(t) {
    let dx = t.clientX - this.stickOrigin.x;
    let dy = t.clientY - this.stickOrigin.y;
    const len = Math.hypot(dx, dy);
    if (len > STICK_RADIUS) {
      dx = (dx / len) * STICK_RADIUS;
      dy = (dy / len) * STICK_RADIUS;
    }
    this.knobEl.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    this.setKeys(
      stickVectorToKeys(
        dx,
        dy,
        STICK_RADIUS,
        TOUCH_SENSITIVITY[this.settings.sensitivity] ?? STICK_KEY_THRESHOLD
      )
    );
  }

  endStick() {
    this.moveTouchId = null;
    this.stickEl.classList.add('hidden');
    this.knobEl.style.transform = 'translate(0px, 0px)';
    this.setKeys({ w: false, a: false, s: false, d: false });
  }
}
