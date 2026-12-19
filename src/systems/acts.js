import { ROOFTOP_HALF, ROOFTOP_OBSTACLES } from './physics.js';

/** Act objectives, scheduled set-pieces, fuse/lift progression, and rooftop transition. */
export class ActProgression {
  constructor(sim) {
    this.sim = sim;
  }

  updateScheduledEvents() {
    const sim = this.sim;
    if (sim.act < 3 && sim.elapsed >= sim.nextEventAt) {
      const rotation = ['SPRINTER_PACK', 'RIOT_PHALANX', 'BLACKOUT'];
      const kind = rotation[sim.eventRotationIndex % rotation.length];
      sim.eventRotationIndex += 1;
      sim.nextEventAt += 60;
      this.triggerSetPiece(kind);
    }
  }

  getPrimaryObjectiveTarget() {
    if (this.sim.mode === 'survival') return null;
    const p = this.sim.player;
    if (this.sim.act === 1) {
      if (this.sim.altObjective) {
        return { kind: 'zone', label: 'HOLD ZONE', x: 0, z: 0, dist: Math.hypot(p.x, p.z) };
      }
      let best = null;
      let bestDist = Infinity;
      for (const fuse of this.sim.fuses) {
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
    } else if (this.sim.act === 2 && this.sim.liftPos.active) {
      return {
        kind: 'lift',
        label: this.sim.altObjective ? 'HOLD LIFT' : 'CARGO LIFT',
        x: this.sim.liftPos.x,
        z: this.sim.liftPos.z,
        dist: Math.hypot(this.sim.liftPos.x - p.x, this.sim.liftPos.z - p.z),
      };
    } else if (this.sim.act === 3 && this.sim.altObjective) {
      const boss = this.sim.getActiveBoss();
      if (boss) {
        return {
          kind: 'boss',
          label: 'APEX',
          x: boss.x,
          z: boss.z,
          dist: Math.hypot(boss.x - p.x, boss.z - p.z),
        };
      }
    }
    return null;
  }

  triggerSetPiece(kind) {
    if (kind === 'SPRINTER_PACK') {
      for (let i = 0; i < 5; i += 1) this.sim.spawnEnemy('sprinter');
      this.sim.emit('actBanner', {
        act: this.sim.act,
        title: 'EVENT // SPRINTER PACK',
        sub: 'FLANKING RUNNERS — USE 12G OR SLIDE',
      });
    } else if (kind === 'RIOT_PHALANX') {
      for (let i = 0; i < 3; i += 1) this.sim.spawnEnemy('bruiser');
      this.sim.emit('actBanner', {
        act: this.sim.act,
        title: 'EVENT // RIOT PHALANX',
        sub: 'ARMORED WALL — STAGGER OR +FMJ',
      });
    } else if (kind === 'BLACKOUT') {
      this.sim.blackoutTimer = 12;
      this.sim.emit('actBanner', {
        act: this.sim.act,
        title: 'EVENT // SECTOR BLACKOUT',
        sub: 'POWER OUT — RELY ON LASER & MUZZLE FLASH',
      });
    }
  }

  enterAct2() {
    const sim = this.sim;
    sim.act = 2;
    sim.liftPos.active = true;
    sim.emit('actBanner', {
      act: 2,
      title: 'ACT 2 // CARGO LIFT ACTIVE',
      sub: 'REACH CENTER LIFT PAD',
    });
    sim.emit('callout', {
      x: sim.liftPos.x,
      z: sim.liftPos.z,
      text: 'CARGO LIFT ACTIVE AT CENTER!',
      color: '#4ade80',
    });
  }

  update(dt) {
    const p = this.sim.player;
    if (this.sim.mode === 'survival') return;
    if (this.sim.act === 1) {
      if (this.sim.altObjective) {
        if (Math.hypot(p.x, p.z) <= 3.2) {
          this.sim.holdProgress = Math.min(12, (this.sim.holdProgress || 0) + dt);
          if (this.sim.holdProgress >= 12) this.enterAct2();
        }
        return;
      }
      for (const fuse of this.sim.fuses) {
        if (fuse.collected) continue;
        if (Math.hypot(p.x - fuse.x, p.z - fuse.z) <= 1.25 + p.radius) {
          fuse.collected = true;
          this.sim.fusesCollected += 1;
          p.xp += 15;
          this.sim.emit('callout', {
            x: fuse.x,
            z: fuse.z,
            text: `LIFT FUSE ${this.sim.fusesCollected}/${this.sim.fusesTotal}`,
            color: '#facc15',
          });
          if (p.xp >= p.xpToNext) {
            this.sim.triggerLevelUp();
          }
          if (this.sim.fusesCollected >= this.sim.fusesTotal) {
            this.enterAct2();
          }
        }
      }
    } else if (this.sim.act === 2) {
      const d = Math.hypot(p.x - this.sim.liftPos.x, p.z - this.sim.liftPos.z);
      if (d <= this.sim.liftPos.radius) {
        if (this.sim.altObjective) {
          this.sim.liftHoldProgress = Math.min(8, (this.sim.liftHoldProgress || 0) + dt);
          if (this.sim.liftHoldProgress >= 8) {
            if (!this.sim.offerExtraction(3)) this.startRooftop();
          }
        } else if (!this.sim.offerExtraction(3)) {
          this.startRooftop();
        }
      }
    } else if (this.sim.act === 3) {
      this.sim.spotlightAngle += dt * 0.9;
      if (this.sim.altObjective) {
        if (!this.sim.endless && !this.sim.getActiveBoss()) {
          this.sim.state = 'VICTORY';
          this.sim.emit('victory', {
            elapsed: this.sim.elapsed,
            wave: this.sim.wave,
            kills: this.sim.kills,
            wallSlams: this.sim.wallSlams,
          });
        }
        return;
      }
      this.sim.rooftopTimer = Math.max(0, this.sim.rooftopTimer - dt);
      if (this.sim.rooftopTimer <= 0) {
        if (this.sim.endless) {
          this.sim.rooftopTimer = 60;
          this.sim.emit('callout', {
            x: p.x,
            z: p.z,
            text: 'ENDLESS HOLDOUT +60s',
            color: '#f87171',
          });
        } else {
          this.sim.state = 'VICTORY';
          this.sim.emit('victory', {
            elapsed: this.sim.elapsed,
            wave: this.sim.wave,
            kills: this.sim.kills,
            wallSlams: this.sim.wallSlams,
          });
        }
      }
    }
  }

  startRooftop() {
    this.sim.act = 3;
    this.sim.arenaHalf = ROOFTOP_HALF;
    this.sim.obstacles = ROOFTOP_OBSTACLES;
    this.sim.oilSlicks = [];
    this.sim.carAlarms = [];
    this.sim.fireZones = [];
    this.sim.liftPos.active = false;
    this.sim.rooftopTimer = 60;
    this.sim.spotlightAngle = 0;

    this.sim.enemies = [];
    this.sim.projectiles = [];
    this.sim.pickups = [];
    this.sim.fuelDrums = [
      { id: 'r_drum_1', x: 0, z: -9, hp: 40, maxHp: 40, radius: 0.62, alive: true },
      { id: 'r_drum_2', x: 0, z: 9, hp: 40, maxHp: 40, radius: 0.62, alive: true },
    ];

    const p = this.sim.player;
    p.x = 0;
    p.z = 0;
    p.vx = 0;
    p.vz = 0;
    p.shieldEnemyId = null;
    p.hp = Math.min(p.maxHp, p.hp + 25);

    this.sim.spawnEnemy('boss', { x: 0, z: -12 });
    this.sim.emit('actChanged', { act: 3 });
    this.sim.emit('actBanner', {
      act: 3,
      title: 'ACT 3 // ROOFTOP EXTRACTION',
      sub: this.sim.altObjective ? 'ELIMINATE THE APEX INFECTED' : 'SURVIVE 60S FOR CHOPPER',
    });
    this.sim.emit('callout', {
      x: 0,
      z: 0,
      text: this.sim.altObjective ? 'ACT 3: HUNT THE APEX' : 'ACT 3: ROOFTOP HOLDOUT (60s)',
      color: '#facc15',
    });
    this.sim.queueGuideTip('rooftop', 'ROOFTOP: DODGE WIND-UPS TO EARN WITCH TIME');
    this.sim.queueGuideTip('barricade', 'BARRICADES SEAL CORRIDORS - YOU CAN SHOOT OVER THEM');
  }
}
