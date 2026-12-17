#!/usr/bin/env python3
"""버스·전철 노선(경로·정류장)을 OpenStreetMap에서 받아 data/transit.json 으로 변환합니다.

사용법
  python3 scripts/build_transit.py                 # Overpass API에서 새로 받기
  python3 scripts/build_transit.py --raw rel.json  # 받아 둔 Overpass JSON 변환

노선을 바꾸거나 추가하려면 아래 ROUTES 에 OSM relation id 를 적습니다.
(relation id 찾기: https://overpass-turbo.eu 에서
 relation[type=route][route=bus][ref="51"](37.47,126.78,37.50,126.83); out tags;)

데이터 © OpenStreetMap contributors, ODbL 1.0
"""
import argparse
import json
import math
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OSM = json.load(open(ROOT / "data" / "osm.json", encoding="utf-8"))
LAT0, LON0 = OSM["meta"]["center"]
(MIN_X, MIN_Z), (MAX_X, MAX_Z) = OSM["meta"]["extent"]
MARGIN = 350  # 지도 범위 밖으로 조금 더 그려서 화면 끝에서 노선이 끊겨 보이지 않게

# kind: bus | local(완행) | express(급행)
ROUTES = [
    {"id": 18448015, "kind": "bus", "ref": "51"},
    {"id": 9312530, "kind": "bus", "ref": "51"},
    {"id": 18448050, "kind": "bus", "ref": "51-1"},
    {"id": 9312529, "kind": "bus", "ref": "51-1"},
    {"id": 18445260, "kind": "bus", "ref": "51-2"},
    {"id": 9312531, "kind": "bus", "ref": "51-2"},
    {"id": 18268175, "kind": "bus", "ref": "20"},
    {"id": 18268177, "kind": "bus", "ref": "20"},
    {"id": 8691809, "kind": "local", "ref": "1"},    # 소요산 → 인천
    {"id": 8691898, "kind": "local", "ref": "1"},    # 인천 → 소요산
    {"id": 8820538, "kind": "express", "ref": "1"},  # 용산 → 동인천 급행
    {"id": 8820537, "kind": "express", "ref": "1"},  # 동인천 → 용산 급행
]

MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]

M_LON = 111320.0 * math.cos(math.radians(LAT0))
M_LAT = 110574.0


def to_xz(lat, lon):
    return ((lon - LON0) * M_LON, -(lat - LAT0) * M_LAT)


def fetch():
    ids = ",".join(str(r["id"]) for r in ROUTES)
    body = urllib.parse.urlencode({"data": f"[out:json][timeout:160];relation(id:{ids});out geom;"}).encode()
    for url in MIRRORS:
        try:
            print(f"요청: {url}", file=sys.stderr)
            req = urllib.request.Request(url, data=body, headers={"User-Agent": "campus-3d-map/0.1"})
            with urllib.request.urlopen(req, timeout=200) as r:
                data = json.load(r)
            if data.get("elements"):
                return data
        except Exception as ex:
            print(f"  실패: {ex}", file=sys.stderr)
            time.sleep(1)
    raise SystemExit("Overpass 요청 실패")


def stitch(ways):
    """순서대로 놓인 way 들을 방향을 맞춰 하나의 선으로 잇기"""
    path = []
    for w in ways:
        pts = [(p["lat"], p["lon"]) for p in w.get("geometry", []) if p]
        if len(pts) < 2:
            continue
        if not path:
            path = pts
            continue
        end = path[-1]
        if pts[0] == end:
            path += pts[1:]
        elif pts[-1] == end:
            path += pts[::-1][1:]
        elif pts[0] == path[0] and len(path) == len(ways[0].get("geometry", [])):
            path = path[::-1] + pts[1:]          # 첫 way 방향이 반대였던 경우
        elif pts[-1] == path[0] and len(path) == len(ways[0].get("geometry", [])):
            path = path[::-1] + pts[::-1][1:]
        else:
            # 끊긴 곳: 가까운 쪽 끝을 이어 붙임
            d0 = math.dist(end, pts[0])
            d1 = math.dist(end, pts[-1])
            path += pts if d0 <= d1 else pts[::-1]
    return path


def inside(x, z, m=MARGIN):
    return MIN_X - m <= x <= MAX_X + m and MIN_Z - m <= z <= MAX_Z + m


def clip(path):
    """지도 범위(+여유) 안에 들어오는 가장 긴 연속 구간"""
    runs, cur = [], []
    for i, p in enumerate(path):
        if inside(*p):
            if not cur and i > 0:
                cur.append(path[i - 1])
            cur.append(p)
        elif cur:
            cur.append(p)
            runs.append(cur)
            cur = []
    if cur:
        runs.append(cur)
    if not runs:
        return []
    return max(runs, key=lambda r: sum(math.dist(r[i - 1], r[i]) for i in range(1, len(r))))


def project(pt, path, cum):
    """점을 경로에 투영해 경로상 거리(m)와 떨어진 거리를 반환"""
    best = (float("inf"), 0.0)
    for i in range(1, len(path)):
        (ax, az), (bx, bz) = path[i - 1], path[i]
        dx, dz = bx - ax, bz - az
        L2 = dx * dx + dz * dz or 1
        t = max(0.0, min(1.0, ((pt[0] - ax) * dx + (pt[1] - az) * dz) / L2))
        px, pz = ax + t * dx, az + t * dz
        dist = math.hypot(pt[0] - px, pt[1] - pz)
        if dist < best[0]:
            best = (dist, cum[i - 1] + t * math.sqrt(L2))
    return best[1], best[0]


def trim(r):
    """기점·종점 정류장이 범위 안에 있으면 경로를 그 정류장에서 자름 (차고지 진입로 등 제외)"""
    st = r["stops"]
    if r["kind"] != "bus" or not st:
        return
    d0 = st[0]["d"] if st[0]["n"] == r.get("from") else 0
    d1 = st[-1]["d"] if st[-1]["n"] == r.get("to") else r["len"]
    if d0 == 0 and d1 == r["len"]:
        return
    path, out, acc = r["path"], [], 0.0

    def lerp(a, b, t):
        return [round(a[0] + (b[0] - a[0]) * t, 1), round(a[1] + (b[1] - a[1]) * t, 1)]
    for i in range(1, len(path)):
        a, b = path[i - 1], path[i]
        L = math.dist(a, b)
        if acc + L >= d0 and acc <= d1 and L > 0:
            if not out:
                out.append(lerp(a, b, max(0, (d0 - acc) / L)))
            out.append(b if acc + L <= d1 else lerp(a, b, (d1 - acc) / L))
        acc += L
    r["path"] = out
    r["len"] = round(d1 - d0, 1)
    for s_ in st:
        s_["d"] = round(s_["d"] - d0, 1)


def convert(raw):
    rels = {e["id"]: e for e in raw["elements"] if e["type"] == "relation"}
    out = {"meta": {"attribution": "© OpenStreetMap contributors (ODbL)",
                    "osm_base": raw.get("osm3s", {}).get("timestamp_osm_base")},
           "routes": []}
    for spec in ROUTES:
        r = rels.get(spec["id"])
        if not r:
            print(f"없음: relation {spec['id']}", file=sys.stderr)
            continue
        t = r["tags"]
        ways = [m for m in r["members"] if m["type"] == "way" and m.get("role", "") in ("", "forward", "backward")]
        full = [to_xz(la, lo) for la, lo in stitch(ways)]
        stop_nodes = [m for m in r["members"] if m["type"] == "node" and "stop" in m.get("role", "")]
        # way 를 잇다 보면 방향이 뒤집힐 수 있음 → 정류장 순서(relation 순서)와 맞춤
        if len(full) >= 2 and len(stop_nodes) >= 2:
            fc = [0.0]
            for i in range(1, len(full)):
                fc.append(fc[-1] + math.dist(full[i - 1], full[i]))
            seq = [project(to_xz(m["lat"], m["lon"]), full, fc)[0] for m in stop_nodes]
            if sum(b < a for a, b in zip(seq, seq[1:])) > len(seq) / 2:
                full.reverse()
        path = clip(full)
        if len(path) < 2:
            continue
        cum = [0.0]
        for i in range(1, len(path)):
            cum.append(cum[-1] + math.dist(path[i - 1], path[i]))
        stops, seen = [], set()
        for k, m in enumerate(stop_nodes):
            x, z = to_xz(m["lat"], m["lon"])
            if not inside(x, z, 0):
                continue
            d, off = project((x, z), path, cum)
            if off > 60:
                continue
            key = round(d / 15)
            if key in seen:
                continue
            seen.add(key)
            s = {"node": m["ref"], "d": round(d, 1), "x": round(x, 1), "z": round(z, 1)}
            # 이름 없는 정류장: 노선의 기점/종점이면 relation 의 from/to 로
            if k == 0 and t.get("from"):
                s["end"] = t["from"]
            elif k == len(stop_nodes) - 1 and t.get("to"):
                s["end"] = t["to"]
            stops.append(s)
        stops.sort(key=lambda s: s["d"])
        out["routes"].append({
            "id": spec["id"], "kind": spec["kind"], "ref": spec["ref"],
            "from": t.get("from"), "to": t.get("to"), "name": t.get("name"),
            "len": round(cum[-1], 1),
            "path": [[round(x, 1), round(z, 1)] for x, z in path],
            "stops": stops,
        })
    return out


def fill_stop_names(out):
    """정류장 노드 이름 채우기 (Overpass 에 노드 태그 요청)"""
    ids = sorted({s["node"] for r in out["routes"] for s in r["stops"]})
    if not ids:
        return
    body = urllib.parse.urlencode({"data": f"[out:json][timeout:60];node(id:{','.join(map(str, ids))});out tags;"}).encode()
    for url in MIRRORS:
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": "campus-3d-map/0.1"})
            with urllib.request.urlopen(req, timeout=90) as r:
                names = {e["id"]: e.get("tags", {}).get("name") for e in json.load(r)["elements"]}
            for r_ in out["routes"]:
                for s in r_["stops"]:
                    if names.get(s["node"]):
                        s["n"] = names[s["node"]]
            return
        except Exception as ex:
            print(f"  정류장 이름 실패: {ex}", file=sys.stderr)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw")
    ap.add_argument("--names", help="정류장 이름 JSON (Overpass node 응답) — 없으면 Overpass 에 요청")
    ap.add_argument("--out", default=str(ROOT / "data" / "transit.json"))
    a = ap.parse_args()
    raw = json.load(open(a.raw, encoding="utf-8")) if a.raw else fetch()
    out = convert(raw)
    if a.names:
        names = {e["id"]: e.get("tags", {}).get("name") for e in json.load(open(a.names, encoding="utf-8"))["elements"]}
        for r in out["routes"]:
            for s in r["stops"]:
                if names.get(s["node"]):
                    s["n"] = names[s["node"]]
    else:
        fill_stop_names(out)
    for r in out["routes"]:
        for s in r["stops"]:
            s.setdefault("n", s.pop("end", None)) if "n" not in s else s.pop("end", None)
        r["stops"] = [s for s in r["stops"] if s.get("n")]
        trim(r)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    for r in out["routes"]:
        print(f"{r['kind']:8} {r['ref']:5} → {r['to']}: {r['len']:.0f}m, 정류장 {len(r['stops'])} "
              f"({', '.join(s.get('n', '?') for s in r['stops'][:4])}…)", file=sys.stderr)


if __name__ == "__main__":
    main()
