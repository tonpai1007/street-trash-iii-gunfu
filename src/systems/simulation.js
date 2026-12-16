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
import { getWeaponById } from './weapons.js';
import { createRng } from '../core/rng.js';
import { EnemySystem } from './enemies.js';
import { ProjectileSystem } from './projectiles.js';
import { ActProgression } from './acts.js';
import {
  applyExplosion as explodeAt,
  detonateDrum as detonateDrumInSim,
  updateFireZones as updateFireZonesInSim,
} from './explosions.js';

export const DEFAULT_DRUMS = [
  { id: 'drum_1', x: -5.5, z: -2.0 },
  { id: 'drum_2', x: 5.5, z: 2.0 },
  { id: 'drum_3', x: -3.0, z: 7.5 },
  { id: 'drum_4', x: 3.0, z: -7.5 },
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
    const meta = options.meta || {};
    const rank = (v) => Math.max(0, Math.min(5, Math.floor(Number(v) || 0)));
    this.metaUpgrades = { hp: rank(meta.hp), speed: rank(meta.speed), damage: rank(meta.damage) };
    this.compiler = createCircuitCompiler(this.rng);
    this.enemySystem = new EnemySystem(this);
    this.projectileSystem = new ProjectileSystem(this);
    this.actSystem = new ActProgression(this);
    this.reset();
  }

  generateStreetLayout() {
    const rng = this.rng;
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

  getRunScore() {
    return this.kills * 10 + Math.max(0, this.wave - 1) * 150 + Math.floor(this.elapsed);
  }

  reset() {
    this.state = 'TITLE'; // TITLE | PLAYING | PAUSED | LEVEL_UP | GAME_OVER | VICTORY
    this.elapsed = 0;
    this.wave = 1;
    this.kills = 0;
    this.wallSlams = 0;
    this.dominoHits = 0;
    this.nextId = 1;

    this.act = 1; // 1: Street Scavenge | 2: Cargo Lift | 3: Rooftop Holdout
    this.mode = this.mode === 'survival' ? 'survival' : 'campaign';
    this.arenaHalf = ARENA_HALF;
    const layout = this.generateStreetLayout();
    this.obstacles = layout.obstacles;
    this.oilSlicks = layout.oilSlicks;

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
    this.nextEventAt = 32;
    this.eventRotationIndex = 0;
    this.inputBuffer = { slide: 0, cqc: 0 };

    this.player = {
      x: 0,
      z: 0,
      vx: 0,
      vz: 0,
      mass: 75,
      radius: 0.58,
      hp: this.stats.maxHp,
      maxHp: this.stats.maxHp,
      flow: 0,
      flowDecayDelay: 0,
      xp: 0,
      xpToNext: 28,
      level: 1,
      aimAngle: 0,
      weaponId: startWeapon.id,
      ammo: startWeapon.magSize,
      maxAmmo: startWeapon.magSize,
      reserves: {
        pistol_9mm: Infinity,
        breacher_12g: 15,
        pdw_9: 72,
        rifle_308: 32,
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
      bottles: 3,
      bottleCooldown: 0,
      stunTimer: 0,
    };

    this.cursor = { x: 5, z: -5 };
    this.keys = { w: false, a: false, s: false, d: false };
    this.firingHeld = false;

    this.enemies = [];
    this.projectiles = [];
    this.pickups = [];
    this.fuelDrums = layout.drums.map((d) => ({
      ...d,
      hp: 40,
      maxHp: 40,
      radius: 0.62,
      alive: true,
    }));

    this.spawnTimer = 0.6;
    this.drumRespawnTimer = 0;

    this.guide = {
      visible: true,
      completedAt: null,
      steps: {
        moved: false,
        moveDist: 0,
        shotOrThrow: false,
        slid: false,
        cqcShoved: false,
      },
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
    for (let i = 0; i < 5; i += 1) {
      this.spawnEnemy(i === 4 ? 'sprinter' : 'walker');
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
    }
  }

  getWeapon() {
    return getWeaponById(this.player.weaponId);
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

  getCqcPromptTarget() {
    if (this.state !== 'PLAYING' || this.player.shieldEnemyId !== null) return null;
    const p = this.player;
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

  getFlowTier() {
    if (this.player.flow >= 80) return 'OVERDRIVE';
    if (this.player.flow >= 40) return 'HOT';
    return 'COLD';
  }

  addFlow(amount) {
    this.player.flow = Math.min(100, this.player.flow + amount);
    this.player.flowDecayDelay = 2.6;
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
    return this.guide.visible;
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

  grantKineticAmmo(shells = 0, pdwRounds = 0, rifleRounds = 0) {
    const r = this.player.reserves;
    r.breacher_12g = Math.min(30, r.breacher_12g + shells);
    r.pdw_9 = Math.min(120, r.pdw_9 + pdwRounds);
    r.rifle_308 = Math.min(48, (r.rifle_308 || 0) + rifleRounds);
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

    const newWave = 1 + Math.floor(this.elapsed / 25);
    if (newWave > this.wave) {
      this.wave = newWave;
      this.emit('callout', {
        x: this.player.x,
        z: this.player.z,
        text: `WAVE ${this.wave}`,
        color: '#38bdf8',
      });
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

    p.flowDecayDelay = Math.max(0, p.flowDecayDelay - stepDt);
    if (p.flowDecayDelay <= 0 && p.flow > 0) {
      p.flow = Math.max(0, p.flow - 11 * stepDt);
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
    this.updatePlayerMovement(stepDt);
    this.updateHumanShield(stepDt);

    if ((this.firingHeld || p.autoAim) && p.stunTimer <= 0) {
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

    this.updateSpawning(stepDt);
    this.updateEnemies(stepDt);
    this.updateProjectiles(stepDt);
    this.updatePickups(stepDt);
    this.updateFireZones(stepDt);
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
    if (
      this.guide.completedAt !== null &&
      this.guide.visible &&
      this.elapsed - this.guide.completedAt > 3.5
    ) {
      this.guide.visible = false;
    }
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
    if (p.autoAim) {
      const target = this.findAutoAimTarget(16);
      p.autoTargetId = target ? target.id : null;
      if (target) {
        p.aimAngle = Math.atan2(target.z - p.z, target.x - p.x);
        return;
      }
    } else {
      p.autoTargetId = null;
    }
    p.aimAngle = Math.atan2(this.cursor.z - p.z, this.cursor.x - p.x);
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

    if (p.slideTimer > 0) {
      p.slideTimer = Math.max(0, p.slideTimer - dt);
      p.vx = p.slideDirX * 19.5;
      p.vz = p.slideDirZ * 19.5;
      p.x += p.vx * dt;
      p.z += p.vz * dt;

      for (const e of this.enemies) {
        if (e.grabbed || e.type === 'crawler') continue;
        const dx = e.x - p.x;
        const dz = e.z - p.z;
        const r = p.radius + e.radius + 0.35;
        if (dx * dx + dz * dz <= r * r && e.staggerTimer <= 0) {
          e.staggerTimer = 0.75;
          applyImpulse(e, p.slideDirX, p.slideDirZ, 420 * this.stats.impulseMult);
        }
      }
    } else {
      const move = computeIsoMoveVector(this.keys);
      const tier = this.getFlowTier();
      const flowSpeedMult = tier === 'OVERDRIVE' ? 1.22 : tier === 'HOT' ? 1.12 : 1.0;
      p.vx = move.x * this.stats.speed * flowSpeedMult;
      p.vz = move.z * this.stats.speed * flowSpeedMult;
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
    if (p.reloadTimer > 0) return false;

    if (p.ammo <= 0) {
      return this.reloadOrThrowMag();
    }

    if (this.elapsed < p.nextShotTime) return false;
    this.fireSingleShot();
    p.nextShotTime = this.elapsed + this.getEffectiveFireInterval();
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
    const spread = Math.min(weapon.spreadMax, weapon.spreadBase + p.spreadBloom);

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
    let brokeLure = false;
    for (const e of this.enemies) {
      if ((e.distractedUntil || 0) > 0) {
        e.distractedUntil = 0;
        e.distracted = false;
        brokeLure = true;
      }
    }
    if (brokeLure) {
      this.emit('callout', { x: p.x, z: p.z, text: 'LURE BROKEN — GUNFIRE', color: '#94a3b8' });
    }
    this.emit('feel', { tier: weapon.pellets > 1 ? 'medium' : 'small' });

    if (p.ammo === 0) {
      p.overPressuredMag = false;
      this.emit('callout', { x: p.x, z: p.z, text: 'MAG EMPTY [R / LMB THROW]', color: '#fbbf24' });
    }
  }

  reloadOrThrowMag() {
    if (this.state !== 'PLAYING') return false;
    const p = this.player;

    // Active Reload check while reloading
    if (p.reloadTimer > 0) {
      if (p.activeReloadAttempted) return 'already_attempted';
      const progress = 1 - p.reloadTimer / Math.max(0.01, p.reloadDuration);
      if (progress >= 0.42 && progress <= 0.68) {
        p.reloadTimer = 0;
        this.refillMagazineFromReserve();
        p.overPressuredMag = true;
        p.activeReloadAttempted = false;
        this.addFlow(25);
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
    const flowReloadMult = this.getFlowTier() === 'COLD' ? 1.0 : 1.15;
    p.reloadDuration = Math.max(0.55, weapon.reloadTime / (this.stats.reloadSpeedMult * flowReloadMult));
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
        damage: 18,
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
        this.selectWeapon('pistol_9mm');
        this.emit('callout', { x: p.x, z: p.z, text: 'RESERVE EMPTY -> 9MM', color: '#fbbf24' });
      }
    } else {
      if (Number.isFinite(p.reserves[p.weaponId]) && p.reserves[p.weaponId] <= 0) {
        p.reloadTimer = 0;
        this.selectWeapon('pistol_9mm');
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
      this.emit('callout', { x: p.x, z: p.z, text: 'NO BOTTLES', color: '#94a3b8' });
      return false;
    }
    p.bottles -= 1;
    p.bottleCooldown = 0.35;
    const dirX = Math.cos(p.aimAngle);
    const dirZ = Math.sin(p.aimAngle);
    this.projectiles.push({
      id: this.nextId++,
      kind: 'bottle',
      x: p.x + dirX * 0.7,
      z: p.z + dirZ * 0.7,
      originX: p.x,
      originZ: p.z,
      vx: dirX * 20,
      vz: dirZ * 20,
      damage: 0,
      penetration: 0,
      bouncesLeft: 0,
      radius: 0.2,
      life: 1.15,
      hitIds: new Set(),
    });
    this.addFlow(5);
    this.emit('bottleThrow', { x: p.x, z: p.z });
    return true;
  }

  landBottle(x, z) {
    // Bottles do not pull zombies to a point: every zombie in hearing range
    // loses the player's trail for 4s and mills around where it heard the noise.
    const id = this.nextId++;
    let confused = 0;
    for (const e of this.enemies) {
      if (e.type === 'boss') continue;
      const hearing = e.hearing ?? 14.5;
      if (Math.hypot(e.x - x, e.z - z) <= hearing) {
        e.distractedUntil = this.elapsed + 4;
        e.confuseId = id;
        e.confuseX = e.x;
        e.confuseZ = e.z;
        e.searchX = null;
        e.searchTimer = 0;
        confused += 1;
      }
    }
    this.emit('bottleLand', { x, z });
    this.emit('callout', {
      x,
      z,
      text: confused > 0 ? 'CONFUSED!' : 'NOISE...',
      color: confused > 0 ? '#7dd3fc' : '#94a3b8',
    });
  }

  triggerSlide() {
    if (this.state !== 'PLAYING') return false;
    const p = this.player;
    if (p.slideCooldown > 0 || p.slideTimer > 0) {
      this.inputBuffer.slide = 0.13;
      return false;
    }

    const move = computeIsoMoveVector(this.keys);
    let dx = move.x;
    let dz = move.z;
    if (dx === 0 && dz === 0) {
      dx = Math.cos(p.aimAngle);
      dz = Math.sin(p.aimAngle);
    }

    p.slideDirX = dx;
    p.slideDirZ = dz;
    p.slideTimer = 0.18;
    p.slideCooldown = this.stats.slideCooldown;
    p.invulnTimer = Math.max(p.invulnTimer, 0.24);
    this.guide.steps.slid = true;

    this.triggerCircuit('ON_SLIDE');
    this.emit('slide', { x: p.x, z: p.z });
    return true;
  }

  /**
   * RMB / Q press: Point-Blank Finisher on low-HP staggered zombie,
   * Human Shield grab on healthy staggered zombie, or normal CQC Shove.
   */
  startCqcOrGrab() {
    if (this.state !== 'PLAYING') return null;
    const p = this.player;
    if (p.shieldEnemyId !== null) return 'holding';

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
        this.addFlow(35);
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

    this.emit('cqc', { x: p.x, z: p.z, angle: p.aimAngle, hitCount: 1 });
    this.emit('feel', { tier: 'medium' });
    this.emit('callout', { x: e.x, z: e.z, text: 'BOWLING HURL!', color: '#facc15' });
    return true;
  }

  triggerCqcShove() {
    if (this.state !== 'PLAYING') return false;
    const p = this.player;
    if (p.cqcCooldown > 0) {
      this.inputBuffer.cqc = 0.13;
      return false;
    }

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
      e.staggerTimer = Math.max(e.staggerTimer, 0.85);
      e.dominoDepth = 0;
      e.dominoCooldownIds = new Set();

      const impulse = 1050 * this.stats.impulseMult;
      applyImpulse(e, dx / dist, dz / dist, impulse);
      this.damageEnemy(e, 16, true);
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
    return true;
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

  damagePlayer(amount) {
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
    this.emit('playerHit', { damage: amount });
    this.emit('feel', { tier: 'medium' });

    if (p.hp <= 0) {
      this.state = 'GAME_OVER';
      this.emit('gameOver', {
        elapsed: this.elapsed,
        wave: this.wave,
        kills: this.kills,
        wallSlams: this.wallSlams,
      });
    }
  }

  updateProjectiles(dt) {
    return this.projectileSystem.update(dt);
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
      if (dist < 4.5) {
        item.x += (dx / dist) * 15 * dt;
        item.z += (dz / dist) * 15 * dt;
      }
      if (dist < p.radius + 0.5) {
        this.pickups.splice(i, 1);
        if (item.kind === 'bottle') {
          p.bottles = Math.min(5, (p.bottles || 0) + 1);
          this.emit('callout', {
            x: item.x,
            z: item.z,
            text: `+1 BOTTLE (${p.bottles})`,
            color: '#f59e0b',
          });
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
    p.maxHp = this.stats.maxHp;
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
