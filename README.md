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
- 실시간 연동 코드가 들어 있습니다(아래). 중계 서버 주소를 넣기 전까지는 시뮬레이션으로 표시됩니다.

### 교통 실시간 연동
흐름: 사이트 → **중계 서버**(`worker/transit-relay.js`, Cloudflare Worker) → 공공 API.
API 키는 중계 서버에만 두고 사이트 코드에는 넣지 않습니다 (사이트 코드는 누구나 볼 수 있음).

1. **인증키 발급** (둘 다 무료, 회원가입 필요)
   - 공공데이터포털(data.go.kr): 「경기도_버스위치정보 조회」, 「경기도_버스노선 조회」 활용신청
     → 마이페이지의 **일반 인증키(Decoding)** 사용
   - 서울 열린데이터광장(data.seoul.go.kr): **실시간 지하철** 인증키 신청
2. **중계 서버 배포** (Cloudflare 무료 계정)
   ```bash
   cd worker
   npx wrangler login
   npx wrangler secret put GG_BUS_KEY
   npx wrangler secret put SEOUL_SUBWAY_KEY
   npx wrangler deploy
   ```
   키는 `secret put` 실행 후 터미널에 붙여넣습니다 (채팅·파일·커밋에 넣지 마세요).
3. 배포 후 나온 주소(예: `https://campus3d-transit.<계정>.workers.dev`)를 브라우저로 열어 확인
   - `/health` → `{"ok":true,"bus":true,"subway":true}`
   - `/bus`, `/subway` → 차량 목록. `errors` 에 메시지가 있으면 키·활용신청 상태 확인
4. `js/transit-config.js` 의 `TRANSIT_RELAY_URL` 에 그 주소를 넣고 커밋
   (커밋 전에 `index.html?relay=주소` 로 먼저 확인해 볼 수 있음)

참고·제한
- 공공 API는 "어느 정류장(역)에 도착/출발했는지"만 줍니다. 그 사이 위치는 평균 속도로 추정합니다.
- 응답은 중계 서버가 20초(버스)/90초(열차) 동안 저장해 여러 방문자가 함께 씁니다.
  서울 실시간 지하철 키는 하루 1,000건 한도라 열차는 90초로 잡았습니다 (도착 정보 방식은 1번에 2건 호출 → 한도를 넘기면 180초로).
  공공데이터포털 개발계정은 일일 호출 한도가 있으니 `wrangler.toml` 의 `BUS_TTL`·`SUBWAY_TTL` 로 조절하세요.
- 서울시 "실시간 열차 위치" 데이터셋 페이지에 서비스 종료 안내가 보여, 위치 API가 실패하면
  역곡·소사 **도착 정보** API로 자동 대체합니다 (`SUBWAY_MODE`).
- 응답 필드 이름은 공식 문서로 끝까지 확인하지 못했습니다. 가짜 응답으로 전체 흐름은 시험했지만,
  실제 키로 처음 연결할 때 `/bus`·`/subway` 결과를 확인해야 합니다.
- 실시간 연결이 실패하면 그 종류(버스/열차)만 시뮬레이션으로 표시하고 패널에 실패 이유를 보여 줍니다.

캠퍼스 건물(cukmap) 다시 받기:
```bash
git clone --depth 1 https://github.com/cukmap/map /tmp/cukmap
python3 scripts/build_cukmap.py /tmp/cukmap
```

노선 데이터 다시 받기:
```bash
python3 scripts/build_transit.py
```

## 캠퍼스 건물 정보 출처
- 외곽선·높이·층수: [cukmap](https://github.com/cukmap/map) (국토지리정보원 2025 수치지도, 학교 공개 평면도, 건축물대장 — [자료 출처](https://github.com/cukmap/map/blob/main/docs/SOURCES.md)) → `scripts/build_cukmap.py` → `data/cukmap-buildings.json`
  - cukmap 코드는 MIT (© Make the CUKmap contributors), 지도 데이터는 출처별 조건을 따릅니다. 지도 아래 「cukmap · 자료 출처」 표기를 지우지 마세요.
  - 실내 3D(`js/indoor.js`): 실내 도면이 있는 6개 동은 cukmap 지도 부품의 `shape({ indoor })`로 층별 벽·창·문·방 이름을 실행 중에 받아 그립니다. cukmap이 실내 도면을 공개 저장소에 두지 않으므로 이 저장소에도 저장하지 않습니다.
  - 프란치스코관은 cukmap에도 없어 공식 캠퍼스맵을 겹쳐 보고 직접 그림 → `js/data.js` `EXTRA_BUILDINGS`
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
| `js/transit-live.js` | 실시간 어댑터: 중계 서버 응답 → 지도 위 위치 추정 |
| `js/transit-config.js` | **실시간 중계 서버 주소** |
| `worker/` | 실시간 중계 서버 (Cloudflare Worker) |
| `data/transit.json` | OSM 노선(경로·정류장)을 변환한 데이터 |
| `scripts/build_transit.py` | 노선 다운로드 + 변환 스크립트 |
| `js/indoor.js` | 실내 3D (cukmap 지도 부품에서 층별 실내 자료를 받아 입체로 그림) |
| `data/cukmap-buildings.json` | cukmap 캠퍼스 건물(외곽·덩어리별 높이·층수) 변환 데이터 |
| `scripts/build_cukmap.py` | cukmap 저장소 → 위 파일 변환 스크립트 |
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
- [ ] 교통 탭 실시간: 인증키 발급 → 중계 서버 배포 → `js/transit-config.js` 에 주소 입력
