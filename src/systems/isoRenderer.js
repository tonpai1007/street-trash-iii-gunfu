import * as THREE from 'three';
import { SPRITE_PROPS, createSpritePropFactory, setSpriteFrame } from './spriteProps.js';
import { frameIndexForAngle } from './facing.js';

/** Per-sector visual themes; index matches the 3x2 sector ring. */
export const SECTOR_THEMES = [
  { floor: '#242b3a', building: 0x3a465c, lamp: 0xf59e0b, fog: 0x0b101b },
  { floor: '#2a2637', building: 0x4a3f63, lamp: 0xd946ef, fog: 0x120b1b },
  { floor: '#1f2b2b', building: 0x3f5a52, lamp: 0x34d399, fog: 0x0b1613 },
  { floor: '#2f2a24', building: 0x5c4a33, lamp: 0xfbbf24, fog: 0x1b140b },
  { floor: '#262b33', building: 0x415066, lamp: 0x38bdf8, fog: 0x0b111b },
  { floor: '#2b2328', building: 0x5c3a48, lamp: 0xf87171, fog: 0x160b10 },
];

export class GunFuRenderer {
  constructor(canvas, obstacles, oilSlicks, arenaHalf = 34) {
    this.canvas = canvas;
    this.frustumSize = 34;
    this.camTarget = new THREE.Vector3(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.pixelRatioCap = 1.5;
    this.renderScale = 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.pixelRatioCap));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.38;
    this.renderer.setClearColor(0x0b101b, 1);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0b101b, 0.0055);

    const aspect =
      (canvas.clientWidth || window.innerWidth) /
      Math.max(1, canvas.clientHeight || window.innerHeight);
    this.camera = new THREE.OrthographicCamera(
      (-this.frustumSize * aspect) / 2,
      (this.frustumSize * aspect) / 2,
      this.frustumSize / 2,
      -this.frustumSize / 2,
      0.1,
      140
    );
    this.camera.position.set(22, 22, 22);
    this.camera.lookAt(0, 0, 0);

    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.pointerNdc = new THREE.Vector2();
    this.rayHit = new THREE.Vector3();

    this.arenaGroup = new THREE.Group();
    this.scene.add(this.arenaGroup);

    this.enemyMeshes = new Map();
    this.telegraphMeshes = new Map();
    this.projMeshes = new Map();
    this.pickupMeshes = new Map();
    this.corpseMeshes = new Map();
    this.drumMeshes = new Map();
    this.fireMeshes = new Map();
    this.fuseMeshes = new Map();
    this.alarmMeshes = new Map();
    this.fxList = [];
    this.impactList = [];
    this.occluderBuildings = [];
    this.floorTextures = {};
    this.telegraphMode = 'color';
    this.telegraphTextures = {};
    this.muzzleFlashTimer = 0;
    this.builtAct = 0;
    this.sectorIndex = 0;

    this.setupLights();
    this.setupSharedAssets();
    this.setupRain();
    this.spriteFactory = createSpritePropFactory();
    this.rebuildArena(obstacles, oilSlicks, arenaHalf, false, 0);
    this.setupPlayerRig();
    this.setupExtractionProps();
    this.resize();

    if (typeof window !== 'undefined') {
      Object.assign(window, { renderer: this.renderer, scene: this.scene });
    }
  }

  applyPixelRatio() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.pixelRatioCap);
    this.renderer.setPixelRatio(Math.max(0.5, dpr * this.renderScale));
    this.resize();
  }

  setResolutionMode(eco) {
    this.pixelRatioCap = eco ? 1.0 : 1.5;
    this.setShadowQuality(eco ? 'low' : 'high');
    this.applyPixelRatio();
    return Boolean(eco);
  }

  /** Adaptive quality (see src/core/perf.js) multiplies the user's DPR cap. */
  setRenderScale(scale) {
    const next = Math.min(1, Math.max(0.5, scale));
    if (Math.abs(next - this.renderScale) < 0.001) return this.renderScale;
    this.renderScale = next;
    this.applyPixelRatio();
    return this.renderScale;
  }

  setShadowQuality(level) {
    const size = level === 'low' ? 512 : 1024;
    if (this.dirLight.shadow.mapSize.x === size) return;
    this.dirLight.shadow.mapSize.set(size, size);
    if (this.dirLight.shadow.map) {
      this.dirLight.shadow.map.dispose();
      this.dirLight.shadow.map = null;
    }
  }

  /** Striped telegraph texture: shape cue, not just color. */
  getTelegraphTexture(mode = this.telegraphMode) {
    if (this.telegraphTextures[mode]) return this.telegraphTextures[mode];
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 16;
    const c = canvas.getContext('2d');
    c.fillStyle = mode === 'contrast' ? '#ffffff' : 'rgba(239, 68, 68, 0.85)';
    c.fillRect(0, 0, 64, 16);
    c.fillStyle = mode === 'contrast' ? '#000000' : '#7f1d1d';
    for (let x = 0; x < 64; x += 16) c.fillRect(x, 0, 8, 16);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 1);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    this.telegraphTextures[mode] = tex;
    return tex;
  }

  setTelegraphMode(mode) {
    this.telegraphMode = mode === 'contrast' ? 'contrast' : 'color';
    const tex = this.getTelegraphTexture();
    for (const tele of this.telegraphMeshes.values()) {
      if (!tele.material) continue;
      tele.material.map = tex;
      tele.material.opacity = this.telegraphMode === 'contrast' ? 0.85 : 0.65;
      tele.material.needsUpdate = true;
    }
    return this.telegraphMode;
  }

  triggerMuzzleFlash(x, z, angle) {
    if (!this.muzzleLight) return;
    this.muzzleLight.position.set(
      x + Math.cos(angle) * 0.9,
      1.05,
      z + Math.sin(angle) * 0.9
    );
    this.muzzleFlashTimer = 0.075;
  }

  getAsphaltTextures(isRooftop, theme = SECTOR_THEMES[0]) {
    const key = isRooftop ? 'rooftop' : `street:${theme.floor}`;
    if (this.floorTextures[key]) return this.floorTextures[key];

    const size = 256;
    const albedoCanvas = document.createElement('canvas');
    albedoCanvas.width = size;
    albedoCanvas.height = size;
    const aCtx = albedoCanvas.getContext('2d');

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const rCtx = roughCanvas.getContext('2d');

    aCtx.fillStyle = isRooftop ? '#2b3446' : theme.floor;
    aCtx.fillRect(0, 0, size, size);

    rCtx.fillStyle = isRooftop ? '#d4d4d4' : '#c8c8c8';
    rCtx.fillRect(0, 0, size, size);

    // Aggregate asphalt grit
    for (let i = 0; i < 2400; i += 1) {
      const px = (i * 73) % size;
      const py = (i * 137) % size;
      const bright = i % 3 === 0 ? 56 : 30;
      aCtx.fillStyle = `rgb(${bright}, ${bright + 5}, ${bright + 12})`;
      aCtx.fillRect(px, py, 2, 2);
    }

    // Wet puddle patches (low roughness = glossy specular reflections)
    if (!isRooftop) {
      const puddles = [
        [54, 68, 34, 22],
        [176, 52, 42, 28],
        [118, 178, 48, 30],
        [210, 206, 28, 20],
      ];
      for (const [cx, cy, rx, ry] of puddles) {
        const grad = rCtx.createRadialGradient(cx, cy, 2, cx, cy, Math.max(rx, ry));
        grad.addColorStop(0, '#262626');
        grad.addColorStop(0.7, '#3a3a3a');
        grad.addColorStop(1, 'rgba(200, 200, 200, 0)');
        rCtx.fillStyle = grad;
        rCtx.beginPath();
        rCtx.ellipse(cx, cy, rx, ry, 0.35, 0, Math.PI * 2);
        rCtx.fill();

        aCtx.fillStyle = 'rgba(8, 12, 20, 0.30)';
        aCtx.beginPath();
        aCtx.ellipse(cx, cy, rx * 0.9, ry * 0.9, 0.35, 0, Math.PI * 2);
        aCtx.fill();
      }
    }

    const repeat = isRooftop ? 5 : 8;
    const map = new THREE.CanvasTexture(albedoCanvas);
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeat, repeat);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;

    const roughnessMap = new THREE.CanvasTexture(roughCanvas);
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.repeat.set(repeat, repeat);
    roughnessMap.anisotropy = 4;

    this.floorTextures[key] = { map, roughnessMap };
    return this.floorTextures[key];
  }

  setupLights() {
    this.hemiLight = new THREE.HemisphereLight(0x94a3b8, 0x0f172a, 1.15);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xffedd5, 1.75);
    this.dirLight.position.set(18, 30, 14);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.near = 5;
    this.dirLight.shadow.camera.far = 85;
    const d = 30;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.0005;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    this.muzzleLight = new THREE.PointLight(0xffb74d, 0, 9.5, 1.8);
    this.scene.add(this.muzzleLight);

    this.alarmStrobeLight = new THREE.PointLight(0xef4444, 0, 12, 1.6);
    this.scene.add(this.alarmStrobeLight);
  }

  setupRain() {
    const count = 90;
    const positions = new Float32Array(count * 6);
    this.rainDrops = [];
    for (let i = 0; i < count; i += 1) {
      const x = (Math.random() - 0.5) * 36;
      const y = Math.random() * 14;
      const z = (Math.random() - 0.5) * 36;
      this.rainDrops.push({ x, y, z });
      const idx = i * 6;
      positions[idx] = x;
      positions[idx + 1] = y;
      positions[idx + 2] = z;
      positions[idx + 3] = x + 0.35;
      positions[idx + 4] = y + 1.6;
      positions[idx + 5] = z + 0.12;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.13,
    });
    this.rainLines = new THREE.LineSegments(geo, mat);
    this.rainLines.frustumCulled = false;
    this.rainEnabled = true;
    this.scene.add(this.rainLines);
  }

  setRainEnabled(enabled) {
    this.rainEnabled = Boolean(enabled);
    if (this.rainLines) this.rainLines.visible = this.rainEnabled;
  }

  updateRain(dt) {
    if (!this.rainLines || !this.rainEnabled) return;
    const pos = this.rainLines.geometry.attributes.position;
    const cx = this.camTarget.x;
    const cz = this.camTarget.z;
    for (let i = 0; i < this.rainDrops.length; i += 1) {
      const d = this.rainDrops[i];
      d.x -= 6 * dt;
      d.y -= 34 * dt;
      d.z -= 2 * dt;
      if (d.y < 0) {
        d.y = 13 + Math.random() * 2;
        d.x = cx + (Math.random() - 0.5) * 36;
        d.z = cz + (Math.random() - 0.5) * 36;
      }
      const idx = i * 6;
      pos.array[idx] = d.x;
      pos.array[idx + 1] = d.y;
      pos.array[idx + 2] = d.z;
      pos.array[idx + 3] = d.x + 0.35;
      pos.array[idx + 4] = d.y + 1.6;
      pos.array[idx + 5] = d.z + 0.12;
    }
    pos.needsUpdate = true;
  }

  disposeObject3D(obj) {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material && !obj.isSprite) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) m.dispose();
      } else {
        obj.material.dispose();
      }
    } else if (obj.isSprite && obj.material) {
      obj.material.dispose();
    }
    if (obj.children && obj.children.length > 0) {
      for (const child of obj.children) this.disposeObject3D(child);
    }
  }

  rebuildArena(obstacles, oilSlicks, arenaHalf, isRooftop, sectorIndex = 0) {
    this.sectorIndex = sectorIndex;
    const theme = SECTOR_THEMES[sectorIndex % SECTOR_THEMES.length];
    if (this.scene.fog) this.scene.fog.color.setHex(theme.fog);
    while (this.arenaGroup.children.length > 0) {
      const child = this.arenaGroup.children.pop();
      this.arenaGroup.remove(child);
      this.disposeObject3D(child);
    }
    this.occluderBuildings = [];
    this.builtAct = isRooftop ? 3 : 1;

    const size = arenaHalf * 2;
    const tex = this.getAsphaltTextures(isRooftop, theme);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshStandardMaterial({
        map: tex.map,
        roughnessMap: tex.roughnessMap,
        roughness: 1.0,
        metalness: 0.22,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.arenaGroup.add(floor);

    if (!isRooftop) {
      const lampNW = new THREE.PointLight(theme.lamp, 3.2, 13, 1.7);
      lampNW.position.set(-12.2, 3.4, -12.2);
      this.arenaGroup.add(lampNW);

      const lampSE = new THREE.PointLight(theme.lamp, 3.2, 13, 1.7);
      lampSE.position.set(12.2, 3.4, 12.2);
      this.arenaGroup.add(lampSE);
    }

    if (isRooftop) {
      // Helipad H circle
      const padRing = new THREE.Mesh(
        new THREE.RingGeometry(5.4, 5.8, 40),
        new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide })
      );
      padRing.rotation.x = -Math.PI / 2;
      padRing.position.y = 0.02;
      this.arenaGroup.add(padRing);

      const hMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
      const barL = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 4.0), hMat);
      barL.rotation.x = -Math.PI / 2;
      barL.position.set(-1.3, 0.02, 0);
      const barR = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 4.0), hMat);
      barR.rotation.x = -Math.PI / 2;
      barR.position.set(1.3, 0.02, 0);
      const barM = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.6), hMat);
      barM.rotation.x = -Math.PI / 2;
      barM.position.set(0, 0.02, 0);
      this.arenaGroup.add(barL, barR, barM);
    } else {
      const stripeMat = new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.28,
      });
      for (let i = -22; i <= 22; i += 4) {
        if (Math.abs(i) < 4) continue;
        const dashX = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.22), stripeMat);
        dashX.rotation.x = -Math.PI / 2;
        dashX.position.set(i, 0.015, 0);
        this.arenaGroup.add(dashX);

        const dashZ = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 2.0), stripeMat);
        dashZ.rotation.x = -Math.PI / 2;
        dashZ.position.set(0, 0.015, i);
        this.arenaGroup.add(dashZ);
      }
    }

    const borderGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(size, 0.35, size));
    const border = new THREE.LineSegments(
      borderGeo,
      new THREE.LineBasicMaterial({ color: isRooftop ? 0xef4444 : 0xf59e0b })
    );
    border.position.y = 0.17;
    this.arenaGroup.add(border);

    // Oil Slicks
    const oilMat = new THREE.MeshStandardMaterial({
      color: 0x0e1624,
      roughness: 0.08,
      metalness: 0.85,
    });
    const oilRimMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
    });
    for (const slick of oilSlicks) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(slick.radius, 32), oilMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(slick.x, 0.02, slick.z);
      disc.receiveShadow = true;
      this.arenaGroup.add(disc);

      const rim = new THREE.Mesh(
        new THREE.RingGeometry(slick.radius - 0.08, slick.radius, 32),
        oilRimMat
      );
      rim.rotation.x = -Math.PI / 2;
      rim.position.set(slick.x, 0.025, slick.z);
      this.arenaGroup.add(rim);
    }

    // Obstacles (Buildings, Cars, or Rooftop HVACs)
    for (const obs of obstacles) {
      if (obs.kind === 'building' || obs.kind === 'hvac' || obs.kind === 'barricade') {
        const isBarricade = obs.kind === 'barricade';
        const mat = new THREE.MeshStandardMaterial({
          color: isBarricade ? 0x8b5a2b : obs.kind === 'hvac' ? 0x475569 : theme.building,
          roughness: isBarricade ? 0.9 : obs.kind === 'hvac' ? 0.55 : 0.85,
          metalness: obs.kind === 'hvac' ? 0.5 : 0,
          transparent: true,
          opacity: 1.0,
        });
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(obs.w, obs.h, obs.d), mat);
        mesh.position.set(obs.x, obs.h / 2, obs.z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.arenaGroup.add(mesh);

        const trimMat = new THREE.MeshBasicMaterial({
          color: 0x8593ad,
          transparent: true,
          opacity: 1.0,
        });
        const trim = new THREE.Mesh(
          new THREE.BoxGeometry(obs.w + 0.1, 0.1, obs.d + 0.1),
          trimMat
        );
        trim.position.set(obs.x, obs.h + 0.04, obs.z);
        this.arenaGroup.add(trim);

        this.occluderBuildings.push({ mesh, trim, obs, mat, trimMat });
      } else {
        const carCfg = SPRITE_PROPS.cars[obs.id];
        if (carCfg) {
          const shadow = new THREE.Mesh(
            new THREE.CircleGeometry(Math.max(obs.w, obs.d) * 0.45, 24),
            new THREE.MeshBasicMaterial({
              color: 0x05070a,
              transparent: true,
              opacity: 0.45,
            })
          );
          shadow.rotation.x = -Math.PI / 2;
          shadow.position.set(obs.x, 0.015, obs.z);
          this.arenaGroup.add(shadow);

          const sprite = this.spriteFactory.createSprite(carCfg.url, carCfg.h, {
            flipX: carCfg.flipX,
          });
          sprite.position.set(obs.x, 0.02, obs.z);
          this.arenaGroup.add(sprite);
        }
      }
    }

    const dressing = isRooftop
      ? SPRITE_PROPS.rooftopDressing
      : SPRITE_PROPS.streetDressing;
    for (const prop of dressing) {
      const sprite = this.spriteFactory.createSprite(prop.url, prop.h, {
        flipX: prop.flipX,
        depthWrite: prop.h > 1.2,
      });
      sprite.position.set(prop.x, 0.02, prop.z);
      this.arenaGroup.add(sprite);
    }
  }

  setupExtractionProps() {
    // Cargo Lift Pad at (0,0) for Act 2
    this.liftPad = new THREE.Mesh(
      new THREE.RingGeometry(1.7, 2.1, 32),
      new THREE.MeshBasicMaterial({
        color: 0x4ade80,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      })
    );
    this.liftPad.rotation.x = -Math.PI / 2;
    this.liftPad.position.y = 0.04;
    this.liftPad.visible = false;
    this.scene.add(this.liftPad);

    // Sweeping Chopper Spotlight for Act 3 Rooftop
    this.spotlightDisc = new THREE.Mesh(
      new THREE.CircleGeometry(3.4, 28),
      new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.22,
      })
    );
    this.spotlightDisc.rotation.x = -Math.PI / 2;
    this.spotlightDisc.position.y = 0.05;
    this.spotlightDisc.visible = false;
    this.scene.add(this.spotlightDisc);

    this.bossSlamRing = new THREE.Mesh(
      new THREE.RingGeometry(4.6, 5.0, 36),
      new THREE.MeshBasicMaterial({
        color: 0xef4444,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.65,
      })
    );
    this.bossSlamRing.rotation.x = -Math.PI / 2;
    this.bossSlamRing.position.y = 0.05;
    this.bossSlamRing.visible = false;
    this.scene.add(this.bossSlamRing);
  }

  setupPlayerRig() {
    this.playerGroup = new THREE.Group();

    const shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 20),
      new THREE.MeshBasicMaterial({
        color: 0x05070a,
        transparent: true,
        opacity: 0.55,
      })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    this.playerGroup.add(shadow);

    const playerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 0.62, 28),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.6,
      })
    );
    playerRing.rotation.x = -Math.PI / 2;
    playerRing.position.y = 0.03;
    this.playerGroup.add(playerRing);

    const pCfg = SPRITE_PROPS.characters.player;
    this.playerSprite = this.spriteFactory.createSprite(pCfg.url, pCfg.h, {
      centerY: 0.04,
      frames: pCfg.frames,
      fallbackUrl: pCfg.fallback,
    });
    this.playerGroup.add(this.playerSprite);

    this.scene.add(this.playerGroup);

    const laserGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.95, 0),
      new THREE.Vector3(0, 0.95, 0),
    ]);
    this.aimLaser = new THREE.Line(
      laserGeo,
      new THREE.LineBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.55 })
    );
    this.scene.add(this.aimLaser);

    this.cursorGroup = new THREE.Group();
    const curRing = new THREE.Mesh(
      new THREE.RingGeometry(0.38, 0.48, 24),
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      })
    );
    curRing.rotation.x = -Math.PI / 2;
    this.cursorGroup.add(curRing);
    this.cursorGroup.position.y = 0.05;
    this.scene.add(this.cursorGroup);

    // Damage-direction indicator: a red spike pointing at the attacker.
    this.hitIndicatorGroup = new THREE.Group();
    this.hitIndicatorLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0, 1.8),
      ]),
      new THREE.LineBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.9 })
    );
    this.hitIndicatorGroup.add(this.hitIndicatorLine);
    const arrowGeo = new THREE.ConeGeometry(0.18, 0.4, 4);
    arrowGeo.rotateX(Math.PI / 2); // point along local +Z
    this.hitIndicatorArrow = new THREE.Mesh(
      arrowGeo,
      new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.9 })
    );
    this.hitIndicatorArrow.position.z = 1.8;
    this.hitIndicatorGroup.add(this.hitIndicatorArrow);
    this.hitIndicatorGroup.visible = false;
    this.scene.add(this.hitIndicatorGroup);
  }

  setupSharedAssets() {
    this.geos = {
      walker: new THREE.CylinderGeometry(0.35, 0.44, 1.25, 8),
      sprinter: new THREE.ConeGeometry(0.38, 1.2, 6),
      bruiser: new THREE.BoxGeometry(1.15, 1.55, 1.15),
      lunger: new THREE.OctahedronGeometry(0.5, 0),
      volatile: new THREE.DodecahedronGeometry(0.55, 0),
      boss: new THREE.IcosahedronGeometry(1.25, 0),
      bullet: new THREE.BoxGeometry(0.08, 0.08, 0.95),
      mag: new THREE.BoxGeometry(0.38, 0.14, 0.22),
      xp: new THREE.OctahedronGeometry(0.24, 0),
      drum: new THREE.CylinderGeometry(0.48, 0.48, 1.15, 14),
      fuse: new THREE.CylinderGeometry(0.32, 0.32, 0.9, 10),
      ring: new THREE.RingGeometry(0.85, 1.0, 32),
      fire: new THREE.CircleGeometry(1, 22),
      spark: new THREE.BoxGeometry(0.09, 0.09, 0.09),
    };
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const aspect = w / h;
    this.camera.left = (-this.frustumSize * aspect) / 2;
    this.camera.right = (this.frustumSize * aspect) / 2;
    this.camera.top = this.frustumSize / 2;
    this.camera.bottom = -this.frustumSize / 2;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  screenToGround(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    if (this.raycaster.ray.intersectPlane(this.groundPlane, this.rayHit)) {
      return { x: this.rayHit.x, z: this.rayHit.z };
    }
    return null;
  }

  projectToScreen(x, y, z) {
    const vec = new THREE.Vector3(x, y, z).project(this.camera);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    return {
      x: (vec.x * 0.5 + 0.5) * w,
      y: (-vec.y * 0.5 + 0.5) * h,
    };
  }

  spawnShockwave(x, z, maxRadius, colorHex = 0xfb923c) {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const mesh = new THREE.Mesh(this.geos.ring, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.08, z);
    this.scene.add(mesh);
    this.fxList.push({ mesh, mat, life: 0, duration: 0.35, maxRadius });
  }

  syncDrums(drums) {
    const activeIds = new Set();
    for (const drum of drums) {
      activeIds.add(drum.id);
      let sprite = this.drumMeshes.get(drum.id);
      if (!sprite) {
        sprite = this.spriteFactory.createSprite(
          SPRITE_PROPS.fuelDrum.url,
          SPRITE_PROPS.fuelDrum.h
        );
        this.scene.add(sprite);
        this.drumMeshes.set(drum.id, sprite);
      }
      sprite.visible = drum.alive;
      sprite.position.set(drum.x, 0.02, drum.z);
    }
    for (const [id, sprite] of this.drumMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(sprite);
        sprite.material.dispose();
        this.drumMeshes.delete(id);
      }
    }
  }

  syncFireZones(fireZones, elapsed = 0) {
    const activeIds = new Set();
    for (const zone of fireZones || []) {
      activeIds.add(zone.id);
      let mesh = this.fireMeshes.get(zone.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          this.geos.fire,
          new THREE.MeshBasicMaterial({
            color: 0xf97316,
            transparent: true,
            opacity: 0.4,
            depthWrite: false,
          })
        );
        mesh.rotation.x = -Math.PI / 2;
        this.scene.add(mesh);
        this.fireMeshes.set(zone.id, mesh);
      }
      const pulse = zone.radius * (1 + Math.sin(elapsed * 9 + zone.id) * 0.06);
      mesh.scale.set(pulse, pulse, 1);
      mesh.position.set(zone.x, 0.06, zone.z);
    }
    for (const [id, mesh] of this.fireMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(mesh);
        mesh.material.dispose();
        this.fireMeshes.delete(id);
      }
    }
  }

  syncFuses(fuses, act, elapsed = 0) {
    for (const fuse of fuses) {
      let group = this.fuseMeshes.get(fuse.id);
      if (!group) {
        group = new THREE.Group();
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.45, 0.68, 24),
          new THREE.MeshBasicMaterial({
            color: 0xfacc15,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.75,
          })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.03;
        group.add(ring);

        const sprite = this.spriteFactory.createSprite(
          SPRITE_PROPS.liftFuse.url,
          SPRITE_PROPS.liftFuse.h
        );
        sprite.name = 'fuseSprite';
        group.add(sprite);

        this.scene.add(group);
        this.fuseMeshes.set(fuse.id, group);
      }
      group.visible = act === 1 && !fuse.collected;
      group.position.set(fuse.x, 0, fuse.z);
      const sprite = group.getObjectByName('fuseSprite');
      if (sprite) {
        sprite.position.y = 0.1 + Math.sin(elapsed * 3.5 + fuse.x) * 0.08;
      }
    }
  }

  syncCarAlarms(alarms, elapsed) {
    let activeAlarm = null;
    const seenIds = new Set();
    for (const alarm of alarms) {
      seenIds.add(alarm.id);
      let ring = this.alarmMeshes.get(alarm.id);
      if (!ring) {
        ring = new THREE.Mesh(
          this.geos.ring,
          new THREE.MeshBasicMaterial({
            color: 0xfacc15,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.75,
          })
        );
        ring.rotation.x = -Math.PI / 2;
        this.scene.add(ring);
        this.alarmMeshes.set(alarm.id, ring);
      }
      ring.position.set(alarm.x, 0.06, alarm.z);
      ring.visible = alarm.alarmTimer > 0;
      if (alarm.alarmTimer > 0) {
        activeAlarm = alarm;
        const pulse = 2.4 + Math.sin(elapsed * 16) * 0.6;
        ring.scale.set(pulse, pulse, 1);
      }
    }
    for (const [id, ring] of this.alarmMeshes.entries()) {
      if (!seenIds.has(id)) {
        this.scene.remove(ring);
        ring.material.dispose();
        this.alarmMeshes.delete(id);
      }
    }

    if (this.alarmStrobeLight) {
      if (activeAlarm) {
        this.alarmStrobeLight.position.set(activeAlarm.x, 1.6, activeAlarm.z);
        const phase = Math.floor(elapsed / 0.14) % 2;
        this.alarmStrobeLight.color.setHex(phase === 0 ? 0xef4444 : 0x38bdf8);
        this.alarmStrobeLight.intensity = 5.5;
      } else {
        this.alarmStrobeLight.intensity = 0;
      }
    }
  }

  syncEnemies(enemies, elapsed = 0) {
    const activeIds = new Set();

    for (const e of enemies) {
      activeIds.add(e.id);
      let group = this.enemyMeshes.get(e.id);
      if (!group) {
        group = new THREE.Group();
        const shadowRadius =
          e.type === 'boss'
            ? 1.15
            : e.type === 'bruiser'
              ? 0.72
              : e.type === 'crawler'
                ? 0.42
                : e.type === 'screamer'
                  ? 0.55
                  : 0.52;
        const shadow = new THREE.Mesh(
          new THREE.CircleGeometry(shadowRadius, 18),
          new THREE.MeshBasicMaterial({
            color: 0x05070a,
            transparent: true,
            opacity: 0.5,
          })
        );
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.y = 0.02;
        group.add(shadow);

        const threatRing = new THREE.Mesh(
          new THREE.RingGeometry(e.radius + 0.05, e.radius + 0.15, 20),
          new THREE.MeshBasicMaterial({
            color: 0xef4444,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.25,
          })
        );
        threatRing.rotation.x = -Math.PI / 2;
        threatRing.position.y = 0.025;
        group.add(threatRing);

        const cfg =
          SPRITE_PROPS.characters.enemies[e.type] ||
          SPRITE_PROPS.characters.enemies.walker;
        const sprite = this.spriteFactory.createSprite(cfg.url, cfg.h, {
          centerY: 0.04,
          frames: cfg.frames,
          fallbackUrl: cfg.fallback,
        });
        sprite.name = 'enemySprite';
        group.add(sprite);

        this.scene.add(group);
        this.enemyMeshes.set(e.id, group);
      }

      const speed = Math.hypot(e.vx || 0, e.vz || 0);
      const bob = speed > 0.4 ? Math.abs(Math.sin(elapsed * 9 + e.id)) * 0.08 : 0;
      group.position.set(e.x, bob, e.z);

      const sprite = group.getObjectByName('enemySprite');
      if (sprite) {
        const aspect = sprite.userData.aspect || 1;
        const baseH = sprite.userData.baseHeight || 1.85;
        setSpriteFrame(sprite, frameIndexForAngle(e.facingAngle));
        sprite.scale.set(baseH * aspect, baseH, 1);
        sprite.material.rotation =
          e.downedTimer > 0 ? Math.PI / 2 : e.staggerTimer > 0 ? 0.25 : 0;

        if (e.hitFlash > 0) {
          sprite.material.color.setHex(0xff9999);
        } else if (e.screechTimer > 0) {
          sprite.material.color.setHex(0xf87171);
        } else if (e.distracted) {
          sprite.material.color.setHex(0xfde68a);
        } else if (e.staggerTimer > 0) {
          sprite.material.color.setHex(0x38bdf8);
        } else if (e.phase === 2) {
          sprite.material.color.setHex(0xffb4a2);
        } else if (e.elite) {
          sprite.material.color.setHex(0xfbbf24);
        } else {
          sprite.material.color.setHex(0xffffff);
        }
      }

      let tele = this.telegraphMeshes.get(e.id);
      if ((e.type === 'lunger' || e.type === 'boss') && e.telegraphTimer > 0) {
        if (!tele) {
          tele = new THREE.Mesh(
            new THREE.PlaneGeometry(8.0, 0.85),
            new THREE.MeshBasicMaterial({
              map: this.getTelegraphTexture(),
              side: THREE.DoubleSide,
              transparent: true,
              opacity: this.telegraphMode === 'contrast' ? 0.85 : 0.65,
            })
          );
          tele.rotation.x = -Math.PI / 2;
          this.scene.add(tele);
          this.telegraphMeshes.set(e.id, tele);
        }
        tele.visible = true;
        tele.position.set(e.x + e.lungeDirX * 4.0, 0.04, e.z + e.lungeDirZ * 4.0);
        tele.rotation.z = -Math.atan2(e.lungeDirZ, e.lungeDirX);
      } else if (tele) {
        tele.visible = false;
      }
    }

    for (const [id, group] of this.enemyMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(group);
        this.disposeObject3D(group);
        this.enemyMeshes.delete(id);
        const tele = this.telegraphMeshes.get(id);
        if (tele) {
          this.scene.remove(tele);
          tele.geometry.dispose();
          tele.material.dispose();
          this.telegraphMeshes.delete(id);
        }
      }
    }
  }

  syncProjectiles(projectiles) {
    const activeIds = new Set();
    for (const p of projectiles) {
      activeIds.add(p.id);
      let mesh = this.projMeshes.get(p.id);
      if (!mesh) {
        const isMag = p.kind === 'mag';
        mesh = new THREE.Mesh(
          isMag ? this.geos.mag : this.geos.bullet,
          new THREE.MeshBasicMaterial({
            color: isMag ? 0xfacc15 : p.kind === 'bottle' ? 0xf59e0b : p.kind === 'acid' ? 0xa3e635 : 0xfef08a,
          })
        );
        this.scene.add(mesh);
        this.projMeshes.set(p.id, mesh);
      }
      mesh.position.set(p.x, 0.85, p.z);
      if (p.kind === 'mag') {
        mesh.rotation.y += 0.35;
      } else {
        mesh.rotation.y = Math.atan2(p.vx, p.vz);
      }
    }

    for (const [id, mesh] of this.projMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(mesh);
        mesh.material.dispose();
        this.projMeshes.delete(id);
      }
    }
  }

  syncPickups(pickups) {
    const activeIds = new Set();
    for (const item of pickups) {
      activeIds.add(item.id);
      let mesh = this.pickupMeshes.get(item.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          this.geos.xp,
          new THREE.MeshBasicMaterial({
            color:
              item.kind === 'bottle'
                ? 0xf59e0b
                : item.kind === 'weapon'
                  ? 0x22d3ee
                  : item.kind === 'medkit'
                    ? 0xf87171
                    : item.kind === 'melee'
                      ? 0xf97316
                      : item.kind === 'ammo'
                        ? 0xeab308
                        : item.kind === 'bandage'
                          ? 0xf8fafc
                          : item.kind === 'painkillers'
                            ? 0x60a5fa
                            : item.kind === 'adrenaline'
                              ? 0xfacc15
                              : 0x4ade80,
          })
        );
        this.scene.add(mesh);
        this.pickupMeshes.set(item.id, mesh);
      }
      mesh.position.set(item.x, 0.35, item.z);
      mesh.rotation.y += 0.06;
    }

    for (const [id, mesh] of this.pickupMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(mesh);
        mesh.material.dispose();
        this.pickupMeshes.delete(id);
      }
    }
  }

  syncCorpses(corpses) {
    const activeIds = new Set();
    for (const c of corpses) {
      activeIds.add(c.id);
      let mesh = this.corpseMeshes.get(c.id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.CircleGeometry(c.radius, 14),
          new THREE.MeshBasicMaterial({ color: 0x3f1d24, transparent: true, opacity: 0.85 })
        );
        mesh.rotation.x = -Math.PI / 2;
        this.scene.add(mesh);
        this.corpseMeshes.set(c.id, mesh);
      }
      mesh.position.set(c.x, 0.03, c.z);
    }
    for (const [id, mesh] of this.corpseMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        this.corpseMeshes.delete(id);
      }
    }
  }

  updateFx(dt) {
    for (let i = this.fxList.length - 1; i >= 0; i -= 1) {
      const fx = this.fxList[i];
      fx.life += dt;
      const t = Math.min(1, fx.life / fx.duration);
      const s = 0.5 + t * fx.maxRadius;
      fx.mesh.scale.set(s, s, 1);
      fx.mat.opacity = 0.9 * (1 - t);
      if (fx.life >= fx.duration) {
        this.scene.remove(fx.mesh);
        fx.mat.dispose();
        this.fxList.splice(i, 1);
      }
    }
  }

  spawnImpact(x, z, color = 0xef4444, count = 6) {
    for (let i = 0; i < count; i += 1) {
      const mesh = new THREE.Mesh(
        this.geos.spark,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 })
      );
      mesh.position.set(x, 0.5, z);
      this.scene.add(mesh);
      const angle = Math.random() * Math.PI * 2;
      const speed = 2 + Math.random() * 3;
      this.impactList.push({
        mesh,
        vx: Math.cos(angle) * speed,
        vy: 2 + Math.random() * 2.5,
        vz: Math.sin(angle) * speed,
        life: 0,
        duration: 0.3 + Math.random() * 0.2,
      });
    }
  }

  updateImpacts(dt) {
    for (let i = this.impactList.length - 1; i >= 0; i -= 1) {
      const it = this.impactList[i];
      it.life += dt;
      it.vy -= 14 * dt;
      it.mesh.position.x += it.vx * dt;
      it.mesh.position.y = Math.max(0.05, it.mesh.position.y + it.vy * dt);
      it.mesh.position.z += it.vz * dt;
      const t = it.life / it.duration;
      it.mesh.material.opacity = Math.max(0, 1 - t);
      if (t >= 1) {
        this.scene.remove(it.mesh);
        it.mesh.material.dispose();
        this.impactList.splice(i, 1);
      }
    }
  }

  render(sim, realDt, shakeOffset = { offsetX: 0, offsetZ: 0 }) {
    const wantRooftop = sim.act === 3;
    if ((wantRooftop && this.builtAct !== 3) || (!wantRooftop && this.builtAct === 3)) {
      this.rebuildArena(sim.obstacles, sim.oilSlicks, sim.arenaHalf, wantRooftop, sim.roomIndex);
    }

    this.liftPad.visible = sim.act === 2 && sim.liftPos.active;
    if (this.liftPad.visible) {
      const s = 1.0 + Math.sin(sim.elapsed * 6) * 0.1;
      this.liftPad.scale.set(s, s, 1);
    }

    this.spotlightDisc.visible = sim.act === 3;
    if (this.spotlightDisc.visible) {
      this.spotlightDisc.position.set(
        Math.cos(sim.spotlightAngle) * 7.5,
        0.05,
        Math.sin(sim.spotlightAngle) * 7.5
      );
    }

    const boss = sim.getActiveBoss();
    if (this.bossSlamRing) {
      if (boss && boss.slamTelegraph > 0) {
        this.bossSlamRing.visible = true;
        this.bossSlamRing.position.set(boss.x, 0.05, boss.z);
        const s = 0.35 + (1 - boss.slamTelegraph / 1.1) * 0.65;
        this.bossSlamRing.scale.set(s, s, 1);
      } else {
        this.bossSlamRing.visible = false;
      }
    }

    const blackout = sim.blackoutTimer > 0;
    const lightAlpha = 1 - Math.exp(-6 * realDt);
    if (this.hemiLight) {
      const targetHemi = blackout ? 0.16 : 0.9;
      this.hemiLight.intensity += (targetHemi - this.hemiLight.intensity) * lightAlpha;
    }
    if (this.dirLight) {
      const targetDir = blackout ? 0.2 : 1.45;
      this.dirLight.intensity += (targetDir - this.dirLight.intensity) * lightAlpha;
    }

    const p = sim.player;
    const pSpeed = Math.hypot(p.vx || 0, p.vz || 0);
    const pBob = pSpeed > 0.6 && p.slideTimer <= 0 ? Math.abs(Math.sin(sim.elapsed * 11)) * 0.08 : 0;
    this.playerGroup.position.set(p.x, pBob, p.z);

    if (this.hitIndicatorGroup) {
      const showHit = (p.hitDirectionTimer || 0) > 0;
      this.hitIndicatorGroup.visible = showHit;
      if (showHit) {
        this.hitIndicatorGroup.position.set(p.x, 0.6, p.z);
        this.hitIndicatorGroup.rotation.y = Math.PI / 2 - p.hitFromAngle;
      }
    }

    if (this.playerSprite) {
      const aspect = this.playerSprite.userData.aspect || 1;
      const baseH = this.playerSprite.userData.baseHeight || 1.95;
      setSpriteFrame(this.playerSprite, frameIndexForAngle(p.aimAngle));
      const slideSquash = p.slideTimer > 0 ? 0.72 : 1.0;
      this.playerSprite.scale.set(baseH * aspect, baseH * slideSquash, 1);
      this.playerSprite.material.rotation =
        p.knockdownTimer > 0 ? Math.PI / 2 : p.slideTimer > 0 ? -0.25 : 0;
      this.playerSprite.material.opacity =
        p.invulnTimer > 0 && p.hitFlash <= 0 && Math.sin(sim.elapsed * 40) < 0 ? 0.35 : 1;

      if (p.hitFlash > 0) {
        this.playerSprite.material.color.setHex(0xef4444);
      } else if (p.slideTimer > 0) {
        this.playerSprite.material.color.setHex(0x7dd3fc);
      } else {
        this.playerSprite.material.color.setHex(0xffffff);
      }
    }

    const laserLen = 11.5;
    const posAttr = this.aimLaser.geometry.attributes.position;
    posAttr.setXYZ(0, p.x, 0.95, p.z);
    posAttr.setXYZ(
      1,
      p.x + Math.cos(p.aimAngle) * laserLen,
      0.95,
      p.z + Math.sin(p.aimAngle) * laserLen
    );
    posAttr.needsUpdate = true;

    this.cursorGroup.position.set(sim.cursor.x, 0.05, sim.cursor.z);

    this.syncDrums(sim.fuelDrums);
    this.syncFireZones(sim.fireZones, sim.elapsed);
    this.syncFuses(sim.fuses, sim.act, sim.elapsed);
    this.syncCarAlarms(sim.carAlarms, sim.elapsed);
    this.syncEnemies(sim.enemies, sim.elapsed);
    this.syncProjectiles(sim.projectiles);
    this.syncPickups(sim.pickups);
    this.syncCorpses(sim.corpses);
    this.updateFx(realDt);
    this.updateImpacts(realDt);
    this.updateRain(realDt);
    this.updateBuildingOcclusion(p, realDt);

    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - realDt);
      this.muzzleLight.intensity = (this.muzzleFlashTimer / 0.075) * 7.5;
    } else if (this.muzzleLight) {
      this.muzzleLight.intensity = 0;
    }

    const lerpAlpha = 1 - Math.exp(-9 * realDt);
    const lookX = Math.max(-4, Math.min(4, (sim.cursor.x - p.x) * 0.25));
    const lookZ = Math.max(-4, Math.min(4, (sim.cursor.z - p.z) * 0.25));
    this.camTarget.x += (p.x + lookX - this.camTarget.x) * lerpAlpha;
    this.camTarget.z += (p.z + lookZ - this.camTarget.z) * lerpAlpha;

    const sx = shakeOffset.offsetX || 0;
    const sz = shakeOffset.offsetZ || 0;
    this.camera.position.set(this.camTarget.x + 22 + sx, 22, this.camTarget.z + 22 + sz);
    this.camera.lookAt(this.camTarget.x + sx, 0, this.camTarget.z + sz);

    this.dirLight.position.set(this.camTarget.x + 18, 30, this.camTarget.z + 14);
    this.dirLight.target.position.copy(this.camTarget);

    this.renderer.render(this.scene, this.camera);
  }

  updateBuildingOcclusion(player, dt) {
    const alpha = 1 - Math.exp(-12 * dt);
    for (const item of this.occluderBuildings) {
      const { obs, mat, trimMat } = item;
      const dx = obs.x - player.x;
      const dz = obs.z - player.z;
      const inFrontOfPlayer = dx + dz > 0.3 && dx + dz < 11.5;
      const alignedWithRay = Math.abs(dx - dz) < (obs.w + obs.d) * 0.55 + 0.9;
      const occluding = inFrontOfPlayer && alignedWithRay;

      const targetOpacity = occluding ? 0.24 : 1.0;
      const targetTrim = occluding ? 0.3 : 1.0;
      mat.opacity += (targetOpacity - mat.opacity) * alpha;
      trimMat.opacity += (targetTrim - trimMat.opacity) * alpha;
      mat.depthWrite = mat.opacity > 0.85;
    }
  }

  dispose() {
    this.renderer.dispose();
  }
}
