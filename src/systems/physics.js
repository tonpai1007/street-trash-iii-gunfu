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
