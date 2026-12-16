// 가톨릭대학교 성심교정 — 초안 데이터
// ⚠️ 위치(x, z), 크기, 층수, 동 번호, 설명은 레이아웃 확인용 임시값입니다.
//    실제 배치도·OpenStreetMap 좌표로 교체해야 합니다.
// 좌표계: 단위 m, x = 동쪽(+), z = 남쪽(+). 정문이 남쪽(+z)에 있다고 가정.

export const CAMPUS = {
  name: '가톨릭대학교',
  campus: '성심교정',
  address: '경기도 부천시 원미구 지봉로 43',
};

export const CATEGORIES = {
  academic: { label: '강의·연구', color: '#2b5fb4' },
  admin:    { label: '행정',      color: '#7a5cc4' },
  library:  { label: '도서관',    color: '#d0812e' },
  student:  { label: '학생시설',  color: '#2f9e6a' },
  dorm:     { label: '생활관',    color: '#c4566a' },
};

// shape: 'rect' (w × d) | 'L' (w × d, 한쪽 날개 wing) | 'U'
export const BUILDINGS = [
  { id: 'sungsim',   name: '성심관',         code: '',  cat: 'admin',    x:   0, z:  95, w: 74, d: 22, rot:   0, floors: 5, shape: 'U', wing: 26,
    desc: '본관 역할을 하는 건물(가정). 행정 부서와 강의실이 있습니다.', facilities: ['행정실', '강의실'] },
  { id: 'library',   name: '중앙도서관',     code: '',  cat: 'library',  x: -45, z:  10, w: 52, d: 40, rot:   0, floors: 5, shape: 'rect',
    desc: '열람실·자료실·스터디룸이 있는 중앙도서관.', facilities: ['열람실', '그룹스터디룸', '자료실'] },
  { id: 'kimsuhwan', name: '김수환관',       code: '',  cat: 'student',  x:-150, z:  35, w: 60, d: 26, rot:  -8, floors: 6, shape: 'L', wing: 22,
    desc: '학생 편의시설과 강의 공간이 있는 복합 건물(가정).', facilities: ['식당', '카페', '편의점'] },
  { id: 'nichols',   name: '니콜스관',       code: '',  cat: 'academic', x: 120, z:  25, w: 66, d: 20, rot:  12, floors: 6, shape: 'L', wing: 24,
    desc: '강의실과 연구실이 있는 강의동.', facilities: ['강의실', '연구실'] },
  { id: 'maria',     name: '마리아관',       code: '',  cat: 'academic', x: 105, z: -75, w: 48, d: 20, rot:   5, floors: 5, shape: 'rect',
    desc: '강의실과 학과 사무실이 있는 강의동.', facilities: ['강의실', '학과사무실'] },
  { id: 'dasol',     name: '다솔관',         code: '',  cat: 'academic', x: -95, z: -60, w: 44, d: 22, rot: -15, floors: 4, shape: 'rect',
    desc: '강의·실습 공간이 있는 건물.', facilities: ['강의실', '실습실'] },
  { id: 'bambino',   name: '밤비노관',       code: '',  cat: 'academic', x:  30, z: -40, w: 34, d: 18, rot:   0, floors: 3, shape: 'rect',
    desc: '소규모 강의동.', facilities: ['강의실'] },
  { id: 'veritas',   name: '베리타스관',     code: '',  cat: 'academic', x: -15, z:-125, w: 58, d: 22, rot:  -4, floors: 6, shape: 'L', wing: 20,
    desc: '강의실과 연구실이 있는 강의동.', facilities: ['강의실', '연구실'] },
  { id: 'virtus',    name: '비르투스관',     code: '',  cat: 'academic', x: 150, z:-135, w: 50, d: 22, rot:  18, floors: 5, shape: 'rect',
    desc: '강의실과 연구실이 있는 강의동.', facilities: ['강의실', '연구실'] },
  { id: 'pharmacy',  name: '정진석약학관',   code: '',  cat: 'academic', x:-175, z:-105, w: 56, d: 24, rot: -12, floors: 7, shape: 'L', wing: 24,
    desc: '약학대학 건물.', facilities: ['강의실', '실험실'] },
  { id: 'future',    name: '학생미래인재관', code: '',  cat: 'student',  x:  80, z: 125, w: 44, d: 24, rot:   6, floors: 5, shape: 'rect',
    desc: '학생 지원·진로 관련 시설(가정).', facilities: ['라운지', '상담실'] },
  { id: 'andrea',    name: '안드레아관',     code: '',  cat: 'dorm',     x:-215, z: 140, w: 62, d: 16, rot: -20, floors: 8, shape: 'rect',
    desc: '학생 생활관(기숙사).', facilities: ['생활관', '세탁실'] },
  { id: 'stephano',  name: '스테파노관',     code: '',  cat: 'dorm',     x:-245, z:  55, w: 58, d: 16, rot: -30, floors: 8, shape: 'rect',
    desc: '학생 생활관(기숙사).', facilities: ['생활관', '세탁실'] },
];

// 녹지·운동장 등 바닥 영역 (x, z 중심 / w, d 크기)
export const GROUNDS = [
  { type: 'field', x: 215, z:  95, w: 110, d: 70, rot: 8 },   // 대운동장
  { type: 'lawn',  x:  30, z:  40, w:  70, d: 40, rot: 0 },   // 중앙 잔디
  { type: 'lawn',  x: -95, z: 115, w:  60, d: 38, rot: 0 },
  { type: 'lawn',  x:  60, z:-100, w:  48, d: 34, rot: 0 },
];

// 캠퍼스 경계 (다각형, 시계방향)
export const BOUNDARY = [
  [-300, 190], [ 290, 190], [ 300,  40], [ 230, -190], [  20, -215], [-230, -180], [-320, -20],
];

// 교내 도로 (폴리라인)
export const ROADS = [
  { w: 10, pts: [[0, 260], [0, 165], [-10, 120], [-80, 70], [-120, -10], [-130, -80], [-60, -160], [40, -175], [140, -170], [200, -90], [175, 0], [110, 75], [40, 150], [0, 165]] },
  { w: 7,  pts: [[-10, 120], [-180, 95], [-270, 10]] },
  { w: 6,  pts: [[-120, -10], [10, -20], [175, 0]] },
  { w: 18, pts: [[-600, 255], [600, 255]] }, // 지봉로 (캠퍼스 남측 가정)
];
