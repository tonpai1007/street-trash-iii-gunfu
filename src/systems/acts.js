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
      sim.nextEventAt += 32;
      this.triggerSetPiece(kind);
    }
  }

  getPrimaryObjectiveTarget() {
    if (this.sim.mode === 'survival') return null;
    const p = this.sim.player;
    if (this.sim.act === 1) {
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
        label: 'CARGO LIFT',
        x: this.sim.liftPos.x,
        z: this.sim.liftPos.z,
        dist: Math.hypot(this.sim.liftPos.x - p.x, this.sim.liftPos.z - p.z),
      };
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

  update(dt) {
    const p = this.sim.player;
    if (this.sim.mode === 'survival') return;
    if (this.sim.act === 1) {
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
            this.sim.act = 2;
            this.sim.liftPos.active = true;
            this.sim.emit('actBanner', {
              act: 2,
              title: 'ACT 2 // CARGO LIFT ACTIVE',
              sub: 'REACH CENTER LIFT PAD',
            });
            this.sim.emit('callout', {
              x: this.sim.liftPos.x,
              z: this.sim.liftPos.z,
              text: 'CARGO LIFT ACTIVE AT CENTER!',
              color: '#4ade80',
            });
          }
        }
      }
    } else if (this.sim.act === 2) {
      if (Math.hypot(p.x - this.sim.liftPos.x, p.z - this.sim.liftPos.z) <= this.sim.liftPos.radius) {
        this.startRooftop();
      }
    } else if (this.sim.act === 3) {
      this.sim.rooftopTimer = Math.max(0, this.sim.rooftopTimer - dt);
      this.sim.spotlightAngle += dt * 0.9;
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
      sub: 'SURVIVE 60S FOR CHOPPER',
    });
    this.sim.emit('callout', {
      x: 0,
      z: 0,
      text: 'ACT 3: ROOFTOP HOLDOUT (60s)',
      color: '#facc15',
    });
  }
}
