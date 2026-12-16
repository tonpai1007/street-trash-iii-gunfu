/**
 * Data-driven urban firearms with range falloff bands, spread bloom, and TTK metrics.
 */
export const WEAPONS = [
  {
    id: 'pistol_9mm',
    name: '9MM TACTICAL',
    short: '9MM',
    damage: 24,
    pellets: 1,
    fireRate: 5.26,
    magSize: 12,
    reloadTime: 1.05,
    spreadBase: 0.012,
    spreadPerShot: 0.018,
    spreadMax: 0.11,
    falloffStart: 8,
    falloffEnd: 18,
    falloffFloor: 0.65,
    projSpeed: 32,
    staggerMult: 1.0,
  },
  {
    id: 'breacher_12g',
    name: '12G BREACHER',
    short: '12G',
    damage: 13,
    pellets: 5,
    fireRate: 1.65,
    magSize: 5,
    reloadTime: 1.35,
    spreadBase: 0.11,
    spreadPerShot: 0.03,
    spreadMax: 0.22,
    falloffStart: 4.5,
    falloffEnd: 11,
    falloffFloor: 0.4,
    projSpeed: 28,
    staggerMult: 1.45,
  },
  {
    id: 'pdw_9',
    name: 'PDW-9 AUTO',
    short: 'PDW-9',
    damage: 14,
    pellets: 1,
    fireRate: 10.5,
    magSize: 24,
    reloadTime: 1.15,
    spreadBase: 0.025,
    spreadPerShot: 0.02,
    spreadMax: 0.16,
    falloffStart: 6.5,
    falloffEnd: 15,
    falloffFloor: 0.55,
    projSpeed: 31,
    staggerMult: 0.85,
  },
  {
    id: 'rifle_308',
    name: '308 DMR',
    short: '308',
    damage: 55,
    pellets: 1,
    fireRate: 2.2,
    magSize: 8,
    reloadTime: 1.5,
    spreadBase: 0.004,
    spreadPerShot: 0.02,
    spreadMax: 0.06,
    falloffStart: 14,
    falloffEnd: 30,
    falloffFloor: 0.8,
    projSpeed: 44,
    staggerMult: 1.3,
    penetrationBonus: 2,
  },
];

export function getWeaponById(id) {
  return WEAPONS.find((w) => w.id === id) || WEAPONS[0];
}

export function computeDamageAtRange(weapon, distance) {
  if (distance <= weapon.falloffStart) return weapon.damage;
  if (distance >= weapon.falloffEnd) {
    return Math.max(1, Math.round(weapon.damage * weapon.falloffFloor));
  }
  const t =
    (distance - weapon.falloffStart) /
    Math.max(0.01, weapon.falloffEnd - weapon.falloffStart);
  const mult = 1 - t * (1 - weapon.falloffFloor);
  return Math.max(1, Math.round(weapon.damage * mult));
}

export function computeTtkTable(targetHps = [36, 95, 220]) {
  const rows = [];
  for (const weapon of WEAPONS) {
    const burstDmg = weapon.damage * weapon.pellets;
    for (const hp of targetHps) {
      const shots = Math.ceil(hp / burstDmg);
      const ttkSec = Number(((shots - 1) / weapon.fireRate).toFixed(3));
      rows.push({ weaponId: weapon.id, hp, shots, ttkSec });
    }
  }
  return rows;
}
