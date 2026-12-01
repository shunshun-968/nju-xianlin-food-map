import * as THREE from 'three';
import { prepareImages } from '../lib/image-assets';
import { loadModelTexture } from '../lib/model-texture-loader';
import { createKingCrab } from './ninth-canteen-king-crab';

// The owner explicitly supplied this crab-themed artwork for the freezer.
// Preserve its original pixels/aspect; it is separate from the official university crest.
const crabArtwork = new URL('../assets/ninth-canteen/king-crab-emblem.png', import.meta.url).href;
export function prepareNinthFreezerAssets() {
  return prepareImages([crabArtwork]);
}

/** Historical display positioned independently of the active food counter. */
export function addNinthKingCrabFreezer(
  parent: THREE.Group,
  position: { x: number; z: number },
  stallId: string,
) {
  const steel = new THREE.MeshStandardMaterial({
    color: '#b9c5c1',
    metalness: 0.62,
    roughness: 0.28,
  });
  const white = new THREE.MeshStandardMaterial({
    color: '#e6eae1',
    metalness: 0.08,
    roughness: 0.42,
  });
  const dark = new THREE.MeshStandardMaterial({ color: '#394a49', metalness: 0.3, roughness: 0.5 });
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#d4f0ed',
    transparent: true,
    opacity: 0.13,
    roughness: 0.09,
    metalness: 0.08,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const coldLight = new THREE.MeshBasicMaterial({ color: '#def8ff', toneMapped: false });
  const cube = new THREE.BoxGeometry(1, 1, 1);
  function mesh(
    p: THREE.Object3D,
    g: THREE.BufferGeometry,
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
    name = '',
  ) {
    const obj = new THREE.Mesh(g, m);
    obj.position.set(x, y, z);
    obj.name = name;
    obj.castShadow = obj.receiveShadow = true;
    p.add(obj);
    return obj;
  }
  function box(
    p: THREE.Object3D,
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    name = '',
  ) {
    const obj = mesh(p, cube, m, x, y, z, name);
    obj.scale.set(w, h, d);
    return obj;
  }
  function print(text: string, w: number, h: number, color: string, bg: string) {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = Math.max(128, Math.round((1024 * h) / w));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.min(canvas.height * 0.68, 930 / text.length)}px "Microsoft YaHei", sans-serif`;
    ctx.fillText(text, 512, canvas.height / 2, 960);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    return new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map, toneMapped: false }),
    );
  }
  function label(
    p: THREE.Object3D,
    text: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    color = '#faf6df',
    bg = '#93826c',
  ) {
    const obj = print(text, w, h, color, bg);
    obj.position.set(x, y, z);
    p.add(obj);
    return obj;
  }
  function vent(p: THREE.Object3D, x: number, y: number, z: number, w: number, h: number) {
    box(p, dark, x, y, z, w, h, 0.018);
    for (let row = 0; row < 9; row++)
      box(p, steel, x, y - h / 2 + ((row + 0.5) * h) / 9, z + 0.014, w - 0.025, 0.016, 0.018);
  }
  function wheel(p: THREE.Object3D, x: number, z: number) {
    const obj = mesh(p, new THREE.CylinderGeometry(0.075, 0.075, 0.07, 12), dark, x, 0.17, z);
    obj.rotation.z = Math.PI / 2;
    box(p, steel, x, 0.23, z, 0.055, 0.12, 0.07);
  }

  const chest = new THREE.Group();
  chest.name = 'king-crab-freezer';
  chest.position.set(position.x, 0, position.z);
  chest.userData.historicalDisplay = true;
  parent.add(chest);
  const cw = 1.78,
    cd = 1.2;
  const inner = new THREE.MeshStandardMaterial({
    color: '#cfdee0',
    roughness: 0.45,
    metalness: 0.18,
  });
  // Hollow insulated cabinet: never use an opaque solid box over the crab cavity.
  box(chest, white, 0, 0.51, 0, cw, 0.56, cd, 'crab-freezer-base');
  box(chest, inner, 0, 0.835, 0, cw - 0.15, 0.065, cd - 0.15, 'crab-freezer-liner');
  for (const x of [-cw / 2 + 0.04, cw / 2 - 0.04]) box(chest, white, x, 1.01, 0, 0.08, 0.39, cd);
  box(chest, white, 0, 1.01, -cd / 2 + 0.04, cw, 0.39, 0.08);
  const viewingGlass = glass.clone();
  viewingGlass.opacity = 0.09;
  mesh(
    chest,
    new THREE.PlaneGeometry(cw - 0.15, 0.36),
    viewingGlass,
    0,
    1.03,
    cd / 2 - 0.025,
    'crab-freezer-front-glass',
  ).castShadow = false;
  for (const x of [-cw / 2 + 0.04, cw / 2 - 0.04]) {
    box(chest, steel, x, 1.285, 0, 0.075, 0.055, cd);
    for (const z of [-0.43, 0.43]) wheel(chest, x, z);
  }
  for (const z of [-cd / 2 + 0.04, cd / 2 - 0.04]) box(chest, steel, 0, 1.285, z, cw, 0.055, 0.075);
  const lid = mesh(
    chest,
    new THREE.PlaneGeometry(cw - 0.14, cd - 0.14),
    viewingGlass,
    0,
    1.285,
    0,
    'crab-freezer-clear-lid',
  );
  lid.rotation.x = -Math.PI / 2;
  lid.castShadow = false;
  // Slider rail/handle sit at the rear edge, away from the crab's silhouette.
  box(chest, dark, 0.5, 1.325, -0.39, 0.25, 0.035, 0.045);
  box(chest, coldLight, 0, 1.23, -0.52, 1.5, 0.025, 0.025).castShadow = false;
  vent(chest, 0.6, 0.47, 0.607, 0.34, 0.23);
  label(chest, '帝王蟹', -0.55, 0.78, 0.615, 0.48, 0.11, '#624b61', '#edf0e6');
  const ice = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(0.065, 0),
    new THREE.MeshStandardMaterial({ color: '#e0f0ec', roughness: 0.25, metalness: 0.07 }),
    68,
  );
  ice.name = 'crab-freezer-ice';
  const transform = new THREE.Object3D();
  for (let i = 0; i < ice.count; i++) {
    transform.position.set(
      (((i * 37) % 97) / 96 - 0.5) * 1.48,
      0.89,
      (((i * 19) % 83) / 82 - 0.5) * 0.92,
    );
    transform.rotation.set(i * 0.31, i * 0.72, i * 0.19);
    transform.scale.set(1.2, 0.35, 0.8);
    transform.updateMatrix();
    ice.setMatrixAt(i, transform.matrix);
  }
  ice.instanceMatrix.needsUpdate = true;
  ice.receiveShadow = true;
  chest.add(ice);
  const crab = createKingCrab();
  crab.name = 'king-crab-specimen';
  crab.position.y = 0.92;
  chest.add(crab);
  const chestFill = new THREE.PointLight('#e9f8ff', 1.6, 2.4, 2);
  chestFill.position.set(0, 1.6, 0.15);
  chest.add(chestFill);
  // The source is square: the decal stays square on both visible outer faces.
  const artworkMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  if (typeof document.createElementNS === 'function') {
    const texture = loadModelTexture(crabArtwork);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    artworkMaterial.map = texture;
  }
  const badge = mesh(
    chest,
    new THREE.PlaneGeometry(0.52, 0.52),
    artworkMaterial,
    0,
    0.515,
    0.608,
    'king-crab-user-artwork',
  );
  badge.userData.sourceArtwork = crabArtwork;
  badge.castShadow = false;
  const sideBadge = mesh(
    chest,
    new THREE.PlaneGeometry(0.44, 0.44),
    artworkMaterial,
    -cw / 2 - 0.006,
    0.515,
    0,
    'king-crab-user-artwork-side',
  );
  sideBadge.rotation.y = -Math.PI / 2;
  sideBadge.castShadow = false;
  chest.traverse((obj) => {
    if (obj instanceof THREE.Mesh) obj.userData = { ...obj.userData, kind: 'stall', id: stallId };
  });
}
