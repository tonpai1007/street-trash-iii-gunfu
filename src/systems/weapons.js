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
    fireRate: 4.0,
    magSize: 12,
    reloadTime: 1.4,
    spreadBase: 0.012,
    spreadPerShot: 0.022,
    spreadMax: 0.12,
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
    fireRate: 1.3,
    magSize: 5,
    reloadTime: 1.8,
    spreadBase: 0.11,
    spreadPerShot: 0.035,
    spreadMax: 0.24,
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
    fireRate: 7.0,
    magSize: 24,
    reloadTime: 1.6,
    spreadBase: 0.025,
    spreadPerShot: 0.025,
    spreadMax: 0.18,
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
    fireRate: 1.8,
    magSize: 8,
    reloadTime: 2.0,
    spreadBase: 0.004,
    spreadPerShot: 0.022,
    spreadMax: 0.07,
    falloffStart: 14,
    falloffEnd: 30,
    falloffFloor: 0.8,
    projSpeed: 44,
    staggerMult: 1.3,
    penetrationBonus: 2,
  },
  {
    id: 'revolver_357',
    name: '.357 MAGNUM',
    short: '.357',
    damage: 65,
    pellets: 1,
    fireRate: 1.9,
    magSize: 6,
    reloadTime: 2.2,
    spreadBase: 0.008,
    spreadPerShot: 0.03,
    spreadMax: 0.09,
    falloffStart: 10,
    falloffEnd: 24,
    falloffFloor: 0.7,
    projSpeed: 40,
    staggerMult: 1.6,
    penetrationBonus: 1,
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

/**
 * Improvised street weapons. Picked up from the street, replace the firearm
 * until broken, and each carries its own style moveId.
 */
export const MELEE_PROPS = [
  { id: 'chair', name: 'FOLDING CHAIR', moveId: 'chair_smash', damage: 26, impulse: 900, reach: 2.4, arc: 0.96, durability: 3 },
  { id: 'pipe', name: 'STEEL PIPE', moveId: 'pipe_strike', damage: 18, impulse: 520, reach: 2.1, arc: 0.61, durability: 5 },
  { id: 'axe', name: 'FIRE AXE', moveId: 'axe_chop', damage: 40, impulse: 1100, reach: 2.6, arc: 0.7, durability: 4 },
  { id: 'machete', name: 'MACHETE', moveId: 'machete_slash', damage: 22, impulse: 300, reach: 2.2, arc: 0.7, durability: 6 },
  { id: 'sawed_off', name: 'SAWED-OFF', moveId: 'shotgun_last', damage: 60, impulse: 700, reach: 9, arc: 0.35, durability: 1 },
];

export function getMeleePropById(id) {
  return MELEE_PROPS.find((m) => m.id === id) || MELEE_PROPS[0];
}

/** Light -> heavy -> finisher string shared by every improvised weapon. */
export const MELEE_COMBO_STAGES = [
  { damage: 0.7, impulse: 0.7, stagger: 0.5, duration: 0.28, stamina: 8, label: '' },
  { damage: 1.0, impulse: 1.0, stagger: 0.9, duration: 0.38, stamina: 12, label: '_heavy' },
  { damage: 1.6, impulse: 1.5, stagger: 1.3, duration: 0.5, stamina: 16, label: '_finisher' },
];
