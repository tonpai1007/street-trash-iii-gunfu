/** Starting specialists: each shifts the baseline kit of a run. */

export const SPECIALISTS = [
  {
    id: 'operator',
    name: 'STREET OPERATOR',
    short: 'OPERATOR',
    meta: 'BALANCED BASELINE',
    hpMult: 1,
    speedMult: 1,
    bottles: 0,
    reloadMult: 1,
  },
  {
    id: 'brute',
    name: 'EX-BOUNCER',
    short: 'BOUNCER',
    meta: 'TOUGH · SLOW · HEAVY',
    hpMult: 1.25,
    speedMult: 0.9,
    bottles: 0,
    reloadMult: 1.1,
  },
  {
    id: 'scout',
    name: 'EX-COURIER',
    short: 'COURIER',
    meta: 'FAST · FRAIL · EXTRA BOTTLES',
    hpMult: 0.85,
    speedMult: 1.12,
    bottles: 2,
    reloadMult: 0.9,
  },
];

export function getSpecialistById(id) {
  return SPECIALISTS.find((s) => s.id === id) || SPECIALISTS[0];
}
