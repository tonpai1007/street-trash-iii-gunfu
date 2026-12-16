import {
  ARENA_HALF,
  OIL_SLICKS,
  ROOFTOP_HALF,
  ROOFTOP_OBSTACLES,
  URBAN_OBSTACLES,
  applyImpulse,
  computeIsoMoveVector,
  integrateBody,
  reflectVelocity,
  resolveDominoCollisions,
  resolveWallCollision,
} from './physics.js';
import {
  STAT_CLAMPS,
  computeGunFuStats,
  createCircuitCompiler,
  dispatchCircuitEvent,
} from './circuit.js';
import { getWeaponById, computeDamageAtRange } from './weapons.js';

export const DEFAULT_DRUMS = [
  { id: 'drum_1', x: -5.5, z: -2.0 },
  { id: 'drum_2', x: 5.5, z: 2.0 },
  { id: 'drum_3', x: -3.0, z: 7.5 },
  { id: 'drum_4', x: 3.0, z: -7.5 },
];

export const DEFAULT_FUSES = [
  { id: 'fuse_1', x: -10, z: -10 },
  { id: 'fuse_2', x: 10, z: -10 },
  { id: 'fuse_3', x: -10, z: 10 },
  { id: 'fuse_4', x: 10, z: 10 },
];

export class GunFuSimulation {
  constructor() {
    this.compiler = createCircuitCompiler();
    this.reset();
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
    this.arenaHalf = ARENA_HALF;
    this.obstacles = URBAN_OBSTACLES;
    this.oilSlicks = OIL_SLICKS;

    this.fuses = DEFAULT_FUSES.map((f) => ({ ...f, collected: false }));
    this.fusesCollected = 0;
    this.fusesTotal = this.fuses.length;
    this.liftPos = { x: 0, z: 0, radius: 2.1, active: false };
    this.rooftopTimer = 60;
    this.spotlightAngle = 0;

    this.carAlarms = URBAN_OBSTACLES.filter((o) => o.kind === 'car').map((car) => ({
      id: car.id,
      x: car.x,
      z: car.z,
      alarmTimer: 0,
      cooldown: 0,
    }));

    this.compiler.reset();
    this.equippedNodes = [];
    this.pendingDraft = [];
    this.stats = computeGunFuStats([]);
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
      hp: 100,
      maxHp: 100,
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
    };

    this.cursor = { x: 5, z: -5 };
    this.keys = { w: false, a: false, s: false, d: false };
    this.firingHeld = false;

    this.enemies = [];
    this.projectiles = [];
    this.pickups = [];
    this.fuelDrums = DEFAULT_DRUMS.map((d) => ({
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

  startRun() {
    this.reset();
    this.state = 'PLAYING';
    for (let i = 0; i < 5; i += 1) {
      this.spawnEnemy(i === 4 ? 'sprinter' : 'walker');
    }
    this.emit('actBanner', {
      act: 1,
      title: 'ACT 1 // STREET SCAVENGE',
      sub: 'COLLECT 4 LIFT FUSES',
    });
  }

  getWeapon() {
    return getWeaponById(this.player.weaponId);
  }

  getPrimaryObjectiveTarget() {
    const p = this.player;
    if (this.act === 1) {
      let best = null;
      let bestDist = Infinity;
      for (const fuse of this.fuses) {
        if (fuse.collected) continue;
        const d = Math.hypot(fuse.x - p.x, fuse.z - p.z);
        if (d < bestDist) {
          bestDist = d;
          best = fuse;
        }
      }
      if (best) {
        return { kind: 'fuse', label: 'FUSE', x: best.x, z: best.z, dist: bestDist };
      }
    } else if (this.act === 2 && this.liftPos.active) {
      return {
        kind: 'lift',
        label: 'CARGO LIFT',
        x: this.liftPos.x,
        z: this.liftPos.z,
        dist: Math.hypot(this.liftPos.x - p.x, this.liftPos.z - p.z),
      };
    }
    return null;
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

  grantKineticAmmo(shells = 0, pdwRounds = 0) {
    const r = this.player.reserves;
    r.breacher_12g = Math.min(30, r.breacher_12g + shells);
    r.pdw_9 = Math.min(120, r.pdw_9 + pdwRounds);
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
    if (kind === 'SPRINTER_PACK') {
      for (let i = 0; i < 5; i += 1) this.spawnEnemy('sprinter');
      this.emit('actBanner', {
        act: this.act,
        title: 'EVENT // SPRINTER PACK',
        sub: 'FLANKING RUNNERS — USE 12G OR SLIDE',
      });
    } else if (kind === 'RIOT_PHALANX') {
      for (let i = 0; i < 3; i += 1) this.spawnEnemy('bruiser');
      this.emit('actBanner', {
        act: this.act,
        title: 'EVENT // RIOT PHALANX',
        sub: 'ARMORED WALL — STAGGER OR +FMJ',
      });
    } else if (kind === 'BLACKOUT') {
      this.blackoutTimer = 12;
      this.emit('actBanner', {
        act: this.act,
        title: 'EVENT // SECTOR BLACKOUT',
        sub: 'POWER OUT — RELY ON LASER & MUZZLE FLASH',
      });
    }
  }

  update(dt) {
    if (this.state !== 'PLAYING') return;
    const stepDt = Math.min(dt, 0.05);
    this.elapsed += stepDt;
    this.blackoutTimer = Math.max(0, this.blackoutTimer - stepDt);

    if (this.act < 3 && this.elapsed >= this.nextEventAt) {
      const rotation = ['SPRINTER_PACK', 'RIOT_PHALANX', 'BLACKOUT'];
      const kind = rotation[this.eventRotationIndex % rotation.length];
      this.eventRotationIndex += 1;
      this.nextEventAt += 32;
      this.triggerSetPiece(kind);
    }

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

    if (this.firingHeld || p.autoAim) {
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
    const p = this.player;
    if (this.act === 1) {
      for (const fuse of this.fuses) {
        if (fuse.collected) continue;
        if (Math.hypot(p.x - fuse.x, p.z - fuse.z) <= 1.25 + p.radius) {
          fuse.collected = true;
          this.fusesCollected += 1;
          p.xp += 15;
          this.emit('callout', {
            x: fuse.x,
            z: fuse.z,
            text: `LIFT FUSE ${this.fusesCollected}/${this.fusesTotal}`,
            color: '#facc15',
          });
          if (p.xp >= p.xpToNext) {
            this.triggerLevelUp();
          }
          if (this.fusesCollected >= this.fusesTotal) {
            this.act = 2;
            this.liftPos.active = true;
            this.emit('actBanner', {
              act: 2,
              title: 'ACT 2 // CARGO LIFT ACTIVE',
              sub: 'REACH CENTER LIFT PAD',
            });
            this.emit('callout', {
              x: this.liftPos.x,
              z: this.liftPos.z,
              text: 'CARGO LIFT ACTIVE AT CENTER!',
              color: '#4ade80',
            });
          }
        }
      }
    } else if (this.act === 2) {
      if (Math.hypot(p.x - this.liftPos.x, p.z - this.liftPos.z) <= this.liftPos.radius) {
        this.startRooftopAct();
      }
    } else if (this.act === 3) {
      this.rooftopTimer = Math.max(0, this.rooftopTimer - dt);
      this.spotlightAngle += dt * 0.9;
      if (this.rooftopTimer <= 0) {
        this.state = 'VICTORY';
        this.emit('victory', {
          elapsed: this.elapsed,
          wave: this.wave,
          kills: this.kills,
          wallSlams: this.wallSlams,
        });
      }
    }
  }

  startRooftopAct() {
    this.act = 3;
    this.arenaHalf = ROOFTOP_HALF;
    this.obstacles = ROOFTOP_OBSTACLES;
    this.oilSlicks = [];
    this.carAlarms = [];
    this.liftPos.active = false;
    this.rooftopTimer = 60;
    this.spotlightAngle = 0;

    this.enemies = [];
    this.projectiles = [];
    this.pickups = [];
    this.fuelDrums = [
      { id: 'r_drum_1', x: 0, z: -9, hp: 40, maxHp: 40, radius: 0.62, alive: true },
      { id: 'r_drum_2', x: 0, z: 9, hp: 40, maxHp: 40, radius: 0.62, alive: true },
    ];

    const p = this.player;
    p.x = 0;
    p.z = 0;
    p.vx = 0;
    p.vz = 0;
    p.shieldEnemyId = null;
    p.hp = Math.min(p.maxHp, p.hp + 25);

    this.spawnEnemy('boss', { x: 0, z: -12 });
    this.emit('actChanged', { act: 3 });
    this.emit('actBanner', {
      act: 3,
      title: 'ACT 3 // ROOFTOP EXTRACTION',
      sub: 'SURVIVE 60S FOR CHOPPER',
    });
    this.emit('callout', {
      x: 0,
      z: 0,
      text: 'ACT 3: ROOFTOP HOLDOUT (60s)',
      color: '#facc15',
    });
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

    if (p.slideTimer > 0) {
      p.slideTimer = Math.max(0, p.slideTimer - dt);
      p.vx = p.slideDirX * 19.5;
      p.vz = p.slideDirZ * 19.5;
      p.x += p.vx * dt;
      p.z += p.vz * dt;

      for (const e of this.enemies) {
        if (e.grabbed) continue;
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
    const pen = this.stats.penetration + (overPressured ? 1 : 0);
    const spread = Math.min(weapon.spreadMax, weapon.spreadBase + p.spreadBloom);

    for (let k = 0; k < weapon.pellets; k += 1) {
      const pelletOffset =
        weapon.pellets > 1
          ? ((k / (weapon.pellets - 1)) - 0.5) * spread * 2 +
            (Math.random() - 0.5) * spread * 0.35
          : (Math.random() - 0.5) * spread * 2;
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
        this.grantKineticAmmo(3, 16);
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

  detonateDrum(drum) {
    if (!drum.alive) return;
    drum.alive = false;
    const radius = 5.5 * this.stats.explosionMult;
    const maxDmg = Math.round(95 * this.stats.explosionMult);

    this.emit('explosion', { x: drum.x, z: drum.z, radius });
    this.emit('feel', { tier: 'large' });
    this.emit('callout', { x: drum.x, z: drum.z, text: 'DETONATION!', color: '#fb923c' });

    for (let i = this.enemies.length - 1; i >= 0; i -= 1) {
      const e = this.enemies[i];
      const dx = e.x - drum.x;
      const dz = e.z - drum.z;
      const d = Math.hypot(dx, dz);
      if (d <= radius) {
        const falloff = 1 - d / radius;
        const dmg = Math.max(15, Math.round(maxDmg * (0.35 + 0.65 * falloff)));
        applyImpulse(e, dx || 1, dz, 1100 * falloff);
        e.staggerTimer = Math.max(e.staggerTimer, 0.9);
        this.damageEnemy(e, dmg, true);
      }
    }

    for (const other of this.fuelDrums) {
      if (!other.alive || other.id === drum.id) continue;
      if (Math.hypot(other.x - drum.x, other.z - drum.z) <= radius) {
        this.detonateDrum(other);
      }
    }
  }

  spawnEnemy(type, pos = null) {
    const edge = this.arenaHalf - 1.5;
    let x = 0;
    let z = 0;
    if (pos) {
      x = pos.x;
      z = pos.z;
    } else {
      const side = Math.floor(Math.random() * 4);
      const t = (Math.random() * 2 - 1) * edge;
      if (side === 0) { x = -edge; z = t; }
      else if (side === 1) { x = edge; z = t; }
      else if (side === 2) { x = t; z = -edge; }
      else { x = t; z = edge; }
    }

    const hpScale = 1 + (this.wave - 1) * 0.22;
    const defs = {
      walker: { hp: 36, mass: 70, speed: 3.5, radius: 0.52, damage: 12, xp: 7 },
      sprinter: { hp: 24, mass: 55, speed: 5.4, radius: 0.45, damage: 10, xp: 9 },
      bruiser: { hp: 130, mass: 150, speed: 2.3, radius: 0.78, damage: 20, xp: 20 },
      lunger: { hp: 46, mass: 75, speed: 3.4, radius: 0.52, damage: 16, xp: 14 },
      volatile: { hp: 40, mass: 85, speed: 3.0, radius: 0.56, damage: 14, xp: 14 },
      boss: { hp: 650, mass: 260, speed: 3.1, radius: 1.15, damage: 25, xp: 100 },
    };
    const cfg = defs[type] || defs.walker;

    this.enemies.push({
      id: this.nextId++,
      type,
      x,
      z,
      vx: 0,
      vz: 0,
      mass: cfg.mass,
      hp: type === 'boss' ? cfg.hp : Math.round(cfg.hp * hpScale),
      maxHp: type === 'boss' ? cfg.hp : Math.round(cfg.hp * hpScale),
      speed: cfg.speed,
      radius: cfg.radius,
      damage: cfg.damage,
      xp: cfg.xp,
      facingAngle: 0,
      staggerTimer: 0,
      hitFlash: 0,
      grabbed: false,
      hurled: false,
      dominoDepth: 0,
      dominoCooldownIds: null,
      telegraphTimer: 0,
      lungeCooldown: 2.0 + Math.random(),
      lungeDirX: 0,
      lungeDirZ: 0,
      bossCharging: false,
      slamCooldown: 5.0,
      slamTelegraph: 0,
    });
  }

  updateSpawning(dt) {
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;

    const maxEnemies = this.act === 3 ? 12 : 12 + this.wave * 5;
    if (this.enemies.length < maxEnemies) {
      const r = Math.random();
      if (this.wave >= 3 && r < 0.14) this.spawnEnemy('volatile');
      else if (this.wave >= 2 && r < 0.30) this.spawnEnemy('lunger');
      else if (this.wave >= 2 && r < 0.45) this.spawnEnemy('bruiser');
      else if (r < 0.65) this.spawnEnemy('sprinter');
      else this.spawnEnemy('walker');
    }

    this.spawnTimer = Math.max(0.32, 1.15 - this.wave * 0.08);
  }

  findActiveCarAlarm(e) {
    if (e.type === 'boss') return null;
    let best = null;
    let bestDist = 14.5;
    for (const alarm of this.carAlarms) {
      if (alarm.alarmTimer <= 0) continue;
      const d = Math.hypot(alarm.x - e.x, alarm.z - e.z);
      if (d <= bestDist) {
        bestDist = d;
        best = alarm;
      }
    }
    return best;
  }

  updateEnemies(dt) {
    const p = this.player;
    for (let i = this.enemies.length - 1; i >= 0; i -= 1) {
      const e = this.enemies[i];
      if (!e) continue;
      if (e.grabbed) continue;

      e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.staggerTimer = Math.max(0, e.staggerTimer - dt);
      e.lungeCooldown = Math.max(0, e.lungeCooldown - dt);

      const alarmTarget = this.findActiveCarAlarm(e);
      const targetX = alarmTarget ? alarmTarget.x : p.x;
      const targetZ = alarmTarget ? alarmTarget.z : p.z;

      const dx = targetX - e.x;
      const dz = targetZ - e.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      const dirX = dx / dist;
      const dirZ = dz / dist;

      if (e.staggerTimer <= 0) {
        if (e.type === 'lunger' || e.type === 'boss') {
          if (e.type === 'boss') {
            e.slamCooldown = Math.max(0, e.slamCooldown - dt);
            if (e.bossCharging && Math.hypot(e.vx, e.vz) < 6.0) {
              e.bossCharging = false;
            }
          }

          if (e.type === 'boss' && e.slamTelegraph > 0) {
            e.slamTelegraph -= dt;
            if (e.slamTelegraph <= 0) {
              e.slamCooldown = 6.0;
              this.emit('explosion', { x: e.x, z: e.z, radius: 5.0 });
              this.emit('feel', { tier: 'large' });
              if (Math.hypot(p.x - e.x, p.z - e.z) <= 5.0 && p.invulnTimer <= 0) {
                this.damagePlayer(22);
              }
            }
          } else if (e.telegraphTimer > 0) {
            e.telegraphTimer -= dt;
            if (e.telegraphTimer <= 0) {
              const mult = e.type === 'boss' ? 19.0 : 16.5;
              applyImpulse(e, e.lungeDirX, e.lungeDirZ, e.mass * mult);
              if (e.type === 'boss') e.bossCharging = true;
              e.lungeCooldown = e.type === 'boss' ? 4.0 : 3.2;
            }
          } else if (
            e.type === 'boss' &&
            dist < 5.5 &&
            e.slamCooldown <= 0 &&
            !alarmTarget
          ) {
            e.slamTelegraph = 0.85;
            e.facingAngle = Math.atan2(dirZ, dirX);
          } else if (dist < 8.5 && e.lungeCooldown <= 0 && !alarmTarget) {
            e.telegraphTimer = 0.65;
            e.lungeDirX = dirX;
            e.lungeDirZ = dirZ;
            e.facingAngle = Math.atan2(dirZ, dirX);
          } else if (dist > 1.8 || !alarmTarget) {
            e.x += dirX * e.speed * dt;
            e.z += dirZ * e.speed * dt;
            e.facingAngle = Math.atan2(dirZ, dirX);
          }
        } else if (dist > 1.8 || !alarmTarget) {
          e.x += dirX * e.speed * dt;
          e.z += dirZ * e.speed * dt;
          e.facingAngle = Math.atan2(dirZ, dirX);
        }
      }

      integrateBody(e, dt, this.oilSlicks);

      // Hurled bowling zombie detonating a fuel drum
      if (e.hurled && Math.hypot(e.vx, e.vz) >= 8.0) {
        for (const drum of this.fuelDrums) {
          if (!drum.alive) continue;
          if (Math.hypot(e.x - drum.x, e.z - drum.z) <= e.radius + drum.radius) {
            this.detonateDrum(drum);
            break;
          }
        }
      } else if (Math.hypot(e.vx, e.vz) < 4.0) {
        e.hurled = false;
      }

      const slam = resolveWallCollision(e, this.obstacles, this.arenaHalf);
      if (slam.slammed) {
        const crushDmg = Math.round(0.32 * e.mass * (slam.normalSpeed / 5) * this.stats.wallSlamMult);
        if (e.type === 'boss' && e.bossCharging) {
          e.bossCharging = false;
          e.staggerTimer = Math.max(e.staggerTimer, 2.5);
          this.emit('callout', { x: e.x, z: e.z, text: 'BOSS CRASHED! +50% DMG', color: '#4ade80' });
        } else {
          e.staggerTimer = Math.max(e.staggerTimer, 1.3);
        }
        this.wallSlams += 1;
        this.grantKineticAmmo(1, 6);
        this.addFlow(20);
        this.triggerCircuit('ON_WALL_SLAM', { enemy: e });
        this.emit('wallSlam', { x: e.x, z: e.z, damage: crushDmg });
        this.emit('feel', { tier: 'medium' });
        if (e.type === 'volatile') {
          this.emit('callout', { x: e.x, z: e.z, text: 'VOLATILE SLAM!', color: '#e879f9' });
          this.damageEnemy(e, e.hp + 999, true);
        } else {
          this.emit('callout', { x: e.x, z: e.z, text: `WALL SLAM -${crushDmg}`, color: '#facc15' });
          this.damageEnemy(e, crushDmg, true);
        }
        if (this.enemies[i] !== e) continue;
      }

      // Player contact damage (or Human Shield soak!)
      const pdx = p.x - e.x;
      const pdz = p.z - e.z;
      const minSep = p.radius + e.radius;
      if (pdx * pdx + pdz * pdz < minSep * minSep && p.invulnTimer <= 0 && e.staggerTimer <= 0) {
        this.damagePlayer(e.damage);
      }
    }

    resolveDominoCollisions(this.enemies, (a, b, dmg) => {
      this.dominoHits += 1;
      this.grantKineticAmmo(1, 4);
      this.addFlow(15);
      this.emit('domino', { x: b.x, z: b.z, damage: dmg });
      this.emit('callout', { x: b.x, z: b.z, text: `DOMINO -${dmg}`, color: '#38bdf8' });
      this.damageEnemy(b, dmg, true);
    });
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
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const proj = this.projectiles[i];
      proj.life -= dt;
      proj.x += proj.vx * dt;
      proj.z += proj.vz * dt;

      if (proj.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      const wallHit = this.checkProjectileObstacle(proj);
      if (wallHit) {
        if (wallHit.obstacle && wallHit.obstacle.kind === 'car') {
          const alarm = this.carAlarms.find((a) => a.id === wallHit.obstacle.id);
          if (alarm && alarm.cooldown <= 0) {
            alarm.alarmTimer = 5.5;
            alarm.cooldown = 12.0;
            this.emit('carAlarm', { x: alarm.x, z: alarm.z });
            this.emit('callout', {
              x: alarm.x,
              z: alarm.z,
              text: 'CAR ALARM! (LURING)',
              color: '#facc15',
            });
          }
        }

        if (proj.bouncesLeft > 0) {
          proj.bouncesLeft -= 1;
          const refl = reflectVelocity(proj.vx, proj.vz, wallHit.nx, wallHit.nz);
          proj.vx = refl.vx;
          proj.vz = refl.vz;
          proj.hitIds.clear();
          this.emit('ricochet', { x: proj.x, z: proj.z });
        } else {
          this.projectiles.splice(i, 1);
          continue;
        }
      }

      let consumed = false;
      for (const drum of this.fuelDrums) {
        if (!drum.alive) continue;
        const dx = drum.x - proj.x;
        const dz = drum.z - proj.z;
        const r = drum.radius + proj.radius;
        if (dx * dx + dz * dz <= r * r) {
          drum.hp -= proj.damage;
          if (drum.hp <= 0) this.detonateDrum(drum);
          this.projectiles.splice(i, 1);
          consumed = true;
          break;
        }
      }
      if (consumed) continue;

      for (let j = this.enemies.length - 1; j >= 0; j -= 1) {
        const e = this.enemies[j];
        if (e.grabbed || proj.hitIds.has(e.id)) continue;
        const dx = e.x - proj.x;
        const dz = e.z - proj.z;
        const r = e.radius + proj.radius;
        if (dx * dx + dz * dz <= r * r) {
          proj.hitIds.add(e.id);
          if (proj.kind === 'mag') {
            e.staggerTimer = Math.max(e.staggerTimer, 1.1);
            this.addFlow(20);
            applyImpulse(e, proj.vx, proj.vz, 380);
            this.damageEnemy(e, proj.damage, true);
            this.projectiles.splice(i, 1);
            consumed = true;
            break;
          }

          const distFromOrigin = Math.hypot(proj.x - proj.originX, proj.z - proj.originZ);
          if (distFromOrigin <= 4.5) {
            e.staggerTimer = Math.max(e.staggerTimer, 0.35 * (proj.staggerMult || 1));
            this.triggerCircuit('CLOSE_RANGE', { enemy: e });
          }

          const projWeapon = getWeaponById(proj.weaponId);
          const falloffDmg = computeDamageAtRange(projWeapon, distFromOrigin);
          const scaledDmg = Math.max(
            4,
            Math.round(falloffDmg * (proj.damage / Math.max(1, projWeapon.damage)))
          );
          const bypassArmor = e.staggerTimer > 0 || proj.penetration > 1;
          this.damageEnemy(e, scaledDmg, bypassArmor, { x: proj.originX, z: proj.originZ });
          applyImpulse(e, proj.vx, proj.vz, 160 * (proj.staggerMult || 1));

          proj.penetration -= 1;
          proj.damage = Math.max(6, Math.round(proj.damage * 0.85));
          if (proj.penetration <= 0) {
            this.projectiles.splice(i, 1);
            consumed = true;
            break;
          }
        }
      }
      if (consumed) continue;
    }
  }

  checkProjectileObstacle(proj) {
    if (Math.abs(proj.x) >= this.arenaHalf) {
      const nx = proj.x >= this.arenaHalf ? -1 : 1;
      proj.x = Math.max(-this.arenaHalf + 0.05, Math.min(this.arenaHalf - 0.05, proj.x));
      return { nx, nz: 0, obstacle: null };
    }
    if (Math.abs(proj.z) >= this.arenaHalf) {
      const nz = proj.z >= this.arenaHalf ? -1 : 1;
      proj.z = Math.max(-this.arenaHalf + 0.05, Math.min(this.arenaHalf - 0.05, proj.z));
      return { nx: 0, nz, obstacle: null };
    }
    for (const obs of this.obstacles) {
      const hw = obs.w * 0.5 + proj.radius;
      const hd = obs.d * 0.5 + proj.radius;
      const dx = proj.x - obs.x;
      const dz = proj.z - obs.z;
      if (Math.abs(dx) <= hw && Math.abs(dz) <= hd) {
        const penX = hw - Math.abs(dx);
        const penZ = hd - Math.abs(dz);
        if (penX < penZ) {
          const nx = dx >= 0 ? 1 : -1;
          proj.x += nx * (penX + 0.04);
          return { nx, nz: 0, obstacle: obs };
        }
        const nz = dz >= 0 ? 1 : -1;
        proj.z += nz * (penZ + 0.04);
        return { nx: 0, nz, obstacle: obs };
      }
    }
    return null;
  }

  damageEnemy(enemy, rawDamage, bypassArmor = false, hitFromPos = null) {
    let dmg = rawDamage;
    if (enemy.type === 'bruiser' && !bypassArmor && enemy.staggerTimer <= 0) {
      if (hitFromPos) {
        const dx = hitFromPos.x - enemy.x;
        const dz = hitFromPos.z - enemy.z;
        const len = Math.hypot(dx, dz) || 1;
        const dot = Math.cos(enemy.facingAngle) * (dx / len) + Math.sin(enemy.facingAngle) * (dz / len);
        if (dot > 0.35) {
          dmg = Math.max(3, Math.round(rawDamage * 0.25));
          this.emit('callout', { x: enemy.x, z: enemy.z, text: 'ARMOR BLOCK', color: '#94a3b8' });
        } else if (dot < -0.25) {
          dmg = Math.round(rawDamage * 1.5);
          this.emit('callout', { x: enemy.x, z: enemy.z, text: 'FLANK CRIT!', color: '#facc15' });
        } else {
          dmg = Math.max(4, Math.round(rawDamage * 0.65));
        }
      } else {
        dmg = Math.max(4, Math.round(rawDamage * 0.5));
      }
    }
    if (enemy.type === 'boss' && enemy.staggerTimer > 0) {
      dmg = Math.round(dmg * 1.5);
    }
    enemy.hp -= dmg;
    enemy.hitFlash = 0.12;
    this.emit('hitConfirm', { killed: enemy.hp <= 0 });

    if (enemy.hp <= 0) {
      const idx = this.enemies.indexOf(enemy);
      if (idx !== -1) this.enemies.splice(idx, 1);
      if (this.player.shieldEnemyId === enemy.id) {
        this.player.shieldEnemyId = null;
      }
      this.kills += 1;
      this.triggerCircuit('ON_KILL', { enemy });
      this.pickups.push({
        id: this.nextId++,
        x: enemy.x,
        z: enemy.z,
        value: enemy.xp,
      });

      if (enemy.type === 'volatile') {
        this.emit('explosion', { x: enemy.x, z: enemy.z, radius: 4.5 });
        this.emit('feel', { tier: 'large' });
        for (let k = this.enemies.length - 1; k >= 0; k -= 1) {
          const other = this.enemies[k];
          const d = Math.hypot(other.x - enemy.x, other.z - enemy.z);
          if (d <= 4.5) {
            applyImpulse(other, other.x - enemy.x, other.z - enemy.z, 850);
            this.damageEnemy(other, 55, true);
          }
        }
      }
      return true;
    }
    return false;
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
        p.xp += item.value;
        this.pickups.splice(i, 1);
        if (p.xp >= p.xpToNext) {
          this.triggerLevelUp();
          break;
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
    this.stats = computeGunFuStats(this.equippedNodes);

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
    p.hp -= 15;
    const next = this.compiler.draftThree(this.equippedNodes);
    if (next.length > 0) {
      this.pendingDraft = next;
      return true;
    }
    return false;
  }
}
