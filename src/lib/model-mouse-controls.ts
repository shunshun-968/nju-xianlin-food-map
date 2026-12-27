import { MathUtils, Spherical, Vector3 } from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/** Add click-to-orbit without synthetic drags or private OrbitControls APIs.
 * OrbitControls still owns left-drag pan, wheel zoom and touch gestures.
 * All model cameras in this project use +Y as up.
 */
export function attachModelMouseControls(
  canvas: HTMLCanvasElement,
  controls: OrbitControls,
  onInteract: () => void,
  onRotationModeChange?: (active: boolean) => void,
  onOrbit?: (radians: number) => void,
) {
  let active = false;
  let previous: [number, number] | null = null;
  let rightDown: [number, number] | null = null;
  let dragOrbitButton: 0 | 2 | null = null;
  let dragOrbitPrev: [number, number] | null = null;
  const offset = new Vector3();
  const beforeOrbit = new Vector3();
  const afterOrbit = new Vector3();
  const spherical = new Spherical();
  const reset = () => {
    active = false;
    previous = null;
    rightDown = null;
    dragOrbitButton = null;
    dragOrbitPrev = null;
    canvas.dataset.rotationMode = 'false';
    onRotationModeChange?.(false);
  };
  reset();

  const applyOrbitDelta = (dx: number, dy: number) => {
    const scale = (2 * Math.PI * controls.rotateSpeed) / Math.max(canvas.clientHeight, 1);
    offset.copy(controls.object.position).sub(controls.target);
    beforeOrbit.copy(offset).normalize();
    spherical.setFromVector3(offset);
    spherical.theta = MathUtils.clamp(
      spherical.theta - dx * scale,
      controls.minAzimuthAngle,
      controls.maxAzimuthAngle,
    );
    spherical.phi = MathUtils.clamp(
      spherical.phi - dy * scale,
      controls.minPolarAngle,
      controls.maxPolarAngle,
    );
    spherical.makeSafe();
    controls.object.position.copy(controls.target).add(offset.setFromSpherical(spherical));
    // Only the user's bounded rotation counts. Auto-rotation belongs to the
    // render loop and must not add an extra step during this input update.
    const autoRotate = controls.autoRotate;
    controls.autoRotate = false;
    controls.update();
    controls.autoRotate = autoRotate;
    if (onOrbit) {
      afterOrbit.copy(controls.object.position).sub(controls.target).normalize();
      if (beforeOrbit.lengthSq() && afterOrbit.lengthSq()) {
        const radians = beforeOrbit.angleTo(afterOrbit);
        // Ignore floating-point noise when the cursor pushes against a limit.
        if (radians > 1e-7) onOrbit(radians);
      }
    }
    onInteract();
  };

  const down = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    previous = null;
    // Alt + Left-drag orbits without changing default left-drag pan or right-click toggle.
    if (event.button === 0 && event.altKey && controls.enabled && controls.enableRotate) {
      event.preventDefault();
      event.stopImmediatePropagation();
      dragOrbitButton = 0;
      dragOrbitPrev = [event.clientX, event.clientY];
      return;
    }
    if (event.button !== 2) return;
    // Never start OrbitControls' right-button drag (or its pointer capture).
    event.preventDefault();
    event.stopImmediatePropagation();
    rightDown = event.buttons === 2 ? [event.clientX, event.clientY] : null;
    dragOrbitButton = null;
    dragOrbitPrev = null;
  };
  const up = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    if (event.button === 0 && dragOrbitButton === 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
      dragOrbitButton = null;
      dragOrbitPrev = null;
      return;
    }
    if (event.button !== 2) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const start = rightDown;
    const wasRightDrag = dragOrbitButton === 2;
    rightDown = null;
    dragOrbitButton = null;
    dragOrbitPrev = null;
    if (wasRightDrag || !start || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 6) return;
    if (!controls.enabled || !controls.enableRotate) return;
    active = !active;
    previous = active ? [event.clientX, event.clientY] : null;
    canvas.dataset.rotationMode = String(active);
    onRotationModeChange?.(active);
    onInteract();
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    if (!controls.enabled || !controls.enableRotate) {
      previous = null;
      dragOrbitButton = null;
      dragOrbitPrev = null;
      return;
    }
    // Alt + Left-drag orbit while held.
    if (dragOrbitButton === 0) {
      if ((event.buttons & 1) === 0) {
        dragOrbitButton = null;
        dragOrbitPrev = null;
        return;
      }
      const next: [number, number] = [event.clientX, event.clientY];
      if (dragOrbitPrev) applyOrbitDelta(next[0] - dragOrbitPrev[0], next[1] - dragOrbitPrev[1]);
      dragOrbitPrev = next;
      return;
    }
    // Hold right-button and drag (> 6px) orbits directly without toggling hover-orbit mode.
    if (rightDown && (event.buttons & 2) !== 0) {
      const next: [number, number] = [event.clientX, event.clientY];
      if (dragOrbitButton === 2) {
        if (dragOrbitPrev) applyOrbitDelta(next[0] - dragOrbitPrev[0], next[1] - dragOrbitPrev[1]);
        dragOrbitPrev = next;
        return;
      }
      if (Math.hypot(next[0] - rightDown[0], next[1] - rightDown[1]) > 6) {
        dragOrbitButton = 2;
        dragOrbitPrev = next;
        applyOrbitDelta(next[0] - rightDown[0], next[1] - rightDown[1]);
        return;
      }
    }
    // Captured left drags may leave the canvas: keep pan in OrbitControls.
    if (!active || event.buttons !== 0) {
      previous = null;
      return;
    }
    const next: [number, number] = [event.clientX, event.clientY];
    if (previous) applyOrbitDelta(next[0] - previous[0], next[1] - previous[1]);
    previous = next;
  };
  const leave = () => {
    previous = null;
    rightDown = null;
    dragOrbitButton = null;
    dragOrbitPrev = null;
  };
  const preventMiddleScroll = (event: MouseEvent) => {
    if (event.button === 1) event.preventDefault();
  };
  const context = (event: MouseEvent) => event.preventDefault();
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !active) return;
    // First Escape exits orbit; a subsequent Escape can navigate back.
    event.preventDefault();
    event.stopImmediatePropagation();
    reset();
  };
  const visibility = () => {
    if (document.hidden) reset();
  };
  canvas.addEventListener('pointerdown', down, true);
  canvas.addEventListener('pointerup', up, true);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('pointercancel', reset);
  canvas.addEventListener('mousedown', preventMiddleScroll);
  canvas.addEventListener('auxclick', preventMiddleScroll);
  canvas.addEventListener('contextmenu', context);
  window.addEventListener('blur', reset);
  window.addEventListener('keydown', escape, true);
  document.addEventListener('visibilitychange', visibility);
  return {
    reset,
    isActive: () => active,
    isOrbiting: () => active || dragOrbitButton !== null,
    dispose() {
      reset();
      canvas.removeEventListener('pointerdown', down, { capture: true });
      canvas.removeEventListener('pointerup', up, { capture: true });
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('pointercancel', reset);
      canvas.removeEventListener('mousedown', preventMiddleScroll);
      canvas.removeEventListener('auxclick', preventMiddleScroll);
      canvas.removeEventListener('contextmenu', context);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', escape, { capture: true });
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
