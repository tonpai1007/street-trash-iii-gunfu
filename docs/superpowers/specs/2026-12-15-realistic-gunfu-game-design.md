# GDD + TDD: Realistic Urban Gun-Fu Horde Roguelite

## 1. Document Control & Metadata

| Field | Value |
|---|---|
| **Document ID** | `GDD-TDD-001` |
| **Version** | `1.0` |
| **Status** | `Concept & Technical Specification` |
| **Working Title** | `STREET TRASH III: DEZOMBIFIER` (Narrative/Theme Decoupled) |
| **Genre** | Isometric / Angled-MOBA Physical-Action Horde Roguelite |
| **Target Platforms** | Steam (PC / Steam Deck), iOS (App Store) |
| **Prototype Stack** | Vite + Vanilla ES Modules + HTML5 Canvas (Blank-Polygon Greybox) + Web Audio + Vitest |
| **Iteration Strategy** | Iterate up from blank polygon primitives in Vite (validate mechanics/physics/circuit feel first, zero sprite/final art until gameplay is proven) |
| **Production Stack** | Godot 4 (GDScript) + GUT + GodotSteam + Cloud macOS Xcode Pipeline |
| **Reference Comps** | *League of Legends: Swarm* (camera/accessibility), *John Wick* / *Hotline Miami* (physical Gun-Fu), *Noita* (ordered action chaining) |

---

## 2. Executive Summary & Design Pillars

### 2.1 High-Concept Pitch
A **realistic human vs. zombie** horde survival roguelite set in a grounded modern urban quarantine zone. Players execute physical Gun-Fu choreography—knee-slides, CQC shoves, empty-mag throws, domino knockbacks, wall-slams, and steel-jacket ricochets—wired together through a **Rewireable Procedural Choreography Circuit** that replaces static perks and elemental magic.

### 2.2 Non-Negotiable Design Pillars
1. **Zero-Magic Physical Action:** No chain lightning, frost novas, fireballs, or fantasy spells. All crowd control and burst damage derive from kinetic impulse, over-penetration, ballistics, stagger, and street hazards.
2. **Anti-Meta Rewireable Choreography Circuit:** Every level-up synthesizes brand-new `Trigger -> Physical Action + Trade-Off` nodes. Players drag and reorder nodes in a 4-to-6-slot execution chain, making build mastery about live *choreography engineering* rather than memorizing a static wiki meta.
3. **Telegraphed Spatial Combat:** Enemies paint explicit ground telegraphs and interact with physical cover, oil slicks, vehicles, and walls—eliminating "walk in a wide circle" autopilot gameplay.

### 2.3 Core Run Loop

```mermaid
flowchart LR
    A["Act 1: Street Scavenge (4x4 City Grid)"] --> B["Combat & Circuit Chains"]
    B --> C["XP Level-Up: Synthesize 3 Nodes"]
    C --> D["Draft / Regen (-15 HP) / Rewire Slots"]
    D --> B
    B --> E["6 Extraction Components Collected"]
    E --> F["Act 2: Noise-Driven Lift Push"]
    F --> G["Act 3: Rooftop Holdout (65s + Apex Threat)"]
    G --> H["Chopper Extraction / Run Summary"]
```

---

## 3. World, Narrative & Presentation Spec (Decoupled Data Layer)

### 3.1 Setting & Three-Act Pacing
- **Environment:** Rain-slicked metropolitan quarantine sector under military containment lockdown: 4x4 city blocks, narrow service alleys, stalled vehicles, oil slicks, fuel drums, and a high-rise extraction rooftop.
- **Act 1 (Street Scavenge):** Navigate sightlines and alley chokepoints to recover 6 extraction components before the containment strike timer expires.
- **Act 2 (Extraction Push):** Gunfire and vehicle detonations escalate horde density; fight back to the central cargo lift.
- **Act 3 (Rooftop Holdout):** Survive 65 seconds on an exposed helipad with 4 HVAC cover blocks against telegraphed elites and an Apex Infected threat.

### 3.2 Decoupled Content Schema
All narrative text, district labels, character kits, and weapon names live in static JSON/data tables so theme and story can be swapped without touching simulation or circuit code:

```json
{
  "themeId": "urban_quarantine_v1",
  "world": {
    "objectiveItemSingular": "Lift Fuse",
    "objectiveItemPlural": "Lift Fuses",
    "buildingLabels": ["DINER", "PAWN", "PARKING", "CLINIC", "LIQUOR", "TRANSIT"]
  },
  "specialists": [
    {
      "id": "courier",
      "displayName": "Street Courier",
      "tacticalSkill": "combat_slide",
      "ultimateSkill": "adrenaline_rush",
      "baseStats": { "maxHp": 100, "speed": 235, "slideCooldown": 2.0 }
    }
  ]
}
```

### 3.3 Camera & 2.5D Projection Math
- **Vite Prototype (Blank-Polygon Greybox, Canvas 2D Oblique Projection):**
  - All Phase 1 entities, buildings, cars, telegraphs, and impacts are rendered strictly as **blank geometric polygons and primitive shapes** (no sprites or final art assets) so mechanics, knockback feel, and circuit readability can be tuned at maximum speed.
  - World coordinates `(x_w, y_w, z_w)` project to screen space as:
    $$x_s = x_w - \text{cam}_x, \quad y_s = (y_w - \text{cam}_y) \cdot 0.72 - z_w$$
  - Buildings extrude vertically by `h_roof` (`64px`–`110px`), parked cars by `22px`, and entities cast offset ground drop-shadows to preserve depth cues for wall-slams and telegraphs.
- **Godot 4 Production (`Camera3D`):**
  - Angled perspective/orthographic-hybrid rig: `pitch = -54 deg`, `FOV = 38 deg`, smooth spring-damper follow (`lambda = 10.0`), trauma-based screen shake.

---

## 4. Controls, Targeting & Player State Machine

### 4.1 Unified Input Abstraction (`InputAction`)

| `InputAction` | PC (Keyboard/Mouse) | Steam Deck (Gamepad) | iOS (Touch) |
|---|---|---|---|
| `MOVE` | `WASD` / Arrows | Left Stick | Left Virtual Stick |
| `AIM_PRIMARY` | Mouse Cursor (or Auto-Aim) | Right Stick (or Auto-Aim) | Right Stick / Auto-Aim |
| `FIRE` | `LMB` / Auto-Fire | `RT` / Auto-Fire | Auto-Fire on Aim / Toggle |
| `TACTICAL_SLIDE` | `Space` / `E` | `A` / `LB` | Slide Button |
| `RELOAD_OR_THROW` | `R` | `X` | Reload Button |
| `CQC_ACTION` | `Q` / `F` | `B` / `RB` | CQC Button |
| `ULTIMATE` | `Shift` / `V` | `Y` | Ult Button |
| `CIRCUIT_OVERLAY` | `Tab` | `Select` / `Menu` | Loadout HUD Pill |

### 4.2 Auto-Aim Target Priority Score
When **Auto-Aim** is enabled (default on iOS, toggleable on PC/Deck), target selection evaluates nearby enemies within `weapon.effectiveRange`:
$$\text{Score}(z) = \frac{1000}{\text{dist}(p, z) + 40} + w_{\text{telegraph}} \cdot \mathbf{1}_{\text{telegraphing}}(z) + w_{\text{stagger}} \cdot \mathbf{1}_{\text{staggered}}(z)$$
with `w_telegraph = 12.0` and `w_stagger = 4.0`, prioritizing imminent lungers and close threats over distant walkers.

### 4.3 Player State Machine

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> MOVE : "Input |v| > 0"
    MOVE --> IDLE : "Input |v| == 0"
    IDLE --> SLIDE : "TACTICAL_SLIDE (CD == 0)"
    MOVE --> SLIDE : "TACTICAL_SLIDE (CD == 0)"
    SLIDE --> MOVE : "t >= 0.18s"
    IDLE --> CQC_SHOVE : "CQC_ACTION (CD == 0)"
    MOVE --> CQC_SHOVE : "CQC_ACTION (CD == 0)"
    CQC_SHOVE --> GRAPPLE_SHIELD : "Hit Staggered Target & Hold"
    CQC_SHOVE --> MOVE : "t >= 0.16s"
    GRAPPLE_SHIELD --> MOVE : "Release (Hurl) or Timeout (2.5s)"
    MOVE --> RELOAD : "RELOAD_OR_THROW"
    RELOAD --> MOVE : "t >= reloadTime"
    IDLE --> DEAD : "hp <= 0"
    MOVE --> DEAD : "hp <= 0"
    SLIDE --> DEAD : "hp <= 0"
```

- **I-Frame Preservation Invariant:** Activating `SLIDE` never shortens existing hurt invulnerability:
  $$\text{invulnTimer} = \max(\text{invulnTimer}, \text{slideInvulnDuration})$$

---

## 5. Physical-Action Combat Specification (Physics & Math)

### 5.1 Entity Mass & Velocity Impulse Model
Every dynamic body (`Player`, `Zombie`, `VolatileDrum`, `PushableDumpster`) tracks position `(x, y)`, velocity `(vx, vy)`, `mass`, and `staggerTimer`.

| Entity | Radius (`px`) | Mass (`kg` eq.) | Base Speed (`px/s`) |
|---|---|---|---|
| Player | `15` | `75` | `235` |
| Walker | `14` | `70` | `88–112` |
| Sprinter | `12` | `55` | `152–174` |
| Lunger | `14` | `75` | `95` (Lunge: `520`) |
| Riot Bruiser | `21` | `150` | `58` |
| Volatile Carrier | `16` | `85` | `82` |

- **Impulse Application:**
  $$\vec{v} \leftarrow \vec{v} + \frac{J}{m} \hat{d}$$
- **Exponential Ground Friction (per frame `dt`):**
  $$\vec{v} \leftarrow \vec{v} \cdot e^{-k_{\text{drag}} \cdot dt}$$
  where `k_drag = 8.5` on dry asphalt and `k_drag = 1.5` (`~0.18x` grip) on **Oil Slicks**.

### 5.2 Domino Knockback & Wall-Slam Mechanics
- **Domino Threshold:** An enemy moving with speed $|\vec{v}| \ge V_{\text{DOMINO}}$ (`260 px/s`) becomes an active kinetic projectile (`dominoDepth <= 3`).
- **Domino Collision Transfer:** On circle-circle overlap with stationary/slower enemy `b`:
  $$\vec{v}_b \leftarrow \vec{v}_b + 0.75 \cdot \vec{v}_a \cdot \frac{m_a}{m_b}, \quad \vec{v}_a \leftarrow 0.35 \cdot \vec{v}_a$$
  Target `b` receives impact damage `0.15 * m_a * (|v_a| / 100)` and `staggerTimer = max(staggerTimer, 0.5s)`.
- **Wall-Slam Resolution:** When resolving collision against a static AABB (building, pillar, parked car) with surface normal $\hat{n}$, compute normal impact speed $v_n = -\vec{v} \cdot \hat{n}$. If $v_n \ge V_{\text{SLAM}}$ (`220 px/s`):
  1. Apply **Wall-Slam Crush Damage**:
     $$D_{\text{slam}} = \text{round}\left(0.18 \cdot m \cdot \frac{v_n}{100} \cdot \text{slamMult}\right)$$
  2. Set `staggerTimer = 1.4s`.
  3. Trigger `35ms` micro hit-stop, concrete/spark particle burst, and emit `Event.WALL_SLAM`.

### 5.3 Gun-Fu Ballistics & Street Hazards
- **Over-Penetration:** Bullet carries `penetration` integer; each body pierced decrements `penetration` by `1` and scales remaining damage by `0.85`.
- **Steel-Jacket Ricochet:** On static AABB/perimeter hit with `bouncesLeft > 0`, reflect velocity across collision normal $\vec{v}' = \vec{v} - 2(\vec{v} \cdot \hat{n})\hat{n}$, decrement `bouncesLeft`, clear `hitIds` so the reflected round can strike new or bounced targets.
- **Point-Blank Stagger:** Hits at distance $d \le 160\text{ px}$ apply `pointBlankStaggerMult` and trigger `CLOSE_RANGE` circuit hooks.
- **Empty-Mag Throw:** Triggering `RELOAD_OR_THROW` when `ammo == 0` launches a spent-mag projectile (`speed = 680 px/s`, `damage = 18`, `stagger = 1.1s`) along `aimAngle` and emits `Event.EMPTY_MAG_THROW`.
- **Kick-Reload:** Executing `CQC_SHOVE` against a `STAGGERED` enemy triggers instant reload (`ammo = maxAmmo`) if a `Kick-Reload` node is active.
- **Street Hazards:**
  - **Oil Slicks:** Circle zones (`r = 75 px`) reducing `k_drag` to `1.5`, causing Sprinters to overshoot and collide.
  - **Fuel Drums & Leaking Cars:** Destructible props (`hp = 60` / `140`). At `0 HP`, detonate in `r = 150 px` with linear falloff `maxDmg * (1 - d / r)` and radial impulse `J = 42000`.

---

## 6. Procedural Choreography Circuit (TDD & Data Schemas)

### 6.1 Circuit Topology & Data Schemas
The player equips up to `MAX_CIRCUIT_SLOTS = 6` (starting with `4`, expandable via milestones) ordered nodes:
`[SLOT 0] -> [SLOT 1] -> [SLOT 2] -> [SLOT 3] -> [SLOT 4] -> [SLOT 5]`

```ts
type Rarity = 'common' | 'rare' | 'obsidian';

type TriggerEvent =
  | 'PASSIVE'
  | 'ON_SLIDE'
  | 'ON_RELOAD'
  | 'ON_EMPTY_MAG_THROW'
  | 'ON_CQC_SHOVE'
  | 'ON_WALL_SLAM'
  | 'ON_STAGGER'
  | 'ON_KILL'
  | 'LOW_MAG'
  | 'HIGH_STREAK'
  | 'CLOSE_RANGE';

interface ActionSpec {
  id: string;                 // e.g. 'domino_impulse', 'wall_slam_crush', 'kick_reload', 'steel_ricochet'
  value: number;              // rolled scalar (boosted 1.35x if drawback != null)
  emitsEvent: TriggerEvent | null; // downstream event emitted when this action fires
}

interface DrawbackSpec {
  id: string;                 // e.g. 'smaller_mag', 'wider_spread', 'reduced_healing', 'lower_max_hp'
  prefix: string;
  value: number;
  line: string;
}

interface CircuitNode {
  id: string;
  signature: string;          // `${inputTrigger}:${action.id}`
  rarity: Rarity;
  name: string;
  tag: string;
  inputTrigger: TriggerEvent;
  action: ActionSpec;
  drawback: DrawbackSpec | null;
  positiveLines: string[];
  negativeLines: string[];
  icdMs: number;              // internal cooldown (default 150ms)
  lastFiredAtMs: number;
}
```

### 6.2 Circuit Execution Engine & Loop Prevention
When a gameplay event `E` occurs at timestamp `nowMs`:
1. Initialize dispatch context `{ depth: 0, visitedNodeIds: new Set(), targetEntity, originPos }`.
2. Scan `circuit.slots` in order `0 .. N-1`.
3. A slot `node` fires if and only if:
   - `node.inputTrigger === E`
   - `!ctx.visitedNodeIds.has(node.id)`
   - `nowMs - node.lastFiredAtMs >= node.icdMs`
   - `ctx.depth < MAX_CHAIN_DEPTH` (`4`)
4. Mark `ctx.visitedNodeIds.add(node.id)` and `node.lastFiredAtMs = nowMs`.
5. Execute `node.action`. If `node.action.emitsEvent !== null`, recursively dispatch `(node.action.emitsEvent, { ...ctx, depth: ctx.depth + 1 })`.
- **Termination Guarantee:** Because `visitedNodeIds` prevents any node from firing more than once per root event and `MAX_CHAIN_DEPTH = 4` bounds recursion, cyclic or self-referential player wiring can **never** infinite-loop.
- **Timed Buff Cap:** Temporary buffs granted by event nodes (e.g., `On Kill` speed or damage) are capped at `MAX_BUFF_STACKS = 3` per effect ID and refresh duration on re-trigger.

### 6.3 Compatibility Matrix & Hard Stat Clamps
- **Compatibility:** Every `ActionSpec` declares `allowedTriggers` and `incompatibleDrawbacks` (e.g., `mag_size` cannot pair with `smaller_mag`; `move_speed` cannot pair with `slower_move`).
- **Real Healing Trade-Off:** `reduced_healing` (`-30%` to `-45%` medkit and syphon healing) replaces no-op regen penalties.

| Stat | Clamp Invariant | Purpose |
|---|---|---|
| `fireRateMult` | `>= 0.25` | Prevents frame-rate-bound firing exploits |
| `reloadMult` | `>= 0.35` | Prevents 0ms reload soft-locks |
| `maxHp` | `>= 40` | Prevents 1-HP unplayable states |
| `speed` | `>= 130 px/s` | Guarantees player can out-space Walkers |
| `dashCooldownMax` | `>= 0.45s` | Prevents infinite i-frame slide spam |
| `dashInvulnDuration` | `>= 0.08s` | Guarantees minimum slide safety window |
| `maxAmmo` | `>= 2` | Prevents 0-ammo soft-locks |
| `healingMult` | `>= 0.45` | Keeps medkits/syphon meaningful |
| `extraPellets` | `<= 10` | Caps per-shot projectile budget |

### 6.4 Live Synergy Highlighting, `REGEN DRAFT` & `MUTATING LOADOUT`
- **Live Synergy Highlighting (`O(N)`):** For each candidate card in a draft:
  - Check if `candidate.inputTrigger` matches any `slot.action.emitsEvent` currently in `circuit.slots` -> badge `[FEEDS FROM: Slot #i]`.
  - Check if `candidate.action.emitsEvent` matches any `slot.inputTrigger` -> badge `[TRIGGERS: Slot #j]`.
- **`REGEN DRAFT`:** Costs `15 HP` (locked when `player.hp <= 25`), synthesizes 3 fresh cards excluding the current draft's signatures, and plays `sfx.regenDraft()` without re-triggering `sfx.levelUp()`.
- **`MUTATING LOADOUT` (Obsidian Modifier):** On every Golden Gear / Lift Fuse pickup and on Rooftop transition, `mutatePerks()` replaces every node in `circuit.slots` with a newly synthesized node of matching rarity and recomputes `player` stats cleanly from `baseStats`.

---

## 7. Enemy Roster, AI & Spatial Performance

### 7.1 Enemy Archetypes

| Archetype | HP Scale | Mass | Speed | Telegraph / Behavior | Primary Counterplay |
|---|---|---|---|---|---|
| **Walker** | `36` | `70` | `88–112` | Direct pursuit, grabs at contact | Slide trip, Domino bowling |
| **Sprinter** | `24` | `55` | `152–174` | Fast flanker; slips on Oil Slicks (`0.18x` drag) | Oil traps, point-blank stagger |
| **Riot Bruiser** | `135` | `150` | `58` | Frontal armor (`0.5x` non-pierce damage) | Over-penetration, Wall-Slam, CQC kick |
| **Lunger** | `48` | `75` | `95 / 520` | `0.65s` windup + red ground lane telegraph, then pounces | Side-slide or mid-lunge Shoulder-Check into wall |
| **Volatile Carrier** | `42` | `85` | `82` | Explodes on death or high-speed Wall-Slam (`r = 110 px`) | Shove/kick into enemy cluster |
| **Apex Boss (Rooftop)** | `1400` | `300` | `78` | Telegraphed charge lanes + radial shockwave slam | HVAC cover, Wall-Slam windows, Adrenaline Ult |

### 7.2 Spatial Hash Grid (`cellSize = 128 px`)
To keep `O(N)` performance from 200 zombies (Vite) up to 1,000+ zombies (Godot 4):
- Rebuild a flat `SpatialHashGrid(128)` once per physics tick.
- Bullet hit checks, Domino body-to-body collisions, and zombie soft-separation query only the `3x3` neighborhood cells around each entity instead of scanning all `zombies[]`.

---

## 8. Software Architecture & Godot 4 Port Mapping

### 8.1 Acyclic Module Dependency DAG (Vite Prototype)

```mermaid
flowchart LR
    CONST["config/constants.js"] --> STATE["core/state.js"]
    CONST --> PERK["systems/perkSynthesizer.js"]
    CONST --> PHYS["systems/physics.js"]
    WEAP["systems/weapons.js"] --> PERK
    WEAP --> PLAYER["entities/player.js"]
    PERK --> PLAYER
    PHYS --> PLAYER
    PHYS --> COMBAT["systems/combat.js"]
    STATE --> WORLD["systems/world.js"]
    STATE --> COMBAT
    STATE --> RENDER["systems/renderer.js"]
    STATE --> HUD["ui/hud.js"]
    PLAYER --> WORLD
    WORLD --> COMBAT
    HUD --> INPUT["ui/input.js"]
    COMBAT --> MAIN["main.js"]
    RENDER --> MAIN
    INPUT --> MAIN
```

- **Key Seam Rule:** `physics.js` owns AABB collision, impulse integration, Domino transfer, and Wall-Slam detection—eliminating circular imports between `player.js` and `world.js`.

### 8.2 Vite Prototype -> Godot 4 (GDScript) Port Mapping

| Prototype Module (`src/`) | Godot 4 Target | Notes |
|---|---|---|
| `config/constants.js` | `autoload/GameConfig.gd` | Typed constants & `STAT_CLAMPS` |
| `core/state.js` | `autoload/RunState.gd` + Signals | Signal bus replaces `game.callbacks` |
| `systems/perkSynthesizer.js` | `core/PerkSynthesizer.gd` (`RefCounted`) | Pure logic, tested with **GUT** |
| `systems/circuit.js` | `core/ChoreographyCircuit.gd` | Ordered slot array + `MAX_CHAIN_DEPTH` |
| `systems/weapons.js` | `resources/WeaponData.gd` (`.tres`) | Data-driven weapon + affix resources |
| `systems/physics.js` | `CharacterBody2D` / `3D` + `ImpulseSolver.gd` | Native physics + custom Domino/Wall-Slam |
| `systems/renderer.js` | `Camera3D` + `DirectionalLight2D/3D` + Shaders | Wet-asphalt reflections & muzzle lights |
| `ui/hud.js` & `ui/input.js` | `Control` scenes + `InputMap` | Native gamepad/Steam Deck & iOS touch |
| Steam / iOS Packaging | `GodotSteam` + GitHub Actions macOS Runner | Achievements, Cloud Saves, Xcode signing |

---

## 9. Verification, Telemetry & Balancing Plan

### 9.1 Automated Test Invariants (`Vitest` in Prototype / `GUT` in Godot 4)
1. **Synthesis Fuzzing (`1,000+` cards):** Zero `NaN`/`undefined`, zero incompatible `(effect, drawback)` pairs, rarity drawback rates (`0%` Common, `~50%` Rare, `100%` Obsidian).
2. **Circuit Loop Safety:** Firing an event on a 6-slot worst-case cyclic circuit always terminates within `<= 6` node executions and `depth <= 4`.
3. **Stat Clamp Stress Test:** Installing 30 Obsidian drawback cards never violates any `STAT_CLAMPS` floor/ceiling.
4. **Physics Bounds:** Domino propagation never exceeds `dominoDepth = 3`; Wall-Slam only triggers when $v_n \ge 220\text{ px/s}$; `SLIDE` never reduces existing hurt `invulnTimer`.

### 9.2 Playtest Balance KPIs
- **Draft Diversity:** No single `inputTrigger:action` pair exceeds `15%` pick rate across 20 test runs.
- **Chain Engagement:** Players trigger `>= 2`-node circuit chains at least 4 times per minute of active combat.
- **Run Pacing:** Average scavenge + extraction run completes in `4.5–6.0` minutes (accelerated clock) with `>= 1` `REGEN DRAFT` or circuit rewire decision per run.
