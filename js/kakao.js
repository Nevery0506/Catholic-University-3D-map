// 카카오 로컬 API(카테고리 검색)로 지도 범위의 가게를 실시간으로 불러옵니다.
//
// - Kakao Maps JavaScript SDK의 services.Places 를 사용합니다 (JavaScript 키, 도메인 제한).
// - 카카오 운영정책상 응답을 서버/파일에 저장하거나 캐싱하지 않고, 페이지를 열 때마다 새로 조회합니다.
// - 카테고리 검색은 한 번에 최대 45건(15건 × 3페이지)만 주므로,
//   결과가 45건을 넘는 영역은 4등분해 다시 검색합니다(쿼드트리).

const MAX_PER_QUERY = 45;
const PAGE_SIZE = 15;
const MAX_DEPTH = 7;

export const KAKAO_CATEGORIES = {
  FD6: '음식점',
  CE7: '카페',
  CS2: '편의점',
};

function loadSdk(key) {
  if (window.kakao?.maps?.services) return Promise.resolve(window.kakao);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&libraries=services&autoload=false`;
    s.onload = () => {
      if (!window.kakao?.maps) return reject(new Error('카카오 SDK 응답이 올바르지 않습니다 (키·도메인 등록 확인)'));
      window.kakao.maps.load(() => resolve(window.kakao));
    };
    s.onerror = () => reject(new Error('카카오 SDK를 불러오지 못했습니다 (키 또는 도메인 등록 확인)'));
    document.head.appendChild(s);
  });
}

// 간단한 동시 실행 제한
function limiter(n) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= n || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => { active--; next(); });
  };
  return fn => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}

/**
 * @param {object} o
 * @param {string} o.key           카카오 JavaScript 키
 * @param {number[]} o.bbox        [남, 서, 북, 동] (위경도)
 * @param {string[]} o.categories  예: ['FD6', 'CE7', 'CS2']
 * @param {(places: object[]) => void} o.onBatch  새로 찾은 가게 묶음이 올 때마다 호출
 * @returns {Promise<{count: number, requests: number}>}
 */
export async function loadKakaoPlaces({ key, bbox, categories = ['FD6', 'CE7', 'CS2'], onBatch, concurrency = 4 }) {
  const kakao = await loadSdk(key);
  const { Places, Status } = kakao.maps.services;
  const ps = new Places();
  const run = limiter(concurrency);
  const seen = new Set();
  let requests = 0;

  const search = (code, [s, w, n, e], page) => run(() => new Promise((resolve, reject) => {
    requests++;
    const bounds = new kakao.maps.LatLngBounds(new kakao.maps.LatLng(s, w), new kakao.maps.LatLng(n, e));
    ps.categorySearch(code, (data, status, pagination) => {
      if (status === Status.OK) resolve({ data, total: pagination?.totalCount ?? data.length });
      else if (status === Status.ZERO_RESULT) resolve({ data: [], total: 0 });
      else reject(new Error(`카카오 로컬 검색 실패 (${code})`));
    }, { bounds, page, size: PAGE_SIZE });
  }));

  const emit = (data, s, w, n, e) => {
    const fresh = data.filter(p => {
      const lat = +p.y, lng = +p.x;
      if (seen.has(p.id) || lat < s || lat > n || lng < w || lng > e) return false;
      seen.add(p.id);
      return true;
    });
    if (fresh.length) onBatch?.(fresh);
  };

  async function crawl(code, rect, depth) {
    const first = await search(code, rect, 1);
    if (first.total > MAX_PER_QUERY && depth < MAX_DEPTH) {
      const [s, w, n, e] = rect, mLat = (s + n) / 2, mLng = (w + e) / 2;
      await Promise.all([
        [s, w, mLat, mLng], [s, mLng, mLat, e], [mLat, w, n, mLng], [mLat, mLng, n, e],
      ].map(r => crawl(code, r, depth + 1)));
      return;
    }
    emit(first.data, ...rect);
    const pages = Math.min(Math.ceil(first.total / PAGE_SIZE), MAX_PER_QUERY / PAGE_SIZE);
    const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => search(code, rect, i + 2)));
    for (const r of rest) emit(r.data, ...rect);
  }

  await Promise.all(categories.map(code => crawl(code, bbox, 0)));
  return { count: seen.size, requests };
}

// 카카오 분류 → 지도 분류 키 (js/data.js 의 PLACE_CATEGORIES)
export function kakaoKind(p) {
  if (p.category_group_code === 'CE7') return 'cafe';
  if (p.category_group_code === 'CS2') return 'convenience';
  const sub = (p.category_name || '').split(' > ')[1] || '';
  if (/술집|호프|요리주점|바$|포장마차/.test(sub)) return 'bar';
  if (/한식|분식/.test(sub)) return 'korean';
  if (/중식|중국/.test(sub)) return 'chinese';
  if (/일식|돈까스|초밥|회/.test(sub)) return 'japanese';
  if (/양식|패스트푸드|치킨|피자|햄버거/.test(sub)) return 'western';
  if (/간식|제과|베이커리|도넛|떡/.test(sub)) return /제과|베이커리|도넛/.test(p.category_name) ? 'bakery' : 'korean';
  return 'restaurant';
}
