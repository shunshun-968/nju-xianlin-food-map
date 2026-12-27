import { MathUtils, Spherical, Vector3 } from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const PAN_SPEED_FACTOR = 1.15; // viewport half-spans per second
const ORBIT_SPEED = 1.65; // radians per second
const ZOOM_SPEED = 1.35; // log-scale zoom per second
const SHIFT_BOOST = 1.75;
const DAMPING_RATE = 14;
const VELOCITY_EPSILON = 1e-4;

type ControlAction =
  | 'forward'
  | 'backward'
  | 'left'
  | 'right'
  | 'orbitLeft'
  | 'orbitRight'
  | 'tiltUp'
  | 'tiltDown'
  | 'zoomIn'
  | 'zoomOut';

function actionForEvent(event: KeyboardEvent): ControlAction | 'reset' | null {
  switch (event.code) {
    case 'KeyW':
      return 'forward';
    case 'KeyS':
      return 'backward';
    case 'KeyA':
      return 'left';
    case 'KeyD':
      return 'right';
    case 'KeyQ':
    case 'ArrowLeft':
      return 'orbitLeft';
    case 'KeyE':
    case 'ArrowRight':
      return 'orbitRight';
    case 'ArrowUp':
      return 'tiltUp';
    case 'ArrowDown':
      return 'tiltDown';
    case 'Equal':
    case 'NumpadAdd':
      return 'zoomIn';
    case 'Minus':
    case 'NumpadSubtract':
      return 'zoomOut';
    case 'KeyR':
      return 'reset';
    default:
      break;
  }
  const key = event.key.toLowerCase();
  if (key === 'w') return 'forward';
  if (key === 's') return 'backward';
  if (key === 'a') return 'left';
  if (key === 'd') return 'right';
  if (key === 'q' || event.key === 'ArrowLeft') return 'orbitLeft';
  if (key === 'e' || event.key === 'ArrowRight') return 'orbitRight';
  if (event.key === 'ArrowUp') return 'tiltUp';
  if (event.key === 'ArrowDown') return 'tiltDown';
  if (key === '+' || key === '=') return 'zoomIn';
  if (key === '-') return 'zoomOut';
  if (key === 'r') return 'reset';
  return null;
}

function isEditableOrHandledTarget(target: EventTarget | null) {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  return !!(target as Element).closest(
    'input, textarea, select, [contenteditable], dialog[open], .detail-top, .sidebar-handle, .model-compass',
  );
}

/** Smooth velocity-damped WASD/QE/Arrow/Zoom/Reset keyboard controls for 3D model scenes. */
export function attachModelKeyboardControls(
  controls: OrbitControls,
  options: {
    onInteract: () => void;
    onReset: () => void;
    onOrbit?: (radians: number) => void;
    isPaused?: () => boolean;
  },
) {
  const held = new Set<ControlAction>();
  let shiftHeld = false;
  let panForwardVel = 0;
  let panRightVel = 0;
  let orbitAzimuthVel = 0;
  let orbitPolarVel = 0;
  let zoomVel = 0;

  const forward = new Vector3();
  const right = new Vector3();
  const panDelta = new Vector3();
  const offset = new Vector3();
  const beforeOrbit = new Vector3();
  const afterOrbit = new Vector3();
  const spherical = new Spherical();
  const worldUp = new Vector3(0, 1, 0);

  const clear = () => {
    held.clear();
    shiftHeld = false;
    panForwardVel = 0;
    panRightVel = 0;
    orbitAzimuthVel = 0;
    orbitPolarVel = 0;
    zoomVel = 0;
  };

  const keydown = (event: KeyboardEvent) => {
    if (event.key === 'Shift') shiftHeld = true;
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      options.isPaused?.() ||
      !controls.enabled ||
      isEditableOrHandledTarget(event.target)
    ) {
      return;
    }
    const action = actionForEvent(event);
    if (!action) return;
    if (action === 'reset') {
      if (event.repeat) return;
      event.preventDefault();
      clear();
      options.onReset();
      return;
    }
    if (
      (action === 'orbitLeft' ||
        action === 'orbitRight' ||
        action === 'tiltUp' ||
        action === 'tiltDown') &&
      !controls.enableRotate
    ) {
      return;
    }
    if ((action === 'zoomIn' || action === 'zoomOut') && !controls.enableZoom) {
      return;
    }
    if (
      (action === 'forward' ||
        action === 'backward' ||
        action === 'left' ||
        action === 'right') &&
      !controls.enablePan
    ) {
      return;
    }
    event.preventDefault();
    held.add(action);
  };

  const keyup = (event: KeyboardEvent) => {
    if (event.key === 'Shift') shiftHeld = false;
    const action = actionForEvent(event);
    if (action && action !== 'reset') held.delete(action);
  };

  const visibility = () => {
    if (document.hidden) clear();
  };

  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', visibility);

  const tick = (delta: number, range: number, reducedMotion = false) => {
    if (!controls.enabled || options.isPaused?.()) {
      if (held.size) clear();
      return false;
    }
    const dt = Math.min(Math.max(delta, 0), 0.08);
    if (dt <= 0) return false;

    const boost = shiftHeld ? SHIFT_BOOST : 1;
    const targetForward =
      ((held.has('forward') ? 1 : 0) - (held.has('backward') ? 1 : 0)) * boost;
    const targetRight = ((held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0)) * boost;
    const targetAzimuth =
      controls.enableRotate
        ? ((held.has('orbitLeft') ? 1 : 0) - (held.has('orbitRight') ? 1 : 0)) * boost
        : 0;
    const targetPolar =
      controls.enableRotate
        ? ((held.has('tiltDown') ? 1 : 0) - (held.has('tiltUp') ? 1 : 0)) * boost
        : 0;
    const targetZoom =
      controls.enableZoom
        ? ((held.has('zoomIn') ? 1 : 0) - (held.has('zoomOut') ? 1 : 0)) * boost
        : 0;

    const blend = reducedMotion ? 1 : 1 - Math.exp(-dt * DAMPING_RATE);
    panForwardVel += (targetForward - panForwardVel) * blend;
    panRightVel += (targetRight - panRightVel) * blend;
    orbitAzimuthVel += (targetAzimuth - orbitAzimuthVel) * blend;
    orbitPolarVel += (targetPolar - orbitPolarVel) * blend;
    zoomVel += (targetZoom - zoomVel) * blend;

    if (Math.abs(panForwardVel) < VELOCITY_EPSILON && targetForward === 0) panForwardVel = 0;
    if (Math.abs(panRightVel) < VELOCITY_EPSILON && targetRight === 0) panRightVel = 0;
    if (Math.abs(orbitAzimuthVel) < VELOCITY_EPSILON && targetAzimuth === 0) orbitAzimuthVel = 0;
    if (Math.abs(orbitPolarVel) < VELOCITY_EPSILON && targetPolar === 0) orbitPolarVel = 0;
    if (Math.abs(zoomVel) < VELOCITY_EPSILON && targetZoom === 0) zoomVel = 0;

    let moved = false;
    const camera = controls.object;

    if ((panForwardVel !== 0 || panRightVel !== 0) && controls.enablePan) {
      // Project camera view direction onto XZ ground plane; fall back to screen-up in top-down plan mode.
      forward.copy(controls.target).sub(camera.position);
      forward.y = 0;
      if (forward.lengthSq() < 1e-6) {
        camera.updateMatrixWorld();
        forward.setFromMatrixColumn(camera.matrixWorld, 1);
        forward.y = 0;
      }
      if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
      else forward.normalize();

      right.crossVectors(forward, worldUp);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      else right.normalize();

      const zoom = 'zoom' in camera && typeof camera.zoom === 'number' ? Math.max(0.25, camera.zoom) : 1;
      const panSpeed = (Math.max(10, range) / zoom) * PAN_SPEED_FACTOR * dt;
      panDelta
        .set(0, 0, 0)
        .addScaledVector(forward, panForwardVel * panSpeed)
        .addScaledVector(right, panRightVel * panSpeed);
      camera.position.add(panDelta);
      controls.target.add(panDelta);
      moved = true;
    }

    if ((orbitAzimuthVel !== 0 || orbitPolarVel !== 0) && controls.enableRotate) {
      offset.copy(camera.position).sub(controls.target);
      beforeOrbit.copy(offset).normalize();
      spherical.setFromVector3(offset);
      spherical.theta = MathUtils.clamp(
        spherical.theta + orbitAzimuthVel * ORBIT_SPEED * dt,
        controls.minAzimuthAngle,
        controls.maxAzimuthAngle,
      );
      spherical.phi = MathUtils.clamp(
        spherical.phi + orbitPolarVel * ORBIT_SPEED * dt,
        controls.minPolarAngle,
        controls.maxPolarAngle,
      );
      spherical.makeSafe();
      camera.position.copy(controls.target).add(offset.setFromSpherical(spherical));
      if (options.onOrbit) {
        afterOrbit.copy(camera.position).sub(controls.target).normalize();
        if (beforeOrbit.lengthSq() && afterOrbit.lengthSq()) {
          const radians = beforeOrbit.angleTo(afterOrbit);
          if (radians > 1e-7) options.onOrbit(radians);
        }
      }
      moved = true;
    }

    if (zoomVel !== 0 && controls.enableZoom && 'zoom' in camera && typeof camera.zoom === 'number') {
      const nextZoom = MathUtils.clamp(
        camera.zoom * Math.exp(zoomVel * ZOOM_SPEED * dt),
        controls.minZoom,
        controls.maxZoom,
      );
      if (Math.abs(nextZoom - camera.zoom) > 1e-6) {
        camera.zoom = nextZoom;
        if ('updateProjectionMatrix' in camera && typeof camera.updateProjectionMatrix === 'function') {
          camera.updateProjectionMatrix();
        }
        moved = true;
      }
    }

    if (moved) options.onInteract();
    return moved;
  };

  return {
    tick,
    clear,
    dispose() {
      clear();
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
