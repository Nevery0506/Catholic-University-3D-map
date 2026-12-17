// 교통 실시간 어댑터: 중계 서버(worker/transit-relay.js)의 응답을 지도 노선 위 위치로 바꿈
// 공공 API 는 "어느 정류장/역에 도착·출발했는지"만 알려 주므로,
// 그 사이는 마지막 상태에서 일정 속도로 다음 정류장 직전까지 움직이는 것으로 추정합니다.

// 1호선 역 좌표 (역곡·소사는 data/transit.json 의 정류장 좌표를 씀, 나머지는 대략값)
const RAIL_COORDS = { 오류동: [37.4945, 126.8452], 온수: [37.4923, 126.8233], 부천: [37.4843, 126.7827], 중동: [37.4868, 126.7642] };
const POLL_MS = 15000;
const SPEED = { bus: 5, rail: 14 };          // 추정 이동 속도(m/s, 정차 포함 평균)

export function createLive({ base, routes, toXZ, project, trainLen, inMap }) {
  base = base.replace(/\/+$/, '');
  const state = {
    bus: { status: 'wait', t: 0, error: null, count: 0 },
    rail: { status: 'wait', t: 0, error: null, count: 0, source: null },
  };
  const tracks = new Map();   // id → { r, s, target, cap, at, kind, meta }
  let timer = null, running = false;

  /* 1호선: 방향별 노선에서 각 역의 위치(경로상 거리) */
  const railDirs = routes.filter(r => !r.isBus).map(r => {
    const st = {};
    for (const s of r.stops) st[s.n] = { d: s.d, stops: true };
    for (const [n, [lat, lng]] of Object.entries(RAIL_COORDS)) {
      if (st[n]) continue;
      const [x, z] = toXZ(lat, lng);
      st[n] = { d: project(r.P, x, z).d, stops: true };
    }
    // 급행은 지도 안 역 중 relation 에 정차역으로 없는 역(예: 소사)은 통과
    for (const n of ['역곡', '소사']) if (!r.stops.some(s => s.n === n)) {
      const other = routes.find(o => !o.isBus && o.stops.some(s => s.n === n));
      const s = other?.stops.find(s => s.n === n);
      if (s) st[n] = { d: project(r.P, s.x, s.z).d, stops: false };
    }
    const up = r.to === '소요산' || r.to === '용산';   // 상행 = 서울 방면
    return { r, st, up, express: r.kind === 'express' };
  });
  const stopPos = (d, len) => Math.min(len + trainLen, d + trainLen / 2);   // 편성 가운데가 승강장에

  function placeTrain(t, now) {
    const dir = railDirs.find(d => d.up === t.up && d.express === t.express) ?? railDirs.find(d => d.up === t.up && !d.express);
    if (!dir) return;
    const here = dir.st[t.st];
    if (!here) return;
    const len = dir.r.P.len;
    // 진행 방향으로 정렬한 역 목록
    const order = Object.entries(dir.st).map(([n, v]) => ({ n, ...v })).sort((a, b) => a.d - b.d);
    const i = order.findIndex(o => o.n === t.st);
    const prev = order[i - 1], nextStop = order.slice(i + 1).find(o => o.stops);
    const P = stopPos(here.d, len);
    let target, cap;
    switch (t.status) {
      case '0': target = P - 250; cap = here.stops ? P : stopPos(nextStop?.d ?? len + trainLen, len); break;   // 진입
      case '1': target = P; cap = here.stops ? P : stopPos(nextStop?.d ?? len + trainLen, len); break;         // 도착
      case '2': target = P + 30; cap = stopPos(nextStop?.d ?? len + trainLen, len); break;                     // 출발
      default:  target = prev ? stopPos(prev.d, len) + 150 : P - 900; cap = here.stops ? P : stopPos(nextStop?.d ?? len + trainLen, len); // 전역 출발
    }
    track(`rail:${t.no}`, dir.r, target, Math.max(target, cap), 'rail', t, now);
  }

  /* 버스: 정류장 좌표를 노선에 투영해 방향과 위치를 정함 */
  function placeBus(b, now) {
    const cands = routes.filter(r => r.isBus && r.ref === b.ref);
    let best = null;
    const proj = (r, p) => {
      if (!p || p.lat == null) return null;
      const [x, z] = toXZ(p.lat, p.lng);
      const q = project(r.P, x, z);
      return q.off < 45 ? q : null;
    };
    for (const r of cands) {
      const cur = proj(r, b.cur), next = proj(r, b.next), prev = proj(r, b.prev);
      if (!cur && !next) continue;
      // 앞뒤 정류장으로 방향 판단: 다음 정류장이 이 방향 노선 위, 더 앞에 있어야 함 (기점·종점이 같은 정류장일 때 중요)
      // 지도 안에 있는 이웃 정류장이 이 노선에 없거나 순서가 반대면 감점. 다음 정류장 쪽을 더 무겁게
      const bad = (p, q, ahead) => p && p.lat != null && inMap(...toXZ(p.lat, p.lng)) && !(q && cur && (ahead ? q.d > cur.d : q.d < cur.d));
      const score = (cur ? 0 : 50) + (bad(b.next, next, true) ? 40 : 0) + (bad(b.prev, prev, false) ? 15 : 0) + (cur?.off ?? next?.off ?? 99) / 10;
      if (!best || score < best.score) best = { r, cur, next, score };
    }
    if (!best || best.score >= 90) return;
    const { r, cur, next } = best;
    let target, cap;
    if (cur) {
      const span = next ? next.d - cur.d : 200;
      target = b.state === 1 ? cur.d : b.state === 2 ? cur.d + 12 : cur.d + span * 0.4;
      cap = b.state === 1 ? cur.d : next ? next.d - 6 : r.P.len;   // 도착 상태면 출발 정보가 올 때까지 정류장에 정차
    } else { target = next.d - 150; cap = next.d - 6; }   // 지도 밖에서 들어오는 중
    track(`bus:${b.plate ?? b.ref + b.seq}`, r, target, Math.max(target, cap), 'bus', b, now);
  }

  function track(id, r, target, cap, kind, meta, now) {
    const old = tracks.get(id);
    if (old && old.r === r) {
      // 상태가 그대로면(같은 정류장·같은 도착/출발) 추정 이동을 이어감 — 시계를 다시 맞추면 뒤로 튐
      if (Math.abs(old.target - target) < 1 && Math.abs(old.cap - cap) < 1) { Object.assign(old, { meta, seen: now }); return; }
      // 새 정보가 추정 위치보다 약간 뒤면 뒤로 돌리지 않고 그 자리에서 기다리게 함
      tracks.set(id, { id, r, s: old.s, target, cap, at: now, kind, meta, seen: now });
      return;
    }
    tracks.set(id, { id, r, s: target, target, cap, at: now, kind, meta, seen: now });
  }

  async function poll(path, key, place) {
    const st = state[key];
    try {
      const res = await fetch(base + path, { cache: 'no-store' });
      const j = await res.json();
      if (!res.ok || j.ok === false) throw new Error(j.error ?? j.errors?.join(' / ') ?? `HTTP ${res.status}`);
      // 중계 서버가 저장해 둔 같은 응답이면 다시 적용하지 않음
      if (j.t && j.t === st.t && st.status === 'ok') return;
      const now = performance.now();
      const list = key === 'bus' ? j.buses : j.trains;
      for (const item of list ?? []) place(item, now);
      // 이번 응답에 없는 차량은 제거
      for (const [id, tr] of tracks) if (tr.kind === key && tr.seen !== now) tracks.delete(id);
      Object.assign(st, { status: 'ok', okAt: Date.now(), t: j.t ?? Date.now(), error: j.errors?.length ? j.errors.join(' / ') : null, count: list?.length ?? 0, source: j.source ?? null });
    } catch (e) {
      // 잠깐 끊긴 경우(1분 이내)는 마지막 위치로 계속 표시 — 시뮬레이션으로 바로 바꾸면 화면이 튐
      if (st.status === 'ok' && Date.now() - st.okAt < 60000) { st.error = String(e.message ?? e); return; }
      Object.assign(st, { status: 'error', error: String(e.message ?? e) });
      for (const [id, tr] of tracks) if (tr.kind === key) tracks.delete(id);
    }
  }

  async function tick() {
    await Promise.all([poll('/bus', 'bus', placeBus), poll('/subway', 'rail', placeTrain)]);
    if (running) timer = setTimeout(tick, POLL_MS);
  }

  return {
    state,
    start() { if (!running) { running = true; tick(); } },
    stop() { running = false; clearTimeout(timer); },
    // 매 프레임: 추정 위치를 부드럽게 갱신해 차량 목록으로 돌려줌
    vehicles(nowMs, dt) {
      const out = [];
      for (const tr of tracks.values()) {
        const desired = Math.min(tr.cap, tr.target + SPEED[tr.kind] * (nowMs - tr.at) / 1000);
        const gap = desired - tr.s;
        let moved = 0;
        if (Math.abs(gap) > 300) tr.s = desired;                        // 크게 어긋나면 바로 맞춤
        else if (gap > 0) { moved = Math.min(gap, Math.max(gap * dt * 1.5, SPEED[tr.kind] * dt)); tr.s += moved; }
        // gap < 0: 추정이 앞서 나간 경우 → 뒤로 가지 않고 실제 정보가 따라올 때까지 정지
        tr.speed = moved > 0 ? SPEED[tr.kind] : 0;
        out.push(tr);
      }
      return out;
    },
  };
}
