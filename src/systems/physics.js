/**
 * Physical Gun-Fu Kinematics:
 * - Isometric screen-aligned XZ basis
 * - Mass & impulse integration with exponential oil-slick vs asphalt drag
 * - Wall-Slam normal impact detection
 * - Domino Knockback momentum transfer (dominoDepth <= 3)
 * - Steel-Jacket Ricochet vector reflection
 */

const SQRT1_2 = Math.SQRT1_2;

export const ISO_BASIS = {
  forward: { x: -SQRT1_2, z: -SQRT1_2 },
  right: { x: SQRT1_2, z: -SQRT1_2 },
};

export const ARENA_HALF = 38;
export const ROOFTOP_HALF = 16;
export const WALL_SLAM_MIN_SPEED = 7.0;
export const DOMINO_MIN_SPEED = 8.5;
export const MAX_DOMINO_DEPTH = 3;

export const ROOFTOP_OBSTACLES = [
  { id: 'hvac_nw', kind: 'hvac', x: -7.5, z: -7.5, w: 3.0, d: 2.2, h: 1.8 },
  { id: 'hvac_ne', kind: 'hvac', x: 7.5, z: -7.5, w: 3.0, d: 2.2, h: 1.8 },
  { id: 'hvac_sw', kind: 'hvac', x: -7.5, z: 7.5, w: 3.0, d: 2.2, h: 1.8 },
  { id: 'hvac_se', kind: 'hvac', x: 7.5, z: 7.5, w: 3.0, d: 2.2, h: 1.8 },
];

export const URBAN_OBSTACLES = [
  // 4 concrete corner buildings
  { id: 'b_nw', kind: 'building', x: -24, z: -24, w: 6.4, d: 6.4, h: 4.8 },
  { id: 'b_ne', kind: 'building', x: 24, z: -24, w: 6.4, d: 6.4, h: 5.4 },
  { id: 'b_sw', kind: 'building', x: -24, z: 24, w: 6.4, d: 6.4, h: 4.4 },
  { id: 'b_se', kind: 'building', x: 24, z: 24, w: 6.4, d: 6.4, h: 5.0 },
  // 4 stalled urban vehicles
  { id: 'car_n', kind: 'car', x: 0, z: -11, w: 4.2, d: 2.0, h: 1.45, color: 0x3b82f6 },
  { id: 'car_s', kind: 'car', x: 0, z: 11, w: 4.2, d: 2.0, h: 1.45, color: 0x64748b },
  { id: 'car_w', kind: 'car', x: -11, z: 0, w: 2.0, d: 4.2, h: 1.45, color: 0x475569 },
  { id: 'car_e', kind: 'car', x: 11, z: 0, w: 2.0, d: 4.2, h: 1.45, color: 0xd97706 },
];

export const OIL_SLICKS = [
  { id: 'oil_1', x: -6.5, z: -6.5, radius: 3.0 },
  { id: 'oil_2', x: 6.5, z: -6.5, radius: 3.0 },
  { id: 'oil_3', x: -6.5, z: 6.5, radius: 3.0 },
  { id: 'oil_4', x: 6.5, z: 6.5, radius: 3.0 },
];

export function computeIsoMoveVector(keys) {
  let f = 0;
  let r = 0;
  if (keys.w) f += 1;
  if (keys.s) f -= 1;
  if (keys.d) r += 1;
  if (keys.a) r -= 1;

  if (f === 0 && r === 0) return { x: 0, z: 0 };
  const x = f * ISO_BASIS.forward.x + r * ISO_BASIS.right.x;
  const z = f * ISO_BASIS.forward.z + r * ISO_BASIS.right.z;
  const len = Math.hypot(x, z) || 1;
  return { x: x / len, z: z / len };
}

export function applyImpulse(body, dirX, dirZ, impulse) {
  const mass = Math.max(1, body.mass || 70);
  const len = Math.hypot(dirX, dirZ) || 1;
  body.vx += (impulse / mass) * (dirX / len);
  body.vz += (impulse / mass) * (dirZ / len);
}

export function isOnOilSlick(x, z, oilSlicks = OIL_SLICKS) {
  for (const slick of oilSlicks) {
    const dx = x - slick.x;
    const dz = z - slick.z;
    if (dx * dx + dz * dz <= slick.radius * slick.radius) {
      return true;
    }
  }
  return false;
}

export function integrateBody(body, dt, oilSlicks = OIL_SLICKS) {
  const onOil = isOnOilSlick(body.x, body.z, oilSlicks);
  const kDrag = onOil ? 1.5 : 8.5;

  body.x += body.vx * dt;
  body.z += body.vz * dt;

  const damping = Math.exp(-kDrag * dt);
  body.vx *= damping;
  body.vz *= damping;

  if (Math.abs(body.vx) < 0.005) body.vx = 0;
  if (Math.abs(body.vz) < 0.005) body.vz = 0;

  return { onOil, kDrag };
}

/**
 * Resolve circle vs arena perimeter and AABB obstacles.
 * Returns Wall-Slam info when normal impact speed >= WALL_SLAM_MIN_SPEED.
 */
export function resolveWallCollision(body, obstacles = URBAN_OBSTACLES, arenaHalf = ARENA_HALF) {
  const r = body.radius || 0.5;
  const limit = arenaHalf - r;
  let slammed = false;
  let maxNormalSpeed = 0;
  let normalX = 0;
  let normalZ = 0;

  const checkNormal = (nx, nz) => {
    const vn = -(body.vx * nx + body.vz * nz);
    if (vn > maxNormalSpeed) {
      maxNormalSpeed = vn;
      normalX = nx;
      normalZ = nz;
    }
    if (vn >= WALL_SLAM_MIN_SPEED) {
      slammed = true;
    }
    if (vn > 0) {
      body.vx += nx * vn * 1.15;
      body.vz += nz * vn * 1.15;
    }
  };

  if (body.x < -limit) {
    body.x = -limit;
    checkNormal(1, 0);
  } else if (body.x > limit) {
    body.x = limit;
    checkNormal(-1, 0);
  }

  if (body.z < -limit) {
    body.z = -limit;
    checkNormal(0, 1);
  } else if (body.z > limit) {
    body.z = limit;
    checkNormal(0, -1);
  }

  for (const obs of obstacles) {
    const hw = obs.w * 0.5;
    const hd = obs.d * 0.5;
    const cx = Math.max(obs.x - hw, Math.min(body.x, obs.x + hw));
    const cz = Math.max(obs.z - hd, Math.min(body.z, obs.z + hd));
    const dx = body.x - cx;
    const dz = body.z - cz;
    const dSq = dx * dx + dz * dz;

    if (dSq < r * r) {
      const dist = Math.sqrt(dSq);
      let nx = 1;
      let nz = 0;
      if (dist > 0.0001) {
        nx = dx / dist;
        nz = dz / dist;
        const push = r - dist;
        body.x += nx * push;
        body.z += nz * push;
      } else {
        body.x += r;
      }
      checkNormal(nx, nz);
    }
  }

  return {
    slammed,
    normalSpeed: maxNormalSpeed,
    normalX,
    normalZ,
  };
}

/**
 * Domino Knockback: fast-moving bodies (|v| >= DOMINO_MIN_SPEED) bowl into others.
 */
export function resolveDominoCollisions(enemies, onDominoHit) {
  for (let i = 0; i < enemies.length; i += 1) {
    const a = enemies[i];
    const speedA = Math.hypot(a.vx, a.vz);
    if (speedA < DOMINO_MIN_SPEED) continue;
    const depthA = a.dominoDepth || 0;
    if (depthA >= MAX_DOMINO_DEPTH) continue;

    for (let j = 0; j < enemies.length; j += 1) {
      if (i === j) continue;
      const b = enemies[j];
      if (a.dominoCooldownIds && a.dominoCooldownIds.has(b.id)) continue;

      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const minSep = (a.radius || 0.5) + (b.radius || 0.5);
      const dSq = dx * dx + dz * dz;
      if (dSq <= minSep * minSep) {
        const massRatio = (a.mass || 70) / Math.max(1, b.mass || 70);
        b.vx += 0.75 * a.vx * massRatio;
        b.vz += 0.75 * a.vz * massRatio;
        a.vx *= 0.35;
        a.vz *= 0.35;

        b.dominoDepth = Math.max(b.dominoDepth || 0, depthA + 1);
        b.staggerTimer = Math.max(b.staggerTimer || 0, 0.5);

        if (!a.dominoCooldownIds) a.dominoCooldownIds = new Set();
        a.dominoCooldownIds.add(b.id);
        if (!b.dominoCooldownIds) b.dominoCooldownIds = new Set();
        b.dominoCooldownIds.add(a.id);

        const impactDamage = Math.round(0.35 * (a.mass || 70) * (speedA / 10));
        if (onDominoHit) {
          onDominoHit(a, b, Math.max(8, impactDamage));
        }
      }
    }
  }
}

/**
 * Steel-Jacket Ricochet velocity reflection across normal (nx, nz).
 */
export function reflectVelocity(vx, vz, nx, nz) {
  const dot = vx * nx + vz * nz;
  return {
    vx: vx - 2 * dot * nx,
    vz: vz - 2 * dot * nz,
  };
}

/**
 * Earliest intersection of a swept circle along segment (x0,z0)->(x1,z1)
 * with a static circle (cx,cz,r). Returns parameter t in [0,1] or null.
 * Used for continuous (non-tunnelling) projectile-vs-body collision.
 */
export function segmentCircleHit(x0, z0, x1, z1, cx, cz, r) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const fx = x0 - cx;
  const fz = z0 - cz;
  const a = dx * dx + dz * dz;
  const c = fx * fx + fz * fz - r * r;
  if (c <= 0) return 0; // starts inside
  if (a < 1e-12) return null;
  const b = 2 * (fx * dx + fz * dz);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

/**
 * Earliest intersection of segment (x0,z0)->(x1,z1) with an axis-aligned box.
 * Returns { t, nx, nz } with the outward face normal, or null.
 * If the segment starts inside the box, t=0 and the normal is the nearest face.
 */
export function segmentAabbHit(x0, z0, x1, z1, minX, minZ, maxX, maxZ) {
  if (x0 >= minX && x0 <= maxX && z0 >= minZ && z0 <= maxZ) {
    const penX = Math.min(x0 - minX, maxX - x0);
    const penZ = Math.min(z0 - minZ, maxZ - z0);
    if (penX < penZ) {
      return { t: 0, nx: x0 - minX < maxX - x0 ? -1 : 1, nz: 0 };
    }
    return { t: 0, nx: 0, nz: z0 - minZ < maxZ - z0 ? -1 : 1 };
  }

  const dx = x1 - x0;
  const dz = z1 - z0;
  let tmin = 0;
  let tmax = 1;
  let nx = 0;
  let nz = 0;

  if (Math.abs(dx) < 1e-12) {
    if (x0 < minX || x0 > maxX) return null;
  } else {
    let t1 = (minX - x0) / dx;
    let t2 = (maxX - x0) / dx;
    let n1 = -1;
    let n2 = 1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      [n1, n2] = [n2, n1];
    }
    if (t1 > tmin) {
      tmin = t1;
      nx = n1;
      nz = 0;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (Math.abs(dz) < 1e-12) {
    if (z0 < minZ || z0 > maxZ) return null;
  } else {
    let t1 = (minZ - z0) / dz;
    let t2 = (maxZ - z0) / dz;
    let n1 = -1;
    let n2 = 1;
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      [n1, n2] = [n2, n1];
    }
    if (t1 > tmin) {
      tmin = t1;
      nx = 0;
      nz = n1;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  return { t: tmin, nx, nz };
}

/**
 * Positional separation so bodies never stack on the same point.
 * Mass-weighted (heavy bodies barely move), skips grabbed bodies,
 * and never pushes more than maxPush per pair per call.
 */
export function separateBodies(bodies, maxPush = 0.5) {
  for (let i = 0; i < bodies.length; i += 1) {
    const a = bodies[i];
    if (!a || a.grabbed) continue;
    for (let j = i + 1; j < bodies.length; j += 1) {
      const b = bodies[j];
      if (!b || b.grabbed) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const minSep = ((a.radius || 0.5) + (b.radius || 0.5)) * 0.92;
      const dSq = dx * dx + dz * dz;
      if (dSq >= minSep * minSep || dSq < 1e-9) continue;
      const d = Math.sqrt(dSq);
      const overlap = Math.min(minSep - d, maxPush);
      const wa = 1 / Math.max(1, a.mass || 70);
      const wb = 1 / Math.max(1, b.mass || 70);
      const total = wa + wb;
      const nx = dx / d;
      const nz = dz / d;
      a.x -= nx * overlap * (wa / total);
      a.z -= nz * overlap * (wa / total);
      b.x += nx * overlap * (wb / total);
      b.z += nz * overlap * (wb / total);
    }
  }
}
