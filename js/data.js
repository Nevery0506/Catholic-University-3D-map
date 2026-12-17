// 지도 형태(건물 외곽선·도로·녹지·맛집 위치)는 data/osm.json (OpenStreetMap)에서 옵니다.
// 이 파일은 OSM에 없거나 틀린 정보를 덧붙이는 "보충 데이터"입니다.

export const CAMPUS = {
  name: '가톨릭대학교',
  campus: '성심교정',
  address: '경기도 부천시 원미구 지봉로 43',
};

export const BUILDING_CATEGORIES = {
  academic: { label: '강의·연구', color: '#2b5fb4' },
  library:  { label: '도서관',    color: '#d0812e' },
  admin:    { label: '행정·교류', color: '#7a5cc4' },
  student:  { label: '학생시설·행사', color: '#2f9e6a' },
  dorm:     { label: '생활관',    color: '#c4566a' },
  religion: { label: '성당·수도원', color: '#8a6d3b' },
};

// 캠퍼스 건물 보충 정보 — key = OSM way id
// 이름·동 코드: 가톨릭대학교 공식 캠퍼스맵 (2025, 교육대학원 공지 「가톨릭대학교 캠퍼스맵」)
// 시설 정보: 제31대 총학생회 「가대Map.zip」
//   name: 표시 이름 / alt: 다른 이름 / ref: 동 코드 / cat: 분류 / desc: 설명 / facilities: 시설
//   floors: 확인된 지상 층수 (패널에 표시) / estFloors: 공식 캠퍼스맵 그림 기준 추정 층수 (높이에만 사용)
const KIMSUHWAN_FACILITIES = ['카페베네 (1층)', '공차 (1층)', '카페드림 (16층)', '아라마크 (1층)', '맘스터치 (1층)', '헬로베트남 (16층)',
  '교내 복사실 (1층)', '미디어실 (1층, 복사 가능)', '우리은행 (1층)', '세탁소 (1층)', '트러스트 짐 (1층)',
  '우리은행 ATM (1층)', '인문커뮤니티라운지 (1층)', '열람실 (1층)', '트러스트 짐 내 샤워장 (1층)', '샤워장 (1층, 남자만)'];

export const CAMPUS_OVERRIDES = {
  621412082: { // OSM: 성심컨벤션센터
    name: '김수환관', alt: '강의실 · 연구실 · 성심컨벤션센터', ref: 'K', cat: 'academic', estFloors: 4,
    desc: '정문에서 가장 가까운 건물입니다. 시설 목록은 총학생회 지도의 김수환관 전체 기준입니다.',
    facilities: KIMSUHWAN_FACILITIES,
  },
  343596941: { // OSM: 김수환추기경국제관 [IH] — 김수환관 고층부와 스테파노기숙사가 한 외곽선으로 그려져 있음
    name: '김수환관 · 스테파노기숙사', ref: 'K', cat: 'dorm', floors: 16,
    desc: '김수환관 고층부와 스테파노기숙사(4~15층, 2009년 준공). OpenStreetMap 에 두 건물이 하나의 외곽선으로 등록되어 있어 함께 표시합니다.',
    facilities: KIMSUHWAN_FACILITIES,
  },
  1196300637: { name: '안드레아관', alt: '기숙사', ref: 'A', cat: 'dorm', floors: 10, desc: '2022년 4월 준공한 기숙사입니다. 지하 2층 · 지상 10층, 3~10층이 기숙사입니다.' },
  278736793: { name: '창업보육센터', ref: 'BI', cat: 'academic', estFloors: 3 },
  343597050: { name: '마리아관', ref: 'M', cat: 'academic', estFloors: 5 },
  343597087: {
    name: '니콜스관', ref: 'N', cat: 'academic', estFloors: 4,
    facilities: ['무인택배함 (1층)', '증명서 발급기 (1층)', '우리은행 ATM (1층)', '학생지원팀 (1층)', '취업지원팀 (1층)',
      '남자휴게실 (N306)', '사회혁신라운지 (구 하랑)', '여자 샤워장 (2층)', '남자 샤워장 (3층)'],
  },
  343597646: { name: '밤비노관', ref: 'BA', cat: 'academic', estFloors: 4, facilities: ['여자휴게실 (BA306)'] },
  343597329: { name: '비르투스관', ref: 'V', cat: 'academic', estFloors: 4, facilities: ['보건실 (1층)'] }, // OSM: 비루투스관
  343597846: { // OSM: 소피이바라관
    name: '학생미래인재관', alt: '소피아바라관', ref: 'B', cat: 'student', estFloors: 4,
    facilities: ['교내 서점 (1층)', 'CU 편의점 (1층)', '드림라운지 (1층)', '교직원 식당 (1층)', '학생 식당 (2층)',
      '스타트업라운지 (2층)', '스터디룸 (2층)', '남자 샤워장 (2층)', '여자 샤워장 (3층)'],
  },
  343597964: { // 공식 지도: 13 미카엘관(행정동) H, 14 미카엘관(교수연구동) T — OSM 은 한 외곽선
    name: '미카엘관', alt: '행정동(H) · 교수연구동(T)', ref: 'H·T', cat: 'admin', estFloors: 6,
    facilities: ['학사지원팀 (1층)', '우리은행 ATM (1층)'],
  },
  278736790: { // OSM: 베리타스관 - 중앙도서관
    name: '중앙도서관', alt: '베리타스관', ref: 'L', cat: 'library', estFloors: 5,
    facilities: ['카페드림 (2층)', '열람실 (2층, 5층)', '아이디어라운지 (2층)', '큐브 (2층)', '미디어실 (2층, 복사 가능)'],
  },
  343598901: { name: '성심관', ref: 'SH', cat: 'academic', estFloors: 5, facilities: ['여자 샤워장 (4층)', '남자 샤워장 (5층)'] },
  468614431: { // OSM: 정진적추기경 약학관
    name: '정진석추기경약학관', ref: 'NP', cat: 'academic', floors: 5,
    facilities: ['여자 샤워장 (2층, 4층)', '남자 샤워장 (3층, 5층)'],
  },
  343598816: { name: '콘서트홀', ref: 'CH', cat: 'student', estFloors: 3 },
  343598659: { name: '국제교류관', ref: 'I', cat: 'admin', estFloors: 2 },
  343598741: { name: '바오로관', ref: 'P', cat: 'religion', estFloors: 2 },
  278736792: { name: '예수성심성당', ref: 'C', cat: 'religion' },
  468589420: { name: '수녀원', cat: 'religion', desc: '공식 캠퍼스맵에는 표시되지 않은 건물입니다 (OpenStreetMap 데이터).' },
};

// OSM 에 없는 건물 — 공식 캠퍼스맵을 OSM 위에 겹쳐 보고 그린 외곽선 [위도, 경도]
// 이 외곽선 안에 있는 OSM 건물은 그리지 않습니다 (철거·재건축으로 남은 옛 데이터 정리)
export const EXTRA_BUILDINGS = [
  {
    id: 'dasol', name: '다솔관', ref: 'D', cat: 'academic', estFloors: 6,
    facilities: ['복사실 (2층)'],
    desc: 'OpenStreetMap 에 없는 건물이라 공식 캠퍼스맵을 기준으로 위치·모양을 그렸습니다 (층수 추정).',
    poly: [[37.485785, 126.800796], [37.485966, 126.801418], [37.485469, 126.801645], [37.485265, 126.800994]],
    hole: [[37.485695, 126.801025], [37.485776, 126.801305], [37.485553, 126.801407], [37.485461, 126.801114]],
  },
  {
    id: 'francisco', name: '프란치스코관', alt: '기숙사', ref: 'F', cat: 'dorm', floors: 14,
    desc: '2023년 9월 준공한 아파트형 기숙사입니다 (지상 14층 · 지하 1층). OpenStreetMap 에 없는 건물이라 공식 캠퍼스맵을 기준으로 위치를 그렸습니다. 지봉로 63번길 쪽.',
    poly: [[37.48773, 126.803201], [37.487829, 126.803569], [37.487436, 126.803711], [37.487332, 126.803343]],
  },
];

// 지도 위 이정표 (클릭 불가 라벨) — 공식 캠퍼스맵 번호
export const LANDMARKS = [
  { name: '정문', kind: 'gate', lat: 37.486192, lng: 126.804194 },      // 1 (OSM 정문 요금소 위치)
  { name: '후문', kind: 'gate', lat: 37.486396, lng: 126.799013 },      // 27
  { name: '안드레아 마루광장', lat: 37.486057, lng: 126.80289 },        // 5-1
  { name: '성모동산', lat: 37.486825, lng: 126.801815 },               // 12
  { name: '야고보 운동장', lat: 37.48782, lng: 126.800881 },            // 19
  { name: '예수성심광장', lat: 37.485333, lng: 126.802833 },            // 23
  { name: '예수성심 잔디밭', lat: 37.484949, lng: 126.802409 },         // 24
  { name: '테니스장', lat: 37.488317, lng: 126.798899 },               // 25
];

// 맛집·편의시설 분류 (scripts/build_osm.py 의 poi_kind 와 같은 키)
export const PLACE_CATEGORIES = {
  korean:      { label: '한식',       color: '#e0663a', icon: 'bowl' },
  chinese:     { label: '중식',       color: '#d43d3d', icon: 'bowl' },
  japanese:    { label: '일식',       color: '#c2477a', icon: 'bowl' },
  western:     { label: '양식·패스트푸드', color: '#e0912a', icon: 'burger' },
  restaurant:  { label: '음식점',     color: '#e0663a', icon: 'fork' },
  cafe:        { label: '카페',       color: '#8b5e3c', icon: 'cup' },
  bakery:      { label: '베이커리',   color: '#b8862e', icon: 'bread' },
  bar:         { label: '술집',       color: '#6b4fb8', icon: 'glass' },
  convenience: { label: '편의점',     color: '#3a8f6b', icon: 'bag' },
};

// OpenStreetMap 에서 온 가게에 메모·추천 표시를 붙일 때 (key = osm.json 의 poi id, 예: 'n1234567890')
// 새 가게를 추가하려면 js/places.js 를 쓰세요.
export const PLACE_NOTES = {
  // n1234567890: { pick: true, memo: '학생들이 자주 가는 국밥집' },
};
