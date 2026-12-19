/**
 * Choreography Rating: the style-rank layer over the FLOW meter.
 * Pure constants and helpers so the rank ladder and variety economy
 * are testable without a running simulation.
 */

export const VARIETY_WINDOW_SEC = 4.5;
export const REPEAT_SCALES = [1, 0.6, 0.3, 0.1, 0];
export const FRESH_MOVE_BONUS = 2;
export const STYLE_DECAY_DELAY = 3.5;
export const STYLE_DECAY_PER_SEC = 8;
export const DAMAGE_FLOW_PENALTY = 25;

// Precision parry windows (seconds of enemy wind-up remaining)
export const PERFECT_PARRY_WINDOW = 0.12;
export const GOOD_PARRY_WINDOW = 0.22;

// Weapon jam QTE duration (seconds of the clear window)
export const JAM_QTE_DURATION = 0.9;

// Verb wheel entries shown beside the FLOW bar
export const STYLE_VERBS = [
  { id: 'wall_slam', short: 'SLAM' },
  { id: 'domino', short: 'DOM' },
  { id: 'mag_throw_hit', short: 'MAG' },
  { id: 'active_reload', short: 'RLD' },
  { id: 'finisher', short: 'FIN' },
  { id: 'parry', short: 'PRY' },
  { id: 'hurl', short: 'HRL' },
  { id: 'witch_time', short: 'WT' },
];

// Witch Time (perfect-dodge time dilation)
export const PERFECT_DODGE_WINDOW = 0.12;
export const WITCH_TIME_DURATION = 0.45;
export const WITCH_TIME_TIMESCALE = 0.35;
export const WITCH_TIME_COOLDOWN = 6;
export const WITCH_TIME_RANGE = 7;

export const STYLE_RANKS = [
  { id: 'SHAKEN', min: 0, mult: 1.0, speedMult: 1.0, reloadMult: 1.0 },
  { id: 'STEADY', min: 20, mult: 1.15, speedMult: 1.0, reloadMult: 1.0 },
  { id: 'SHARP', min: 40, mult: 1.35, speedMult: 1.05, reloadMult: 1.05 },
  { id: 'LOCKED', min: 60, mult: 1.6, speedMult: 1.12, reloadMult: 1.15 },
  { id: 'RELENTLESS', min: 80, mult: 2.0, speedMult: 1.22, reloadMult: 1.15 },
  { id: 'UNBROKEN', min: 95, mult: 2.5, speedMult: 1.3, reloadMult: 1.2 },
];

export function rankForFlow(flow) {
  const value = Math.max(0, Math.min(100, Number(flow) || 0));
  let rank = STYLE_RANKS[0];
  for (const candidate of STYLE_RANKS) {
    if (value >= candidate.min) rank = candidate;
  }
  return rank;
}

export function repeatScaleFor(repeatCount) {
  const idx = Math.max(0, Math.floor(Number(repeatCount) || 0));
  return REPEAT_SCALES[Math.min(idx, REPEAT_SCALES.length - 1)];
}
