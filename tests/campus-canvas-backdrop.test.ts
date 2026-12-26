import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCampusBackdropSvg } from '../src/lib/campus-canvas-backdrop';

test('buildCampusBackdropSvg produces a self-contained SVG with resolved theme variables and transform', () => {
  const svg = buildCampusBackdropSvg({
    width: 390,
    height: 844,
    defsMarkup: '<clipPath id="geo-campus"><path d="M0 0H10V10Z"/></clipPath>',
    staticWorldMarkup: '<path d="M0 0H10V10Z" fill="var(--map-ground)"/>',
    transform: { x: 12.5, y: -24, scale: 0.25, zoom: 1.15 },
    activeBounds: [0, 0, 1000, 1000],
    cssVars: { '--map-ground': '#252c3c', '--map-road': '#666772' },
    nightMode: true,
  });

  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="390" height="844" viewBox="0 0 390 844">/);
  assert.match(svg, /--map-ground:#252c3c;/);
  assert.match(svg, /--map-road:#666772;/);
  assert.match(svg, /radio-telescope/);
  assert.match(svg, /transform="translate\(12\.5 -24\) scale\(0\.25\)"/);
  assert.match(svg, /clip-path="url\(#geo-active-coverage\)"/);
  assert.match(svg, /<defs><clipPath id="geo-campus">/);
});

test('buildCampusBackdropSvg omits night-only rules and coverage clip when not active', () => {
  const svg = buildCampusBackdropSvg({
    width: 390,
    height: 844,
    defsMarkup: '',
    staticWorldMarkup: '<g/>',
    transform: { x: 0, y: 0, scale: 1, zoom: 1 },
    activeBounds: null,
    cssVars: {},
    nightMode: false,
  });

  assert.doesNotMatch(svg, /radio-telescope/);
  assert.doesNotMatch(svg, /clip-path="url\(#geo-active-coverage\)"/);
});
