# Catholic-University-3D-map
가톨릭대학교 성심교정(경기도 부천시) + 역곡역·소사역 일대 3D 지도 — **초안**

![preview](docs/preview.png)
![campus](docs/preview-campus.png)

## 실행
빌드 과정이 없는 정적 페이지입니다. ES 모듈과 `fetch`를 쓰기 때문에 로컬 서버로 열어야 합니다.

```bash
python3 -m http.server 8000
# → http://localhost:8000
```

## 데이터 (OpenStreetMap)
건물 외곽선, 도로, 철도, 녹지, 맛집·카페·편의점 위치는 OpenStreetMap에서 받아 `data/osm.json`에 저장해 둔 것입니다.

- 범위: 위도 37.4780 ~ 37.4935, 경도 126.7880 ~ 126.8185 (소사역 ~ 성심교정 ~ 역곡역)
- 다시 받기 (Overpass API, 미러 자동 전환):

```bash
python3 scripts/build_osm.py
```

- 범위를 바꾸려면 `scripts/build_osm.py`의 `BBOX`를 고치고 다시 실행합니다.
- OSM에 없거나 틀린 정보(건물 이름 오타, 분류, 설명, 추천 맛집 메모)는 `js/data.js`에서 보충합니다.
- 라이선스: 지도 데이터 © OpenStreetMap contributors (ODbL). 화면 하단에 출처를 표시해야 합니다.

## 구성
| 파일 | 내용 |
| --- | --- |
| `index.html` | 레이아웃 (좌측 내비 · 3D 지도 · 우측 패널) |
| `css/style.css` | 스타일 |
| `js/main.js` | three.js 장면, 라벨/핀, 선택·카메라 이동, 패널 UI |
| `js/data.js` | 보충 데이터 (캠퍼스 건물 이름·분류, 맛집 분류, 추천 메모) |
| `data/osm.json` | OSM에서 변환한 지도 데이터 |
| `scripts/build_osm.py` | OSM 다운로드 + 변환 스크립트 |
| `vendor/three/` | three.js r170 (MIT) |

## 기능
- 실제 건물 외곽선 기반 3D (높이는 OSM 층수 태그, 없으면 건물 유형별 추정값)
- 캠퍼스 건물 라벨, 역 라벨, 맛집 핀 (겹치면 자동 숨김)
- 우측 패널 탭: **건물** / **맛집·카페**
  - 맛집: 분류 필터(음식점·카페·술집·편의점), 이름 검색, 캠퍼스/소사역/역곡역 기준 거리순 정렬
  - 상세: 캠퍼스·각 역까지 거리와 도보 시간(추정), 네이버 지도·카카오맵 바로가기
- 클릭 시 하이라이트 + 카메라 이동, Esc로 해제 / 처음 시점·캠퍼스 시점·확대·축소 버튼

## TODO
- [ ] 맛집 정보 보강: OSM에는 가게가 50곳 정도라 부족함 → 직접 큐레이션(`PLACE_NOTES`) 또는 카카오 로컬 API 연동
- [ ] 캠퍼스 건물 층수·설명·시설 입력, 건물 사진
- [ ] 정문·후문, 셔틀 정류장, 교내 편의시설 표시
