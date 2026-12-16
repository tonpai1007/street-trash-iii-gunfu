/**
 * Zero-Repeat Procedural Choreography Circuit.
 * Synthesizes Trigger -> Physical Action (+ optional Drawback) nodes.
 * Enforces visitedNodeIds + MAX_CHAIN_DEPTH = 4 so cyclic wiring can never infinite-loop.
 */

export const MAX_CHAIN_DEPTH = 4;

export const STAT_CLAMPS = {
  minMaxHp: 40,
  minSpeed: 5.5,
  minFireInterval: 0.08,
  minSlideCooldown: 0.45,
  minAmmo: 2,
};

const TRIGGERS = [
  { id: 'PASSIVE', tag: 'CORE', prefix: 'TACTICAL', label: 'Always active' },
  { id: 'ON_SLIDE', tag: 'MOBILITY', prefix: 'SLIDE', label: 'On Knee-Slide' },
  { id: 'ON_CQC_SHOVE', tag: 'CQC', prefix: 'BREACH', label: 'On CQC Shove' },
  { id: 'ON_WALL_SLAM', tag: 'IMPACT', prefix: 'CONCRETE', label: 'On Wall-Slam' },
  { id: 'ON_EMPTY_MAG_THROW', tag: 'BALLISTIC', prefix: 'MAG-TOSS', label: 'On Empty-Mag Throw' },
  { id: 'ON_KILL', tag: 'CHAIN', prefix: 'EXECUTION', label: 'On Kill' },
  { id: 'CLOSE_RANGE', tag: 'POINT-BLANK', prefix: 'MUZZLE', label: 'Close-Range Hit' },
];

const ACTIONS = [
  {
    id: 'DOMINO_IMPULSE',
    noun: 'BOWLER',
    emitsEvent: 'ON_WALL_SLAM',
    desc: (t, v) => `${t.label}: +${Math.round(v * 100)}% CQC & knockback impulse`,
    apply: (s, v) => { s.impulseMult += v; },
  },
  {
    id: 'WALL_SLAM_CRUSH',
    noun: 'BREAKER',
    emitsEvent: 'ON_KILL',
    desc: (t, v) => `${t.label}: +${Math.round(v * 100)}% Wall-Slam crush damage`,
    apply: (s, v) => { s.wallSlamMult += v; },
  },
  {
    id: 'STEEL_RICOCHET',
    noun: 'RICOCHET',
    emitsEvent: 'CLOSE_RANGE',
    desc: (t, v) => `${t.label}: +${Math.max(1, Math.round(v * 3))} steel-jacket wall bounce(s)`,
    apply: (s, v) => { s.ricochetBounces += Math.max(1, Math.round(v * 3)); },
  },
  {
    id: 'OVER_PENETRATION',
    noun: 'FMJ',
    emitsEvent: null,
    desc: (t, v) => `${t.label}: +${Math.max(1, Math.round(v * 3))} bullet penetration`,
    apply: (s, v) => { s.penetration += Math.max(1, Math.round(v * 3)); },
  },
  {
    id: 'KICK_RELOAD',
    noun: 'EJECTOR',
    emitsEvent: 'ON_EMPTY_MAG_THROW',
    desc: (t) => `${t.label}: CQC Shove vs staggered target reloads mag`,
    apply: (s) => { s.kickReload = true; },
  },
  {
    id: 'HOLLOW_POINT',
    noun: 'STOPPER',
    emitsEvent: 'ON_CQC_SHOVE',
    desc: (t, v) => `${t.label}: +${Math.round(v * 100)}% point-blank bullet damage`,
    apply: (s, v) => { s.bulletDamageMult += v; },
  },
  {
    id: 'ADRENALINE_SLIDE',
    noun: 'SPRINTER',
    emitsEvent: 'ON_SLIDE',
    desc: (t, v) => `${t.label}: +${Math.round(v * 80)}% move speed & faster slide CD`,
    apply: (s, v) => {
      s.moveSpeedMult += v * 0.8;
      s.slideCooldownMult *= 0.86;
    },
  },
  {
    id: 'TACTICAL_MAG',
    noun: 'BANDOLIER',
    emitsEvent: null,
    desc: (t, v) => `${t.label}: +${Math.max(2, Math.round(v * 12))} mag capacity & faster reload`,
    apply: (s, v) => {
      s.bonusAmmo += Math.max(2, Math.round(v * 12));
      s.reloadSpeedMult += v * 0.8;
    },
  },
  {
    id: 'SHRAPNEL_DRUM',
    noun: 'IGNITER',
    emitsEvent: 'ON_WALL_SLAM',
    desc: (t, v) => `${t.label}: +${Math.round(v * 100)}% fuel drum blast radius & damage`,
    apply: (s, v) => { s.explosionMult += v; },
  },
  {
    id: 'KEVLAR_PATCH',
    noun: 'TRAUMA-KIT',
    emitsEvent: null,
    desc: (t, v) => `${t.label}: +${Math.round(v * 50)} Max HP & immediate field heal`,
    apply: (s, v) => {
      const hp = Math.round(v * 50);
      s.bonusMaxHp += hp;
      s.healOnDraft += hp;
    },
  },
];

const DRAWBACKS = [
  { id: 'NONE', suffix: 'I', mult: 1.0, incompat: [], label: null, apply: () => {} },
  {
    id: 'SMALLER_MAG',
    suffix: 'COMPACT',
    mult: 1.35,
    incompat: ['TACTICAL_MAG'],
    label: '-3 Max Ammo',
    apply: (s) => { s.bonusAmmo -= 3; },
  },
  {
    id: 'GLASS_FRAME',
    suffix: 'STRIPPED',
    mult: 1.4,
    incompat: ['KEVLAR_PATCH'],
    label: '-15% Max HP',
    apply: (s) => { s.maxHpMult *= 0.85; },
  },
  {
    id: 'HEAVY_BOOTS',
    suffix: 'BRACED',
    mult: 1.35,
    incompat: ['ADRENALINE_SLIDE'],
    label: '-8% Move Speed',
    apply: (s) => { s.moveSpeedMult *= 0.92; },
  },
];

export function createCircuitCompiler(rng = Math.random) {
  const usedSignatures = new Set();

  function pick(arr) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function compileOne(equippedNodes = []) {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const trigger = pick(TRIGGERS);
      const action = pick(ACTIONS);
      const drawback = pick(DRAWBACKS);
      if (drawback.incompat.includes(action.id)) continue;

      const signature = `${trigger.id}:${action.id}:${drawback.id}`;
      if (usedSignatures.has(signature)) continue;

      usedSignatures.add(signature);
      const scalar = 0.24 * drawback.mult;

      // Check live synergy with already equipped nodes
      let synergyLabel = null;
      const feedsFrom = equippedNodes.findIndex((n) => n.emitsEvent === trigger.id);
      const triggersNode = action.emitsEvent
        ? equippedNodes.findIndex((n) => n.triggerId === action.emitsEvent)
        : -1;
      if (feedsFrom !== -1) {
        synergyLabel = `FEEDS FROM SLOT #${feedsFrom + 1}`;
      } else if (triggersNode !== -1) {
        synergyLabel = `TRIGGERS SLOT #${triggersNode + 1}`;
      }

      return {
        id: signature,
        signature,
        tag: trigger.tag,
        title: `${trigger.prefix} ${action.noun} ${drawback.suffix}`,
        description: action.desc(trigger, scalar),
        drawbackLabel: drawback.label,
        synergyLabel,
        triggerId: trigger.id,
        actionId: action.id,
        drawbackId: drawback.id,
        emitsEvent: action.emitsEvent,
        scalar,
        icdMs: 150,
        lastFiredAtMs: -9999,
      };
    }
    return null;
  }

  return {
    reset() {
      usedSignatures.clear();
    },
    getUsedCount() {
      return usedSignatures.size;
    },
    draftThree(equippedNodes = []) {
      const cards = [];
      for (let i = 0; i < 3; i += 1) {
        const node = compileOne(equippedNodes);
        if (node) cards.push(node);
      }
      return cards;
    },
  };
}

/**
 * Loop-safe choreography event dispatcher.
 * Guarantees termination via visitedNodeIds and MAX_CHAIN_DEPTH = 4.
 */
export function dispatchCircuitEvent(eventType, equippedNodes, context = {}, nowMs = 0) {
  const executed = [];

  function step(evt, depth, visited) {
    if (depth >= MAX_CHAIN_DEPTH) return;
    for (const node of equippedNodes) {
      if (node.triggerId !== evt) continue;
      if (visited.has(node.id)) continue;
      if (nowMs - (node.lastFiredAtMs || -9999) < (node.icdMs || 150)) continue;

      visited.add(node.id);
      node.lastFiredAtMs = nowMs;
      executed.push({ node, depth, event: evt, context });

      if (node.emitsEvent) {
        step(node.emitsEvent, depth + 1, visited);
      }
    }
  }

  step(eventType, 0, new Set());
  return executed;
}

export function computeGunFuStats(equippedNodes = []) {
  const stats = {
    impulseMult: 1.0,
    wallSlamMult: 1.0,
    ricochetBounces: 0,
    penetration: 1,
    kickReload: false,
    bulletDamageMult: 1.0,
    moveSpeedMult: 1.0,
    slideCooldownMult: 1.0,
    bonusAmmo: 0,
    reloadSpeedMult: 1.0,
    explosionMult: 1.0,
    bonusMaxHp: 0,
    healOnDraft: 0,
    maxHpMult: 1.0,
    fireInterval: 0.19,
  };

  for (const node of equippedNodes) {
    const action = ACTIONS.find((a) => a.id === node.actionId);
    const drawback = DRAWBACKS.find((d) => d.id === node.drawbackId);
    if (action) action.apply(stats, node.scalar || 0.24);
    if (drawback) drawback.apply(stats);
  }

  // Enforce STAT_CLAMPS invariants
  stats.maxHp = Math.max(
    STAT_CLAMPS.minMaxHp,
    Math.round((100 + stats.bonusMaxHp) * stats.maxHpMult)
  );
  stats.speed = Math.max(STAT_CLAMPS.minSpeed, 8.2 * stats.moveSpeedMult);
  stats.fireInterval = Math.max(STAT_CLAMPS.minFireInterval, stats.fireInterval);
  stats.slideCooldown = Math.max(STAT_CLAMPS.minSlideCooldown, 1.55 * stats.slideCooldownMult);
  stats.maxAmmo = Math.max(STAT_CLAMPS.minAmmo, 12 + stats.bonusAmmo);

  return stats;
}
