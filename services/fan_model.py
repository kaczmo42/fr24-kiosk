#!/usr/bin/env python3
"""Model cieplny Raspberry Pi + wentylator, uczony z logu fan-log/fan-*.csv.

Rownanie (dyskretne okna 60 s):  dT/dt = a + b*cpu + c*T + d*T*r
  T   - temperatura [C], cpu - obciazenie 0..1, r - obroty / RPM_MAX (0..1)
  c<0 : naturalne oddawanie ciepla,  d<0 : dodatkowe chlodzenie od wentylatora.
Z tego:  T_rownowagi(cpu, r) = -(a + b*cpu) / (c + d*r),   tau(r) = -1/(c + d*r)  [min].
Wspolczynniki sa w C/min. Wynik zapisywany do fan-model.json (czyta go regulator).
"""
import csv, glob, json, os, time

BASE = "/home/kaczmo/fan-tools"
LOGDIR = "/home/kaczmo/fan-log"
MODEL = BASE + "/fan-model.json"
RPM_MAX = 4300.0
MIN_R2 = 0.5          # slabszy model nie nadpisuje dobrego (np. z testu skokowego)


def read_rows(since=0, until=None, logdir=LOGDIR):
    rows = []
    for fn in sorted(glob.glob(logdir + "/fan-*.csv")):
        try:
            with open(fn) as f:
                for r in csv.DictReader(f):
                    try:
                        ts = int(r["ts"])
                        if ts < since or (until and ts > until) or r["temp"] == "":
                            continue
                        rows.append(dict(ts=ts, temp=float(r["temp"]), duty=int(r["duty"]), rpm=int(r["rpm"]),
                                         mode=r["mode"], cpu=float(r["cpu"]), mhz=int(r["mhz"] or 0),
                                         thr=int(r["thr"] or 0), target=r.get("target", ""),
                                         duty2=int(r.get("duty2") or 0)))
                    except (ValueError, KeyError):
                        continue
        except OSError:
            continue
    return rows


def fit(rows, win=12, stride=2):
    """Regresja najmniejszych kwadratow na oknach ~60 s. Zwraca dict z modelem (valid=True/False)."""
    import numpy as np
    X, Y, RS = [], [], []
    for i in range(0, len(rows) - win, stride):
        w = rows[i:i + win + 1]
        dt = w[-1]["ts"] - w[0]["ts"]
        if dt < win * 3 or dt > win * 8:          # dziury w logu
            continue
        if any(x["thr"] & 0xE for x in w):         # throttling zmienia wytwarzanie ciepla
            continue
        if any(x["rpm"] > 1.15 * RPM_MAX for x in w):  # glitch tachometru
            continue
        if any(x.get("duty2", 0) > 0 for x in w):  # wentylator 2 pracuje - model dotyczy samego wentylatora 1
            continue
        t = np.array([x["ts"] - w[0]["ts"] for x in w], float)
        T = np.array([x["temp"] for x in w], float)
        slope = np.polyfit(t, T, 1)[0] * 60.0      # C/min
        cpu = np.mean([x["cpu"] for x in w]) / 100.0
        r = np.mean([x["rpm"] for x in w]) / RPM_MAX
        Tm = float(T.mean())
        X.append([1.0, cpu, Tm, Tm * r]); Y.append(slope); RS.append(r)
    out = dict(valid=False, n=len(X), ts=int(time.time()))
    if len(X) < 60:
        out["why"] = "za malo danych (%d okien, potrzeba 60)" % len(X)
        return out
    X, Y, RS = np.array(X), np.array(Y), np.array(RS)
    if RS.std() < 0.06:
        out["why"] = "obroty prawie nie zmienialy sie - brak pobudzenia (zrob fan-steptest.py)"
        return out
    lam = 1e-6
    A = X.T @ X + lam * np.eye(4)
    coef = np.linalg.solve(A, X.T @ Y)
    pred = X @ coef
    ss_res = float(((Y - pred) ** 2).sum()); ss_tot = float(((Y - Y.mean()) ** 2).sum()) or 1.0
    a, b, c, d = [float(v) for v in coef]
    out.update(a=a, b=b, c=c, d=d, r2=1 - ss_res / ss_tot, r_min=float(RS.min()), r_max=float(RS.max()),
               r_std=float(RS.std()))
    if not (c < 0 and d < 0):
        out["why"] = "model niefizyczny (c=%.4f d=%.4f) - za malo zroznicowane dane" % (c, d)
        return out
    out["valid"] = True
    return out


def t_eq(m, cpu, r):
    """Temperatura rownowagi przy obciazeniu cpu (0..1) i obrotach r (0..1)."""
    den = m["c"] + m["d"] * r
    return -(m["a"] + m["b"] * cpu) / den if den < 0 else None


def tau_min(m, r):
    den = m["c"] + m["d"] * r
    return -1.0 / den if den < 0 else None


def r_for_target(m, cpu, target):
    """Jakie obroty r (0..1) daja rownowage w temperaturze target (None gdy nieosiagalne -> 1.0)."""
    if target <= 0:
        return None
    r = (-(m["a"] + m["b"] * cpu) / target - m["c"]) / m["d"]
    return max(0.0, min(1.0, r))


def rpm_map(rows):
    """Mapa wypelnienie% -> obroty (mediana ze stabilnych probek) i najnizsze wypelnienie z realnym ruchem."""
    import statistics
    by = {}
    for i in range(3, len(rows)):
        d = rows[i]["duty"]
        if all(rows[i - k]["duty"] == d for k in (1, 2, 3)) and rows[i]["ts"] - rows[i - 3]["ts"] <= 25:
            by.setdefault(d, []).append(rows[i]["rpm"])
    tab = {d: int(statistics.median(v)) for d, v in by.items() if len(v) >= 3}
    moving = [d for d, v in sorted(tab.items()) if v > 150 and d > 0]
    return tab, (min(moving) if moving else None)


def learn(save=True, days=14):
    rows = read_rows(since=time.time() - days * 86400)
    m = fit(rows)
    tab, start_duty = rpm_map(rows)
    m["rpm_by_duty"] = {str(k): v for k, v in sorted(tab.items())}
    m["start_duty"] = start_duty
    if m.get("valid") and m.get("r2", 0) < MIN_R2:
        m["valid"] = False
        m["why"] = "slabe dopasowanie R2=%.2f (< %.1f) - zostaje poprzedni model" % (m["r2"], MIN_R2)
    if save and m.get("valid"):
        tmp = MODEL + ".tmp"
        with open(tmp, "w") as f:
            json.dump(m, f, indent=1)
        os.replace(tmp, MODEL)
    return m


def load_model(max_age_days=10):
    try:
        m = json.load(open(MODEL))
        if m.get("valid") and time.time() - m.get("ts", 0) < max_age_days * 86400:
            return m
    except Exception:
        pass
    return None


if __name__ == "__main__":
    m = learn(save="--dry" not in __import__("sys").argv)
    print(json.dumps(m, indent=1))
