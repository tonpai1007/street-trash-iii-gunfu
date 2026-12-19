/** Pure Gamepad API mapping so input logic stays testable without a browser. */

export const GAMEPAD_DEADZONE = 0.25;

export const PAD_BUTTON = {
  slide: 0, // A / cross
  cqc: 1, // B / circle
  reload: 2, // X / square
  bottle: 3, // Y / triangle
  prevWeapon: 4, // LB
  nextWeapon: 5, // RB
  focus: 6, // LT
  switch: 8, // Back / Select
  pause: 9, // Start
};

function applyDeadzone(value, deadzone) {
  const magnitude = Math.abs(value);
  if (magnitude <= deadzone) return 0;
  return Math.sign(value) * ((magnitude - deadzone) / (1 - deadzone));
}

/** Normalize a raw Gamepad into sticks + named buttons. Returns null without a pad. */
export function readGamepad(pad, deadzone = GAMEPAD_DEADZONE) {
  if (!pad) return null;
  const axes = pad.axes || [];
  const buttons = pad.buttons || [];
  const pressed = (i) => Boolean(buttons[i] && (buttons[i].pressed || buttons[i].value > 0.5));
  const trigger = (i) => Boolean(buttons[i] && buttons[i].value > 0.2);
  return {
    moveX: applyDeadzone(axes[0] || 0, deadzone),
    moveZ: applyDeadzone(axes[1] || 0, deadzone),
    aimX: applyDeadzone(axes[2] || 0, deadzone),
    aimZ: applyDeadzone(axes[3] || 0, deadzone),
    fire: trigger(7),
    buttons: {
      slide: pressed(PAD_BUTTON.slide),
      cqc: pressed(PAD_BUTTON.cqc),
      reload: pressed(PAD_BUTTON.reload),
      bottle: pressed(PAD_BUTTON.bottle),
      prevWeapon: pressed(PAD_BUTTON.prevWeapon),
      nextWeapon: pressed(PAD_BUTTON.nextWeapon),
      focus: pressed(PAD_BUTTON.focus),
      switch: pressed(PAD_BUTTON.switch),
      pause: pressed(PAD_BUTTON.pause),
    },
  };
}

/** Left stick -> the existing WASD input model. Stick up is negative Y. */
export function gamepadToKeys(state, threshold = 0.35) {
  if (!state) return { w: false, a: false, s: false, d: false };
  return {
    w: state.moveZ < -threshold,
    s: state.moveZ > threshold,
    a: state.moveX < -threshold,
    d: state.moveX > threshold,
  };
}
