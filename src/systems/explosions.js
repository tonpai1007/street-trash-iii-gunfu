import { applyImpulse } from './physics.js';

/**
 * Unified explosion resolution for fuel drums, Volatile deaths, and boss slams.
 * Handles enemy falloff damage/impulse, drum chain-detonation, oil-slick fire
 * zones, and optional player damage behind one entry point.
 */
export function applyExplosion(sim, x, z, opts = {}) {
  const {
    radius = 5,
    maxDamage = 90,
    impulse = 1100,
    floorRatio = 0.35,
    playerDamage = 0,
    damageEnemies = true,
    chainDrums = true,
    callout = null,
    calloutColor = '#fb923c',
    feelTier = 'large',
  } = opts;

  sim.emit('explosion', { x, z, radius });
  if (feelTier) sim.emit('feel', { tier: feelTier });
  if (callout) sim.emit('callout', { x, z, text: callout, color: calloutColor });

  igniteOilSlicks(sim, x, z, radius);

  const falloffDamage = (d) => {
    const falloff = 1 - Math.min(1, d / radius);
    return Math.max(15, Math.round(maxDamage * (floorRatio + (1 - floorRatio) * falloff)));
  };

  if (damageEnemies && maxDamage > 0) {
    for (const e of [...sim.enemies]) {
      const dx = e.x - x;
      const dz = e.z - z;
      const d = Math.hypot(dx, dz);
      if (d <= radius) {
        applyImpulse(e, dx || 1, dz, impulse * (1 - d / radius));
        e.staggerTimer = Math.max(e.staggerTimer, 0.9);
        sim.damageEnemy(e, falloffDamage(d), true);
      }
    }
  }

  if (chainDrums) {
    for (const drum of [...sim.fuelDrums]) {
      if (!drum.alive) continue;
      if (Math.hypot(drum.x - x, drum.z - z) <= radius) {
        detonateDrum(sim, drum);
      }
    }
  }

  if (playerDamage > 0) {
    const p = sim.player;
    if (Math.hypot(p.x - x, p.z - z) <= radius && p.invulnTimer <= 0) {
      sim.damagePlayer(playerDamage, x, z);
    }
  }
}

export function detonateDrum(sim, drum) {
  if (!drum.alive) return;
  drum.alive = false;
  const radius = 5.5 * sim.stats.explosionMult;
  const maxDamage = Math.round(95 * sim.stats.explosionMult);
  applyExplosion(sim, drum.x, drum.z, { radius, maxDamage, callout: 'DETONATION!' });
}

export function igniteOilSlicks(sim, x, z, radius) {
  for (const slick of sim.oilSlicks || []) {
    if (Math.hypot(slick.x - x, slick.z - z) > radius + slick.radius) continue;
    const existing = sim.fireZones.find((f) => f.slickId === slick.id);
    if (existing) {
      existing.timer = 6;
      existing.pulse = 0;
    } else {
      sim.fireZones.push({
        id: sim.nextId++,
        slickId: slick.id,
        x: slick.x,
        z: slick.z,
        radius: slick.radius,
        timer: 6,
        pulse: 0,
      });
    }
  }
}

export function updateFireZones(sim, dt) {
  if (!sim.fireZones || sim.fireZones.length === 0) return;
  for (let i = sim.fireZones.length - 1; i >= 0; i -= 1) {
    const zone = sim.fireZones[i];
    zone.timer -= dt;
    zone.pulse += dt;
    if (zone.timer <= 0) {
      sim.fireZones.splice(i, 1);
      continue;
    }
    const interval = zone.tickInterval ?? 0.75;
    if (zone.pulse >= interval) {
      zone.pulse = 0;
      tickFireZone(sim, zone);
    }
  }
}

function tickFireZone(sim, zone) {
  const damage = zone.damage ?? 9;
  const impulse = zone.impulse ?? 140;
  let burned = false;
  for (const e of [...sim.enemies]) {
    const dx = e.x - zone.x;
    const dz = e.z - zone.z;
    if (Math.hypot(dx, dz) <= zone.radius) {
      applyImpulse(e, dx || 1, dz, impulse);
      sim.damageEnemy(e, damage, true);
      burned = true;
    }
  }
  const p = sim.player;
  if (Math.hypot(p.x - zone.x, p.z - zone.z) <= zone.radius && p.invulnTimer <= 0) {
    sim.damagePlayer(zone.playerDamage ?? 8, zone.x, zone.z);
    burned = true;
  }
  if (burned) sim.emit('fireTick', { x: zone.x, z: zone.z });
}
