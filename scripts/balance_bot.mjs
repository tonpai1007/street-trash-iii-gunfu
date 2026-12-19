/**
 * Headless balance bot: auto-plays GunFuSimulation with seeded runs and reports
 * per-weapon survival, kills, accuracy, and reserve-fallback timing.
 *
 * Usage:
 *   node scripts/balance_bot.mjs [--seeds=3] [--max=180] [--seed-base=1000]
 *                                [--weapons=pistol_9mm,breacher_12g,pdw_9] [--json=out.json]
 *
 * Bot policy: kite the nearest zombie, strafe-orbit, pursue the current act
 * objective (fuse / lift pad), slide when crowded, finisher/grab staggered
 * targets, hold fire in range, pick a random draft card on level-up.
 */
import { writeFileSync } from 'node:fs';
import { GunFuSimulation } from '../src/systems/simulation.js';
import { createRng } from '../src/core/rng.js';
import { computeTtkTable } from '../src/systems/weapons.js';

function parseArgs(argv) {
  const opts = { seeds: 3, max: 180, seedBase: 1000, mode: 'campaign', skill: 1, weapons: ['pistol_9mm', 'breacher_12g', 'pdw_9', 'rifle_308'], json: null };
  for (const arg of argv) {
    const m = arg.match(/^--([\w-]+)=(.*)$/);
    if (!m) continue;
    const [, key, val] = m;
    if (key === 'seeds') opts.seeds = Math.max(1, parseInt(val, 10) || 1);
    else if (key === 'max') opts.max = Math.max(10, parseInt(val, 10) || 180);
    else if (key === 'seed-base') opts.seedBase = parseInt(val, 10) || 1000;
    else if (key === 'weapons') opts.weapons = val.split(',').map((s) => s.trim()).filter(Boolean);
    else if (key === 'mode') opts.mode = val === 'survival' ? 'survival' : 'campaign';
    else if (key === 'skill') opts.skill = Math.max(0, Math.min(1, parseFloat(val) || 0));
    else if (key === 'json') opts.json = val;
  }
  return opts;
}

function keysForDirection(dx, dz) {
  const len = Math.hypot(dx, dz) || 1;
  const nx = dx / len;
  const nz = dz / len;
  // Inverse of computeIsoMoveVector: f along forward (-1,-1)/√2, r along right (1,-1)/√2
  const f = -(nx + nz) / Math.SQRT2;
  const r = (nx - nz) / Math.SQRT2;
  return { w: f > 0.3, s: f < -0.3, d: r > 0.3, a: r < -0.3 };
}

function botStep(sim, bot, dt) {
  if (sim.state === 'LEVEL_UP') {
    if (sim.pendingDraft.length > 0) {
      sim.pickNode(Math.floor(bot.rng() * sim.pendingDraft.length));
    }
    return;
  }
  if (sim.state === 'EXTRACTION') {
    // Push on: the bot measures how far a run gets, not banking.
    sim.pushExtraction();
    return;
  }
  if (sim.state !== 'PLAYING') return;

  const p = sim.player;
  let near = null;
  let nd = Infinity;
  for (const e of sim.enemies) {
    const d = Math.hypot(e.x - p.x, e.z - p.z);
    if (d < nd) {
      nd = d;
      near = e;
    }
  }
  const obj = sim.getPrimaryObjectiveTarget();

  // Skill degradation: aim updates on a reaction clock with positional error.
  bot.reactionT = (bot.reactionT || 0) - dt;
  if (bot.reactionT <= 0) {
    bot.reactionT = 0.05 + (1 - bot.skill) * 0.35;
    const err = (1 - bot.skill) * 4;
    bot.aimErrX = (bot.rng() - 0.5) * 2 * err;
    bot.aimErrZ = (bot.rng() - 0.5) * 2 * err;
  }
  if (near) sim.setCursor(near.x + (bot.aimErrX || 0), near.z + (bot.aimErrZ || 0));
  else if (obj) sim.setCursor(obj.x, obj.z);

  let dx = 0;
  let dz = 0;
  if (obj) {
    dx += (obj.x - p.x) * 1.4;
    dz += (obj.z - p.z) * 1.4;
  }
  if (near) {
    const ax = p.x - near.x;
    const az = p.z - near.z;
    const al = Math.hypot(ax, az) || 1;
    const objDist = obj ? Math.hypot(obj.x - p.x, obj.z - p.z) : Infinity;
    const objDamping = objDist < 4 ? 0.25 : 1;
    const awayW = (nd < 8 ? 1.1 : 0.35) * objDamping;
    dx += (ax / al) * awayW * 6;
    dz += (az / al) * awayW * 6;
    bot.strafeT -= dt;
    if (bot.strafeT <= 0) {
      bot.strafeDir = bot.rng() < 0.5 ? -1 : 1;
      bot.strafeT = 2.5 + bot.rng() * 2;
    }
    dx += (-az / al) * bot.strafeDir * 3 * objDamping;
    dz += (ax / al) * bot.strafeDir * 3 * objDamping;
  }
  const m = sim.arenaHalf - 4;
  if (Math.abs(p.x) > m) dx -= Math.sign(p.x) * 4;
  if (Math.abs(p.z) > m) dz -= Math.sign(p.z) * 4;
  sim.setKeys(keysForDirection(dx, dz));

  if (near && nd < 3.0 && p.slideCooldown <= 0 && p.slideTimer <= 0 && bot.rng() < 0.5) {
    sim.triggerSlide();
  }
  if (near && near.staggerTimer > 0 && nd < 3.2) {
    sim.startCqcOrGrab();
  }
  if (p.shieldEnemyId !== null) {
    bot.shieldHeld += dt;
    if (bot.shieldHeld > 0.6) {
      sim.releaseHumanShield();
      bot.shieldHeld = 0;
    }
  } else {
    bot.shieldHeld = 0;
  }

  const weapon = sim.getWeapon();
  const range =
    weapon.id === 'breacher_12g' ? 10 : weapon.id === 'rifle_308' ? 24 : 16;
  sim.setFiringHeld(Boolean(near) && nd <= range && p.reloadTimer <= 0);
}

function runBot(weaponId, seed, maxSeconds, mode = 'campaign', skill = 1) {
  const sim = new GunFuSimulation();
  sim.startRun(seed, mode);
  sim.selectWeapon(weaponId);
  const bot = {
    rng: createRng((seed ^ 0x9e3779b9) >>> 0),
    strafeDir: 1,
    strafeT: 0,
    shieldHeld: 0,
    skill: Math.max(0, Math.min(1, skill)),
    reactionT: 0,
    aimErrX: 0,
    aimErrZ: 0,
  };
  const dt = 1 / 60;
  const maxSteps = Math.round(maxSeconds / dt);
  let shots = 0;
  let hits = 0;
  let hitKills = 0;
  let playerHits = 0;
  let playerDamage = 0;
  let fallbackAt = null;

  for (let step = 0; step < maxSteps; step += 1) {
    if (sim.state === 'GAME_OVER' || sim.state === 'VICTORY') break;
    botStep(sim, bot, dt);
    sim.update(dt);
    for (const ev of sim.consumeEvents()) {
      if (ev.type === 'shot') shots += 1;
      else if (ev.type === 'hitConfirm') {
        hits += 1;
        if (ev.killed) hitKills += 1;
      } else if (ev.type === 'playerHit') {
        playerHits += 1;
        playerDamage += ev.damage || 0;
      }
    }
    if (fallbackAt === null && weaponId !== 'pistol_9mm' && sim.player.weaponId === 'pistol_9mm') {
      fallbackAt = sim.elapsed;
    }
  }

  const outcome =
    sim.state === 'VICTORY' ? 'victory' : sim.state === 'GAME_OVER' ? 'death' : 'timeout';
  return {
    weapon: weaponId,
    seed: sim.runSeed,
    outcome,
    time: Math.round(sim.elapsed * 10) / 10,
    wave: sim.wave,
    act: sim.act,
    level: sim.player.level,
    kills: sim.kills,
    wallSlams: sim.wallSlams,
    dominoHits: sim.dominoHits,
    shots,
    hits,
    hitKills,
    hitsPerShot: shots ? Math.round((hits / shots) * 1000) / 1000 : 0,
    playerHits,
    playerDamage,
    fallbackAt: fallbackAt === null ? null : Math.round(fallbackAt * 10) / 10,
    hp: Math.round(sim.player.hp),
  };
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function summarize(results) {
  const byWeapon = new Map();
  for (const r of results) {
    if (!byWeapon.has(r.weapon)) byWeapon.set(r.weapon, []);
    byWeapon.get(r.weapon).push(r);
  }
  const summary = [];
  for (const [weapon, rows] of byWeapon) {
    const shots = rows.reduce((s, r) => s + r.shots, 0);
    const hits = rows.reduce((s, r) => s + r.hits, 0);
    const fallbacks = rows.map((r) => r.fallbackAt).filter((v) => v !== null);
    summary.push({
      weapon,
      runs: rows.length,
      victories: rows.filter((r) => r.outcome === 'victory').length,
      deaths: rows.filter((r) => r.outcome === 'death').length,
      timeouts: rows.filter((r) => r.outcome === 'timeout').length,
      avgTime: Math.round((rows.reduce((s, r) => s + r.time, 0) / rows.length) * 10) / 10,
      medianTime: Math.round(median(rows.map((r) => r.time)) * 10) / 10,
      avgWave: Math.round((rows.reduce((s, r) => s + r.wave, 0) / rows.length) * 10) / 10,
      avgKills: Math.round((rows.reduce((s, r) => s + r.kills, 0) / rows.length) * 10) / 10,
      avgWallSlams: Math.round((rows.reduce((s, r) => s + r.wallSlams, 0) / rows.length) * 10) / 10,
      avgDominoes: Math.round((rows.reduce((s, r) => s + r.dominoHits, 0) / rows.length) * 10) / 10,
      hitsPerShot: shots ? Math.round((hits / shots) * 1000) / 1000 : 0,
      avgPlayerDamage: Math.round(rows.reduce((s, r) => s + r.playerDamage, 0) / rows.length),
      avgFallbackAt:
        fallbacks.length === 0
          ? null
          : Math.round((fallbacks.reduce((s, v) => s + v, 0) / fallbacks.length) * 10) / 10,
    });
  }
  return summary;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const results = [];
  let runIdx = 0;
  console.log(`Balance bot: mode=${opts.mode} skill=${opts.skill} weapons=[${opts.weapons.join(', ')}] seeds/run=${opts.seeds} max=${opts.max}s seedBase=${opts.seedBase}`);
  for (const weapon of opts.weapons) {
    for (let i = 0; i < opts.seeds; i += 1) {
      const seed = opts.seedBase + runIdx;
      runIdx += 1;
      const r = runBot(weapon, seed, opts.max, opts.mode, opts.skill);
      results.push(r);
      console.log(
        `  ${r.weapon.padEnd(12)} seed=${String(r.seed).padEnd(12)} ${r.outcome.padEnd(8)} t=${String(r.time).padStart(6)}s wave=${String(r.wave).padStart(2)} act=${r.act} kills=${String(r.kills).padStart(3)} shots=${String(r.shots).padStart(4)} hits/shot=${r.hitsPerShot} hp=${r.hp}${r.fallbackAt !== null ? ` fallback@${r.fallbackAt}s` : ''}`,
      );
    }
  }

  const summary = summarize(results);
  console.log('\nSummary by weapon:');
  console.log('weapon        runs  W/D/T     avgTime medTime avgWave avgKills slams dom   hits/shot dmgTaken fallback@');
  for (const s of summary) {
    console.log(
      `${s.weapon.padEnd(13)} ${String(s.runs).padStart(4)}  ` +
        `${s.victories}/${s.deaths}/${s.timeouts}`.padEnd(9) +
        `${String(s.avgTime).padStart(8)} ${String(s.medianTime).padStart(7)} ${String(s.avgWave).padStart(7)} ${String(s.avgKills).padStart(8)} ` +
        `${String(s.avgWallSlams).padStart(5)} ${String(s.avgDominoes).padStart(3)} ${String(s.hitsPerShot).padStart(9)} ${String(s.avgPlayerDamage).padStart(8)} ` +
        `${s.avgFallbackAt === null ? '-' : s.avgFallbackAt}`,
    );
  }

  console.log('\nTheoretical TTK (computeTtkTable - assumes every pellet hits, point-blank):');
  for (const row of computeTtkTable([36, 95, 650])) {
    console.log(`  ${row.weaponId.padEnd(12)} hp=${String(row.hp).padStart(3)} shots=${row.shots} ttk=${row.ttkSec}s`);
  }

  if (opts.json) {
    writeFileSync(opts.json, JSON.stringify({ results, summary }, null, 2));
    console.log(`\nWrote ${opts.json}`);
  }
}

main();
