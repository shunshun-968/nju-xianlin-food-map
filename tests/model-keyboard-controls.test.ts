import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { OrthographicCamera } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { attachModelKeyboardControls } from '../src/lib/model-keyboard-controls';

function harness(t: TestContext) {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const originals = ['window', 'document'].map((key) =>
    Object.getOwnPropertyDescriptor(globalThis, key),
  );
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });

  const camera = new OrthographicCamera(-20, 20, 20, -20, 0.1, 400);
  camera.position.set(0, 60, 80);
  const controls = new OrbitControls(camera);
  controls.maxPolarAngle = Math.PI / 2.15;
  controls.minZoom = 0.55;
  controls.maxZoom = 4;
  controls.update();

  let interactions = 0;
  let resets = 0;
  let paused = false;
  const orbits: number[] = [];
  const keyboard = attachModelKeyboardControls(controls, {
    onInteract: () => interactions++,
    onReset: () => resets++,
    onOrbit: (radians) => orbits.push(radians),
    isPaused: () => paused,
  });

  t.after(() => {
    keyboard.dispose();
    ['window', 'document'].forEach((key, index) => {
      if (originals[index]) Object.defineProperty(globalThis, key, originals[index]!);
      else Reflect.deleteProperty(globalThis, key);
    });
  });

  const fireKey = (type: 'keydown' | 'keyup', props: Record<string, unknown>) => {
    const { target, ...rest } = props;
    const event = Object.assign(new Event(type, { cancelable: true }), {
      key: '',
      code: '',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      repeat: false,
      isComposing: false,
      ...rest,
    });
    if (target !== undefined) {
      Object.defineProperty(event, 'target', { configurable: true, value: target });
    }
    win.dispatchEvent(event);
    return event;
  };

  return {
    camera,
    controls,
    keyboard,
    fireKey,
    win,
    doc,
    setPaused: (value: boolean) => {
      paused = value;
    },
    interactions: () => interactions,
    resets: () => resets,
    orbits,
  };
}

test('WASD pans smoothly on the horizontal XZ plane without changing camera height', (t) => {
  const h = harness(t);
  const startY = h.camera.position.y;
  const startTargetZ = h.controls.target.z;
  const startTargetX = h.controls.target.x;

  const downW = h.fireKey('keydown', { code: 'KeyW', key: 'w' });
  assert.equal(downW.defaultPrevented, true);
  assert.equal(h.keyboard.tick(0.05, 80, false), true);
  assert.equal(h.camera.position.y, startY);
  assert.ok(h.controls.target.z < startTargetZ);
  h.fireKey('keyup', { code: 'KeyW', key: 'w' });

  // Damping continues smoothly for a moment after release.
  const zAtRelease = h.controls.target.z;
  assert.equal(h.keyboard.tick(0.05, 80, false), true);
  assert.ok(h.controls.target.z < zAtRelease);

  h.fireKey('keydown', { code: 'KeyD', key: 'd' });
  assert.equal(h.keyboard.tick(0.05, 80, true), true);
  assert.ok(h.controls.target.x > startTargetX);
  h.fireKey('keyup', { code: 'KeyD', key: 'd' });
  assert.ok(h.interactions() >= 3);
});

test('Q/E and arrow keys orbit smoothly and respect plan-mode rotate lock', (t) => {
  const h = harness(t);
  const startPos = h.camera.position.clone();
  const distance = h.controls.getDistance();

  h.fireKey('keydown', { code: 'KeyQ', key: 'q' });
  assert.equal(h.keyboard.tick(0.05, 80, true), true);
  assert.ok(startPos.distanceTo(h.camera.position) > 0.1);
  assert.ok(Math.abs(h.controls.getDistance() - distance) < 1e-6);
  assert.ok(h.orbits.length > 0 && h.orbits[0] > 0);
  h.fireKey('keyup', { code: 'KeyQ', key: 'q' });

  // Plan mode disables rotate; Q/E must not move the camera.
  h.controls.enableRotate = false;
  const lockedPos = h.camera.position.clone();
  const qEvent = h.fireKey('keydown', { code: 'KeyQ', key: 'q' });
  assert.equal(qEvent.defaultPrevented, false);
  assert.equal(h.keyboard.tick(0.05, 80, true), false);
  assert.ok(lockedPos.equals(h.camera.position));
});

test('zoom (+ / -), reset (R), modifier keys, and editable targets behave safely', (t) => {
  const h = harness(t);
  h.fireKey('keydown', { code: 'Equal', key: '+' });
  assert.equal(h.keyboard.tick(0.05, 80, true), true);
  assert.ok(h.camera.zoom > 1);
  h.fireKey('keyup', { code: 'Equal', key: '+' });

  // Ctrl+R is a browser refresh shortcut and must never be intercepted.
  const ctrlR = h.fireKey('keydown', { code: 'KeyR', key: 'r', ctrlKey: true });
  assert.equal(ctrlR.defaultPrevented, false);
  assert.equal(h.resets(), 0);

  // Plain R resets view once (ignoring key repeat).
  const plainR = h.fireKey('keydown', { code: 'KeyR', key: 'r' });
  assert.equal(plainR.defaultPrevented, true);
  assert.equal(h.resets(), 1);
  h.fireKey('keydown', { code: 'KeyR', key: 'r', repeat: true });
  assert.equal(h.resets(), 1);

  // Inputs and paused scenes ignore WASD.
  const fakeInput = {
    closest: (selector: string) => (selector.includes('input') ? {} : null),
  };
  const inputEvent = h.fireKey('keydown', { code: 'KeyW', key: 'w', target: fakeInput });
  assert.equal(inputEvent.defaultPrevented, false);

  h.setPaused(true);
  const pausedEvent = h.fireKey('keydown', { code: 'KeyW', key: 'w' });
  assert.equal(pausedEvent.defaultPrevented, false);
});
