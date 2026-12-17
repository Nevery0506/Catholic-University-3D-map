#!/usr/bin/env python3
"""cukmap(https://github.com/cukmap/map) 성심교정 건물 데이터를 이 지도 형식으로 변환.

사용:  git clone --depth 1 https://github.com/cukmap/map /tmp/cukmap
       python3 scripts/build_cukmap.py /tmp/cukmap

결과:  data/cukmap-buildings.json
  - 좌표는 cukmap 평면좌표(x 동쪽, z 남쪽, 원점 meta.json origin)를 위경도로 바꾼 뒤
    이 지도의 원점(data/osm.json meta.center) 기준 미터 좌표로 다시 바꿈
  - 지형이 평평한 지도이므로 덩어리(part)마다 바닥 높이(base)와 높이(height)만 씀

자료 출처: cukmap · 국토지리정보원 수치지도, 학교 공개 평면도, 건축물대장 (코드 MIT, 데이터는 출처별 조건)
"""
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
src = Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/cukmap') / 'data/campuses/songsim'

meta = json.loads((src / 'campus/meta.json').read_text())
CLAT, CLON = meta['origin']
osm_meta = json.loads((ROOT / 'data/osm.json').read_text())['meta']
LAT0, LON0 = osm_meta['center']
M_LON = 111320 * math.cos(math.radians(LAT0))
M_LAT = 110574


def conv(pts):
    out = []
    for x, z in pts:
        lat = CLAT - z / 110950
        lon = CLON + x / 88270
        out.append([round((lon - LON0) * M_LON, 2), round(-(lat - LAT0) * M_LAT, 2)])
    return out


KEEP = ('name', 'code', 'floors', 'basementFloors', 'note', 'source', 'heightStatus', 'floorConflict')
buildings = []
for bid in json.loads((src / 'buildings/order.json').read_text()):
    d = json.loads((src / 'buildings' / bid / 'building.json').read_text())
    parts = []
    for p in d.get('spec', {}).get('parts', []) or [{'poly': d['poly'], 'holes': d.get('holes', []), 'height': d['h'], 'base': 0}]:
        base = max(0.0, float(p.get('base') or 0))
        top = float(p.get('base') or 0) + float(p['height'])
        if top - base < 0.3:
            continue  # 옥상 난간·설비 같은 얇은 덩어리는 생략
        parts.append({
            'poly': conv(p['poly']),
            'holes': [conv(h) for h in p.get('holes') or [] if len(h) >= 3],
            'base': round(base, 2), 'top': round(top, 2),
            'wall': p.get('wall'),
        })
    if d.get('baseFootprint') and not d.get('spec', {}).get('parts'):
        # 안드레아관: 고층부 외곽 + 넓은 저층부(1~2층 라운지) — 저층부 높이는 2개 층으로 추정
        parts.append({'poly': conv(d['baseFootprint']), 'holes': [], 'base': 0.0, 'top': 7.2, 'wall': None})
    b = {'id': bid, **{k: d[k] for k in KEEP if d.get(k) is not None},
         'outline': conv(d['poly']), 'h': round(max(p['top'] for p in parts), 2), 'parts': parts}
    led = d.get('ledger')
    if led:
        b['ledger'] = {k: led[k] for k in ('floorsAbove', 'floorsBelow', 'buildingAreaM2') if led.get(k) is not None}
    buildings.append(b)

out = {
    'source': 'cukmap (https://github.com/cukmap/map) — 국토지리정보원 2025 수치지도, 가톨릭대학교 공개 평면도, 건축물대장',
    'license': '코드 MIT © Make the CUKmap contributors / 데이터는 출처별 조건',
    'version': meta.get('metadata', {}).get('version'),
    'buildings': buildings,
}
(ROOT / 'data/cukmap-buildings.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
print(len(buildings), 'buildings,', sum(len(b['parts']) for b in buildings), 'parts')
