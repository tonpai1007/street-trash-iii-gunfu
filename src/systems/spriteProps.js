import * as THREE from 'three';

// Resolve public assets against the deployed base path (works at the site
// root and under a sub-path such as GitHub Pages).
const BASE = import.meta.env.BASE_URL || '/';
const assetUrl = (path) => `${BASE}${path.replace(/^\//, '')}`;

export const PROP_BASE = assetUrl('sprites/Pixel_Worlds_Zombie_Props');

export const SPRITE_PROPS = {
  cars: {
    car_n: {
      url: `${PROP_BASE}/Vehicles/abandoned_police_car_broken_2x.png`,
      h: 3.1,
      flipX: false,
    },
    car_s: {
      url: `${PROP_BASE}/Vehicles/abandoned_ambulance_van_2x.png`,
      h: 3.6,
      flipX: true,
    },
    car_w: {
      url: `${PROP_BASE}/Vehicles/burnt_out_car_wreck_2x.png`,
      h: 3.1,
      flipX: true,
    },
    car_e: {
      url: `${PROP_BASE}/Vehicles/military_humvee_abandoned_2x.png`,
      h: 3.3,
      flipX: false,
    },
  },
  fuelDrum: {
    url: `${PROP_BASE}/Zombie_Hazard/red_hazard_barrel_leaking_2x.png`,
    h: 1.55,
  },
  liftFuse: {
    url: `${PROP_BASE}/Survivor_Camp/car_battery_cables_2x.png`,
    h: 1.15,
  },
  rooftopHvac: {
    url: `${PROP_BASE}/Industrial_Junk/air_conditioner_outdoor_unit_2x.png`,
    h: 2.1,
  },
  streetDressing: [
    { url: `${PROP_BASE}/Street_Wreck/concrete_jersey_barrier_block_2x.png`, x: -6.5, z: -23.5, h: 1.6, flipX: false },
    { url: `${PROP_BASE}/Street_Wreck/striped_road_barrier_flashing_2x.png`, x: 6.5, z: -23.5, h: 1.7, flipX: false },
    { url: `${PROP_BASE}/Street_Wreck/concrete_jersey_barrier_block_2x.png`, x: -6.5, z: 23.5, h: 1.6, flipX: true },
    { url: `${PROP_BASE}/Street_Wreck/striped_road_barrier_flashing_2x.png`, x: 6.5, z: 23.5, h: 1.7, flipX: true },
    { url: `${PROP_BASE}/Street_Wreck/bent_street_lamp_post_2x.png`, x: -12.2, z: -12.2, h: 3.2, flipX: false },
    { url: `${PROP_BASE}/Street_Wreck/bent_street_lamp_post_2x.png`, x: 12.2, z: 12.2, h: 3.2, flipX: true },
    { url: `${PROP_BASE}/Street_Wreck/broken_fire_hydrant_spraying_2x.png`, x: -12.0, z: 12.5, h: 1.15, flipX: false },
    { url: `${PROP_BASE}/Street_Wreck/pile_black_garbage_bags_2x.png`, x: 12.4, z: -12.2, h: 1.25, flipX: false },
    { url: `${PROP_BASE}/Zombie_Hazard/biohazard_warning_sign_stand_2x.png`, x: -2.8, z: -13.2, h: 1.8, flipX: false },
    { url: `${PROP_BASE}/Zombie_Hazard/quarantine_tape_two_posts_2x.png`, x: 3.0, z: 13.4, h: 1.7, flipX: false },
    { url: `${PROP_BASE}/Zombie_Hazard/dried_blood_pool_stain_2x.png`, x: -3.8, z: 4.5, h: 1.1, flipX: false },
    { url: `${PROP_BASE}/Zombie_Hazard/pile_three_body_bags_2x.png`, x: 20.5, z: -6.0, h: 1.5, flipX: false },
    { url: `${PROP_BASE}/Barricades_Defense/sandbag_bunker_wall_curved_2x.png`, x: -20.5, z: 6.5, h: 1.65, flipX: false },
  ],
  rooftopDressing: [
    { url: `${PROP_BASE}/Military_Checkpoint/spotlight_tower_2x.png`, x: -13.5, z: -13.5, h: 2.3, flipX: false },
    { url: `${PROP_BASE}/Military_Checkpoint/spotlight_tower_2x.png`, x: 13.5, z: 13.5, h: 2.3, flipX: true },
    { url: `${PROP_BASE}/Barricades_Defense/sandbag_bunker_wall_curved_2x.png`, x: -12.5, z: 12.5, h: 1.65, flipX: false },
    { url: `${PROP_BASE}/Industrial_Junk/stack_rusty_oil_drums_2x.png`, x: 12.8, z: -12.8, h: 1.7, flipX: false },
  ],
  characters: {
    player: {
      url: assetUrl('sprites/iso/operator.png'),
      fallback: assetUrl('sprites/player/operator.png'),
      h: 1.95,
      frames: 4,
    },
    enemies: {
      walker: { url: assetUrl('sprites/iso/walker.png'), fallback: assetUrl('sprites/enemies/walker.png'), h: 1.85, frames: 4 },
      sprinter: { url: assetUrl('sprites/iso/sprinter.png'), fallback: assetUrl('sprites/enemies/sprinter.png'), h: 1.8, frames: 4 },
      bruiser: { url: assetUrl('sprites/iso/bruiser.png'), fallback: assetUrl('sprites/enemies/bruiser.png'), h: 2.35, frames: 4 },
      lunger: { url: assetUrl('sprites/iso/lunger.png'), fallback: assetUrl('sprites/enemies/lunger.png'), h: 1.75, frames: 4 },
      volatile: { url: assetUrl('sprites/iso/volatile.png'), fallback: assetUrl('sprites/enemies/volatile.png'), h: 1.95, frames: 4 },
      screamer: { url: assetUrl('sprites/iso/screamer.png'), fallback: assetUrl('sprites/enemies/walker.png'), h: 1.85, frames: 4 },
      crawler: { url: assetUrl('sprites/iso/crawler.png'), fallback: assetUrl('sprites/enemies/lunger.png'), h: 1.15, frames: 4 },
      boss: { url: assetUrl('sprites/iso/boss.png'), fallback: assetUrl('sprites/enemies/boss.png'), h: 3.1, frames: 4 },
    },
  },
};

export function createSpritePropFactory() {
  const loader = new THREE.TextureLoader();
  const textureCache = new Map();
  const framesCache = new Map();

  function getTexture(url, onReady) {
    let entry = textureCache.get(url);
    if (!entry) {
      entry = { tex: null, listeners: [], aspect: 1, failed: false };
      entry.tex = loader.load(
        url,
        (loaded) => {
          const img = loaded.image;
          if (img && img.width && img.height) {
            entry.aspect = img.width / img.height;
          }
          for (const cb of entry.listeners) cb(entry.aspect, entry.tex);
          entry.listeners.length = 0;
        },
        undefined,
        () => {
          // Missing asset: tell listeners so callers can fall back instead of
          // rendering an invisible sprite with an empty texture.
          entry.failed = true;
          for (const cb of entry.listeners) cb(null, null);
          entry.listeners.length = 0;
        }
      );
      entry.tex.magFilter = THREE.NearestFilter;
      entry.tex.minFilter = THREE.NearestFilter;
      entry.tex.generateMipmaps = false;
      entry.tex.colorSpace = THREE.SRGBColorSpace;
      textureCache.set(url, entry);
    }

    if (entry.failed) {
      onReady(null, null);
    } else if (entry.tex.image && entry.tex.image.width && entry.tex.image.height) {
      entry.aspect = entry.tex.image.width / entry.tex.image.height;
      onReady(entry.aspect, entry.tex);
    } else {
      entry.listeners.push(onReady);
    }
    return entry.tex;
  }

  /**
   * Splits a horizontal sprite-sheet texture into one texture per frame.
   * Returns null outside a browser (no canvas) so headless tests stay safe.
   */
  function sliceFrameTextures(sourceTex, frameCount) {
    if (typeof document === 'undefined') return null;
    const img = sourceTex.image;
    if (!img || !img.width || !img.height) return null;
    const frameW = Math.floor(img.width / frameCount);
    if (frameW <= 0) return null;
    const out = [];
    for (let i = 0; i < frameCount; i += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = frameW;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, i * frameW, 0, frameW, img.height, 0, 0, frameW, img.height);
      const tex = new THREE.CanvasTexture(canvas);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      out.push(tex);
    }
    return out;
  }

  function createSprite(url, worldHeight, opts = {}) {
    const flipX = Boolean(opts.flipX);
    const frameCount = opts.frames > 1 ? opts.frames : 1;
    const mat = new THREE.SpriteMaterial({
      transparent: true,
      alphaTest: 0.12,
      depthWrite: opts.depthWrite !== undefined ? opts.depthWrite : true,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.center.set(0.5, opts.centerY !== undefined ? opts.centerY : 0.08);
    sprite.userData.aspect = 1;
    sprite.userData.baseHeight = worldHeight;
    sprite.userData.frames = null;
    sprite.userData.frameIndex = 0;
    sprite.scale.set((flipX ? -1 : 1) * worldHeight, worldHeight, 1);

    mat.map = getTexture(url, (sheetAspect, tex) => {
      if (!sheetAspect || !tex) {
        // Never leave a character invisible: fall back to legacy art if the
        // iso sheet is missing (e.g. a stale service-worker cache).
        if (opts.fallbackUrl) {
          getTexture(opts.fallbackUrl, (fallbackAspect, fallbackTex) => {
            if (!fallbackAspect || !fallbackTex) return;
            sprite.userData.aspect = fallbackAspect;
            sprite.scale.set((flipX ? -1 : 1) * worldHeight * fallbackAspect, worldHeight, 1);
            mat.map = fallbackTex;
            mat.needsUpdate = true;
          });
        }
        return;
      }
      const aspect = sheetAspect / frameCount;
      sprite.userData.aspect = aspect;
      sprite.scale.set((flipX ? -1 : 1) * worldHeight * aspect, worldHeight, 1);
      if (frameCount > 1) {
        const key = `${url}:${frameCount}`;
        let frames = framesCache.get(key);
        if (!frames) {
          frames = sliceFrameTextures(tex, frameCount);
          if (frames) framesCache.set(key, frames);
        }
        sprite.userData.frames = frames;
        if (frames) {
          mat.map = frames[0];
          mat.needsUpdate = true;
        }
      }
    });
    mat.needsUpdate = true;
    return sprite;
  }

  return { createSprite };
}

/**
 * Shows frame `index` (wrapped) of a multi-frame sprite sheet. No-op for
 * single-frame sprites. Frame textures are shared per sheet, so switching a
 * frame never uploads a new texture.
 */
export function setSpriteFrame(sprite, index) {
  const frames = sprite && sprite.userData && sprite.userData.frames;
  if (!frames || frames.length === 0) return false;
  const idx = ((index % frames.length) + frames.length) % frames.length;
  if (sprite.userData.frameIndex === idx) return true;
  sprite.userData.frameIndex = idx;
  sprite.material.map = frames[idx];
  sprite.material.needsUpdate = true;
  return true;
}
