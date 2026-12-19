/**
 * Seeded RNG (mulberry32) for reproducible runs.
 * Accepts a numeric seed, a string seed (FNV-1a hashed, e.g. ?seed=daily),
 * or undefined for an entropy-seeded stream. The returned function carries
 * its normalized numeric seed as `.seed` so any run can be reproduced.
 */
export function createRng(seedInput) {
  let seed;
  if (typeof seedInput === 'string') {
    let h = 0x811c9dc5;
    for (let i = 0; i < seedInput.length; i += 1) {
      h ^= seedInput.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    seed = h >>> 0;
  } else if (Number.isFinite(seedInput)) {
    seed = seedInput >>> 0;
  } else {
    seed = Math.floor(Math.random() * 4294967296) >>> 0;
  }

  let a = seed >>> 0;
  const rng = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.seed = seed >>> 0;
  rng.getState = () => a >>> 0;
  rng.setState = (value) => {
    a = value >>> 0;
  };
  return rng;
}
