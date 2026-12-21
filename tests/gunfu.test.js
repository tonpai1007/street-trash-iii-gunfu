import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { FeelController } from '../src/core/feel.js';
import { SPRITE_PROPS } from '../src/systems/spriteProps.js';
import {
  ARENA_HALF,
  OIL_SLICKS,
  URBAN_OBSTACLES,
  integrateBody,
  reflectVelocity,
  resolveDominoCollisions,
  resolveWallCollision,
  segmentAabbHit,
  segmentCircleHit,
  separateBodies,
} from '../src/systems/physics.js';
import { isReachable } from '../src/systems/navigation.js';
import { consumeFixedSteps } from '../src/core/fixedStep.js';
import {
  BASE_PLAYER_SPEED,
  MAX_CHAIN_DEPTH,
  STAT_CLAMPS,
  computeGunFuStats,
  createCircuitCompiler,
  dispatchCircuitEvent,
} from '../src/systems/circuit.js';
import { GunFuSimulation, SLIDE_SPEED } from '../src/systems/simulation.js';
import { frameIndexForAngle } from '../src/systems/facing.js';
import { createRng } from '../src/core/rng.js';
import { UrbanSoundEngine, musicIntensityFor, musicLayersFor, panForOffset, proximityVolume } from '../src/core/audio.js';
import { GAMEPAD_DEADZONE, gamepadToKeys, readGamepad } from '../src/core/gamepad.js';
import { createAdaptiveQuality, RENDER_SCALE_MIN } from '../src/core/perf.js';
import {
  DEFAULT_TOUCH_SETTINGS,
  STICK_RADIUS,
  TOUCH_SENSITIVITY,
  applyTouchSettingsToBody,
  createHaptics,
  cycleTouchSetting,
  detectTouchDevice,
  loadTouchSettings,
  normalizeTouchSettings,
  saveTouchSettings,
  stickVectorToKeys,
  touchZoneFor,
} from '../src/core/touch.js';
import { DEFAULT_BINDS, assignBind, codeToActionMap, sanitizeBinds } from '../src/core/binds.js';
import {
  WEAPONS,
  computeDamageAtRange,
  computeTtkTable,
  getWeaponById,
} from '../src/systems/weapons.js';
import {
  JAM_QTE_DURATION,
  STYLE_RANKS,
  VARIETY_WINDOW_SEC,
  rankForFlow,
  repeatScaleFor,
} from '../src/systems/style.js';

describe('FeelController (game-feel invariants)', () => {
  it('restores timeScale to 1.0 after overlapping hit-stops and decays trauma to 0', () => {
    const feel = new FeelController();
    feel.triggerHitStop(0.05, 0.05);
    feel.update(0.03);
    expect(feel.timeScale).toBe(0.05);

    // Second overlapping hit-stop extends the deadline
    feel.triggerHitStop(0.06, 0.08);
    feel.update(0.04);
    expect(feel.timeScale).toBe(0.05);

    feel.update(0.03);
    expect(feel.timeScale).toBe(1.0);

    feel.addTrauma(0.8);
    for (let i = 0; i < 20; i += 1) {
      feel.update(0.05);
    }
    expect(feel.trauma).toBe(0);
  });
});

describe('Physical Gun-Fu Kinematics', () => {
  it('applies lower drag on Oil Slicks (k=1.5) than dry asphalt (k=8.5)', () => {
    const slick = OIL_SLICKS[0];
    const bodyOil = { x: slick.x, z: slick.z, vx: 10, vz: 0 };
    const bodyDry = { x: 0, z: 0, vx: 10, vz: 0 };

    const resOil = integrateBody(bodyOil, 0.1, OIL_SLICKS);
    const resDry = integrateBody(bodyDry, 0.1, OIL_SLICKS);

    expect(resOil.onOil).toBe(true);
    expect(resDry.onOil).toBe(false);
    expect(bodyOil.vx).toBeGreaterThan(bodyDry.vx);
  });

  it('detects Wall-Slam when normal impact speed >= 7.0 and reflects ricochet velocity', () => {
    const body = { x: ARENA_HALF - 0.3, z: 0, vx: 12, vz: 0, radius: 0.5 };
    const slam = resolveWallCollision(body, URBAN_OBSTACLES, ARENA_HALF);
    expect(slam.slammed).toBe(true);
    expect(slam.normalSpeed).toBeGreaterThanOrEqual(7.0);

    const refl = reflectVelocity(10, 4, -1, 0);
    expect(refl.vx).toBeCloseTo(-10, 5);
    expect(refl.vz).toBeCloseTo(4, 5);
  });

  it('propagates Domino Knockback up to MAX_DOMINO_DEPTH = 3', () => {
    const enemies = [
      { id: 1, x: 0, z: 0, vx: 14, vz: 0, mass: 70, radius: 0.5, dominoDepth: 0 },
      { id: 2, x: 0.7, z: 0, vx: 0, vz: 0, mass: 70, radius: 0.5, dominoDepth: 0 },
      { id: 3, x: 1.4, z: 0, vx: 0, vz: 0, mass: 70, radius: 0.5, dominoDepth: 3 },
    ];

    const hits = [];
    resolveDominoCollisions(enemies, (a, b, dmg) => hits.push({ a: a.id, b: b.id, dmg }));
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(enemies[2].vx).toBeGreaterThan(5);
    expect(enemies[1].dominoDepth).toBe(1);
    // Depth 3 cannot initiate further dominoes
    expect(enemies[2].dominoDepth).toBe(3);
  });
});

describe('Choreography Circuit', () => {
  it('generates 40 drafts with zero duplicate signatures and enforces STAT_CLAMPS', () => {
    const compiler = createCircuitCompiler();
    const seen = new Set();
    const nodes = [];

    for (let i = 0; i < 40; i += 1) {
      const cards = compiler.draftThree(nodes);
      expect(cards.length).toBe(3);
      for (const c of cards) {
        expect(seen.has(c.signature)).toBe(false);
        seen.add(c.signature);
      }
      nodes.push(cards[0]);
    }

    const stats = computeGunFuStats(nodes);
    expect(stats.maxHp).toBeGreaterThanOrEqual(STAT_CLAMPS.minMaxHp);
    expect(stats.speed).toBeGreaterThanOrEqual(STAT_CLAMPS.minSpeed);
    expect(stats.maxAmmo).toBeGreaterThanOrEqual(STAT_CLAMPS.minAmmo);
  });

  it('terminates cyclic circuit chains within MAX_CHAIN_DEPTH = 4', () => {
    const cyclic = [
      { id: 'n1', triggerId: 'ON_CQC_SHOVE', emitsEvent: 'ON_WALL_SLAM', icdMs: 10 },
      { id: 'n2', triggerId: 'ON_WALL_SLAM', emitsEvent: 'ON_KILL', icdMs: 10 },
      { id: 'n3', triggerId: 'ON_KILL', emitsEvent: 'ON_CQC_SHOVE', icdMs: 10 },
    ];
    const executed = dispatchCircuitEvent('ON_CQC_SHOVE', cyclic, {}, 1000);
    expect(executed.length).toBe(3);
    expect(executed.every((e) => e.depth < MAX_CHAIN_DEPTH)).toBe(true);
  });
});

describe('GunFuSimulation', () => {
  it('preserves existing hurt invulnTimer on Knee-Slide', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.invulnTimer = 0.55;
    const slid = sim.triggerSlide();
    expect(slid).toBe(true);
    expect(sim.player.invulnTimer).toBe(0.55);
    expect(sim.guide.steps.slid).toBe(true);
  });

  it('throws empty magazine when firing at 0 ammo and triggers Wall-Slam on CQC Shove', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.ammo = 0;
    sim.setCursor(10, 0);
    sim.updateAim();

    const threw = sim.firePrimary();
    expect(threw).toBe(true);
    const magProj = sim.projectiles.find((p) => p.kind === 'mag');
    expect(magProj).toBeDefined();

    // Place a walker right next to the right arena wall and shove it into the wall
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: ARENA_HALF - 1.2, z: 0 });
    sim.player.x = ARENA_HALF - 2.6;
    sim.player.z = 0;
    sim.setCursor(ARENA_HALF, 0);
    sim.updateAim();

    const shoved = sim.triggerCqcShove();
    expect(shoved).toBe(true);
    expect(sim.guide.steps.cqcShoved).toBe(true);

    sim.update(0.04);
    sim.update(0.04);
    expect(sim.wallSlams).toBeGreaterThanOrEqual(1);
  });

  it('supports Human Shield grab, damage soak, and Bowling Hurl', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: 1.4, z: 0 });
    const z = sim.enemies[0];
    z.staggerTimer = 1.0;

    const action = sim.startCqcOrGrab();
    expect(action).toBe('grab');
    expect(sim.player.shieldEnemyId).toBe(z.id);

    const hpBefore = sim.player.hp;
    sim.damagePlayer(15);
    expect(sim.player.hp).toBe(hpBefore);
    expect(sim.player.shieldHp).toBe(30);

    sim.setCursor(10, 0);
    sim.updateAim();
    expect(sim.releaseHumanShield()).toBe(true);
    expect(sim.player.shieldEnemyId).toBeNull();
    expect(z.vx).toBeGreaterThan(15);
  });

  it('executes Point-Blank Finisher on low-HP staggered zombie', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: 1.2, z: 0 });
    const z = sim.enemies[0];
    z.staggerTimer = 1.0;
    z.hp = 10; // <= 45% of 36
    sim.player.ammo = 2;
    sim.player.hp = 70;

    expect(sim.startCqcOrGrab()).toBe('finisher');
    expect(sim.enemies.length).toBe(0);
    expect(sim.player.ammo).toBe(sim.player.maxAmmo);
    expect(sim.player.hp).toBe(80);
  });

  it('triggers Car Alarm on bullet impact and lures nearby zombies', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    const car = sim.obstacles.find((o) => o.id === 'car_s');
    sim.player.x = car.x;
    sim.player.z = car.z - Math.sign(car.z) * 5;
    sim.setCursor(car.x, car.z);
    sim.updateAim();
    sim.firePrimary();

    for (let i = 0; i < 10; i += 1) sim.update(0.03);
    const carAlarm = sim.carAlarms.find((a) => a.id === 'car_s');
    expect(carAlarm.alarmTimer).toBeGreaterThan(0);

    sim.spawnEnemy('walker', { x: car.x + 4, z: car.z });
    const z = sim.enemies[0];
    expect(sim.findActiveCarAlarm(z)?.id).toBe('car_s');
  });

  it('completes Active Reload inside sweet spot with +FMJ over-pressure', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.ammo = 5;
    sim.reloadOrThrowMag();
    // Advance to 50% reload progress (inside 42%..68%)
    sim.player.reloadTimer = sim.player.reloadDuration * 0.5;
    expect(sim.reloadOrThrowMag()).toBe('active_reload');
    expect(sim.player.ammo).toBe(sim.player.maxAmmo);
    expect(sim.player.overPressuredMag).toBe(true);
  });

  it('progresses through 3-Act Extraction Run to VICTORY', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.altObjective = false;
    sim.enemies = [];

    // Collect all 4 fuses
    for (const fuse of sim.fuses) {
      sim.player.x = fuse.x;
      sim.player.z = fuse.z;
      sim.updateActProgression(0.05);
      if (sim.state === 'LEVEL_UP') sim.pickNode(0);
    }
    expect(sim.act).toBe(2);
    expect(sim.liftPos.active).toBe(true);

    // Step on center Cargo Lift -> Bank-or-Push choice
    sim.player.x = 0;
    sim.player.z = 0;
    sim.updateActProgression(0.05);
    expect(sim.state).toBe('EXTRACTION');
    expect(sim.pushExtraction()).toBe(true);
    expect(sim.act).toBe(3);
    expect(sim.enemies.some((e) => e.type === 'boss')).toBe(true);

    // Survive 60s rooftop holdout -> VICTORY
    sim.updateActProgression(60.1);
    expect(sim.state).toBe('VICTORY');
  });

  it('toggles PAUSED state cleanly and halts simulation updates while paused', () => {
    const sim = new GunFuSimulation();
    expect(sim.togglePause()).toBe(false);
    expect(sim.state).toBe('TITLE');

    sim.startRun();
    sim.setKeys({ w: true, d: true });
    sim.setFiringHeld(true);

    expect(sim.togglePause()).toBe(true);
    expect(sim.state).toBe('PAUSED');
    expect(sim.firingHeld).toBe(false);
    expect(sim.keys).toEqual({ w: false, a: false, s: false, d: false });

    const elapsedBefore = sim.elapsed;
    sim.update(0.1);
    expect(sim.elapsed).toBe(elapsedBefore);

    expect(sim.togglePause()).toBe(false);
    expect(sim.state).toBe('PLAYING');
    sim.update(0.05);
    expect(sim.elapsed).toBeGreaterThan(elapsedBefore);

    sim.triggerLevelUp();
    expect(sim.state).toBe('LEVEL_UP');
    expect(sim.togglePause()).toBe(false);
    expect(sim.state).toBe('LEVEL_UP');
  });

  it('reports canRerollDraft() accurately based on state and HP > 20', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    expect(sim.canRerollDraft()).toBe(false);

    sim.triggerLevelUp();
    expect(sim.state).toBe('LEVEL_UP');
    expect(sim.canRerollDraft()).toBe(true);

    sim.player.hp = 20;
    expect(sim.canRerollDraft()).toBe(false);
    expect(sim.rerollDraft()).toBe(false);
  });

  it('tracks nearest uncollected fuse, Act 2 Cargo Lift, and Act 3 Apex Boss', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.altObjective = false;
    sim.enemies = [];
    sim.player.x = 8;
    sim.player.z = 8;

    const fuseTarget = sim.getPrimaryObjectiveTarget();
    expect(fuseTarget).not.toBeNull();
    expect(fuseTarget.kind).toBe('fuse');
    const expectedFuse = sim.fuses.reduce(
      (best, f) => {
        const d = Math.hypot(f.x - 8, f.z - 8);
        return !best || d < best.d ? { f, d } : best;
      },
      null,
    ).f;
    expect(fuseTarget.x).toBeCloseTo(expectedFuse.x, 6);
    expect(fuseTarget.z).toBeCloseTo(expectedFuse.z, 6);
    expect(fuseTarget.dist).toBeCloseTo(Math.hypot(expectedFuse.x - 8, expectedFuse.z - 8), 4);

    for (const fuse of sim.fuses) {
      sim.player.x = fuse.x;
      sim.player.z = fuse.z;
      sim.updateActProgression(0.05);
      if (sim.state === 'LEVEL_UP') sim.pickNode(0);
    }
    expect(sim.act).toBe(2);
    const liftTarget = sim.getPrimaryObjectiveTarget();
    expect(liftTarget).not.toBeNull();
    expect(liftTarget.kind).toBe('lift');
    expect(liftTarget.x).toBe(0);
    expect(liftTarget.z).toBe(0);

    sim.player.x = 0;
    sim.player.z = 0;
    sim.updateActProgression(0.05);
    expect(sim.state).toBe('EXTRACTION');
    sim.pushExtraction();
    expect(sim.act).toBe(3);
    expect(sim.getPrimaryObjectiveTarget()).toBeNull();

    const boss = sim.getActiveBoss();
    expect(boss).not.toBeNull();
    expect(boss.type).toBe('boss');
    expect(boss.hp).toBeGreaterThan(0);
    expect(boss.maxHp).toBeGreaterThan(0);
  });

  it('swaps equipped Choreography Circuit slots cleanly via swapCircuitNodes(a, b)', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    const n1 = { id: 'n1', tag: 'CORE', title: 'NODE A' };
    const n2 = { id: 'n2', tag: 'CQC', title: 'NODE B' };
    sim.equippedNodes.push(n1, n2);

    expect(sim.swapCircuitNodes(0, 1)).toBe(true);
    expect(sim.equippedNodes[0].id).toBe('n2');
    expect(sim.equippedNodes[1].id).toBe('n1');

    expect(sim.swapCircuitNodes(-1, 0)).toBe(false);
    expect(sim.swapCircuitNodes(0, 0)).toBe(false);
    expect(sim.swapCircuitNodes(0, 5)).toBe(false);
  });

  it('detects eligible staggered zombie for Finisher or Human Shield via getCqcPromptTarget()', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    expect(sim.getCqcPromptTarget()).toBeNull();

    sim.spawnEnemy('walker', { x: 1.5, z: 0 });
    const z = sim.enemies[0];
    z.staggerTimer = 1.0;

    const shieldTarget = sim.getCqcPromptTarget();
    expect(shieldTarget).not.toBeNull();
    expect(shieldTarget.kind).toBe('shield');
    expect(shieldTarget.label).toBe('HOLD [RMB/Q] SHIELD');

    z.hp = 10;
    const finisherTarget = sim.getCqcPromptTarget();
    expect(finisherTarget).not.toBeNull();
    expect(finisherTarget.kind).toBe('finisher');
    expect(finisherTarget.label).toBe('[RMB/Q] FINISH (+10 HP)');
  });

  it('emits hitConfirm event with killed flag when damaging enemies', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: 2, z: 0 });
    const z = sim.enemies[0];
    sim.consumeEvents();

    sim.damageEnemy(z, 10);
    let evs = sim.consumeEvents();
    expect(evs.some((e) => e.type === 'hitConfirm' && e.killed === false)).toBe(true);

    sim.damageEnemy(z, 100);
    evs = sim.consumeEvents();
    expect(evs.some((e) => e.type === 'hitConfirm' && e.killed === true)).toBe(true);
  });
});

describe('Gameplay Depth Systems', () => {
  it('executes physical payoffs when Choreography Circuit nodes chain', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: 5, z: 0 });

    sim.equippedNodes.push(
      { id: 'c1', tag: 'MOBILITY', title: 'SLIDE LINK', triggerId: 'ON_SLIDE', emitsEvent: 'ON_WALL_SLAM', icdMs: 10 },
      { id: 'c2', tag: 'IMPACT', title: 'WALL RICOCHET', triggerId: 'ON_WALL_SLAM', emitsEvent: null, icdMs: 10 }
    );

    expect(sim.triggerSlide()).toBe(true);
    expect(sim.projectiles.some((p) => p.kind === 'bullet')).toBe(true);
  });

  it('staggers Act 3 Apex Boss for 2.5s on Bull-Rush wall crash and applies +50% vulnerability', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.startRooftopAct();
    const boss = sim.getActiveBoss();
    expect(boss).not.toBeNull();

    boss.bossCharging = true;
    boss.x = sim.arenaHalf - 0.5;
    boss.z = 0;
    boss.vx = 18;
    boss.vz = 0;

    sim.update(0.05);
    expect(boss.bossCharging).toBe(false);
    expect(boss.staggerTimer).toBeGreaterThanOrEqual(2.0);

    const hpBefore = boss.hp;
    sim.damageEnemy(boss, 20, true);
    expect(hpBefore - boss.hp).toBe(30);
  });

  it('triggers mid-run Horde Set-Pieces including SECTOR BLACKOUT', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.consumeEvents();

    sim.triggerSetPiece('BLACKOUT');
    expect(sim.blackoutTimer).toBeGreaterThan(0);
    const evs = sim.consumeEvents();
    expect(evs.some((e) => e.type === 'actBanner' && e.title.includes('BLACKOUT'))).toBe(true);

    sim.triggerSetPiece('SPRINTER_PACK');
    expect(sim.enemies.filter((e) => e.type === 'sprinter').length).toBe(5);
  });

  it('tracks Kinetic Ammo Reserve for 12G/PDW, refills via CQC, and keeps the carried gun when dry', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.selectWeapon('breacher_12g');
    expect(sim.player.reserves.breacher_12g).toBe(15);

    sim.grantKineticAmmo(2, 10);
    expect(sim.player.reserves.breacher_12g).toBe(17);

    sim.player.ammo = 0;
    sim.player.reserves.breacher_12g = 0;
    sim.reloadOrThrowMag();
    expect(sim.projectiles.some((p) => p.kind === 'mag')).toBe(true);
    // One carried firearm: no silent fallback to the 9MM.
    expect(sim.player.weaponId).toBe('breacher_12g');
  });

  it('builds Kinetic Flow from Gun-Fu moves, unlocks HOT/OVERDRIVE tiers, and decays when idle', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    expect(sim.player.flow).toBe(0);
    expect(sim.getFlowTier()).toBe('COLD');
    const coldInterval = sim.getEffectiveFireInterval();

    sim.addFlow(45);
    expect(sim.getFlowTier()).toBe('HOT');

    sim.addFlow(45);
    expect(sim.getFlowTier()).toBe('OVERDRIVE');
    expect(sim.getEffectiveFireInterval()).toBeLessThan(coldInterval);

    sim.player.flowDecayDelay = 0;
    sim.update(0.05);
    expect(sim.player.flow).toBeLessThan(90);
  });

  it('applies directional armor/flank crits on Bruisers and detonates Volatiles on wall-slam', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];

    sim.spawnEnemy('bruiser', { x: 0, z: 0 });
    const bruiser = sim.enemies[0];
    bruiser.facingAngle = 0;
    bruiser.staggerTimer = 0;

    const hp1 = bruiser.hp;
    sim.damageEnemy(bruiser, 40, false, { x: 5, z: 0 });
    expect(hp1 - bruiser.hp).toBe(10);

    const hp2 = bruiser.hp;
    sim.damageEnemy(bruiser, 40, false, { x: -5, z: 0 });
    expect(hp2 - bruiser.hp).toBe(60);

    sim.enemies = [];
    sim.consumeEvents();
    sim.spawnEnemy('volatile', { x: ARENA_HALF - 0.5, z: 0 });
    const vol = sim.enemies[0];
    vol.vx = 15;
    vol.vz = 0;

    sim.update(0.05);
    expect(sim.enemies.length).toBe(0);
    expect(sim.consumeEvents().some((e) => e.type === 'explosion')).toBe(true);
  });

  it('buffers Slide and CQC inputs for 130ms and fires immediately when cooldown clears', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.slideCooldown = 0.08;

    expect(sim.triggerSlide()).toBe(false);
    sim.update(0.05);
    sim.update(0.05);
    expect(sim.player.slideTimer).toBeGreaterThan(0);
  });
});

describe('Weapons & Scheduled Fire Clock', () => {
  it('computes valid TTK table and linear range falloff for all 3 weapons', () => {
    const table = computeTtkTable([36, 95, 220]);
    expect(table.length).toBe(WEAPONS.length * 3);
    for (const row of table) {
      expect(row.shots).toBeGreaterThanOrEqual(1);
      expect(row.ttkSec).toBeGreaterThanOrEqual(0);
    }

    const breacher = getWeaponById('breacher_12g');
    expect(computeDamageAtRange(breacher, 2)).toBe(breacher.damage);
    expect(computeDamageAtRange(breacher, 20)).toBeLessThan(breacher.damage);
  });

  it('maintains FPS-independent fire rate at 30, 60, and 144 FPS over 10s of full-auto', () => {
    const counts = [];
    for (const fps of [30, 60, 144]) {
      const sim = new GunFuSimulation();
      sim.startRun();
      sim.selectWeapon('pdw_9');
      sim.enemies = [];
      sim.setFiringHeld(true);

      let shots = 0;
      const dt = 1 / fps;
      const steps = fps * 10;
      for (let i = 0; i < steps; i += 1) {
        sim.player.ammo = sim.player.maxAmmo;
        sim.update(dt);
        for (const ev of sim.consumeEvents()) {
          if (ev.type === 'shot') shots += 1;
        }
      }
      counts.push(shots);
    }

    const expected = Math.round(10 * getWeaponById('pdw_9').fireRate);
    for (const shots of counts) {
      expect(Math.abs(shots - expected)).toBeLessThanOrEqual(1);
    }
  });

  it('switches weapons cleanly and fires multi-pellet 12G Breacher spreads', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    const w = sim.selectWeapon('breacher_12g');
    expect(w.id).toBe('breacher_12g');
    expect(sim.player.maxAmmo).toBe(5);
    expect(sim.firePrimary()).toBe(true);

    const bullets = sim.projectiles.filter((p) => p.kind === 'bullet');
    expect(bullets.length).toBe(5);
  });
});

describe('Choreography Circuit Chain & Act Banner Events', () => {
  it('emits circuitChain event when equipped nodes execute and actBanner on Act transitions', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.altObjective = false;
    const startEvents = sim.consumeEvents();
    expect(startEvents.some((e) => e.type === 'actBanner' && e.act === 1)).toBe(true);

    sim.equippedNodes.push({
      id: 'test_node',
      tag: 'MOBILITY',
      title: 'SLIDE SPRINTER I',
      triggerId: 'ON_SLIDE',
      emitsEvent: null,
      icdMs: 10,
    });

    sim.triggerSlide();
    const slideEvents = sim.consumeEvents();
    const chain = slideEvents.find((e) => e.type === 'circuitChain');
    expect(chain).toBeDefined();
    expect(chain.nodes[0].id).toBe('test_node');

    sim.enemies = [];
    for (const fuse of sim.fuses) {
      sim.player.x = fuse.x;
      sim.player.z = fuse.z;
      sim.updateActProgression(0.05);
      if (sim.state === 'LEVEL_UP') sim.pickNode(0);
    }
    const act2Events = sim.consumeEvents();
    expect(act2Events.some((e) => e.type === 'actBanner' && e.act === 2)).toBe(true);
  });
});

describe('Isometric Sprite Facing', () => {
  it('maps world facing angles to the 4-frame SE, SW, NW, NE sheet order', () => {
    expect(frameIndexForAngle(0)).toBe(0);
    expect(frameIndexForAngle(Math.PI / 2)).toBe(1);
    expect(frameIndexForAngle(Math.PI)).toBe(2);
    expect(frameIndexForAngle(-Math.PI / 2)).toBe(3);
  });

  it('wraps angles, including full turns and negatives, to a valid frame', () => {
    expect(frameIndexForAngle(2 * Math.PI)).toBe(0);
    expect(frameIndexForAngle(-2 * Math.PI)).toBe(0);
    expect(frameIndexForAngle(Math.PI / 4 - 0.1)).toBe(0);
    expect(frameIndexForAngle(Math.PI / 4 + 0.2)).toBe(1);
  });

  it('supports 8-direction sheets with the same quadrant-first ordering', () => {
    expect(frameIndexForAngle(0, 8)).toBe(0);
    expect(frameIndexForAngle(Math.PI / 4, 8)).toBe(1);
    expect(frameIndexForAngle((3 * Math.PI) / 2, 8)).toBe(6);
  });
});

describe('Seeded RNG, Reproducibility & Circuit Strictness', () => {
  it('produces identical streams for identical seeds, in [0, 1), and hashes string seeds stably', () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 100 }, () => a());
    const seqB = Array.from({ length: 100 }, () => b());
    expect(seqA).toEqual(seqB);
    expect(seqA.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(createRng(43)()).not.toBe(seqA[0]);
    expect(createRng('daily-2026').seed).toBe(createRng('daily-2026').seed);
    expect(createRng('daily-2026').seed).not.toBe(createRng('daily-2027').seed);
  });

  it('replays a scripted simulation byte-identically under the same seed and diverges under another', () => {
    const round2 = (v) => Math.round(v * 100) / 100;
    function scriptedRun(seed) {
      const sim = new GunFuSimulation({ seed });
      sim.startRun();
      sim.selectWeapon('pdw_9');
      sim.setFiringHeld(true);
      let shots = 0;
      let hits = 0;
      for (let i = 0; i < 600; i += 1) {
        sim.setCursor(Math.sin(i * 0.05) * 10, Math.cos(i * 0.037) * 10);
        sim.setKeys({ w: i % 120 < 60, s: false, a: i % 240 < 120, d: i % 240 >= 120 });
        if (sim.state === 'LEVEL_UP') sim.pickNode(0);
        sim.update(1 / 60);
        for (const ev of sim.consumeEvents()) {
          if (ev.type === 'shot') shots += 1;
          else if (ev.type === 'hitConfirm') hits += 1;
        }
      }
      return {
        elapsed: round2(sim.elapsed),
        state: sim.state,
        kills: sim.kills,
        shots,
        hits,
        player: {
          hp: Math.round(sim.player.hp),
          ammo: sim.player.ammo,
          x: round2(sim.player.x),
          z: round2(sim.player.z),
        },
        enemies: sim.enemies.map((e) => [e.type, round2(e.x), round2(e.z), e.hp]).sort(),
        projectiles: sim.projectiles.map((p) => [round2(p.x), round2(p.z), p.damage]),
      };
    }

    expect(scriptedRun(1234)).toEqual(scriptedRun(1234));
    expect(scriptedRun(1234)).not.toEqual(scriptedRun(999));
  });

  it('rerolls a completely disjoint draft (zero-repeat signatures) and charges HP only on success', () => {
    const sim = new GunFuSimulation({ seed: 7 });
    sim.startRun();
    sim.triggerLevelUp();
    expect(sim.state).toBe('LEVEL_UP');

    const before = sim.pendingDraft.map((n) => n.id);
    expect(before.length).toBe(3);
    const hpBefore = sim.player.hp;

    expect(sim.rerollDraft()).toBe(true);
    expect(sim.player.hp).toBe(hpBefore - 15);
    const after = sim.pendingDraft.map((n) => n.id);
    expect(after.filter((id) => before.includes(id))).toEqual([]);
    expect(new Set(after).size).toBe(after.length);
  });

  it('gates immediate re-dispatch with per-node ICD so chains cannot rerun endlessly', () => {
    const nodes = [
      { id: 'a', triggerId: 'ON_SLIDE', emitsEvent: 'ON_KILL', icdMs: 150, lastFiredAtMs: -9999 },
      { id: 'b', triggerId: 'ON_KILL', emitsEvent: 'ON_SLIDE', icdMs: 150, lastFiredAtMs: -9999 },
    ];
    expect(dispatchCircuitEvent('ON_SLIDE', nodes, {}, 1000).length).toBe(2);
    expect(dispatchCircuitEvent('ON_SLIDE', nodes, {}, 1000)).toEqual([]);
    expect(dispatchCircuitEvent('ON_SLIDE', nodes, {}, 1200).length).toBe(2);
  });
});

describe('Expansion Systems: Explosions, Endless, Lures, New Enemies, Rifle', () => {
  it('chains drum detonations and Volatile blasts through applyExplosion, and ignites oil into fire zones', () => {
    const sim = new GunFuSimulation({ seed: 5 });
    sim.startRun();
    sim.enemies = [];
    const [d1, d2, d3] = sim.fuelDrums;
    const slick = sim.oilSlicks[0];
    d1.x = slick.x + 2;
    d1.z = slick.z;
    d2.x = d1.x + 2.5;
    d2.z = d1.z;

    sim.detonateDrum(d1);
    expect(d1.alive).toBe(false);
    expect(d2.alive).toBe(false);
    expect(sim.fireZones.length).toBeGreaterThan(0);

    sim.enemies = [];
    sim.spawnEnemy('walker', { x: slick.x, z: slick.z });
    const walker = sim.enemies[0];
    const hpBefore = walker.hp;
    sim.updateFireZones(0.8);
    expect(walker.hp).toBeLessThan(hpBefore);

    sim.enemies = [];
    sim.fireZones = [];
    d3.x = 0;
    d3.z = 0;
    d3.alive = true;
    d3.hp = d3.maxHp;
    sim.spawnEnemy('volatile', { x: 1, z: 0 });
    const vol = sim.enemies[0];
    sim.damageEnemy(vol, vol.hp + 999, true);
    expect(d3.alive).toBe(false);
  });

  it('continues into endless holdout from victory and loops the rooftop timer instead of ending', () => {
    const sim = new GunFuSimulation({ seed: 3 });
    sim.startRun();
    sim.altObjective = false;
    sim.startRooftopAct();
    sim.rooftopTimer = 0.01;
    sim.updateActProgression(0.05);
    expect(sim.state).toBe('VICTORY');

    expect(sim.continueEndless()).toBe(true);
    expect(sim.endless).toBe(true);
    expect(sim.state).toBe('PLAYING');

    sim.rooftopTimer = 0.01;
    sim.updateActProgression(0.05);
    expect(sim.state).toBe('PLAYING');
    expect(sim.rooftopTimer).toBeGreaterThan(30);
  });

  it('throws the molotov to the aimed point and leaves a burning pool', () => {
    const sim = new GunFuSimulation({ seed: 11 });
    sim.startRun();
    sim.enemies = [];
    sim.spawnTimer = 999;
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.aimAngle = 0;
    sim.cursor = { x: 10, z: 0 };

    expect(sim.throwBottle()).toBe(true);
    expect(sim.player.bottles).toBe(2);

    let bottlePos = null;
    for (let i = 0; i < 90 && !bottlePos; i += 1) {
      sim.updateProjectiles(1 / 60);
      for (const ev of sim.consumeEvents()) {
        if (ev.type === 'bottleLand') bottlePos = ev;
      }
    }

    expect(bottlePos).not.toBeNull();
    // Lands at the aimed distance (~10), not at a fixed max range.
    expect(bottlePos.x).toBeGreaterThan(9);
    expect(bottlePos.x).toBeLessThan(11);
    const zone = sim.fireZones.find((f) => f.source === 'molotov');
    expect(zone).toBeDefined();
    expect(Math.hypot(zone.x - bottlePos.x, zone.z - bottlePos.z)).toBeLessThan(0.5);
  });

  it('molotov fire damages enemies inside the pool', () => {
    const sim = new GunFuSimulation({ seed: 8 });
    sim.startRun();
    sim.enemies = [];
    sim.spawnTimer = 999;
    sim.player.x = 20;
    sim.player.z = 0;
    sim.landBottle(0, 0);
    sim.spawnEnemy('walker', { x: 0, z: 0 });
    const walker = sim.enemies[0];
    const hpBefore = walker.hp;

    sim.updateFireZones(0.3);
    expect(walker.hp).toBeLessThan(hpBefore);
  });

  it('molotov ignites an oil slick it shatters on', () => {
    const sim = new GunFuSimulation({ seed: 12 });
    sim.startRun();
    sim.enemies = [];
    sim.spawnTimer = 999;
    sim.oilSlicks = [{ id: 'test_oil', x: 0, z: 0, radius: 2 }];
    sim.player.x = 20;
    sim.player.z = 0;

    sim.landBottle(0.5, 0);
    expect(sim.fireZones.some((f) => f.slickId === 'test_oil')).toBe(true);
    expect(sim.fireZones.some((f) => f.source === 'molotov')).toBe(true);
  });

  it('auto-fire molotov aims at the nearest enemy and lands near them', () => {
    const sim = new GunFuSimulation({ seed: 13, autoShoot: true });
    sim.startRun();
    sim.enemies = [];
    sim.spawnTimer = 999;
    sim.player.x = 0;
    sim.player.z = 0;
    sim.spawnEnemy('walker', { x: 10, z: 0 });
    sim.updateAim();
    expect(sim.player.autoTargetId).not.toBeNull();

    expect(sim.throwBottle()).toBe(true);
    let bottlePos = null;
    for (let i = 0; i < 90 && !bottlePos; i += 1) {
      sim.updateProjectiles(1 / 60);
      for (const ev of sim.consumeEvents()) {
        if (ev.type === 'bottleLand') bottlePos = ev;
      }
    }
    expect(bottlePos).not.toBeNull();
    expect(Math.hypot(bottlePos.x - 10, bottlePos.z)).toBeLessThan(1.5);
  });

  it('auto-aim skips enemies hidden behind solid cover', () => {
    const sim = new GunFuSimulation({ seed: 14, autoShoot: true });
    sim.startRun();
    sim.enemies = [];
    sim.spawnTimer = 999;
    sim.player.x = 0;
    sim.player.z = 0;
    sim.obstacles = [{ id: 'test_wall', kind: 'building', x: 4, z: 0, w: 2, d: 2, h: 4 }];
    sim.spawnEnemy('walker', { x: 8, z: 0 });
    expect(sim.findAutoAimTarget(16)).toBeNull();

    sim.spawnEnemy('walker', { x: 0, z: 8 });
    const visible = sim.enemies[1];
    expect(sim.findAutoAimTarget(16)).toBe(visible);
  });

  it('screams after a telegraph and stuns/damages the player at close range', () => {
    const sim = new GunFuSimulation({ seed: 21 });
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('screamer', { x: 6, z: 0 });

    let sawScreech = false;
    for (let i = 0; i < 300 && !sawScreech; i += 1) {
      sim.update(1 / 30);
      sawScreech = sim.consumeEvents().some((e) => e.type === 'screech');
    }
    expect(sawScreech).toBe(true);
    expect(sim.player.stunTimer).toBeGreaterThan(0);
    expect(sim.player.hp).toBeLessThan(100);
  });

  it('slides straight through crawlers without staggering them', () => {
    const sim = new GunFuSimulation({ seed: 4 });
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('crawler', { x: 2, z: 0 });
    const crawler = sim.enemies[0];

    sim.player.slideTimer = 0.18;
    sim.player.slideDirX = 1;
    sim.player.slideDirZ = 0;
    sim.updatePlayerMovement(0.05);

    expect(sim.player.x).toBeCloseTo(0.05 * SLIDE_SPEED, 6);
    expect(crawler.staggerTimer).toBe(0);
  });

  it('spawn director produces screamers and crawlers at wave 4', () => {
    const sim = new GunFuSimulation({ seed: 99 });
    sim.startRun();
    sim.wave = 4;
    const types = new Set();
    for (let i = 0; i < 300; i += 1) {
      sim.enemies = [];
      sim.spawnTimer = 0;
      sim.updateSpawning(0.01);
      if (sim.enemies[0]) types.add(sim.enemies[0].type);
    }
    expect(types.has('screamer')).toBe(true);
    expect(types.has('crawler')).toBe(true);
  });

  it('308 DMR fires fast piercing rounds from a finite reserve', () => {
    const sim = new GunFuSimulation({ seed: 2 });
    sim.startRun();
    const weapon = sim.selectWeapon('rifle_308');
    expect(weapon.name).toBe('308 DMR');
    expect(sim.player.maxAmmo).toBe(8);
    expect(sim.player.reserves.rifle_308).toBe(32);

    expect(sim.firePrimary()).toBe(true);
    const bullet = sim.projectiles.find((p) => p.kind === 'bullet');
    expect(bullet).toBeDefined();
    expect(bullet.penetration).toBe(3);
    expect(Math.hypot(bullet.vx, bullet.vz)).toBeCloseTo(44, 1);
  });
});

describe('Modes, Seeded Layout & Meta Progression', () => {
  it('survival mode stays on the street with no fuse/lift progression', () => {
    const sim = new GunFuSimulation();
    sim.startRun(42, 'survival');
    expect(sim.mode).toBe('survival');
    expect(sim.endless).toBe(true);
    expect(sim.getPrimaryObjectiveTarget()).toBeNull();

    sim.enemies = [];
    const fuse = sim.fuses[0];
    sim.player.x = fuse.x;
    sim.player.z = fuse.z;
    sim.updateActProgression(0.05);
    expect(sim.act).toBe(1);
    expect(sim.fusesCollected).toBe(0);

    for (let i = 0; i < 120; i += 1) sim.update(1 / 60);
    expect(sim.state).toBe('PLAYING');
    expect(sim.getRunScore()).toBeGreaterThan(0);
  });

  it('generates identical layouts for identical seeds and different layouts for different seeds', () => {
    const layoutOf = (seed) => {
      const sim = new GunFuSimulation();
      sim.startRun(seed);
      return {
        obstacles: sim.obstacles,
        oilSlicks: sim.oilSlicks,
        fuses: sim.fuses,
        drums: sim.fuelDrums.map((d) => ({ id: d.id, x: d.x, z: d.z })),
      };
    };
    expect(layoutOf(777)).toEqual(layoutOf(777));
    expect(layoutOf(777).fuses).not.toEqual(layoutOf(778).fuses);
  });

  it('keeps every generated layout point inside the arena and out of obstacles', () => {
    const sim = new GunFuSimulation();
    sim.startRun(2024);
    const violations = [];
    const check = (label, x, z, pad) => {
      if (Math.abs(x) > sim.arenaHalf - 2 || Math.abs(z) > sim.arenaHalf - 2) {
        violations.push(`${label} outside arena`);
      }
      for (const o of sim.obstacles) {
        if (Math.abs(x - o.x) <= o.w / 2 + pad && Math.abs(z - o.z) <= o.d / 2 + pad) {
          violations.push(`${label} inside ${o.id}`);
        }
      }
    };
    for (const f of sim.fuses) check(f.id, f.x, f.z, 1);
    for (const s of sim.oilSlicks) check(s.id, s.x, s.z, 1.2);
    for (const d of sim.fuelDrums) check(d.id, d.x, d.z, 1);
    expect(violations).toEqual([]);
  });

  it('applies permanent meta upgrades to player stats at run start and after drafting', () => {
    const sim = new GunFuSimulation({ seed: 1, meta: { hp: 2, speed: 2, damage: 2 } });
    sim.startRun();
    expect(sim.player.maxHp).toBe(120);
    expect(sim.player.hp).toBe(120);
    expect(sim.stats.speed).toBeCloseTo(BASE_PLAYER_SPEED * 1.06, 6);
    expect(sim.stats.bulletDamageMult).toBeCloseTo(1.1, 6);

    sim.triggerLevelUp();
    expect(sim.state).toBe('LEVEL_UP');
    sim.pickNode(0);
    expect(sim.player.maxHp).toBeGreaterThanOrEqual(120);
    expect(sim.stats.bulletDamageMult).toBeGreaterThanOrEqual(1.1);
  });
});

describe('Choreography Rating (style ranks & Witch Time)', () => {
  it('applies diminishing returns to repeated move IDs and full value to fresh ones', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.flow = 0;

    expect(sim.awardStyle('wall_slam', 20)).toBeCloseTo(22, 6); // 20 * 1.0 + fresh bonus
    expect(sim.awardStyle('wall_slam', 20)).toBeCloseTo(12, 6); // 20 * 0.6
    expect(sim.awardStyle('wall_slam', 20)).toBeCloseTo(6, 6); // 20 * 0.3
    expect(sim.awardStyle('domino', 15)).toBeCloseTo(17, 6); // different move: fresh again
  });

  it('resets a move repeat count after the variety window expires', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.awardStyle('wall_slam', 20);
    sim.elapsed += VARIETY_WINDOW_SEC + 0.1;
    expect(sim.awardStyle('wall_slam', 20)).toBeCloseTo(22, 6);
  });

  it('maps FLOW onto a monotonic rank ladder with HOT/OVERDRIVE aliases', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    const ids = [0, 20, 40, 60, 80, 95].map((flow) => {
      sim.player.flow = flow;
      return sim.getRank().id;
    });
    expect(ids).toEqual(['SHAKEN', 'STEADY', 'SHARP', 'LOCKED', 'RELENTLESS', 'UNBROKEN']);

    sim.player.flow = 39;
    expect(sim.getFlowTier()).toBe('COLD');
    sim.player.flow = 40;
    expect(sim.getFlowTier()).toBe('HOT');
    sim.player.flow = 80;
    expect(sim.getFlowTier()).toBe('OVERDRIVE');

    for (let i = 1; i < STYLE_RANKS.length; i += 1) {
      expect(STYLE_RANKS[i].mult).toBeGreaterThan(STYLE_RANKS[i - 1].mult);
    }
    expect(rankForFlow(1000).id).toBe('UNBROKEN');
    expect(repeatScaleFor(99)).toBe(0);
  });

  it('drops FLOW by 25 and wipes the variety window when the player is damaged', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.flow = 0;
    sim.awardStyle('domino', 15);
    sim.awardStyle('domino', 15);
    const before = sim.player.flow;

    sim.damagePlayer(10);
    expect(sim.player.flow).toBeCloseTo(Math.max(0, before - 25), 6);
    expect(sim.player.styleMoves).toEqual({});
  });

  it('banks flat kill score regardless of rank', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.styleScore = 0;
    sim.player.flow = 0;
    sim.onEnemyKilled();
    sim.player.flow = 95;
    sim.onEnemyKilled();
    expect(sim.styleScore).toBe(20);
  });

  it('triggers Witch Time on a slide during a telegraphed attack and slows enemy clocks', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('lunger', { x: 3, z: 0 });
    const lunger = sim.enemies[0];
    lunger.telegraphTimer = 0.1;

    expect(sim.triggerSlide()).toBe(true);
    expect(sim.witchTimeTimer).toBeGreaterThan(0);
    expect(sim.witchTimeCooldown).toBeGreaterThan(0);
    expect(sim.player.flow).toBeGreaterThan(0);

    const teleBefore = lunger.telegraphTimer;
    sim.update(0.05);
    expect(teleBefore - lunger.telegraphTimer).toBeCloseTo(0.05 * 0.35, 6);
    expect(sim.tryWitchTime()).toBe(false); // cooldown gate
  });
});

describe('Style Triggers & Notoriety', () => {
  it('fires ON_RANK_UP circuit nodes when crossing a rank threshold', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.flow = 0;
    const node = { id: 'rank_node', triggerId: 'ON_RANK_UP', emitsEvent: null, icdMs: 0, lastFiredAtMs: -9999 };
    sim.equippedNodes.push(node);

    sim.awardStyle('wall_slam', 20);
    expect(sim.getRank().id).toBe('STEADY');
    expect(node.lastFiredAtMs).toBeGreaterThanOrEqual(0);
  });

  it('fires ON_FINISHER when executing a point-blank finisher', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: 1.2, z: 0 });
    const z = sim.enemies[0];
    z.staggerTimer = 1.0;
    z.hp = 10;
    const node = { id: 'fin_node', triggerId: 'ON_FINISHER', emitsEvent: null, icdMs: 0, lastFiredAtMs: -9999 };
    sim.equippedNodes.push(node);

    expect(sim.startCqcOrGrab()).toBe('finisher');
    expect(node.lastFiredAtMs).toBeGreaterThanOrEqual(0);
  });

  it('applies Notoriety: faster spawns and a per-wave elite at LEGEND', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.player.flow = 95; // ICON
    sim.spawnTimer = 0;
    sim.updateSpawning(0.01);

    const elites = sim.enemies.filter((e) => e.type === 'bruiser' || e.type === 'volatile');
    expect(elites.length).toBe(2); // bruiser + volatile at ICON
    const fastInterval = sim.spawnTimer;
    sim.player.flow = 0;
    expect(fastInterval).toBeLessThan(sim.enemySystem.getSpawnInterval());
    sim.player.flow = 95;

    sim.spawnTimer = 0;
    sim.updateSpawning(0.01);
    expect(sim.enemies.filter((e) => e.type === 'bruiser').length).toBe(1); // once per wave
  });
});

describe('Combo Kit: Parry, Improvised Weapons, Banking & Verb Wheel', () => {
  it('perfect-parries a telegraphed lunge, staggering it and opening a counter window', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('lunger', { x: 2, z: 0 });
    const lunger = sim.enemies[0];
    lunger.telegraphTimer = 0.1;

    expect(sim.startCqcOrGrab()).toBe('parry_perfect');
    expect(lunger.telegraphTimer).toBe(0);
    expect(lunger.staggerTimer).toBeGreaterThanOrEqual(1.2);
    expect(sim.player.counterTimer).toBeGreaterThan(0);
  });

  it('swings improvised weapons, awards style, and breaks after durability', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: 1.5, z: 0 });
    const walker = sim.enemies[0];
    const hpBefore = walker.hp;
    sim.player.meleeWeapon = { propId: 'chair', durability: 1 };

    expect(sim.firePrimary()).toBe(true);
    expect(walker.hp).toBeLessThan(hpBefore);
    expect(sim.player.meleeWeapon).toBeNull();
    expect(sim.player.flow).toBeGreaterThan(0);
  });

  it('picks up improvised weapons from the street', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    const item = sim.pickups.find((i) => i.kind === 'melee');
    expect(item).toBeDefined();
    sim.player.x = item.x;
    sim.player.z = item.z;
    sim.updatePickups(0.016);
    expect(sim.player.meleeWeapon).not.toBeNull();
  });

  it('banks the run at the lift instead of pushing to the rooftop', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.altObjective = false;
    sim.enemies = [];
    for (const fuse of sim.fuses) {
      sim.player.x = fuse.x;
      sim.player.z = fuse.z;
      sim.updateActProgression(0.05);
      if (sim.state === 'LEVEL_UP') sim.pickNode(0);
    }
    sim.player.x = 0;
    sim.player.z = 0;
    sim.updateActProgression(0.05);
    expect(sim.state).toBe('EXTRACTION');

    expect(sim.bankExtraction()).toBe(true);
    expect(sim.state).toBe('VICTORY');
    expect(sim.act).toBe(2);
  });

  it('reports verb freshness for the HUD wheel', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    expect(sim.getStyleVerbStates(['wall_slam'])[0].state).toBe('fresh');
    sim.awardStyle('wall_slam', 20);
    expect(sim.getStyleVerbStates(['wall_slam'])[0].state).toBe('used');
    sim.awardStyle('wall_slam', 20);
    expect(sim.getStyleVerbStates(['wall_slam'])[0].state).toBe('spent');
  });
});

describe('Endless Sector Loop', () => {
  it('slides the horde with the player and swaps to the next sector on an edge cross', () => {
    const sim = new GunFuSimulation({ seed: 31 });
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: 30, z: 0 });
    const walker = sim.enemies[0];
    const layoutBefore = sim.obstacles;

    sim.player.x = sim.arenaHalf - 0.6;
    expect(sim.updateRoomLoop()).toBe(true);
    expect(sim.roomIndex).toBe(1); // one step east in the 3x2 ring
    expect(walker.x).toBeCloseTo(30 - 2 * sim.arenaHalf, 6);
    expect(sim.player.x).toBeGreaterThan(-sim.arenaHalf);
    expect(sim.player.x).toBeLessThan(-sim.arenaHalf + 4);
    expect(sim.obstacles).not.toBe(layoutBefore);
    expect(sim.roomCooldown).toBeGreaterThan(0);
    expect(sim.updateRoomLoop()).toBe(false); // cooldown gate
  });

  it('cycles the 6 sectors and returns to the starting block after 3 steps east', () => {
    const sim = new GunFuSimulation({ seed: 5 });
    sim.startRun();
    expect(sim.streetRooms.length).toBe(6);
    const seen = new Set([sim.roomIndex]);
    for (let i = 0; i < 3; i += 1) {
      sim.player.x = sim.arenaHalf - 0.6;
      sim.player.z = 0;
      sim.roomCooldown = 0;
      sim.updateRoomLoop();
      seen.add(sim.roomIndex);
    }
    expect(seen.size).toBe(3); // 3 columns
    expect(sim.roomIndex).toBe(0); // back to the start
    expect(sim.streetRooms[0].obstacles).not.toEqual(sim.streetRooms[1].obstacles);
  });

  it('does not loop sectors on the rooftop holdout', () => {
    const sim = new GunFuSimulation({ seed: 2 });
    sim.startRun();
    sim.startRooftopAct();
    sim.player.x = sim.arenaHalf - 0.5;
    expect(sim.updateRoomLoop()).toBe(false);
  });
});

describe('Survival Realism: Cooldowns & Grabs', () => {
  it('gates committed actions by cooldowns instead of a stamina meter', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    expect(sim.player.stamina).toBeUndefined();
    expect(sim.triggerSlide()).toBe(true);
    expect(sim.player.slideCooldown).toBeGreaterThan(0);

    sim.player.slideTimer = 0;
    expect(sim.triggerSlide()).toBe(false);
    sim.player.slideCooldown = 0;
    expect(sim.triggerSlide()).toBe(true);
  });

  it('latches a zombie grab on contact and breaks free with CQC', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: sim.player.x + 0.2, z: sim.player.z });
    const walker = sim.enemies[0];

    sim.update(0.016);
    expect(sim.player.grabbedBy).toBe(walker.id);
    expect(sim.player.grabTimer).toBeGreaterThan(0);

    expect(sim.startCqcOrGrab()).toBe('break');
    expect(sim.player.grabbedBy).toBeNull();
    expect(sim.player.invulnTimer).toBeGreaterThan(0);
  });

  it('cancels shove recovery into a slide and slide into a shove', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.fuelDrums.forEach((d) => { d.alive = false; });

    expect(sim.triggerCqcShove()).toBe(true);
    sim.player.slideCooldown = 1.0; // pretend slide is cooling down
    const flowBefore = sim.player.flow;
    expect(sim.triggerSlide()).toBe(true); // cancel bypasses the cooldown
    expect(sim.player.flow).toBeGreaterThan(flowBefore); // cancel_chain award
    expect(sim.player.cancelVerb).toBe('cqc'); // slide opens the CQC cancel

    sim.player.cqcCooldown = 0.5;
    expect(sim.triggerCqcShove()).toBe(true); // slide opened the CQC cancel
  });

  it('does not bypass cooldowns without an active cancel window', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.player.slideCooldown = 1.0;
    expect(sim.triggerSlide()).toBe(false); // buffered, not executed
  });

  it('volatiles telegraph and spit acid projectiles at the player', () => {
    const sim = new GunFuSimulation({ seed: 6 });
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('volatile', { x: 6, z: 0 });
    const vol = sim.enemies[0];
    vol.spitCooldown = 0;

    let sawTelegraph = false;
    let sawAcid = false;
    for (let i = 0; i < 60 && !sawAcid; i += 1) {
      sim.update(0.05);
      sawTelegraph = sawTelegraph || vol.spitTimer > 0;
      sawAcid = sim.projectiles.some((pr) => pr.kind === 'acid');
    }
    expect(sawTelegraph).toBe(true);
    expect(sawAcid).toBe(true);
  });
});

describe('Adaptive Music', () => {
  it('escalates intensity for bosses, grabs and low HP', () => {
    expect(musicIntensityFor({})).toBe(0);
    expect(musicIntensityFor({ rankMin: 40 })).toBe(1);
    expect(musicIntensityFor({ nearestEnemyDist: 10 })).toBe(2);
    expect(musicIntensityFor({ bossActive: true })).toBe(3);
    expect(musicIntensityFor({ grabbed: true })).toBe(3);
    expect(musicIntensityFor({ hpRatio: 0.2 })).toBe(3);
  });

  it('unlocks layers monotonically with intensity', () => {
    expect(musicLayersFor(0).pad).toBe(false);
    expect(musicLayersFor(1).pad).toBe(true);
    expect(musicLayersFor(2).drums).toBe(true);
    expect(musicLayersFor(2).stabs).toBe(false);
    expect(musicLayersFor(3).stabs).toBe(true);
    expect(musicLayersFor(3).doubleHats).toBe(true);
  });

  it('pans world sounds by isometric screen offset and fades with distance', () => {
    expect(panForOffset(0, 0)).toBe(0);
    expect(panForOffset(10, 0)).toBeGreaterThan(0);
    expect(panForOffset(0, 10)).toBeLessThan(0);
    expect(Math.abs(panForOffset(100, -100))).toBeLessThanOrEqual(0.9);

    expect(proximityVolume(0)).toBeGreaterThan(0);
    expect(proximityVolume(4)).toBeGreaterThan(proximityVolume(12));
    expect(proximityVolume(18)).toBe(0);
    expect(proximityVolume(40)).toBe(0);
  });
});

describe('Gamepad Mapping', () => {
  const makePad = (axes = [], pressed = []) => ({
    axes,
    buttons: Array.from({ length: 16 }, (_, i) => ({
      pressed: pressed.includes(i),
      value: pressed.includes(i) ? 1 : 0,
    })),
  });

  it('applies a deadzone to both sticks', () => {
    const pad = makePad([0.1, -0.5, 0.9, 0]);
    const st = readGamepad(pad, GAMEPAD_DEADZONE);
    expect(st.moveX).toBe(0); // inside deadzone
    expect(st.moveZ).toBeLessThan(0);
    expect(st.aimX).toBeGreaterThan(0.5);
    expect(st.aimZ).toBe(0);
    expect(readGamepad(null)).toBeNull();
  });

  it('maps the left stick to WASD keys', () => {
    expect(gamepadToKeys({ moveX: 0, moveZ: -1 })).toEqual({ w: true, s: false, a: false, d: false });
    expect(gamepadToKeys({ moveX: -1, moveZ: 0 })).toEqual({ w: false, s: false, a: true, d: false });
    expect(gamepadToKeys({ moveX: 0, moveZ: 0 })).toEqual({ w: false, s: false, a: false, d: false });
  });

  it('reads named buttons and the right trigger', () => {
    const pad = makePad([], [0, 2, 7, 9]);
    const st = readGamepad(pad);
    expect(st.fire).toBe(true);
    expect(st.buttons.slide).toBe(true);
    expect(st.buttons.reload).toBe(true);
    expect(st.buttons.pause).toBe(true);
    expect(st.buttons.cqc).toBe(false);
  });
});

describe('Content & Run Modifiers', () => {
  it('fires the .357 Magnum from its own reserve', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    const w = sim.selectWeapon('revolver_357');
    expect(w.magSize).toBe(6);
    expect(sim.player.reserves.revolver_357).toBe(18);
    expect(sim.firePrimary()).toBe(true);
    const bullet = sim.projectiles.find((p) => p.kind === 'bullet');
    expect(bullet.penetration).toBeGreaterThanOrEqual(2);
  });

  it('heals from medkit pickups', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.hp = 40;
    sim.pickups.push({
      id: sim.nextId++,
      x: sim.player.x,
      z: sim.player.z,
      value: 25,
      kind: 'medkit',
    });
    sim.updatePickups(0.016);
    expect(sim.player.hp).toBe(65);
  });

  it('spawns faster in hot-zone sectors', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.roomIndex = 1;
    const calm = sim.enemySystem.getSpawnInterval();
    sim.roomIndex = 2;
    expect(sim.isHotZone()).toBe(true);
    expect(sim.enemySystem.getSpawnInterval()).toBeLessThan(calm);
  });

  it('raises run score under MENACE threat', () => {
    const normal = new GunFuSimulation();
    normal.startRun();
    normal.styleScore = 100;
    normal.elapsed = 0;
    normal.wave = 1;

    const menace = new GunFuSimulation({ threat: 'menace' });
    menace.startRun();
    menace.styleScore = 100;
    menace.elapsed = 0;
    menace.wave = 1;

    expect(menace.getRunScore()).toBe(Math.round(normal.getRunScore() * 1.5));
  });

  it('spends composure for a focus burst that slows enemies', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.flow = 60; // SHARP
    expect(sim.triggerFocus()).toBe(true);
    expect(sim.player.flow).toBe(10);
    expect(sim.focusTimer).toBeGreaterThan(0);
    expect(sim.triggerFocus()).toBe(false); // already active / not enough composure

    sim.enemies = [];
    sim.spawnEnemy('lunger', { x: 3, z: 0 });
    const lunger = sim.enemies[0];
    lunger.telegraphTimer = 0.1;
    const before = lunger.telegraphTimer;
    sim.update(0.05);
    expect(before - lunger.telegraphTimer).toBeCloseTo(0.05 * 0.4, 6);
  });
});

describe('Save & Resume', () => {
  it('round-trips a live run including RNG state and Set fields', () => {
    const sim = new GunFuSimulation({ seed: 77 });
    sim.startRun();
    sim.setKeys({ w: true });
    for (let i = 0; i < 60; i += 1) sim.update(1 / 60);
    sim.spawnEnemy('walker', { x: 3, z: 1 });
    sim.projectiles.push({
      id: sim.nextId++,
      kind: 'bullet',
      x: 1,
      z: 1,
      originX: 0,
      originZ: 0,
      vx: 1,
      vz: 0,
      damage: 5,
      penetration: 1,
      bouncesLeft: 0,
      radius: 0.16,
      life: 1,
      hitIds: new Set([7]),
    });

    const saved = sim.serializeRun();
    const expectedNext = sim.rng(); // what the saved state would produce next

    const restored = new GunFuSimulation({ seed: 1 });
    expect(restored.restoreRun(saved)).toBe(true);
    expect(restored.state).toBe('PLAYING');
    expect(restored.elapsed).toBeCloseTo(sim.elapsed, 8);
    expect(restored.player.hp).toBe(sim.player.hp);
    expect(restored.player.x).toBeCloseTo(sim.player.x, 8);
    expect(restored.enemies.length).toBe(sim.enemies.length);
    expect(restored.projectiles.some((p) => p.hitIds instanceof Set && p.hitIds.has(7))).toBe(true);
    expect(restored.rng()).toBe(expectedNext);
    restored.update(1 / 60); // the resumed run keeps simulating
  });

  it('rejects corrupted save data', () => {
    const sim = new GunFuSimulation();
    expect(sim.restoreRun('not json')).toBe(false);
    expect(sim.restoreRun('{"v":2}')).toBe(false);
  });

  it('preserves RNG state through getState/setState', () => {
    const rng = createRng(42);
    rng();
    const state = rng.getState();
    const next = rng();
    const replay = createRng(1);
    replay.setState(state);
    expect(replay()).toBe(next);
  });
});

describe('PZ-Style Melee Strings & Directional Danger', () => {
  it('chains light, heavy and finisher melee swings with rising damage', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: 1.5, z: 0 });
    const walker = sim.enemies[0];
    walker.hp = 500;
    walker.maxHp = 500;
    sim.player.meleeWeapon = { propId: 'machete', durability: 9 };

    expect(sim.firePrimary()).toBe(true);
    expect(sim.player.meleeCombo).toBe(1);
    const hp1 = walker.hp;

    sim.player.nextShotTime = 0;
    expect(sim.firePrimary()).toBe(true);
    expect(sim.player.meleeCombo).toBe(2);
    const hp2 = walker.hp;

    sim.player.nextShotTime = 0;
    expect(sim.firePrimary()).toBe(true);
    expect(sim.player.meleeCombo).toBe(0);
    const hp3 = walker.hp;

    const d1 = 500 - hp1;
    const d2 = hp1 - hp2;
    const d3 = hp2 - hp3;
    expect(d2).toBeGreaterThan(d1);
    expect(d3).toBeGreaterThan(d2);
  });

  it('drops the melee string back to light after the combo window lapses', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.player.meleeCombo = 2;
    sim.player.meleeComboTimer = 0.01;
    sim.update(0.05);
    expect(sim.player.meleeCombo).toBe(0);
  });

  it('grabs longer when a zombie latches on from behind', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.player.aimAngle = 0; // facing +x
    sim.spawnEnemy('walker', { x: -0.2, z: 0 }); // behind
    sim.update(0.016);
    expect(sim.player.grabbedBy).not.toBeNull();
    expect(sim.player.grabTimer).toBeGreaterThan(1.2);

    sim.player.grabbedBy = null;
    sim.player.invulnTimer = 0;
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: 0.2, z: 0 }); // in front
    sim.update(0.016);
    expect(sim.player.grabTimer).toBeLessThan(1.2);
  });

  it('directs CQC shove impulse along the aim direction', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.fuelDrums.forEach((d) => {
      d.alive = false;
    });
    sim.spawnEnemy('walker', { x: 1.0, z: 1.0 });
    const walker = sim.enemies[0];
    sim.player.aimAngle = 0; // aim east

    expect(sim.triggerCqcShove()).toBe(true);
    expect(walker.vx).toBeGreaterThan(12);
    expect(Math.abs(walker.vz)).toBeLessThan(1);
  });

  it('counts nearby zombies for the surrounded penalty', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    expect(sim.countNearbyEnemies()).toBe(0);
    for (let i = 0; i < 3; i += 1) sim.spawnEnemy('walker', { x: 0.5 + i * 0.3, z: 0 });
    expect(sim.countNearbyEnemies()).toBe(3);
  });
});

describe('Wounds, Infection & Knockdown', () => {
  it('bites during grabs: bleeding and infection, cured by medkits', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: sim.player.x + 0.2, z: sim.player.z });
    sim.update(0.016);
    expect(sim.player.grabbedBy).not.toBeNull();

    for (let i = 0; i < 17; i += 1) sim.update(0.05); // 2 grab ticks -> 1 bite
    expect(sim.player.bleedTimer).toBeGreaterThan(0);
    expect(sim.player.infection).toBeGreaterThan(0);

    sim.player.hp = 40;
    sim.pickups.push({
      id: sim.nextId++,
      x: sim.player.x,
      z: sim.player.z,
      value: 25,
      kind: 'medkit',
    });
    sim.updatePickups(0.016);
    expect(sim.player.bleedTimer).toBe(0);
    expect(sim.player.infection).toBe(0);
    expect(sim.player.hp).toBe(65);
  });

  it('drains HP at full infection and ends the run when every body is down', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.player.infection = 100;
    const hp = sim.player.hp;
    sim.update(0.05);
    expect(sim.player.hp).toBeLessThan(hp);

    for (const id of ['operator', 'brute', 'scout']) sim.specialistPools[id] = 0;
    sim.player.hp = 0.01;
    sim.update(0.05);
    expect(sim.state).toBe('GAME_OVER');
  });

  it('knocks zombies down on wall-slam and stomps them with CQC', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: sim.arenaHalf - 0.5, z: 0 });
    const z = sim.enemies[0];
    z.hp = 500;
    z.maxHp = 500;
    z.vx = 15;
    z.vz = 0;
    sim.update(0.05);
    expect(z.downedTimer).toBeGreaterThan(0);

    sim.player.x = z.x - 1.2;
    sim.player.z = z.z;
    expect(sim.getCqcPromptTarget()?.kind).toBe('stomp');
    expect(sim.startCqcOrGrab()).toBe('stomp');
    expect(sim.enemies.includes(z)).toBe(false);
  });
});

describe('Struggle, Corpses & Barricades', () => {
  it('breaks a grab with a CQC press', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.spawnEnemy('walker', { x: sim.player.x + 0.2, z: sim.player.z });
    sim.update(0.016);
    expect(sim.player.grabbedBy).not.toBeNull();

    expect(sim.startCqcOrGrab()).toBe('break');
    expect(sim.player.grabbedBy).toBeNull();
  });

  it('leaves corpse piles that slow the player and can be shot clear', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.corpses = [];
    sim.spawnEnemy('walker', { x: 4, z: 0 });
    const z = sim.enemies[0];
    sim.damageEnemy(z, z.hp + 999, true);
    expect(sim.corpses.length).toBe(1);

    sim.corpses = [{ id: 999, x: 5, z: 5, radius: 0.5, hp: 10, type: 'walker' }];
    sim.player.x = 5;
    sim.player.z = 5;
    expect(sim.isOnCorpse()).toBe(true);

    sim.fuelDrums.forEach((d) => {
      d.alive = false;
    });
    sim.projectiles.push({
      id: sim.nextId++,
      kind: 'bullet',
      x: 5,
      z: 5,
      originX: 4,
      originZ: 5,
      vx: 0.001,
      vz: 0,
      damage: 999,
      penetration: 1,
      bouncesLeft: 0,
      radius: 0.16,
      life: 1,
      hitIds: new Set(),
    });
    sim.updateProjectiles(0.016);
    expect(sim.corpses.length).toBe(0);
  });

  it('places a timed barricade across the aim direction and expires it', () => {
    const sim = new GunFuSimulation({ seed: 3 });
    sim.startRun();
    sim.enemies = [];
    sim.spawnTimer = 999;
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.aimAngle = 0;
    const before = sim.obstacles.length;

    expect(sim.placeBarricade()).toBe(true);
    expect(sim.obstacles.length).toBe(before + 1);
    const wall = sim.obstacles[sim.obstacles.length - 1];
    expect(wall.kind).toBe('barricade');
    // Aiming +X lays the wall across Z (thin in X, long in Z).
    expect(wall.w).toBeLessThan(wall.d);
    expect(wall.timer).toBeGreaterThan(0);
    expect(sim.player.barricades).toBe(0);
    expect(sim.placeBarricade()).toBe(false); // no charges left

    sim.updateBarricades(wall.timer + 0.01);
    expect(sim.obstacles).not.toContain(wall);
    expect(sim.consumeEvents().some((e) => e.type === 'barricadeDown')).toBe(true);
  });

  it('player bullets pass over a barricade while enemy acid is blocked by it', () => {
    const sim = new GunFuSimulation({ seed: 4 });
    sim.startRun();
    sim.enemies = [];
    sim.spawnTimer = 999;
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.aimAngle = 0;
    expect(sim.placeBarricade()).toBe(true);
    const wall = sim.obstacles[sim.obstacles.length - 1];

    sim.projectiles.push({
      id: 9001,
      kind: 'bullet',
      x: wall.x,
      z: wall.z,
      originX: 0,
      originZ: 0,
      vx: 0,
      vz: 0,
      damage: 10,
      penetration: 1,
      bouncesLeft: 0,
      radius: 0.16,
      life: 1,
      hitIds: new Set(),
    });
    sim.projectiles.push({
      id: 9002,
      kind: 'acid',
      x: wall.x,
      z: wall.z,
      originX: wall.x,
      originZ: wall.z,
      vx: 0,
      vz: 0,
      damage: 5,
      penetration: 0,
      bouncesLeft: 0,
      radius: 0.2,
      life: 1,
      hitIds: new Set(),
    });
    sim.updateProjectiles(1 / 60);
    expect(sim.projectiles.some((p) => p.id === 9001)).toBe(true);
    expect(sim.projectiles.some((p) => p.id === 9002)).toBe(false);
  });
});

describe('Panic, Knockdown, Limbs, Jams & Consumables', () => {
  it('builds panic on damage and widens spread until painkillers clear it', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    expect(sim.getPanicSpread()).toBe(0);
    sim.damagePlayer(10);
    expect(sim.player.panic).toBeGreaterThan(0);
    expect(sim.getPanicSpread()).toBeGreaterThan(0);

    sim.pickups.push({
      id: sim.nextId++,
      x: sim.player.x,
      z: sim.player.z,
      value: 0,
      kind: 'painkillers',
    });
    sim.updatePickups(0.016);
    expect(sim.player.panic).toBe(0);
  });

  it('knocks the player down on heavy hits and only lets a timed press get up', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.damagePlayer(25);
    expect(sim.player.knockdownTimer).toBeGreaterThan(0);

    sim.player.knockdownTimer = 0.9; // too early
    expect(sim.tryGetUp()).toBe(false);
    expect(sim.player.knockdownTimer).toBeCloseTo(1.05, 6);

    sim.player.knockdownTimer = 0.35; // inside the window
    expect(sim.tryGetUp()).toBe(true);
    expect(sim.player.knockdownTimer).toBe(0);
  });

  it('applies limb wounds: leg slows movement, medkits heal the worst', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.setKeys({ d: true });

    sim.player.wounds.leg = 2;
    sim.updatePlayerMovement(0.05);
    const slowedX = sim.player.x;

    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.wounds.leg = 0;
    sim.updatePlayerMovement(0.05);
    expect(sim.player.x).toBeGreaterThan(slowedX);

    sim.player.wounds = { arm: 0, leg: 2, head: 1 };
    sim.player.hp = 50;
    sim.pickups.push({
      id: sim.nextId++,
      x: sim.player.x,
      z: sim.player.z,
      value: 25,
      kind: 'medkit',
    });
    sim.updatePickups(0.016);
    expect(sim.player.wounds.leg).toBe(1);
    expect(sim.player.hp).toBe(75);
  });

  it('jams the gun and clears only inside the QTE window', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.player.jammed = true;
    sim.player.jamTimer = 0.8; // progress ~11%: outside the window
    expect(sim.reloadOrThrowMag()).toBe('jam_failed');
    expect(sim.player.jammed).toBe(true);

    sim.player.jamTimer = JAM_QTE_DURATION * 0.45; // progress 55%: inside
    expect(sim.reloadOrThrowMag()).toBe('jam_cleared');
    expect(sim.player.jammed).toBe(false);
  });

  it('drops consumables that stop bleeding, clear panic and grant focus', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];

    sim.player.bleedTimer = 4;
    sim.pickups.push({
      id: sim.nextId++,
      x: sim.player.x,
      z: sim.player.z,
      value: 0,
      kind: 'bandage',
    });
    sim.updatePickups(0.016);
    expect(sim.player.bleedTimer).toBe(0);

    sim.player.panic = 60;
    sim.pickups.push({
      id: sim.nextId++,
      x: sim.player.x,
      z: sim.player.z,
      value: 0,
      kind: 'painkillers',
    });
    sim.updatePickups(0.016);
    expect(sim.player.panic).toBe(0);

    sim.pickups.push({
      id: sim.nextId++,
      x: sim.player.x,
      z: sim.player.z,
      value: 0,
      kind: 'adrenaline',
    });
    sim.updatePickups(0.016);
    expect(sim.focusTimer).toBeGreaterThan(0);
  });
});

describe('Key Bindings', () => {
  it('sanitizes stored binds over defaults and rejects junk', () => {
    const binds = sanitizeBinds({ slide: 'KeyJ', cqc: 42, focus: null });
    expect(binds.slide).toBe('KeyJ');
    expect(binds.cqc).toBe(DEFAULT_BINDS.cqc);
    expect(binds.focus).toBeNull();
    expect(sanitizeBinds(null)).toEqual(DEFAULT_BINDS);
  });

  it('rebinding steals the code from any other action', () => {
    let binds = { ...DEFAULT_BINDS };
    binds = assignBind(binds, 'focus', DEFAULT_BINDS.slide); // focus takes Space
    expect(binds.focus).toBe('Space');
    expect(binds.slide).toBeNull();
    const map = codeToActionMap(binds);
    expect(map.Space).toBe('focus');
    expect(map.KeyX).toBeUndefined();
  });
});

describe('Alternate Objectives', () => {
  it('holds the plaza zone to start Act 2 instead of collecting fuses', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.altObjective = true;
    sim.enemies = [];
    sim.player.x = 0;
    sim.player.z = 0;
    sim.updateActProgression(12.1);
    expect(sim.act).toBe(2);
    expect(sim.liftPos.active).toBe(true);
  });

  it('holds the lift pad before extraction in Act 2', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.altObjective = true;
    sim.enemies = [];
    sim.act = 2;
    sim.liftPos.active = true;
    sim.player.x = sim.liftPos.x;
    sim.player.z = sim.liftPos.z;
    sim.updateActProgression(8.1);
    expect(sim.state).toBe('EXTRACTION');
  });

  it('hunts the Apex boss to win Act 3', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.altObjective = true;
    sim.startRooftopAct();
    const boss = sim.getActiveBoss();
    expect(boss).not.toBeNull();
    sim.damageEnemy(boss, boss.hp + 999, true);
    sim.updateActProgression(0.05);
    expect(sim.state).toBe('VICTORY');
  });
});

describe('Specialists', () => {
  it('shifts the baseline kit per specialist', () => {
    const operator = new GunFuSimulation({ specialist: 'operator' });
    operator.startRun();
    expect(operator.player.maxHp).toBe(100);
    expect(operator.player.bottles).toBe(3);

    const brute = new GunFuSimulation({ specialist: 'brute' });
    brute.startRun();
    expect(brute.player.maxHp).toBe(125);
    expect(brute.getSpecialist().speedMult).toBeLessThan(1);

    const scout = new GunFuSimulation({ specialist: 'scout' });
    scout.startRun();
    expect(scout.player.maxHp).toBe(85);
    expect(scout.player.bottles).toBe(5);
    expect(scout.getSpecialist().speedMult).toBeGreaterThan(1);
  });

  it('switches specialists mid-run and gates it with a cooldown', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    expect(sim.getSpecialist().id).toBe('operator');
    const hpBefore = sim.player.maxHp;

    expect(sim.switchSpecialist()).toBe(true);
    expect(sim.getSpecialist().id).toBe('brute');
    expect(sim.player.maxHp).toBeGreaterThan(hpBefore);
    expect(sim.switchCooldown).toBeGreaterThan(0);
    expect(sim.switchSpecialist()).toBe(false); // cooldown gate
  });

  it('keeps per-specialist HP pools and tags in a partner when one goes down', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.player.hp = 50;

    expect(sim.switchSpecialist()).toBe(true); // to brute, a fresh full body
    expect(sim.specialistPools.operator).toBe(50);
    expect(sim.player.hp).toBe(sim.player.maxHp);

    sim.switchCooldown = 0;
    sim.damagePlayer(9999);
    expect(sim.state).toBe('PLAYING'); // a partner tagged in instead of dying
    expect(sim.specialistPools.brute).toBe(0);
    expect(sim.getSpecialist().id).toBe('operator');
    expect(sim.player.hp).toBe(50);
  });

  it('spawns an Apex boss on every 5th survival wave', () => {
    const sim = new GunFuSimulation();
    sim.startRun(7, 'survival');
    sim.enemies = [];
    sim.wave = 4;
    sim.elapsed = 200.1; // newWave = 5
    sim.update(0.01);
    expect(sim.wave).toBe(5);
    expect(sim.enemies.some((e) => e.type === 'boss')).toBe(true);
  });
});

describe('Build Legibility & Readability', () => {
  it('grants family set bonuses at 2 nodes', () => {
    const nodes = [
      { actionId: 'DOMINO_IMPULSE', drawbackId: 'NONE', scalar: 0.24 },
      { actionId: 'SHRAPNEL_DRUM', drawbackId: 'NONE', scalar: 0.24 },
    ];
    const stats = computeGunFuStats(nodes);
    expect(stats.familyCounts.BOWLER).toBe(2);
    expect(stats.impulseMult).toBeCloseTo(1.39, 6); // 1 + 0.24 node + 0.15 set
  });

  it('labels drafts with family, rarity and upgrade status', () => {
    const compiler = createCircuitCompiler(createRng(9));
    const cards = compiler.draftThree([{ actionId: 'KEVLAR_PATCH' }]);
    expect(cards.length).toBe(3);
    for (const card of cards) {
      expect(typeof card.family).toBe('string');
      expect(['common', 'rare']).toContain(card.rarity);
      expect(typeof card.isUpgrade).toBe('boolean');
    }
  });

  it('records the direction of incoming damage', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.enemies = [];
    sim.player.x = 0;
    sim.player.z = 0;

    sim.damagePlayer(5, 10, 0);
    expect(sim.player.hitDirectionTimer).toBeGreaterThan(0);
    expect(sim.player.hitFromAngle).toBeCloseTo(0, 6);

    sim.damagePlayer(5, 0, -10);
    expect(sim.player.hitFromAngle).toBeCloseTo(-Math.PI / 2, 6);
  });

  it('paces the first tutorial run more gently', () => {
    const sim = new GunFuSimulation();
    sim.startRun();
    sim.roomIndex = 1;
    sim.wave = 1;
    const normal = sim.enemySystem.getSpawnInterval();
    sim.friendlyStart = true;
    sim.elapsed = 5;
    expect(sim.enemySystem.getSpawnInterval()).toBeGreaterThan(normal);
  });
});

describe('Adaptive render quality', () => {
  it('drops render scale under sustained slow frames and restores it with headroom', () => {
    const quality = createAdaptiveQuality();
    expect(quality.scale).toBe(1);
    // Steady 30 FPS: one step down per hold window.
    for (let i = 0; i < 90; i += 1) quality.sample(1 / 30);
    expect(quality.scale).toBe(0.875);
    for (let i = 0; i < 90; i += 1) quality.sample(1 / 30);
    expect(quality.scale).toBe(RENDER_SCALE_MIN);
    for (let i = 0; i < 90; i += 1) quality.sample(1 / 30);
    expect(quality.scale).toBe(RENDER_SCALE_MIN); // clamped at the floor
    // Steady 120 FPS: climbs back one step per longer recovery window.
    for (let i = 0; i < 1300; i += 1) quality.sample(1 / 120);
    expect(quality.scale).toBe(1);
  });

  it('stays put at a comfortable frame rate and ignores invalid deltas', () => {
    const quality = createAdaptiveQuality();
    for (let i = 0; i < 300; i += 1) quality.sample(1 / 60);
    expect(quality.scale).toBe(1);
    expect(quality.sample(0)).toBe(null);
    expect(quality.sample(-1)).toBe(null);
    expect(quality.frameMs).toBeGreaterThan(0);
    quality.reset();
    expect(quality.frameMs).toBeCloseTo(16.7, 5);
  });
});

describe('Mobile touch controls', () => {
  it('maps a drag vector to WASD keys with a radial deadzone and clamping', () => {
    expect(stickVectorToKeys(0, 0)).toEqual({ w: false, a: false, s: false, d: false });
    // Small jitter inside deadzone stays still.
    expect(stickVectorToKeys(8, -8)).toEqual({ w: false, a: false, s: false, d: false });
    // Push up + right moves diagonally.
    expect(stickVectorToKeys(STICK_RADIUS, -STICK_RADIUS)).toEqual({
      w: true,
      a: false,
      s: false,
      d: true,
    });
    // Over-drag clamps to the same direction (no overshoot).
    expect(stickVectorToKeys(500, 0)).toEqual({ w: false, a: false, s: false, d: true });
    expect(stickVectorToKeys(0, 500)).toEqual({ w: false, a: false, s: true, d: false });
    expect(stickVectorToKeys(-500, 0)).toEqual({ w: false, a: true, s: false, d: false });
  });

  it('splits the viewport into a left move zone and a free right zone', () => {
    expect(touchZoneFor(10, 800)).toBe('move');
    expect(touchZoneFor(399, 800)).toBe('move');
    expect(touchZoneFor(400, 800)).toBe('free');
    expect(touchZoneFor(790, 800)).toBe('free');
  });

  it('detects touch-first devices, respects ?touch overrides, and ignores touch laptops with a fine pointer', () => {
    const makeWin = ({ coarse, anyFine, points, search = '' }) => ({
      location: { search },
      navigator: { maxTouchPoints: points },
      matchMedia: (q) => ({
        matches: q === '(pointer: coarse)' ? coarse : q === '(any-pointer: fine)' ? anyFine : false,
      }),
    });
    expect(detectTouchDevice(makeWin({ coarse: true, anyFine: false, points: 5 }), 'auto')).toBe(true);
    expect(detectTouchDevice(makeWin({ coarse: false, anyFine: true, points: 10 }), 'auto')).toBe(false);
    expect(detectTouchDevice(makeWin({ coarse: false, anyFine: false, points: 0 }), 'auto')).toBe(false);
    expect(detectTouchDevice(makeWin({ coarse: false, anyFine: true, points: 0, search: '?touch=1' }), 'auto')).toBe(true);
    expect(detectTouchDevice(makeWin({ coarse: true, anyFine: false, points: 5, search: '?touch=0' }), 'auto')).toBe(false);
    // Build-time targets force the PC or mobile version regardless of device capabilities.
    expect(detectTouchDevice(makeWin({ coarse: false, anyFine: true, points: 0 }), 'mobile')).toBe(true);
    expect(detectTouchDevice(makeWin({ coarse: true, anyFine: false, points: 5 }), 'pc')).toBe(false);
    // URL override still wins for debugging a bundled build.
    expect(detectTouchDevice(makeWin({ coarse: false, anyFine: true, points: 0, search: '?touch=1' }), 'pc')).toBe(true);
  });

  it('auto-shoot holds fire with no target, then locks on and fires automatically', () => {
    const sim = new GunFuSimulation({ seed: 4, autoShoot: true });
    sim.startRun();
    sim.enemies = [];
    sim.spawnTimer = 999;
    const startAmmo = sim.player.ammo;
    const shotsAtRest = [];
    for (let i = 0; i < 30; i += 1) {
      sim.update(1 / 30);
      for (const ev of sim.consumeEvents()) if (ev.type === 'shot') shotsAtRest.push(ev);
    }
    expect(shotsAtRest).toHaveLength(0);
    expect(sim.player.ammo).toBe(startAmmo);

    sim.player.x = 0;
    sim.player.z = 0;
    sim.spawnEnemy('walker', { x: 8, z: 0 });
    let shots = 0;
    for (let i = 0; i < 45; i += 1) {
      sim.update(1 / 30);
      for (const ev of sim.consumeEvents()) if (ev.type === 'shot') shots += 1;
    }
    expect(shots).toBeGreaterThan(0);
    expect(sim.player.ammo).toBeLessThan(startAmmo);
    expect(sim.player.autoAim).toBe(false);
  });

  it('auto-shoot stops while the gun is jammed until RELOAD clears it', () => {
    const sim = new GunFuSimulation({ seed: 4, autoShoot: true });
    sim.startRun();
    sim.enemies = [];
    sim.spawnTimer = 999;
    sim.player.x = 0;
    sim.player.z = 0;
    sim.spawnEnemy('walker', { x: 9, z: 0 });
    sim.update(1 / 30);
    sim.player.jammed = true;
    const jammedAmmo = sim.player.ammo;
    for (let i = 0; i < 30; i += 1) sim.update(1 / 30);
    expect(sim.player.ammo).toBe(jammedAmmo);

    sim.player.jamTimer = JAM_QTE_DURATION * 0.45;
    expect(sim.reloadOrThrowMag()).toBe('jam_cleared');
    for (let i = 0; i < 15; i += 1) sim.update(1 / 30);
    expect(sim.player.ammo).toBeLessThan(jammedAmmo);
  });

  it('mirrors the move zone for left-handed layout and supports stick sensitivity levels', () => {
    expect(touchZoneFor(100, 800, 0.5, 'right')).toBe('move');
    expect(touchZoneFor(700, 800, 0.5, 'left')).toBe('move');
    expect(touchZoneFor(100, 800, 0.5, 'left')).toBe('free');
    expect(touchZoneFor(700, 800, 0.5, 'right')).toBe('free');

    // A 30% drag moves the stick with high sensitivity but not with low sensitivity.
    expect(stickVectorToKeys(20, 0, STICK_RADIUS, TOUCH_SENSITIVITY.high).d).toBe(true);
    expect(stickVectorToKeys(20, 0, STICK_RADIUS, TOUCH_SENSITIVITY.low).d).toBe(false);
    expect(TOUCH_SENSITIVITY.low).toBeGreaterThan(TOUCH_SENSITIVITY.high);
  });

  it('persists, sanitizes, and cycles touch settings', () => {
    const store = new Map();
    const storage = {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    };
    expect(loadTouchSettings(storage)).toEqual(DEFAULT_TOUCH_SETTINGS);
    expect(normalizeTouchSettings({ handedness: 'left', size: 'huge', haptics: false })).toEqual({
      ...DEFAULT_TOUCH_SETTINGS,
      handedness: 'left',
      haptics: false,
    });

    let settings = { ...DEFAULT_TOUCH_SETTINGS };
    settings = cycleTouchSetting(settings, 'handedness');
    settings = cycleTouchSetting(settings, 'haptics');
    settings = cycleTouchSetting(settings, 'autoSlide');
    expect(settings.handedness).toBe('left');
    expect(settings.haptics).toBe(false);
    expect(settings.autoSlide).toBe(false);
    saveTouchSettings(settings, storage);
    expect(loadTouchSettings(storage)).toEqual(settings);

    store.set('street_trash_iii_touch_v1', '{broken');
    expect(loadTouchSettings(storage)).toEqual(DEFAULT_TOUCH_SETTINGS);

    const classes = new Set();
    const props = {};
    const body = {
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
      style: { setProperty: (name, value) => (props[name] = value) },
    };
    applyTouchSettingsToBody({ ...DEFAULT_TOUCH_SETTINGS, handedness: 'left', size: 'large', opacity: 'low' }, body);
    expect(classes.has('touch-left-handed')).toBe(true);
    expect(Number(props['--touch-btn-scale'])).toBeGreaterThan(1);
    expect(Number(props['--touch-btn-opacity'])).toBeLessThan(0.78);
    applyTouchSettingsToBody({ ...DEFAULT_TOUCH_SETTINGS, size: 'medium', opacity: 'medium' }, body);
    expect(classes.has('touch-left-handed')).toBe(false);
    expect(Number(props['--touch-btn-scale'])).toBe(1);
  });

  it('throttles haptic pulses per kind and respects the enabled toggle', () => {
    const calls = [];
    let t = 0;
    const haptics = createHaptics({
      vibrate: (pattern) => {
        calls.push(pattern);
        return true;
      },
      now: () => t,
    });
    expect(haptics.pulse('shot')).toBe(true);
    t = 20;
    expect(haptics.pulse('shot')).toBe(false);
    t = 60;
    expect(haptics.pulse('shot')).toBe(true);
    expect(calls).toHaveLength(2);
    expect(haptics.pulse('unknown-kind')).toBe(false);
    haptics.setEnabled(false);
    haptics.pulse('hurt');
    expect(calls).toHaveLength(2);
  });

  it('auto-slides sideways when a lunger telegraph is about to land', () => {
    const makeSim = (autoSlide) => {
      const sim = new GunFuSimulation({ seed: 4, autoShoot: true, autoSlide });
      sim.startRun();
      sim.enemies = [];
      sim.spawnTimer = 999;
      sim.player.x = 0;
      sim.player.z = 0;
      sim.player.slideCooldown = 0;
      sim.spawnEnemy('lunger', { x: 5, z: 0 });
      sim.enemies[0].telegraphTimer = 0.3;
      return sim;
    };

    const dodge = makeSim(true);
    dodge.update(1 / 30);
    expect(dodge.player.slideTimer).toBeGreaterThan(0);
    expect(Math.abs(dodge.player.slideDirZ)).toBeGreaterThan(0.9);
    expect(Math.abs(dodge.player.slideDirX)).toBeLessThan(0.1);
    expect(dodge.consumeEvents().some((e) => e.type === 'slide')).toBe(true);

    const manual = makeSim(false);
    manual.update(1 / 30);
    expect(manual.player.slideTimer).toBe(0);
  });

  it('auto-pickup pulls small drops from farther away but leaves medkits alone', () => {
    const makeSim = (autoPickup) => {
      const sim = new GunFuSimulation({ seed: 4, autoPickup });
      sim.startRun();
      sim.enemies = [];
      sim.spawnTimer = 999;
      sim.player.x = 0;
      sim.player.z = 0;
      sim.pickups.push({ id: sim.nextId++, x: 7, z: 0, kind: 'xp', value: 5 });
      sim.pickups.push({ id: sim.nextId++, x: 7, z: 1, kind: 'medkit', value: 25 });
      return sim;
    };

    const plain = makeSim(false);
    const plainXp = plain.player.xp;
    plain.updatePickups(0.05);
    expect(plain.pickups.some((p) => p.kind === 'xp')).toBe(true);
    expect(plain.player.xp).toBe(plainXp);

    const assisted = makeSim(true);
    const startXp = assisted.player.xp;
    for (let i = 0; i < 40; i += 1) assisted.updatePickups(0.05);
    expect(assisted.pickups.some((p) => p.kind === 'xp')).toBe(false);
    expect(assisted.player.xp).toBe(startXp + 5);
    expect(assisted.pickups.some((p) => p.kind === 'medkit')).toBe(true);
  });

  it('suspends and resumes the audio context for background play', () => {
    const engine = new UrbanSoundEngine();
    let suspendCalls = 0;
    let resumeCalls = 0;
    engine.ctx = {
      currentTime: 2,
      state: 'running',
      suspend: () => {
        suspendCalls += 1;
        return Promise.resolve();
      },
      resume: () => {
        resumeCalls += 1;
        return Promise.resolve();
      },
    };
    expect(engine.setSuspended(true)).toBe(true);
    expect(suspendCalls).toBe(1);
    expect(engine.ensureContext()).toBe(null);
    expect(engine.setSuspended(true)).toBe(true);
    expect(suspendCalls).toBe(1);
    expect(engine.setSuspended(false)).toBe(false);
    expect(resumeCalls).toBe(1);
    expect(engine.ensureContext()).toBe(engine.ctx);
  });

  it('builds a soft layered rain bed (no harsh high-pass) and tears every node down', () => {
    const calls = { started: [], stopped: [], filters: [] };
    const param = (value = 0) => ({
      value,
      setValueAtTime() {},
      exponentialRampToValueAtTime() {},
      linearRampToValueAtTime() {},
    });
    const node = (extra = {}) => ({ connect: (target) => target, disconnect: () => {}, ...extra });
    const engine = new UrbanSoundEngine();
    engine.ctx = {
      currentTime: 0,
      sampleRate: 8000,
      state: 'running',
      destination: node(),
      createGain: () => node({ gain: param(1) }),
      createBuffer: (channels, len) => ({ getChannelData: () => new Float32Array(len) }),
      createBufferSource: () =>
        node({
          buffer: null,
          loop: false,
          start: () => calls.started.push('noise'),
          stop: () => calls.stopped.push('noise'),
        }),
      createBiquadFilter: () => {
        const f = node({ type: 'lowpass', frequency: param(0), Q: param(1) });
        calls.filters.push(f);
        return f;
      },
      createOscillator: () =>
        node({
          frequency: param(0),
          start: () => calls.started.push('lfo'),
          stop: () => calls.stopped.push('lfo'),
        }),
    };
    engine.suspended = false;

    engine.startAmbience();
    expect(engine.ambienceNodes).not.toBeNull();
    expect(engine.ambienceNodes.sources.length).toBe(4);
    const types = calls.filters.map((f) => f.type);
    expect(types).toContain('lowpass');
    expect(types).toContain('bandpass');
    expect(types).not.toContain('highpass');

    engine.startAmbience(); // already running: no duplicate nodes
    expect(calls.started.length).toBe(4);

    engine.stopAmbience();
    expect(engine.ambienceNodes).toBeNull();
    expect(calls.stopped.length).toBe(4);

    // New event SFX build on the same primitives without throwing.
    const filtersBefore = calls.filters.length;
    expect(() => engine.playRicochet()).not.toThrow();
    expect(() => engine.playDomino()).not.toThrow();
    expect(() => engine.playFireTick()).not.toThrow();
    expect(calls.filters.length).toBeGreaterThan(filtersBefore);
  });
});

describe('Collision, Timestep, Navigation & Crowd Robustness', () => {
  it('sweeps a fast projectile through a thin target instead of tunnelling past it', () => {
    const sim = new GunFuSimulation({ seed: 1 });
    sim.startRun();
    sim.enemies = [];
    sim.projectiles = [];
    sim.spawnEnemy('walker', { x: 2.5, z: 0 });
    const walker = sim.enemies[0];
    const hpBefore = walker.hp;
    sim.projectiles.push({
      id: 500,
      kind: 'bullet',
      weaponId: 'pistol_9mm',
      x: 0,
      z: 0,
      originX: 0,
      originZ: 0,
      vx: 100,
      vz: 0,
      damage: 24,
      penetration: 1,
      bouncesLeft: 0,
      staggerMult: 1,
      radius: 0.16,
      life: 1,
      hitIds: new Set(),
    });
    // Single step travels 5 units, far past the 0.52-radius walker at x=2.5.
    sim.projectileSystem.update(0.05);
    expect(walker.hp).toBeLessThan(hpBefore);
  });

  it('finds earliest segment-circle and segment-AABB intersections', () => {
    expect(segmentCircleHit(0, 0, 10, 0, 5, 0, 1)).toBeCloseTo(0.4, 6);
    expect(segmentCircleHit(0, 0, 10, 0, 5, 5, 1)).toBeNull();
    expect(segmentCircleHit(5, 0, 10, 0, 5, 0, 1)).toBe(0);
    const box = segmentAabbHit(0, 0, 10, 0, 4, -1, 6, 1);
    expect(box.t).toBeCloseTo(0.4, 6);
    expect(box.nx).toBe(-1);
    expect(segmentAabbHit(0, 5, 10, 5, 4, -1, 6, 1)).toBeNull();
    const fromInside = segmentAabbHit(5.8, 0, 10, 0, 4, -1, 6, 1);
    expect(fromInside.t).toBe(0);
    expect(fromInside.nx).toBe(1);
  });

  it('separates overlapping bodies mass-weighted, with bosses barely moving', () => {
    const mob = { x: 0, z: 0, radius: 0.5, mass: 70 };
    const mob2 = { x: 0.1, z: 0, radius: 0.5, mass: 70 };
    separateBodies([mob, mob2]);
    separateBodies([mob, mob2]);
    expect(Math.hypot(mob2.x - mob.x, mob2.z - mob.z)).toBeGreaterThan(0.85);

    const boss = { x: 0, z: 0, radius: 1.15, mass: 260 };
    const walker = { x: 0.3, z: 0, radius: 0.52, mass: 70 };
    separateBodies([boss, walker]);
    expect(Math.abs(boss.x)).toBeLessThan(Math.abs(walker.x - 0.3) + 0.001);
    expect(walker.x).toBeGreaterThan(0.3);
  });

  it('consumes variable frame time into fixed steps with a bounded remainder', () => {
    expect(consumeFixedSteps(0, 1 / 30, 1 / 60, 5)).toEqual({ steps: 2, remainder: 0 });
    expect(consumeFixedSteps(0.01, 0.01, 1 / 60, 5).steps).toBe(1);
    const hitch = consumeFixedSteps(0, 1, 1 / 60, 5);
    expect(hitch.steps).toBe(5);
    expect(hitch.remainder).toBeLessThanOrEqual(1 / 60);
    expect(consumeFixedSteps(0, 1, 0, 5).steps).toBe(0);
  });

  it('keeps every seeded fuse walkable from spawn across 40 layouts', () => {
    const wall = [{ id: 'wall', kind: 'building', x: 0, z: 0, w: 39, d: 2, h: 4 }];
    expect(isReachable(wall, { x: -10, z: 0 }, { x: 10, z: 0 }, 20)).toBe(false);
    expect(isReachable(wall, { x: -10, z: -10 }, { x: 10, z: -10 }, 20)).toBe(true);

    for (let seed = 1; seed <= 40; seed += 1) {
      const sim = new GunFuSimulation();
      sim.startRun(seed);
      for (const fuse of sim.fuses) {
        expect(
          isReachable(sim.obstacles, { x: 0, z: 0 }, fuse, sim.arenaHalf),
          `seed ${seed} ${fuse.id} unreachable`,
        ).toBe(true);
      }
    }
  });

  it('applies screamer stun with diminishing returns so packs cannot chain-lock', () => {
    const sim = new GunFuSimulation({ seed: 2 });
    sim.startRun();
    expect(sim.applyScreechStun()).toBe(true);
    expect(sim.player.stunTimer).toBeCloseTo(0.5);
    sim.player.stunTimer = 0;
    expect(sim.applyScreechStun()).toBe(false);
    expect(sim.player.stunTimer).toBeCloseTo(0.15);
  });
});

describe('Explainable Multipliers, Extraction Economy & Staged Tips', () => {
  it('composes movement multipliers in one place and exposes them for the HUD', () => {
    const sim = new GunFuSimulation({ seed: 5 });
    sim.startRun();
    const base = sim.getMoveSpeedMultiplier();
    expect(base.total).toBeCloseTo(sim.getRank().speedMult, 6);

    sim.player.grabbedBy = 99;
    const pinned = sim.getMoveSpeedMultiplier();
    expect(pinned.total).toBeCloseTo(base.total * 0.25, 6);
    expect(pinned.parts.some((x) => x.label === 'PINNED')).toBe(true);

    const labels = sim.getMultiplierBreakdown().map((m) => m.label);
    expect(labels).toContain('STYLE');
    expect(labels).toContain('PINNED');
  });

  it('explains the final score as style, waves, time and threat', () => {
    const sim = new GunFuSimulation({ seed: 6, threat: 'menace' });
    sim.startRun();
    sim.styleScore = 123.4;
    sim.pushMult = 1.5;
    sim.wave = 4;
    sim.elapsed = 88.7;
    const bd = sim.getScoreBreakdown();
    expect(bd.style).toBe(Math.round(123.4 * 1.5));
    expect(bd.waves).toBe(450);
    expect(bd.time).toBe(88);
    expect(bd.threat).toBe(1.5);
    expect(bd.total).toBe(sim.getRunScore());
  });

  it('rewards banking with scrap that pushing forfeits', () => {
    const bankSim = new GunFuSimulation({ seed: 7 });
    bankSim.startRun();
    bankSim.offerExtraction(2);
    expect(bankSim.extractionBonus).toBeNull();
    expect(bankSim.bankExtraction()).toBe(true);
    expect(bankSim.state).toBe('VICTORY');
    expect(bankSim.extractionBonus).toEqual({ scrap: 80, pushMult: 1 });
    const evs = bankSim.consumeEvents();
    expect(evs.some((e) => e.type === 'victory' && e.banked === true && e.bonusScrap === 80)).toBe(true);

    const pushSim = new GunFuSimulation({ seed: 8 });
    pushSim.startRun();
    pushSim.offerExtraction(3);
    expect(pushSim.pushExtraction()).toBe(true);
    expect(pushSim.extractionBonus).toBeNull();
    expect(pushSim.pushMult).toBe(1.5);
  });

  it('stages onboarding tips by act after the basic steps, without repeats', () => {
    const sim = new GunFuSimulation({ seed: 9 });
    sim.startRun();
    expect(sim.queueGuideTip('verbs', 'dup')).toBe(false);

    sim.guide.steps = { moved: true, moveDist: 3, shotOrThrow: true, slid: true, cqcShoved: true };
    sim.update(0.1);
    expect(sim.guide.tipText).toBeTruthy();
    const first = sim.guide.tipText;
    expect(sim.guide.shownTips.length).toBe(1);

    sim.queueGuideTip('second', 'SECOND TIP');
    sim.guide.tipUntil = 0;
    sim.update(0.1);
    expect(sim.guide.tipText).toBe('SECOND TIP');
    expect(sim.guide.tipText).not.toBe(first);

    sim.state = 'PLAYING';
    sim.offerExtraction(2);
    expect(sim.guide.tips.some((t) => t.id === 'extraction')).toBe(true);
  });
});

describe('Boss Phase 2 & Sprite Asset Integrity', () => {
  it('enrages the Apex boss once at half HP: faster and calls two minions', () => {
    const sim = new GunFuSimulation({ seed: 2 });
    sim.startRun();
    sim.startRooftopAct();
    const boss = sim.getActiveBoss();
    expect(boss.phase).toBe(1);
    const speed = boss.speed;

    boss.hp = boss.maxHp * 0.45;
    sim.update(0.1);
    expect(boss.phase).toBe(2);
    expect(boss.speed).toBeGreaterThan(speed);
    expect(sim.enemies.filter((e) => e.type === 'walker').length).toBe(2);

    sim.update(0.1);
    expect(sim.enemies.filter((e) => e.type === 'walker').length).toBe(2);
  });

  it('every wired sprite sheet exists as a valid PNG whose width splits into whole frames', () => {
    const collect = (value, out = []) => {
      if (!value) return out;
      if (typeof value === 'string') {
        if (value.endsWith('.png')) out.push({ url: value, frames: 1 });
        return out;
      }
      if (Array.isArray(value)) {
        for (const v of value) collect(v, out);
        return out;
      }
      if (typeof value === 'object') {
        if (typeof value.url === 'string') {
          out.push({ url: value.url, frames: value.frames || 1 });
        } else {
          for (const v of Object.values(value)) collect(v, out);
        }
      }
      return out;
    };

    const refs = collect(SPRITE_PROPS);
    expect(refs.length).toBeGreaterThan(15);
    const failures = [];
    for (const ref of refs) {
      const file = path.resolve(process.cwd(), 'public', ref.url.replace(/^\//, ''));
      if (!fs.existsSync(file)) {
        failures.push(`${ref.url}: missing`);
        continue;
      }
      const buf = fs.readFileSync(file);
      if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) {
        failures.push(`${ref.url}: not a PNG`);
        continue;
      }
      const width = buf.readUInt32BE(16);
      if (ref.frames > 1 && width % ref.frames !== 0) {
        failures.push(`${ref.url}: width ${width} not divisible by ${ref.frames}`);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('Single Carried Firearm', () => {
  it('swaps the carried gun only by walking over a weapon pickup, never by magnet', () => {
    const sim = new GunFuSimulation({ seed: 3 });
    sim.startRun();
    sim.enemies = [];
    sim.pickups = sim.pickups.filter((p) => p.kind !== 'weapon');
    const before = sim.player.weaponId;

    const distant = { id: sim.nextId++, x: sim.player.x + 3, z: sim.player.z, kind: 'weapon', weaponId: 'rifle_308', value: 0 };
    sim.pickups.push(distant);
    sim.updatePickups(0.1);
    expect(Math.hypot(distant.x - sim.player.x, distant.z - sim.player.z)).toBeCloseTo(3, 5);
    expect(sim.player.weaponId).toBe(before);

    sim.pickups = [{ id: sim.nextId++, x: sim.player.x, z: sim.player.z, kind: 'weapon', weaponId: 'rifle_308', value: 0 }];
    sim.updatePickups(1 / 60);
    expect(sim.player.weaponId).toBe('rifle_308');
    expect(sim.pickups.length).toBe(0);
    expect(sim.consumeEvents().some((e) => e.type === 'weaponSwap' && e.weaponId === 'rifle_308')).toBe(true);
  });

  it('scatters three distinct swappable firearms at run start', () => {
    const sim = new GunFuSimulation({ seed: 5 });
    sim.startRun();
    const weapons = sim.pickups.filter((p) => p.kind === 'weapon');
    expect(weapons.length).toBe(3);
    expect(new Set(weapons.map((w) => w.weaponId)).size).toBe(3);
    expect(weapons.every((w) => w.weaponId !== sim.player.weaponId)).toBe(true);
  });
});

describe('Audit Regression Fixes', () => {
  it('preserves specialist hpMult and Trauma Kit runBonusHp across pickNode()', () => {
    const sim = new GunFuSimulation({ seed: 42, specialist: 'brute' });
    sim.startRun();
    expect(sim.player.maxHp).toBe(125);
    sim.runBonusHp = 25;
    sim.player.maxHp += 25;
    sim.player.hp += 25;

    sim.pendingDraft = [
      {
        id: 'test:DOMINO_IMPULSE:NONE',
        signature: 'PASSIVE:DOMINO_IMPULSE:NONE',
        tag: 'CORE',
        title: 'TEST BOWLER I',
        description: 'test',
        triggerId: 'PASSIVE',
        actionId: 'DOMINO_IMPULSE',
        drawbackId: 'NONE',
        scalar: 0.24,
      },
    ];
    sim.state = 'LEVEL_UP';
    expect(sim.pickNode(0)).toBe(true);
    expect(sim.player.maxHp).toBe(150);
  });

  it('rebuilds carAlarms from the new sector cars after wrapping rooms', () => {
    const sim = new GunFuSimulation({ seed: 7 });
    sim.startRun();
    sim.player.x = sim.arenaHalf - 0.5;
    expect(sim.updateRoomLoop()).toBe(true);
    const expectedCars = sim.obstacles.filter((o) => o.kind === 'car');
    expect(expectedCars.length).toBeGreaterThan(0);
    expect(sim.carAlarms.length).toBe(expectedCars.length);
    for (const car of expectedCars) {
      const alarm = sim.carAlarms.find((a) => a.id === car.id);
      expect(alarm).toBeTruthy();
      expect(alarm.x).toBe(car.x);
      expect(alarm.z).toBe(car.z);
    }
  });

  it('prevents infinite molotovs when toggling off and back onto Ex-Courier', () => {
    const sim = new GunFuSimulation({ seed: 9, specialist: 'scout' });
    sim.startRun();
    expect(sim.player.bottles).toBe(5);
    sim.player.bottles = 2;

    expect(sim.switchSpecialist('operator', true)).toBe(true);
    expect(sim.player.bottles).toBe(2);

    expect(sim.switchSpecialist('scout', true)).toBe(true);
    expect(sim.player.bottles).toBe(2);
  });

  it('slows only enemy acid projectiles during Witch Time and Focus Burst', () => {
    const sim = new GunFuSimulation({ seed: 11 });
    sim.startRun();
    sim.enemies = [];
    sim.obstacles = [];
    sim.witchTimeTimer = 1.0;
    sim.focusTimer = 1.0;
    sim.player.x = 0;
    sim.player.z = 10;

    sim.projectiles = [
      {
        id: 1001,
        kind: 'bullet',
        weaponId: 'pistol_9mm',
        x: 0,
        z: 0,
        originX: 0,
        originZ: 0,
        vx: 20,
        vz: 0,
        damage: 10,
        penetration: 1,
        bouncesLeft: 0,
        radius: 0.16,
        life: 1,
        hitIds: new Set(),
      },
      {
        id: 1002,
        kind: 'acid',
        x: 0,
        z: -5,
        originX: 0,
        originZ: -5,
        vx: 20,
        vz: 0,
        damage: 10,
        penetration: 0,
        bouncesLeft: 0,
        radius: 0.2,
        life: 1,
        hitIds: new Set(),
      },
    ];

    const dt = 1 / 60;
    sim.update(dt);
    const bullet = sim.projectiles.find((p) => p.id === 1001);
    const acid = sim.projectiles.find((p) => p.id === 1002);
    expect(bullet.x).toBeCloseTo(20 * dt, 5);
    expect(acid.x).toBeCloseTo(20 * dt * 0.35 * 0.4, 5);
  });

  it('persists streetRooms, focusTimer, and compiler usedSignatures across save/restore', () => {
    const sim = new GunFuSimulation({ seed: 19 });
    sim.startRun();
    sim.focusTimer = 1.25;
    sim.compiler.draftThree(sim.equippedNodes);
    const sigsBefore = sim.compiler.getUsedSignatures();
    const room1X = sim.streetRooms[1].obstacles[0].x;
    const saved = sim.serializeRun();

    const restored = new GunFuSimulation({ seed: 999 });
    restored.startRun();
    expect(restored.restoreRun(saved)).toBe(true);
    expect(restored.focusTimer).toBeCloseTo(1.25, 5);
    expect(restored.streetRooms[1].obstacles[0].x).toBeCloseTo(room1X, 5);
    expect(restored.compiler.getUsedSignatures()).toEqual(sigsBefore);
  });

  it('refills .357 MAGNUM via grantKineticAmmo and active-weapon ammo pickups', () => {
    const sim = new GunFuSimulation({ seed: 23 });
    sim.startRun();
    sim.player.weaponId = 'revolver_357';
    sim.player.reserves.revolver_357 = 0;
    sim.player.reserves.pistol_9mm = 10;

    sim.grantKineticAmmo(2, 10, 6);
    expect(sim.player.reserves.revolver_357).toBe(3);

    sim.pickups = [{ id: sim.nextId++, x: sim.player.x, z: sim.player.z, kind: 'ammo', value: 12 }];
    sim.updatePickups(1 / 60);
    expect(sim.player.reserves.pistol_9mm).toBe(22);
    expect(sim.player.reserves.revolver_357).toBe(7);
  });

  it('throws spent mag without phantom reload lock when reserve is empty', () => {
    const sim = new GunFuSimulation({ seed: 29 });
    sim.startRun();
    sim.player.weaponId = 'revolver_357';
    sim.player.ammo = 0;
    sim.player.reserves.revolver_357 = 0;
    sim.projectiles = [];

    sim.reloadOrThrowMag();
    expect(sim.projectiles.some((p) => p.kind === 'mag')).toBe(true);
    expect(sim.player.reloadTimer).toBe(0);
  });
});
