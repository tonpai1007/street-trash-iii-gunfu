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

## Wired 2D Isometric Character Sprites (`public/sprites/player/` & `public/sprites/enemies/`)

- **Player Operator:** `public/sprites/player/operator.png` (`81x128`)
- **Zombie Archetypes:** `walker.png` (`95x128`), `sprinter.png` (`123x128`), `bruiser.png` (`105x156`), `lunger.png` (`154x128`), `volatile.png` (`70x128`), `boss.png` (`169x204`)
