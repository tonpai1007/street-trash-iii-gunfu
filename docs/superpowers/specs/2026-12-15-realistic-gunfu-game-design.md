# GDD + TDD: Realistic Urban Gun-Fu Horde Roguelite

## 1. Document Control & Metadata

| Field | Value |
|---|---|
| **Document ID** | `GDD-TDD-001` |
| **Version** | `1.6` |
| **Status** | `As-Built 3D Isometric Prototype Specification` |
| **Working Title** | `STREET TRASH III: DEZOMBIFIER` (Narrative/Theme Decoupled) |
| **Genre** | Isometric / Angled-MOBA Physical-Action Horde Roguelite |
| **Target Platforms** | Web / PWA (Desktop & Mobile Touch), Steam (PC / Steam Deck), iOS (App Store) |
| **Prototype Stack** | Vite + Three.js (True 3D Orthographic Isometric) + Vanilla ES Modules + Web Audio + PWA (`sw.js`) + Vitest |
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
4. **Weighted, Grounded Action:** Every verb carries wind-up, mass and consequence. Style rewards precision, variety and risk, never input spam. No air-juggling, anime flips or damage-sponge dummies that ignore physics.
5. **Survival Pressure:** Wounds, infection, stamina and scarce supplies mean every mistake leaves a mark. Grabs are dangerous and the horde is never free to wade through.

### 2.3 Core Run Loop

```mermaid
flowchart LR
    A["Act 1: Street Scavenge (3x2 Sector Ring)"] --> B["Combat & Circuit Chains"]
    B --> C["XP Level-Up: Synthesize 3 Nodes"]
    C --> D["Draft / Regen (-15 HP) / Rewire Slots"]
    D --> B
    B --> E["4 Lift Fuses Collected"]
    E --> F["Act 2: Noise-Driven Lift Push"]
    F --> X{"Lift: Bank or Push?"}
    X -->|Bank| H["Run Summary / Scrap"]
    X -->|Push x1.5| G["Act 3: Rooftop Holdout (60s + Apex Threat)"]
    G --> H
```

---

## 3. World, Narrative & Presentation Spec (Decoupled Data Layer)

### 3.1 Setting & Three-Act Pacing
- **Environment:** Rain-slicked metropolitan quarantine sector under military containment lockdown: 4x4 city blocks, narrow service alleys, stalled vehicles, oil slicks, fuel drums, and a high-rise extraction rooftop.
- **Act 1 (Street Scavenge):** Navigate sightlines and alley chokepoints to recover 4 lift fuses before the containment strike timer expires.
- **Sector Loop:** the street is a 3x2 ring of 6 themed sectors. Crossing an edge swaps the scene to the next sector while the horde, loot and hazards slide with the player (the world reads endless without unbounded coordinates). Sectors 2 and 5 are Hot Zones: faster spawns and richer drops.
- **Act 2 (Extraction Push):** Gunfire and vehicle detonations escalate horde density; fight back to the central cargo lift, then choose to bank the run or push to the rooftop.
- **Act 3 (Rooftop Holdout):** Survive 60 seconds on an exposed helipad with 4 HVAC cover blocks against telegraphed elites and an Apex Infected threat.

### 3.2 Starting Specialists (`src/core/specialists.js`)
All narrative text, district labels, character kits, and weapon names live in static data tables so theme and story can be swapped without touching simulation or circuit code:

| Specialist | `id` | `hpMult` | `speedMult` | `reloadMult` | Starting Bottles |
|---|---|---:|---:|---:|---:|
| Street Operator | `operator` | `1.00x` | `1.00x` | `1.00x` | `0` |
| Ex-Bouncer | `brute` | `1.25x` | `0.90x` | `1.10x` | `0` |
| Ex-Courier | `scout` | `0.85x` | `1.12x` | `0.90x` | `2` |

- **Invariants:** Specialist `hpMult` and Safehouse `runBonusHp` (Trauma Kit) persist across `pickNode()` and `switchSpecialist()`. Each specialist's starting bottle bonus is granted at most once per run (`specialistBottleGrants`).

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
| `FOCUS_BURST` | `X` | `LT` | Focus Button |
| `BARRICADE` | `C` | — | Build Button |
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
- **Empty-Mag Throw:** Triggering `RELOAD_OR_THROW` when `ammo == 0` launches a spent-mag projectile (`speed = 20 u/s`, `damage = 10`, `stagger = 0.5s`) along `aimAngle` and emits `Event.EMPTY_MAG_THROW`. If reserve ammo for the active weapon is `0`, the mag throw still fires without locking the player into a phantom reload timer.
- **Firearm Roster (`src/systems/weapons.js`):**

| Firearm | `id` | Damage × Pellets | Rate (`/s`) | Mag | Reload (`s`) | Pen Bonus | Reserve Cap |
|---|---|---:|---:|---:|---:|---:|---:|
| 9MM TACTICAL | `pistol_9mm` | `24 × 1` | `4.0` | `12` | `1.4` | `0` | `96` |
| 12G BREACHER | `breacher_12g` | `13 × 5` | `1.3` | `5` | `1.8` | `0` | `30` |
| PDW-9 AUTO | `pdw_9` | `14 × 1` | `7.0` | `24` | `1.6` | `0` | `120` |
| 308 DMR | `rifle_308` | `55 × 1` | `1.8` | `8` | `2.0` | `+2` | `48` |
| `.357 MAGNUM` | `revolver_357` | `65 × 1` | `1.9` | `6` | `2.2` | `+1` | `24` |

- **Ammo Pickup Parity:** Ammo drops always grant `9MM` reserve plus a scaled refill for the currently equipped non-9mm firearm (`12G`, `PDW-9`, `308`, or `.357`). `grantKineticAmmo()` refills all four special reserves including `.357`.
- **Kick-Reload:** Executing `CQC_SHOVE` against a `STAGGERED` enemy triggers instant reload (`ammo = maxAmmo`) if a `Kick-Reload` node is active.
- **Street Hazards:**
  - **Oil Slicks:** Circle zones (`r = 75 px`) reducing `k_drag` to `1.5`, causing Sprinters to overshoot and collide.
  - **Fuel Drums & Leaking Cars:** Destructible props (`hp = 60` / `140`). At `0 HP`, detonate in `r = 150 px` with linear falloff `maxDmg * (1 - d / r)` and radial impulse `J = 42000`.

### 5.4 Signature Combat Mechanics (Weight-First Action)

**Weight-First Principle:** this is grounded, cinematic gun-fu, not arcade anime. Every verb has wind-up, weight and consequence, and the style system rewards precision, variety and risk rather than input spam. No air-juggling, no anime flips, no damage-sponge dummies that ignore physics. Timings are tuned slow and readable; the player should feel the mass of every action.

#### 5.4.1 Perfect-Dodge Time Dilation ("Witch Time")

- **Trigger:** `SLIDE` i-frames begin within `PERFECT_DODGE_WINDOW = 0.12s` of a telegraphed attack's impact.
- **Effect:** enemy and enemy `acid` projectile timescale `0.35` for `0.45s`; the player and player projectiles (bullets, thrown mags, bottles) stay at `1.0`.
- **Reward:** `+15 FLOW`, `adrenaline += 1`, variety window refreshed.
- **Gate:** once per `6s`, or costs one `adrenaline` charge.
- **Presentation:** desaturation, vignette, one bass hit.
- **Invariant:** only triggers while `player.invulnTimer > 0`; a given telegraph can trigger it once.

#### 5.4.2 Grapple & Hurl (Zombie as Ammunition)

- **Grab:** a `STAGGERED` enemy within `GRAB_RANGE = 40px` enters the existing `GRAPPLE_SHIELD` state for up to `2.5s`.
- **Shield:** soaks one hit using the grabbed enemy's remaining `hp`; player movement is `0.8x` while holding.
- **Hurl:** release launches the body at `620 px/s` along aim; it carries the grabbed enemy's `mass` and counts as a Domino projectile, inheriting `dominoDepth`.
- **Impact:** $D = \text{round}(0.20 \cdot m \cdot (v/100))$ on the first body hit, plus normal Domino transfer.
- **FLOW:** `grab +5`, `hurl_kill +18`; a hurl-triggered Domino awards its normal `domino` FLOW.
- **Cancels:** grabbing cancels reload; hurl cancels into `SLIDE`.

#### 5.4.3 Improvised Weapons

Street props are pickups that replace the primary weapon until broken or emptied; the gun then returns.

| Weapon | Reach | Arc | Impulse `J` | Durability | `moveId` |
|---|---|---|---|---|---|
| Folding Chair | `2.4 u` | `0.96 rad` | `900` | `3` | `chair_smash` |
| Steel Pipe | `2.1 u` | `0.61 rad` | `520` | `5` | `pipe_strike` |
| Fire Axe | `2.6 u` | `0.70 rad` | `1100` | `4` | `axe_chop` |
| Machete | `2.2 u` | `0.70 rad` | `300` | `6` | `machete_slash` |
| Sawed-Off (1 shell) | `9.0 u` | `0.35 rad` | `700` | `1` | `shotgun_last` |

- Each weapon is a distinct `moveId`, so scavenging feeds the variety economy of §6.5 directly.
- A shattered bottle also emits a noise ping (§5.3).

#### 5.4.4 Precision Parry

- `CQC_SHOVE` pressed during a melee enemy's wind-up:
  - **Perfect** (`120ms`): deflect, `staggerTimer = 1.2s`, `+20 FLOW`, `0.5s` counter window.
  - **Good** (`220ms`): block, no damage, small pushback.
  - **Miss:** normal shove.
- White/yellow telegraphs are parryable; red telegraphs must be dodged. Color is the contract.

#### 5.4.5 Notoriety (Heat)

- Rank `SAVAGE`+: spawn rate `+25%`, sprinter share `+10%`.
- Rank `LEGEND`: one elite per wave.
- Rank `ICON`: one extra elite.
- Notoriety follows the current rank and decays with it: the style meter is also a difficulty dial the player opts into.

### 5.5 Stamina & Commitment

- `STAMINA_MAX = 100`, regen `20/s` after a `0.6s` delay; regen scales `1.15x` at `SHARP`+ and `1.3x` at `RELENTLESS`+.
- Costs: slide `28`, shove `22`, parry `18`, melee light/heavy/finisher `8/12/16`.
- Slide i-frames `0.12s`; slide stagger `0.45s`.
- **Cancel windows:** a shove, finisher or parry opens a short window where slide ignores its cooldown; a slide opens a CQC window. Consumed cancels award `cancel_chain` FLOW.
- A perfect parry opens a CQC cancel so the `0.5s` counter window is actually usable inside the `0.65s` CQC cooldown.

### 5.6 Wounds & Infection

- Every second grab tick bites: `bleedTimer = 5s` (`1.5 HP/s`) and `infection += 20`.
- At `100` infection (`TURNING`) the player loses `1.5 HP/s` until death or treatment.
- Medkits restore HP, stop bleeding and remove `30` infection.
- Wound deaths keep `25%` of the unbanked score, same as any death.

### 5.7 Knockdown & Stomp

- Wall-slams knock non-boss enemies down for `1.6s`; a melee finisher knocks them down for `1.4s`.
- Downed enemies cannot move, attack or grab, and are skipped by contact damage.
- CQC on a downed enemy is an instant STOMP (`+25` FLOW) with priority over finisher/shield prompts.

### 5.8 Melee Combo Strings

- Every improvised weapon chains light -> heavy -> finisher:
  - Damage `0.7x / 1.0x / 1.6x`
  - Impulse `0.7x / 1.0x / 1.5x`
  - Stagger `0.5s / 0.9s / 1.3s`
  - Recovery `0.28s / 0.38s / 0.5s`
  - Stamina `8 / 12 / 16`
- The string resets after `1.2s` without a swing; each stage is a distinct `moveId` for the variety economy.

### 5.9 Directional Danger

- Contact from behind deals `1.5x` damage or latches a `1.6s` grab (front grabs are `1.1s`).
- Shove impulse follows the aim direction.
- Flank hits on non-bruiser enemies deal `+30%`.
- Three or more zombies within `2.4` units slows movement `15%`.

### 5.10 Focus Burst

- At `SHARP`+ holding `50+` composure, `FOCUS_BURST` spends `50` for `2s` of `0.4x` enemy and enemy `acid` projectile time while the player and player projectiles stay at full speed.
- Stacks multiplicatively with Witch Time.

### 5.11 Struggle, Corpses & Barricades

- **Grab struggle:** breaking free costs `20` stamina. Without stamina, CQC shaves `0.2s` off the grab timer but does not release you.
- **Corpse piles:** kills leave corpses (cap `24`). Standing on one slows movement `18%`; bullets destroy them (`hp = max(12, maxHp * 0.4)`).
- **Barricades:** `C` places a solid `3.2 x 0.8` obstacle where you aim, spending a charge (`1` base, `+1` per BARRICADE KIT workshop rank, max `3`). Placement is rejected when overlapping geometry or outside the arena, and is unavailable on the rooftop. A barricade persists in the sector where it was built.

### 5.12 Panic, Knockdown & Limb Wounds

- **Panic:** `0-100`. `+25` on damage, `+20` on grab, `+15` on bite; decays `6/s`. Aim spread penalty is `panic/100 * (1 - composure/100 * 0.6) * 0.14` plus `0.02` per head-wound level. Painkillers zero it.
- **Knockdown:** a hit of `20+` damage knocks the player down for `1.4s` with `0.7s` of i-frames; movement and actions are locked. `SPACE` attempts a get-up QTE: inside the `0.2-0.5s` remaining window the player stands with `0.4s` invuln; outside it slips and gains `0.15s`.
- **Limb wounds:** `arm / leg / head`, severity `0-2`. Bites apply one, cycling slots. Leg: `-10%` speed per level; arm: `+20%` reload per level; head: `+0.02` spread per level. Medkits reduce the worst wound by 1.

### 5.13 Gun Jams & Consumables

- **Condition & jams:** weapon condition starts at `100` and drops `0.35` per shot. Below `60`, each shot has a `((100 - condition)/100) * 5%` jam chance. A jammed gun cannot fire. `R` runs a jam-clear QTE over `0.9s`: pressing inside the `42%-68%` progress zone clears it (costs `10` condition); otherwise the timer is pushed back `0.15s` and the QTE loops.
- **Consumables:** `bandage` stops bleeding, `painkillers` zeroes panic, `adrenaline` grants `2s` of Focus. They drop from kills, with higher odds in hot zones and from elites.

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
  | 'CLOSE_RANGE'
  | 'ON_RANK_UP'
  | 'ON_RANK_DOWN'
  | 'ON_FINISHER'
  | 'ON_DOMINO_KILL';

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

### 6.5 Choreography Rating (COMPOSURE Meter -> Style Rank)

The Choreography Rating is the **performance layer** of the circuit: it scores how expressively the player chains physical verbs. It promotes the prototype's existing `player.flow` meter (`0-100`, decay after `2.6s`) from a flat momentum bar into a ranked, variety-sensitive score multiplier.

#### 6.5.1 Rank Ladder

| Rank | FLOW | Score Mult | Speed Mult | Reload Mult |
|---|---|---|---|---|
| `SHAKEN` | `0-19` | `1.00x` | `1.00` | `1.00` |
| `STEADY` | `20-39` | `1.15x` | `1.00` | `1.00` |
| `SHARP` | `40-59` | `1.35x` | `1.05` | `1.05` |
| `LOCKED` | `60-79` | `1.60x` | `1.12` | `1.15` |
| `RELENTLESS` | `80-94` | `2.00x` | `1.22` | `1.15` |
| `UNBROKEN` | `95-100` | `2.50x` | `1.30` | `1.20` |

`HOT` / `OVERDRIVE` remain as aliases (`HOT` = `SHARP`+, `OVERDRIVE` = `RELENTLESS`+) so existing HUD classes and tuning hooks at `40` / `80` keep working.

#### 6.5.2 Move IDs & Variety Economy

Every FLOW award carries a `moveId`. Repeats of the same `moveId` inside `VARIETY_WINDOW_MS = 4500` decay:

| Repeat in window | 1st | 2nd | 3rd | 4th | 5th+ |
|---|---|---|---|---|---|
| Award scale | `1.0` | `0.6` | `0.3` | `0.1` | `0` |

A fresh `moveId` (not yet used in the current window) also earns a `+2` FLOW variety bonus.

```ts
interface StyleMoveState {
  moveId: string;
  lastUsedAtMs: number;
  repeatCount: number; // reset when nowMs - lastUsedAtMs > VARIETY_WINDOW_MS
}
```

#### 6.5.3 Award Table

| `moveId` | Source event | Base FLOW |
|---|---|---|
| `shot_kill` | bullet kill | `8` |
| `point_blank` | kill at `d <= 160 px` | `12` |
| `overpenetration` | each extra body pierced | `10` |
| `ricochet_hit` | bounced round hits | `12` |
| `slide_trip` | slide trips enemy | `10` |
| `cqc_shove` | CQC shove connects | `10` |
| `finisher` | point-blank finisher | `35` |
| `wall_slam` | wall-slam crush | `20` |
| `domino` | domino collision | `15` |
| `mag_throw_hit` | empty-mag hits | `20` |
| `active_reload` | perfect active reload | `25` |
| `drum_detonation` | drum/car explosion kill | `18` |
| `kick_reload` | kick-reload | `18` |
| `boss_crash` | boss wall crash | `40` |
| `bottle_throw` | bottle thrown | `5` |

Values already present in the prototype are preserved; the table only formalizes them.

$$\text{award} = \text{base} \cdot \text{repeatScale} + (\text{fresh} ? 2 : 0)$$

#### 6.5.4 Decay, Risk & Rank Loss

- Decay delay `3.5s`, then `-8 FLOW/s` (weight-first pacing; retuned from the prototype's `2.6s` / `11`).
- **On player damage:** `flow -= 25`, the variety window resets, and the decay delay refreshes. Taking a hit is always worse than not taking it.
- FLOW clamps to `[0, 100]`.

#### 6.5.5 Scoring & Cash-Out

- **Kill score:** `score += enemy.baseScore * rankMult(rankAtKill)`.
- **Act cash-out:** at extraction, `score += rankMult * 200`.
- **Run end:** `scrapEarned = floor(score / 100) + survivalBonus`; `bestSurvivalScore` persists in the profile.

#### 6.5.6 Circuit Integration

The `TriggerEvent` union gains `ON_RANK_UP`, `ON_RANK_DOWN`, `ON_FINISHER` and `ON_DOMINO_KILL`. `ON_RANK_UP` fires once per rank gained and `ON_RANK_DOWN` once per rank lost; both go through the normal `visitedNodeIds` + `MAX_CHAIN_DEPTH` guarantees.

#### 6.5.7 Feedback & HUD

- **Verb wheel:** a ring of `moveId`s beside the FLOW bar; fresh = bright, spent = dimmed.
- **Rank stamp:** diegetic spray-paint stamp in the world plus a screen-edge tint per rank.
- **Audio:** one pitch layer per rank, rising.
- The existing `hudFlowBar` keeps its classes and gains the rank label.

#### 6.5.8 Prototype Implementation Mapping

| Existing | Change |
|---|---|
| `addFlow(amount)` | `awardStyle(moveId, base)` owns the repeat table |
| `getFlowTier()` | `getRank()` returns `{ id, mult, speedMult, reloadMult }`; tiers kept as aliases |
| `player.flowDecayDelay` | unchanged |
| `damagePlayer()` | subtract `25` FLOW and reset the variety window |
| `getRunScore()` | multiply by rank at kill time; add the cash-out |
| `hudFlowBar` | add verb wheel and rank label |

#### 6.5.9 Invariants

1. Repeated move awards are monotonically non-increasing within a window.
2. Rank can only rise from a style award.
3. Damage never raises FLOW.
4. The score multiplier derives only from rank.
5. Variety window expiry resets `repeatCount` to `0`.
6. Behavior is deterministic under an injected clock (Vitest fake timers).

### 6.6 Extraction Banking (Bank-or-Push)

- At each act's extraction point the run summary shows the banked value with `pushMult = 1.0 / 1.5 / 2.25` at the end of acts 1 / 2 / 3.
- **Extract:** bank the score, convert to scrap, end the run.
- **Push:** continue playing; the score keeps accumulating and the multiplier keeps climbing.
- **Death:** you keep `25%` of the unbanked score; banked score is never lost.
- Survival mode has no banking: endless score only.
- This gives short runs a gambling spine and makes "one more act?" the central roguelite decision.

---

## 7. Enemy Roster, AI & Spatial Performance

### 7.1 Enemy Archetypes

| Archetype | HP | Mass | Speed (u/s) | Telegraph / Behavior | Primary Counterplay |
|---|---|---|---|---|---|
| **Walker** | `36` | `70` | `1.8` | Direct pursuit; latches a grab at contact and bites every 2nd tick | Shove off, backpedal, stomp when downed |
| **Sprinter** | `24` | `55` | `2.7` | Fast flanker; slips on Oil Slicks (`0.18x` drag) | Oil traps, point-blank stagger |
| **Riot Bruiser** | `130` | `150` | `1.2` | Frontal armor (`0.5x` non-pierce damage) | Over-penetration, Wall-Slam, CQC kick |
| **Lunger** | `46` | `75` | `1.8` | `0.9s` windup + red ground lane telegraph, then pounces | Side-slide, parry window, mid-lunge Shoulder-Check into wall |
| **Volatile Carrier** | `40` | `85` | `1.6` | Spits acid (`0.9s` telegraph, `10` dmg); explodes on death or high-speed Wall-Slam | Shove/kick into enemy cluster, dodge the spit |
| **Screamer** | `55` | `80` | `1.7` | Screams after a `0.7s` telegraph, stunning and damaging nearby players | Kill at range, stay out of its radius |
| **Crawler** | `30` | `45` | `2.4` | Low, fast, slips under slides | Stomp, point-blank |
| **Apex Boss (Rooftop)** | `650` | `260` | `1.7` | Telegraphed charge lanes + `1.1s` radial shockwave slam | HVAC cover, Wall-Slam windows, Focus Burst |

- **Elite variants:** a spawn chance for gold-tinted elites with `1.5x` HP, `1.3x` damage, `2x` XP and a guaranteed medkit drop.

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
5. **Choreography Rating:** Repeat awards within a variety window never exceed the first award; FLOW stays in `[0, 100]`; damage always reduces FLOW by exactly `25` (clamped); rank multiplier is monotonic in FLOW.
6. **Signature Mechanics:** Witch Time only runs during i-frames and never longer than `0.45s` real time; grab only accepts `STAGGERED` enemies; a hurled body inherits its `dominoDepth` and never exceeds it; parry windows are ordered perfect (`120ms`) < good (`220ms`); Notoriety never spawns elites below `LEGEND`.
7. **Wounds & Downed:** Infection never exceeds `100`; medkits always stop bleeding; downed enemies are skipped by AI and contact damage; a stomp only targets downed enemies.
8. **QTE Bounds:** a get-up succeeds only inside `[0.2, 0.5]s` of remaining knockdown; a jam clear succeeds only inside `[42%, 68%]` progress; panic stays in `[0, 100]`; limb wounds stay in `[0, 2]`; weapon condition never goes below `0`.

### 9.2 Playtest Balance KPIs
- **Draft Diversity:** No single `inputTrigger:action` pair exceeds `15%` pick rate across 20 test runs.
- **Chain Engagement:** Players trigger `>= 2`-node circuit chains at least 4 times per minute of active combat.
- **Run Pacing:** Average scavenge + extraction run completes in `4.5–6.0` minutes (accelerated clock) with `>= 1` `REGEN DRAFT` or circuit rewire decision per run.
- **Style Variety:** Across 20 test runs, no single `moveId` contributes more than `40%` of total FLOW earned, and the median rank during active combat is `>= SLICK`.
