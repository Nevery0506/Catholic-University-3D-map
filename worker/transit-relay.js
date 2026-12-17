// 교통 실시간 중계 서버 (Cloudflare Worker)
//
// 브라우저 → 이 서버 → 공공 API. 이렇게 하는 이유:
//  1) API 키를 브라우저 코드(누구나 볼 수 있음)에 넣지 않기 위해
//  2) 서울 지하철 API는 http 전용이라 https 사이트(GitHub Pages)에서 바로 못 부름
//  3) 응답을 잠깐(기본 20~30초) 저장해 두고 여러 사람이 나눠 써서 호출 횟수(일일 한도) 절약
//
// 비밀값 (wrangler secret put 으로 등록, 코드·저장소에 넣지 않음)
//   GG_BUS_KEY        공공데이터포털 인증키 (Encoding·Decoding 어느 쪽이든 됨) — 경기도 버스위치정보·버스노선 조회 활용신청 필요
//   SEOUL_SUBWAY_KEY  서울 열린데이터광장 "실시간 지하철" 인증키
// 설정 (wrangler.toml [vars])
//   ALLOWED_ORIGIN    허용할 사이트 주소, 쉼표로 여러 개 (예: https://nevery0506.github.io)
//   BUS_TTL / SUBWAY_TTL  저장 시간(초). 일일 호출 한도에 맞춰 조절
//   BUS_ROUTE_IDS     (선택) {"51":"2xxxxxxxx", ...} — 노선 ID 를 알면 노선 검색 호출을 건너뜀
//   SUBWAY_MODE       auto(기본) | position | arrival
//
// 주의: 공공 API 응답 형식(필드 이름)은 문서로 끝까지 확인하지 못했습니다.
//       배포 후 /bus, /subway 의 debug 항목과 실제 응답을 보고 맞춰야 할 수 있습니다.

const BUS_ROUTES = ['51', '51-1', '51-2', '20'];
// 경기도 노선 ID (2026-12 실제 조회 결과). 매번 검색하지 않아 호출 수·실패 위험이 줄어듦. BUS_ROUTE_IDS 로 덮어쓸 수 있음
const DEFAULT_ROUTE_IDS = { '51': '241281001', '51-1': '241281002', '51-2': '241281003', '20': '210000062' };
const STALE_MS = 120000;   // 한 노선 조회가 실패하면 마지막 성공 결과를 이 시간까지 대신 씀
const BUS_REGION = '부천';
// 지도 주변 1호선 역 (이 역들 근처 열차만 돌려줌)
const RAIL_STATIONS = ['오류동', '온수', '역곡', '소사', '부천', '중동'];
const ARRIVAL_STATIONS = ['역곡', '소사'];

const GG = 'https://apis.data.go.kr/6410000';
const SEOUL = 'http://swopenapi.seoul.go.kr/api/subway';

/* ───────── 공통 ───────── */
const memo = new Map();
const lastGood = new Map();   // 노선별 마지막 성공 결과   // key → { t, ttl, value | promise }
async function cached(key, ttlSec, fn) {
  const hit = memo.get(key);
  const now = Date.now();
  if (hit && (hit.promise || now - hit.t < hit.ttl * 1000)) return hit.promise ?? hit.value;
  const promise = fn().then(
    value => { memo.set(key, { t: Date.now(), ttl: ttlSec, value }); return value; },
    err => { memo.delete(key); throw err; },
  );
  memo.set(key, { t: now, ttl: ttlSec, promise });
  return promise;
}
const arr = x => (x == null ? [] : Array.isArray(x) ? x : [x]);
const num = x => (x == null || x === '' ? null : Number(x));
const normName = s => String(s ?? '').replace(/역$/, '').trim();
// 응답 안에서 이름이 ...List 로 끝나는 첫 배열(또는 객체)을 찾음 (형식이 조금 달라도 동작하도록)
function findList(obj, name) {
  if (!obj || typeof obj !== 'object') return [];
  if (name in obj) return arr(obj[name]);
  for (const v of Object.values(obj)) {
    const r = findList(v, name);
    if (r.length) return r;
  }
  return [];
}

// 공공 API 서버가 가끔 느리거나 끊김(522 등) → 8초 제한, 실패하면 한 번 더 시도
async function getJSON(url, label, tries = 2) {
  let res, text;
  for (let i = 0; i < tries; i++) {
    try {
      res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      text = await res.text();
      if (res.ok || res.status < 500) break;
    } catch (e) {
      if (i === tries - 1) throw new Error(`${label}: ${e.name === 'TimeoutError' ? '응답 시간 초과' : e.message}`);
    }
    await new Promise(r => setTimeout(r, 600));
  }
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status} ${text.slice(0, 120)}`);
  try { return JSON.parse(text); }
  catch { throw new Error(`${label}: JSON 아님 — ${text.slice(0, 160)}`); }   // 키 오류는 XML 로 오는 경우가 많음
}

/* ───────── 경기도 버스 ───────── */
function ggURL(svc, op, params, env) {
  const q = new URLSearchParams({ ...params, format: 'json' });
  // 인증키가 이미 인코딩된 형태(%2B, %3D 등 포함)면 그대로, 아니면 인코딩해서 붙임
  const key = String(env.GG_BUS_KEY).trim();
  return `${GG}/${svc}/v2/${op}?serviceKey=${/%[0-9A-Fa-f]{2}/.test(key) ? key : encodeURIComponent(key)}&${q}`;
}
function ggCheck(j, label) {
  const h = j?.response?.msgHeader ?? j?.msgHeader;
  const code = num(h?.resultCode);
  if (code != null && code !== 0 && code !== 4) throw new Error(`${label}: ${h?.resultMessage ?? 'resultCode ' + code}`);
  return code === 4;   // 4 = 결과 없음 (운행 중인 차량 없음 등)
}

async function routeIds(env) {
  const fixed = { ...DEFAULT_ROUTE_IDS, ...(env.BUS_ROUTE_IDS ? JSON.parse(env.BUS_ROUTE_IDS) : {}) };
  const out = {};
  for (const ref of BUS_ROUTES) {
    if (fixed[ref]) { out[ref] = String(fixed[ref]); continue; }
    out[ref] = await cached(`rid:${ref}`, 86400, async () => {
      const j = await getJSON(ggURL('busrouteservice', 'getBusRouteListv2', { keyword: ref }, env), `노선 검색 ${ref}`);
      if (ggCheck(j, `노선 검색 ${ref}`)) return null;
      const list = findList(j, 'busRouteList');
      const hit = list.find(r => String(r.routeName) === ref && String(r.regionName ?? '').includes(BUS_REGION))
        ?? list.find(r => String(r.routeName) === ref);
      return hit ? String(hit.routeId) : null;
    });
  }
  return out;
}

const routeStations = (routeId, env) => cached(`st:${routeId}`, 86400, async () => {
  const j = await getJSON(ggURL('busrouteservice', 'getBusRouteStationListv2', { routeId }, env), '경유 정류소');
  if (ggCheck(j, '경유 정류소')) return [];
  return findList(j, 'busRouteStationList')
    .map(s => ({ seq: num(s.stationSeq), n: s.stationName, lat: num(s.y), lng: num(s.x), turn: s.turnYn === 'Y' }))
    .filter(s => s.seq != null)
    .sort((a, b) => a.seq - b.seq);
});

async function getBus(env) {
  if (!env.GG_BUS_KEY) return { ok: false, error: 'GG_BUS_KEY 가 설정되지 않았습니다' };
  return cached('bus', num(env.BUS_TTL) ?? 20, async () => {
    let ids;
    try { ids = await routeIds(env); } catch { ids = { ...DEFAULT_ROUTE_IDS }; }
    const buses = [], errors = [], routes = {};
    await Promise.all(BUS_ROUTES.map(async ref => {
      const routeId = ids[ref];
      routes[ref] = { routeId };
      if (!routeId) { errors.push(`${ref}: 노선 ID 를 찾지 못함 (BUS_ROUTE_IDS 로 지정 가능)`); return; }
      const pushStale = err => {
        const last = lastGood.get(ref);
        if (last && Date.now() - last.t < STALE_MS) { buses.push(...last.buses); routes[ref].stale = true; }
        else errors.push(err);
      };
      try {
        const mine = [];
        const [stations, j] = await Promise.all([
          routeStations(routeId, env),
          getJSON(ggURL('buslocationservice', 'getBusLocationListv2', { routeId }, env), `버스 위치 ${ref}`),
        ]);
        if (ggCheck(j, `버스 위치 ${ref}`)) { lastGood.set(ref, { t: Date.now(), buses: [] }); return; }
        const bySeq = new Map(stations.map(s => [s.seq, s]));
        const pick = s => (s ? { n: s.n, lat: s.lat, lng: s.lng } : null);
        for (const b of findList(j, 'busLocationList')) {
          const seq = num(b.stationSeq);
          mine.push({
            ref, plate: b.plateNo ?? b.vehId ?? null, seq,
            state: num(b.stateCd),                 // 0 교차로 통과, 1 정류소 도착, 2 정류소 출발 (문서 기준, 미확인)
            cur: pick(bySeq.get(seq)), prev: pick(bySeq.get(seq - 1)), next: pick(bySeq.get(seq + 1)),
            crowded: num(b.crowded), seats: num(b.remainSeatCnt), low: b.lowPlate === 1 || b.lowPlate === '1',
          });
        }
        buses.push(...mine);
        lastGood.set(ref, { t: Date.now(), buses: mine });
      } catch (e) { pushStale(String(e.message ?? e)); }
    }));
    return { ok: errors.length < BUS_ROUTES.length, t: Date.now(), routes, buses, errors };
  });
}

/* ───────── 서울 지하철 (1호선) ───────── */
async function subwayPosition(env) {
  const j = await getJSON(`${SEOUL}/${encodeURIComponent(env.SEOUL_SUBWAY_KEY)}/json/realtimePosition/0/300/${encodeURIComponent('1호선')}`, '열차 위치');
  const err = j.errorMessage ?? j.RESULT;
  if (err?.code && err.code !== 'INFO-000' && err.code !== 'INFO-200') throw new Error(`열차 위치: ${err.code} ${err.message ?? ''}`);
  return findList(j, 'realtimePositionList')
    .filter(t => RAIL_STATIONS.includes(normName(t.statnNm)))
    .map(t => ({
      no: String(t.trainNo), st: normName(t.statnNm),
      status: String(t.trainSttus),               // 0 진입, 1 도착, 2 출발, 3 전역출발
      up: String(t.updnLine) === '0',             // 0 상행(서울 방면), 1 하행(인천 방면)
      express: ['1', '7'].includes(String(t.directAt)),
      dest: normName(t.statnTnm), recv: t.recptnDt ?? t.lastRecptnDt ?? null,
    }));
}

// 위치 API 가 막혔을 때: 역곡·소사 도착 정보로 대신 위치 추정
async function subwayArrival(env) {
  const trains = new Map();
  for (const station of ARRIVAL_STATIONS) {
    const j = await getJSON(`${SEOUL}/${encodeURIComponent(env.SEOUL_SUBWAY_KEY)}/json/realtimeStationArrival/0/40/${encodeURIComponent(station)}`, `도착 정보 ${station}`);
    const err = j.errorMessage ?? j.RESULT;
    if (err?.code && err.code !== 'INFO-000' && err.code !== 'INFO-200') throw new Error(`도착 정보: ${err.code} ${err.message ?? ''}`);
    for (const a of findList(j, 'realtimeArrivalList')) {
      if (String(a.subwayId) !== '1001') continue;
      const code = num(a.arvlCd);   // 0 진입 1 도착 2 출발 3 전역출발 4 전역진입 5 전역도착 99 운행중
      let st = station, status = code;
      if (code === 4 || code === 5 || code === 99) {
        st = normName(a.arvlMsg3);
        status = code === 4 ? 0 : code === 5 ? 1 : 2;
      }
      if (!RAIL_STATIONS.includes(st) || status > 3) continue;
      const kind = String(a.btrainSttus ?? '');
      const t = {
        no: String(a.btrainNo), st, status: String(status),
        up: String(a.updnLine).includes('상행') || String(a.updnLine) === '0',
        express: kind.includes('급행') || kind.includes('특급'),
        dest: normName(a.bstatnNm), recv: a.recptnDt ?? null, approx: true,
      };
      // 같은 열차가 두 역에 다 나오면 이 역 기준(코드 0~3) 정보를 우선
      if (!trains.has(t.no) || (code <= 3 && st === station)) trains.set(t.no, t);
    }
  }
  return [...trains.values()];
}

async function getSubway(env) {
  if (!env.SEOUL_SUBWAY_KEY) return { ok: false, error: 'SEOUL_SUBWAY_KEY 가 설정되지 않았습니다' };
  return cached('subway', num(env.SUBWAY_TTL) ?? 90, async () => {
    const mode = env.SUBWAY_MODE ?? 'auto';
    const errors = [];
    if (mode !== 'arrival') {
      try { return { ok: true, t: Date.now(), source: 'position', trains: await subwayPosition(env), errors }; }
      catch (e) { errors.push(String(e.message ?? e)); if (mode === 'position') return { ok: false, t: Date.now(), trains: [], errors }; }
    }
    try { return { ok: true, t: Date.now(), source: 'arrival', trains: await subwayArrival(env), errors }; }
    catch (e) { errors.push(String(e.message ?? e)); return { ok: false, t: Date.now(), trains: [], errors }; }
  });
}

/* ───────── HTTP ───────── */
function cors(req, env) {
  const allowed = String(env.ALLOWED_ORIGIN ?? '*').split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.headers.get('origin');
  const ok = allowed.includes('*') ? '*' : origin && allowed.includes(origin) ? origin : allowed[0];
  return { 'access-control-allow-origin': ok, 'access-control-allow-methods': 'GET, OPTIONS', vary: 'origin' };
}
const json = (body, headers, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
});

export default {
  async fetch(req, env) {
    const h = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (req.method !== 'GET') return json({ error: 'GET only' }, h, 405);
    const { pathname } = new URL(req.url);
    try {
      if (pathname === '/bus') return json(await getBus(env), h);
      if (pathname === '/subway') return json(await getSubway(env), h);
      if (pathname === '/' || pathname === '/health')
        return json({ ok: true, bus: !!env.GG_BUS_KEY, subway: !!env.SEOUL_SUBWAY_KEY }, h);
      return json({ error: 'not found' }, h, 404);
    } catch (e) {
      return json({ ok: false, error: String(e.message ?? e) }, h, 502);
    }
  },
};
