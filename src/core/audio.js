/**
 * Procedural WebAudio synthesizer for grounded Urban Gun-Fu combat.
 */
export class UrbanSoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.suspended = false;
    this.musicVolume = 1;
    this.musicTimer = null;
    this.musicGain = null;
    this.musicIntensity = 0;
    this.musicStep = 0;
    this.musicNextTime = 0;
    this.musicMood = 'street';
    this.ambienceNodes = null;
    this.ambienceTimer = null;
    this.noiseBuffer = null;
  }

  ensureContext() {
    if (this.muted || this.suspended) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /** Silence all audio while the page is backgrounded without tearing down the engine. */
  setSuspended(suspended) {
    const next = Boolean(suspended);
    if (this.suspended === next) return this.suspended;
    this.suspended = next;
    if (!this.ctx) return this.suspended;
    if (next) {
      this.ctx.suspend?.().catch?.(() => {});
    } else if (!this.muted) {
      const resume = this.ctx.resume?.();
      if (resume?.then) {
        resume
          .then(() => {
            if (this.ctx) this.musicNextTime = this.ctx.currentTime + 0.05;
          })
          .catch(() => {});
      }
      this.musicNextTime = this.ctx.currentTime + 0.05;
    }
    return this.suspended;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.musicGain) {
      this.musicGain.gain.value = this.muted ? 0 : MUSIC_GAIN * this.musicVolume;
    }
    if (this.ambienceNodes) {
      this.ambienceNodes.gain.gain.value = this.muted ? 0 : AMBIENCE_GAIN;
    }
    if (!this.muted && !this.suspended) this.ensureContext();
    return this.muted;
  }

  /** Output node for world SFX: a stereo panner when offset, else the speakers. */
  sfxOutput(pan = 0) {
    if (!this.ctx || !pan) return this.ctx.destination;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(this.ctx.destination);
    return panner;
  }

  setMusicVolume(value) {
    this.musicVolume = Math.max(0, Math.min(1, Number(value) || 0));
    if (this.musicGain) {
      this.musicGain.gain.value = this.muted ? 0 : MUSIC_GAIN * this.musicVolume;
    }
    return this.musicVolume;
  }

  playShot(weaponId = 'pistol_9mm', pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.sfxOutput(pan);
    const isShotgun = weaponId === 'breacher_12g';
    const isPdw = weaponId === 'pdw_9';
    const isHeavy = weaponId === 'rifle_308' || weaponId === 'revolver_357';

    // Low body thump
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(isShotgun ? 190 : isHeavy ? 270 : isPdw ? 390 : 320, now);
    osc.frequency.exponentialRampToValueAtTime(
      isShotgun ? 32 : isHeavy ? 48 : isPdw ? 95 : 58,
      now + (isShotgun ? 0.2 : 0.11)
    );
    gain.gain.setValueAtTime(isShotgun ? 0.24 : isHeavy ? 0.2 : 0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isShotgun ? 0.22 : 0.13));
    osc.connect(gain).connect(out);
    osc.start(now);
    osc.stop(now + (isShotgun ? 0.23 : 0.14));

    // Muzzle crack: the high transient that reads as a gunshot on small speakers
    const crackLen = Math.floor(ctx.sampleRate * 0.06);
    const buf = ctx.createBuffer(1, crackLen, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < crackLen; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / crackLen);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = isShotgun ? 400 : 1500;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(isShotgun ? 0.24 : isHeavy ? 0.18 : 0.14, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    noise.connect(hp).connect(nGain).connect(out);
    noise.start(now);
  }

  playHitTick(killed = false) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(killed ? 1600 : 1200, now);
    osc.frequency.exponentialRampToValueAtTime(killed ? 900 : 700, now + (killed ? 0.055 : 0.035));
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (killed ? 0.06 : 0.04));
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (killed ? 0.065 : 0.045));
  }

  playMagThrow() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.09);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playSlide() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.14);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playCqcShove() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.14);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playWallSlam(pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.16);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain).connect(this.sfxOutput(pan));
    osc.start(now);
    osc.stop(now + 0.19);
  }

  playExplosion(pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.35);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    osc.connect(gain).connect(this.sfxOutput(pan));
    osc.start(now);
    osc.stop(now + 0.4);
  }

  playReload() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [640, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.06;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.07, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.07);
    });
  }

  playHit() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(130, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.13);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playLevelUp() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [392, 493.88, 587.33, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.09, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.22);
    });
  }

  playGameOver() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [280, 210, 150, 90].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      const t = now + i * 0.09;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  playCarAlarm(pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [520, 440, 520, 440].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      const t = now + i * 0.14;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      osc.connect(gain).connect(this.sfxOutput(pan));
      osc.start(t);
      osc.stop(t + 0.11);
    });
  }

  playFinisher() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(840, now + 0.12);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  playVictory() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [440, 554.37, 659.25, 880, 1108.73].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.08;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.1, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  playRankUp() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.07, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.13);
    });
  }

  playRankDown() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [330, 261.63, 196].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      const t = now + i * 0.05;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.06, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.15);
    });
  }

  playWitchTime() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(120, now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.4);
    subGain.gain.setValueAtTime(0.16, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    sub.connect(subGain).connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.46);

    const shimmer = ctx.createOscillator();
    const shimmerGain = ctx.createGain();
    shimmer.type = 'triangle';
    shimmer.frequency.setValueAtTime(880, now);
    shimmer.frequency.exponentialRampToValueAtTime(1760, now + 0.3);
    shimmerGain.gain.setValueAtTime(0.04, now);
    shimmerGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    shimmer.connect(shimmerGain).connect(ctx.destination);
    shimmer.start(now);
    shimmer.stop(now + 0.33);
  }

  playParry() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1400, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.07);
    gain.gain.setValueAtTime(0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  playMelee() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.1);
    gain.gain.setValueAtTime(0.13, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  // ---- Adaptive procedural score ----

  startMusic() {
    const ctx = this.ensureContext();
    if (!ctx || this.musicTimer) return;
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = MUSIC_GAIN * this.musicVolume;
    this.musicGain.connect(ctx.destination);
    this.musicIntensity = 0;
    this.musicStep = 0;
    this.musicNextTime = ctx.currentTime + 0.1;
    this.musicTimer = setInterval(() => this.scheduleMusic(), 40);
  }

  stopMusic() {
    if (this.musicTimer) clearInterval(this.musicTimer);
    this.musicTimer = null;
    if (this.musicGain) {
      this.musicGain.disconnect();
      this.musicGain = null;
    }
  }

  setMusicIntensity(level) {
    this.musicIntensity = Math.max(0, Math.min(3, Math.floor(Number(level) || 0)));
  }

  scheduleMusic() {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain || this.muted || this.suspended) return;
    // After background suspension the wall clock has moved on; jump ahead so
    // the scheduler does not try to catch up on minutes of missed notes.
    if (this.musicNextTime < ctx.currentTime) this.musicNextTime = ctx.currentTime + 0.05;
    const ahead = ctx.currentTime + 0.12;
    while (this.musicNextTime < ahead) {
      this.playMusicStep(this.musicStep, this.musicNextTime);
      this.musicStep = (this.musicStep + 1) % 32;
      this.musicNextTime += MUSIC_EIGHTH;
    }
  }

  musicTone(type, freq, t, dur, vol, opts = {}) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (opts.toFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.toFreq), t + dur);
    }
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = osc;
    if (opts.filter) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = opts.filter;
      osc.connect(filter);
      node = filter;
    }
    node.connect(gain).connect(this.musicGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  musicNoise(t, dur, vol, filterFreq = 6000) {
    const ctx = this.ctx;
    if (!this.noiseBuffer) {
      const len = Math.floor(ctx.sampleRate * 0.1);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = filterFreq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(gain).connect(this.musicGain);
    src.start(t);
    src.stop(t + dur + 0.01);
  }

  playMusicStep(step, t) {
    const layers = musicLayersFor(this.musicIntensity);
    const bar = Math.floor(step / MUSIC_BAR_STEPS) % 4;
    const stepInBar = step % MUSIC_BAR_STEPS;
    const boss = this.musicMood === 'boss';
    const root = (boss ? MUSIC_BOSS_ROOTS : MUSIC_BASS_ROOTS)[bar];

    if (stepInBar === 0) {
      this.musicTone('sine', root, t, MUSIC_EIGHTH * 6, 0.09, { toFreq: root * 0.85 });
      if (layers.pad) {
        for (const mult of [2, 2.3784, 2.9966]) {
          this.musicTone('sawtooth', root * mult, t, MUSIC_EIGHTH * 7, 0.012, { filter: 420 });
        }
      }
    }
    if (layers.drums && (stepInBar === 0 || stepInBar === 4)) {
      this.musicTone('sine', 120, t, 0.18, 0.16, { toFreq: 42 });
    }
    if (layers.hats && stepInBar % 2 === 0) {
      this.musicNoise(t, 0.05, 0.045, 7000);
    }
    if (layers.doubleHats && stepInBar % 2 === 1) {
      this.musicNoise(t, 0.03, 0.02, 9000);
    }
    if (layers.stabs && (stepInBar === 6 || stepInBar === 7)) {
      this.musicTone('triangle', root * 4.24, t, 0.12, 0.03);
    }
    if (boss && stepInBar === 2) {
      this.musicTone('sawtooth', root * 4.5, t, MUSIC_EIGHTH * 2, 0.02, { filter: 900 });
    }
  }

  setMusicMood(mood) {
    this.musicMood = mood === 'boss' ? 'boss' : 'street';
    return this.musicMood;
  }

  /** Procedural zombie groan; pan and volume come from proximity in main.js. */
  playGroan({ volume = 0.05, pan = 0, pitch = 90 } = {}) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.linearRampToValueAtTime(pitch * 0.7, now + 0.5);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.12);
    gain.gain.linearRampToValueAtTime(0.0001, now + 0.6);
    osc.connect(lp).connect(gain).connect(this.sfxOutput(pan));
    osc.start(now);
    osc.stop(now + 0.62);
  }

  /** Metallic steel-jacket ricochet ping. */
  playRicochet() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3200;
    bp.Q.value = 7;
    osc.type = 'square';
    osc.frequency.setValueAtTime(2400, now);
    osc.frequency.exponentialRampToValueAtTime(850, now + 0.07);
    gain.gain.setValueAtTime(0.03, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(bp).connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /** Dull wooden clack for domino knockbacks. */
  playDomino() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.06);
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(lp).connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /** Short crackle when burning oil singes something. */
  playFireTick() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.06);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    bp.Q.value = 0.8;
    const gain = ctx.createGain();
    gain.gain.value = 0.05;
    src.connect(bp).connect(gain).connect(ctx.destination);
    src.start(now);
  }

  startAmbience() {
    const ctx = this.ensureContext();
    if (!ctx || this.ambienceNodes) return;
    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : AMBIENCE_GAIN;
    gain.connect(ctx.destination);

    // Layered rain bed: low rumble body, soft band-passed hiss, faint shimmer.
    // Smoothed noise + gentle filters read as rain instead of harsh static.
    const len = Math.floor(ctx.sampleRate * 3);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i += 1) {
      const white = Math.random() * 2 - 1;
      last = last * 0.55 + white * 0.45;
      data[i] = last;
    }

    const layer = (filterType, frequency, q, level) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const layerGain = ctx.createGain();
      layerGain.gain.value = level;
      src.connect(filter).connect(layerGain).connect(gain);
      src.start();
      return { src, gain: layerGain };
    };

    const rumble = layer('lowpass', 380, 0.5, 0.3);
    const hiss = layer('bandpass', 2400, 0.45, 0.05);
    const shimmer = layer('bandpass', 5200, 0.7, 0.018);

    // Slow gust modulation so the bed breathes instead of sitting static.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.02;
    lfo.connect(lfoGain).connect(hiss.gain.gain);
    lfo.start();

    this.ambienceNodes = {
      gain,
      sources: [rumble.src, hiss.src, shimmer.src, lfo],
    };
    this.ambienceTimer = setTimeout(() => this.playDistantSiren(), 5000);
  }

  playDistantSiren() {
    if (!this.ambienceNodes) return;
    if (this.suspended) {
      this.ambienceTimer = setTimeout(() => this.playDistantSiren(), 4000);
      return;
    }
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    osc.type = 'sine';
    lp.type = 'lowpass';
    lp.frequency.value = 1100;
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.linearRampToValueAtTime(760, now + 0.9);
    osc.frequency.linearRampToValueAtTime(610, now + 1.8);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.02, now + 0.5);
    gain.gain.linearRampToValueAtTime(0.0001, now + 2.0);
    osc.connect(lp).connect(gain).connect(this.ambienceNodes.gain);
    osc.start(now);
    osc.stop(now + 2.1);
    this.ambienceTimer = setTimeout(
      () => this.playDistantSiren(),
      14000 + Math.random() * 12000
    );
  }

  stopAmbience() {
    if (this.ambienceTimer) clearTimeout(this.ambienceTimer);
    this.ambienceTimer = null;
    if (this.ambienceNodes) {
      for (const src of this.ambienceNodes.sources || []) {
        try {
          src.stop();
        } catch {
          // already stopped
        }
      }
      this.ambienceNodes.gain.disconnect();
      this.ambienceNodes = null;
    }
  }
}

const MUSIC_GAIN = 0.17;
const MUSIC_BPM = 84;
const MUSIC_EIGHTH = 60 / MUSIC_BPM / 2;
const MUSIC_BAR_STEPS = 8;
const MUSIC_BASS_ROOTS = [55, 55, 43.65, 49]; // A1 A1 F1 G1

/** Map run danger to a 0-3 music intensity. */
export function musicIntensityFor({
  bossActive = false,
  hpRatio = 1,
  grabbed = false,
  nearestEnemyDist = Infinity,
  rankMin = 0,
} = {}) {
  if (bossActive || grabbed || hpRatio < 0.3) return 3;
  if (nearestEnemyDist < 14) return 2;
  if (rankMin >= 40) return 1;
  return 0;
}

export function musicLayersFor(intensity) {
  const level = Math.max(0, Math.min(3, Math.floor(Number(intensity) || 0)));
  return {
    pad: level >= 1,
    drums: level >= 2,
    hats: level >= 2,
    doubleHats: level >= 3,
    stabs: level >= 3,
  };
}

const AMBIENCE_GAIN = 0.05;
const MUSIC_BOSS_ROOTS = [46.25, 49.0, 43.65, 41.2]; // F#1 G1 F1 E1

/** Isometric screen-right is world (1, 0, -1); map an offset to a stereo pan. */
export function panForOffset(dx, dz, spread = 14) {
  return Math.max(-0.9, Math.min(0.9, (dx - dz) / spread));
}

/** Linear falloff for positional cues, silent beyond maxDist. */
export function proximityVolume(dist, maxDist = 18, maxVol = 0.09) {
  const d = Math.max(0, Number(dist) || 0);
  if (d >= maxDist) return 0;
  return maxVol * (1 - d / maxDist);
}
