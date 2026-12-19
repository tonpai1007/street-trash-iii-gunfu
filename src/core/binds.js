/** Key binding data and pure helpers (persisted by main.js). */

export const DEFAULT_BINDS = {
  slide: 'Space',
  cqc: 'KeyQ',
  reload: 'KeyR',
  bottle: 'KeyG',
  focus: 'KeyX',
  barricade: 'KeyC',
  switch: 'Tab',
  aim: 'KeyF',
  guide: 'KeyH',
};

export const BIND_LABELS = [
  ['slide', 'SLIDE / GET UP'],
  ['cqc', 'CQC / SHIELD'],
  ['reload', 'RELOAD / JAM'],
  ['bottle', 'BOTTLE'],
  ['focus', 'FOCUS BURST'],
  ['barricade', 'BARRICADE'],
  ['switch', 'SWITCH SPECIALIST'],
  ['aim', 'AIM TOGGLE'],
  ['guide', 'GUIDE'],
];

/** Merge a persisted object with defaults, ignoring junk values. */
export function sanitizeBinds(raw) {
  const parsed = raw && typeof raw === 'object' ? raw : {};
  const out = { ...DEFAULT_BINDS };
  for (const action of Object.keys(DEFAULT_BINDS)) {
    const value = parsed[action];
    if (typeof value === 'string' && value.length > 0) out[action] = value;
    else if (value === null) out[action] = null;
  }
  return out;
}

/** Invert binds into code -> action, skipping unbound entries. */
export function codeToActionMap(binds) {
  const map = {};
  for (const [action, code] of Object.entries(binds)) {
    if (code) map[code] = action;
  }
  return map;
}

/** Bind `code` to `action`, unbinding any other action that used it. */
export function assignBind(binds, action, code) {
  const next = { ...binds };
  for (const key of Object.keys(next)) {
    if (key !== action && next[key] === code) next[key] = null;
  }
  next[action] = code;
  return next;
}
