#!/usr/bin/env python3
"""
Lokalny serwer proxy odczytujący stan baterii z UPS HAT (czujnik INA219) i
podający go stronie WWW pod adresem http://127.0.0.1:5000/api/battery

ZAŁOŻENIE (proszę zweryfikować): ten skrypt zakłada, że plik INA219.py w tym
samym katalogu ma standardowy interfejs używany przez Waveshare UPS HAT / UPS
HAT (B) / UPS HAT (C) i większość klonów opartych na tym samym kodzie:

    ina219 = INA219(addr=0x42)
    ina219.getBusVoltage_V()   -> napięcie w V
    ina219.getCurrent_mA()     -> prąd w mA (dodatni = ładowanie, ujemny = pobór z baterii)

Jeśli Twój INA219.py ma inne nazwy metod albo inny adres I2C, zmień to poniżej
w sekcji KONFIGURACJA i w funkcji read_battery().

Wzór na procent naładowania (dokładnie taki, jak w oficjalnym przykładzie
Waveshare dla UPS HAT z 2x ogniwem 18650, napięcie znamionowe ~6-8.4V):
    procent = (napięcie_V - 6) / 2.4 * 100

Jeśli Twoja bateria ma inne napięcie znamionowe (np. pojedyncze ogniwo 1S
zamiast 2S), popraw stałe BATTERY_MIN_V / BATTERY_MAX_V niżej.

Wymaga tylko standardowej biblioteki Pythona dla samego serwera HTTP — ale
oczywiście wymaga Twojego pliku INA219.py (i tego, co on wymaga, np. smbus2)
w tym samym katalogu.
"""

import os
import sys
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ---------------- KONFIGURACJA ----------------
I2C_ADDR = int(os.environ.get("BATTERY_I2C_ADDR", "0x42"), 16)  # niektóre warianty HAT używają 0x43
BATTERY_MIN_V = float(os.environ.get("BATTERY_MIN_V", "6.0"))   # napięcie przy 0% (domyślnie: 2x 18650)
BATTERY_MAX_V = float(os.environ.get("BATTERY_MAX_V", "8.4"))   # napięcie przy 100%
CHARGE_CURRENT_THRESHOLD_MA = float(os.environ.get("CHARGE_THRESHOLD_MA", "50"))  # powyżej tego = ładowanie
PORT = int(os.environ.get("BATTERY_PROXY_PORT", "5063"))

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

_ina219 = None
_import_error = None
try:
    from INA219 import INA219  # Twój plik INA219.py z tego samego katalogu
    _ina219 = INA219(addr=I2C_ADDR)
except Exception as e:
    _import_error = str(e)


def read_battery():
    if _ina219 is None:
        return None, "Nie można załadować INA219.py: " + (_import_error or "nieznany błąd")

    try:
        bus_voltage = _ina219.getBusVoltage_V()
        current_mA = _ina219.getCurrent_mA()
    except Exception as e:
        return None, "Błąd odczytu z czujnika INA219: " + str(e)

    span = BATTERY_MAX_V - BATTERY_MIN_V
    percent = (bus_voltage - BATTERY_MIN_V) / span * 100 if span > 0 else 0
    percent = max(0, min(100, percent))

    charging = current_mA > CHARGE_CURRENT_THRESHOLD_MA

    return {
        "percent": round(percent, 1),
        "voltage": round(bus_voltage, 2),
        "current_mA": round(current_mA, 1),
        "charging": charging,
    }, None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.end_headers()

    def do_GET(self):
        if self.path.startswith("/api/battery"):
            data, error = read_battery()
            out = {"ok": error is None, "error": error, "data": data}
            self._send_json(out, 200 if data is not None else 502)
        else:
            self._send_json({"error": "not found"}, 404)


def main():
    if _ina219 is None:
        print("UWAGA: nie udało się załadować INA219.py (" + str(_import_error) + ")")
        print("Serwer wystartuje, ale /api/battery będzie zwracać błąd, dopóki to nie zostanie poprawione.")
    print("Proxy baterii nasluchuje na http://127.0.0.1:%d/api/battery" % PORT)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.serve_forever()


if __name__ == "__main__":
    main()
