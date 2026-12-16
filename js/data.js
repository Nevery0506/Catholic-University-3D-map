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
  student:  { label: '학생·행사', color: '#2f9e6a' },
  dorm:     { label: '생활관',    color: '#c4566a' },
  religion: { label: '성당·수도원', color: '#8a6d3b' },
};

// key = OSM way id. name: OSM 표기 오류 수정 / cat: 분류 / desc: 설명(추후 입력)
export const CAMPUS_OVERRIDES = {
  278736790: { name: '베리타스관 · 중앙도서관', cat: 'library' },
  278736792: { name: '예수성심성당', cat: 'religion' },
  278736793: { name: '창업보육센터', cat: 'academic' },
  343596941: { name: '김수환추기경국제관', cat: 'dorm' },
  343597050: { name: '마리아관', cat: 'academic' },
  343597087: { name: '니콜스관', cat: 'academic' },
  343597329: { name: '비르투스관', cat: 'academic' },   // OSM: 비루투스관
  343597646: { name: '밤비노관', cat: 'academic' },
  343597846: { name: '소피아바라관', cat: 'academic' }, // OSM: 소피이바라관
  343597964: { name: '미카엘관', cat: 'academic' },
  343598659: { name: '국제교류관', cat: 'admin' },
  343598741: { name: '바오로관', cat: 'academic' },
  343598816: { name: '콘서트홀', cat: 'student' },
  343598901: { name: '성심관', cat: 'admin' },
  468589420: { name: '수녀원', cat: 'religion' },
  468614431: { name: '정진석추기경약학관', cat: 'academic' }, // OSM: 정진적추기경 약학관
  621412082: { name: '성심컨벤션센터', cat: 'student' },
  1196300637: { name: '안드레아관', cat: 'dorm' },
};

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

// 직접 고른 맛집 정보
// key = 카카오 장소 ID (카카오맵 장소 URL place.map.kakao.com/<ID> 의 숫자) 또는 OSM poi id ('n1234567890')
// 카카오 정책상 장소 ID 외의 응답 데이터(이름·주소 등)는 저장하지 않습니다.
// pick: true 면 '추천' 배지, memo: 한 줄 소개
export const PLACE_NOTES = {
  // n1234567890: { pick: true, memo: '학생들이 자주 가는 국밥집' },
};
