/**
 * Single-Owner Game-Feel Controller (game-feel skill pattern):
 * - Overlapping hit-stops share one deadline and restore timeScale cleanly to 1.0
 * - Trauma decays in real (unscaled) time using summed sines so shake never freezes
 * - Includes reduceShake accessibility toggle
 */

export const FEEL_TIERS = {
  small: { trauma: 0.14, hitStop: 0, slow: 1.0 },
  medium: { trauma: 0.36, hitStop: 0.045, slow: 0.08 },
  large: { trauma: 0.78, hitStop: 0.11, slow: 0.05 },
};

export class FeelController {
  constructor() {
    this.decay = 1.6;
    this.maxOffset = 0.75;
    this.strength = 1.0;
    this.reduceShake = false;
    this.reset();
  }

  reset() {
    this.trauma = 0;
    this.timeScale = 1.0;
    this.hitStopRemaining = 0;
    this.shakePhase = 0;
  }

  setReduceShake(reduced) {
    this.reduceShake = Boolean(reduced);
    this.strength = this.reduceShake ? 0.25 : 1.0;
  }

  toggleReduceShake() {
    this.setReduceShake(!this.reduceShake);
    return this.reduceShake;
  }

  addTrauma(amount) {
    this.trauma = Math.min(1.0, this.trauma + Math.max(0, amount));
  }

  triggerHitStop(duration = 0.05, slow = 0.08) {
    if (duration <= 0) return;
    this.hitStopRemaining = Math.max(this.hitStopRemaining, duration);
    this.timeScale = Math.min(this.timeScale, Math.max(0, slow));
  }

  feedback(tierName = 'small') {
    const tier = FEEL_TIERS[tierName] || FEEL_TIERS.small;
    this.addTrauma(tier.trauma);
    if (tier.hitStop > 0) {
      this.triggerHitStop(tier.hitStop, tier.slow);
    }
  }

  /**
   * Advance real-time feel timers and return current simulation timeScale + camera shake offset.
   * @param {number} realDt unscaled frame delta in seconds
   */
  update(realDt) {
    if (this.hitStopRemaining > 0) {
      this.hitStopRemaining = Math.max(0, this.hitStopRemaining - realDt);
      if (this.hitStopRemaining === 0) {
        this.timeScale = 1.0;
      }
    }

    let offsetX = 0;
    let offsetZ = 0;
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - this.decay * realDt);
      const shake = this.trauma * this.trauma * this.strength;
      this.shakePhase += realDt * 34.0;
      offsetX = this.maxOffset * shake * Math.sin(this.shakePhase * 1.7);
      offsetZ = this.maxOffset * shake * Math.sin(this.shakePhase * 2.3);
    }

    return {
      timeScale: this.timeScale,
      offsetX,
      offsetZ,
    };
  }
}
