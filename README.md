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

## 맛집 직접 추가하기
가게는 `js/places.js`의 `MY_PLACES` 배열에 직접 적습니다.

1. 지도 왼쪽 위 **📍** 버튼을 누르고 가게 자리를 클릭
2. 나온 한 줄(`{ name: '', cat: 'korean', lat: ..., lng: ... },`)을 **복사**
3. `js/places.js`의 `MY_PLACES` 안에 붙여넣고 이름·분류·메모 등을 채움
4. 새로고침

```js
{ name: '가게 이름', cat: 'korean', lat: 37.485126, lng: 126.810425,
  sub: '국밥', memo: '한 줄 소개', pick: true,
  menu: ['순대국 9,000원'], hours: '10:00–22:00', tags: ['혼밥'] },
```

- `cat`: `korean` 한식 · `chinese` 중식 · `japanese` 일식 · `western` 양식·패스트푸드 · `restaurant` 기타 · `cafe` · `bakery` · `bar` · `convenience`
- `pick: true`면 '추천' 배지가 붙고 목록 맨 위로 올라갑니다.
- 같은 가게가 OSM 데이터에도 있으면(이름 같고 80m 이내) OSM 쪽은 자동으로 숨깁니다.
- 형식이 틀린 항목은 건너뛰고 브라우저 콘솔에 경고를 남깁니다.

## 교통 탭 (버스·1호선)
- 노선: 마을버스 51 · 51-1 · 51-2, 일반버스 20, 수도권 전철 1호선 완행(파랑)·급행(빨강)
- 노선 경로·정류장: OpenStreetMap 노선(relation) → `scripts/build_transit.py` → `data/transit.json`
- **차량 위치는 지금 시뮬레이션입니다.** 배차 간격·최고 속도·정차 시간(`js/transit.js` 의 `LINES`)으로
  현재 시각에 있을 법한 위치를 계산합니다. 실제 운행 정보가 아니며, 화면에도 그렇게 표시됩니다.
- 기능: 노선 표시/숨기기, 노선 선택 시 정류장 목록과 다음 도착(가상), 차량 클릭 시 따라가기
- 실시간으로 바꾸려면 API 키와 중계 서버가 필요합니다
  (경기도 버스위치정보 · 서울 열린데이터광장 실시간 열차 위치). 아직 연결하지 않았습니다.

노선 데이터 다시 받기:
```bash
python3 scripts/build_transit.py
```

## 캠퍼스 건물 정보 출처
- 외곽선: OpenStreetMap (다솔관·프란치스코관은 OSM에 없어 공식 캠퍼스맵을 겹쳐 보고 직접 그림 → `js/data.js` `EXTRA_BUILDINGS`)
- 이름·동 코드·이정표: 가톨릭대학교 공식 캠퍼스맵 (2025)
- 건물별 시설: 제31대 총학생회 「가대Map.zip」

## 구성
| 파일 | 내용 |
| --- | --- |
| `index.html` | 레이아웃 (좌측 내비 · 3D 지도 · 우측 패널) |
| `css/style.css` | 스타일 |
| `js/main.js` | three.js 장면, 라벨/핀, 선택·카메라 이동, 패널 UI |
| `js/places.js` | **직접 추가하는 맛집 목록** |
| `js/data.js` | 보충 데이터 (캠퍼스 건물 이름·분류, 맛집 분류, OSM 가게 메모) |
| `data/osm.json` | OSM에서 변환한 지도 데이터 |
| `scripts/build_osm.py` | OSM 다운로드 + 변환 스크립트 |
| `js/transit.js` | 교통 탭: 노선선, 3D 버스·전동차, 운행 시뮬레이션, 패널 |
| `data/transit.json` | OSM 노선(경로·정류장)을 변환한 데이터 |
| `scripts/build_transit.py` | 노선 다운로드 + 변환 스크립트 |
| `vendor/three/` | three.js r170 (MIT) |

## 기능
- 실제 건물 외곽선 기반 3D (높이는 OSM 층수 태그, 없으면 건물 유형별 추정값)
- 캠퍼스 건물 라벨, 역 라벨, 맛집 핀 (겹치면 자동 숨김)
- 우측 패널 탭: **건물** / **맛집·카페** / **교통**
  - 맛집: 분류 필터(음식점·카페·술집·편의점), 이름 검색, 캠퍼스/소사역/역곡역 기준 거리순 정렬
  - 상세: 캠퍼스·각 역까지 거리와 도보 시간(추정), 네이버 지도·카카오맵 바로가기
- 클릭 시 하이라이트 + 카메라 이동, Esc로 해제 / 처음 시점·캠퍼스 시점·확대·축소 버튼

## TODO
- [ ] 맛집 직접 채우기 (`js/places.js`)
- [ ] 캠퍼스 건물 실제 층수 반영 (부천시 고시 제2022-269호 건축물 조서 등)
- [ ] 다솔관·프란치스코관 외곽선 정밀화 (현재 공식 캠퍼스맵 기준 추정), OSM에도 등록
- [ ] 건물 사진, 셔틀 정류장
- [ ] 교통 탭 실시간 연동 (버스위치정보·실시간 열차 위치 API + 중계 서버)
