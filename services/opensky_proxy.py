#!/usr/bin/env python3
"""Lokalny proxy do adsb.fi (open data) - zwraca dane w formacie zgodnym z OpenSky,
zeby istniejacy panel (lesnica-panel.html) dzialal bez zmian w logice rysowania.

Endpointy:
  GET  /api/states              -> {ok, error, data:{time, states}, source}
  GET  /api/center              -> {lat, lon}
  GET  /api/center?lat=&lon=    -> zapisuje punkt bazowy (opensky_center.json)
"""
import os, json, time, math, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CENTER_FILE = os.path.join(os.path.expanduser("~"), "opensky_center.json")
DEFAULT_LAT = 51.1272
DEFAULT_LON = 16.8778
RADIUS_KM = 40
DIST_NM = max(1, int(round(RADIUS_KM / 1.852)))   # ~22 NM
PORT = int(os.environ.get("ADSB_PROXY_PORT", "5057"))
BASE_URL = "https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{dist}"

_cache = {"data": None, "ts": 0.0, "min_interval": 0.5}
_center = {"lat": DEFAULT_LAT, "lon": DEFAULT_LON}

def load_center():
    global _center
    try:
        with open(CENTER_FILE) as f:
            c = json.load(f)
        if isinstance(c, dict) and "lat" in c and "lon" in c:
            _center["lat"] = float(c["lat"])
            _center["lon"] = float(c["lon"])
    except Exception:
        pass

def save_center(lat, lon):
    global _center
    _center["lat"] = float(lat)
    _center["lon"] = float(lon)
    try:
        with open(CENTER_FILE, "w") as f:
            json.dump({"lat": _center["lat"], "lon": _center["lon"]}, f)
    except Exception:
        pass

def fetch_adsb():
    global _cache
    now = time.time()
    if _cache["data"] is not None and (now - _cache["ts"]) < _cache["min_interval"]:
        return _cache["data"], None
    url = BASE_URL.format(lat=_center["lat"], lon=_center["lon"], dist=DIST_NM)
    _cache["ts"] = time.time()   # moment startu fetcha
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "lesnica-radar/1.0", "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            raw = resp.read().decode("utf-8", "replace")
        d = json.loads(raw)
        ac = d.get("ac") or []
        _cache["data"] = ac
        return ac, None
    except urllib.error.HTTPError as e:
        if _cache["data"] is not None:
            return _cache["data"], "adsb.fi: HTTP %d (cache)" % e.code
        return None, "adsb.fi: HTTP %d" % e.code
    except Exception as e:
        if _cache["data"] is not None:
            return _cache["data"], "adsb.fi: %s (cache)" % str(e)
        return None, "adsb.fi: %s" % str(e)

def to_state(a, now_ts):
    hexcode = (a.get("hex") or "").strip().lower()
    if not hexcode:
        return None
    lat = a.get("lat")
    lon = a.get("lon")
    if lat is None or lon is None:
        return None
    flight = (a.get("flight") or "").strip() or hexcode
    reg = (a.get("r") or a.get("desc") or "").strip()
    alt_baro = a.get("alt_baro")
    on_ground = (alt_baro == "ground")
    baro_m = 0.0 if on_ground else (float(alt_baro) * 0.3048 if alt_baro is not None else None)
    geo_alt = a.get("alt_geom")
    geo_m = float(geo_alt) * 0.3048 if geo_alt is not None else None
    gs = a.get("gs")
    velocity_ms = float(gs) * 0.514444 if gs is not None else None
    track = a.get("track")
    if track is None:
        track = a.get("mag_heading") or 0
    baro_rate = a.get("baro_rate")
    vr_ms = float(baro_rate) * 0.00508 if baro_rate is not None else None
    squawk = a.get("squawk")
    seen = a.get("seen")
    last_contact = (now_ts - float(seen)) if seen is not None else now_ts
    return [
        hexcode,
        flight,
        reg,
        None,
        int(last_contact),
        float(lon),
        float(lat),
        baro_m,
        bool(on_ground),
        velocity_ms,
        float(track),
        vr_ms,
        None,
        geo_m,
        squawk,
        0,
        0,
    ]

class H(BaseHTTPRequestHandler):
    def _send_json(self, obj, code=200):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?")[0]
        qs = {}
        if "?" in self.path:
            for part in self.path.split("?", 1)[1].split("&"):
                if "=" in part:
                    k, v = part.split("=", 1)
                    qs[k] = v
        if path == "/api/center":
            if "lat" in qs and "lon" in qs:
                try:
                    lat = float(qs["lat"]); lon = float(qs["lon"])
                    save_center(lat, lon)
                    self._send_json({"ok": True, "lat": _center["lat"], "lon": _center["lon"]})
                    return
                except Exception as e:
                    self._send_json({"ok": False, "error": str(e)}, 400)
                    return
            self._send_json({"lat": _center["lat"], "lon": _center["lon"]})
            return
        if path == "/api/states":
            ac, err = fetch_adsb()
            now_ts = time.time()
            states = []
            if ac:
                for a in ac:
                    s = to_state(a, now_ts)
                    if s is not None:
                        states.append(s)
            wrapper = {
                "ok": err is None,
                "error": err,
                "source": "adsb.fi",
                "accounts_configured": 0,
                "data": {"time": int(now_ts), "states": states},
            }
            self._send_json(wrapper)
            return
        self._send_json({"error": "not found"}, 404)

    def log_message(self, *a):
        pass

if __name__ == "__main__":
    load_center()
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
PYEOF
instructions: "Local proxy fetching adsb.fi open data and converting to OpenSky-like states"