import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { catalog } from '../src/data/catalog';
import { tenthCanteenStalls, tenthDisplayOnlyStalls, tenthStallId } from '../src/data/tenth-canteen';
import { getIndoorCanteen, getIndoorWindow, tenthCanteenSpec, facultyCanteenSpec } from '../src/data/indoor-canteens';
import { windows } from '../src/models/tenth-canteen/layout.js';
import { createStallPickTargets } from '../src/lib/stall-picking';
import { readNavigation } from '../src/lib/use-app-navigation';

test('tenth model belongs to floor 1; physical 1–5 and 16–17 each share one selectable shop', () => {
  assert.equal(getIndoorCanteen('v-10-f1'), tenthCanteenSpec);
  assert.equal(getIndoorCanteen('v-10-f2'), facultyCanteenSpec);
  assert.notEqual(getIndoorCanteen('v-10-f1'), getIndoorCanteen('v-10-f2'));
  assert.equal(catalog.stalls.filter((s) => s.floorId === 'v-10-f2').length, 8);
  assert.equal(catalog.stalls.filter((s) => s.floorId === 'v-10-f1').length, 12);
  assert.equal(new Set(tenthCanteenStalls.map((s) => s.id)).size, 12);
  for (const n of [2, 3, 4, 5]) assert.equal(tenthStallId(n), tenthStallId(1));
  assert.deepEqual(getIndoorWindow(tenthCanteenSpec, tenthStallId(1))?.windowNumbers, [1, 2, 3, 4, 5]);
  assert.equal(tenthStallId(16), tenthStallId(17));
  assert.deepEqual(getIndoorWindow(tenthCanteenSpec, tenthStallId(16))?.windowNumbers, [16, 17]);
  const northStall = tenthCanteenStalls.find((s) => s.id === tenthStallId(1));
  assert.equal(northStall?.serviceAreas?.length, 2, 'windows 1–5 use 3 contiguous service areas for full spotlight coverage');
});

test('all windows 1–17 can be picked in plan and 3D with 1–5 resolving to one stall', () => {
  const targets = createStallPickTargets(tenthCanteenStalls, {}, tenthDisplayOnlyStalls);
  for (const window of windows) {
    const expected = tenthStallId(window.number);
    targets.setMode('plan');
    const normal = new THREE.Vector3(Math.sin(window.rotationY), 0, Math.cos(window.rotationY));
    const floorPoint = new THREE.Vector3(window.x, 0, window.z).addScaledVector(normal, -1);
    const planRay = new THREE.Raycaster(floorPoint.clone().setY(10), new THREE.Vector3(0, -1, 0));
    assert.equal(targets.pick(planRay), expected, `plan ${window.number}`);
    targets.setMode('3d');
    const origin = new THREE.Vector3(window.x, 2, window.z).addScaledVector(normal, 1);
    assert.equal(
      targets.pick(new THREE.Raycaster(origin, normal.negate())),
      expected,
      `3d ${window.number}`,
    );
  }
  for (const number of [1, 5, 6]) {
    const id = tenthStallId(number);
    const url = new URL(`https://example.test/?floor=v-10-f1&stall=${id}`);
    assert.equal(readNavigation(url).stallId, id);
  }
});
