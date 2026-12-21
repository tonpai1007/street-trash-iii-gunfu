import {
  ARENA_HALF,
  OIL_SLICKS,
  URBAN_OBSTACLES,
  applyImpulse,
  computeIsoMoveVector,
  resolveWallCollision,
} from './physics.js';
import {
  STAT_CLAMPS,
  computeGunFuStats,
  createCircuitCompiler,
  dispatchCircuitEvent,
} from './circuit.js';
import { getMeleePropById, getWeaponById, MELEE_COMBO_STAGES, WEAPONS } from './weapons.js';
import { isReachable } from './navigation.js';
import { createRng } from '../core/rng.js';
import { SPECIALISTS, getSpecialistById } from '../core/specialists.js';
import { EnemySystem } from './enemies.js';
import { ProjectileSystem } from './projectiles.js';
import { ActProgression } from './acts.js';
import {
  applyExplosion as explodeAt,
  detonateDrum as detonateDrumInSim,
  igniteOilSlicks,
  updateFireZones as updateFireZonesInSim,
} from './explosions.js';
import {
  DAMAGE_FLOW_PENALTY,
  FRESH_MOVE_BONUS,
  GOOD_PARRY_WINDOW,
  JAM_QTE_DURATION,
  PERFECT_DODGE_WINDOW,
  PERFECT_PARRY_WINDOW,
  STYLE_DECAY_DELAY,
  STYLE_DECAY_PER_SEC,
  VARIETY_WINDOW_SEC,
  WITCH_TIME_COOLDOWN,
  WITCH_TIME_DURATION,
  WITCH_TIME_RANGE,
  WITCH_TIME_TIMESCALE,
  rankForFlow,
  repeatScaleFor,
} from './style.js';

export const DEFAULT_DRUMS = [
  { id: 'drum_1', x: -5.5, z: -2.0 },
  { id: 'drum_2', x: 5.5, z: 2.0 },
  { id: 'drum_3', x: -3.0, z: 7.5 },
  { id: 'drum_4', x: 3.0, z: -7.5 },
];

export const SLIDE_SPEED = 9.0;
export const BARRICADE_DURATION = 8;
export const MOLOTOV_RADIUS = 2.8;
export const MOLOTOV_DURATION = 4.2;

/** True when the segment between two ground points crosses blocking cover. */
function segmentBlockedByObstacle(x1, z1, x2, z2, obs) {
  const hw = obs.w * 0.5 + 0.08;
  const hd = obs.d * 0.5 + 0.08;
  const dx = x2 - x1;
  const dz = z2 - z1;
  let tMin = 0;
  let tMax = 1;
  if (Math.abs(dx) < 1e-6) {
    if (x1 < obs.x - hw || x1 > obs.x + hw) return false;
  } else {
    let t1 = (obs.x - hw - x1) / dx;
    let t2 = (obs.x + hw - x1) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }
  if (Math.abs(dz) < 1e-6) {
    if (z1 < obs.z - hd || z1 > obs.z + hd) return false;
  } else {
    let t1 = (obs.z - hd - z1) / dz;
    let t2 = (obs.z + hd - z1) / dz;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }
  return tMin <= tMax;
}

export const SECTOR_NAMES = [
  'DINER BLOCK',
  'PAWN ROW',
  'PARKING DECK',
  'CLINIC ST',
  'LIQUOR LANE',
  'TRANSIT YARD',
];

export const KNOCKDOWN_TIME = 1.4;
export const GET_UP_WINDOW_MIN = 0.2;
export const GET_UP_WINDOW_MAX = 0.5;
export const PANIC_DECAY_PER_SEC = 6;
export const PANIC_SPREAD_MAX = 0.14;

/** Mutable run fields captured by serializeRun(). */
const SAVE_FIELDS = [
  'mode',
  'specialistId',
  'threatLevel',
  'elapsed',
  'wave',
  'kills',
  'wallSlams',
  'dominoHits',
  'nextId',
  'styleScore',
  'pushMult',
  'pendingExtraction',
  'altObjective',
  'holdProgress',
  'liftHoldProgress',
  'act',
  'arenaHalf',
  'fusesCollected',
  'fusesTotal',
  'rooftopTimer',
  'spotlightAngle',
  'endless',
  'blackoutTimer',
  'spawnTimer',
  'drumRespawnTimer',
  'eventRotationIndex',
  'nextEventAt',
  'roomIndex',
  'roomCooldown',
  'switchCooldown',
  'specialistPools',
  'notorietyWave',
  'witchTimeTimer',
  'witchTimeCooldown',
  'focusTimer',
  'runBonusHp',
  'specialistBottleGrants',
  'streetRooms',
  'player',
  'enemies',
  'projectiles',
  'pickups',
  'corpses',
  'fuses',
  'fuelDrums',
  'fireZones',
  'carAlarms',
  'obstacles',
  'oilSlicks',
  'stats',
  'equippedNodes',
  'pendingDraft',
  'liftPos',
  'keys',
  'cursor',
  'inputBuffer',
  'guide',
  'selectedWeaponId',
];

export const DEFAULT_FUSES = [
  { id: 'fuse_1', x: 21, z: -8 },
  { id: 'fuse_2', x: -21, z: 8 },
  { id: 'fuse_3', x: 8, z: 21 },
  { id: 'fuse_4', x: -8, z: -21 },
];

export class GunFuSimulation {
  constructor(options = {}) {
    this.rng = createRng(options.seed);
    this.runSeed = this.rng.seed;
    this.mode = options.mode === 'survival' ? 'survival' : 'campaign';
    this.specialistId = options.specialist || 'operator';
    this.specialistPools = {};
    const meta = options.meta || {};
    const rank = (v) => Math.max(0, Math.min(5, Math.floor(Number(v) || 0)));
    this.metaUpgrades = {
      hp: rank(meta.hp),
      speed: rank(meta.speed),
      damage: rank(meta.damage),
      barricade: rank(meta.barricade),
    };
    this.threatLevel = options.threat === 'menace' ? 'menace' : 'normal';
    // Mobile/touch mode: auto-aim and auto-fire at nearest target (only while a target is in range).
    this.autoShoot = options.autoShoot === true;
    // Touch assist: dodge telegraphed lunges/slams and pull small drops from farther away.
    this.autoSlide = options.autoSlide ?? this.autoShoot;
    this.autoPickup = options.autoPickup ?? this.autoShoot;
    this.compiler = createCircuitCompiler(this.rng);
    this.enemySystem = new EnemySystem(this);
    this.projectileSystem = new ProjectileSystem(this);
    this.actSystem = new ActProgression(this);
    this.reset();
  }

  generateStreetLayout(rng = this.rng) {
    const half = ARENA_HALF;
    const obstacles = URBAN_OBSTACLES.map((o) => {
      const copy = { ...o };
      if (o.kind === 'building') {
        copy.x += rng() * 4 - 2;
        copy.z += rng() * 4 - 2;
      } else if (o.kind === 'car') {
        if (Math.abs(o.x) < Math.abs(o.z)) {
          copy.z += Math.sign(o.z) * rng() * 4;
          copy.x += rng() * 6 - 3;
        } else {
          copy.x += Math.sign(o.x) * rng() * 4;
          copy.z += rng() * 6 - 3;
        }
      }
      return copy;
    });
    const insideObstacle = (x, z, pad) =>
      obstacles.some(
        (o) => Math.abs(x - o.x) <= o.w / 2 + pad && Math.abs(z - o.z) <= o.d / 2 + pad,
      );

    const fuseQuadrants = [
      [1, -1],
      [-1, 1],
      [1, 1],
      [-1, -1],
    ];
    const fuses = fuseQuadrants.map(([sx, sz], i) => {
      let point = null;
      for (let a = 0; a < 24 && !point; a += 1) {
        const cand = { x: sx * (15 + rng() * 13), z: sz * (15 + rng() * 13) };
        if (!insideObstacle(cand.x, cand.z, 1.2)) point = cand;
      }
      point = point || { x: sx * 18, z: sz * 18 };
      return { id: `fuse_${i + 1}`, ...point };
    });

    // Every fuse must be walkable from the spawn point; resample unreachable ones.
    const origin = { x: 0, z: 0 };
    for (let i = 0; i < fuses.length; i += 1) {
      if (isReachable(obstacles, origin, fuses[i], half)) continue;
      const [sx, sz] = fuseQuadrants[i];
      for (let a = 0; a < 30; a += 1) {
        const cand = { x: sx * (15 + rng() * 13), z: sz * (15 + rng() * 13) };
        if (insideObstacle(cand.x, cand.z, 1.2)) continue;
        if (!isReachable(obstacles, origin, cand, half)) continue;
        fuses[i].x = cand.x;
        fuses[i].z = cand.z;
        break;
      }
    }

    const oilSlicks = [];
    for (let i = 0; i < 4; i += 1) {
      let chosen = null;
      for (let a = 0; a < 40 && !chosen; a += 1) {
        const cand = {
          id: `oil_${i + 1}`,
          x: (rng() * 2 - 1) * (half - 7),
          z: (rng() * 2 - 1) * (half - 7),
          radius: 2.6 + rng() * 0.9,
        };
        if (
          !insideObstacle(cand.x, cand.z, 1.5) &&
          oilSlicks.every((s) => Math.hypot(s.x - cand.x, s.z - cand.z) > 8)
        ) {
          chosen = cand;
        }
      }
      oilSlicks.push(chosen || { ...OIL_SLICKS[i] });
    }

    const drums = [];
    for (let i = 0; i < 4; i += 1) {
      let chosen = null;
      for (let a = 0; a < 40 && !chosen; a += 1) {
        const cand = {
          id: `drum_${i + 1}`,
          x: (rng() * 2 - 1) * (half - 5),
          z: (rng() * 2 - 1) * (half - 5),
        };
        if (Math.hypot(cand.x, cand.z) > 5 && !insideObstacle(cand.x, cand.z, 1)) {
          chosen = cand;
        }
      }
      drums.push(chosen || { ...DEFAULT_DRUMS[i] });
    }

    return { obstacles, oilSlicks, fuses, drums };
  }

  applyMetaBonuses(stats = this.stats) {
    const m = this.metaUpgrades || {};
    stats.maxHp += (m.hp || 0) * 10;
    stats.speed *= 1 + (m.speed || 0) * 0.03;
    stats.bulletDamageMult += (m.damage || 0) * 0.05;
    return stats;
  }

  /** Scatter one of each improvised weapon on the street, clear of obstacles. */
  spawnMeleePickups() {
    for (const propId of ['chair', 'pipe', 'axe', 'sawed_off', 'machete']) {
      for (let tries = 0; tries < 30; tries += 1) {
        const x = (this.rng() * 2 - 1) * (this.arenaHalf - 3);
        const z = (this.rng() * 2 - 1) * (this.arenaHalf - 3);
        const blocked = this.obstacles.some(
          (o) => Math.abs(x - o.x) <= o.w / 2 + 1.5 && Math.abs(z - o.z) <= o.d / 2 + 1.5
        );
        if (blocked) continue;
        if (!isReachable(this.obstacles, { x: 0, z: 0 }, { x, z }, this.arenaHalf)) continue;
        this.pickups.push({ id: this.nextId++, x, z, kind: 'melee', propId, value: 0 });
        break;
      }
    }
  }

  /** Scatter a few swap-ready firearms on the street, clear of obstacles. */
  spawnWeaponPickups() {
    const ids = WEAPONS.map((w) => w.id).filter((id) => id !== this.player.weaponId);
    for (let i = 0; i < 3 && ids.length > 0; i += 1) {
      const weaponId = ids.splice(Math.floor(this.rng() * ids.length), 1)[0];
      for (let tries = 0; tries < 30; tries += 1) {
        const x = (this.rng() * 2 - 1) * (this.arenaHalf - 3);
        const z = (this.rng() * 2 - 1) * (this.arenaHalf - 3);
        const blocked = this.obstacles.some(
          (o) => Math.abs(x - o.x) <= o.w / 2 + 1.5 && Math.abs(z - o.z) <= o.d / 2 + 1.5
        );
        if (blocked) continue;
        if (!isReachable(this.obstacles, { x: 0, z: 0 }, { x, z }, this.arenaHalf)) continue;
        this.pickups.push({ id: this.nextId++, x, z, kind: 'weapon', weaponId, value: 0 });
        break;
      }
    }
  }

  getRunScore() {
    const threatMult = this.threatLevel === 'menace' ? 1.5 : 1;
    return (
      (Math.round(this.styleScore * this.pushMult) +
        Math.max(0, this.wave - 1) * 150 +
        Math.floor(this.elapsed)) *
      threatMult
    );
  }

  /** Snapshot the live run as JSON (Set fields are encoded) for save/resume. */
  serializeRun() {
    const fields = {};
    for (const key of SAVE_FIELDS) fields[key] = this[key];
    return JSON.stringify(
      {
        v: 1,
        runSeed: this.runSeed,
        rngState: this.rng.getState(),
        usedSignatures: this.compiler.getUsedSignatures ? this.compiler.getUsedSignatures() : [],
        fields,
      },
      (key, value) => (value instanceof Set ? { __set: [...value] } : value)
    );
  }

  /** Restore a snapshot produced by serializeRun() into this instance. */
  restoreRun(json) {
    try {
      const data = JSON.parse(json, (key, value) =>
        value && typeof value === 'object' && Array.isArray(value.__set)
          ? new Set(value.__set)
          : value
      );
      if (!data || data.v !== 1 || !data.fields) return false;
      for (const [key, value] of Object.entries(data.fields)) this[key] = value;
      this.runSeed = data.runSeed;
      this.rng.setState(data.rngState);
      if (Array.isArray(data.usedSignatures) && this.compiler.setUsedSignatures) {
        this.compiler.setUsedSignatures(data.usedSignatures);
      }
      this.state = 'PLAYING';
      this.firingHeld = false;
      this.events = [];
      return true;
    } catch {
      return false;
    }
  }

  reset() {
    this.state = 'TITLE'; // TITLE | PLAYING | PAUSED | LEVEL_UP | GAME_OVER | VICTORY
    this.elapsed = 0;
    this.witchTimeTimer = 0;
    this.witchTimeCooldown = 0;
    this.focusTimer = 0;
    this.wave = 1;
    this.kills = 0;
    this.styleScore = 0;
    this.notorietyWave = 0;
    this.pushMult = 1;
    this.pendingExtraction = null;
    this.extractionBonus = null;
    this.roomIndex = 0;
    this.roomCooldown = 0;
    this.switchCooldown = 0;
    this.specialistPools = {};
    this.specialistBottleGrants = { [this.getSpecialist().id]: true };
    this.runBonusHp = 0;
    this.altObjective = createRng(`${this.runSeed}:objective`)() < 0.5;
    this.holdProgress = 0;
    this.liftHoldProgress = 0;
    this.wallSlams = 0;
    this.dominoHits = 0;
    this.nextId = 1;

    this.act = 1; // 1: Street Scavenge | 2: Cargo Lift | 3: Rooftop Holdout
    this.mode = this.mode === 'survival' ? 'survival' : 'campaign';
    this.arenaHalf = ARENA_HALF;
    const layout = this.generateStreetLayout();
    this.obstacles = layout.obstacles;
    this.oilSlicks = layout.oilSlicks;
    // A 3x2 ring of 6 street sectors: crossing an edge swaps the scene.
    // Sector layouts use their own derived RNG so the run's main stream is untouched.
    this.streetRooms = [{ obstacles: layout.obstacles, oilSlicks: layout.oilSlicks }];
    for (let i = 1; i < 6; i += 1) {
      const room = this.generateStreetLayout(createRng(`${this.runSeed}:sector:${i}`));
      this.streetRooms.push({ obstacles: room.obstacles, oilSlicks: room.oilSlicks });
    }

    this.fuses = layout.fuses.map((f) => ({ ...f, collected: false }));
    this.fusesCollected = 0;
    this.fusesTotal = this.fuses.length;
    this.liftPos = { x: 0, z: 0, radius: 2.1, active: false };
    this.rooftopTimer = 60;
    this.spotlightAngle = 0;
    this.fireZones = [];
    this.endless = this.mode === 'survival';

    this.carAlarms = this.obstacles.filter((o) => o.kind === 'car').map((car) => ({
      id: car.id,
      x: car.x,
      z: car.z,
      alarmTimer: 0,
      cooldown: 0,
    }));

    this.compiler.reset();
    this.equippedNodes = [];
    this.pendingDraft = [];
    this.stats = this.applyMetaBonuses(computeGunFuStats([]));
    this.selectedWeaponId = this.selectedWeaponId || 'pistol_9mm';
    const startWeapon = getWeaponById(this.selectedWeaponId);

    this.blackoutTimer = 0;
    this.nextEventAt = 60;
    this.eventRotationIndex = 0;
    this.inputBuffer = { slide: 0, cqc: 0 };

    this.player = {
      x: 0,
      z: 0,
      vx: 0,
      vz: 0,
      mass: 75,
      radius: 0.58,
      hp: Math.round(this.stats.maxHp * this.getSpecialist().hpMult),
      maxHp: Math.round(this.stats.maxHp * this.getSpecialist().hpMult),
      flow: 0,
      flowDecayDelay: 0,
      styleMoves: {},
      meleeWeapon: null,
      meleeCombo: 0,
      meleeComboTimer: 0,
      counterTimer: 0,
      cancelVerb: null,
      cancelTimer: 0,
      grabbedBy: null,
      grabTimer: 0,
      grabTickTimer: 0,
      grabTickCount: 0,
      bleedTimer: 0,
      infection: 0,
      panic: 0,
      knockdownTimer: 0,
      hitFromAngle: 0,
      hitDirectionTimer: 0,
      wounds: { arm: 0, leg: 0, head: 0 },
      biteCount: 0,
      weaponCondition: 100,
      jammed: false,
      jamTimer: 0,
      xp: 0,
      xpToNext: 28,
      level: 1,
      aimAngle: 0,
      weaponId: startWeapon.id,
      ammo: startWeapon.magSize,
      maxAmmo: startWeapon.magSize,
      reserves: {
        pistol_9mm: 60,
        breacher_12g: 15,
        pdw_9: 72,
        rifle_308: 32,
        revolver_357: 18,
      },
      reloadTimer: 0,
      reloadDuration: startWeapon.reloadTime,
      activeReloadAttempted: false,
      overPressuredMag: false,
      fireTimer: 0,
      nextShotTime: 0,
      spreadBloom: 0,
      recoilKick: 0,
      slideTimer: 0,
      slideCooldown: 0,
      slideDirX: 0,
      slideDirZ: 0,
      cqcCooldown: 0,
      shieldEnemyId: null,
      shieldTimer: 0,
      shieldHp: 0,
      invulnTimer: 0,
      hitFlash: 0,
      autoAim: false,
      autoTargetId: null,
      bottles: 3 + this.getSpecialist().bottles,
      barricades: 1 + (this.metaUpgrades.barricade || 0),
      bottleCooldown: 0,
      stunTimer: 0,
      stunResistTimer: 0,
    };

    this.cursor = { x: 5, z: -5 };
    this.keys = { w: false, a: false, s: false, d: false };
    this.firingHeld = false;

    this.enemies = [];
    this.projectiles = [];
    this.pickups = [];
    this.corpses = [];
    this.spawnMeleePickups();
    this.spawnWeaponPickups();
    this.fuelDrums = layout.drums.map((d) => ({
      ...d,
      hp: 40,
      maxHp: 40,
      radius: 0.62,
      alive: true,
    }));

    this.spawnTimer = 1.6;
    this.drumRespawnTimer = 0;

    this.guide = {
      visible: false,
      muted: false,
      completedAt: null,
      steps: {
        moved: false,
        moveDist: 0,
        shotOrThrow: false,
        slid: false,
        cqcShoved: false,
      },
      tips: [],
      tipText: null,
      tipUntil: 0,
      shownTips: [],
    };

    this.events = [];
  }

  startRun(seed, mode) {
    if (seed !== undefined) {
      this.rng = createRng(seed);
      this.runSeed = this.rng.seed;
      this.compiler = createCircuitCompiler(this.rng);
    }
    if (mode === 'survival' || mode === 'campaign') this.mode = mode;
    this.reset();
    this.state = 'PLAYING';
    for (let i = 0; i < 2; i += 1) {
      this.spawnEnemy(i === 1 ? 'sprinter' : 'walker');
    }
    if (this.mode === 'survival') {
      this.emit('actBanner', {
        act: 1,
        title: 'SURVIVAL // STREET HOLDOUT',
        sub: 'NO EXTRACTION — HOW LONG CAN YOU LAST?',
      });
    } else {
      this.emit('actBanner', {
        act: 1,
        title: 'ACT 1 // STREET SCAVENGE',
        sub: 'COLLECT 4 LIFT FUSES',
      });
      this.queueGuideTip('verbs', 'CHAIN VERBS: SLAM, DOMINO, MAG THROW & FINISHER FEED FLOW');
    }
  }

  getWeapon() {
    return getWeaponById(this.player.weaponId);
  }

  getSpecialist() {
    return getSpecialistById(this.specialistId);
  }

  setSpecialist(id) {
    this.specialistId = getSpecialistById(id).id;
    return this.specialistId;
  }

  /** GTA-style swap: cycle to the next specialist mid-run with a cooldown. */
  switchSpecialist(nextId = null, force = false) {
    if (this.state !== 'PLAYING') return false;
    if (this.switchCooldown > 0 && !force) return false;
    const prev = this.getSpecialist();
    let spec = nextId ? getSpecialistById(nextId) : null;
    if (!spec) {
      const idx = SPECIALISTS.findIndex((s) => s.id === prev.id);
      for (let step = 1; step <= SPECIALISTS.length; step += 1) {
        const cand = SPECIALISTS[(idx + step) % SPECIALISTS.length];
        if (this.specialistPools[cand.id] !== 0) {
          spec = cand;
          break;
        }
      }
    }
    if (!spec || spec.id === prev.id) return false;
    if (this.specialistPools[spec.id] === 0) return false;

    const p = this.player;
    // Each specialist keeps their own HP pool.
    if (this.specialistPools[prev.id] !== 0) this.specialistPools[prev.id] = p.hp;
    const bonusHp = this.runBonusHp || 0;
    p.maxHp = Math.max(
      20,
      Math.round(((p.maxHp - bonusHp) / prev.hpMult) * spec.hpMult) + bonusHp
    );
    const stashed = this.specialistPools[spec.id];
    p.hp = stashed == null ? p.maxHp : Math.min(p.maxHp, Math.max(1, stashed));
    if (!this.specialistBottleGrants) this.specialistBottleGrants = {};
    if (!this.specialistBottleGrants[spec.id] && spec.bottles > 0) {
      p.bottles = Math.min(5, (p.bottles || 0) + spec.bottles);
      this.specialistBottleGrants[spec.id] = true;
    }
    p.invulnTimer = Math.max(p.invulnTimer, 0.6);

    this.specialistId = spec.id;
    this.switchCooldown = 12;
    this.emit('specialistSwitch', { specialistId: spec.id, x: p.x, z: p.z });
    this.emit('callout', { x: p.x, z: p.z, text: `SWITCH: ${spec.short}`, color: '#38bdf8' });
    this.emit('feel', { tier: 'medium' });
    return true;
  }

  /** One body down: tag in a partner with HP left, or end the run. */
  handlePlayerDown() {
    const current = this.getSpecialist().id;
    this.specialistPools[current] = 0;
    const next = SPECIALISTS.find((s) => s.id !== current && this.specialistPools[s.id] !== 0);
    if (next) {
      this.player.hp = 1;
      this.switchSpecialist(next.id, true);
      this.emit('actBanner', {
        act: this.act,
        title: `${this.getSpecialist().short} TAGGED IN`,
        sub: 'PARTNER DOWN',
      });
      return true;
    }
    this.endRun();
    return false;
  }

  getPrimaryObjectiveTarget() {
    return this.actSystem.getPrimaryObjectiveTarget();
  }

  getActiveBoss() {
    return this.enemies.find((e) => e.type === 'boss') || null;
  }

  swapCircuitNodes(idxA, idxB) {
    if (
      idxA === idxB ||
      idxA < 0 ||
      idxB < 0 ||
      idxA >= this.equippedNodes.length ||
      idxB >= this.equippedNodes.length
    ) {
      return false;
    }
    const tmp = this.equippedNodes[idxA];
    this.equippedNodes[idxA] = this.equippedNodes[idxB];
    this.equippedNodes[idxB] = tmp;
    return true;
  }

  findDownedTarget(range = 2.2) {
    const p = this.player;
    let best = null;
    let bestDist = range;
    for (const e of this.enemies) {
      if ((e.downedTimer || 0) <= 0) continue;
      const dist = Math.hypot(e.x - p.x, e.z - p.z) - e.radius;
      if (dist <= bestDist) {
        bestDist = dist;
        best = e;
      }
    }
    return best;
  }

  getCqcPromptTarget() {
    if (this.state !== 'PLAYING' || this.player.shieldEnemyId !== null) return null;
    const p = this.player;
    const downed = this.findDownedTarget();
    if (downed) return { kind: 'stomp', label: '[RMB/Q] STOMP', enemy: downed };
    let best = null;
    let bestDist = 2.6;
    for (const e of this.enemies) {
      if (e.type === 'boss' || e.staggerTimer <= 0) continue;
      const dist = Math.hypot(e.x - p.x, e.z - p.z) - e.radius;
      if (dist <= bestDist) {
        bestDist = dist;
        best = e;
      }
    }
    if (!best) return null;
    const isFinisher = best.hp <= best.maxHp * 0.45;
    return {
      kind: isFinisher ? 'finisher' : 'shield',
      label: isFinisher ? '[RMB/Q] FINISH (+10 HP)' : 'HOLD [RMB/Q] SHIELD',
      enemy: best,
    };
  }

  getEffectiveFireInterval() {
    const weapon = this.getWeapon();
    const flowMult = this.getFlowTier() === 'OVERDRIVE' ? 0.8 : 1.0;
    return Math.max(
      STAT_CLAMPS.minFireInterval,
      (1 / weapon.fireRate) * (this.stats.fireInterval / 0.19) * flowMult
    );
  }

  /**
   * Every live movement multiplier composed in one place, so movement, the
   * pause-screen readout and tuning all read the same numbers.
   */
  getMoveSpeedMultiplier() {
    const p = this.player;
    const parts = [{ label: 'RANK', value: this.getRank().speedMult }];
    if (p.grabbedBy) parts.push({ label: 'PINNED', value: 0.25 });
    if (this.countNearbyEnemies() >= 3) parts.push({ label: 'SWARM', value: 0.85 });
    if (this.isOnCorpse()) parts.push({ label: 'FOOTING', value: 0.82 });
    if (p.wounds && p.wounds.leg) parts.push({ label: 'LEG WOUND', value: 1 - 0.1 * p.wounds.leg });
    const spec = this.getSpecialist().speedMult;
    if (spec !== 1) parts.push({ label: 'SPECIALIST', value: spec });
    const total = parts.reduce((m, x) => m * x.value, 1);
    return { total, parts };
  }

  /** Human-readable source of truth for every active multiplier (HUD + tuning). */
  getMultiplierBreakdown() {
    const p = this.player;
    const rank = this.getRank();
    const speed = this.getMoveSpeedMultiplier();
    const parts = [
      { label: 'STYLE', value: rank.mult, text: `×${rank.mult} ${rank.id}` },
      { label: 'SPEED', value: speed.total, text: `×${speed.total.toFixed(2)}` },
      { label: 'RELOAD', value: rank.reloadMult, text: `×${rank.reloadMult}` },
    ];
    for (const s of speed.parts) {
      if (s.label === 'RANK') continue;
      parts.push({ label: s.label, value: s.value, text: `×${s.value.toFixed(2)}` });
    }
    if (this.pushMult > 1) {
      parts.push({ label: 'PUSH', value: this.pushMult, text: `×${this.pushMult}` });
    }
    if (this.threatLevel === 'menace') {
      parts.push({ label: 'THREAT', value: 1.5, text: '×1.5 MENACE' });
    }
    const meta = this.metaUpgrades || {};
    if (meta.damage) parts.push({ label: 'HAND LOADS', value: 1 + meta.damage * 0.05, text: `×${(1 + meta.damage * 0.05).toFixed(2)}` });
    if ((p.panic || 0) >= 1) {
      parts.push({ label: 'PANIC', value: p.panic, text: `${Math.round(p.panic)}% AIM PENALTY` });
    }
    return parts;
  }

  /** Score decomposition so the end screen can explain the final number. */
  getScoreBreakdown() {
    const style = Math.round(this.styleScore * this.pushMult);
    const waves = Math.max(0, this.wave - 1) * 150;
    const time = Math.floor(this.elapsed);
    const threat = this.threatLevel === 'menace' ? 1.5 : 1;
    return { style, waves, time, threat, total: this.getRunScore() };
  }

  getRank() {
    return rankForFlow(this.player.flow);
  }

  /** How many zombies are pressed against the player right now. */
  countNearbyEnemies(radius = 2.4) {
    const p = this.player;
    let count = 0;
    for (const e of this.enemies) {
      if (Math.hypot(e.x - p.x, e.z - p.z) <= radius) count += 1;
    }
    return count;
  }

  /** Standing on a corpse pile slows you down. */
  isOnCorpse() {
    const p = this.player;
    for (const c of this.corpses) {
      if (Math.hypot(c.x - p.x, c.z - p.z) < c.radius + p.radius) return true;
    }
    return false;
  }

  getFlowTier() {
    const rank = this.getRank();
    if (rank.min >= 80) return 'OVERDRIVE';
    if (rank.min >= 40) return 'HOT';
    return 'COLD';
  }

  addFlow(amount) {
    this.player.flow = Math.min(100, this.player.flow + amount);
    this.player.flowDecayDelay = STYLE_DECAY_DELAY;
  }

  /**
   * Award FLOW for a physical verb. Repeats of the same moveId inside the
   * variety window decay; a move fresh to the window earns a small bonus.
   * Returns the actual FLOW awarded.
   */
  awardStyle(moveId, base) {
    const p = this.player;
    if (!p.styleMoves) p.styleMoves = {};
    const now = this.elapsed;
    let entry = p.styleMoves[moveId];
    if (!entry || now - entry.lastUsedAtSec > VARIETY_WINDOW_SEC) {
      entry = { lastUsedAtSec: now, repeatCount: 0 };
      p.styleMoves[moveId] = entry;
    }
    const fresh = entry.repeatCount === 0;
    const scale = repeatScaleFor(entry.repeatCount);
    entry.repeatCount += 1;
    entry.lastUsedAtSec = now;

    const before = this.getRank().id;
    const award = base * scale + (fresh ? FRESH_MOVE_BONUS : 0);
    p.flow = Math.min(100, p.flow + award);
    p.flowDecayDelay = STYLE_DECAY_DELAY;
    const after = this.getRank().id;
    if (after !== before) {
      this.emit('rankChange', { rank: after, previous: before, dropped: false });
      this.triggerCircuit('ON_RANK_UP', { rank: after });
    }
    return award;
  }

  /** Taking a hit costs FLOW and wipes the variety window. */
  dropStyleOnDamage() {
    const p = this.player;
    const before = this.getRank().id;
    p.flow = Math.max(0, p.flow - DAMAGE_FLOW_PENALTY);
    p.styleMoves = {};
    p.flowDecayDelay = STYLE_DECAY_DELAY;
    const after = this.getRank().id;
    if (after !== before) {
      this.emit('rankChange', { rank: after, previous: before, dropped: true });
      this.triggerCircuit('ON_RANK_DOWN', { rank: after });
    }
  }

  onEnemyKilled() {
    this.styleScore += 10;
  }

  /** Spend composure for a burst of enemy time dilation. */
  triggerFocus() {
    const p = this.player;
    if (this.focusTimer > 0) return false;
    if (this.getRank().min < 40 || p.flow < 50) return false;
    p.flow -= 50;
    p.flowDecayDelay = STYLE_DECAY_DELAY;
    this.focusTimer = 2.0;
    this.emit('focusStart', { x: p.x, z: p.z });
    this.emit('callout', { x: p.x, z: p.z, text: 'FOCUS BURST!', color: '#a78bfa' });
    return true;
  }

  /** Perfect dodge: a slide started as a telegraph is about to land slows enemies. */
  tryWitchTime() {
    if (this.witchTimeCooldown > 0 || this.witchTimeTimer > 0) return false;
    const p = this.player;
    const threat = this.enemies.find(
      (e) =>
        e.telegraphTimer > 0 &&
        e.telegraphTimer <= PERFECT_DODGE_WINDOW &&
        Math.hypot(e.x - p.x, e.z - p.z) <= WITCH_TIME_RANGE
    );
    if (!threat) return false;
    this.witchTimeTimer = WITCH_TIME_DURATION;
    this.witchTimeCooldown = WITCH_TIME_COOLDOWN;
    this.awardStyle('witch_time', 15);
    this.emit('witchTime', { x: p.x, z: p.z, enemyId: threat.id });
    this.emit('callout', { x: p.x, z: p.z, text: 'WITCH TIME!', color: '#a78bfa' });
    return true;
  }

  selectWeapon(weaponId) {
    const weapon = getWeaponById(weaponId);
    this.selectedWeaponId = weapon.id;
    const p = this.player;
    p.weaponId = weapon.id;
    p.maxAmmo = Math.max(STAT_CLAMPS.minAmmo, weapon.magSize + this.stats.bonusAmmo);
    p.ammo = p.maxAmmo;
    p.reloadTimer = 0;
    p.overPressuredMag = false;
    p.spreadBloom = 0;
    p.nextShotTime = this.elapsed;
    return weapon;
  }

  setKeys(partial) {
    Object.assign(this.keys, partial);
  }

  setCursor(x, z) {
    this.cursor.x = Math.max(-this.arenaHalf, Math.min(this.arenaHalf, x));
    this.cursor.z = Math.max(-this.arenaHalf, Math.min(this.arenaHalf, z));
  }

  setFiringHeld(held) {
    this.firingHeld = Boolean(held);
  }

  toggleAutoAim() {
    this.player.autoAim = !this.player.autoAim;
    return this.player.autoAim;
  }

  toggleGuide() {
    this.guide.visible = !this.guide.visible;
    this.guide.muted = !this.guide.visible;
    return this.guide.visible;
  }

  /**
   * Stage a one-shot onboarding tip. Tips surface after the basic guide steps
   * and are deduplicated by id for the whole run.
   */
  queueGuideTip(id, text) {
    const g = this.guide;
    if (!g || g.shownTips.includes(id) || g.tips.some((t) => t.id === id)) return false;
    g.tips.push({ id, text });
    if (!g.muted) g.visible = true;
    return true;
  }

  togglePause() {
    if (this.state === 'PLAYING') {
      this.state = 'PAUSED';
      this.firingHeld = false;
      this.keys = { w: false, a: false, s: false, d: false };
      return true;
    }
    if (this.state === 'PAUSED') {
      this.state = 'PLAYING';
      return false;
    }
    return false;
  }

  continueEndless() {
    if (this.state !== 'VICTORY') return false;
    this.endless = true;
    this.state = 'PLAYING';
    this.rooftopTimer = 60;
    this.emit('actBanner', {
      act: 3,
      title: 'ENDLESS HOLDOUT',
      sub: 'EXTRACTION DECLINED — SURVIVE',
    });
    return true;
  }

  /** Bank-or-push: pause at an extraction point and offer the choice. */
  offerExtraction(nextAct) {
    if (this.state !== 'PLAYING') return false;
    const pushMult = nextAct === 3 ? 1.5 : 1.0;
    this.pendingExtraction = { nextAct, pushMult };
    this.state = 'EXTRACTION';
    this.queueGuideTip('extraction', 'EXTRACTION: BANK SECURES SCRAP, PUSH RAISES SCORE');
    this.emit('extractionOffer', {
      nextAct,
      pushMult,
      score: this.getRunScore(),
      act: this.act,
    });
    return true;
  }

  bankExtraction() {
    if (this.state !== 'EXTRACTION' || !this.pendingExtraction) return false;
    const { pushMult } = this.pendingExtraction;
    this.pushMult = Math.max(this.pushMult, pushMult);
    // Banking secures the run: its multiplier converts into permanent scrap.
    this.extractionBonus = { scrap: Math.round(80 * pushMult), pushMult };
    this.pendingExtraction = null;
    this.state = 'VICTORY';
    this.emit('victory', {
      elapsed: this.elapsed,
      wave: this.wave,
      kills: this.kills,
      wallSlams: this.wallSlams,
      banked: true,
      bonusScrap: this.extractionBonus.scrap,
    });
    return true;
  }

  pushExtraction() {
    if (this.state !== 'EXTRACTION' || !this.pendingExtraction) return false;
    const { nextAct, pushMult } = this.pendingExtraction;
    this.pushMult = Math.max(this.pushMult, pushMult);
    this.extractionBonus = null;
    this.pendingExtraction = null;
    this.state = 'PLAYING';
    if (nextAct === 3) this.startRooftopAct();
    return true;
  }

  /** Freshness of each move for the HUD verb wheel. */
  getStyleVerbStates(moveIds) {
    const now = this.elapsed;
    return moveIds.map((moveId) => {
      const entry = this.player.styleMoves ? this.player.styleMoves[moveId] : null;
      if (!entry || now - entry.lastUsedAtSec > VARIETY_WINDOW_SEC) {
        return { moveId, state: 'fresh' };
      }
      return { moveId, state: entry.repeatCount >= 2 ? 'spent' : 'used' };
    });
  }

  emit(type, payload = {}) {
    this.events.push({ type, ...payload });
  }

  consumeEvents() {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  triggerCircuit(eventType, context = {}) {
    if (this.equippedNodes.length === 0) return;
    const executed = dispatchCircuitEvent(
      eventType,
      this.equippedNodes,
      context,
      this.elapsed * 1000
    );
    if (executed.length > 0) {
      const p = this.player;
      for (const entry of executed) {
        if (entry.event === 'ON_WALL_SLAM' && entry.depth >= 1) {
          let aimAngle = p.aimAngle;
          let bestDist = Infinity;
          for (const e of this.enemies) {
            const d = Math.hypot(e.x - p.x, e.z - p.z);
            if (d < bestDist) {
              bestDist = d;
              aimAngle = Math.atan2(e.z - p.z, e.x - p.x);
            }
          }
          const dirX = Math.cos(aimAngle);
          const dirZ = Math.sin(aimAngle);
          this.projectiles.push({
            id: this.nextId++,
            kind: 'bullet',
            weaponId: p.weaponId,
            staggerMult: 1.0,
            x: p.x + dirX * 0.75,
            z: p.z + dirZ * 0.75,
            originX: p.x,
            originZ: p.z,
            vx: dirX * 32,
            vz: dirZ * 32,
            damage: Math.round(20 * this.stats.bulletDamageMult),
            penetration: this.stats.penetration,
            bouncesLeft: Math.max(1, this.stats.ricochetBounces),
            radius: 0.16,
            life: 0.9,
            hitIds: new Set(),
          });
          this.emit('callout', { x: p.x, z: p.z, text: 'CHAIN RICOCHET!', color: '#4ade80' });
        } else if (entry.event === 'ON_SLIDE' && entry.depth >= 1) {
          for (const e of this.enemies) {
            const dx = e.x - p.x;
            const dz = e.z - p.z;
            const d = Math.hypot(dx, dz) || 0.001;
            if (d <= 3.2) {
              e.staggerTimer = Math.max(e.staggerTimer, 0.45);
              applyImpulse(e, dx / d, dz / d, 600);
            }
          }
          this.emit('callout', { x: p.x, z: p.z, text: 'CHAIN SHOVE!', color: '#38bdf8' });
        } else if (entry.event === 'ON_EMPTY_MAG_THROW' && entry.depth >= 1) {
          p.ammo = Math.min(p.maxAmmo, p.ammo + 3);
          this.emit('callout', { x: p.x, z: p.z, text: 'CHAIN +3 AMMO', color: '#facc15' });
        } else if (entry.event === 'ON_KILL' && entry.depth >= 1) {
          p.slideCooldown = Math.max(0, p.slideCooldown - 0.45);
          p.cqcCooldown = Math.max(0, p.cqcCooldown - 0.45);
        } else if (entry.event === 'CLOSE_RANGE' && entry.depth >= 1) {
          p.hp = Math.min(p.maxHp, p.hp + 2);
        }
      }

      this.emit('circuitChain', {
        nodes: executed.map((e) => ({
          id: e.node.id,
          tag: e.node.tag,
          title: e.node.title,
          depth: e.depth,
        })),
      });
    }
  }

  grantKineticAmmo(shells = 0, pdwRounds = 0, rifleRounds = 0, revolverRounds = null) {
    const r = this.player.reserves;
    r.breacher_12g = Math.min(30, r.breacher_12g + shells);
    r.pdw_9 = Math.min(120, r.pdw_9 + pdwRounds);
    r.rifle_308 = Math.min(48, (r.rifle_308 || 0) + rifleRounds);
    const revAdd =
      revolverRounds === null ? (rifleRounds > 0 ? Math.max(2, Math.ceil(rifleRounds / 2)) : 0) : revolverRounds;
    r.revolver_357 = Math.min(24, (r.revolver_357 || 0) + revAdd);
  }

  refillMagazineFromReserve() {
    const p = this.player;
    const reserve = p.reserves[p.weaponId];
    if (!Number.isFinite(reserve)) {
      p.ammo = p.maxAmmo;
      return true;
    }
    if (reserve <= 0) return false;
    const take = Math.min(p.maxAmmo - p.ammo, reserve);
    p.ammo += take;
    p.reserves[p.weaponId] -= take;
    return take > 0;
  }

  triggerSetPiece(kind) {
    return this.actSystem.triggerSetPiece(kind);
  }

  update(dt) {
    if (this.state !== 'PLAYING') return;
    const stepDt = Math.min(dt, 0.05);
    this.elapsed += stepDt;
    this.blackoutTimer = Math.max(0, this.blackoutTimer - stepDt);

    this.actSystem.updateScheduledEvents();

    const newWave = 1 + Math.floor(this.elapsed / 50);
    if (newWave > this.wave) {
      this.wave = newWave;
      this.emit('callout', {
        x: this.player.x,
        z: this.player.z,
        text: `WAVE ${this.wave}`,
        color: '#38bdf8',
      });
      if ((this.mode === 'survival' || this.endless) && this.wave % 5 === 0) {
        this.spawnEnemy('boss');
        this.emit('actBanner', {
          act: this.act,
          title: `WAVE ${this.wave} // APEX`,
          sub: 'ELITE INFECTED INBOUND',
        });
      }
    }

    const p = this.player;
    p.fireTimer = Math.max(0, p.fireTimer - stepDt);
    p.slideCooldown = Math.max(0, p.slideCooldown - stepDt);
    p.cqcCooldown = Math.max(0, p.cqcCooldown - stepDt);
    p.invulnTimer = Math.max(0, p.invulnTimer - stepDt);
    p.hitFlash = Math.max(0, p.hitFlash - stepDt);
    p.spreadBloom = Math.max(0, p.spreadBloom - stepDt * 0.28);
    p.recoilKick = Math.max(0, p.recoilKick - stepDt * 6);
    p.bottleCooldown = Math.max(0, p.bottleCooldown - stepDt);
    p.stunTimer = Math.max(0, (p.stunTimer || 0) - stepDt);
    p.stunResistTimer = Math.max(0, (p.stunResistTimer || 0) - stepDt);
    this.witchTimeTimer = Math.max(0, this.witchTimeTimer - stepDt);
    this.witchTimeCooldown = Math.max(0, this.witchTimeCooldown - stepDt);
    this.focusTimer = Math.max(0, this.focusTimer - stepDt);
    this.roomCooldown = Math.max(0, this.roomCooldown - stepDt);
    this.switchCooldown = Math.max(0, this.switchCooldown - stepDt);
    p.counterTimer = Math.max(0, (p.counterTimer || 0) - stepDt);
    p.hitDirectionTimer = Math.max(0, (p.hitDirectionTimer || 0) - stepDt);
    p.panic = Math.max(0, (p.panic || 0) - PANIC_DECAY_PER_SEC * stepDt);
    p.knockdownTimer = Math.max(0, (p.knockdownTimer || 0) - stepDt);
    if (p.jammed) {
      p.jamTimer -= stepDt;
      if (p.jamTimer <= 0) p.jamTimer = JAM_QTE_DURATION;
    }

    p.cancelTimer = Math.max(0, (p.cancelTimer || 0) - stepDt);
    p.meleeComboTimer = Math.max(0, (p.meleeComboTimer || 0) - stepDt);
    if (p.meleeComboTimer <= 0) p.meleeCombo = 0;
    if (p.grabbedBy) {
      p.grabTimer = Math.max(0, p.grabTimer - stepDt);
      p.grabTickTimer -= stepDt;
      if (p.grabTickTimer <= 1e-9) {
        p.grabTickTimer = 0.4;
        p.grabTickCount = (p.grabTickCount || 0) + 1;
        if (p.grabTickCount % 2 === 0) this.applyBite();
        p.hitFlash = 0.2;
        this.emit('playerHit', { damage: 4 });
        this.emit('feel', { tier: 'small' });
        if (this.sufferHpLoss(4)) return;
      }
      if (p.grabTimer <= 0) this.breakGrab(false);
    }

    if (p.bleedTimer > 0) {
      p.bleedTimer = Math.max(0, p.bleedTimer - stepDt);
      if (this.sufferHpLoss(1.5 * stepDt)) return;
    }
    if ((p.infection || 0) >= 100) {
      if (this.sufferHpLoss(1.5 * stepDt)) return;
    }

    p.flowDecayDelay = Math.max(0, p.flowDecayDelay - stepDt);
    if (p.flowDecayDelay <= 0 && p.flow > 0) {
      p.flow = Math.max(0, p.flow - STYLE_DECAY_PER_SEC * stepDt);
    }

    if (this.inputBuffer.slide > 0) {
      this.inputBuffer.slide = Math.max(0, this.inputBuffer.slide - stepDt);
      if (p.slideCooldown <= 0 && p.slideTimer <= 0) {
        this.inputBuffer.slide = 0;
        this.triggerSlide();
      }
    }
    if (this.inputBuffer.cqc > 0) {
      this.inputBuffer.cqc = Math.max(0, this.inputBuffer.cqc - stepDt);
      if (p.cqcCooldown <= 0) {
        this.inputBuffer.cqc = 0;
        this.startCqcOrGrab();
      }
    }

    if (p.reloadTimer > 0) {
      p.reloadTimer = Math.max(0, p.reloadTimer - stepDt);
      if (p.reloadTimer === 0) {
        this.refillMagazineFromReserve();
        p.activeReloadAttempted = false;
        p.nextShotTime = this.elapsed;
        this.emit('reloadDone');
      }
    }

    // Car alarm timers
    for (const alarm of this.carAlarms) {
      alarm.alarmTimer = Math.max(0, alarm.alarmTimer - stepDt);
      alarm.cooldown = Math.max(0, alarm.cooldown - stepDt);
    }

    this.updateAim();
    this.updateAutoSlide();
    this.updatePlayerMovement(stepDt);
    this.updateHumanShield(stepDt);
    this.updateRoomLoop();

    const autoShootReady = this.autoShoot && p.autoTargetId !== null;
    const autoTarget = autoShootReady ? this.enemies.find((e) => e.id === p.autoTargetId) : null;
    if (autoShootReady && p.meleeWeapon) {
      if (p.stunTimer <= 0 && autoTarget) {
        const dist = Math.hypot(autoTarget.x - p.x, autoTarget.z - p.z);
        if (dist <= 3.2) this.firePrimary();
      }
    } else if ((this.firingHeld || p.autoAim || autoShootReady) && p.stunTimer <= 0 && !p.jammed) {
      if (p.reloadTimer <= 0) {
        const interval = this.getEffectiveFireInterval();
        if (p.nextShotTime < this.elapsed - interval) {
          p.nextShotTime = this.elapsed;
        }
        while (p.nextShotTime <= this.elapsed && p.reloadTimer <= 0) {
          if (p.ammo <= 0) {
            this.reloadOrThrowMag();
            break;
          }
          this.fireSingleShot();
          p.nextShotTime += interval;
        }
      }
    }

    let enemyScale = 1;
    if (this.witchTimeTimer > 0) enemyScale *= WITCH_TIME_TIMESCALE;
    if (this.focusTimer > 0) enemyScale *= 0.4;
    const enemyDt = stepDt * enemyScale;
    this.updateSpawning(stepDt);
    this.updateEnemies(enemyDt);
    this.updateProjectiles(stepDt, enemyDt);
    this.updatePickups(stepDt);
    this.updateFireZones(stepDt);
    this.updateBarricades(stepDt);
    this.updateActProgression(stepDt);

    // Respawn fuel drums periodically
    const aliveDrums = this.fuelDrums.filter((d) => d.alive).length;
    if (aliveDrums < 2) {
      this.drumRespawnTimer += stepDt;
      if (this.drumRespawnTimer >= 12) {
        this.drumRespawnTimer = 0;
        const dead = this.fuelDrums.find((d) => !d.alive);
        if (dead) {
          dead.alive = true;
          dead.hp = dead.maxHp;
        }
      }
    }

    const g = this.guide.steps;
    const allDone = g.moved && g.shotOrThrow && g.slid && g.cqcShoved;
    if (allDone && this.guide.completedAt === null) {
      this.guide.completedAt = this.elapsed;
    }
    if (allDone && this.guide.visible) {
      if (this.guide.tipText && this.elapsed >= this.guide.tipUntil) {
        this.guide.tipText = null;
      }
      if (!this.guide.tipText && this.guide.tips.length > 0) {
        const tip = this.guide.tips.shift();
        this.guide.shownTips.push(tip.id);
        this.guide.tipText = tip.text;
        this.guide.tipUntil = this.elapsed + 9;
      }
      if (
        !this.guide.tipText &&
        this.guide.tips.length === 0 &&
        this.elapsed - this.guide.completedAt > 3.5
      ) {
        this.guide.visible = false;
      }
    }
  }

  /**
   * Loop the street through a 3x2 ring of 6 sectors: crossing an edge swaps
   * the scene while the horde, loot and hazards slide with the player, so the
   * world reads as endless without unbounded coordinates.
   */
  updateRoomLoop() {
    if (this.act === 3 || this.roomCooldown > 0 || !this.streetRooms || this.streetRooms.length < 2) {
      return false;
    }
    const edge = this.arenaHalf - 1.2;
    const p = this.player;
    let shiftX = 0;
    let shiftZ = 0;
    let col = this.roomIndex % 3;
    let row = Math.floor(this.roomIndex / 3);

    if (p.x >= edge) {
      shiftX = -2 * this.arenaHalf;
      col = (col + 1) % 3;
    } else if (p.x <= -edge) {
      shiftX = 2 * this.arenaHalf;
      col = (col + 2) % 3;
    }
    if (p.z >= edge) {
      shiftZ = -2 * this.arenaHalf;
      row = (row + 1) % 2;
    } else if (p.z <= -edge) {
      shiftZ = 2 * this.arenaHalf;
      row = (row + 1) % 2;
    }
    if (shiftX === 0 && shiftZ === 0) return false;

    this.shiftWorld(shiftX, shiftZ);
    // Step the player inward so the wrap cannot retrigger immediately.
    if (shiftX < 0) p.x = -this.arenaHalf + 3;
    else if (shiftX > 0) p.x = this.arenaHalf - 3;
    if (shiftZ < 0) p.z = -this.arenaHalf + 3;
    else if (shiftZ > 0) p.z = this.arenaHalf - 3;

    this.roomIndex = row * 3 + col;
    this.applyRoom(this.roomIndex);
    this.roomCooldown = 0.75;
    this.emit('roomChanged', {
      roomIndex: this.roomIndex,
      name: SECTOR_NAMES[this.roomIndex],
      col,
      row,
    });
    this.emit('actBanner', {
      act: this.act,
      title: `SECTOR ${this.roomIndex + 1} // ${SECTOR_NAMES[this.roomIndex]}`,
      sub: this.isHotZone() ? 'HOT ZONE — HEAVY HORDE' : 'THE BLOCK LOOPS — KEEP MOVING',
    });
    return true;
  }

  /** Slide every world entity with the player so relative geometry is preserved. */
  shiftWorld(dx, dz) {
    const shift = (o) => {
      o.x += dx;
      o.z += dz;
    };
    shift(this.player);
    this.enemies.forEach(shift);
    for (const proj of this.projectiles) {
      shift(proj);
      if (proj.originX !== undefined) {
        proj.originX += dx;
        proj.originZ += dz;
      }
    }
    this.pickups.forEach(shift);
    this.corpses.forEach(shift);
    this.fuses.forEach(shift);
    this.fuelDrums.forEach(shift);
    this.fireZones.forEach(shift);
    if (this.liftPos) shift(this.liftPos);
    this.carAlarms = [];
  }

  isHotZone(roomIndex = this.roomIndex) {
    return roomIndex === 2 || roomIndex === 5;
  }

  applyRoom(roomIndex) {
    const room = this.streetRooms[roomIndex % this.streetRooms.length];
    this.obstacles = room.obstacles;
    this.oilSlicks = room.oilSlicks;
    this.carAlarms = this.obstacles
      .filter((o) => o.kind === 'car')
      .map((car) => ({
        id: car.id,
        x: car.x,
        z: car.z,
        alarmTimer: 0,
        cooldown: 0,
      }));
  }

  updateActProgression(dt) {
    return this.actSystem.update(dt);
  }

  startRooftopAct() {
    return this.actSystem.startRooftop();
  }

  findAutoAimTarget(maxRange = 16) {
    const p = this.player;
    let best = null;
    let bestScore = -Infinity;
    for (const e of this.enemies) {
      const dist = Math.hypot(e.x - p.x, e.z - p.z);
      if (dist > maxRange) continue;
      // Do not auto-lock a target that cover blocks from the player's shots.
      const blocked = this.obstacles.some(
        (o) =>
          o.kind !== 'barricade' &&
          segmentBlockedByObstacle(p.x, p.z, e.x, e.z, o)
      );
      if (blocked) continue;
      let score = 100 / (dist + 1.5);
      if (e.telegraphTimer > 0) score += 12;
      if (e.staggerTimer > 0) score += 4;
      if (score > bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  updateAim() {
    const p = this.player;
    if (p.autoAim || this.autoShoot) {
      const target = this.findAutoAimTarget(16);
      p.autoTargetId = target ? target.id : null;
      if (target) {
        p.aimAngle = Math.atan2(target.z - p.z, target.x - p.x);
        return;
      }
      // Mobile auto-fire only shoots at real targets; keep last aim when idle.
      if (this.autoShoot) return;
    } else {
      p.autoTargetId = null;
    }
    p.aimAngle = Math.atan2(this.cursor.z - p.z, this.cursor.x - p.x);
  }

  /**
   * Mobile assist: slide sideways just before a lunger/boss lunge or slam lands.
   * Picks the side with more room so the dodge does not slide into a wall.
   */
  updateAutoSlide() {
    if (!this.autoSlide || this.state !== 'PLAYING') return false;
    const p = this.player;
    if (
      p.slideTimer > 0 ||
      p.slideCooldown > 0 ||
      p.stunTimer > 0 ||
      p.knockdownTimer > 0 ||
      p.grabbedBy
    ) {
      return false;
    }

    let threat = null;
    let threatDist = Infinity;
    for (const e of this.enemies) {
      if (e.staggerTimer > 0) continue;
      const dist = Math.hypot(e.x - p.x, e.z - p.z);
      const lungeSoon = e.telegraphTimer > 0 && e.telegraphTimer <= 0.4 && dist <= 10;
      const slamSoon =
        e.type === 'boss' && e.slamTelegraph > 0 && e.slamTelegraph <= 0.45 && dist <= 6.5;
      if ((lungeSoon || slamSoon) && dist < threatDist) {
        threat = e;
        threatDist = dist;
      }
    }
    if (!threat) return false;

    const dx = threat.x - p.x;
    const dz = threat.z - p.z;
    const len = Math.hypot(dx, dz) || 1;
    const perpX = -dz / len;
    const perpZ = dx / len;
    const sideScore = (sx, sz) => {
      const tx = p.x + sx * 3.0;
      const tz = p.z + sz * 3.0;
      let score = Math.min(this.arenaHalf - Math.abs(tx), this.arenaHalf - Math.abs(tz));
      const blocked = this.obstacles.some(
        (o) =>
          Math.abs(tx - o.x) <= o.w * 0.5 + p.radius + 0.3 &&
          Math.abs(tz - o.z) <= o.d * 0.5 + p.radius + 0.3
      );
      if (blocked) score -= 20;
      return score;
    };
    const leftScore = sideScore(perpX, perpZ);
    const rightScore = sideScore(-perpX, -perpZ);
    const dir = leftScore >= rightScore ? { x: perpX, z: perpZ } : { x: -perpX, z: -perpZ };
    const slid = this.triggerSlide(dir);
    if (slid) {
      this.emit('callout', { x: p.x, z: p.z, text: 'AUTO-SLIDE', color: '#38bdf8' });
    }
    return slid;
  }

  updatePlayerMovement(dt) {
    const p = this.player;
    const prevX = p.x;
    const prevZ = p.z;

    if (p.stunTimer > 0) {
      p.stunTimer = Math.max(0, p.stunTimer - dt);
      p.vx = 0;
      p.vz = 0;
      resolveWallCollision(p, this.obstacles, this.arenaHalf);
      return;
    }

    if (p.knockdownTimer > 0) {
      p.vx = 0;
      p.vz = 0;
      return;
    }

    if (p.slideTimer > 0) {
      p.slideTimer = Math.max(0, p.slideTimer - dt);
      p.vx = p.slideDirX * SLIDE_SPEED;
      p.vz = p.slideDirZ * SLIDE_SPEED;
      p.x += p.vx * dt;
      p.z += p.vz * dt;

      for (const e of this.enemies) {
        if (e.grabbed || e.type === 'crawler') continue;
        const dx = e.x - p.x;
        const dz = e.z - p.z;
        const r = p.radius + e.radius + 0.35;
        if (dx * dx + dz * dz <= r * r && e.staggerTimer <= 0) {
          e.staggerTimer = 0.45;
          applyImpulse(e, p.slideDirX, p.slideDirZ, 420 * this.stats.impulseMult);
        }
      }
    } else {
      const move = computeIsoMoveVector(this.keys);
      const speedMods = this.getMoveSpeedMultiplier();
      p.vx = move.x * this.stats.speed * speedMods.total;
      p.vz = move.z * this.stats.speed * speedMods.total;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
    }

    resolveWallCollision(p, this.obstacles, this.arenaHalf);

    const moved = Math.hypot(p.x - prevX, p.z - prevZ);
    if (!this.guide.steps.moved) {
      this.guide.steps.moveDist += moved;
      if (this.guide.steps.moveDist >= 2.0) {
        this.guide.steps.moved = true;
      }
    }
  }

  updateHumanShield(dt) {
    const p = this.player;
    if (p.shieldEnemyId === null) return;
    const e = this.enemies.find((en) => en.id === p.shieldEnemyId);
    if (!e) {
      p.shieldEnemyId = null;
      return;
    }
    e.x = p.x + Math.cos(p.aimAngle) * 1.15;
    e.z = p.z + Math.sin(p.aimAngle) * 1.15;
    e.vx = 0;
    e.vz = 0;
    e.staggerTimer = 0.4;

    p.shieldTimer -= dt;
    if (p.shieldTimer <= 0) {
      this.releaseHumanShield();
    }
  }

  firePrimary() {
    if (this.state !== 'PLAYING') return false;
    const p = this.player;
    if (p.knockdownTimer > 0) return false;
    if (p.meleeWeapon) return this.swingMelee();
    if (p.jammed) return false;
    if (p.reloadTimer > 0) return false;

    if (p.ammo <= 0) {
      return this.reloadOrThrowMag();
    }

    if (this.elapsed < p.nextShotTime) return false;
    this.fireSingleShot();
    p.nextShotTime = this.elapsed + this.getEffectiveFireInterval();
    return true;
  }

  /** LMB with an improvised weapon: light -> heavy -> finisher arc swings. */
  swingMelee() {
    const p = this.player;
    if (this.elapsed < p.nextShotTime) return false;
    const prop = getMeleePropById(p.meleeWeapon.propId);
    const stageIdx = p.meleeCombo || 0;
    const stage = MELEE_COMBO_STAGES[stageIdx];
    p.nextShotTime = this.elapsed + stage.duration;

    const aimX = Math.cos(p.aimAngle);
    const aimZ = Math.sin(p.aimAngle);
    let hitCount = 0;
    for (const e of this.enemies) {
      if (e.grabbed) continue;
      const dx = e.x - p.x;
      const dz = e.z - p.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      if (dist > prop.reach + e.radius) continue;
      const dot = (dx / dist) * aimX + (dz / dist) * aimZ;
      if (dot < Math.cos(prop.arc) && dist > 1.0) continue;

      hitCount += 1;
      e.staggerTimer = Math.max(e.staggerTimer, stage.stagger);
      e.dominoDepth = 0;
      e.dominoCooldownIds = new Set();
      applyImpulse(e, dx / dist, dz / dist, prop.impulse * stage.impulse * this.stats.impulseMult);
      this.damageEnemy(e, Math.round(prop.damage * stage.damage), true);
      if (stageIdx === 2) e.downedTimer = Math.max(e.downedTimer || 0, 1.4);
    }

    p.meleeCombo = (stageIdx + 1) % MELEE_COMBO_STAGES.length;
    p.meleeComboTimer = 1.2;

    this.awardStyle(`${prop.moveId}${stage.label}`, 8 + stageIdx * 4);
    this.emit('meleeSwing', {
      x: p.x,
      z: p.z,
      angle: p.aimAngle,
      hitCount,
      propId: prop.id,
      combo: stageIdx,
    });
    this.emit('feel', { tier: hitCount > 0 ? (stageIdx === 2 ? 'large' : 'medium') : 'small' });

    p.meleeWeapon.durability -= 1;
    if (p.meleeWeapon.durability <= 0) {
      p.meleeWeapon = null;
      p.meleeCombo = 0;
      this.emit('callout', { x: p.x, z: p.z, text: `${prop.name} BROKE`, color: '#94a3b8' });
    }
    return true;
  }

  fireSingleShot() {
    const p = this.player;
    const weapon = this.getWeapon();
    p.ammo -= 1;
    this.guide.steps.shotOrThrow = true;

    const overPressured = p.overPressuredMag;
    const baseDmg = Math.round(
      weapon.damage * this.stats.bulletDamageMult * (overPressured ? 1.25 : 1.0)
    );
    const pen =
      this.stats.penetration + (weapon.penetrationBonus || 0) + (overPressured ? 1 : 0);
    const spread = Math.min(weapon.spreadMax, weapon.spreadBase + p.spreadBloom + this.getPanicSpread());

    for (let k = 0; k < weapon.pellets; k += 1) {
      const pelletOffset =
        weapon.pellets > 1
          ? ((k / (weapon.pellets - 1)) - 0.5) * spread * 2 +
            (this.rng() - 0.5) * spread * 0.35
          : (this.rng() - 0.5) * spread * 2;
      const angle = p.aimAngle + pelletOffset;
      const dirX = Math.cos(angle);
      const dirZ = Math.sin(angle);

      this.projectiles.push({
        id: this.nextId++,
        kind: 'bullet',
        weaponId: weapon.id,
        staggerMult: weapon.staggerMult,
        x: p.x + dirX * 0.75,
        z: p.z + dirZ * 0.75,
        originX: p.x,
        originZ: p.z,
        vx: dirX * weapon.projSpeed,
        vz: dirZ * weapon.projSpeed,
        damage: baseDmg,
        penetration: pen,
        bouncesLeft: this.stats.ricochetBounces,
        radius: 0.16,
        life: 0.95,
        hitIds: new Set(),
      });
    }

    p.spreadBloom = Math.min(weapon.spreadMax, p.spreadBloom + weapon.spreadPerShot);
    p.recoilKick = 1.0;

    this.emit('shot', { x: p.x, z: p.z, angle: p.aimAngle, weaponId: weapon.id });
    this.emit('feel', { tier: weapon.pellets > 1 ? 'medium' : 'small' });

    if (p.ammo === 0) {
      p.overPressuredMag = false;
      this.emit('callout', {
        x: p.x,
        z: p.z,
        text: this.autoShoot ? 'MAG EMPTY' : 'MAG EMPTY [R / LMB THROW]',
        color: '#fbbf24',
      });
    }

    p.weaponCondition = Math.max(0, p.weaponCondition - 0.35);
    if (p.weaponCondition < 60) {
      const jamChance = ((100 - p.weaponCondition) / 100) * 0.05;
      if (this.rng() < jamChance) {
        p.jammed = true;
        p.jamTimer = JAM_QTE_DURATION;
        this.emit('weaponJam', {});
        this.emit(
          'callout',
          {
            x: p.x,
            z: p.z,
            text: this.autoShoot ? 'GUN JAMMED — TAP RELOAD' : 'GUN JAMMED! [R]',
            color: '#f87171',
          },
        );
      }
    }
  }

  reloadOrThrowMag() {
    if (this.state !== 'PLAYING') return false;
    const p = this.player;
    if (p.knockdownTimer > 0) return false;
    if (p.jammed) return this.attemptJamClear();

    // Active Reload check while reloading
    if (p.reloadTimer > 0) {
      if (p.activeReloadAttempted) return 'already_attempted';
      const progress = 1 - p.reloadTimer / Math.max(0.01, p.reloadDuration);
      if (progress >= 0.42 && progress <= 0.68) {
        p.reloadTimer = 0;
        this.refillMagazineFromReserve();
        p.overPressuredMag = true;
        p.activeReloadAttempted = false;
        this.awardStyle('active_reload', 25);
        this.emit('reloadDone');
        this.emit('callout', { x: p.x, z: p.z, text: 'ACTIVE RELOAD! +FMJ', color: '#4ade80' });
        return 'active_reload';
      }
      p.activeReloadAttempted = true;
      this.emit('callout', { x: p.x, z: p.z, text: 'RELOAD JAM', color: '#f87171' });
      return 'jam';
    }

    const wasEmpty = p.ammo === 0;
    const weapon = this.getWeapon();
    const flowReloadMult = this.getRank().reloadMult;
    const armWoundMult = 1 + 0.2 * ((p.wounds && p.wounds.arm) || 0);
    p.reloadDuration = Math.max(
      0.55,
      (weapon.reloadTime / (this.stats.reloadSpeedMult * flowReloadMult)) *
        armWoundMult *
        this.getSpecialist().reloadMult
    );
    p.reloadTimer = p.reloadDuration;
    p.activeReloadAttempted = false;
    p.overPressuredMag = false;
    this.guide.steps.shotOrThrow = true;

    if (wasEmpty) {
      const dirX = Math.cos(p.aimAngle);
      const dirZ = Math.sin(p.aimAngle);
      this.projectiles.push({
        id: this.nextId++,
        kind: 'mag',
        x: p.x + dirX * 0.7,
        z: p.z + dirZ * 0.7,
        originX: p.x,
        originZ: p.z,
        vx: dirX * 20,
        vz: dirZ * 20,
        damage: 10,
        penetration: 1,
        bouncesLeft: 0,
        radius: 0.28,
        life: 0.7,
        hitIds: new Set(),
      });
      this.triggerCircuit('ON_EMPTY_MAG_THROW');
      this.emit('magThrow', { x: p.x, z: p.z });
      this.emit('callout', { x: p.x, z: p.z, text: 'MAG THROW!', color: '#facc15' });
      if (Number.isFinite(p.reserves[p.weaponId]) && p.reserves[p.weaponId] <= 0) {
        p.reloadTimer = 0;
        this.emit('callout', {
          x: p.x,
          z: p.z,
          text: 'OUT OF AMMO - SWAP OR MELEE',
          color: '#fbbf24',
        });
      }
    } else {
      if (Number.isFinite(p.reserves[p.weaponId]) && p.reserves[p.weaponId] <= 0) {
        p.reloadTimer = 0;
        this.emit('callout', {
          x: p.x,
          z: p.z,
          text: 'OUT OF AMMO - SWAP OR MELEE',
          color: '#fbbf24',
        });
        return false;
      }
      this.emit('callout', { x: p.x, z: p.z, text: 'RELOADING...', color: '#94a3b8' });
    }
    return true;
  }

  throwBottle() {
    if (this.state !== 'PLAYING') return false;
    const p = this.player;
    if (p.bottleCooldown > 0) return false;
    if ((p.bottles || 0) <= 0) {
      this.emit('callout', { x: p.x, z: p.z, text: 'NO MOLOTOVS', color: '#94a3b8' });
      return false;
    }
    const target =
      p.autoTargetId != null ? this.enemies.find((e) => e.id === p.autoTargetId) : null;
    let tx;
    let tz;
    if (target) {
      tx = target.x;
      tz = target.z;
    } else if (this.autoShoot) {
      tx = p.x + Math.cos(p.aimAngle) * 9;
      tz = p.z + Math.sin(p.aimAngle) * 9;
    } else {
      tx = this.cursor.x;
      tz = this.cursor.z;
    }
    let dx = tx - p.x;
    let dz = tz - p.z;
    let dist = Math.hypot(dx, dz);
    if (dist < 0.01) {
      dx = Math.cos(p.aimAngle);
      dz = Math.sin(p.aimAngle);
      dist = 1;
    }
    const throwDist = Math.max(4.5, Math.min(18, dist));
    const speed = 22;
    const dirX = dx / dist;
    const dirZ = dz / dist;
    p.bottles -= 1;
    p.bottleCooldown = 0.35;
    this.projectiles.push({
      id: this.nextId++,
      kind: 'bottle',
      x: p.x + dirX * 0.7,
      z: p.z + dirZ * 0.7,
      originX: p.x,
      originZ: p.z,
      vx: dirX * speed,
      vz: dirZ * speed,
      damage: 0,
      penetration: 0,
      bouncesLeft: 0,
      radius: 0.2,
      life: throwDist / speed,
      hitIds: new Set(),
    });
    this.awardStyle('bottle_throw', 5);
    this.emit('bottleThrow', { x: p.x, z: p.z });
    return true;
  }

  landBottle(x, z) {
    // Molotov: shatter into a burning pool at the landing point. Also lights
    // any oil slick the bottle breaks on.
    const existing = this.fireZones.find(
      (f) => f.source === 'molotov' && Math.hypot(f.x - x, f.z - z) <= 1.5
    );
    if (existing) {
      existing.timer = Math.max(existing.timer, MOLOTOV_DURATION);
      existing.pulse = Math.min(existing.pulse, 0.35);
    } else {
      this.fireZones.push({
        id: this.nextId++,
        slickId: null,
        source: 'molotov',
        x,
        z,
        radius: MOLOTOV_RADIUS,
        timer: MOLOTOV_DURATION,
        pulse: 0.35,
        tickInterval: 0.6,
        damage: 9,
        impulse: 45,
        playerDamage: 8,
      });
    }
    igniteOilSlicks(this, x, z, 1.0);
    this.emit('bottleLand', { x, z });
    this.emit('callout', { x, z, text: 'MOLOTOV DOWN', color: '#fb923c' });
  }

  /**
   * Drop a timed, chest-high barricade across the aim direction. Enemies are
   * blocked and can be wall-slammed into it; player shots pass over the cover.
   */
  placeBarricade() {
    if (this.state !== 'PLAYING' || this.act === 3) return false;
    const p = this.player;
    if ((p.barricades || 0) <= 0) return false;
    const dirX = Math.cos(p.aimAngle);
    const dirZ = Math.sin(p.aimAngle);
    const x = p.x + dirX * 2.4;
    const z = p.z + dirZ * 2.4;
    const acrossX = Math.abs(dirX) >= Math.abs(dirZ);
    const w = acrossX ? 0.9 : 3.4;
    const d = acrossX ? 3.4 : 0.9;
    const blocked =
      Math.abs(x) > this.arenaHalf - 2 ||
      Math.abs(z) > this.arenaHalf - 2 ||
      this.obstacles.some(
        (o) =>
          Math.abs(x - o.x) <= o.w / 2 + w / 2 + 0.4 &&
          Math.abs(z - o.z) <= o.d / 2 + d / 2 + 0.4
      );
    if (blocked) {
      this.emit('callout', { x, z, text: 'NO ROOM TO BARRICADE', color: '#94a3b8' });
      return false;
    }
    p.barricades -= 1;
    this.obstacles.push({
      id: `barricade_${this.nextId++}`,
      kind: 'barricade',
      x,
      z,
      w,
      d,
      h: 1.2,
      timer: BARRICADE_DURATION,
    });
    this.emit('barricade', { x, z });
    this.emit('callout', { x, z, text: 'BARRICADE UP', color: '#f59e0b' });
    return true;
  }

  updateBarricades(dt) {
    for (let i = this.obstacles.length - 1; i >= 0; i -= 1) {
      const obs = this.obstacles[i];
      if (obs.kind !== 'barricade') continue;
      if (!Number.isFinite(obs.timer)) obs.timer = BARRICADE_DURATION;
      obs.timer -= dt;
      if (obs.timer > 0) continue;
      this.obstacles.splice(i, 1);
      this.emit('barricadeDown', { x: obs.x, z: obs.z });
      this.emit('callout', { x: obs.x, z: obs.z, text: 'BARRICADE DOWN', color: '#94a3b8' });
    }
  }

  triggerSlide(dir = null) {
    if (this.state !== 'PLAYING') return false;
    const p = this.player;
    if (p.knockdownTimer > 0) {
      this.tryGetUp();
      return false;
    }
    const canCancel = p.cancelVerb === 'slide' && p.cancelTimer > 0;
    if ((p.slideCooldown > 0 && !canCancel) || p.slideTimer > 0) {
      this.inputBuffer.slide = 0.13;
      return false;
    }
    if (canCancel && p.slideCooldown > 0) this.consumeCancel('slide');

    let dx;
    let dz;
    if (dir && (dir.x || dir.z)) {
      const len = Math.hypot(dir.x, dir.z) || 1;
      dx = dir.x / len;
      dz = dir.z / len;
    } else {
      const move = computeIsoMoveVector(this.keys);
      dx = move.x;
      dz = move.z;
      if (dx === 0 && dz === 0) {
        dx = Math.cos(p.aimAngle);
        dz = Math.sin(p.aimAngle);
      }
    }

    p.slideDirX = dx;
    p.slideDirZ = dz;
    p.slideTimer = 0.18;
    p.slideCooldown = this.stats.slideCooldown;
    p.invulnTimer = Math.max(p.invulnTimer, 0.12);
    this.guide.steps.slid = true;
    this.tryWitchTime();

    this.triggerCircuit('ON_SLIDE');
    this.emit('slide', { x: p.x, z: p.z });
    this.grantCancel('cqc', 0.4);
    return true;
  }

  /**
   * RMB / Q press: Point-Blank Finisher on low-HP staggered zombie,
   * Human Shield grab on healthy staggered zombie, or normal CQC Shove.
   */

  /** Open a short window where the next verb can cancel recovery/cooldown. */
  grantCancel(verb, duration) {
    this.player.cancelVerb = verb;
    this.player.cancelTimer = duration;
  }

  consumeCancel(verb) {
    const p = this.player;
    if (p.cancelVerb !== verb || p.cancelTimer <= 0) return false;
    p.cancelVerb = null;
    p.cancelTimer = 0;
    this.awardStyle('cancel_chain', 6);
    this.emit('callout', { x: p.x, z: p.z, text: 'CANCEL!', color: '#38bdf8' });
    return true;
  }

  /** Aim penalty from panic, softened by composure; head wounds add more. */
  getPanicSpread() {
    const p = this.player;
    const panic = Math.max(0, Math.min(100, p.panic || 0)) / 100;
    const composure = Math.max(0, Math.min(100, p.flow || 0)) / 100;
    const headWound = ((p.wounds && p.wounds.head) || 0) * 0.02;
    return panic * (1 - composure * 0.6) * PANIC_SPREAD_MAX + headWound;
  }

  knockDownPlayer() {
    const p = this.player;
    if ((p.knockdownTimer || 0) > 0) return false;
    p.knockdownTimer = KNOCKDOWN_TIME;
    p.invulnTimer = Math.max(p.invulnTimer, KNOCKDOWN_TIME * 0.5);
    this.emit('knockdown', { x: p.x, z: p.z });
    this.emit('callout', { x: p.x, z: p.z, text: 'KNOCKED DOWN! [SPACE]', color: '#f87171' });
    return true;
  }

  /** Timed get-up QTE: press in the late window or slip and stay down longer. */
  tryGetUp() {
    const p = this.player;
    if ((p.knockdownTimer || 0) <= 0) return false;
    if (p.knockdownTimer > GET_UP_WINDOW_MAX || p.knockdownTimer < GET_UP_WINDOW_MIN) {
      p.knockdownTimer = Math.min(KNOCKDOWN_TIME, p.knockdownTimer + 0.15);
      this.emit('callout', { x: p.x, z: p.z, text: 'SLIPPED!', color: '#f87171' });
      return false;
    }
    p.knockdownTimer = 0;
    p.invulnTimer = Math.max(p.invulnTimer, 0.4);
    this.awardStyle('get_up', 6);
    this.emit('callout', { x: p.x, z: p.z, text: 'BACK UP!', color: '#4ade80' });
    return true;
  }

  /** Jam-clearing QTE: press [R] while the reload cursor is in its green zone. */
  attemptJamClear() {
    const p = this.player;
    if (!p.jammed) return false;
    const progress = 1 - p.jamTimer / JAM_QTE_DURATION;
    if (progress >= 0.42 && progress <= 0.68) {
      p.jammed = false;
      p.jamTimer = 0;
      p.weaponCondition = Math.max(0, p.weaponCondition - 10);
      this.emit('reloadDone');
      this.emit('callout', { x: p.x, z: p.z, text: 'JAM CLEARED!', color: '#4ade80' });
      return 'jam_cleared';
    }
    p.jamTimer = Math.min(JAM_QTE_DURATION, p.jamTimer + 0.15);
    this.emit('callout', { x: p.x, z: p.z, text: 'JAM STUCK', color: '#f87171' });
    return 'jam_failed';
  }

  startZombieGrab(enemy, duration = 1.1) {
    const p = this.player;
    if (p.grabbedBy) return false;
    p.grabbedBy = enemy.id;
    p.grabTimer = duration;
    p.grabTickTimer = 0.4;
    p.grabTickCount = 0;
    p.invulnTimer = Math.max(p.invulnTimer, 1.1);
    p.panic = Math.min(100, (p.panic || 0) + 20);
    this.dropStyleOnDamage();
    this.emit('callout', { x: p.x, z: p.z, text: 'GRABBED! [Q] BREAK', color: '#f87171' });
    this.emit('feel', { tier: 'medium' });
    return true;
  }

  breakGrab(award = true) {
    const p = this.player;
    if (!p.grabbedBy) return false;
    p.grabbedBy = null;
    p.grabTimer = 0;
    p.invulnTimer = Math.max(p.invulnTimer, 0.8);
    if (award) {
      this.awardStyle('grab_break', 8);
      this.emit('callout', { x: p.x, z: p.z, text: 'BROKE FREE', color: '#4ade80' });
    }
    return true;
  }

  /** Single owner of run-ending: penalty, state change and event. */
  endRun() {
    if (this.state !== 'PLAYING') return;
    this.styleScore = Math.round(this.styleScore * 0.25);
    this.state = 'GAME_OVER';
    this.emit('gameOver', {
      elapsed: this.elapsed,
      wave: this.wave,
      kills: this.kills,
      wallSlams: this.wallSlams,
    });
  }

  /** Lose HP outside the hit pipeline (bleeding, bites, infection). */
  sufferHpLoss(amount) {
    const p = this.player;
    p.hp = Math.max(0, p.hp - amount);
    if (p.hp > 0) return false;
    this.handlePlayerDown();
    return true;
  }

  /** A grab tick that breaks skin: bleeding plus infection. */
  applyBite() {
    const p = this.player;
    p.bleedTimer = Math.max(p.bleedTimer || 0, 5);
    p.infection = Math.min(100, (p.infection || 0) + 20);
    const slots = ['arm', 'leg', 'head'];
    const slot = slots[(p.biteCount || 0) % 3];
    p.biteCount = (p.biteCount || 0) + 1;
    p.wounds[slot] = Math.min(2, (p.wounds[slot] || 0) + 1);
    p.panic = Math.min(100, (p.panic || 0) + 15);
    this.emit('playerBitten', { infection: p.infection });
    this.emit('callout', {
      x: p.x,
      z: p.z,
      text: `BITTEN! INFECT ${Math.round(p.infection)}%`,
      color: '#f87171',
    });
  }

  /** CQC pressed during a melee wind-up: perfect/good parry instead of a shove. */
  tryParry() {
    const p = this.player;
    if (p.cqcCooldown > 0) return null;
    let target = null;
    let best = 3.2;
    for (const e of this.enemies) {
      if (e.grabbed) continue;
      const windup = Math.max(e.telegraphTimer || 0, e.slamTelegraph || 0);
      if (windup <= 0) continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z) - e.radius;
      if (d < best) {
        best = d;
        target = e;
      }
    }
    if (!target) return null;
    const windup = Math.max(target.telegraphTimer || 0, target.slamTelegraph || 0);
    if (windup > GOOD_PARRY_WINDOW) return null;

    const perfect = windup <= PERFECT_PARRY_WINDOW;
    target.telegraphTimer = 0;
    target.slamTelegraph = 0;
    target.staggerTimer = Math.max(target.staggerTimer, perfect ? 1.2 : 0.4);
    p.cqcCooldown = 0.65;

    if (perfect) {
      p.counterTimer = 0.5;
      this.grantCancel('cqc', 0.6);
      this.awardStyle('parry', 20);
      this.emit('parry', { x: p.x, z: p.z, perfect: true });
      this.emit('callout', {
        x: target.x,
        z: target.z,
        text: 'PERFECT PARRY! COUNTER',
        color: '#4ade80',
      });
    } else {
      applyImpulse(target, Math.cos(p.aimAngle), Math.sin(p.aimAngle), 500);
      this.awardStyle('parry_block', 6);
      this.emit('parry', { x: p.x, z: p.z, perfect: false });
      this.emit('callout', { x: target.x, z: target.z, text: 'PARRY BLOCK', color: '#94a3b8' });
    }
    this.emit('feel', { tier: perfect ? 'medium' : 'small' });
    return perfect ? 'parry_perfect' : 'parry_good';
  }

  startCqcOrGrab() {
    if (this.state !== 'PLAYING') return null;
    const p = this.player;
    if (p.shieldEnemyId !== null) return 'holding';
    if (p.grabbedBy) {
      this.breakGrab(true);
      return 'break';
    }
    const downed = this.findDownedTarget();
    if (downed) {
      this.damageEnemy(downed, downed.hp + 999, true);
      this.awardStyle('stomp', 25);
      this.emit('stomp', { x: downed.x, z: downed.z });
      this.emit('callout', { x: downed.x, z: downed.z, text: 'STOMP!', color: '#f97316' });
      this.emit('feel', { tier: 'medium' });
      return 'stomp';
    }
    const parry = this.tryParry();
    if (parry) return parry;

    // Check for staggered zombie within grab/finisher range
    let grabTarget = null;
    let bestDist = 2.6;
    for (const e of this.enemies) {
      if (e.type === 'boss' || e.staggerTimer <= 0) continue;
      const dist = Math.hypot(e.x - p.x, e.z - p.z) - e.radius;
      if (dist <= bestDist) {
        bestDist = dist;
        grabTarget = e;
      }
    }

    if (grabTarget) {
      this.guide.steps.cqcShoved = true;
      // Low-HP staggered zombie -> Point-Blank Finisher
      if (grabTarget.hp <= grabTarget.maxHp * 0.45) {
        this.damageEnemy(grabTarget, grabTarget.hp + 999, true);
        p.ammo = p.maxAmmo;
        p.reloadTimer = 0;
        p.hp = Math.min(p.maxHp, p.hp + 10);
        this.grantKineticAmmo(3, 16, 4);
        p.bottles = Math.min(5, (p.bottles || 0) + 1);
        this.awardStyle('finisher', 35);
        this.triggerCircuit('ON_FINISHER', { enemy: grabTarget });
        this.grantCancel('slide', 0.45);
        this.emit('finisher', { x: grabTarget.x, z: grabTarget.z });
        this.emit('feel', { tier: this.getFlowTier() === 'OVERDRIVE' ? 'large' : 'medium' });
        this.emit('callout', {
          x: p.x,
          z: p.z,
          text: 'FINISHER! +10 HP / RELOAD',
          color: '#4ade80',
        });
        return 'finisher';
      }

      // Healthy staggered zombie -> Human Shield
      p.shieldEnemyId = grabTarget.id;
      p.shieldTimer = 2.2;
      p.shieldHp = 45;
      grabTarget.grabbed = true;
      this.awardStyle('grab', 5);
      this.emit('callout', {
        x: p.x,
        z: p.z,
        text: 'HUMAN SHIELD [RELEASE TO HURL]',
        color: '#38bdf8',
      });
      return 'grab';
    }

    return this.triggerCqcShove() ? 'shove' : null;
  }

  releaseHumanShield() {
    const p = this.player;
    if (p.shieldEnemyId === null) return false;
    const e = this.enemies.find((en) => en.id === p.shieldEnemyId);
    p.shieldEnemyId = null;
    p.shieldTimer = 0;

    if (!e) return false;
    e.grabbed = false;
    e.hurled = true;
    e.dominoDepth = 0;
    e.dominoCooldownIds = new Set();
    e.staggerTimer = 0.9;

    const dirX = Math.cos(p.aimAngle);
    const dirZ = Math.sin(p.aimAngle);
    applyImpulse(e, dirX, dirZ, 1550 * this.stats.impulseMult);
    this.awardStyle('hurl', 12);

    this.emit('cqc', { x: p.x, z: p.z, angle: p.aimAngle, hitCount: 1 });
    this.emit('feel', { tier: 'medium' });
    this.emit('callout', { x: e.x, z: e.z, text: 'BOWLING HURL!', color: '#facc15' });
    return true;
  }

  triggerCqcShove() {
    if (this.state !== 'PLAYING') return false;
    const p = this.player;
    const canCancel = p.cancelVerb === 'cqc' && p.cancelTimer > 0;
    if (p.cqcCooldown > 0 && !canCancel) {
      this.inputBuffer.cqc = 0.13;
      return false;
    }
    if (canCancel && p.cqcCooldown > 0) this.consumeCancel('cqc');

    p.cqcCooldown = 0.65;
    this.guide.steps.cqcShoved = true;
    const aimX = Math.cos(p.aimAngle);
    const aimZ = Math.sin(p.aimAngle);
    const range = 3.4;

    let hitCount = 0;
    let hitStaggered = false;

    for (const e of this.enemies) {
      if (e.grabbed) continue;
      const dx = e.x - p.x;
      const dz = e.z - p.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      if (dist > range + e.radius) continue;

      const dot = (dx / dist) * aimX + (dz / dist) * aimZ;
      if (dot < 0.15 && dist > 1.3) continue;

      hitCount += 1;
      if (e.staggerTimer > 0) hitStaggered = true;
      e.staggerTimer = Math.max(e.staggerTimer, 0.85 + (p.counterTimer > 0 ? 0.6 : 0));
      e.dominoDepth = 0;
      e.dominoCooldownIds = new Set();

      const impulse = 1050 * this.stats.impulseMult;
      applyImpulse(e, aimX, aimZ, impulse);
      this.damageEnemy(e, 16, true);
    }

    if (hitCount > 0 && p.counterTimer > 0) {
      p.counterTimer = 0;
      this.awardStyle('counter', 10);
      this.emit('callout', { x: p.x, z: p.z, text: 'COUNTER!', color: '#4ade80' });
    }

    for (const drum of this.fuelDrums) {
      if (!drum.alive) continue;
      const dx = drum.x - p.x;
      const dz = drum.z - p.z;
      if (Math.hypot(dx, dz) <= range + drum.radius) {
        this.detonateDrum(drum);
      }
    }

    if (this.stats.kickReload && hitStaggered) {
      p.ammo = p.maxAmmo;
      p.reloadTimer = 0;
      this.emit('reloadDone');
      this.emit('callout', { x: p.x, z: p.z, text: 'KICK RELOAD!', color: '#4ade80' });
    }

    this.triggerCircuit('ON_CQC_SHOVE', { hitCount });
    this.emit('cqc', { x: p.x, z: p.z, angle: p.aimAngle, hitCount });
    this.emit('feel', { tier: hitCount > 0 ? 'medium' : 'small' });
    this.grantCancel('slide', 0.4);
    return true;
  }

  /** Volatile Carrier lobs a short-range acid glob at the player. */
  spawnAcidSpit(enemy, target) {
    const dx = target.x - enemy.x;
    const dz = target.z - enemy.z;
    const len = Math.hypot(dx, dz) || 0.001;
    this.projectiles.push({
      id: this.nextId++,
      kind: 'acid',
      x: enemy.x,
      z: enemy.z,
      originX: enemy.x,
      originZ: enemy.z,
      vx: (dx / len) * 14,
      vz: (dz / len) * 14,
      damage: 10,
      penetration: 0,
      bouncesLeft: 0,
      radius: 0.3,
      life: 1.1,
      hitIds: new Set(),
    });
    this.emit('acidSpit', { x: enemy.x, z: enemy.z });
  }

  applyExplosion(x, z, opts = {}) {
    return explodeAt(this, x, z, opts);
  }

  detonateDrum(drum) {
    return detonateDrumInSim(this, drum);
  }

  updateFireZones(dt) {
    return updateFireZonesInSim(this, dt);
  }

  spawnEnemy(type, pos = null) {
    return this.enemySystem.spawn(type, pos);
  }

  updateSpawning(dt) {
    return this.enemySystem.updateSpawning(dt);
  }

  findActiveNoiseSource(e) {
    return this.enemySystem.findActiveNoiseSource(e);
  }

  findActiveCarAlarm(e) {
    return this.enemySystem.findActiveNoiseSource(e);
  }

  updateEnemies(dt) {
    return this.enemySystem.update(dt);
  }

  /**
   * Screamer screech stun with diminishing returns: a full 0.5s stun if the
   * player has not been stunned recently, otherwise a 0.15s nudge - so packs of
   * screamers cannot chain-lock the player.
   */
  applyScreechStun() {
    const p = this.player;
    const hard = (p.stunResistTimer || 0) <= 0;
    p.stunTimer = Math.max(p.stunTimer || 0, hard ? 0.5 : 0.15);
    p.stunResistTimer = 2.5;
    return hard;
  }

  damagePlayer(amount, fromX = null, fromZ = null) {
    const p = this.player;
    // Human Shield absorbs incoming damage first
    if (p.shieldEnemyId !== null && p.shieldHp > 0) {
      p.shieldHp -= amount;
      p.invulnTimer = 0.4;
      this.emit('callout', { x: p.x, z: p.z, text: 'SHIELD BLOCK!', color: '#38bdf8' });
      if (p.shieldHp <= 0) {
        const shieldEn = this.enemies.find((en) => en.id === p.shieldEnemyId);
        p.shieldEnemyId = null;
        if (shieldEn) {
          shieldEn.grabbed = false;
          this.damageEnemy(shieldEn, shieldEn.hp + 999, true);
        }
      }
      return;
    }

    p.hp = Math.max(0, p.hp - amount);
    p.invulnTimer = 0.65;
    p.hitFlash = 0.25;
    if (fromX !== null && fromZ !== null) {
      p.hitFromAngle = Math.atan2(fromZ - p.z, fromX - p.x);
      p.hitDirectionTimer = 0.8;
    }
    this.emit('playerHit', { damage: amount });
    this.emit('feel', { tier: 'medium' });
    this.dropStyleOnDamage();
    p.panic = Math.min(100, (p.panic || 0) + 25);
    if (amount >= 20) this.knockDownPlayer();

    // Bank-or-push: death keeps only 25% of the unbanked score (endRun owns it).
    if (p.hp <= 0) this.handlePlayerDown();
  }

  updateProjectiles(dt, enemyDt = dt) {
    return this.projectileSystem.update(dt, enemyDt);
  }

  checkProjectileObstacle(proj) {
    return this.projectileSystem.checkObstacle(proj);
  }

  damageEnemy(enemy, rawDamage, bypassArmor = false, hitFromPos = null) {
    return this.enemySystem.damage(enemy, rawDamage, bypassArmor, hitFromPos);
  }

  updatePickups(dt) {
    const p = this.player;
    for (let i = this.pickups.length - 1; i >= 0; i -= 1) {
      const item = this.pickups[i];
      const dx = p.x - item.x;
      const dz = p.z - item.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      // Touch mode auto-vacuums small drops (XP / ammo / molotovs) from further away
      // so phones do not need pixel-perfect pickup walking.
      const assisted =
        this.autoPickup &&
        (item.kind === 'xp' || item.kind === 'ammo' || item.kind === 'bottle');
      const magnetRadius = assisted ? 9.0 : 4.5;
      const pullSpeed = assisted ? 20 : 15;
      // Weapon drops are deliberate: never magnetized into an unwanted swap.
      if (item.kind !== 'weapon' && dist < magnetRadius) {
        item.x += (dx / dist) * pullSpeed * dt;
        item.z += (dz / dist) * pullSpeed * dt;
      }
      const collectRadius = assisted ? 1.4 : p.radius + 0.5;
      if (dist < collectRadius) {
        this.pickups.splice(i, 1);
        if (item.kind === 'bottle') {
          p.bottles = Math.min(5, (p.bottles || 0) + 1);
          this.emit('callout', {
            x: item.x,
            z: item.z,
            text: `+1 MOLOTOV (${p.bottles})`,
            color: '#f59e0b',
          });
        } else if (item.kind === 'melee') {
          const prop = getMeleePropById(item.propId);
          p.meleeWeapon = { propId: prop.id, durability: prop.durability };
          this.emit('meleePickup', { propId: prop.id });
          this.emit('callout', {
            x: item.x,
            z: item.z,
            text: `${prop.name} [LMB SWING]`,
            color: '#f97316',
          });
        } else if (item.kind === 'weapon') {
          const weapon = this.selectWeapon(item.weaponId);
          this.emit('weaponSwap', { weaponId: weapon.id, x: item.x, z: item.z });
          this.emit('callout', {
            x: item.x,
            z: item.z,
            text: `${weapon.name} EQUIPPED`,
            color: '#22d3ee',
          });
        } else if (item.kind === 'ammo') {
          const r = p.reserves;
          r.pistol_9mm = Math.min(96, (r.pistol_9mm || 0) + item.value);
          let calloutText = `+${item.value} 9MM`;
          if (p.weaponId === 'breacher_12g') {
            const add = Math.max(2, Math.round(item.value * 0.25));
            r.breacher_12g = Math.min(30, (r.breacher_12g || 0) + add);
            calloutText += ` / +${add} 12G`;
          } else if (p.weaponId === 'pdw_9') {
            const add = Math.max(8, item.value);
            r.pdw_9 = Math.min(120, (r.pdw_9 || 0) + add);
            calloutText += ` / +${add} PDW`;
          } else if (p.weaponId === 'rifle_308') {
            const add = Math.max(3, Math.round(item.value * 0.35));
            r.rifle_308 = Math.min(48, (r.rifle_308 || 0) + add);
            calloutText += ` / +${add} 308`;
          } else if (p.weaponId === 'revolver_357') {
            const add = Math.max(3, Math.round(item.value * 0.3));
            r.revolver_357 = Math.min(24, (r.revolver_357 || 0) + add);
            calloutText += ` / +${add} .357`;
          }
          this.emit('callout', {
            x: item.x,
            z: item.z,
            text: calloutText,
            color: '#eab308',
          });
        } else if (item.kind === 'medkit') {
          p.hp = Math.min(p.maxHp, p.hp + item.value);
          p.bleedTimer = 0;
          p.infection = Math.max(0, (p.infection || 0) - 30);
          const w = p.wounds;
          const worst = ['arm', 'leg', 'head'].reduce(
            (a, b) => ((w[b] || 0) > (w[a] || 0) ? b : a),
            'arm'
          );
          if ((w[worst] || 0) > 0) w[worst] -= 1;
          this.emit('callout', {
            x: item.x,
            z: item.z,
            text: `+${item.value} HP`,
            color: '#f87171',
          });
        } else if (item.kind === 'bandage') {
          p.bleedTimer = 0;
          this.emit('callout', { x: item.x, z: item.z, text: 'BANDAGED', color: '#f8fafc' });
        } else if (item.kind === 'painkillers') {
          p.panic = 0;
          this.emit('callout', { x: item.x, z: item.z, text: 'PAINKILLERS', color: '#60a5fa' });
        } else if (item.kind === 'adrenaline') {
          this.focusTimer = Math.max(this.focusTimer || 0, 2);
          this.emit('callout', { x: item.x, z: item.z, text: 'ADRENALINE!', color: '#facc15' });
        } else {
          p.xp += item.value;
          if (p.xp >= p.xpToNext) {
            this.triggerLevelUp();
            break;
          }
        }
      }
    }
  }

  triggerLevelUp() {
    const p = this.player;
    p.xp -= p.xpToNext;
    p.level += 1;
    p.xpToNext = Math.round(p.xpToNext * 1.32 + 12);
    this.pendingDraft = this.compiler.draftThree(this.equippedNodes);
    if (this.pendingDraft.length > 0) {
      this.state = 'LEVEL_UP';
      this.emit('levelUp', { level: p.level });
    }
  }

  pickNode(index) {
    if (this.state !== 'LEVEL_UP') return false;
    const node = this.pendingDraft[index];
    if (!node) return false;

    const prevHeal = this.stats.healOnDraft;
    this.equippedNodes.push(node);
    this.stats = this.applyMetaBonuses(computeGunFuStats(this.equippedNodes));

    const p = this.player;
    const weapon = this.getWeapon();
    p.maxHp = Math.round(this.stats.maxHp * this.getSpecialist().hpMult) + (this.runBonusHp || 0);
    p.maxAmmo = Math.max(STAT_CLAMPS.minAmmo, weapon.magSize + this.stats.bonusAmmo);
    p.ammo = Math.min(p.ammo, p.maxAmmo);
    const healDelta = Math.max(0, this.stats.healOnDraft - prevHeal);
    p.hp = Math.min(p.maxHp, p.hp + 12 + healDelta);

    this.pendingDraft = [];
    this.state = 'PLAYING';
    return true;
  }

  canRerollDraft() {
    return this.state === 'LEVEL_UP' && this.player.hp > 20;
  }

  rerollDraft() {
    if (!this.canRerollDraft()) return false;
    const p = this.player;
    const next = this.compiler.draftThree(this.equippedNodes);
    if (next.length > 0) {
      p.hp -= 15;
      this.pendingDraft = next;
      return true;
    }
    return false;
  }
}
