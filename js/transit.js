// 교통 탭: 버스·전철 노선 표시 + 3D 차량 운행
// 중계 서버 주소(js/transit-config.js)가 없으면 "시뮬레이션"(배차 간격·속도로 계산한 가상 위치),
// 있으면 실시간 위치(js/transit-live.js). 실시간 연결이 실패한 종류는 시뮬레이션으로 대신 표시.
import * as THREE from 'three';
import { createLive } from './transit-live.js';
import { TRANSIT_RELAY_URL } from './transit-config.js';

// 노선별 표시·운행 설정. headway: 배차 간격(초), vmax: 최고 속도(m/s), dwell: 정차 시간(초)
export const LINES = {
  '51':   { label: '51',   type: '마을버스', color: '#33a23d', kind: 'bus', headway: 9 * 60,  vmax: 8.5, accel: 1.0, dwell: 15 },
  '51-1': { label: '51-1', type: '마을버스', color: '#86b817', kind: 'bus', headway: 14 * 60, vmax: 8.5, accel: 1.0, dwell: 15 },
  '51-2': { label: '51-2', type: '마을버스', color: '#0c9c8b', kind: 'bus', headway: 18 * 60, vmax: 8.5, accel: 1.0, dwell: 15 },
  '20':   { label: '20',   type: '일반버스', color: '#2f80ed', kind: 'bus', headway: 12 * 60, vmax: 10,  accel: 1.0, dwell: 18 },
  local:  { label: '1호선', type: '완행',   color: '#0052a4', kind: 'rail', headway: 6 * 60,  vmax: 22,  accel: 0.8, dwell: 30, cars: 10 },
  express:{ label: '1호선', type: '급행',   color: '#e0262b', kind: 'rail', headway: 12 * 60, vmax: 26,  accel: 0.8, dwell: 35, cars: 10 },
};
const WIDTHS = { bus: [2.2, 7, 16], rail: [1.6, 9, 20] };   // 가까이선 차량(전동차 폭 3.1m)보다 가늘게
const bandOf = d => (d < 800 ? 0 : d < 2000 ? 1 : 2);
const ORDER = ['51', '51-1', '51-2', '20', 'local', 'express'];
const BUS_SCALE = 1.7;              // 멀리서도 보이도록 버스는 실제보다 크게
const CAR_LEN = 19.5, CAR_GAP = 1;  // 전동차 한 칸 길이
const TRAIN_LEN = 10 * (CAR_LEN + CAR_GAP);

const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
const lineKey = r => (r.kind === 'bus' ? r.ref : r.kind);
const fmtMin = s => (s < 45 ? '곧 도착' : s < 90 ? '1분' : `${Math.round(s / 60)}분`);
const approxMin = s => (s < 45 ? '' : '약 ') + fmtMin(s);

/* ───────── 경로 계산 ───────── */
function makePath(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, len: cum[cum.length - 1] };
}
// 경로상 거리 s 의 위치와 진행 방향
function pointAt(P, s, out) {
  const { pts, cum } = P;
  s = Math.max(0, Math.min(P.len, s));
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const a = pts[lo], b = pts[hi], L = cum[hi] - cum[lo] || 1, t = (s - cum[lo]) / L;
  out.x = a[0] + (b[0] - a[0]) * t; out.z = a[1] + (b[1] - a[1]) * t;
  out.dx = (b[0] - a[0]) / L; out.dz = (b[1] - a[1]) / L;
  return out;
}

// 점 (x,z) 를 경로에 투영: 경로상 거리 d, 떨어진 거리 off
function project(P, x, z) {
  let best = { d: 0, off: Infinity };
  for (let i = 1; i < P.pts.length; i++) {
    const [ax, az] = P.pts[i - 1], [bx, bz] = P.pts[i];
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
    const off = Math.hypot(x - ax - t * dx, z - az - t * dz);
    if (off < best.off) best = { d: P.cum[i - 1] + t * Math.sqrt(L2), off };
  }
  return best;
}

// 정류장마다 가감속·정차하며 달리는 운행 곡선 (0.5초 간격 표본)
function buildProfile(len, stopDs, { vmax, accel, dwell }, startMoving) {
  const DT = 0.5, S = [], stopTimes = [];
  let s = 0, v = startMoving ? vmax : 0, t = 0, k = 0, wait = 0;
  const stops = stopDs.filter(d => d <= len + 1);
  if (!startMoving && stops.length && stops[0] < 1) { stopTimes[0] = 0; wait = dwell * 0.6; k = 1; }
  while (s < len && t < 7200) {
    S.push(s);
    t += DT;
    if (wait > 0) { wait -= DT; continue; }
    const next = k < stops.length ? stops[k] : Infinity;
    const brake = (v * v) / (2 * accel);
    if (next - s <= Math.max(brake, 0.6)) {
      v = Math.max(0.4, v - accel * DT);
      if (next - s <= 0.6 || s + v * DT >= next) {
        s = next; v = 0; stopTimes[k] = t; k++; wait = dwell; continue;
      }
    } else v = Math.min(vmax, v + accel * DT);
    s += v * DT;
  }
  S.push(len);
  return { S, DT, T: S.length * DT, stopTimes };
}
const sAt = (pr, t) => {
  const f = t / pr.DT, i = Math.floor(f);
  if (i >= pr.S.length - 1) return pr.S[pr.S.length - 1];
  return pr.S[i] + (pr.S[i + 1] - pr.S[i]) * (f - i);
};

/* ───────── 3D 리본 (노선선) ───────── */
function ribbonGeo(pts, width, y) {
  const v = [], idx = [];
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    const [px, pz] = pts[Math.max(0, i - 1)], [nx, nz] = pts[Math.min(pts.length - 1, i + 1)];
    let dx = nx - px, dz = nz - pz; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    v.push(x - dz * width / 2, y, z + dx * width / 2, x + dz * width / 2, y, z - dx * width / 2);
    if (i) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setIndex(idx);
  return g;
}
// 노선을 진행 방향 오른쪽(버스, 우측통행)으로 조금 밀어 양방향이 겹치지 않게
function offsetPts(pts, d) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1;
    return [p[0] - (dz / l) * d, p[1] + (dx / l) * d];
  });
}

export async function createTransit({ scene, camera, container, layer, view, extent, toXZ, onFly, onActivate }) {
  const data = await fetch('data/transit.json').then(r => r.json());
  const [[MIN_X, MIN_Z], [MAX_X, MAX_Z]] = extent;
  const inMap = (x, z, pad = 0) => x > MIN_X - pad && x < MAX_X + pad && z > MIN_Z - pad && z < MAX_Z + pad;

  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  /* 노선 준비 */
  const routes = data.routes.map(r => {
    const L = LINES[lineKey(r)];
    const isBus = r.kind === 'bus';
    const pts = isBus ? offsetPts(r.path, 2.2) : r.path;
    const P = makePath(pts);
    // 전동차는 편성 가운데가 승강장에 오도록 머리를 역 지점 + 편성 절반 만큼 앞에 세움
    const stopDs = r.stops.map(s => Math.min(P.len, isBus ? s.d : s.d + TRAIN_LEN / 2));
    // 전철은 지도 밖에서 달려 들어오므로 편성 길이만큼 더 달려 화면 밖으로 나감
    const prof = buildProfile(isBus ? P.len : P.len + TRAIN_LEN, stopDs, L, !isBus);
    const phase = hash(r.id) * L.headway;
    return { ...r, key: lineKey(r), L, P, prof, stopDs, phase, isBus };
  });
  // 실시간: ?relay=주소 로 임시 지정 가능 (테스트용), 없으면 js/transit-config.js
  const relay = new URLSearchParams(location.search).get('relay') || TRANSIT_RELAY_URL;
  const live = relay ? createLive({ base: relay, routes, toXZ, project, trainLen: TRAIN_LEN, inMap: (x, z) => inMap(x, z) }) : null;
  const liveOk = kind => live?.state[kind].status === 'ok';
  const liveWait = kind => live?.state[kind].status === 'wait';
  const groups = ORDER.map(key => ({ key, L: LINES[key], dirs: routes.filter(r => r.key === key) })).filter(g => g.dirs.length);

  /* 노선선 */
  const lineMats = {};
  for (const g of groups) {
    lineMats[g.key] = new THREE.MeshBasicMaterial({ color: g.L.color, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -10 });
    for (const r of g.dirs) {
      // 멀리서 볼수록 굵게: 확대 단계별로 3가지 굵기를 만들어 두고 바꿔 끼움
      r.mesh = new THREE.Group();
      r.bands = WIDTHS[r.isBus ? 'bus' : 'rail'].map(w => {
        const m = new THREE.Mesh(ribbonGeo(r.P.pts, w, r.isBus ? 0.6 : 0.7), lineMats[g.key]);
        m.renderOrder = 2;
        r.mesh.add(m);
        return m;
      });
      group.add(r.mesh);
    }
  }

  /* 정류장 표시 (노선 선택 시) */
  const stopGeo = new THREE.CylinderGeometry(3.2, 3.2, 1.2, 20).translate(0, 0.9, 0);
  const stopRim = new THREE.CylinderGeometry(4.2, 4.2, 1, 20).translate(0, 0.7, 0);
  const stopGroup = new THREE.Group();
  group.add(stopGroup);

  /* 차량 메시 (InstancedMesh) */
  const MAX_BUS = 120, MAX_CAR = 400;
  const busBody = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 2.9, 11).translate(0, 1.75, 0), new THREE.MeshStandardMaterial({ roughness: .55 }), MAX_BUS);
  const busGlass = new THREE.InstancedMesh(new THREE.BoxGeometry(2.56, 1.0, 10.2).translate(0, 2.25, 0.2), new THREE.MeshStandardMaterial({ color: 0x24303c, roughness: .3 }), MAX_BUS);
  const busRoof = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 0.25, 9.6).translate(0, 3.3, 0), new THREE.MeshStandardMaterial({ roughness: .8 }), MAX_BUS);
  const carBody = new THREE.InstancedMesh(new THREE.BoxGeometry(3.1, 3.4, CAR_LEN).translate(0, 2.1, 0), new THREE.MeshStandardMaterial({ roughness: .45, metalness: .1 }), MAX_CAR);
  const carGlass = new THREE.InstancedMesh(new THREE.BoxGeometry(3.16, 0.95, CAR_LEN - 2).translate(0, 2.75, 0), new THREE.MeshStandardMaterial({ color: 0x1f2a36, roughness: .25 }), MAX_CAR);
  const carRoof = new THREE.InstancedMesh(new THREE.BoxGeometry(2.7, 0.3, CAR_LEN - 1).translate(0, 3.95, 0), new THREE.MeshStandardMaterial({ roughness: .6 }), MAX_CAR);
  for (const m of [busBody, busGlass, busRoof, carBody, carGlass, carRoof]) {
    m.castShadow = true; m.count = 0; m.frustumCulled = false;
    group.add(m);
  }
  for (const m of [busBody, busRoof, carBody, carRoof]) m.setColorAt(0, new THREE.Color());
  const roofCol = new THREE.Color(), WHITE = new THREE.Color(0xffffff);

  /* 차량 라벨 */
  const vehLayer = document.createElement('div');
  vehLayer.className = 'veh-layer hidden';
  layer.appendChild(vehLayer);
  const stopLayer = document.createElement('div');
  stopLayer.className = 'veh-layer hidden';
  layer.appendChild(stopLayer);
  const labelPool = new Map();   // vehicle id → element

  /* 상태 */
  let active = false;
  const hiddenLines = new Set();
  let focusLine = null, focusDir = 0, followId = null;
  let vehicles = [];             // 이번 프레임의 차량 목록
  const instOwner = { bus: [], car: [] };

  // 현재 시각(초). 시뮬레이션은 실제 시계를 따라감 → 새로고침해도 같은 위치
  const clock = () => Date.now() / 1000;

  function tripsOf(r, now) {
    const { headway } = r.L, T = r.prof.T, out = [];
    const nMax = Math.floor((now - r.phase) / headway);
    for (let n = nMax; n > nMax - Math.ceil(T / headway) - 1; n--) {
      const age = now - (n * headway + r.phase);
      if (age < 0 || age > T) continue;
      out.push({ n, age });
    }
    return out;
  }

  const tmp = {}, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();

  // 이번 프레임 차량 목록: 종류(버스/열차)별로 실시간이 되면 실시간, 아니면 시뮬레이션
  let lastMs = performance.now();
  function collect() {
    const nowMs = performance.now(), dt = Math.min(0.5, (nowMs - lastMs) / 1000);
    lastMs = nowMs;
    const now = clock(), out = [];
    const liveList = live ? live.vehicles(nowMs, dt) : [];
    for (const kind of ['bus', 'rail']) {
      if (liveOk(kind)) { for (const t of liveList) if (t.kind === kind) out.push({ id: t.id, r: t.r, s: t.s, live: t }); continue; }
      if (liveWait(kind)) continue;   // 첫 응답 기다리는 중
      for (const r of routes) if (r.isBus === (kind === 'bus'))
        for (const { n, age } of tripsOf(r, now)) out.push({ id: `${r.id}:${n}`, r, n, age, s: sAt(r.prof, age) });
    }
    return out;
  }

  function simulate() {
    vehicles = [];
    let nb = 0, nc = 0;
    instOwner.bus.length = 0; instOwner.car.length = 0;
    for (const v of collect()) {
      const { r, s } = v;
      const hidden = hiddenLines.has(r.key);
      {
        // 다음 정류장
        const k = r.stopDs.findIndex(d => d > s + 0.5);
        const near = r.stopDs.some(d => Math.abs(d - s) < (v.live ? 3 : 0.8));
        v.atStop = near && (!v.live || v.live.speed === 0 || v.live.meta.state === 1 || v.live.meta.status === '1');
        v.next = k < 0 ? null : r.stops[k];
        pointAt(r.P, Math.min(s, r.P.len), tmp);
        v.x = tmp.x; v.z = tmp.z;
        if (r.isBus) {
          if (!hidden && nb < MAX_BUS) {
            q.setFromAxisAngle(up, Math.atan2(tmp.dx, tmp.dz));
            m4.compose(pos.set(tmp.x, 0, tmp.z), q, sc.setScalar(BUS_SCALE));
            busBody.setMatrixAt(nb, m4); busGlass.setMatrixAt(nb, m4); busRoof.setMatrixAt(nb, m4);
            busBody.setColorAt(nb, col.set(r.L.color));
            busRoof.setColorAt(nb, roofCol.copy(col).lerp(WHITE, 0.55));
            instOwner.bus[nb++] = v;
          }
        } else {
          // 머리 s 에서 뒤로 10칸. 지도 밖 칸은 그리지 않음
          let any = false;
          for (let c = 0; c < r.L.cars; c++) {
            const sc0 = s - c * (CAR_LEN + CAR_GAP) - CAR_LEN / 2;
            if (sc0 < 0 || sc0 > r.P.len || hidden || nc >= MAX_CAR) continue;
            pointAt(r.P, sc0, tmp);
            if (!inMap(tmp.x, tmp.z, 150)) continue;
            q.setFromAxisAngle(up, Math.atan2(tmp.dx, tmp.dz));
            m4.compose(pos.set(tmp.x, 0.3, tmp.z), q, sc.setScalar(1));
            carBody.setMatrixAt(nc, m4); carGlass.setMatrixAt(nc, m4); carRoof.setMatrixAt(nc, m4);
            carBody.setColorAt(nc, col.set(r.L.color));
            carRoof.setColorAt(nc, roofCol.copy(col).lerp(WHITE, 0.06));
            instOwner.car[nc++] = v;
            if (!any) { v.x = tmp.x; v.z = tmp.z; any = true; }   // 라벨은 첫 칸 위
          }
          if (!any) continue;
        }
        if (!inMap(v.x, v.z, 60)) continue;
        vehicles.push(v);
      }
    }
    busBody.count = busGlass.count = busRoof.count = nb;
    carBody.count = carGlass.count = carRoof.count = nc;
    for (const m of [busBody, busGlass, busRoof, carBody, carGlass, carRoof]) m.instanceMatrix.needsUpdate = true;
    for (const m of [busBody, busRoof, carBody, carRoof]) m.instanceColor.needsUpdate = true;
  }

  /* 라벨 갱신 */
  const pv = new THREE.Vector3();
  function vehLabel(v) {
    let el = labelPool.get(v.id);
    if (!el) {
      el = document.createElement('button');
      el.className = 'veh' + (v.r.isBus ? ' bus' : ' rail ' + v.r.kind);
      el.style.setProperty('--c', v.r.L.color);
      el.innerHTML = v.r.isBus
        ? `<b>${esc(v.r.ref)}</b>`
        : `<b>${v.r.kind === 'express' ? '급행' : '완행'}</b>${esc(v.live?.meta.dest || v.r.to)}`;
      el.title = `${v.r.L.label} ${v.r.L.type} · ${v.live?.meta.dest ? v.live.meta.dest + '행' : v.r.to + ' 방면'}${v.live ? ' (실시간)' : ' (시뮬레이션)'}`;
      if (v.live) el.classList.add('live');
      el.onclick = () => follow(v.id);
      vehLayer.appendChild(el);
      labelPool.set(v.id, el);
    }
    return el;
  }
  function updateLabels() {
    const W = container.clientWidth, H = container.clientHeight;
    const seen = new Set();
    const camDist = ctrl ? camera.position.distanceTo(ctrl.target) : 1000;
    for (const v of vehicles) {
      if (hiddenLines.has(v.r.key)) continue;
      // 노선을 고른 상태면 그 노선 차량만 이름표
      if (focusLine && v.r.key !== focusLine && v.id !== followId) continue;
      pv.set(v.x, v.r.isBus ? 7 : 6, v.z).project(camera);
      const x = (pv.x * .5 + .5) * W, y = (-pv.y * .5 + .5) * H;
      if (pv.z > 1 || x < -40 || x > W + 40 || y < -30 || y > H + 30) continue;
      const el = vehLabel(v);
      seen.add(v.id);
      el.classList.toggle('on', v.id === followId);
      el.classList.toggle('small', camDist > 2600 && v.id !== followId);
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    }
    for (const [id, el] of labelPool) if (!seen.has(id)) { el.remove(); labelPool.delete(id); }

    // 선택한 노선의 정류장 이름
    for (const el of stopLayer.children) {
      pv.set(+el.dataset.x, 2, +el.dataset.z).project(camera);
      const x = (pv.x * .5 + .5) * W, y = (-pv.y * .5 + .5) * H;
      const show = pv.z < 1 && x > -60 && x < W + 60 && y > -20 && y < H + 20;
      el.style.display = show ? '' : 'none';
      if (show) el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 6px)`;
    }
  }

  /* 노선 강조 */
  function paintLines() {
    for (const g of groups) {
      const on = !hiddenLines.has(g.key);
      const dim = focusLine && focusLine !== g.key;
      lineMats[g.key].opacity = dim ? 0.18 : 0.85;
      for (const r of g.dirs) {
        r.mesh.visible = on;
        r.mesh.scale.y = 1;
      }
    }
    stopGroup.clear();
    stopLayer.innerHTML = '';
    if (!focusLine) return;
    const g = groups.find(g => g.key === focusLine);
    const rimMat = new THREE.MeshBasicMaterial({ color: g.L.color });
    const topMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const done = new Set();
    for (const r of g.dirs) for (const s of r.stops) {
      const k = s.n;
      if (done.has(k) || !inMap(s.x, s.z)) continue;
      done.add(k);
      const rim = new THREE.Mesh(stopRim, rimMat); rim.position.set(s.x, 0, s.z);
      const top = new THREE.Mesh(stopGeo, topMat); top.position.set(s.x, 0, s.z);
      stopGroup.add(rim, top);
      const el = document.createElement('span');
      el.className = 'stop-label';
      el.textContent = r.isBus ? s.n : s.n + '역';
      el.dataset.x = s.x; el.dataset.z = s.z;
      stopLayer.appendChild(el);
    }
  }

  /* 다음 도착 (정류장 j 기준) */
  function arrivals(r, j, now, count = 2) {
    if (liveOk(r.isBus ? 'bus' : 'rail')) {
      // 실시간: 이 정류장 앞쪽에 있는 차량의 남은 거리 ÷ 평균 속도 (추정)
      const speed = r.isBus ? 5 : 14;
      return vehicles.filter(v => v.r === r && v.s < r.stopDs[j] - 0.5)
        .map(v => (r.stopDs[j] - v.s) / speed).sort((a, b) => a - b).slice(0, count);
    }
    const t = r.prof.stopTimes[j];
    if (t == null) return [];
    const out = [];
    let n = Math.ceil((now - r.phase - t) / r.L.headway);
    for (; out.length < count; n++) out.push(n * r.L.headway + r.phase + t - now);
    return out;
  }

  /* ───────── 패널 ───────── */
  // 1초마다 다시 그려도 클릭이 끊기지 않게: 내용이 바뀔 때만 교체 + 이벤트 위임
  let lastHtml = '';
  const setHtml = html => { if (html !== lastHtml) { view.innerHTML = lastHtml = html; } };
  view.addEventListener('click', e => {
    const t = e.target.closest('[data-eye],[data-follow],[data-back],[data-dir],li[data-line]');
    if (!t) return;
    if (t.dataset.eye) {
      const k = t.dataset.eye;
      hiddenLines.has(k) ? hiddenLines.delete(k) : hiddenLines.add(k);
      paintLines(); renderList();
    } else if (t.dataset.follow) follow(t.dataset.follow);
    else if (t.dataset.back === 'list') { focusLine = null; followId = null; paintLines(); renderList(); }
    else if (t.dataset.back === 'line') { followId = null; renderLine(); }
    else if (t.dataset.dir) { focusDir = +t.dataset.dir; renderLine(); }
    else if (t.dataset.line) openLine(t.dataset.line);
  });
  const hhmmss = t => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const KIND_KO = { bus: '버스', rail: '1호선' };
  // 데이터 출처 안내 (시뮬레이션 / 실시간 / 연결 실패)
  function noteHtml(kinds = ['bus', 'rail']) {
    if (!live) return '<p class="sim-note"><i></i>시뮬레이션 · 배차 간격으로 계산한 가상 위치입니다. 실제 운행 정보가 아닙니다.</p>';
    return kinds.map(k => {
      const st = live.state[k];
      if (st.status === 'ok') return `<p class="sim-note live"><i></i>${KIND_KO[k]} 실시간 · ${hhmmss(st.t)} 수신 · 정류장${k === 'rail' ? '(역)' : ''} 도착·출발 정보로 위치 추정${st.source === 'arrival' ? ' (도착 정보 기반)' : ''}</p>`;
      if (st.status === 'wait') return `<p class="sim-note wait"><i></i>${KIND_KO[k]} 실시간 정보를 불러오는 중…</p>`;
      return `<p class="sim-note err" title="${esc(st.error)}"><i></i>${KIND_KO[k]} 실시간 연결 실패 → 시뮬레이션 표시 <small>${esc(String(st.error).slice(0, 80))}</small></p>`;
    }).join('');
  }
  const isLive = r => liveOk(r.isBus ? 'bus' : 'rail');
  const running = key => vehicles.filter(v => v.r.key === key).length;
  const ends = g => {
    const d = g.dirs[0];
    if (g.L.kind === 'rail') return g.dirs.map(r => r.to).join(' ↔ ');
    return `${d.from ?? d.stops[0]?.n} ↔ ${d.to}`;
  };
  const badge = (L, small) => `<span class="rbadge${small ? ' sm' : ''}" style="--c:${L.color}">${L.kind === 'rail' ? (L.type === '급행' ? '급행' : '1') : esc(L.label)}</span>`;

  function renderList() {
    setHtml(`
      <div class="list-head"><h2>학교 주변 교통</h2><span class="count">${clockText()}</span></div>
      ${noteHtml()}
      <ul class="list routes">
        ${groups.map(g => `
          <li data-line="${g.key}" class="${hiddenLines.has(g.key) ? 'off' : ''}">
            ${badge(g.L)}
            <span class="name">${g.L.kind === 'rail' ? `1호선 <em style="color:${g.L.color}">${g.L.type}</em>` : `${esc(g.L.label)} <em>${g.L.type}</em>`}
              <span class="sub2">${esc(ends(g))}</span></span>
            <span class="run" data-run="${g.key}">${running(g.key)}대</span>
            <button class="eye" data-eye="${g.key}" title="지도에 표시/숨기기">${hiddenLines.has(g.key) ? '○' : '●'}</button>
          </li>`).join('')}
      </ul>
      <div class="legend">
        <span><i class="sw" style="background:${LINES.local.color}"></i>1호선 완행</span>
        <span><i class="sw" style="background:${LINES.express.color}"></i>1호선 급행</span>
        <span><i class="sw bus"></i>버스 (크기 확대 표시)</span>
      </div>`);
  }
  const clockText = () => new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });

  function openLine(key, dir = 0) {
    focusLine = key; focusDir = dir; followId = null;
    hiddenLines.delete(key);
    paintLines();
    renderLine();
    // 노선 전체가 보이게 이동
    const g = groups.find(g => g.key === key);
    const pts = g.dirs.flatMap(r => r.P.pts).filter(([x, z]) => inMap(x, z));
    const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    onFly(new THREE.Vector3(cx - span * 0.25, span * 0.9 + 300, cz + span * 0.95 + 250), new THREE.Vector3(cx, 0, cz));
  }

  function renderLine() {
    const g = groups.find(g => g.key === focusLine);
    const r = g.dirs[Math.min(focusDir, g.dirs.length - 1)];
    const now = clock();
    const mine = vehicles.filter(v => v.r === r);
    const rows = r.stops.map((s, j) => {
      const here = mine.filter(v => (j === 0 ? v.s < 1 : v.s > r.stopDs[j - 1] + 0.5 && v.s <= r.stopDs[j] + 0.5) || (v.atStop && Math.abs(v.s - r.stopDs[j]) < 0.8));
      const arr = arrivals(r, j, now);
      return `<li class="${here.length ? 'has' : ''}">
        <span class="node"></span>
        ${here.map(v => `<button class="vmark" data-follow="${v.id}" title="따라가기">${r.isBus ? '🚌' : '🚆'}</button>`).join('')}
        <span class="name">${esc(r.isBus ? s.n : s.n + '역')}</span>
        <span class="eta">${arr.map(a => (isLive(r) ? approxMin(a) : fmtMin(a))).join(' · ')}</span>
      </li>`;
    }).join('');
    setHtml(`
      <button class="back" data-back="list">‹ 노선 목록</button>
      <div class="line-head">${badge(g.L)}<div><h3>${g.L.kind === 'rail' ? `1호선 ${g.L.type}` : `${esc(g.L.label)}번`}</h3>
        <p class="catline">${g.L.type}${isLive(r) ? '' : ` · 배차 약 ${Math.round(g.L.headway / 60)}분 (시뮬레이션 값)`}</p></div></div>
      <div class="seg dirs">${g.dirs.map((d, i) => `<button class="${i === focusDir ? 'on' : ''}" data-dir="${i}">${esc(d.to)} 방면</button>`).join('')}</div>
      ${isLive(r) ? noteHtml([r.isBus ? 'bus' : 'rail']) + '<p class="muted">도착 시간은 남은 거리로 계산한 추정값입니다.</p>' : live ? noteHtml([r.isBus ? 'bus' : 'rail']) : '<p class="sim-note"><i></i>시뮬레이션 · 도착 시간은 가상 값입니다</p>'}
      <ol class="stops" style="--c:${g.L.color}">${rows}</ol>
      ${r.isBus && r.len < 4000 ? '' : '<p class="muted">지도 범위 밖 구간은 생략했습니다.</p>'}`);
  }

  function renderVehicle() {
    const v = vehicles.find(v => v.id === followId);
    if (!v) { followId = null; return focusLine ? renderLine() : renderList(); }
    const r = v.r, L = r.L;
    if (v.live) return renderLiveVehicle(v);
    const speed = Math.round(((sAt(r.prof, v.age + 1) - sAt(r.prof, v.age)) * 3.6));
    const j = v.next ? r.stops.indexOf(v.next) : -1;
    const eta = j >= 0 && r.prof.stopTimes[j] != null ? r.prof.stopTimes[j] - v.age : null;
    const end = r.isBus && v.s >= r.P.len - 1;
    const ci = v.atStop ? r.stopDs.findIndex(d => Math.abs(d - v.s) < 0.8) : -1;
    const cur = ci >= 0 ? r.stops[ci] : null;
    setHtml(`
      <button class="back" data-back="${focusLine ? 'line' : 'list'}">‹ ${focusLine ? '노선' : '노선 목록'}</button>
      <div class="line-head">${badge(L)}<div><h3>${r.isBus ? `${esc(r.ref)}번 ${L.type}` : `1호선 ${L.type}`}</h3>
        <p class="catline">${esc(r.to)} 방면</p></div></div>
      <p class="sim-note"><i></i>시뮬레이션 차량입니다</p>
      <div class="dist">
        <div><span>상태</span><b>${end ? '종점 도착' : v.atStop ? '정차 중' : speed > 1 ? '운행 중' : '출발 대기'}</b></div>
        <div><span>속도</span><b>${speed} km/h</b></div>
        ${cur ? `<div><span>현재 ${r.isBus ? '정류장' : '역'}</span><b>${esc(r.isBus ? cur.n : cur.n + '역')}</b></div>` : ''}
        <div><span>다음 ${r.isBus ? '정류장' : '역'}</span><b>${v.next ? esc(r.isBus ? v.next.n : v.next.n + '역') : end ? '—' : '지도 범위 밖'}${eta != null && !v.atStop ? ` · ${fmtMin(eta)}` : ''}</b></div>
        ${r.isBus ? '' : `<div><span>편성</span><b>${L.cars}량</b></div>`}
      </div>
      <p class="muted">지도에서 이 차량을 따라갑니다. 지도를 드래그하면 따라가기를 멈춥니다.</p>`);
  }

  const STATE_KO = { 0: '교차로 통과', 1: '정류소 도착', 2: '정류소 출발' };
  const TRAIN_KO = { 0: '진입', 1: '도착', 2: '출발', 3: '전역 출발' };
  const CROWD_KO = { 1: '여유', 2: '보통', 3: '혼잡', 4: '매우 혼잡' };
  function renderLiveVehicle(v) {
    const r = v.r, L = r.L, m = v.live.meta;
    const st = live.state[r.isBus ? 'bus' : 'rail'];
    const eta = v.next ? (r.stopDs[r.stops.indexOf(v.next)] - v.s) / (r.isBus ? 5 : 14) : null;
    const rows = r.isBus ? [
      ['차량 번호', m.plate ?? '—'],
      ['최근 상태', `${m.cur?.n ?? '지도 밖 정류장'} ${STATE_KO[m.state] ?? ''}`],
      ['다음 정류장', v.next ? `${v.next.n}${eta != null ? ` · ${approxMin(eta)}` : ''}` : (m.next?.n ?? '—')],
      ...(CROWD_KO[m.crowded] ? [['혼잡도', CROWD_KO[m.crowded]]] : []),
      ...(m.seats >= 0 && m.seats != null ? [['빈자리', m.seats + '석']] : []),
      ...(m.low ? [['차종', '저상버스']] : []),
    ] : [
      ['열차 번호', m.no],
      ['행선지', m.dest ? m.dest + '행' : '—'],
      ['최근 상태', `${m.st}역 ${TRAIN_KO[m.status] ?? ''}`],
      ['다음 역', v.next ? `${v.next.n}역${eta != null && !v.atStop ? ` · ${approxMin(eta)}` : ''}` : '지도 범위 밖'],
      ['편성', L.cars + '량'],
    ];
    setHtml(`
      <button class="back" data-back="${focusLine ? 'line' : 'list'}">‹ ${focusLine ? '노선' : '노선 목록'}</button>
      <div class="line-head">${badge(L)}<div><h3>${r.isBus ? `${esc(r.ref)}번 ${L.type}` : `1호선 ${L.type}`}</h3>
        <p class="catline">${esc(r.to)} 방면</p></div></div>
      <p class="sim-note live"><i></i>실시간 · ${hhmmss(st.t)} 수신</p>
      <div class="dist">${rows.map(([k, val]) => `<div><span>${k}</span><b>${esc(val)}</b></div>`).join('')}</div>
      <p class="muted">공공 API 는 정류장(역) 도착·출발만 알려 주므로, 그 사이 위치는 추정입니다. 지도를 드래그하면 따라가기를 멈춥니다.</p>`);
  }

  function follow(id) {
    followId = id;
    const v = vehicles.find(v => v.id === id);
    if (!v) return;
    onActivate?.();
    renderVehicle();
    onFly(new THREE.Vector3(v.x - 120, 230, v.z + 260), new THREE.Vector3(v.x, 0, v.z), 700);
  }

  /* 3D 클릭 */
  function pick(raycaster) {
    if (!active) return null;
    let best = null;
    for (const [mesh, owners] of [[busBody, instOwner.bus], [carBody, instOwner.car]]) {
      const hit = raycaster.intersectObject(mesh, false)[0];
      if (hit && (!best || hit.distance < best.distance)) best = { distance: hit.distance, v: owners[hit.instanceId] };
    }
    return best?.v ?? null;
  }

  /* 매 프레임 */
  let lastPanel = 0, ctrl = null;
  let band = -1;
  function update(nowMs, controls, flying) {
    ctrl = controls;
    if (!active) return;
    const b = bandOf(camera.position.distanceTo(controls.target));
    if (b !== band) { band = b; for (const r of routes) r.bands.forEach((m, i) => (m.visible = i === b)); }
    simulate();
    updateLabels();
    if (followId) {
      const v = vehicles.find(v => v.id === followId);
      if (v && controls && !flying) {
        // 카메라도 같이 이동
        const dx = v.x - controls.target.x, dz = v.z - controls.target.z;
        controls.target.x += dx; controls.target.z += dz;
        camera.position.x += dx; camera.position.z += dz;
      }
    }
    if (nowMs - lastPanel > 1000) {
      lastPanel = nowMs;
      if (followId) renderVehicle();
      else if (focusLine) renderLine();
      else renderList();
    }
  }

  function setActive(on) {
    active = on;
    group.visible = on;
    vehLayer.classList.toggle('hidden', !on);
    stopLayer.classList.toggle('hidden', !on);
    if (on) { live?.start(); focusLine = null; followId = null; paintLines(); simulate(); renderList(); }
    else { live?.stop(); followId = null; for (const el of labelPool.values()) el.remove(); labelPool.clear(); }
  }
  const stopFollow = () => { if (followId) { followId = null; focusLine ? renderLine() : renderList(); } };

  paintLines();
  return { setActive, update, pick, follow, stopFollow, get following() { return followId; } };
}
