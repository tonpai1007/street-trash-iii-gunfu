import { applyImpulse, reflectVelocity } from './physics.js';
import { computeDamageAtRange, getWeaponById } from './weapons.js';

/** Projectile flight, obstacle ricochets, car-alarm triggers, and hit routing. */
export class ProjectileSystem {
  constructor(sim) {
    this.sim = sim;
  }

  update(dt) {
    for (let i = this.sim.projectiles.length - 1; i >= 0; i -= 1) {
      const proj = this.sim.projectiles[i];
      proj.life -= dt;
      proj.x += proj.vx * dt;
      proj.z += proj.vz * dt;

      if (proj.life <= 0) {
        if (proj.kind === 'bottle') this.sim.landBottle(proj.x, proj.z);
        this.sim.projectiles.splice(i, 1);
        continue;
      }

      const wallHit = this.checkObstacle(proj);
      if (wallHit) {
        if (proj.kind === 'bottle') {
          this.sim.landBottle(proj.x, proj.z);
          this.sim.projectiles.splice(i, 1);
          continue;
        }
        if (wallHit.obstacle && wallHit.obstacle.kind === 'car') {
          const alarm = this.sim.carAlarms.find((a) => a.id === wallHit.obstacle.id);
          if (alarm && alarm.cooldown <= 0) {
            alarm.alarmTimer = 5.5;
            alarm.cooldown = 12.0;
            this.sim.emit('carAlarm', { x: alarm.x, z: alarm.z });
            this.sim.emit('callout', {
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
          this.sim.emit('ricochet', { x: proj.x, z: proj.z });
        } else {
          this.sim.projectiles.splice(i, 1);
          continue;
        }
      }

      if (proj.kind === 'bottle') continue;

      if (proj.kind === 'acid') {
        const p = this.sim.player;
        const dx = p.x - proj.x;
        const dz = p.z - proj.z;
        const r = p.radius + proj.radius;
        if (dx * dx + dz * dz <= r * r) {
          this.sim.damagePlayer(proj.damage, proj.originX, proj.originZ);
          this.sim.emit('callout', { x: p.x, z: p.z, text: 'ACID!', color: '#a3e635' });
          this.sim.projectiles.splice(i, 1);
        }
        continue;
      }

      let consumed = false;
      for (const drum of this.sim.fuelDrums) {
        if (!drum.alive) continue;
        const dx = drum.x - proj.x;
        const dz = drum.z - proj.z;
        const r = drum.radius + proj.radius;
        if (dx * dx + dz * dz <= r * r) {
          drum.hp -= proj.damage;
          if (drum.hp <= 0) this.sim.detonateDrum(drum);
          this.sim.projectiles.splice(i, 1);
          consumed = true;
          break;
        }
      }
      if (consumed) continue;

      // Bullets clear corpse piles
      if (proj.kind === 'bullet') {
        for (let ci = this.sim.corpses.length - 1; ci >= 0; ci -= 1) {
          const c = this.sim.corpses[ci];
          const cdx = c.x - proj.x;
          const cdz = c.z - proj.z;
          const cr = c.radius + proj.radius;
          if (cdx * cdx + cdz * cdz <= cr * cr) {
            c.hp -= proj.damage;
            if (c.hp <= 0) this.sim.corpses.splice(ci, 1);
            this.sim.projectiles.splice(i, 1);
            consumed = true;
            break;
          }
        }
        if (consumed) continue;
      }

      for (let j = this.sim.enemies.length - 1; j >= 0; j -= 1) {
        const e = this.sim.enemies[j];
        if (!e || e.grabbed || proj.hitIds.has(e.id)) continue;
        const dx = e.x - proj.x;
        const dz = e.z - proj.z;
        const r = e.radius + proj.radius;
        if (dx * dx + dz * dz <= r * r) {
          proj.hitIds.add(e.id);
          if (proj.kind === 'mag') {
            e.staggerTimer = Math.max(e.staggerTimer, 0.5);
            this.sim.awardStyle('mag_throw_hit', 10);
            applyImpulse(e, proj.vx, proj.vz, 380);
            this.sim.damageEnemy(e, proj.damage, true);
            this.sim.projectiles.splice(i, 1);
            consumed = true;
            break;
          }

          const distFromOrigin = Math.hypot(proj.x - proj.originX, proj.z - proj.originZ);
          if (distFromOrigin <= 4.5) {
            e.staggerTimer = Math.max(e.staggerTimer, 0.35 * (proj.staggerMult || 1));
            this.sim.triggerCircuit('CLOSE_RANGE', { enemy: e });
          }

          const projWeapon = getWeaponById(proj.weaponId);
          const falloffDmg = computeDamageAtRange(projWeapon, distFromOrigin);
          const scaledDmg = Math.max(
            4,
            Math.round(falloffDmg * (proj.damage / Math.max(1, projWeapon.damage)))
          );
          const bypassArmor = e.staggerTimer > 0 || proj.penetration > 1;
          this.sim.damageEnemy(e, scaledDmg, bypassArmor, { x: proj.originX, z: proj.originZ });
          applyImpulse(e, proj.vx, proj.vz, 160 * (proj.staggerMult || 1));

          proj.penetration -= 1;
          proj.damage = Math.max(6, Math.round(proj.damage * 0.85));
          if (proj.penetration <= 0) {
            this.sim.projectiles.splice(i, 1);
            consumed = true;
            break;
          }
        }
      }
      if (consumed) continue;
    }
  }

  checkObstacle(proj) {
    if (Math.abs(proj.x) >= this.sim.arenaHalf) {
      const nx = proj.x >= this.sim.arenaHalf ? -1 : 1;
      proj.x = Math.max(-this.sim.arenaHalf + 0.05, Math.min(this.sim.arenaHalf - 0.05, proj.x));
      return { nx, nz: 0, obstacle: null };
    }
    if (Math.abs(proj.z) >= this.sim.arenaHalf) {
      const nz = proj.z >= this.sim.arenaHalf ? -1 : 1;
      proj.z = Math.max(-this.sim.arenaHalf + 0.05, Math.min(this.sim.arenaHalf - 0.05, proj.z));
      return { nx: 0, nz, obstacle: null };
    }
    for (const obs of this.sim.obstacles) {
      // Chest-high barricades stop enemy acid but player shots fly over them.
      if (obs.kind === 'barricade' && proj.kind !== 'acid') continue;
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
}
