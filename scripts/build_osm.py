#!/usr/bin/env python3
"""OpenStreetMap 데이터를 받아 3D 지도용 data/osm.json 으로 변환합니다.

범위: 가톨릭대학교 성심교정 + 소사역 ~ 역곡역 일대

사용법
  python3 scripts/build_osm.py                 # Overpass API에서 새로 받아 변환
  python3 scripts/build_osm.py --raw raw.json  # 이미 받아 둔 Overpass JSON 변환
  python3 scripts/build_osm.py --save-raw raw.json  # 받은 원본도 저장

데이터 © OpenStreetMap contributors, ODbL 1.0
"""
import argparse
import json
import math
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

# ── 범위 ────────────────────────────────────────────────
# 원점: 성심교정 중심 (OSM way 621412078의 중심점)
LAT0, LON0 = 37.48678, 126.80139
# 남, 서, 북, 동 — 소사역(126.795)과 역곡역(126.812)이 여유 있게 들어가도록
BBOX = (37.4780, 126.7880, 37.4935, 126.8185)
CAMPUS_WAY_ID = 621412078

MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]

QUERY = """[out:json][timeout:170][bbox:{s},{w},{n},{e}];
(
  way[building]; relation[building];
  way[highway];
  way[railway~"^(rail|subway)$"];
  way[landuse]; relation[landuse];
  way[leisure]; relation[leisure];
  way[natural]; relation[natural];
  way[amenity=university]; way[amenity=parking];
  nwr[amenity~"^(restaurant|cafe|fast_food|bar|pub|food_court|ice_cream)$"];
  nwr[shop~"^(bakery|convenience|deli)$"];
  node[railway=station];
);
out geom tags;"""

M_PER_DEG_LAT = 110574.0
M_PER_DEG_LON = 111320.0 * math.cos(math.radians(LAT0))


def to_xz(lat, lon):
    """위경도 → 로컬 미터 좌표 (x: 동쪽 +, z: 남쪽 +)"""
    return [round((lon - LON0) * M_PER_DEG_LON, 1), round(-(lat - LAT0) * M_PER_DEG_LAT, 1)]


def fetch():
    q = QUERY.format(s=BBOX[0], w=BBOX[1], n=BBOX[2], e=BBOX[3])
    body = urllib.parse.urlencode({"data": q}).encode()
    last = None
    for url in MIRRORS:
        try:
            print(f"요청: {url}", file=sys.stderr)
            req = urllib.request.Request(url, data=body, headers={"User-Agent": "campus-3d-map/0.1"})
            with urllib.request.urlopen(req, timeout=200) as r:
                data = json.load(r)
            if data.get("elements"):
                return data
            last = "빈 응답"
        except Exception as ex:  # 다음 미러로
            last = ex
            print(f"  실패: {ex}", file=sys.stderr)
            time.sleep(1)
    raise SystemExit(f"Overpass 요청 실패: {last}")


# ── 지오메트리 헬퍼 ─────────────────────────────────────
def way_coords(geom):
    return [(p["lat"], p["lon"]) for p in geom if p]


def stitch(segments):
    """relation의 outer 조각들을 이어 닫힌 링 목록으로"""
    segs = [s[:] for s in segments if len(s) >= 2]
    rings = []
    while segs:
        ring = segs.pop(0)
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == ring[-1]:
                    ring += s[1:]
                elif s[-1] == ring[-1]:
                    ring += s[::-1][1:]
                elif s[-1] == ring[0]:
                    ring = s[:-1] + ring
                elif s[0] == ring[0]:
                    ring = s[::-1][:-1] + ring
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        if len(ring) >= 4:
            rings.append(ring)
    return rings


def outer_rings(el):
    if el["type"] == "way":
        c = way_coords(el.get("geometry", []))
        return [c] if len(c) >= 4 and c[0] == c[-1] else []
    if el["type"] == "relation":
        outers = [way_coords(m.get("geometry", [])) for m in el.get("members", [])
                  if m.get("type") == "way" and m.get("role") in ("outer", "")]
        return stitch(outers)
    return []


def ring_xz(ring):
    pts = [to_xz(la, lo) for la, lo in ring]
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    return pts


def centroid(el):
    if el["type"] == "node":
        return el["lat"], el["lon"]
    if "center" in el:
        return el["center"]["lat"], el["center"]["lon"]
    g = [p for p in el.get("geometry", []) if p]
    if not g and el.get("members"):
        g = [p for m in el["members"] for p in m.get("geometry", []) if p]
    if not g:
        return None
    return sum(p["lat"] for p in g) / len(g), sum(p["lon"] for p in g) / len(g)


def point_in(pt, poly):
    x, z = pt
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, zi = poly[i]
        xj, zj = poly[j]
        if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
            inside = not inside
        j = i
    return inside


# ── 분류 ────────────────────────────────────────────────
DEFAULT_HEIGHT = {
    "apartments": 42, "house": 7, "detached": 7, "residential": 11, "terrace": 8,
    "commercial": 14, "retail": 10, "office": 18, "industrial": 9, "warehouse": 8,
    "school": 14, "university": 16, "church": 14, "hospital": 30, "garage": 4,
    "roof": 4, "shed": 3, "kiosk": 3, "train_station": 10, "construction": 6,
}


def building_height(t, osm_id):
    h = t.get("height") or t.get("building:height")
    if h:
        try:
            return float(str(h).replace("m", "").strip())
        except ValueError:
            pass
    lv = t.get("building:levels")
    if lv:
        try:
            return float(lv) * 3.5 + 1.0
        except ValueError:
            pass
    base = DEFAULT_HEIGHT.get(t.get("building"), 9)
    # 같은 높이로 늘어서지 않도록 id 기반의 작은 변화
    return round(base * (0.85 + (osm_id * 2654435761 % 1000) / 1000 * 0.35), 1)


ROAD_WIDTH = {
    "motorway": 22, "trunk": 20, "primary": 16, "secondary": 13, "tertiary": 10,
    "unclassified": 7, "residential": 6, "living_street": 5, "service": 4,
    "pedestrian": 5, "footway": 2, "path": 2, "steps": 2, "cycleway": 2, "track": 3,
}
for k in list(ROAD_WIDTH):
    ROAD_WIDTH[k + "_link"] = ROAD_WIDTH[k] * 0.7

AREA_KIND = {
    ("leisure", "park"): "park", ("leisure", "garden"): "park", ("leisure", "playground"): "park",
    ("leisure", "pitch"): "pitch", ("leisure", "track"): "track", ("leisure", "sports_centre"): "pitch",
    ("landuse", "grass"): "grass", ("landuse", "recreation_ground"): "park", ("landuse", "farmland"): "grass",
    ("landuse", "forest"): "wood", ("natural", "wood"): "wood", ("natural", "scrub"): "wood",
    ("natural", "water"): "water", ("amenity", "parking"): "parking",
}


def poi_kind(t):
    a, s, cu = t.get("amenity"), t.get("shop"), (t.get("cuisine") or "").lower()
    if a in ("cafe", "ice_cream") or "coffee" in cu:
        return "cafe"
    if a in ("bar", "pub"):
        return "bar"
    if s == "convenience":
        return "convenience"
    if s in ("bakery", "deli"):
        return "bakery"
    if a == "fast_food" or any(k in cu for k in ("burger", "pizza", "chicken", "sandwich")):
        return "western"
    if "korean" in cu:
        return "korean"
    if "chinese" in cu:
        return "chinese"
    if any(k in cu for k in ("japanese", "sushi", "ramen")):
        return "japanese"
    return "restaurant"


def convert(raw):
    els = raw["elements"]
    campus = next((e for e in els if e["type"] == "way" and e["id"] == CAMPUS_WAY_ID), None)
    campus_poly = ring_xz(way_coords(campus["geometry"])) if campus else []

    out = {
        "meta": {
            "center": [LAT0, LON0],
            "bbox": list(BBOX),
            "extent": [to_xz(BBOX[2], BBOX[1]), to_xz(BBOX[0], BBOX[3])],  # [[minX,minZ],[maxX,maxZ]]
            "generated": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
            "osm_base": raw.get("osm3s", {}).get("timestamp_osm_base"),
            "attribution": "© OpenStreetMap contributors (ODbL)",
        },
        "campus": campus_poly,
        "buildings": [], "roads": [], "rails": [], "areas": [], "pois": [], "stations": [],
    }

    stations = {}
    for e in els:
        t = e.get("tags", {})
        if "building" in t and e["type"] in ("way", "relation"):
            for ring in outer_rings(e):
                p = ring_xz(ring)
                if len(p) < 3:
                    continue
                cx = sum(q[0] for q in p) / len(p)
                cz = sum(q[1] for q in p) / len(p)
                b = {"id": e["id"], "h": building_height(t, e["id"]), "p": p}
                if campus_poly and point_in((cx, cz), campus_poly):
                    b["c"] = 1
                if t.get("name"):
                    b["n"] = t["name"]
                if t.get("ref"):
                    b["ref"] = t["ref"]
                if t.get("building:levels"):
                    b["lv"] = t["building:levels"]
                out["buildings"].append(b)
        elif "highway" in t and e["type"] == "way":
            k = t["highway"]
            if k not in ROAD_WIDTH or t.get("area") == "yes":
                continue
            out["roads"].append({"k": k, "w": ROAD_WIDTH[k], "p": [to_xz(la, lo) for la, lo in way_coords(e["geometry"])]})
        elif t.get("railway") in ("rail", "subway") and e["type"] == "way":
            if t.get("tunnel") == "yes":
                continue
            out["rails"].append({"p": [to_xz(la, lo) for la, lo in way_coords(e["geometry"])],
                                 "bridge": t.get("bridge") == "yes"})
        elif t.get("railway") == "station" and e["type"] == "node":
            name = t.get("name")
            s = stations.setdefault(name, {"n": name + "역", "pts": [], "lines": set()})
            s["pts"].append(to_xz(e["lat"], e["lon"]))
            for key in ("line", "network"):
                if t.get(key):
                    s["lines"].add(t[key])
        elif (t.get("amenity") in ("restaurant", "cafe", "fast_food", "bar", "pub", "food_court", "ice_cream")
              or t.get("shop") in ("bakery", "convenience", "deli")):
            c = centroid(e)
            if not c or not t.get("name"):
                continue
            x, z = to_xz(*c)
            poi = {"id": f"{e['type'][0]}{e['id']}", "n": t["name"].split("  ")[-1].strip(),
                   "k": poi_kind(t), "x": x, "z": z}
            for src, dst in (("cuisine", "cu"), ("opening_hours", "oh"), ("phone", "ph"), ("contact:phone", "ph"),
                             ("website", "web"), ("brand", "br")):
                if t.get(src):
                    poi[dst] = t[src]
            out["pois"].append(poi)
        else:
            kind = next((v for (k, val), v in AREA_KIND.items() if t.get(k) == val), None)
            if kind:
                for ring in outer_rings(e):
                    p = ring_xz(ring)
                    if len(p) >= 3:
                        out["areas"].append({"k": kind, "p": p})

    for s in stations.values():
        xs = [p[0] for p in s["pts"]]
        zs = [p[1] for p in s["pts"]]
        out["stations"].append({"n": s["n"], "x": round(sum(xs) / len(xs), 1), "z": round(sum(zs) / len(zs), 1)})

    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", help="이미 받아 둔 Overpass JSON 파일")
    ap.add_argument("--save-raw", help="받은 원본을 저장할 경로")
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "data" / "osm.json"))
    a = ap.parse_args()

    raw = json.load(open(a.raw, encoding="utf-8")) if a.raw else fetch()
    if a.save_raw:
        json.dump(raw, open(a.save_raw, "w", encoding="utf-8"), ensure_ascii=False)
    data = convert(raw)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"저장: {a.out}  건물 {len(data['buildings'])} (캠퍼스 {sum(1 for b in data['buildings'] if b.get('c'))}), "
          f"도로 {len(data['roads'])}, 철도 {len(data['rails'])}, 녹지 등 {len(data['areas'])}, "
          f"맛집·편의 {len(data['pois'])}, 역 {[s['n'] for s in data['stations']]}", file=sys.stderr)


if __name__ == "__main__":
    main()
