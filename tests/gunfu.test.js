import { describe, it, expect } from 'vitest';
import { FeelController } from '../src/core/feel.js';
import {
  ARENA_HALF,
  OIL_SLICKS,
  URBAN_OBSTACLES,
  integrateBody,
  reflectVelocity,
  resolveDominoCollisions,
  resolveWallCollision,
} from '../src/systems/physics.js';
import {
  MAX_CHAIN_DEPTH,
  STAT_CLAMPS,
  computeGunFuStats,
  createCircuitCompiler,
  dispatchCircuitEvent,
} from '../src/systems/circuit.js';
import { GunFuSimulation } from '../src/systems/simulation.js';
import {
  WEAPONS,
  computeDamageAtRange,
  computeTtkTable,
  getWeaponById,
} from '../src/systems/weapons.js';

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
    // car_s is at (0, 11)
    sim.player.x = 0;
    sim.player.z = 6;
    sim.setCursor(0, 11);
    sim.updateAim();
    sim.firePrimary();

    for (let i = 0; i < 10; i += 1) sim.update(0.03);
    const carAlarm = sim.carAlarms.find((a) => a.id === 'car_s');
    expect(carAlarm.alarmTimer).toBeGreaterThan(0);

    sim.spawnEnemy('walker', { x: 4, z: 11 });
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
    sim.enemies = [];

    // Collect all 4 fuses
    for (const fuse of sim.fuses) {
      sim.player.x = fuse.x;
      sim.player.z = fuse.z;
      sim.updateActProgression(0.05);
    }
    expect(sim.act).toBe(2);
    expect(sim.liftPos.active).toBe(true);

    // Step on center Cargo Lift -> Act 3 Rooftop + Apex Boss
    sim.player.x = 0;
    sim.player.z = 0;
    sim.updateActProgression(0.05);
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
    sim.enemies = [];
    sim.player.x = 8;
    sim.player.z = 8;

    const fuseTarget = sim.getPrimaryObjectiveTarget();
    expect(fuseTarget).not.toBeNull();
    expect(fuseTarget.kind).toBe('fuse');
    expect(fuseTarget.x).toBe(10);
    expect(fuseTarget.z).toBe(10);
    expect(fuseTarget.dist).toBeCloseTo(Math.hypot(2, 2), 4);

    for (const fuse of sim.fuses) {
      sim.player.x = fuse.x;
      sim.player.z = fuse.z;
      sim.updateActProgression(0.05);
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

  it('tracks Kinetic Ammo Reserve for 12G/PDW, refills via CQC, and falls back to 9MM when empty', () => {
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
    expect(sim.player.weaponId).toBe('pistol_9mm');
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

    for (const shots of counts) {
      expect(Math.abs(shots - 105)).toBeLessThanOrEqual(1);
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
    }
    const act2Events = sim.consumeEvents();
    expect(act2Events.some((e) => e.type === 'actBanner' && e.act === 2)).toBe(true);
  });
});
