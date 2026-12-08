#!/usr/bin/env python3
"""Monitor wentylatora FR24: loguje temperature, obroty, wypelnienie, obciazenie i throttling co 5 s,
zapisuje zdarzenia (wlaczenie/wylaczenie wiatraka, zatrzymanie mimo wysterowania, throttling, >=80 C),
uczy model 'obroty -> temperatura' (fan_model.py) i serwuje raport na http://<adres>:5073/
Uruchamiany jako zwykly uzytkownik (kaczmo), nie wymaga roota. Czyta /status z 127.0.0.1:5072."""
import csv, json, os, subprocess, sys, threading, time, urllib.request
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fan_model as fm

PERIOD = 5
KEEP_DAYS = 60
PORT = int(os.environ.get("FANMON_PORT", "5073"))
COLS = ["ts", "temp", "duty", "rpm", "mode", "set_duty", "cpu", "load1", "mhz", "thr", "target", "duty2", "rpm2"]
EVENTS = os.path.join(fm.BASE, "fan-events.log")
lock = threading.Lock()
latest = {}
events = []
model_cache = {"ts": 0, "m": None}
hdr_ok = set()


def api_status():
    return json.load(urllib.request.urlopen("http://127.0.0.1:5072/status", timeout=3))


def cpu_times():
    v = list(map(int, open("/proc/stat").readline().split()[1:9]))
    return sum(v), v[3] + v[4]          # total, idle+iowait


def throttled():
    try:
        out = subprocess.run(["vcgencmd", "get_throttled"], capture_output=True, text=True, timeout=3).stdout
        return int(out.strip().split("=")[1], 16)
    except Exception:
        return 0


def mhz():
    try:
        return int(open("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq").read()) // 1000
    except Exception:
        return 0


def log_event(kind, msg):
    line = "%s %s %s" % (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), kind, msg)
    with lock:
        events.append(line)
        del events[:-300]
    try:
        with open(EVENTS, "a") as f:
            f.write(line + "\n")
    except OSError:
        pass
    print(line, flush=True)


def csv_path(ts):
    return os.path.join(fm.LOGDIR, "fan-%s.csv" % datetime.fromtimestamp(ts).strftime("%Y-%m-%d"))


def append_row(row):
    p = csv_path(row["ts"])
    if os.path.exists(p) and p not in hdr_ok:      # plik ze starym naglowkiem (bez kolumn wiatraka 2) -> osobny plik -b
        try:
            if open(p).readline().strip() != ",".join(COLS):
                p = p.replace(".csv", "-b.csv")
        except OSError:
            pass
    new = not os.path.exists(p)
    with open(p, "a", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(COLS)
        w.writerow([row.get(c, "") for c in COLS])


def cleanup():
    cut = time.time() - KEEP_DAYS * 86400
    for fn in os.listdir(fm.LOGDIR):
        p = os.path.join(fm.LOGDIR, fn)
        if fn.startswith("fan-") and os.path.getmtime(p) < cut:
            os.remove(p)


def sampler():
    prev_t, prev_i = cpu_times()
    prev_duty, low_cnt, stall_on, thr_prev, hot = None, 0, False, 0, False
    prev_duty2 = None
    last_clean = 0
    while True:
        time.sleep(PERIOD)
        ts = int(time.time())
        t, i = cpu_times()
        cpu = 100.0 * (1 - (i - prev_i) / max(1, t - prev_t))
        prev_t, prev_i = t, i
        row = dict(ts=ts, cpu=round(cpu, 1), load1=os.getloadavg()[0], mhz=mhz(), thr=throttled())
        try:
            s = api_status()
            row.update(temp=s["temp"], duty=s["duty"], rpm=s["rpm"], mode=s["mode"], set_duty=s["set_duty"],
                       target=s.get("target", ""), duty2=s.get("duty2", 0), rpm2=s.get("rpm2", 0))
        except Exception as e:
            if latest.get("api_ok", True):
                log_event("API_DOWN", "fan-control nie odpowiada: %s" % str(e)[:60])
            latest["api_ok"] = False
            continue
        if not latest.get("api_ok", True):
            log_event("API_UP", "fan-control znowu odpowiada")
        latest["api_ok"] = True
        if row["temp"] is None:
            continue
        append_row(row)
        with lock:
            latest.update(row)
        d, T = row["duty"], row["temp"]
        if prev_duty is not None:
            if prev_duty == 0 and d > 0:
                log_event("FAN_ON", "temp=%.1f wypelnienie=%d%% cpu=%.0f%%" % (T, d, cpu))
            elif prev_duty > 0 and d == 0:
                log_event("FAN_OFF", "temp=%.1f cpu=%.0f%%" % (T, cpu))
        prev_duty = d
        d2 = row.get("duty2") or 0
        if prev_duty2 is not None:
            if prev_duty2 == 0 and d2 > 0:
                log_event("FAN2_ON", "temp=%.1f wypelnienie=%d%% tryb=%s obroty=%s" % (T, d2, s.get("mode2"), row.get("rpm2")))
            elif prev_duty2 > 0 and d2 == 0:
                log_event("FAN2_OFF", "temp=%.1f tryb=%s" % (T, s.get("mode2")))
        prev_duty2 = d2
        low_cnt = low_cnt + 1 if (d >= 30 and row["rpm"] < 100) else 0
        if low_cnt >= 3 and not stall_on:
            stall_on = True
            log_event("STALL", "wypelnienie %d%% a obroty %d - wiatrak stoi/tacho nie dziala (temp=%.1f)" % (d, row["rpm"], T))
        elif low_cnt == 0 and stall_on:
            stall_on = False
            log_event("STALL_END", "obroty wrocily: %d" % row["rpm"])
        if row["thr"] & 0xE and not (thr_prev & 0xE):
            log_event("THROTTLE", "RPi ogranicza zegar (get_throttled=0x%X) temp=%.1f" % (row["thr"], T))
        elif not (row["thr"] & 0xE) and (thr_prev & 0xE):
            log_event("THROTTLE_END", "ograniczenie zegara ustapilo")
        thr_prev = row["thr"]
        if T >= 80 and not hot:
            hot = True
            log_event("HOT", "temp=%.1f >= 80 C, wypelnienie=%d%%" % (T, d))
        elif T < 77 and hot:
            hot = False
        if time.time() - last_clean > 86400:
            last_clean = time.time()
            cleanup()


def learner():
    while True:
        time.sleep(600)
        try:
            m = fm.learn()
            if m.get("valid"):
                log_event("MODEL", "zaktualizowano model: c=%.3f d=%.3f R2=%.2f okien=%d" % (m["c"], m["d"], m["r2"], m["n"]))
        except Exception as e:
            log_event("MODEL_ERR", str(e)[:80])


def get_model():
    if time.time() - model_cache["ts"] > 60:
        try:
            m = fm.learn(save=False, days=14)
            if not m.get("valid"):                 # slabe swieze dopasowanie -> pokaz zapisany dobry model
                saved = fm.load_model(max_age_days=60)
                if saved:
                    m = dict(saved)
            model_cache["m"] = m
        except Exception as e:
            model_cache["m"] = {"valid": False, "why": str(e)[:80]}
        model_cache["ts"] = time.time()
    return model_cache["m"]


def history(minutes, maxpts=1200):
    rows = fm.read_rows(since=time.time() - minutes * 60)
    k = max(1, len(rows) // maxpts)
    rows = rows[::k]
    return {c: [r.get(c) for r in rows] for c in ("ts", "temp", "duty", "rpm", "cpu")}


def summary(hours=24):
    rows = fm.read_rows(since=time.time() - hours * 3600)
    if not rows:
        return {}
    bins = {}
    for r in rows:
        b = 0 if r["duty"] == 0 else (1 if r["duty"] < 50 else (2 if r["duty"] < 80 else 3))
        bins[b] = bins.get(b, 0) + 1
    n = len(rows)
    return dict(hours=hours, samples=n, tmax=max(r["temp"] for r in rows), tmin=min(r["temp"] for r in rows),
                tavg=round(sum(r["temp"] for r in rows) / n, 1), rpmmax=max(r["rpm"] for r in rows),
                share_off=round(100 * bins.get(0, 0) / n), share_low=round(100 * bins.get(1, 0) / n),
                share_mid=round(100 * bins.get(2, 0) / n), share_high=round(100 * bins.get(3, 0) / n),
                throttled=round(100 * sum(1 for r in rows if r["thr"] & 0xE) / n, 1))


def model_view():
    m = get_model()
    out = dict(m)
    if m.get("valid"):
        cpu = (latest.get("cpu") or 25) / 100.0
        out["cpu_used"] = round(cpu * 100)
        out["table"] = [dict(r=int(r * 100), rpm=int(r * fm.RPM_MAX), t=round(fm.t_eq(m, cpu, r), 1),
                             tau=round(fm.tau_min(m, r), 1)) for r in (0, .25, .5, .75, 1.0)
                        if fm.t_eq(m, cpu, r) is not None]
        if len(out["table"]) >= 2:
            out["gain_c"] = round(out["table"][0]["t"] - out["table"][-1]["t"], 1)
    return out


PAGE = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fan-monitor.html"), encoding="utf-8").read() \
    if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fan-monitor.html")) else "<h1>brak fan-monitor.html</h1>"


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, body, ctype="application/json"):
        b = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        try:
            if u.path == "/":
                page = open(os.path.join(fm.BASE, "fan-monitor.html"), encoding="utf-8").read()
                return self._send(page.encode(), "text/html")
            if u.path == "/api/now":
                with lock:
                    return self._send(dict(latest))
            if u.path == "/api/history":
                return self._send(history(int(q.get("minutes", ["180"])[0])))
            if u.path == "/api/events":
                with lock:
                    return self._send(events[-60:][::-1])
            if u.path == "/api/summary":
                return self._send(summary(int(q.get("hours", ["24"])[0])))
            if u.path == "/api/model":
                return self._send(model_view())
        except Exception as e:
            return self._send({"error": str(e)[:100]})
        self.send_response(404)
        self.end_headers()


def main():
    os.makedirs(fm.LOGDIR, exist_ok=True)
    try:
        events.extend(open(EVENTS).read().splitlines()[-300:])
    except OSError:
        pass
    log_event("START", "fan-monitor uruchomiony (log co %d s, raport :%d)" % (PERIOD, PORT))
    threading.Thread(target=sampler, daemon=True).start()
    threading.Thread(target=learner, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()


if __name__ == "__main__":
    main()
