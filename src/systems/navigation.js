/**
 * Grid reachability for generated layouts: can a body of `radius` walk from
 * one point to another without crossing an obstacle or leaving the arena?
 * Coarse 1-unit BFS - conservative on purpose, used to reject unreachable
 * generated placements (fuses, pickups) rather than to drive enemy pathing.
 */
export function isReachable(obstacles, from, to, arenaHalf, radius = 0.6, cell = 1.0) {
  const size = Math.ceil((arenaHalf * 2) / cell) + 1;
  const toGrid = (v) => Math.round((v + arenaHalf) / cell);
  const toWorld = (g) => g * cell - arenaHalf;
  const limit = arenaHalf - radius;

  const blocked = (gx, gz) => {
    const x = toWorld(gx);
    const z = toWorld(gz);
    if (Math.abs(x) > limit || Math.abs(z) > limit) return true;
    for (const o of obstacles) {
      if (
        Math.abs(x - o.x) <= o.w / 2 + radius &&
        Math.abs(z - o.z) <= o.d / 2 + radius
      ) {
        return true;
      }
    }
    return false;
  };

  const sx = toGrid(from.x);
  const sz = toGrid(from.z);
  const tx = toGrid(to.x);
  const tz = toGrid(to.z);
  if (tx < 0 || tz < 0 || tx >= size || tz >= size) return false;
  if (sx === tx && sz === tz) return true;

  const seen = new Uint8Array(size * size);
  const queue = [sx + sz * size];
  seen[sx + sz * size] = 1;
  const target = tx + tz * size;
  for (let head = 0; head < queue.length; head += 1) {
    const idx = queue[head];
    if (idx === target) return true;
    const gx = idx % size;
    const gz = (idx / size) | 0;
    for (const [ox, oz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = gx + ox;
      const nz = gz + oz;
      if (nx < 0 || nz < 0 || nx >= size || nz >= size) continue;
      const nidx = nx + nz * size;
      if (seen[nidx]) continue;
      seen[nidx] = 1;
      if (blocked(nx, nz)) continue;
      queue.push(nidx);
    }
  }
  return false;
}
