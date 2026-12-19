/**
 * Fixed-timestep accumulator: converts variable frame time into a whole number
 * of simulation steps plus a remainder, so physics is frame-rate independent.
 */
export function consumeFixedSteps(accumulator, dt, step, maxSteps = 5) {
  if (!(step > 0)) return { steps: 0, remainder: accumulator };
  let acc = accumulator + Math.max(0, dt);
  let steps = 0;
  while (acc >= step && steps < maxSteps) {
    acc -= step;
    steps += 1;
  }
  // After a long hitch, keep at most one step banked so catch-up can't spiral.
  if (acc > step) acc = step;
  return { steps, remainder: acc };
}
