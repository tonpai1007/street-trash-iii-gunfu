import {
  applyImpulse,
  reflectVelocity,
  segmentAabbHit,
  segmentCircleHit,
} from './physics.js';
import { computeDamageAtRange, getWeaponById } from './weapons.js';

/**
 * Projectile flight, obstacle ricochets, car-alarm triggers, and hit routing.
 * Movement is swept: each step tests the whole travelled segment against walls,
 * drums, corpses and enemies, so fast rounds (308 at 44 u/s) cannot tunnel
 * through thin targets when dt spikes.
 */
export class ProjectileSystem {
  constructor(sim) {
    this.sim = sim;
  }

  update(dt, enemyDt = dt) {
    for (let i = this.sim.projectiles.length - 1; i >= 0; i -= 1) {
      const proj = this.sim.projectiles[i];
      if (!proj) continue;
      if (!proj.hitIds) proj.hitIds = new Set();
      const stepDt = proj.kind === 'acid' ? enemyDt : dt;
      proj.life -= stepDt;
      const x0 = proj.x;
      const z0 = proj.z;
      const x1 = x0 + proj.vx * stepDt;
      const z1 = z0 + proj.vz * stepDt;

      if (proj.life <= 0) {
        if (proj.kind === 'bottle') this.sim.landBottle(x1, z1);
        this.sim.projectiles.splice(i, 1);
        continue;
      }

      // --- walls (swept AABB) ---
      const wallHit = this.sweepObstacle(proj, x0, z0, x1, z1);
      let segX1 = x1;
      let segZ1 = z1;
      if (wallHit) {
        segX1 = wallHit.x;
        segZ1 = wallHit.z;
        if (proj.kind === 'bottle') {
          this.sim.landBottle(segX1, segZ1);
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
          this.sim.emit('ricochet', { x: segX1, z: segZ1 });
        } else {
          proj.x = segX1;
          proj.z = segZ1;
          this.sim.projectiles.splice(i, 1);
          continue;
        }
      }
      proj.x = segX1;
      proj.z = segZ1;

      if (proj.kind === 'bottle') continue;

      if (proj.kind === 'acid') {
        const p = this.sim.player;
        const t = segmentCircleHit(
          x0, z0, segX1, segZ1,
          p.x, p.z, p.radius + proj.radius,
        );
        if (t !== null) {
          this.sim.damagePlayer(proj.damage, proj.originX, proj.originZ);
          this.sim.emit('callout', { x: p.x, z: p.z, text: 'ACID!', color: '#a3e635' });
          this.sim.projectiles.splice(i, 1);
        }
        continue;
      }

      // --- fuel drums (swept circle) ---
      let hitDrum = null;
      for (const drum of this.sim.fuelDrums) {
        if (!drum.alive) continue;
        const t = segmentCircleHit(
          x0, z0, segX1, segZ1,
          drum.x, drum.z, drum.radius + proj.radius,
        );
        if (t !== null && (!hitDrum || t < hitDrum.t)) hitDrum = { drum, t };
      }
      if (hitDrum) {
        const { drum } = hitDrum;
        drum.hp -= proj.damage;
        if (drum.hp <= 0) this.sim.detonateDrum(drum);
        this.sim.projectiles.splice(i, 1);
        continue;
      }

      // --- corpse piles (bullets only, swept) ---
      if (proj.kind === 'bullet' && this.sim.corpses?.length) {
        let hitCorpse = null;
        for (const c of this.sim.corpses) {
          const t = segmentCircleHit(x0, z0, segX1, segZ1, c.x, c.z, c.radius + proj.radius);
          if (t !== null && (!hitCorpse || t < hitCorpse.t)) hitCorpse = { c, t };
        }
        if (hitCorpse) {
          const { c } = hitCorpse;
          c.hp -= proj.damage;
          if (c.hp <= 0) {
            const ci = this.sim.corpses.indexOf(c);
            if (ci !== -1) this.sim.corpses.splice(ci, 1);
          }
          this.sim.projectiles.splice(i, 1);
          continue;
        }
      }

      // --- enemies (swept circle, nearest first so penetration is ordered) ---
      const hits = [];
      for (const e of this.sim.enemies) {
        if (!e || e.grabbed || proj.hitIds.has(e.id)) continue;
        const t = segmentCircleHit(
          x0, z0, segX1, segZ1,
          e.x, e.z, e.radius + proj.radius,
        );
        if (t !== null) hits.push({ e, t });
      }
      hits.sort((a, b) => a.t - b.t);

      let consumed = false;
      for (const { e, t } of hits) {
        proj.hitIds.add(e.id);
        const hx = x0 + (segX1 - x0) * t;
        const hz = z0 + (segZ1 - z0) * t;

        if (proj.kind === 'mag') {
          e.staggerTimer = Math.max(e.staggerTimer, 0.5);
          this.sim.awardStyle('mag_throw_hit', 10);
          applyImpulse(e, proj.vx, proj.vz, 380);
          this.sim.damageEnemy(e, proj.damage, true);
          this.sim.projectiles.splice(i, 1);
          consumed = true;
          break;
        }

        const distFromOrigin = Math.hypot(hx - proj.originX, hz - proj.originZ);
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
      if (consumed) continue;
    }
  }

  /**
   * Swept version of checkObstacle: returns the earliest wall impact along the
   * segment with its hit point, normal and obstacle, or null.
   */
  sweepObstacle(proj, x0, z0, x1, z1) {
    const half = this.sim.arenaHalf;
    let best = null;
    const consider = (hit) => {
      if (hit && (!best || hit.t < best.t)) best = hit;
    };

    const clampHits = [];
    if (x1 > half) clampHits.push(['x', half, -1]);
    else if (x1 < -half) clampHits.push(['x', -half, 1]);
    if (z1 > half) clampHits.push(['z', half, -1]);
    else if (z1 < -half) clampHits.push(['z', -half, 1]);
    for (const [axis, limit, n] of clampHits) {
      const origin = axis === 'x' ? x0 : z0;
      const delta = axis === 'x' ? x1 - x0 : z1 - z0;
      if (Math.abs(delta) < 1e-12) continue;
      const t = (limit - origin) / delta;
      if (t < 0 || t > 1) continue;
      const px = x0 + (x1 - x0) * t;
      const pz = z0 + (z1 - z0) * t;
      consider({
        t,
        x: Math.max(-half + 0.05, Math.min(half - 0.05, px)),
        z: Math.max(-half + 0.05, Math.min(half - 0.05, pz)),
        nx: axis === 'x' ? n : 0,
        nz: axis === 'z' ? n : 0,
        obstacle: null,
      });
    }

    for (const obs of this.sim.obstacles) {
      // Chest-high barricades stop enemy acid but player shots fly over them.
      if (obs.kind === 'barricade' && proj.kind !== 'acid') continue;
      const hw = obs.w * 0.5 + proj.radius;
      const hd = obs.d * 0.5 + proj.radius;
      const hit = segmentAabbHit(
        x0, z0, x1, z1,
        obs.x - hw, obs.z - hd, obs.x + hw, obs.z + hd,
      );
      if (!hit) continue;
      consider({
        t: hit.t,
        x: x0 + (x1 - x0) * hit.t,
        z: z0 + (z1 - z0) * hit.t,
        nx: hit.nx,
        nz: hit.nz,
        obstacle: obs,
      });
    }
    return best;
  }

  /**
   * Position-based obstacle check kept for external callers. The update loop
   * uses sweepObstacle() instead so fast projectiles cannot tunnel.
   */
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
