#!/usr/bin/env python3
"""Polityka sterowania obrotami wiatraka FR24 (czysta logika, bez sprzetu - da sie ja symulowac).

Idea:
  1. predykcja z nauczonego modelu (fan_model.py): jakie obroty daja rownowage w temperaturze docelowej
     przy biezacym obciazeniu CPU (feed-forward),
  2. regulator PI koryguje blad modelu, a skladnik pochodnej (tempo wzrostu C/min) reaguje z wyprzedzeniem,
  3. cicho: wygladzony pomiar (czujnik ma skok 0,5 C), histereza wl./wyl., wolne zmniejszanie obrotow,
     brak mielenia obrotami przy kazdej zmianie odczytu,
  4. bezpiecznie: >= T_FULL, throttling albo blad czujnika = 100 %.
Wejscie: step(now, temp, cpu_pct, rpm, thr) -> (wypelnienie 0..100, powod)."""
import math
from collections import deque

DEFAULT_RPM = {0: 0, 30: 330, 35: 500, 40: 720, 50: 1200, 60: 1860, 80: 3150, 100: 4100}
RPM_MAX = 4300.0


class Policy:
    def __init__(self, model=None, **kw):
        p = dict(T_TARGET=68.0, T_ON=70.0, T_OFF=64.0, T_FULL=80.0, MIN_DUTY=32, MIN_RUN=60.0,
                 KP=6.0, KI=0.04, KD=4.0, FF_W=0.8, UP_STEP=8, DOWN_STEP=2, EMA_TAU=10.0, PERIOD=2.0)
        p.update(kw)
        self.p = p
        self.model = model
        self.ema = None
        self.hist = deque()           # (t, temp) z ostatnich 45 s
        self.I = 0.0
        self.on = False
        self.t_on = 0.0
        self.duty = 0
        self.rate = 0.0
        self.ff = 0.0
        self.cpu_ema = None

    # --- model: wymagane obroty -> wypelnienie ---
    def _rpm_table(self):
        tab = dict(DEFAULT_RPM)
        if self.model and self.model.get("rpm_by_duty"):
            for k, v in self.model["rpm_by_duty"].items():
                if int(k) > 0 and v > 0:
                    tab[int(k)] = v
        pts = sorted(tab.items())
        mono, last = [], -1
        for d, r in pts:                 # wymus monotonicznosc (szum tachometru)
            last = max(last, r)
            mono.append((d, last))
        return mono

    def duty_for_rpm(self, rpm):
        pts = self._rpm_table()
        if rpm <= pts[0][1]:
            return 0
        for (d0, r0), (d1, r1) in zip(pts, pts[1:]):
            if rpm <= r1:
                return d0 + (d1 - d0) * (rpm - r0) / max(1, r1 - r0)
        return 100

    def feedforward(self, cpu_frac):
        m = self.model
        if not m or not m.get("valid"):
            return None
        den_ok = m["d"] < 0 and m["c"] < 0
        if not den_ok:
            return None
        r = (-(m["a"] + m["b"] * cpu_frac) / self.p["T_TARGET"] - m["c"]) / m["d"]
        r = max(0.0, min(1.0, r))
        return self.duty_for_rpm(r * RPM_MAX)

    def _slope(self):
        if len(self.hist) < 6:
            return 0.0
        t0 = self.hist[0][0]
        n = len(self.hist)
        mt = sum(t - t0 for t, _ in self.hist) / n
        mv = sum(v for _, v in self.hist) / n
        num = sum((t - t0 - mt) * (v - mv) for t, v in self.hist)
        den = sum((t - t0 - mt) ** 2 for t, _ in self.hist) or 1.0
        return num / den * 60.0          # C/min

    def step(self, now, temp, cpu_pct, rpm, thr=0):
        p = self.p
        if temp is None:
            self.duty, self.on = 100, True
            return 100, "blad czujnika"
        a = 1 - math.exp(-p["PERIOD"] / p["EMA_TAU"])
        self.ema = temp if self.ema is None else self.ema + a * (temp - self.ema)
        self.cpu_ema = cpu_pct if self.cpu_ema is None else self.cpu_ema + 0.1 * (cpu_pct - self.cpu_ema)
        self.hist.append((now, temp))
        while self.hist and now - self.hist[0][0] > 60:
            self.hist.popleft()
        self.rate = self._slope()
        T, err = self.ema, self.ema - p["T_TARGET"]

        if temp >= p["T_FULL"] + 2 or T >= p["T_FULL"] or (thr & 0xE):
            self._go(now, 100, bump=True)
            return 100, "bezpieczenstwo (temp/throttling)"

        ff = self.feedforward(self.cpu_ema / 100.0)
        self.ff = ff if ff is not None else 0.0
        w = p["FF_W"] if ff is not None else 0.0
        boost = p["KD"] * (self.rate - 1.0) if (self.rate > 1.2 and err > 0) else 0.0

        if not self.on:
            if T >= p["T_ON"] or (T >= p["T_ON"] - 2 and self.rate > 1.0):
                u0 = max(p["MIN_DUTY"], w * self.ff + p["KP"] * err + boost)
                self.I = 0.0
                self._go(now, u0, bump=False)
                return self.duty, "start (T>=%.0f)" % p["T_ON"]
            self.duty = 0
            return 0, "chlodno"

        # --- praca: PI + feed-forward + pochodna ---
        u_nom = w * self.ff + p["KP"] * err + self.I + boost
        sat_hi = u_nom >= 100
        sat_lo = u_nom <= p["MIN_DUTY"]
        if not ((sat_hi and err > 0) or (sat_lo and err < 0)):
            self.I = max(-30.0, min(30.0, self.I + p["KI"] * err * p["PERIOD"]))
        u = w * self.ff + p["KP"] * err + self.I + boost
        if T <= p["T_OFF"] and u <= p["MIN_DUTY"] and now - self.t_on >= p["MIN_RUN"] and self._can_stop():
            self.on, self.duty, self.I = False, 0, 0.0
            return 0, "wylaczenie (T<=%.0f)" % p["T_OFF"]
        u = max(p["MIN_DUTY"], min(100.0, u))
        # wygladzanie: martwa strefa 2 % wokol zadanej wartosci, szybko w gore, wolno w dol
        if abs(u - self.duty) < 2 and u not in (100, p["MIN_DUTY"]):
            u = self.duty
        elif u > self.duty:
            u = min(u, self.duty + p["UP_STEP"] * (3 if T >= p["T_FULL"] - 3 else 1))
        else:
            u = max(u, self.duty - p["DOWN_STEP"])
        self.duty = int(round(u))
        return self.duty, "PI ff=%d I=%+.0f rate=%+.1f" % (self.ff, self.I, self.rate)

    def _can_stop(self):
        """Wylaczaj tylko, gdy bez wiatraka temperatura (wg modelu) i tak nie wroci powyzej progu wlaczenia."""
        m = self.model
        if not m or not m.get("valid") or self.cpu_ema is None:
            return True
        den = m["c"]
        if den >= 0:
            return True
        t_eq0 = -(m["a"] + m["b"] * self.cpu_ema / 100.0) / den
        return t_eq0 < self.p["T_ON"] - 1.5

    def _go(self, now, duty, bump):
        if not self.on:
            self.on, self.t_on = True, now
        self.duty = int(round(max(0, min(100, duty))))
