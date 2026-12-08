#!/usr/bin/env python3
"""Sterowanie wentylatorami Raspberry Pi 4B - wersja 3 (adaptacyjna) + wentylator 2 (pendrive USB).

Sprzet:
  wentylator 1: PWM 25 kHz na GPIO18 (pin 12, sprzetowy, dtoverlay=pwm,pin=18,func=2), tacho GPIO23 (pin 16)
  wentylator 2: PWM na GPIO13 (pin 33, kanal PWM1; demon sam przelacza pin: pinctrl set 13 a0), tacho GPIO24 (pin 18, opcjonalne)
API (tylko 127.0.0.1:5072), zgodne z v2:
  GET /status
  POST /set {"mode":"auto"|"manual","duty":0-100,"target":55-78}            -> wentylator 1
  POST /set {"fan":2,"mode":"auto"|"manual","duty":0-100}                    -> wentylator 2

Wentylator 1 (logika w fan_policy.py / fan_model.py, katalog /home/kaczmo/fan-tools): model cieplny + PI + pochodna,
  wygladzanie, uczenie minimalnego wypelnienia; >= 80 C, throttling albo blad czujnika = 100 %.
Wentylator 2 (niezalezny):
  auto   - wlacza sie 100 % dopiero od 75 C, wylacza po spadku do 70 C (min. 60 s pracy),
  manual - suwak 0-100 %; 100 % = 'na stale' i taki stan zostaje takze po restarcie Maliny,
           reczne wylaczenie (0 %) po restarcie wraca do trybu auto. Od 80 C reczny stan < 100 % jest podnoszony do 100 %.
"""
import json, os, signal, subprocess, sys, threading, time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import lgpio

sys.path.insert(0, "/home/kaczmo/fan-tools")
import fan_model as fm
from fan_policy import Policy

PWM_PIN = int(os.environ.get("FAN_PIN", "18"))
TACH_PIN = int(os.environ.get("FAN_TACH_PIN", "23"))
PWM2_GPIO = int(os.environ.get("FAN2_PIN", "13"))
PWM2_ALT = os.environ.get("FAN2_ALT", "a0")          # GPIO13 funkcja ALT0 = PWM1
TACH2_PIN = int(os.environ.get("FAN2_TACH_PIN", "24"))
SAFE_TEMP = 80.0
T2_ON, T2_OFF, MIN_RUN2 = 75.0, 70.0, 60.0
PERIOD = 2
PULSES_PER_REV = 2
PWM_FREQ = 25000
STATE_FILE = "/var/lib/fan-control.json"
LEARNED_FILE = "/var/lib/fan-control-learned.json"
PWMCHIP = "/sys/class/pwm/pwmchip0"

lock = threading.Lock()
state = {"mode": "auto", "duty": 50, "target": 68.0, "mode2": "auto", "duty2": 100}
status = {"temp": None, "duty": 0, "rpm": 0, "pwm_hw": False, "override": False, "ts": 0,
          "reason": "", "ema": None, "rate": 0.0, "ff": 0, "model": False, "min_duty": 32,
          "duty2": 0, "rpm2": 0, "hw2": False, "override2": False, "reason2": "", "tach2": False}
pulses = [0]
pulses2 = [0]


def load_json(path):
    try:
        return json.load(open(path))
    except Exception:
        return {}


def clamp_duty(v, default=0):
    try:
        return max(0, min(100, int(v)))
    except Exception:
        return default


def load_state():
    d = load_json(STATE_FILE)
    if d.get("mode") in ("auto", "manual"):
        state["mode"] = d["mode"]
    state["duty"] = clamp_duty(d.get("duty", 50), 50)
    try:
        state["target"] = max(55.0, min(78.0, float(d.get("target", 68.0))))
    except Exception:
        pass
    if d.get("mode2") in ("auto", "manual"):
        state["mode2"] = d["mode2"]
    state["duty2"] = clamp_duty(d.get("duty2", 100), 100)
    if state["mode2"] == "manual" and state["duty2"] <= 0:
        # reczne wylaczenie wiatraka 2 nie przezywa restartu: po starcie znow dziala automatycznie
        state["mode2"], state["duty2"] = "auto", 100


def save_json(path, obj):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        json.dump(obj, open(path, "w"))
    except Exception:
        pass


def temp_c():
    with open("/sys/class/thermal/thermal_zone0/temp") as f:
        return int(f.read().strip()) / 1000.0


def throttled():
    try:
        out = subprocess.run(["vcgencmd", "get_throttled"], capture_output=True, text=True, timeout=3).stdout
        return int(out.strip().split("=")[1], 16)
    except Exception:
        return 0


def cpu_times():
    v = list(map(int, open("/proc/stat").readline().split()[1:9]))
    return sum(v), v[3] + v[4]


class Pwm:
    """Sprzetowy PWM 25 kHz (sysfs, kanal chan); gdy niedostepny - zwykle wl./wyl. przez GPIO (>= 50 % = wlaczony)."""
    def __init__(self, h, chan, gpio, mux=None):
        self.h, self.chan, self.gpio = h, chan, gpio
        self.hw = False
        self.path = "%s/pwm%d" % (PWMCHIP, chan)
        try:
            if mux:        # przelacz pin na funkcje PWM (dla kanalu 0 robi to dtoverlay w config.txt)
                subprocess.run(["pinctrl", "set", str(gpio), mux], timeout=5, check=False)
            if os.path.isdir(PWMCHIP) and chan < int(open(PWMCHIP + "/npwm").read()):
                if not os.path.isdir(self.path):
                    open(PWMCHIP + "/export", "w").write(str(chan))
                    time.sleep(0.3)
                self._w("period", str(int(1e9 / PWM_FREQ)))
                self._w("duty_cycle", "0")
                self._w("enable", "1")
                self.hw = True
        except Exception as e:
            print("PWM sprzetowy kanal %d niedostepny: %s" % (chan, e), flush=True)
            self.hw = False
        if not self.hw:
            lgpio.gpio_claim_output(h, gpio, 0)

    def _w(self, name, val):
        open(self.path + "/" + name, "w").write(val)

    def set(self, duty):
        duty = max(0, min(100, duty))
        if self.hw:
            self._w("duty_cycle", str(int(1e9 / PWM_FREQ * duty / 100)))
        else:
            lgpio.gpio_write(self.h, self.gpio, 1 if duty >= 50 else 0)


class Fan2:
    """Wentylator 2: niezalezny od wentylatora 1; auto od 75 C, reczny tryb i 'na stale' 100 %."""
    def __init__(self, pwm):
        self.pwm, self.cur, self.started, self.auto_on = pwm, 0, 0.0, False

    def decide(self, now, t, mode, mduty):
        override = False
        if t is None:
            return 100, False, "blad czujnika"
        if mode == "manual":
            want, why = mduty, ("na stale 100%" if mduty >= 100 else "reczny")
            if t >= SAFE_TEMP and want < 100:
                return 100, True, "reczny, ale >= %d C" % SAFE_TEMP
            return want, override, why
        if self.cur > 0 and self.auto_on:     # histereza tylko gdy wlaczyl go tryb auto
            want = 0 if (t <= T2_OFF and now - self.started >= MIN_RUN2) else 100
        else:
            want = 100 if t >= T2_ON else 0
        return want, override, "auto (od %d C)" % T2_ON

    def apply(self, now, want, t, mode):
        if want > 0 and self.cur == 0:
            self.started = now
            if self.pwm.hw and want < 100:
                self.pwm.set(100)
                time.sleep(1.5)
        self.auto_on = (mode == "auto" and want > 0)
        if want != self.cur:
            self.pwm.set(want)
            if abs(want - self.cur) >= 10 or want == 0 or self.cur == 0:
                print("wiatrak2: temp=%s tryb=%s wypelnienie %d%% -> %d%%" % (t, mode, self.cur, want), flush=True)
            self.cur = want


def controller(pwm, pwm2, stop):
    cur, last_t, last_n, last_n2 = 0, time.time(), 0, 0
    fan2 = Fan2(pwm2)
    learned = load_json(LEARNED_FILE)
    min_duty = int(learned.get("min_duty", 32))
    rpm_hist = deque(maxlen=3)
    rpm2_hist = deque(maxlen=3)
    pol = Policy(model=fm.load_model(), MIN_DUTY=min_duty, T_TARGET=state["target"])
    model_ts, stall_cnt, last_raise, on_since = time.time(), 0, 0.0, 0.0
    thr, thr_ts = 0, 0.0
    cpu_prev = cpu_times()
    cpu_pct = 25.0
    while not stop.is_set():
        now = time.time()
        # --- pomiary ---
        try:
            t = temp_c()
        except Exception:
            t = None
        n, n2 = pulses[0], pulses2[0]
        dt = now - last_t
        rpm_raw = int((n - last_n) / PULSES_PER_REV / dt * 60) if dt > 0 else 0
        rpm2_raw = int((n2 - last_n2) / PULSES_PER_REV / dt * 60) if dt > 0 else 0
        last_t, last_n, last_n2 = now, n, n2
        rpm_hist.append(rpm_raw)
        rpm2_hist.append(rpm2_raw)
        rpm = sorted(rpm_hist)[len(rpm_hist) // 2]          # mediana z 3 - odporna na zgubione impulsy
        rpm2 = sorted(rpm2_hist)[len(rpm2_hist) // 2]
        c = cpu_times()
        if c[0] > cpu_prev[0]:
            cpu_pct = 100.0 * (1 - (c[1] - cpu_prev[1]) / (c[0] - cpu_prev[0]))
        cpu_prev = c
        if now - thr_ts > 10:
            thr, thr_ts = throttled(), now
        if now - model_ts > 60:
            pol.model, model_ts = fm.load_model(), now
        with lock:
            mode, mduty, target = state["mode"], state["duty"], state["target"]
            mode2, mduty2 = state["mode2"], state["duty2"]
        pol.p["T_TARGET"] = target

        # --- wentylator 1: decyzja ---
        override, reason = False, ""
        if t is None:
            want, reason = 100, "blad czujnika"
        elif mode == "manual":
            want, reason = mduty, "reczny"
            if t >= SAFE_TEMP and want < 100:
                want, override, reason = 100, True, "reczny, ale >= 80 C"
            pol.on, pol.duty = want > 0, want        # bezszarpnieciowy powrot do auto
            pol.ema = t
        else:
            want, reason = pol.step(now, t, cpu_pct, rpm, thr)
            if want > 0 and not pwm.hw:
                want = 100

        # --- wentylator 1: wykonanie ---
        if want > 0 and cur == 0:
            on_since = now
            if pwm.hw and want < 100:      # rozruch: 1,5 s pelnej mocy
                pwm.set(100)
                time.sleep(1.5)
        if want != cur:
            pwm.set(want)
            if abs(want - cur) >= 10 or want == 0 or cur == 0:
                print("temp=%s tryb=%s wypelnienie %d%% -> %d%% (%s)" % (t, mode, cur, want, reason), flush=True)
            cur = want

        # --- wentylator 2 ---
        want2, override2, reason2 = fan2.decide(now, t, mode2, mduty2)
        fan2.apply(now, want2, t, mode2)

        # --- uczenie: wiatrak 1 staje przy zbyt niskim wypelnieniu -> podnies minimum ---
        if pwm.hw and cur > 0 and cur < 60 and now - on_since > 10 and rpm < 100:
            stall_cnt += 1
        else:
            stall_cnt = 0
        if stall_cnt >= 3 and now - last_raise > 300 and min_duty < 50:
            min_duty += 5
            last_raise, stall_cnt = now, 0
            pol.p["MIN_DUTY"] = min_duty
            save_json(LEARNED_FILE, {"min_duty": min_duty, "ts": int(now)})
            print("UCZENIE: wirnik stanal przy %d%% -> minimalne wypelnienie %d%%" % (cur, min_duty), flush=True)
            pwm.set(100); time.sleep(1.5); pwm.set(cur)

        with lock:
            status.update(temp=None if t is None else round(t, 1), duty=cur, rpm=rpm, pwm_hw=pwm.hw, override=override,
                          ts=int(now), reason=reason, ema=None if pol.ema is None else round(pol.ema, 2),
                          rate=round(pol.rate, 2), ff=int(pol.ff), model=bool(pol.model), min_duty=min_duty,
                          duty2=fan2.cur, rpm2=rpm2, hw2=pwm2.hw, override2=override2, reason2=reason2,
                          tach2=status["tach2"] or n2 > 0)
        stop.wait(PERIOD)
    return cur


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _snapshot(self):
        with lock:
            return dict(ok=True, mode=state["mode"], set_duty=state["duty"], target=state["target"],
                        mode2=state["mode2"], set_duty2=state["duty2"], **status)

    def do_GET(self):
        if self.path.startswith("/status"):
            return self._send(self._snapshot())
        self._send({"ok": False}, 404)

    def do_POST(self):
        if not self.path.startswith("/set"):
            return self._send({"ok": False}, 404)
        try:
            n = int(self.headers.get("Content-Length", 0))
            d = json.loads(self.rfile.read(n) or b"{}")
            with lock:
                if int(d.get("fan", 1)) == 2:                       # wentylator 2
                    if d.get("mode") in ("auto", "manual"):
                        state["mode2"] = d["mode"]
                    if "duty" in d:
                        state["duty2"] = max(0, min(100, int(d["duty"])))
                else:                                               # wentylator 1
                    if d.get("mode") in ("auto", "manual"):
                        state["mode"] = d["mode"]
                    if "duty" in d:
                        state["duty"] = max(0, min(100, int(d["duty"])))
                    if "target" in d:
                        state["target"] = max(55.0, min(78.0, float(d["target"])))
            save_json(STATE_FILE, state)
            self._send(self._snapshot())
        except Exception as e:
            self._send({"ok": False, "error": str(e)[:80]}, 400)


def main():
    load_state()
    h = lgpio.gpiochip_open(0)
    try:
        lgpio.gpio_claim_alert(h, TACH_PIN, lgpio.RISING_EDGE, lgpio.SET_PULL_UP)
        lgpio.callback(h, TACH_PIN, lgpio.RISING_EDGE, lambda *a: pulses.__setitem__(0, pulses[0] + 1))
    except Exception as e:
        print("tachometr 1 niedostepny:", e, flush=True)
    try:
        lgpio.gpio_claim_alert(h, TACH2_PIN, lgpio.RISING_EDGE, lgpio.SET_PULL_UP)
        lgpio.callback(h, TACH2_PIN, lgpio.RISING_EDGE, lambda *a: pulses2.__setitem__(0, pulses2[0] + 1))
    except Exception as e:
        print("tachometr 2 niedostepny:", e, flush=True)
    pwm = Pwm(h, 0, PWM_PIN)
    pwm2 = Pwm(h, 1, PWM2_GPIO, mux=PWM2_ALT)
    print("start v3+wiatrak2: PWM1 sprzetowy=%s PWM2 sprzetowy=%s tryb1=%s cel=%.1f C tryb2=%s/%d%% model=%s" % (
        pwm.hw, pwm2.hw, state["mode"], state["target"], state["mode2"], state["duty2"], bool(fm.load_model())), flush=True)
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    srv = ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("FAN_API_PORT", "5072"))), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        controller(pwm, pwm2, stop)
    finally:
        for p in (pwm, pwm2):
            try:
                p.set(100)       # przy zatrzymaniu uslugi lepiej chlodzic niz nie
            except Exception:
                pass
        srv.shutdown()


if __name__ == "__main__":
    main()
