// 실내 3D — cukmap 지도 부품의 shape({ indoor }) 로 층별 벽·창·문·바닥·방 이름을 받아 이 지도 안에 입체로 그림
// 도면 데이터는 cukmap 이 실행 중에 직접 내려 주며, 이 저장소에는 저장하지 않음
// (cukmap 지도 부품 안내: https://github.com/cukmap/map/blob/main/docs/KIT.md)
import * as THREE from 'three';

const ORIGIN = 'https://cukmap.com';
const EMBED = ORIGIN + '/embed/?ui=0&select=0';
const C_LAT = 37.4867837, C_LON = 126.8013923;      // cukmap 좌표 원점 (docs/DATA.md)
const WALL_H = 2.9, WALL_T = 0.16, WIN_T = 0.07;

/* ───────── cukmap 지도 부품과 postMessage 로 대화 (숨긴 iframe) ───────── */
let bridge = null;
function getBridge() {
  if (bridge) return bridge;
  const frame = document.createElement('iframe');
  frame.src = EMBED;
  frame.title = 'cukmap (실내 자료)';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;left:-2000px;top:0;width:640px;height:480px;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(frame);
  let seq = 0;
  const wait = new Map();
  const ready = new Promise((ok, no) => {
    const to = setTimeout(() => no(new Error('cukmap 응답 없음 (시간 초과)')), 60000);
    window.addEventListener('message', e => {
      if (e.source !== frame.contentWindow || e.origin !== ORIGIN) return;
      const m = e.data;
      if (!m || m.cukmap !== 1) return;
      if (m.event === 'ready') { clearTimeout(to); ok(); }
      if (m.reply != null && wait.has(m.reply)) {
        const [res, rej] = wait.get(m.reply); wait.delete(m.reply);
        m.ok ? res(m.data) : rej(new Error(m.error || 'cukmap 오류'));
      }
    });
  });
  const call = (cmd, ...args) => ready.then(() => new Promise((res, rej) => {
    const id = ++seq; wait.set(id, [res, rej]);
    frame.contentWindow.postMessage({ cukmap: 1, cmd, id, args }, ORIGIN);
  }));
  bridge = { call, ready };
  return bridge;
}

const cache = new Map();
function loadIndoor(id) {
  if (!cache.has(id)) {
    const p = getBridge().call('shape', { x0: 0, z0: 0, x1: 1, z1: 1, step: 1, indoor: id }).then(s => {
      if (!s?.indoor?.floors?.length) throw new Error('실내 자료가 없습니다');
      return s.indoor;
    });
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return cache.get(id);
}

/* ───────── 지오메트리 ───────── */
// 선분 [x1,z1,x2,z2] 을 두께 t, 높이 y0~y1 의 상자로 — 옆면/윗면 색을 따로 (위에서 보면 평면도 선처럼)
function pushBox(P, N, Cl, x1, z1, x2, z2, t, y0, y1, side, top) {
  const dx = x2 - x1, dz = z2 - z1, L = Math.hypot(dx, dz);
  if (L < 1e-3) return;
  const nx = -dz / L * t / 2, nz = dx / L * t / 2;
  const a = [x1 + nx, z1 + nz], b = [x2 + nx, z2 + nz], c = [x2 - nx, z2 - nz], d = [x1 - nx, z1 - nz];
  const quad = (p0, p1, p2, p3, n, col) => {
    for (const p of [p0, p1, p2, p0, p2, p3]) { P.push(...p); N.push(...n); Cl.push(col.r, col.g, col.b); }
  };
  const sideQ = (p, q) => {
    const ex = q[0] - p[0], ez = q[1] - p[1], l = Math.hypot(ex, ez) || 1;
    quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], [ez / l, 0, -ex / l], side);
  };
  sideQ(a, b); sideQ(b, c); sideQ(c, d); sideQ(d, a);
  quad([a[0], y1, a[1]], [d[0], y1, d[1]], [c[0], y1, c[1]], [b[0], y1, b[1]], [0, 1, 0], top);
}
function geoFrom(P, N, Cl) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(Cl, 3));
  return g;
}

const COL = {
  wall: new THREE.Color('#f1ede5'), wallTop: new THREE.Color('#3b4048'),
  win: new THREE.Color('#9cc7de'), winTop: new THREE.Color('#5f8fb0'),
  door: new THREE.Color('#e3a04f'),
  slab: new THREE.Color('#fbf8f1'), slabEdge: new THREE.Color('#c9c4b8'),
};

export function createIndoor({ scene, camera, container, layer, M_LON, M_LAT, LAT0, LON0, onExit, onFloor }) {
  // cukmap 좌표 → 이 지도 좌표
  const X = (x) => (C_LON + x / 88270 - LON0) * M_LON;
  const Z = (z) => -(C_LAT - z / 110950 - LAT0) * M_LAT;

  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);
  const ui = document.createElement('div');
  ui.className = 'floorbar hidden';
  ui.setAttribute('role', 'toolbar');
  ui.setAttribute('aria-label', '층 선택');
  container.parentElement.appendChild(ui);

  let cur = null;      // { item, data, floors:[{id, y, obj, labels}] , idx }
  let token = 0;
  const tmp = new THREE.Vector3();

  function buildFloor(f, y) {
    const obj = new THREE.Group();
    const P = [], N = [], Cl = [];
    const w = f.walls, wn = f.wins || [];
    const h = f.id === 'RF' ? 1.1 : WALL_H;
    for (let i = 0; i + 3 < w.length; i += 4) pushBox(P, N, Cl, X(w[i]), Z(w[i + 1]), X(w[i + 2]), Z(w[i + 3]), WALL_T, y, y + h, COL.wall, COL.wallTop);
    if (f.id !== 'RF') for (let i = 0; i + 3 < wn.length; i += 4) pushBox(P, N, Cl, X(wn[i]), Z(wn[i + 1]), X(wn[i + 2]), Z(wn[i + 3]), WIN_T, y + 0.9, y + 2.4, COL.win, COL.winTop);
    for (const d of f.doors || []) pushBox(P, N, Cl, X(d[0]), Z(d[1]), X(d[2]), Z(d[3]), 0.22, y, y + 0.06, COL.door, COL.door);
    const walls = new THREE.Mesh(geoFrom(P, N, Cl), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
    walls.castShadow = walls.receiveShadow = true;
    obj.add(walls);
    if (f.slab?.length > 2) {
      const s = new THREE.Shape();
      f.slab.forEach(([x, z], i) => (i ? s.lineTo(X(x), -Z(z)) : s.moveTo(X(x), -Z(z))));
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      g.translate(0, y - 0.3, 0);
      const slab = new THREE.Mesh(g, [
        new THREE.MeshStandardMaterial({ color: COL.slab, roughness: 1 }),
        new THREE.MeshStandardMaterial({ color: COL.slabEdge, roughness: 1 }),
      ]);
      slab.receiveShadow = true;
      obj.add(slab);
    }
    // 방 이름 + 계단
    const labels = [];
    for (const l of f.labels || []) {
      const name = (l.name || '').trim();
      const el = document.createElement('div');
      el.className = 'room' + (name ? '' : ' bare');
      el.innerHTML = name ? `<b></b><span></span>` : `<b></b>`;
      el.firstChild.textContent = l.id;
      if (name) el.lastChild.textContent = name;
      labels.push({ el, x: X(l.x), z: Z(l.z), y: y + 0.2, prio: name ? 2 : 1 });
    }
    for (const s of f.stairs || []) {
      const el = document.createElement('div');
      el.className = 'room stair';
      el.textContent = s.t === 'UP' ? '계단 ▲' : s.t === 'DN' ? '계단 ▼' : '계단';
      labels.push({ el, x: X(s.x), z: Z(s.z), y: y + 0.2, prio: 3 });
    }
    return { id: f.id, y, obj, labels };
  }

  function renderBar() {
    ui.innerHTML = `<span class="fb-name"></span>` +
      cur.floors.map((f, i) => `<button data-i="${i}" class="${i === cur.idx ? 'on' : ''}">${f.id}</button>`).join('') +
      `<button class="fb-exit" aria-label="실내 보기 끝내기">✕</button>`;
    ui.firstChild.textContent = cur.item.name;
  }
  ui.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !cur) return;
    if (b.classList.contains('fb-exit')) { close(); onExit?.(); return; }
    setFloor(+b.dataset.i);
  });

  // 지하층을 볼 때는 땅에 묻히지 않도록 그 층이 지면에 오게 전체를 들어 올림
  const lift = i => Math.max(0, -cur.floors[i].y);
  const levelY = i => cur.floors[i].y + lift(i);
  function setFloor(i) {
    const prev = cur.ready ? levelY(cur.idx) : levelY(i);
    cur.idx = i;
    group.position.y = lift(i);
    if (cur.ready) onFloor?.(levelY(i) - prev);
    cur.floors.forEach((f, k) => {
      f.obj.visible = k <= i;                       // 위층은 걷어 내고
      f.obj.traverse(o => {                         // 아래층은 흐리게
        if (!o.material) return;
        for (const m of [].concat(o.material)) { m.transparent = k < i; m.opacity = k < i ? 0.28 : 1; m.depthWrite = k >= i; }
      });
      for (const l of f.labels) {
        if (k === i) { if (!l.el.isConnected) layer.appendChild(l.el); }
        else l.el.remove();
      }
    });
    renderBar();
  }

  async function open(item, { onLoading } = {}) {
    const my = ++token;
    close(true);
    onLoading?.(true);
    let data;
    try { data = await loadIndoor(item.cuk.id); }
    finally { if (my === token) onLoading?.(false); }
    if (my !== token) return null;
    // 지면 = 1층 바닥. 1층 도면이 없는 건물(일부 층만 있는 경우)은 층 번호로 1층 높이를 거꾸로 셈
    const f1 = data.floors.find(f => f.id === '1F');
    const y0 = f1 ? f1.y : (() => {
      const f = data.floors[0], m = /^(B?)(\d+)F?$/.exec(f.id);
      if (!m) return f.y;
      return m[1] ? f.y + +m[2] * 3.6 : f.y - (+m[2] - 1) * 3.6;
    })();
    const floors = data.floors.map(f => buildFloor(f, f.y - y0));
    for (const f of floors) group.add(f.obj);
    group.visible = true;
    item.mesh.visible = false;
    // 외벽 윤곽은 유리처럼 아주 옅게
    const ghost = new THREE.Mesh(item.mesh.geometry, new THREE.MeshBasicMaterial({ color: 0x8a96a8, transparent: true, opacity: 0.07, depthWrite: false }));
    group.add(ghost);
    cur = { item, data, floors, ghost, idx: Math.max(0, floors.findIndex(f => f.id === '1F')) };
    ui.classList.remove('hidden');
    setFloor(cur.idx);
    cur.ready = true;
    return cur;
  }

  function close(silent) {
    if (!cur) { if (silent !== true) token++; return; }
    group.position.y = 0;
    if (silent !== true) token++;
    cur.item.mesh.visible = true;
    for (const f of cur.floors) {
      for (const l of f.labels) l.el.remove();
      f.obj.traverse(o => { o.geometry?.dispose(); for (const m of [].concat(o.material || [])) m.dispose(); });
      group.remove(f.obj);
    }
    cur.ghost.material.dispose();
    group.remove(cur.ghost);
    group.visible = false;
    ui.classList.add('hidden');
    cur = null;
  }

  // 방 이름 라벨: 현재 층만, 겹치면 우선순위 낮은 것부터 숨김
  function update() {
    if (!cur) return;
    const W = container.clientWidth, H = container.clientHeight;
    const f = cur.floors[cur.idx];
    const gy = group.position.y;
    const dist = camera.position.distanceTo(tmp.set(cur.item.x, f.y + gy, cur.item.z));
    const boxes = [];
    const list = f.labels.slice().sort((a, b) => b.prio - a.prio);
    for (const l of list) {
      tmp.set(l.x, l.y + gy, l.z).project(camera);
      const x = (tmp.x * .5 + .5) * W, y = (-tmp.y * .5 + .5) * H;
      let show = tmp.z < 1 && x > -40 && x < W + 40 && y > -20 && y < H + 20 && (l.prio > 1 || dist < 260);
      if (show) {
        const w = (l.w ??= l.el.offsetWidth || 40), h = (l.h ??= l.el.offsetHeight || 16);
        const r = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
        if (boxes.some(b => r[0] < b[2] && b[0] < r[2] && r[1] < b[3] && b[1] < r[3])) show = false;
        else boxes.push(r);
        if (show) l.el.style.transform = `translate(${(x - w / 2).toFixed(1)}px, ${(y - h / 2).toFixed(1)}px)`;
      }
      if (l.shown !== show) { l.el.style.visibility = show ? '' : 'hidden'; l.shown = show; }
    }
  }

  return {
    open, close: () => close(), update, setFloor,
    get active() { return cur; },
    levelY: () => (cur ? levelY(cur.idx) : 0),
    prefetch: () => getBridge(),
  };
}
