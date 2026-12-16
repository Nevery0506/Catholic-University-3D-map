import * as THREE from 'three';
import { MapControls } from 'three/addons/MapControls.js';
import { BUILDINGS, CATEGORIES, GROUNDS, BOUNDARY, ROADS } from './data.js';

/* ───────────────────────── 기본 설정 ───────────────────────── */
const container = document.getElementById('scene');
const labelLayer = document.getElementById('labels');

const SKY = 0xd7d9d5;
const COLORS = {
  terrain: new THREE.Color('#b9bbb6'),
  terrainHigh: new THREE.Color('#a7aaa4'),
  forest: new THREE.Color('#7f9672'),
  campus: new THREE.Color('#c6c9c1'),
  road: 0xe9e9e6,
  lawn: 0x8eaa78,
  track: 0xc98a68,
  building: 0xf5f4f0,
  buildingHover: 0xdfe8f7,
  buildingActive: 0x5f8ddb,
  city: 0xf1f1ee,
  tree: 0x93b77c,
  treeDark: 0x739e62,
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
scene.fog = new THREE.Fog(SKY, 900, 1900);

const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
const HOME = { pos: new THREE.Vector3(-170, 640, 760), target: new THREE.Vector3(-10, 0, -10) };
camera.position.copy(HOME.pos);

const controls = new MapControls(camera, renderer.domElement);
controls.target.copy(HOME.target);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 80;
controls.maxDistance = 1400;
controls.maxPolarAngle = 1.25;
controls.screenSpacePanning = false;
controls.zoomToCursor = true;

/* ───────────────────────── 조명 ───────────────────────── */
scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9c96, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-260, 420, 180);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 10, far: 1200 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.6;
scene.add(sun);

/* ───────────────────────── 지형 ───────────────────────── */
// 간단한 value noise (외부 의존성 없이)
function hash(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y) {
  let t = 0, amp = 1, f = 1, sum = 0;
  for (let i = 0; i < 5; i++) { t += noise(x * f, y * f) * amp; sum += amp; amp *= 0.5; f *= 2; }
  return t / sum;
}
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// 캠퍼스 중심(0,0) 주변은 평탄, 바깥으로 갈수록 구릉. 북쪽에 산(가정).
function heightAt(x, z) {
  const r = Math.hypot(x * 0.9, z);
  const flat = smooth(330, 700, r);
  const hills = (fbm(x / 260 + 10, z / 260 + 3) - 0.35) * 160;
  const northRidge = smooth(-150, -650, z) * 90 * fbm(x / 180, z / 180 + 7);
  return Math.max(0, hills * flat + northRidge * smooth(250, 500, r)) - 0.2;
}

{
  const SIZE = 2600, SEG = 220;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    c.copy(COLORS.terrain).lerp(COLORS.terrainHigh, Math.min(1, h / 120));
    // 높은 곳 일부는 숲 색
    const forest = smooth(18, 45, h) * smooth(0.45, 0.6, fbm(x / 90 + 40, z / 90));
    c.lerp(COLORS.forest, forest * 0.85);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: false }));
  mesh.receiveShadow = true;
  scene.add(mesh);
}

/* ───────────────────────── 캠퍼스 바닥 ───────────────────────── */
function flatShape(points) {
  // world (x, z) → Shape (x, -z) 후 rotateX(-90°) 하면 다시 (x, z)
  const s = new THREE.Shape();
  points.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
  return s;
}
function addFlat(geo, color, y) {
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 1 }));
  m.position.y = y;
  m.receiveShadow = true;
  scene.add(m);
  return m;
}
addFlat(new THREE.ShapeGeometry(flatShape(BOUNDARY)), COLORS.campus, 0.15);

function rectPoints(w, d) {
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
}
for (const g of GROUNDS) {
  const pts = rectPoints(g.w, g.d);
  const geo = new THREE.ShapeGeometry(flatShape(pts));
  const m = addFlat(geo, g.type === 'field' ? COLORS.track : COLORS.lawn, 0.3);
  m.position.set(g.x, 0.3, g.z);
  m.rotation.y = -THREE.MathUtils.degToRad(g.rot);
  if (g.type === 'field') {
    const inner = addFlat(new THREE.ShapeGeometry(flatShape(rectPoints(g.w - 18, g.d - 18))), COLORS.lawn, 0.4);
    inner.position.set(g.x, 0.4, g.z);
    inner.rotation.y = m.rotation.y;
  }
}

// 도로: 폴리라인을 평평한 리본으로
function ribbon(pts, width) {
  const verts = [], idx = [];
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    const [px, pz] = pts[Math.max(0, i - 1)];
    const [nx, nz] = pts[Math.min(pts.length - 1, i + 1)];
    let dx = nx - px, dz = nz - pz;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const ox = -dz * width / 2, oz = dx * width / 2;
    verts.push(x + ox, 0, z + oz, x - ox, 0, z - oz);
    if (i) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
const roadMat = new THREE.MeshStandardMaterial({ color: COLORS.road, roughness: 1, side: THREE.DoubleSide });
for (const r of ROADS) {
  const m = new THREE.Mesh(ribbon(r.pts, r.w), roadMat);
  m.position.y = 0.5;
  m.receiveShadow = true;
  scene.add(m);
}

/* ───────────────────────── 건물 ───────────────────────── */
const FLOOR_H = 3.8;

function footprint(b) {
  const { w, d } = b, wing = b.wing ?? 0;
  if (b.shape === 'L') {
    return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2 + wing], [w / 2 - d, d / 2 + wing], [w / 2 - d, d / 2], [-w / 2, d / 2]];
  }
  if (b.shape === 'U') {
    const t = d; // 날개 폭
    return [[-w / 2, -d / 2 - wing], [-w / 2 + t, -d / 2 - wing], [-w / 2 + t, -d / 2], [w / 2 - t, -d / 2], [w / 2 - t, -d / 2 - wing],
            [w / 2, -d / 2 - wing], [w / 2, d / 2], [-w / 2, d / 2]];
  }
  return rectPoints(w, d);
}

const buildingMeshes = [];
const edgeMat = new THREE.LineBasicMaterial({ color: 0xa9aaa5, transparent: true, opacity: 0.55 });

for (const b of BUILDINGS) {
  const height = b.floors * FLOOR_H;
  const geo = new THREE.ExtrudeGeometry(flatShape(footprint(b)), { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: COLORS.building, roughness: 0.85 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(b.x, 0.5, b.z);
  mesh.rotation.y = -THREE.MathUtils.degToRad(b.rot);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.building = b;
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), edgeMat));

  // 옥상 설비 (디테일)
  const roof = new THREE.Mesh(new THREE.BoxGeometry(Math.min(10, b.w * 0.2), 2.4, Math.min(7, b.d * 0.35)), mat);
  roof.position.set(-b.w * 0.18, height + 1.2, 0);
  roof.castShadow = true;
  mesh.add(roof);

  scene.add(mesh);
  b.height = height;
  b.mesh = mesh;
  buildingMeshes.push(mesh);
}

/* ───────────────────────── 주변 시가지 (단순 박스) ───────────────────────── */
function insidePolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function distToSegment(px, pz, [ax, az], [bx, bz]) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}
function nearRoad(x, z, pad) {
  return ROADS.some(r => r.pts.some((p, i) => i && distToSegment(x, z, r.pts[i - 1], p) < r.w / 2 + pad));
}
function nearBuilding(x, z, pad) {
  return BUILDINGS.some(b => Math.hypot(x - b.x, z - b.z) < Math.max(b.w, b.d + (b.wing ?? 0)) / 2 + pad);
}
// 결정적 난수 (매번 같은 배치)
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

{
  const boxes = [];
  const GRID = 26;
  for (let gx = -1100; gx <= 1100; gx += GRID) {
    for (let gz = -1100; gz <= 1100; gz += GRID) {
      const x = gx + (rand() - 0.5) * 8, z = gz + (rand() - 0.5) * 8;
      const r = Math.hypot(x, z);
      if (r < 340 || r > 1150) continue;
      if (insidePolygon(x, z, BOUNDARY)) continue;
      if (Math.abs(z - 255) < 20) continue; // 큰길
      const h = heightAt(x, z);
      if (h > 12 || rand() < 0.28) continue;
      const tall = rand() < 0.12;
      boxes.push({ x, z, y: h, w: 10 + rand() * 12, d: 10 + rand() * 12, h: tall ? 30 + rand() * 50 : 6 + rand() * 14, rot: (rand() - 0.5) * 0.3 });
    }
  }
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: COLORS.city, roughness: 0.9 }), boxes.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  boxes.forEach((bx, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), bx.rot);
    m.compose(p.set(bx.x, bx.y, bx.z), q, s.set(bx.w, bx.h, bx.d));
    inst.setMatrixAt(i, m);
  });
  inst.castShadow = inst.receiveShadow = true;
  scene.add(inst);
}

/* ───────────────────────── 나무 ───────────────────────── */
{
  const spots = [];
  // 캠퍼스 내부
  for (let i = 0; i < 1400 && spots.length < 380; i++) {
    const x = -320 + rand() * 620, z = -220 + rand() * 420;
    if (!insidePolygon(x, z, BOUNDARY)) continue;
    if (nearBuilding(x, z, 8) || nearRoad(x, z, 3)) continue;
    if (GROUNDS.some(g => g.type === 'field' && Math.abs(x - g.x) < g.w / 2 + 3 && Math.abs(z - g.z) < g.d / 2 + 3)) continue;
    spots.push([x, z, 0]);
  }
  // 경계를 따라 숲 띠
  for (let i = 0; i < BOUNDARY.length; i++) {
    const a = BOUNDARY[i], b = BOUNDARY[(i + 1) % BOUNDARY.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let t = 0; t < len; t += 10) {
      const k = t / len;
      const x = a[0] + (b[0] - a[0]) * k + (rand() - 0.5) * 10, z = a[1] + (b[1] - a[1]) * k + (rand() - 0.5) * 10;
      if (!nearRoad(x, z, 3)) spots.push([x, z, 0]);
    }
  }
  // 산 위 숲
  for (let i = 0; i < 2500; i++) {
    const x = (rand() - 0.5) * 2000, z = (rand() - 0.5) * 2000;
    const h = heightAt(x, z);
    if (h > 22 && fbm(x / 90 + 40, z / 90) > 0.5) spots.push([x, z, h]);
  }

  const crown = new THREE.IcosahedronGeometry(1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: COLORS.tree, roughness: 1, flatShading: true });
  const inst = new THREE.InstancedMesh(crown, mat, spots.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const c = new THREE.Color(), c1 = new THREE.Color(COLORS.tree), c2 = new THREE.Color(COLORS.treeDark);
  spots.forEach(([x, z, y], i) => {
    const r = 2.6 + rand() * 2;
    m.compose(p.set(x, y + r * 1.15, z), q, s.set(r, r * 1.25, r));
    inst.setMatrixAt(i, m);
    inst.setColorAt(i, c.copy(c1).lerp(c2, rand()));
  });
  inst.castShadow = true;
  scene.add(inst);
}

/* ───────────────────────── 라벨 ───────────────────────── */
for (const b of BUILDINGS) {
  const el = document.createElement('div');
  el.className = 'label';
  el.textContent = b.name;
  el.addEventListener('click', () => selectBuilding(b.id));
  labelLayer.appendChild(el);
  b.label = el;
}

const tmpV = new THREE.Vector3();
function updateLabels() {
  const W = container.clientWidth, H = container.clientHeight;
  // 선택된 건물 우선, 그다음 큰 건물 순
  const order = [...BUILDINGS].sort((a, b) => (b.id === selectedId) - (a.id === selectedId) || b.w * b.d * b.floors - a.w * a.d * a.floors);
  const placed = [];
  for (const b of order) {
    tmpV.set(b.x, b.height + 6, b.z).project(camera);
    const x = (tmpV.x * 0.5 + 0.5) * W, y = (-tmpV.y * 0.5 + 0.5) * H;
    const visible = tmpV.z < 1 && x > -50 && x < W + 50 && y > -20 && y < H + 40;
    const lw = b.label.offsetWidth || 80, lh = 28;
    const rect = { l: x - lw / 2 - 3, r: x + lw / 2 + 3, t: y - lh - 2, b: y + 2 };
    const overlap = placed.some(o => rect.l < o.r && rect.r > o.l && rect.t < o.b && rect.b > o.t);
    const show = visible && !overlap;
    if (show) placed.push(rect);
    b.label.classList.toggle('hidden', !show);
    b.label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
  }
}

/* ───────────────────────── 선택 / 하이라이트 ───────────────────────── */
let selectedId = null;
let hovered = null;

function paint() {
  for (const b of BUILDINGS) {
    const color = b.id === selectedId ? COLORS.buildingActive : b === hovered ? COLORS.buildingHover : COLORS.building;
    b.mesh.material.color.setHex(color);
    b.label.classList.toggle('active', b.id === selectedId);
  }
  document.querySelectorAll('#list li[data-id]').forEach(li => li.classList.toggle('active', li.dataset.id === selectedId));
}

function selectBuilding(id, { fly = true } = {}) {
  selectedId = id;
  const b = BUILDINGS.find(x => x.id === id);
  paint();
  if (!b) return showList();
  showDetail(b);
  if (fly) {
    const dir = new THREE.Vector3().subVectors(camera.position, controls.target).normalize();
    const dist = 360;
    // 패널이 오른쪽을 가리므로 타깃을 약간 오른쪽으로 보정
    const target = new THREE.Vector3(b.x, b.height * 0.4, b.z);
    flyTo(target.clone().add(dir.multiplyScalar(dist)).setY(Math.max(220, b.height + 200)), target);
  }
}

let flight = null;
function flyTo(pos, target, ms = 900) {
  flight = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, start: performance.now(), ms };
}
function stepFlight(now) {
  if (!flight) return;
  const k = Math.min(1, (now - flight.start) / flight.ms);
  const e = 1 - Math.pow(1 - k, 3);
  camera.position.lerpVectors(flight.p0, flight.p1, e);
  controls.target.lerpVectors(flight.t0, flight.t1, e);
  if (k === 1) flight = null;
}
controls.addEventListener('start', () => (flight = null));

// 포인터: 호버 & 클릭(드래그와 구분)
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downAt = null;
function pick(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects(buildingMeshes, false)[0];
  return hit ? hit.object.userData.building : null;
}
renderer.domElement.addEventListener('pointermove', ev => {
  if (ev.buttons) return;
  const b = pick(ev);
  if (b !== hovered) {
    hovered = b;
    renderer.domElement.classList.toggle('pointer', !!b);
    paint();
  }
});
renderer.domElement.addEventListener('pointerdown', ev => (downAt = [ev.clientX, ev.clientY]));
renderer.domElement.addEventListener('pointerup', ev => {
  if (!downAt || Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) > 5) return;
  const b = pick(ev);
  if (b) selectBuilding(b.id);
});

/* ───────────────────────── 패널 UI ───────────────────────── */
const $ = s => document.querySelector(s);
const listEl = $('#list');
const searchEl = $('#search');
let activeCat = null;

function renderChips() {
  const chips = $('#chips');
  chips.innerHTML = '';
  const make = (key, label, color) => {
    const btn = document.createElement('button');
    btn.className = 'chip-btn' + (activeCat === key ? ' on' : '');
    btn.innerHTML = (color ? `<i style="background:${color}"></i>` : '') + label;
    btn.onclick = () => { activeCat = key; renderChips(); renderList(); };
    chips.appendChild(btn);
  };
  make(null, '전체');
  for (const [key, c] of Object.entries(CATEGORIES)) make(key, c.label, c.color);
}

function renderList() {
  const q = searchEl.value.trim().toLowerCase();
  const items = BUILDINGS
    .filter(b => !activeCat || b.cat === activeCat)
    .filter(b => !q || b.name.toLowerCase().includes(q) || (b.code && b.code.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  $('#count').textContent = `${items.length}개`;
  listEl.innerHTML = items.length
    ? items.map(b => `<li data-id="${b.id}" class="${b.id === selectedId ? 'active' : ''}">
        <span class="name">${b.name}</span><span class="code">${b.code || ''}</span><span class="chev">›</span></li>`).join('')
    : '<li class="empty">검색 결과가 없습니다</li>';
}
listEl.addEventListener('click', e => {
  const li = e.target.closest('li[data-id]');
  if (li) selectBuilding(li.dataset.id);
});
listEl.addEventListener('mouseover', e => {
  const li = e.target.closest('li[data-id]');
  const b = li ? BUILDINGS.find(x => x.id === li.dataset.id) : null;
  if (b !== hovered) { hovered = b; paint(); }
});
listEl.addEventListener('mouseleave', () => { hovered = null; paint(); });
searchEl.addEventListener('input', renderList);
searchEl.addEventListener('keydown', e => {
  if (e.key === 'Enter') { const first = listEl.querySelector('li[data-id]'); if (first) selectBuilding(first.dataset.id); }
});

function showDetail(b) {
  const cat = CATEGORIES[b.cat];
  $('#detail').innerHTML = `
    <div class="thumb">건물 사진 영역</div>
    <h3>${b.name}</h3>
    <div class="meta">
      <span class="tag" style="background:${cat.color}1a;color:${cat.color}">${cat.label}</span>
      ${b.code ? `<span class="tag">${b.code}동</span>` : ''}
      <span class="tag">지상 ${b.floors}층</span>
    </div>
    <p>${b.desc}</p>
    <dl>
      <dt>주요 시설</dt><dd class="facilities">${b.facilities.map(f => `<span class="tag">${f}</span>`).join('')}</dd>
      <dt>운영 시간</dt><dd>— (추후 입력)</dd>
      <dt>연락처</dt><dd>— (추후 입력)</dd>
    </dl>`;
  $('#view-list').classList.add('hidden');
  $('#view-detail').classList.remove('hidden');
  $('#panel').classList.remove('collapsed');
  resize();
}
function showList() {
  $('#view-detail').classList.add('hidden');
  $('#view-list').classList.remove('hidden');
}
$('#btn-back').onclick = () => { selectedId = null; paint(); showList(); };
$('#btn-panel').onclick = () => { $('#panel').classList.toggle('collapsed'); resize(); };

$('#btn-reset').onclick = () => { selectedId = null; paint(); showList(); flyTo(HOME.pos.clone(), HOME.target.clone()); };
function zoom(f) {
  const off = new THREE.Vector3().subVectors(camera.position, controls.target).multiplyScalar(f);
  const len = THREE.MathUtils.clamp(off.length(), controls.minDistance, controls.maxDistance);
  flyTo(controls.target.clone().add(off.setLength(len)), controls.target.clone(), 400);
}
$('#btn-zoom-in').onclick = () => zoom(0.7);
$('#btn-zoom-out').onclick = () => zoom(1.4);

window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && selectedId) $('#btn-back').click();
});

renderChips();
renderList();

/* ───────────────────────── 렌더 루프 ───────────────────────── */
// 우측 패널에 가려지지 않도록 화면 중심을 왼쪽으로 이동 (데스크톱)
function resize() {
  const w = container.clientWidth, h = container.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const panel = document.getElementById('panel');
  const pw = w > 900 && !panel.classList.contains('collapsed') ? panel.offsetWidth + 12 : 0;
  if (pw) camera.setViewOffset(w + pw, h, pw, 0, w, h);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(container);
resize();

renderer.setAnimationLoop(now => {
  stepFlight(now);
  controls.update();
  renderer.render(scene, camera);
  updateLabels();
});

requestAnimationFrame(() => document.getElementById('loading').classList.add('done'));
