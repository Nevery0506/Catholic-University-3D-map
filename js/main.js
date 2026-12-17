import * as THREE from 'three';
import { MapControls } from 'three/addons/MapControls.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { BUILDING_CATEGORIES, CAMPUS_OVERRIDES, EXTRA_BUILDINGS, INDOOR, LANDMARKS, PLACE_CATEGORIES, PLACE_NOTES } from './data.js';
import { MY_PLACES } from './places.js';
import { createTransit } from './transit.js';
import { createIndoor } from './indoor.js';

const [data, cukmap] = await Promise.all(['data/osm.json', 'data/cukmap-buildings.json'].map(u => fetch(u).then(r => r.json())));
let transit = null;   // 교통 탭 (아래에서 생성)
// 좌표: 미터, x = 동쪽(+), z = 남쪽(+), 원점 = 성심교정 중심
const [[MIN_X, MIN_Z], [MAX_X, MAX_Z]] = data.meta.extent;
// 위경도 ↔ 로컬 미터 (scripts/build_osm.py 의 to_xz 와 같은 식)
const [LAT0, LON0] = data.meta.center;
const M_LON = 111320 * Math.cos(LAT0 * Math.PI / 180), M_LAT = 110574;
const toXZ = (lat, lon) => [(lon - LON0) * M_LON, -(lat - LAT0) * M_LAT];
const fromXZ = (x, z) => [LAT0 - z / M_LAT, LON0 + x / M_LON];

/* ───────────────────────── 기본 설정 ───────────────────────── */
const container = document.getElementById('scene');
const labelLayer = document.getElementById('labels');
const $ = s => document.querySelector(s);

const SKY = 0xd7d9d5;
const C = {
  terrain: new THREE.Color('#c3c5c0'),
  terrainHigh: new THREE.Color('#a9aca6'),
  forest: new THREE.Color('#87a079'),
  campus: 0xd4d8cd,
  roadMajor: 0xf3f3f0,
  roadMinor: 0xe6e6e2,
  path: 0xdcdcd7,
  rail: 0x8f9196,
  park: 0x9fbb88, grass: 0xa8c391, wood: 0x86a774, pitch: 0x8fb57a, track: 0xc98a68,
  water: 0x8fb4d6, parking: 0xd3d3cf,
  building: 0xf3f2ee,
  campusBuilding: 0xfbfaf6,
  hover: 0xdfe8f7,
  active: 0x5f8ddb,
  city: 0xeeeeeb,
  tree: 0x93b77c, treeDark: 0x739e62,
};

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 2600, 6500);

const camera = new THREE.PerspectiveCamera(35, 1, 2, 12000);
const VIEWS = {
  home:   { pos: new THREE.Vector3(-230, 2050, 2450), target: new THREE.Vector3(190, 0, 180) },
  campus: { pos: new THREE.Vector3(420, 640, 660),   target: new THREE.Vector3(10, 0, 10) },
};
camera.position.copy(VIEWS.home.pos);

const controls = new MapControls(camera, renderer.domElement);
controls.target.copy(VIEWS.home.target);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 60;
controls.maxDistance = 4200;
controls.maxPolarAngle = 1.25;
controls.screenSpacePanning = false;
controls.zoomToCursor = true;

/* ───────────────────────── 조명 ───────────────────────── */
scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9c96, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-700, 1300, 500);
sun.target.position.set(160, 0, 110);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -1700, right: 1700, top: 1400, bottom: -1400, near: 10, far: 4000 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 1.2;
scene.add(sun, sun.target);

/* ───────────────────────── 유틸 ───────────────────────── */
function hash(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y) { let t = 0, amp = 1, f = 1, s = 0; for (let i = 0; i < 5; i++) { t += noise(x * f, y * f) * amp; s += amp; amp *= .5; f *= 2; } return t / s; }
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function insidePolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}
function bboxOf(pts) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, z] of pts) { a = Math.min(a, x); b = Math.min(b, z); c = Math.max(c, x); d = Math.max(d, z); }
  return [a, b, c, d];
}
function centroid(pts) {
  let x = 0, z = 0; for (const p of pts) { x += p[0]; z += p[1]; } return [x / pts.length, z / pts.length];
}
function shapeOf(points) {
  // world (x, z) → Shape (x, -z) → rotateX(-90°) 하면 다시 (x, z)
  const s = new THREE.Shape();
  points.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
  return s;
}
function flatGeo(points, y) {
  const g = new THREE.ShapeGeometry(shapeOf(points));
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}
function addMerged(geos, material, { shadow = 'receive' } = {}) {
  if (!geos.length) return null;
  const m = new THREE.Mesh(mergeGeometries(geos.map(g => g.index ? g.toNonIndexed() : g)), material);
  m.receiveShadow = true;
  m.castShadow = shadow === 'cast';
  scene.add(m);
  return m;
}
const flatMat = (color, offset = 0) => new THREE.MeshStandardMaterial({
  color, roughness: 1, polygonOffset: true, polygonOffsetFactor: -offset, polygonOffsetUnits: -offset * 4,
});

/* ───────────────────────── 지형 ───────────────────────── */
// 데이터 범위 안은 평지, 바깥으로 갈수록 구릉
function outside(x, z) {
  const dx = Math.max(MIN_X - x, 0, x - MAX_X), dz = Math.max(MIN_Z - z, 0, z - MAX_Z);
  return Math.hypot(dx, dz);
}
function heightAt(x, z) {
  const d = outside(x, z);
  const hills = (fbm(x / 420 + 10, z / 420 + 3) - 0.3) * 260;
  return Math.max(0, hills * smooth(250, 1100, d)) - 0.3;
}
{
  const SIZE = 9000, SEG = 260;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  geo.translate((MIN_X + MAX_X) / 2, 0, (MIN_Z + MAX_Z) / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), h = heightAt(x, z);
    pos.setY(i, h);
    c.copy(C.terrain).lerp(C.terrainHigh, Math.min(1, h / 160));
    c.lerp(C.forest, smooth(20, 60, h) * smooth(0.45, 0.6, fbm(x / 160 + 40, z / 160)) * 0.85);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  mesh.receiveShadow = true;
  scene.add(mesh);
}

/* ───────────────────────── 캠퍼스 부지 · 녹지 ───────────────────────── */
const campusPoly = data.campus;
addMerged([flatGeo(campusPoly, 0.05)], flatMat(C.campus, 1));

const AREA_Y = { parking: [0.1, 2], grass: [0.12, 3], park: [0.12, 3], wood: [0.14, 4], pitch: [0.16, 5], track: [0.16, 5], water: [0.1, 3] };
const byKind = {};
for (const a of data.areas) (byKind[a.k] ??= []).push(flatGeo(a.p, AREA_Y[a.k]?.[0] ?? 0.1));
for (const [k, geos] of Object.entries(byKind)) addMerged(geos, flatMat(C[k] ?? C.grass, AREA_Y[k]?.[1] ?? 2));

/* ───────────────────────── 도로 · 철도 ───────────────────────── */
function ribbon(pts, width, y) {
  const verts = [], idx = [];
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    const [px, pz] = pts[Math.max(0, i - 1)], [nx, nz] = pts[Math.min(pts.length - 1, i + 1)];
    let dx = nx - px, dz = nz - pz;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const ox = -dz * width / 2, oz = dx * width / 2;
    verts.push(x + ox, y, z + oz, x - ox, y, z - oz);
    if (i) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(verts.length / 3).fill([0, 1, 0]).flat(), 3));
  g.setIndex(idx);
  return g;
}
const MAJOR = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
const PATHS = new Set(['footway', 'path', 'steps', 'cycleway', 'track', 'pedestrian']);
const roadGeos = { major: [], minor: [], path: [] };
for (const r of data.roads) {
  const group = MAJOR.has(r.k) ? 'major' : PATHS.has(r.k) ? 'path' : 'minor';
  roadGeos[group].push(ribbon(r.p, r.w, 0.2));
}
const roadSide = { side: THREE.DoubleSide };
addMerged(roadGeos.path, Object.assign(flatMat(C.path, 6), roadSide));
addMerged(roadGeos.minor, Object.assign(flatMat(C.roadMinor, 7), roadSide));
addMerged(roadGeos.major, Object.assign(flatMat(C.roadMajor, 8), roadSide));
addMerged(data.rails.map(r => ribbon(r.p, 9, r.bridge ? 6 : 0.3)), Object.assign(flatMat(C.rail, 9), roadSide));

const roadSegs = [];
for (const r of data.roads) for (let i = 1; i < r.p.length; i++) roadSegs.push([...r.p[i - 1], ...r.p[i], r.w / 2]);
function nearRoad(x, z, pad) {
  for (const [ax, az, bx, bz, hw] of roadSegs) {
    if (Math.min(ax, bx) - 30 > x || Math.max(ax, bx) + 30 < x || Math.min(az, bz) - 30 > z || Math.max(az, bz) + 30 < z) continue;
    if (distToSegment(x, z, ax, az, bx, bz) < hw + pad) return true;
  }
  return false;
}

/* ───────────────────────── 건물 ───────────────────────── */
const campusBuildings = [];   // 선택 가능한 캠퍼스 건물
const cityGeos = [];
const allBuildingBoxes = [];

// 캠퍼스 건물: cukmap 데이터 (덩어리별 바닥·지붕 높이), cukmap 에도 없는 건물은 js/data.js EXTRA_BUILDINGS
const cukBuildings = cukmap.buildings.map(c => ({ id: c.id, c: 1, cuk: c, p: c.outline, h: c.h, parts: c.parts }));
const extraBuildings = EXTRA_BUILDINGS.map(e => {
  const p = e.poly.map(([lat, lng]) => toXZ(lat, lng));
  return { id: 'x:' + e.id, c: 1, extra: e, p, h: (e.floors ?? 4) * 3.6 + 1, lv: e.floors, parts: [{ poly: p, holes: [], base: 0, top: (e.floors ?? 4) * 3.6 + 1 }] };
});
// cukmap·직접 그린 건물 자리에 있는 OSM 건물은 제외
const ownShapes = [...cukBuildings.flatMap(b => [b.p, ...b.parts.map(q => q.poly)]), ...extraBuildings.map(b => b.p)];
const ownCenters = ownShapes.map(centroid);
const replaced = b => {
  const [x, z] = centroid(b.p);
  return ownShapes.some(q => insidePolygon(x, z, q)) || (b.c && (ownCenters.some(([cx, cz]) => insidePolygon(cx, cz, b.p)) || ownShapes.some(q => q.some(([qx, qz]) => insidePolygon(qx, qz, b.p)))));
};

function partGeo(poly, holes, base, top) {
  const shape = shapeOf(poly);
  for (const h of holes ?? []) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  const g = new THREE.ExtrudeGeometry(shape, { depth: top - base, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, base, 0);
  return g.index ? g.toNonIndexed() : g;
}
const WHITE = new THREE.Color(C.campusBuilding);

for (const b of [...data.buildings.filter(b => !replaced(b)).map(b => ({ ...b, parts: null })), ...cukBuildings, ...extraBuildings]) {
  const geo = b.parts
    ? mergeGeometries(b.parts.map(q => partGeo(q.poly, q.holes, q.base, q.top)))
    : partGeo(b.p, null, 0, b.h);
  allBuildingBoxes.push({ bb: bboxOf(b.p), p: b.p });

  const ov = b.extra ?? CAMPUS_OVERRIDES[b.id];
  if (b.c && (ov || b.n || b.cuk)) {
    // 흰 건물에 실제 벽 색을 살짝 입힘 (cukmap 의 덩어리별 벽 색 중 가장 큰 덩어리 기준)
    const wall = b.parts?.reduce((m, q) => (q.top - q.base > (m?.top - m?.base || 0) ? q : m), null)?.wall;
    const base = WHITE.clone();
    if (wall) base.lerp(new THREE.Color(wall), 0.22);
    const mat = new THREE.MeshStandardMaterial({ color: base, roughness: 0.85 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), new THREE.LineBasicMaterial({ color: 0xa5a6a1, transparent: true, opacity: 0.6 })));
    scene.add(mesh);
    const [cx, cz] = centroid(b.p);
    const cuk = b.cuk;
    const item = {
      key: 'b:' + b.id, type: 'building', osmId: b.id,
      name: ov?.name ?? cuk?.name ?? b.n, alt: ov?.alt, ref: ov?.ref ?? cuk?.code ?? b.ref, cat: ov?.cat ?? 'academic', desc: ov?.desc,
      facilities: ov?.facilities ?? [], levels: cuk?.floors ?? ov?.floors ?? b.lv, below: cuk?.basementFloors,
      cuk, h: b.h, x: cx, z: cz, mesh, base, estimated: !!b.extra,
    };
    mesh.userData.item = item;
    campusBuildings.push(item);
  } else {
    cityGeos.push(geo);
  }
}
{
  const merged = mergeGeometries(cityGeos.map(g => g.index ? g.toNonIndexed() : g));
  const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: C.building, roughness: 0.9 }));
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  scene.add(new THREE.LineSegments(new THREE.EdgesGeometry(merged, 30), new THREE.LineBasicMaterial({ color: 0xb4b5b0, transparent: true, opacity: 0.45 })));
}
function inBuilding(x, z, pad = 0) {
  for (const { bb, p } of allBuildingBoxes) {
    if (x < bb[0] - pad || x > bb[2] + pad || z < bb[1] - pad || z > bb[3] + pad) continue;
    if (pad || insidePolygon(x, z, p)) return true;
  }
  return false;
}

/* ───────────────────────── 범위 바깥 시가지 (채움용) ───────────────────────── */
{
  const boxes = [];
  const G = 30;
  for (let gx = MIN_X - 1400; gx <= MAX_X + 1400; gx += G) {
    for (let gz = MIN_Z - 1400; gz <= MAX_Z + 1400; gz += G) {
      const x = gx + (rand() - .5) * 10, z = gz + (rand() - .5) * 10;
      const d = outside(x, z);
      if (d < 40 || d > 1500) continue;
      const h = heightAt(x, z);
      if (h > 10 || rand() < 0.3 + d / 2500) continue;
      const tall = rand() < 0.15;
      boxes.push([x, h, z, 10 + rand() * 14, tall ? 30 + rand() * 40 : 6 + rand() * 12, 10 + rand() * 14, (rand() - .5) * .3]);
    }
  }
  const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: C.city, roughness: .9 }), boxes.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  boxes.forEach(([x, y, z, w, h, d, r], i) => { q.setFromAxisAngle(up, r); inst.setMatrixAt(i, m.compose(p.set(x, y, z), q, s.set(w, h, d))); });
  inst.receiveShadow = true;
  scene.add(inst);
}

/* ───────────────────────── 나무 ───────────────────────── */
{
  const spots = [];
  const scatter = (poly, density, max, pad = 2) => {
    const [x0, z0, x1, z1] = bboxOf(poly);
    const n = Math.min(max, Math.ceil((x1 - x0) * (z1 - z0) * density));
    let placed = 0;
    for (let i = 0; i < n * 4 && placed < n; i++) {
      const x = x0 + rand() * (x1 - x0), z = z0 + rand() * (z1 - z0);
      if (!insidePolygon(x, z, poly) || inBuilding(x, z) || nearRoad(x, z, pad)) continue;
      spots.push([x, z, 0]);
      placed++;
    }
  };
  // 캠퍼스 안: 건물·도로·운동장 피해서
  {
    const [x0, z0, x1, z1] = bboxOf(campusPoly);
    const pitches = data.areas.filter(a => a.k === 'pitch' || a.k === 'track' || a.k === 'parking');
    let placed = 0;
    for (let i = 0; i < 5000 && placed < 520; i++) {
      const x = x0 + rand() * (x1 - x0), z = z0 + rand() * (z1 - z0);
      if (!insidePolygon(x, z, campusPoly) || inBuilding(x, z, 4) || nearRoad(x, z, 2.5)) continue;
      if (pitches.some(a => insidePolygon(x, z, a.p))) continue;
      spots.push([x, z, 0]); placed++;
    }
  }
  for (const a of data.areas) {
    if (a.k === 'park') scatter(a.p, 1 / 220, 160);
    if (a.k === 'wood') scatter(a.p, 1 / 70, 900);
  }
  // 범위 바깥 산
  for (let i = 0; i < 5000; i++) {
    const x = MIN_X - 2500 + rand() * (MAX_X - MIN_X + 5000), z = MIN_Z - 2500 + rand() * (MAX_Z - MIN_Z + 5000);
    const h = heightAt(x, z);
    if (h > 25 && fbm(x / 160 + 40, z / 160) > 0.5) spots.push([x, z, h]);
  }
  const inst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const c = new THREE.Color(), c1 = new THREE.Color(C.tree), c2 = new THREE.Color(C.treeDark);
  spots.forEach(([x, z, y], i) => {
    const r = (y ? 5 : 2.4) + rand() * 2;
    inst.setMatrixAt(i, m.compose(p.set(x, y + r * 1.15, z), q, s.set(r, r * 1.25, r)));
    inst.setColorAt(i, c.copy(c1).lerp(c2, rand()));
  });
  inst.castShadow = true;
  scene.add(inst);
}

/* ───────────────────────── 아이콘 ───────────────────────── */
const ICONS = {
  bowl: '<path d="M4 11h16a8 8 0 0 1-16 0zM9 7c0-1 1-1 1-2M13 7c0-1 1-1 1-2"/>',
  fork: '<path d="M7 3v7a2 2 0 0 0 4 0V3M9 3v18M17 3c-2 0-3 2-3 5s1 4 3 4v9"/>',
  burger: '<path d="M4 10a8 5 0 0 1 16 0zM4 14h16M5 17h14a0 0 0 0 1 0 0 3 3 0 0 1-3 3H8a3 3 0 0 1-3-3z"/>',
  cup: '<path d="M5 8h11v6a5 5 0 0 1-10 0zM16 10h2a2 2 0 0 1 0 4h-2M8 3v2M11 3v2"/>',
  bread: '<path d="M5 11a4 4 0 0 1 2-7h10a4 4 0 0 1 2 7v8H5z"/>',
  glass: '<path d="M6 4h12l-1 7a5 5 0 0 1-10 0zM12 16v4M8 20h8"/>',
  bag: '<path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2"/>',
  train: '<rect x="6" y="3" width="12" height="13" rx="3"/><path d="M6 10h12M9 20l-1 1M15 20l1 1M9 13h.01M15 13h.01"/>',
};
const svg = name => `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;

/* ───────────────────────── 항목: 맛집 · 역 ───────────────────────── */
const stations = data.stations.map(s => ({ key: 's:' + s.n, type: 'station', name: s.n, x: s.x, z: s.z, h: 14 }));
const osmPlaces = data.pois.map(p => ({
  key: 'p:' + p.id, type: 'place', source: 'osm', id: p.id, name: p.n, cat: p.k, cuisine: p.cu, hours: p.oh, phone: p.ph,
  x: p.x, z: p.z, note: PLACE_NOTES[p.id],
}));
let places = [];
let ALL = [];
let byKey = {};
function rebuildIndex() {
  ALL = [...campusBuildings, ...landmarks, ...stations, ...places];
  byKey = Object.fromEntries(ALL.map(i => [i.key, i]));
}


// 직접 추가한 가게 (js/places.js)
const myPlaces = MY_PLACES.flatMap((p, n) => {
  if (!p.name || !PLACE_CATEGORIES[p.cat] || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) {
    console.warn('[places.js] 건너뜀 — name, cat, lat, lng 를 확인하세요:', p);
    return [];
  }
  const [x, z] = toXZ(p.lat, p.lng);
  return [{
    key: 'm:' + n, type: 'place', source: 'mine', name: p.name, cat: p.cat, sub: p.sub,
    hours: p.hours, phone: p.phone, addr: p.addr, menu: [].concat(p.menu ?? []), tags: [].concat(p.tags ?? []),
    x, z, note: { pick: !!p.pick, memo: p.memo },
  }];
});
// 직접 추가한 가게와 같은 OSM 가게(같은 이름, 80m 이내)는 숨김
const norm = t => t.replace(/\s+/g, '').toLowerCase();
const visibleOsm = osmPlaces.filter(o => !myPlaces.some(m => norm(m.name) === norm(o.name) && Math.hypot(m.x - o.x, m.z - o.z) < 80));

// 거리 계산 (캠퍼스는 경계까지, 역은 역 중심까지)
function distToCampus(x, z) {
  if (insidePolygon(x, z, campusPoly)) return 0;
  let d = Infinity;
  for (let i = 0, j = campusPoly.length - 1; i < campusPoly.length; j = i++)
    d = Math.min(d, distToSegment(x, z, ...campusPoly[j], ...campusPoly[i]));
  return d;
}
const ORIGINS = [
  { key: 'campus', label: '캠퍼스', dist: p => distToCampus(p.x, p.z) },
  ...stations.map(s => ({ key: s.key, label: s.name, dist: p => Math.hypot(p.x - s.x, p.z - s.z) })),
];
const fmtDist = d => d < 1 ? '캠퍼스 안' : d < 1000 ? `${Math.round(d / 10) * 10}m` : `${(d / 1000).toFixed(1)}km`;
const walkMin = d => Math.max(1, Math.round((d * 1.3) / 70)); // 우회 1.3배, 분당 70m

/* ───────────────────────── 지도 라벨 ───────────────────────── */
for (const b of campusBuildings) {
  const el = document.createElement('div');
  el.className = 'label';
  el.textContent = b.name;
  b.el = el;
}
const landmarks = LANDMARKS.map(l => {
  const [x, z] = toXZ(l.lat, l.lng);
  const el = document.createElement('div');
  el.className = 'label landmark' + (l.kind === 'gate' ? ' gate' : '');
  el.textContent = l.name;
  labelLayer.appendChild(el);
  return { key: 'l:' + l.name, type: 'landmark', name: l.name, x, z, h: 2, el };
});
for (const s of stations) {
  const el = document.createElement('div');
  el.className = 'label station';
  el.innerHTML = svg('train') + s.name;
  s.el = el;
}
function attach(i) {
  i.el.addEventListener('click', () => select(i.key));
  i.el.addEventListener('mouseenter', () => setHover(i));
  i.el.addEventListener('mouseleave', () => setHover(null));
  labelLayer.appendChild(i.el);
}
[...campusBuildings, ...stations].forEach(attach);

const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 가게 목록 교체/추가 (OSM → 카카오)
function setPlaces(list, { append = false } = {}) {
  if (!append) { for (const p of places) p.el.remove(); places = []; }
  const fresh = list.filter(p => !byKey[p.key]);
  for (const p of fresh) {
    const cat = PLACE_CATEGORIES[p.cat];
    const el = document.createElement('div');
    el.className = 'poi notext hidden';
    el.innerHTML = `<span class="pin" style="background:${cat.color}">${svg(cat.icon)}</span><span class="txt">${esc(p.name)}</span>`;
    p.el = el;
    attach(p);
  }
  for (const p of fresh) p.tw = p.el.lastChild.offsetWidth || 60; // 한 번만 측정 (매 프레임 레이아웃 방지)
  places = places.concat(fresh);
  rebuildIndex();
  if (selectedKey && !byKey[selectedKey]) selectedKey = null;
  schedulePlacesRender();
}
let renderTimer = null;
function schedulePlacesRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => { renderTimer = null; renderPlaces(); }, 250);
}

const tmpV = new THREE.Vector3();
// 화면을 격자로 나눠 이미 차지한 칸을 기록 → 겹치는 라벨·핀은 숨김 (우선순위 높은 것부터 배치)
const CELL = 14;
const occ = new Set();
function cellsOf(l, t, r, b, fn) {
  for (let cx = Math.floor(l / CELL); cx <= Math.floor(r / CELL); cx++)
    for (let cy = Math.floor(t / CELL); cy <= Math.floor(b / CELL); cy++) if (fn(cx * 4096 + cy)) return true;
  return false;
}
const isFree = (l, t, r, b) => !cellsOf(l, t, r, b, k => occ.has(k));
const take = (l, t, r, b) => cellsOf(l, t, r, b, k => { occ.add(k); });
function setVisible(i, v) { if (i.shown !== v) { i.el.classList.toggle('hidden', !v); i.shown = v; } }

function updateLabels() {
  const W = container.clientWidth, H = container.clientHeight;
  const camDist = camera.position.distanceTo(controls.target);
  const placesMode = tab === 'places';
  const visiblePlace = p => placesMode ? placeFilter(p) : tab !== 'transit' && camDist < 1300;
  // 우선순위: 선택 > 호버 > 역 > (맛집 탭이면 추천 맛집 > 맛집) > 건물
  const prio = i => (i.key === selectedKey ? 1000 : 0) + (i === hovered ? 500 : 0) + (i.type === 'station' ? 300 : 0)
    + (i.type === 'place' ? (placesMode ? 200 : 0) + (i.note?.pick ? 50 : 0) : i.type === 'landmark' ? (i.name === '정문' ? 150 : 50) : 100);
  const order = ALL.map((i, n) => [prio(i), n, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  occ.clear();
  for (const [, , i] of order) {
    const pinned = i.key === selectedKey || i === hovered;
    if (i.type === 'place' && !visiblePlace(i) && !pinned) { setVisible(i, false); continue; }
    if (indoor?.active?.item === i) { setVisible(i, false); continue; }   // 실내 3D 중에는 그 건물 이름표 숨김
    tmpV.set(i.x, i.type === 'building' ? i.h + 6 : i.type === 'station' ? i.h : i.type === 'landmark' ? i.h : 3, i.z).project(camera);
    const x = (tmpV.x * .5 + .5) * W, y = (-tmpV.y * .5 + .5) * H;
    if (!(tmpV.z < 1 && x > -60 && x < W + 60 && y > -30 && y < H + 40)) { setVisible(i, false); continue; }

    if (i.type === 'place') {
      const pr = [x - 10, y - 10, x + 10, y + 10];
      if (!pinned && !isFree(...pr)) { setVisible(i, false); continue; }
      take(...pr);
      setVisible(i, true);
      const state = `${placesMode}|${i.key === selectedKey}`;
      if (i.state !== state) {
        i.el.classList.toggle('dim', !placesMode && i.key !== selectedKey);
        i.el.classList.toggle('active', i.key === selectedKey);
        i.state = state;
      }
      let text = false;
      if ((placesMode && camDist < 1500) || pinned) {
        const tr = [x + 12, y - 10, x + 18 + (i.tw ?? 60), y + 10];
        if (pinned || isFree(...tr)) { take(...tr); text = true; }
      }
      if (i.text !== text) { i.el.classList.toggle('notext', !text); i.text = text; }
      i.el.style.transform = `translate(${(x - 11).toFixed(1)}px, ${(y - 11).toFixed(1)}px)`;
      continue;
    }
    const lw = (i.lw ??= i.el.offsetWidth || 80);
    const r = [x - lw / 2 - 2, y - 30, x + lw / 2 + 2, y];
    const show = (pinned || isFree(...r)) && (i.type === 'station' || !placesMode || camDist < 900 || pinned)
      && (i.type !== 'landmark' || camDist < 1400);
    if (show) take(...r);
    setVisible(i, show);
    i.el.classList.toggle('active', i.key === selectedKey);
    if (show) i.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
  }
}

/* ───────────────────────── 선택 · 하이라이트 ───────────────────────── */
let selectedKey = null;
let hovered = null;

function paint() {
  for (const b of campusBuildings)
    b.key === selectedKey ? b.mesh.material.color.setHex(C.active) : b === hovered ? b.mesh.material.color.setHex(C.hover) : b.mesh.material.color.copy(b.base);
  document.querySelectorAll('.list li[data-key]').forEach(li => li.classList.toggle('active', li.dataset.key === selectedKey));
}
function setHover(i) { if (i !== hovered) { hovered = i; paint(); } }

function select(key, { fly = true } = {}) {
  if (indoor?.active && indoor.active.item.key !== key) indoor.close();
  selectedKey = key;
  const i = byKey[key];
  paint();
  if (!i) return showTab(tab);
  showDetail(i);
  if (fly) {
    const dir = new THREE.Vector3().subVectors(camera.position, controls.target).normalize();
    const dist = i.type === 'building' ? 380 : 520;
    const target = new THREE.Vector3(i.x, i.type === 'building' ? i.h * .4 : 0, i.z);
    const pos = target.clone().add(dir.multiplyScalar(dist));
    pos.y = Math.max(pos.y, 240);
    flyTo(pos, target);
  }
}

let flight = null;
function flyTo(pos, target, ms = 900) {
  flight = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, start: performance.now(), ms };
}
function stepFlight(now) {
  if (!flight) return;
  const k = Math.min(1, (now - flight.start) / flight.ms), e = 1 - Math.pow(1 - k, 3);
  camera.position.lerpVectors(flight.p0, flight.p1, e);
  controls.target.lerpVectors(flight.t0, flight.t1, e);
  if (k === 1) flight = null;
}
controls.addEventListener('start', () => { flight = null; transit?.stopFollow(); });

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const pickables = campusBuildings.map(b => b.mesh);
let downAt = null;
function pick(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObjects(pickables, false)[0]?.object.userData.item ?? null;
}
renderer.domElement.addEventListener('pointermove', ev => {
  if (ev.buttons) return;
  const b = pick(ev);
  renderer.domElement.classList.toggle('pointer', !!b);
  setHover(b);
});
renderer.domElement.addEventListener('pointerdown', ev => (downAt = [ev.clientX, ev.clientY]));
renderer.domElement.addEventListener('pointerup', ev => {
  if (!downAt || Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) > 5) return;
  if (pickMode) return pickCoord(ev);
  if (transit) {
    raycaster.setFromCamera(pointer, camera);
    const v = transit.pick(raycaster);
    if (v) { selectedKey = null; paint(); return transit.follow(v.id); }
  }
  const b = pick(ev);
  if (b) select(b.key);
});

/* ───────────────────────── 패널 ───────────────────────── */
let tab = 'buildings';
let buildingCat = null, placeCat = null, origin = 'campus';

function showTab(name) {
  indoor?.close();
  tab = name;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === name));
  $('#view-buildings').classList.toggle('hidden', name !== 'buildings');
  $('#view-places').classList.toggle('hidden', name !== 'places');
  $('#view-transit').classList.toggle('hidden', name !== 'transit');
  $('#view-detail').classList.add('hidden');
  document.querySelectorAll('.nav a[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === name));
  transit?.setActive(name === 'transit');
  openPanel();
}
document.querySelectorAll('.tab').forEach(t => (t.onclick = () => {
  selectedKey = null; paint(); showTab(t.dataset.tab);
  if (t.dataset.tab === 'places' || t.dataset.tab === 'transit') flyTo(VIEWS.home.pos.clone(), VIEWS.home.target.clone());
}));
document.querySelectorAll('.nav a[data-nav]').forEach(a => (a.onclick = e => {
  e.preventDefault();
  document.querySelector(`.tab[data-tab="${a.dataset.nav}"]`)?.click();
}));

function chips(el, entries, current, onPick) {
  el.innerHTML = '';
  for (const [key, label, color] of [[null, '전체'], ...entries]) {
    const b = document.createElement('button');
    b.className = 'chip-btn' + (current === key ? ' on' : '');
    b.innerHTML = (color ? `<i style="background:${color}"></i>` : '') + label;
    b.onclick = () => onPick(key);
    el.appendChild(b);
  }
}

// 건물 탭
function renderBuildings() {
  chips($('#chips-buildings'), Object.entries(BUILDING_CATEGORIES).map(([k, c]) => [k, c.label, c.color]), buildingCat,
    k => { buildingCat = k; renderBuildings(); });
  const q = $('#search-buildings').value.trim().toLowerCase();
  const items = campusBuildings
    .filter(b => !buildingCat || b.cat === buildingCat)
    .filter(b => !q || [b.name, b.alt, b.ref, ...b.facilities].some(t => (t ?? '').toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  $('#count-buildings').textContent = `${items.length}개`;
  $('#list-buildings').innerHTML = items.length ? items.map(b => `
    <li data-key="${b.key}" class="${b.key === selectedKey ? 'active' : ''}">
      <span class="name">${b.name}${b.alt ? `<span class="sub2">${b.alt}</span>` : ''}${q && !b.name.toLowerCase().includes(q) && b.facilities.some(f => f.toLowerCase().includes(q)) ? `<span class="sub2 hit">${b.facilities.filter(f => f.toLowerCase().includes(q)).join(' · ')}</span>` : ''}</span><span class="code">${b.ref ?? ''}</span><span class="chev">›</span></li>`).join('')
    : '<li class="empty">검색 결과가 없습니다</li>';
}

// 맛집 탭
const FOOD = ['korean', 'chinese', 'japanese', 'western', 'restaurant'];
const PLACE_GROUPS = [
  ['food', '음식점', '#e0663a', p => FOOD.includes(p.cat)],
  ['cafe', '카페·베이커리', '#8b5e3c', p => p.cat === 'cafe' || p.cat === 'bakery'],
  ['bar', '술집', '#6b4fb8', p => p.cat === 'bar'],
  ['convenience', '편의점', '#3a8f6b', p => p.cat === 'convenience'],
];
function placeFilter(p) {
  const g = PLACE_GROUPS.find(g => g[0] === placeCat);
  const q = $('#search-places').value.trim().toLowerCase();
  return (!g || g[3](p)) && (!q || p.name.toLowerCase().includes(q));
}
function renderOrigins() {
  $('#origin').innerHTML = ORIGINS.map(o => `<button data-o="${o.key}" class="${o.key === origin ? 'on' : ''}">${o.label}</button>`).join('');
}
$('#origin').addEventListener('click', e => {
  const b = e.target.closest('button[data-o]');
  if (b) { origin = b.dataset.o; renderOrigins(); renderPlaces(); }
});
function renderPlaces() {
  chips($('#chips-places'), PLACE_GROUPS.map(([k, l, c]) => [k, l, c]), placeCat, k => { placeCat = k; renderPlaces(); });
  const o = ORIGINS.find(o => o.key === origin);
  const items = places.filter(placeFilter).map(p => ({ p, d: o.dist(p) })).sort((a, b) => (b.p.note?.pick ? 1 : 0) - (a.p.note?.pick ? 1 : 0) || a.d - b.d);
  $('#count-places').textContent = `${items.length.toLocaleString()}곳`;
  const LIMIT = 200;
  $('#list-places').innerHTML = (items.length ? items.slice(0, LIMIT).map(({ p, d }) => {
    const cat = PLACE_CATEGORIES[p.cat];
    return `<li data-key="${p.key}" class="${p.key === selectedKey ? 'active' : ''}">
      <span class="dot" style="background:${cat.color}">${svg(cat.icon)}</span>
      <span class="name">${esc(p.name)}${p.note?.pick ? '<span class="pick">추천</span>' : ''}<span class="sub2">${esc(p.sub ?? cat.label)} · ${d < 1 ? '캠퍼스 안' : `${o.label}에서 ${fmtDist(d)}`}</span></span>
      <span class="chev">›</span></li>`;
  }).join('') : '<li class="empty">검색 결과가 없습니다</li>')
    + (items.length > LIMIT ? `<li class="empty">가까운 ${LIMIT}곳만 표시 · 검색이나 분류로 좁혀 보세요</li>` : '');
}

for (const id of ['#list-buildings', '#list-places']) {
  const el = $(id);
  el.addEventListener('click', e => { const li = e.target.closest('li[data-key]'); if (li) select(li.dataset.key); });
  el.addEventListener('mouseover', e => { const li = e.target.closest('li[data-key]'); setHover(li ? byKey[li.dataset.key] : null); });
  el.addEventListener('mouseleave', () => setHover(null));
}
$('#search-buildings').addEventListener('input', renderBuildings);
$('#search-places').addEventListener('input', renderPlaces);
for (const id of ['#search-buildings', '#search-places']) {
  $(id).addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const li = $(id).closest('.view').querySelector('li[data-key]');
    if (li) select(li.dataset.key);
  });
}

function showDetail(i) {
  let html = '';
  if (i.type === 'building') {
    const cat = BUILDING_CATEGORIES[i.cat];
    html = `
      <div class="thumb">건물 사진 영역</div>
      <h3>${i.name}${i.ref ? ` <span class="ref">${i.ref}</span>` : ''}</h3>
      ${i.alt ? `<p class="catline">${i.alt}</p>` : ''}
      <div class="meta">
        <span class="tag" style="background:${cat.color}1a;color:${cat.color}">${cat.label}</span>
        ${i.levels ? `<span class="tag">지상 ${i.levels}층${i.below ? ` · 지하 ${i.below}층` : ''}</span>` : ''}
        ${i.estimated ? '<span class="tag">위치 추정</span>' : ''}
      </div>
      ${i.desc ? `<p>${i.desc}</p>` : ''}
      ${INDOOR.has(i.cuk?.id) ? `<button class="indoor-btn" data-indoor3d="${i.cuk.id}"><svg viewBox="0 0 24 24"><path d="M12 2l9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/></svg><span><b>실내 3D로 보기</b><small>층별 벽·창·문과 강의실 이름 · 자료 cukmap</small></span></button>
        <button class="indoor-sub" data-indoor="${i.cuk.id}">평면도로 보기</button>` : ''}
      <div class="menu"><b>시설</b>${i.facilities.length
        ? `<ul>${i.facilities.map(f => `<li>${f}</li>`).join('')}</ul>`
        : '<p class="muted">등록된 시설 정보가 없습니다.</p>'}</div>
      <p class="source">${i.cuk ? '건물 모양·층수: <a href="https://cukmap.com" target="_blank" rel="noopener">cukmap</a> (국토지리정보원 수치지도 · 학교 공개 평면도 · 건축물대장) · ' : ''}건물 이름·동 코드: 학교 공식 캠퍼스맵 · 시설: 제31대 총학생회 「가대Map.zip」</p>`;
  } else if (i.type === 'place') {
    const cat = PLACE_CATEGORIES[i.cat];
    const q = encodeURIComponent(i.name + ' 부천');
    html = `
      <h3>${esc(i.name)}</h3>
      <div class="meta">
        <span class="tag" style="background:${cat.color}1a;color:${cat.color}">${cat.label}</span>
        ${i.note?.pick ? '<span class="tag" style="background:#e0663a;color:#fff">추천</span>' : ''}
      </div>
      ${i.sub ? `<p class="catline">${esc(i.sub)}</p>` : ''}
      ${i.note?.memo ? `<p>${esc(i.note.memo)}</p>` : ''}
      ${i.tags?.length ? `<div class="meta">${i.tags.map(t => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
      ${i.menu?.length ? `<div class="menu"><b>대표 메뉴</b><ul>${i.menu.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
      <div class="dist">
        ${ORIGINS.map(o => { const d = o.dist(i); return `<div><span>${o.label}</span><b>${fmtDist(d)}${d >= 1 ? ` · 도보 약 ${walkMin(d)}분` : ''}</b></div>`; }).join('')}
      </div>
      <dl>
        ${i.addr ? `<dt>주소</dt><dd>${esc(i.addr)}</dd>` : ''}
        ${i.hours ? `<dt>영업 시간</dt><dd>${esc(i.hours)}</dd>` : ''}
        ${i.phone ? `<dt>전화</dt><dd><a href="tel:${esc(i.phone)}">${esc(i.phone)}</a></dd>` : ''}
      </dl>
      <div class="links">
        <a href="https://map.naver.com/p/search/${q}" target="_blank" rel="noopener">네이버 지도에서 검색</a>
        <a href="https://map.kakao.com/?q=${q}" target="_blank" rel="noopener">카카오맵에서 검색</a>
      </div>
      <p class="source">정보 출처: ${i.source === 'mine' ? '직접 추가 (js/places.js)' : 'OpenStreetMap'}</p>`;
  } else {
    html = `
      <h3>${i.name}</h3>
      <div class="meta"><span class="tag">수도권 전철</span></div>
      <div class="dist"><div><span>캠퍼스까지</span><b>${fmtDist(distToCampus(i.x, i.z))} · 도보 약 ${walkMin(distToCampus(i.x, i.z))}분</b></div></div>`;
  }
  $('#detail').innerHTML = html;
  $('#view-buildings').classList.add('hidden');
  $('#view-places').classList.add('hidden');
  $('#view-transit').classList.add('hidden');
  $('#view-detail').classList.remove('hidden');
  $('#panel').scrollTop = 0;
  openPanel();
}

$('#btn-back').onclick = () => { selectedKey = null; paint(); showTab(tab); };

/* ───────────────────────── 실내 배치도 (cukmap 지도 부품) ───────────────────────── */
// 실내 도면은 cukmap 이 직접 제공하는 지도 부품(iframe)으로만 보여 줌 — 도면 데이터는 이 사이트에 복사하지 않음
const INDOOR_URL = 'https://cukmap.com/embed/';
function openIndoor(id) {
  const i = byKey['b:' + id];
  $('#indoor-title').textContent = (i?.name ?? '') + ' 실내 배치도';
  $('#indoor-frame').src = `${INDOOR_URL}?view=2d&focus=${encodeURIComponent(id)}&floor=1F`;
  $('#indoor').classList.remove('hidden');
  $('#indoor-close').focus();
}
function closeIndoor() {
  $('#indoor').classList.add('hidden');
  $('#indoor-frame').src = 'about:blank';
}
$('#detail').addEventListener('click', e => {
  const b = e.target.closest('[data-indoor]'); if (b) return openIndoor(b.dataset.indoor);
  const t = e.target.closest('[data-indoor3d]'); if (t) open3D(t);
});

// 실내 3D: 건물 외벽을 걷어 내고 층별 실내를 이 지도 안에 그림 (js/indoor.js)
let indoor = null;
async function open3D(btn) {
  const item = byKey['b:' + btn.dataset.indoor3d];
  if (!item || !indoor) return;
  const label = btn.querySelector('b'), old = label.textContent;
  try {
    const cur = await indoor.open(item, { onLoading: on => { btn.disabled = on; label.textContent = on ? '실내 자료 불러오는 중…' : old; } });
    if (!cur) return;
    if (isMobile()) setSheet('peek');
    const target = new THREE.Vector3(item.x, indoor.levelY(), item.z);
    const dir = new THREE.Vector3().subVectors(camera.position, controls.target).setY(0).normalize();
    const dist = isMobile() ? 150 : 110;
    flyTo(target.clone().add(dir.multiplyScalar(dist)).setY(target.y + dist * 1.35), target, 1000);
  } catch (err) {
    console.warn(err);
    label.textContent = '불러오지 못했어요 · 다시 누르기';
  }
}
$('#indoor-close').onclick = closeIndoor;
$('#indoor').addEventListener('click', e => { if (e.target.id === 'indoor') closeIndoor(); });
window.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#indoor').classList.contains('hidden')) closeIndoor(); });
$('#btn-panel').onclick = () => { $('#panel').classList.toggle('collapsed'); resize(); };
$('#btn-reset').onclick = () => { selectedKey = null; paint(); showTab(tab); flyTo(VIEWS.home.pos.clone(), VIEWS.home.target.clone()); };
$('#m-brand').onclick = e => { e.preventDefault(); $('#btn-reset').click(); if (isMobile()) setSheet('peek'); };
$('#btn-campus').onclick = () => flyTo(VIEWS.campus.pos.clone(), VIEWS.campus.target.clone());
function zoom(f) {
  const off = new THREE.Vector3().subVectors(camera.position, controls.target).multiplyScalar(f);
  off.setLength(THREE.MathUtils.clamp(off.length(), controls.minDistance, controls.maxDistance));
  flyTo(controls.target.clone().add(off), controls.target.clone(), 400);
}
$('#btn-zoom-in').onclick = () => zoom(0.65);
$('#btn-zoom-out').onclick = () => zoom(1.5);
window.addEventListener('keydown', e => { if (e.key === 'Escape' && selectedKey) $('#btn-back').click(); });

rebuildIndex();
renderBuildings();
renderOrigins();
setPlaces([...myPlaces, ...visibleOsm]);
renderPlaces();

$('#places-source').textContent = `직접 추가 ${myPlaces.length}곳 · OpenStreetMap ${visibleOsm.length}곳`;

/* ───────────────────────── 좌표 찍기 (가게 추가용) ───────────────────────── */
let pickMode = false;
const coordCard = $('#coord-card');
const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const pickMarker = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 30, 16).translate(0, 15, 0), new THREE.MeshBasicMaterial({ color: 0xe0663a }));
pickMarker.visible = false;
scene.add(pickMarker);

function setPickMode(on) {
  pickMode = on;
  $('#btn-pick').classList.toggle('on', on);
  renderer.domElement.classList.toggle('crosshair', on);
  if (!on) { coordCard.classList.add('hidden'); pickMarker.visible = false; }
  else { coordCard.classList.remove('hidden'); coordCard.innerHTML = '<p class="hint">가게 위치를 클릭하세요</p>'; placeCard(null); }
}
function placeCard(ev) {
  const r = container.getBoundingClientRect();
  if (!ev) { coordCard.style.left = '70px'; coordCard.style.top = '18px'; return; }
  coordCard.style.left = Math.min(ev.clientX - r.left + 14, r.width - 400) + 'px';
  coordCard.style.top = Math.min(ev.clientY - r.top + 14, r.height - 160) + 'px';
}
function pickCoord(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.ray.intersectPlane(ground, new THREE.Vector3());
  if (!hit) return;
  const [lat, lng] = fromXZ(hit.x, hit.z);
  pickMarker.position.set(hit.x, 0, hit.z);
  pickMarker.visible = true;
  const line = `{ name: '', cat: 'korean', lat: ${lat.toFixed(6)}, lng: ${lng.toFixed(6)} },`;
  coordCard.innerHTML = `
    <div class="row"><b>${lat.toFixed(6)}, ${lng.toFixed(6)}</b><button class="x" title="닫기">×</button></div>
    <code>${line}</code>
    <div class="row"><button class="copy">복사</button><span class="hint">js/places.js 의 MY_PLACES 에 붙여넣기</span></div>`;
  coordCard.querySelector('.copy').onclick = e => {
    navigator.clipboard?.writeText(line).then(() => (e.target.textContent = '복사됨'), () => (e.target.textContent = '직접 선택해 복사하세요'));
  };
  coordCard.querySelector('.x').onclick = () => setPickMode(false);
  placeCard(ev);
}
$('#btn-pick').onclick = () => setPickMode(!pickMode);
window.addEventListener('keydown', e => { if (e.key === 'Escape' && pickMode) setPickMode(false); });

/* ───────────────────────── 모바일 바텀 시트 ───────────────────────── */
const mq = matchMedia('(max-width: 900px)');
const isMobile = () => mq.matches;
let sheet = 'peek', sheetDrag = null;
const mapWrap = document.querySelector('.map-wrap');

function sheetH(state) {
  const panel = $('#panel'), H = mapWrap.clientHeight;
  const tabs = panel.querySelector('.tabs');
  const padB = parseFloat(getComputedStyle(panel).paddingBottom) || 0;
  const peek = Math.round(tabs.offsetTop + tabs.offsetHeight + 14 + padB);
  const full = Math.max(peek, H - 64);
  if (state === 'peek') return peek;
  if (state === 'full') return full;
  return Math.min(full, Math.max(peek + 120, Math.round(H * 0.48)));
}
function applySheet(px) {
  $('#panel').style.height = px + 'px';
  mapWrap.style.setProperty('--sheet-px', px + 'px');
  // 시트 위에 지도 버튼을 놓을 자리가 없으면(가로 화면·펼친 시트) 숨김
  const tools = $('#map-tools');
  mapWrap.classList.toggle('tools-off', px + 12 + tools.offsetHeight > mapWrap.clientHeight - 60);
}
function setSheet(state) {
  sheet = state;
  $('#panel').classList.toggle('sheet-peek', state === 'peek');
  mapWrap.classList.toggle('sheet-full', state === 'full');
  if (state !== 'full') document.activeElement?.matches?.('.search input') && document.activeElement.blur();
  if (state === 'peek') $('#panel').scrollTop = 0;
  resize();
}
// 패널 열기: 데스크톱은 접힘 해제, 모바일은 최소 상태면 반쯤 올림
function openPanel() {
  if (isMobile()) { if (sheet === 'peek') setSheet('half'); else resize(); }
  else { $('#panel').classList.remove('collapsed'); resize(); }
}

// 손잡이·제목 영역을 끌어 높이 조절, 놓으면 가장 가까운 단계로
for (const el of [$('#sheet-handle'), $('#panel .panel-head')]) {
  el.addEventListener('pointerdown', e => {
    if (!isMobile() || e.button > 0 || e.target.closest('button:not(.sheet-handle)')) return;
    const h0 = $('#panel').offsetHeight;
    sheetDrag = { id: e.pointerId, y0: e.clientY, h0, h: h0, moved: false, t: performance.now(), v: 0, el };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', e => {
    const d = sheetDrag;
    if (!d || d.id !== e.pointerId) return;
    const dy = d.y0 - e.clientY;
    if (!d.moved && Math.abs(dy) < 6) return;
    if (!d.moved) { d.moved = true; mapWrap.classList.add('dragging'); $('#panel').classList.remove('sheet-peek'); }
    const h = THREE.MathUtils.clamp(d.h0 + dy, sheetH('peek'), sheetH('full'));
    const now = performance.now();
    d.v = 0.7 * d.v + 0.3 * ((h - d.h) / Math.max(1, now - d.t)); // px/ms, 위로 +
    d.h = h; d.t = now;
    applySheet(h);
  });
  const end = e => {
    const d = sheetDrag;
    if (!d || d.id !== e.pointerId) return;
    sheetDrag = null;
    mapWrap.classList.remove('dragging');
    if (!d.moved) {
      if (e.type === 'pointerup') setSheet(sheet === 'peek' ? 'half' : sheet === 'half' ? 'full' : 'half');
      else setSheet(sheet);
      return;
    }
    const states = ['peek', 'half', 'full'];
    const target = d.h + d.v * 180; // 빠르게 튕기면 다음 단계로
    let best = 'half', bd = Infinity;
    for (const st of states) { const dd = Math.abs(sheetH(st) - target); if (dd < bd) { bd = dd; best = st; } }
    setSheet(best);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
$('#sheet-handle').addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSheet(sheet === 'full' ? 'peek' : sheet === 'peek' ? 'half' : 'full'); }
});
// 검색창을 누르면 시트를 끝까지 올려 키보드에 가리지 않게
for (const id of ['#search-buildings', '#search-places']) {
  $(id).addEventListener('focus', () => { if (isMobile() && sheet !== 'full') setSheet('full'); });
}
// 지도를 만지면 펼친 시트를 반으로 내림
container.addEventListener('pointerdown', () => { if (isMobile() && sheet === 'full') setSheet('half'); });
mq.addEventListener('change', () => { if (isMobile()) setSheet('peek'); else resize(); });

/* ───────────────────────── 렌더 루프 ───────────────────────── */
// 우측 패널에 가려지지 않도록 화면 중심을 왼쪽으로 이동 (데스크톱)
function resize() {
  const w = container.clientWidth, h = container.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const panel = $('#panel');
  if (isMobile()) {
    // 모바일: 시트 위쪽 보이는 영역의 가운데가 화면 중심이 되도록 (상단 브랜드 영역 감안)
    if (!sheetDrag) applySheet(sheetH(sheet));
    const sh = Math.min(sheetH(sheet), h * 0.55), top = 56;
    const d = Math.max(0, sh - top);
    camera.setViewOffset(w, h + d, 0, d, w, h);
  } else {
    panel.style.height = '';
    panel.classList.remove('sheet-peek');
    $('.map-wrap').classList.remove('sheet-full');
    const pw = !panel.classList.contains('collapsed') ? panel.offsetWidth + 12 : 0;
    if (pw) camera.setViewOffset(w + pw, h, pw, 0, w, h);
    else camera.clearViewOffset();
  }
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(container);
if (isMobile()) setSheet('peek'); else resize();

indoor = createIndoor({
  scene, camera, container, layer: labelLayer, M_LON, M_LAT, LAT0, LON0,
  // 층을 바꾸면 카메라도 그 층 높이만큼 함께 이동
  onFloor: dy => { const d = new THREE.Vector3(0, dy, 0); flyTo(camera.position.clone().add(d), controls.target.clone().add(d), 450); },
});

/* ───────────────────────── 교통 (버스·전철) ───────────────────────── */
try {
  transit = await createTransit({
    scene, camera, container, layer: labelLayer, view: $('#view-transit'), extent: data.meta.extent, toXZ,
    onFly: (pos, target, ms) => flyTo(pos, target, ms),
    onActivate: () => {
      $('#view-detail').classList.add('hidden');
      $('#view-transit').classList.remove('hidden');
      openPanel();
    },
  });
} catch (e) {
  console.warn('교통 데이터(data/transit.json)를 불러오지 못했습니다', e);
  document.querySelector('.tab[data-tab="transit"]')?.remove();
}

renderer.setAnimationLoop(now => {
  stepFlight(now);
  transit?.update(now, controls, !!flight);
  controls.update();
  renderer.render(scene, camera);
  updateLabels();
  indoor?.update();
});

$('#loading').classList.add('done');
