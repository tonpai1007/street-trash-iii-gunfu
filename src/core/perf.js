/**
 * Frame-time driven render-scale controller: drops the render resolution when
 * frames stay slow (mobile GPU pressure, dense waves) and climbs back once
 * there is headroom again. Pure and time-based, so it is testable headless.
 */
export const RENDER_SCALE_MIN = 0.75;
export const RENDER_SCALE_MAX = 1;
export const RENDER_SCALE_STEP = 0.125;

const SLOW_FRAME_MS = 24;
const FAST_FRAME_MS = 15;
const SLOW_HOLD_S = 1.5;
const FAST_HOLD_S = 5;
const EMA_WEIGHT = 0.08;

const clampScale = (value, min, max) => Math.min(max, Math.max(min, value));

export function createAdaptiveQuality({
  minScale = RENDER_SCALE_MIN,
  maxScale = RENDER_SCALE_MAX,
  initialScale = maxScale,
} = {}) {
  let scale = clampScale(initialScale, minScale, maxScale);
  let emaMs = 16.7;
  let slowFor = 0;
  let fastFor = 0;

  return {
    get scale() {
      return scale;
    },
    get frameMs() {
      return emaMs;
    },
    /** Feed one frame (dt in seconds); returns the new scale when it changed, else null. */
    sample(dt) {
      if (!(dt > 0)) return null;
      const frameMs = dt * 1000;
      emaMs = emaMs * (1 - EMA_WEIGHT) + frameMs * EMA_WEIGHT;
      if (emaMs > SLOW_FRAME_MS) {
        slowFor += dt;
        fastFor = 0;
      } else if (emaMs < FAST_FRAME_MS) {
        fastFor += dt;
        slowFor = 0;
      } else {
        slowFor = Math.max(0, slowFor - dt);
        fastFor = Math.max(0, fastFor - dt);
      }
      if (slowFor >= SLOW_HOLD_S && scale > minScale) {
        scale = clampScale(scale - RENDER_SCALE_STEP, minScale, maxScale);
        slowFor = 0;
        return scale;
      }
      if (fastFor >= FAST_HOLD_S && scale < maxScale) {
        scale = clampScale(scale + RENDER_SCALE_STEP, minScale, maxScale);
        fastFor = 0;
        return scale;
      }
      return null;
    },
    /** Forget frame history (after a long pause or a WebGL context loss). */
    reset() {
      emaMs = 16.7;
      slowFor = 0;
      fastFor = 0;
    },
  };
}
