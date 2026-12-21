import {
  applyImpulse,
  integrateBody,
  resolveDominoCollisions,
  resolveWallCollision,
  separateBodies,
} from './physics.js';

/** Enemy spawning, AI movement/attacks, wall-slams, dominoes, and damage routing. */
export class EnemySystem {
  constructor(sim) {
    this.sim = sim;
  }

  spawn(type, pos = null) {
    const edge = this.sim.arenaHalf - 1.5;
    let x = 0;
    let z = 0;
    if (pos) {
      x = pos.x;
      z = pos.z;
    } else {
      const side = Math.floor(this.sim.rng() * 4);
      const t = (this.sim.rng() * 2 - 1) * edge;
      if (side === 0) { x = -edge; z = t; }
      else if (side === 1) { x = edge; z = t; }
      else if (side === 2) { x = t; z = -edge; }
      else { x = t; z = edge; }
    }

    const hpScale =
      (1 + (this.sim.wave - 1) * 0.22) * (this.sim.threatLevel === 'menace' ? 1.35 : 1);
    const defs = {
      walker: { hp: 36, mass: 70, speed: 1.8, radius: 0.52, damage: 12, xp: 7, hearing: 24 },
      sprinter: { hp: 24, mass: 55, speed: 2.7, radius: 0.45, damage: 10, xp: 9, hearing: 12 },
      bruiser: { hp: 130, mass: 150, speed: 1.2, radius: 0.78, damage: 20, xp: 20, hearing: 8 },
      lunger: { hp: 46, mass: 75, speed: 1.8, radius: 0.52, damage: 16, xp: 14, hearing: 18 },
      volatile: { hp: 40, mass: 85, speed: 1.6, radius: 0.56, damage: 14, xp: 14, hearing: 10 },
      screamer: { hp: 55, mass: 80, speed: 1.7, radius: 0.55, damage: 8, xp: 18, hearing: 26 },
      crawler: { hp: 30, mass: 45, speed: 2.4, radius: 0.38, damage: 9, xp: 12, hearing: 20 },
      boss: { hp: 650, mass: 260, speed: 1.7, radius: 1.15, damage: 25, xp: 100, hearing: 0 },
    };
    const cfg = defs[type] || defs.walker;
    const elite = type !== 'boss' && this.sim.rng() < 0.05 + this.sim.wave * 0.005;
    const eliteHp = elite ? 1.5 : 1;

    this.sim.enemies.push({
      id: this.sim.nextId++,
      type,
      elite,
      x,
      z,
      vx: 0,
      vz: 0,
      mass: cfg.mass,
      hp: type === 'boss' ? cfg.hp : Math.round(cfg.hp * hpScale * eliteHp),
      maxHp: type === 'boss' ? cfg.hp : Math.round(cfg.hp * hpScale * eliteHp),
      speed: cfg.speed,
      hearing: cfg.hearing ?? 14.5,
      radius: cfg.radius,
      damage: elite ? Math.round(cfg.damage * 1.3) : cfg.damage,
      xp: elite ? cfg.xp * 2 : cfg.xp,
      facingAngle: 0,
      staggerTimer: 0,
      downedTimer: 0,
      hitFlash: 0,
      grabbed: false,
      hurled: false,
      dominoDepth: 0,
      dominoCooldownIds: null,
      telegraphTimer: 0,
      lungeCooldown: 2.0 + this.sim.rng(),
      lungeDirX: 0,
      lungeDirZ: 0,
      bossCharging: false,
      slamCooldown: 5.0,
      slamTelegraph: 0,
      phase: 1,
      screechCooldown: 2.0 + this.sim.rng() * 2,
      screechTimer: 0,
      spitCooldown: 2.0 + this.sim.rng() * 2,
      spitTimer: 0,
      searchX: null,
      searchZ: null,
      searchTimer: 0,
      distracted: false,
      lureNoiseId: null,
      lureImmuneId: null,
      distractedUntil: 0,
      confuseId: null,
      confuseX: null,
      confuseZ: null,
    });
  }

  getSpawnInterval() {
    const notoriety = this.sim.getRank().min >= 60;
    const hot = this.sim.isHotZone();
    return (
      Math.max(1.0, 3.0 - this.sim.wave * 0.06) *
      (notoriety ? 0.8 : 1) *
      (hot ? 0.75 : 1) *
      (this.sim.friendlyStart && this.sim.elapsed < 30 ? 1.6 : 1)
    );
  }

  updateSpawning(dt) {
    this.sim.spawnTimer -= dt;
    if (this.sim.spawnTimer > 0) return;

    const rank = this.sim.getRank();
    const notoriety = rank.min >= 60; // SAVAGE+
    const maxEnemies = this.sim.act === 3 ? 8 : 4 + this.sim.wave * 2;
    if (this.sim.enemies.length < maxEnemies) {
      const r = this.sim.rng();
      if (this.sim.wave >= 3 && r < 0.14) this.spawn('volatile');
      else if (this.sim.wave >= 3 && r < 0.24) this.spawn('screamer');
      else if (this.sim.wave >= 2 && r < 0.38) this.spawn('lunger');
      else if (this.sim.wave >= 2 && r < 0.5) this.spawn('bruiser');
      else if (this.sim.wave >= 2 && r < 0.58) this.spawn('crawler');
      else if (r < 0.65 + (notoriety ? 0.1 : 0)) this.spawn('sprinter');
      else this.spawn('walker');

      // Notoriety elites: one per wave at LEGEND, one extra at ICON
      if (rank.min >= 80 && this.sim.notorietyWave !== this.sim.wave) {
        this.sim.notorietyWave = this.sim.wave;
        this.spawn('bruiser');
        if (rank.min >= 95) this.spawn('volatile');
      }
    }

    this.sim.spawnTimer = this.getSpawnInterval();
  }

  findActiveNoiseSource(e) {
    if (e.type === 'boss') return null;
    let best = null;
    let bestDist = e.hearing ?? 14.5;
    for (const alarm of this.sim.carAlarms) {
      if (alarm.alarmTimer <= 0 || e.lureImmuneId === alarm.id) continue;
      const d = Math.hypot(alarm.x - e.x, alarm.z - e.z);
      if (d <= bestDist) {
        bestDist = d;
        best = alarm;
      }
    }
    // Car alarms only: they pull listening zombies to the alarm point. Molotovs
    // instead leave a burning pool handled by fireZones.
    return best;
  }

  update(dt) {
    const p = this.sim.player;
    for (let i = this.sim.enemies.length - 1; i >= 0; i -= 1) {
      const e = this.sim.enemies[i];
      if (!e) continue;
      if (e.grabbed) continue;

      e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.staggerTimer = Math.max(0, e.staggerTimer - dt);
      e.downedTimer = Math.max(0, (e.downedTimer || 0) - dt);
      e.lungeCooldown = Math.max(0, e.lungeCooldown - dt);
      e.spitCooldown = Math.max(0, (e.spitCooldown || 0) - dt);
      if (e.screechCooldown !== undefined) {
        e.screechCooldown = Math.max(0, e.screechCooldown - dt);
      }
      if (e.searchTimer !== undefined) {
        e.searchTimer = Math.max(0, e.searchTimer - dt);
      }

      if (e.downedTimer > 0) {
        // Prone: cannot move, attack or grab until it gets back up.
        integrateBody(e, dt, this.sim.oilSlicks);
        resolveWallCollision(e, this.sim.obstacles, this.sim.arenaHalf);
        continue;
      }

      const alarmTarget = this.sim.findActiveNoiseSource(e);
      const confused = this.sim.elapsed < (e.distractedUntil || 0);
      let targetX = alarmTarget ? alarmTarget.x : p.x;
      let targetZ = alarmTarget ? alarmTarget.z : p.z;
      e.distracted = alarmTarget != null || confused;
      e.lureNoiseId = alarmTarget ? alarmTarget.id : confused ? e.confuseId : null;
      const searchCenter = alarmTarget
        ? alarmTarget
        : confused
          ? { x: e.confuseX ?? e.x, z: e.confuseZ ?? e.z }
          : null;
      if (searchCenter) {
        // Mill around the distraction point picking search points, never stack on it.
        const reachedSearch =
          e.searchX === null ||
          Math.hypot(e.searchX - e.x, e.searchZ - e.z) < 0.6;
        if (reachedSearch || e.searchTimer <= 0) {
          const ang = this.sim.rng() * Math.PI * 2;
          const rad = 0.8 + this.sim.rng() * 3;
          e.searchX = Math.max(
            -this.sim.arenaHalf + 1,
            Math.min(this.sim.arenaHalf - 1, searchCenter.x + Math.cos(ang) * rad),
          );
          e.searchZ = Math.max(
            -this.sim.arenaHalf + 1,
            Math.min(this.sim.arenaHalf - 1, searchCenter.z + Math.sin(ang) * rad),
          );
          e.searchTimer = 1.2 + this.sim.rng() * 1.2;
        }
        targetX = e.searchX;
        targetZ = e.searchZ;
      } else {
        e.searchX = null;
        e.searchZ = null;
        e.searchTimer = 0;
      }
      const moveFactor = alarmTarget ? 0.7 : confused ? 0.55 : 1;

      const dx = targetX - e.x;
      const dz = targetZ - e.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      const dirX = dx / dist;
      const dirZ = dz / dist;

      if (e.staggerTimer <= 0) {
        if (e.type === 'lunger' || e.type === 'boss') {
          if (e.type === 'boss') {
            if (e.phase === 1 && e.hp <= e.maxHp * 0.5) {
              e.phase = 2;
              e.speed *= 1.15;
              e.slamCooldown = Math.min(e.slamCooldown, 1.5);
              e.lungeCooldown = Math.min(e.lungeCooldown, 1.0);
              this.sim.emit('callout', { x: e.x, z: e.z, text: 'APEX ENRAGED!', color: '#ef4444' });
              this.sim.emit('feel', { tier: 'large' });
              for (let k = 0; k < 2; k += 1) this.spawn('walker');
            }
            e.slamCooldown = Math.max(0, e.slamCooldown - dt);
            if (e.bossCharging && Math.hypot(e.vx, e.vz) < 6.0) {
              e.bossCharging = false;
            }
          }

          if (e.type === 'boss' && e.slamTelegraph > 0) {
            e.slamTelegraph -= dt;
            if (e.slamTelegraph <= 0) {
              e.slamCooldown = e.phase === 2 ? 4.0 : 6.0;
              this.sim.applyExplosion(e.x, e.z, {
                radius: 5.0,
                maxDamage: 0,
                playerDamage: 22,
                damageEnemies: false,
                chainDrums: false,
              });
            }
          } else if (e.telegraphTimer > 0) {
            e.telegraphTimer -= dt;
            if (e.telegraphTimer <= 0) {
              const mult = e.type === 'boss' ? 15.0 : 13.0;
              applyImpulse(e, e.lungeDirX, e.lungeDirZ, e.mass * mult);
              if (e.type === 'boss') e.bossCharging = true;
              e.lungeCooldown = e.type === 'boss' ? (e.phase === 2 ? 2.8 : 4.0) : 3.2;
            }
          } else if (
            e.type === 'boss' &&
            dist < 5.5 &&
            e.slamCooldown <= 0 &&
            !alarmTarget &&
            !confused
          ) {
            e.slamTelegraph = 1.1;
            e.facingAngle = Math.atan2(dirZ, dirX);
          } else if (dist < 8.5 && e.lungeCooldown <= 0 && !alarmTarget && !confused) {
            e.telegraphTimer = 0.9;
            e.lungeDirX = dirX;
            e.lungeDirZ = dirZ;
            e.facingAngle = Math.atan2(dirZ, dirX);
          } else if (dist > 1.8 || !alarmTarget) {
            e.x += dirX * e.speed * moveFactor * dt;
            e.z += dirZ * e.speed * moveFactor * dt;
            e.facingAngle = Math.atan2(dirZ, dirX);
          }
        } else if (e.type === 'volatile') {
          if (e.spitTimer > 0) {
            e.spitTimer -= dt;
            e.facingAngle = Math.atan2(dirZ, dirX);
            if (e.spitTimer <= 0) {
              e.spitCooldown = 4.5;
              this.sim.spawnAcidSpit(e, p);
              this.sim.emit('callout', { x: e.x, z: e.z, text: 'ACID SPIT!', color: '#a3e635' });
            }
          } else if (dist <= 9 && e.spitCooldown <= 0 && !alarmTarget && !confused) {
            e.spitTimer = 0.9;
            e.facingAngle = Math.atan2(dirZ, dirX);
          } else if (dist > 1.8 || !alarmTarget) {
            e.x += dirX * e.speed * moveFactor * dt;
            e.z += dirZ * e.speed * moveFactor * dt;
            e.facingAngle = Math.atan2(dirZ, dirX);
          }
        } else if (e.type === 'screamer') {
          if (e.screechTimer > 0) {
            e.screechTimer -= dt;
            e.facingAngle = Math.atan2(dirZ, dirX);
            if (e.screechTimer <= 0) {
              e.screechCooldown = 6.0;
              this.sim.emit('screech', { x: e.x, z: e.z });
              this.sim.emit('callout', { x: e.x, z: e.z, text: 'SCREAMER!', color: '#f87171' });
              if (!alarmTarget && Math.hypot(p.x - e.x, p.z - e.z) <= 9) {
                this.sim.applyScreechStun();
                this.sim.damagePlayer(6, e.x, e.z);
              }
            }
          } else if (dist <= 9 && e.screechCooldown <= 0 && !alarmTarget && !confused) {
            e.screechTimer = 0.7;
            e.facingAngle = Math.atan2(dirZ, dirX);
          } else if (dist > 1.8 || !alarmTarget) {
            e.x += dirX * e.speed * moveFactor * dt;
            e.z += dirZ * e.speed * moveFactor * dt;
            e.facingAngle = Math.atan2(dirZ, dirX);
          }
        } else if (dist > 1.8 || !alarmTarget) {
          e.x += dirX * e.speed * moveFactor * dt;
          e.z += dirZ * e.speed * moveFactor * dt;
          e.facingAngle = Math.atan2(dirZ, dirX);
        }
      }

      integrateBody(e, dt, this.sim.oilSlicks);

      // Hurled bowling zombie detonating a fuel drum
      if (e.hurled && Math.hypot(e.vx, e.vz) >= 8.0) {
        for (const drum of this.sim.fuelDrums) {
          if (!drum.alive) continue;
          if (Math.hypot(e.x - drum.x, e.z - drum.z) <= e.radius + drum.radius) {
            this.sim.detonateDrum(drum);
            break;
          }
        }
      } else if (Math.hypot(e.vx, e.vz) < 4.0) {
        e.hurled = false;
      }

      const slam = resolveWallCollision(e, this.sim.obstacles, this.sim.arenaHalf);
      if (slam.slammed) {
        const crushDmg = Math.round(0.32 * e.mass * (slam.normalSpeed / 5) * this.sim.stats.wallSlamMult);
        if (e.type === 'boss' && e.bossCharging) {
          e.bossCharging = false;
          e.staggerTimer = Math.max(e.staggerTimer, 2.5);
          this.sim.emit('callout', { x: e.x, z: e.z, text: 'BOSS CRASHED! +50% DMG', color: '#4ade80' });
        } else {
          e.staggerTimer = Math.max(e.staggerTimer, 1.3);
        }
        if (e.type !== 'boss') e.downedTimer = Math.max(e.downedTimer || 0, 1.6);
        this.sim.wallSlams += 1;
        this.sim.grantKineticAmmo(1, 6, 1);
        this.sim.awardStyle('wall_slam', 20);
        this.sim.triggerCircuit('ON_WALL_SLAM', { enemy: e });
        this.sim.emit('wallSlam', { x: e.x, z: e.z, damage: crushDmg });
        this.sim.emit('feel', { tier: 'medium' });
        if (e.type === 'volatile') {
          this.sim.emit('callout', { x: e.x, z: e.z, text: 'VOLATILE SLAM!', color: '#e879f9' });
          this.damage(e, e.hp + 999, true);
        } else {
          this.damage(e, crushDmg, true);
        }
        if (this.sim.enemies[i] !== e) continue;
      }

      // Player contact damage (or Human Shield soak!)
      const pdx = p.x - e.x;
      const pdz = p.z - e.z;
      const minSep = p.radius + e.radius;
      if (pdx * pdx + pdz * pdz < minSep * minSep && p.invulnTimer <= 0 && e.staggerTimer <= 0 && !e.distracted) {
        const sep = Math.hypot(pdx, pdz) || 1;
        const facingDot = Math.cos(p.aimAngle) * (-pdx / sep) + Math.sin(p.aimAngle) * (-pdz / sep);
        const fromBehind = facingDot < -0.3;
        if (e.type === 'boss' || e.radius >= 0.7) {
          this.sim.damagePlayer(fromBehind ? Math.round(e.damage * 1.5) : e.damage, e.x, e.z);
        } else {
          this.sim.startZombieGrab(e, fromBehind ? 1.6 : 1.1);
        }
      }
    }

    resolveDominoCollisions(this.sim.enemies, (a, b, dmg) => {
      this.sim.dominoHits += 1;
      this.sim.grantKineticAmmo(1, 4, 1);
      this.sim.awardStyle('domino', 15);
      this.sim.emit('domino', { x: b.x, z: b.z, damage: dmg });
      this.damage(b, dmg, true);
      if (b.hp <= 0) this.sim.triggerCircuit('ON_DOMINO_KILL', { enemy: b });
    });

    separateBodies(this.sim.enemies);
  }

  damage(enemy, rawDamage, bypassArmor = false, hitFromPos = null) {
    if (!this.sim.enemies.includes(enemy)) return false;
    let dmg = rawDamage;
    let flankCrit = false;
    if (enemy.type === 'bruiser' && !bypassArmor && enemy.staggerTimer <= 0) {
      if (hitFromPos) {
        const dx = hitFromPos.x - enemy.x;
        const dz = hitFromPos.z - enemy.z;
        const len = Math.hypot(dx, dz) || 1;
        const dot = Math.cos(enemy.facingAngle) * (dx / len) + Math.sin(enemy.facingAngle) * (dz / len);
        if (dot > 0.35) {
          dmg = Math.max(3, Math.round(rawDamage * 0.25));
          this.sim.emit('callout', { x: enemy.x, z: enemy.z, text: 'ARMOR BLOCK', color: '#94a3b8' });
        } else if (dot < -0.25) {
          dmg = Math.round(rawDamage * 1.5);
          flankCrit = true;
          this.sim.emit('callout', { x: enemy.x, z: enemy.z, text: 'FLANK CRIT!', color: '#facc15' });
        } else {
          dmg = Math.max(4, Math.round(rawDamage * 0.65));
        }
      } else {
        dmg = Math.max(4, Math.round(rawDamage * 0.5));
      }
    }
    if (!flankCrit && !enemy.distracted && hitFromPos && enemy.type !== 'bruiser' && enemy.type !== 'boss') {
      const fdx = hitFromPos.x - enemy.x;
      const fdz = hitFromPos.z - enemy.z;
      const flen = Math.hypot(fdx, fdz) || 1;
      const fdot =
        Math.cos(enemy.facingAngle) * (fdx / flen) + Math.sin(enemy.facingAngle) * (fdz / flen);
      if (fdot < -0.25) {
        dmg = Math.round(dmg * 1.3);
        this.sim.emit('callout', { x: enemy.x, z: enemy.z, text: 'FLANK HIT!', color: '#facc15' });
      }
    }
    if (enemy.distracted && !flankCrit && hitFromPos) {
      const bdx = hitFromPos.x - enemy.x;
      const bdz = hitFromPos.z - enemy.z;
      const blen = Math.hypot(bdx, bdz) || 1;
      const bdot =
        Math.cos(enemy.facingAngle) * (bdx / blen) + Math.sin(enemy.facingAngle) * (bdz / blen);
      if (bdot < -0.25) {
        dmg = Math.round(dmg * 1.5);
        this.sim.emit('callout', { x: enemy.x, z: enemy.z, text: 'BACKSTAB!', color: '#fde68a' });
      }
    }
    if (enemy.distracted) {
      // Any damage snaps this zombie onto the player; it ignores that noise now.
      enemy.distracted = false;
      enemy.distractedUntil = 0;
      if (enemy.lureNoiseId != null) enemy.lureImmuneId = enemy.lureNoiseId;
    }
    if (enemy.type === 'boss' && enemy.staggerTimer > 0) {
      dmg = Math.round(dmg * 1.5);
    }
    enemy.hp -= dmg;
    enemy.hitFlash = 0.12;
    this.sim.emit('hitConfirm', { killed: enemy.hp <= 0, x: enemy.x, z: enemy.z });

    if (enemy.hp <= 0) {
      const idx = this.sim.enemies.indexOf(enemy);
      if (idx !== -1) this.sim.enemies.splice(idx, 1);
      if (this.sim.player.shieldEnemyId === enemy.id) {
        this.sim.player.shieldEnemyId = null;
      }
      this.sim.kills += 1;
      this.sim.onEnemyKilled(enemy);
      if (enemy.hurled) this.sim.awardStyle('hurl_kill', 18);
      this.sim.corpses.push({
        id: this.sim.nextId++,
        x: enemy.x,
        z: enemy.z,
        radius: Math.max(0.4, enemy.radius * 0.9),
        hp: Math.max(12, Math.round(enemy.maxHp * 0.4)),
        type: enemy.type,
      });
      if (this.sim.corpses.length > 24) this.sim.corpses.shift();
      this.sim.triggerCircuit('ON_KILL', { enemy });
      this.sim.pickups.push({
        id: this.sim.nextId++,
        x: enemy.x,
        z: enemy.z,
        value: enemy.xp,
        kind: 'xp',
      });
      const hot = this.sim.isHotZone();
      if (enemy.type !== 'boss' && this.sim.rng() < 0.08) {
        this.sim.pickups.push({
          id: this.sim.nextId++,
          x: enemy.x,
          z: enemy.z,
          value: 1,
          kind: 'bottle',
        });
      }
      if (enemy.type !== 'boss' && this.sim.rng() < (hot ? 0.3 : 0.15)) {
        this.sim.pickups.push({
          id: this.sim.nextId++,
          x: enemy.x,
          z: enemy.z,
          value: 6,
          kind: 'ammo',
        });
      }
      if (enemy.type !== 'boss' && this.sim.rng() < (hot ? 0.12 : 0.05) + (enemy.elite ? 0.5 : 0)) {
        this.sim.pickups.push({
          id: this.sim.nextId++,
          x: enemy.x,
          z: enemy.z,
          value: 25,
          kind: 'medkit',
        });
      }
      if (enemy.type !== 'boss' && this.sim.rng() < (hot ? 0.2 : 0.1) + (enemy.elite ? 0.3 : 0)) {
        const kinds = ['bandage', 'painkillers', 'adrenaline'];
        this.sim.pickups.push({
          id: this.sim.nextId++,
          x: enemy.x,
          z: enemy.z,
          value: 0,
          kind: kinds[Math.floor(this.sim.rng() * kinds.length)],
        });
      }

      if (enemy.type === 'volatile') {
        this.sim.applyExplosion(enemy.x, enemy.z, {
          radius: 4.5,
          maxDamage: 55,
          impulse: 850,
          floorRatio: 1,
        });
      }
      return true;
    }
    return false;
  }
}
