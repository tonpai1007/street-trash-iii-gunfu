# Free CC0 3D Asset Catalog (`realistic-gunfu`)

All packs below are **CC0 (Public Domain)** — free for personal and commercial Steam / iOS releases with zero attribution required, and export cleanly to **`.glb` / `.gltf`** for both **Three.js (`GLTFLoader`)** and **Godot 4**.

## Recommended Starter Pack (Drop-In Match)

| Role | Pack Name | Author | License | Formats | Where to Get |
|---|---|---|---|---|---|
| **Survivors, Zombies, Vehicles & Props** | **Zombie Apocalypse Kit** (4 animated survivors w/ ~20 anims each, 4 zombie types, cars, trucks, props) | Quaternius | CC0 | `.gltf`, `.fbx`, `.obj`, `.blend` | https://quaternius.com (search *Zombie Apocalypse Kit*) |
| **Urban Buildings & Roads** | **City Kit (Commercial & Roads)** | Kenney | CC0 | `.glb`, `.fbx`, `.obj` | https://kenney.nl/assets/city-kit-commercial |
| **Parked Cars & Street Vehicles** | **Car Kit** (sedans, vans, police, ambulance, trucks) | Kenney | CC0 | `.glb`, `.fbx`, `.obj` | https://kenney.nl/assets/car-kit |
| **Weapons & Mags** | **Ultimate Gun Pack** / **Blaster Kit** | Quaternius / Kenney | CC0 | `.glb`, `.gltf`, `.fbx` | https://quaternius.com / https://kenney.nl/assets/blaster-kit |
| **Extra Animations & Props** | **KayKit Character Animations** | Kay Lousberg | CC0 | `.gltf`, `.fbx` | https://kaylousberg.itch.io |
| **Individual Props (Drums, Barricades, HVAC)** | **Poly Pizza (CC0 filter)** & **3D Valley** | Community | CC0 | `.glb` | https://poly.pizza (filter: CC0) / https://3dvalley.com |

## Drop-In Folder Convention (For Three.js & Godot 4)

Place downloaded `.glb` files in `realistic-gunfu/public/models/`:

```text
realistic-gunfu/public/models/
  player/survivor.glb
  enemies/walker.glb
  enemies/sprinter.glb
  enemies/bruiser.glb
  enemies/boss.glb
  props/car_sedan.glb
  props/fuel_drum.glb
  props/building_block.glb
```

Note: Keep meshes under ~3k triangles each for smooth 60fps isometric horde rendering on PC, Steam Deck, and iOS.

## Wired 2D Isometric Sprite Props (`public/sprites/Pixel_Worlds_Zombie_Props/`)

Installed 302-prop 2:1 isometric pixel-art pack (`_2x.png` nearest-neighbor upscales, bottom-center pivot), actively wired in [src/systems/spriteProps.js](src/systems/spriteProps.js) and rendered as HD-2D sprites in [src/systems/isoRenderer.js](src/systems/isoRenderer.js):

- **Stalled Vehicles (`Vehicles/`):** `abandoned_police_car_broken_2x.png`, `abandoned_ambulance_van_2x.png`, `burnt_out_car_wreck_2x.png`, `military_humvee_abandoned_2x.png`
- **Fuel Drums (`Zombie_Hazard/`):** `red_hazard_barrel_leaking_2x.png`
- **Act 1 Lift Fuses (`Survivor_Camp/`):** `car_battery_cables_2x.png`
- **Street & Rooftop Dressing:** Jersey barriers, flashing road barriers, street lamps, fire hydrant, biohazard signs, quarantine tape, body bags, sandbag bunkers, spotlight towers, and rusty drum stacks.

## Wired 2D Isometric Character Sprites (`public/sprites/iso/`)

4-direction isometric sheets (SE, SW, NW, NE frame order), selected at runtime by
`frameIndexForAngle()` from aim/facing direction in `src/systems/isoRenderer.js`:

- **Player Operator:** `iso/operator.png`
- **Zombie Archetypes:** `iso/walker.png`, `iso/sprinter.png`, `iso/bruiser.png`, `iso/lunger.png`, `iso/volatile.png`, `iso/boss.png`

These are currently procedurally derived from the side-view originals
(`public/sprites/player/`, `public/sprites/enemies/`) by `scripts/gen_iso_sprites.py`.
Replace them with hand-drawn or AI-generated iso art at the same paths and frame
layout; no code changes are needed. Keep the sheet order SE, SW, NW, NE and an equal
frame width per sheet. Raw generated strips are converted by
`scripts/process_iso_sheets.py`; generation status and prompts are in
`scripts/iso_art_prompts.md`.
