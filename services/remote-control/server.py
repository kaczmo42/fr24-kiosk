#!/usr/bin/env python3
"""
remote-control/server.py
-------------------------
Maly serwer posredniczacy miedzy kioskiem LESNICA RADAR (uruchomionym
lokalnie w Chromium na Raspberry Pi) a strona-pilotem otwierana z telefonu
w tej samej sieci Wi-Fi.

Architektura:

    [kiosk w Chromium]  <--WS ws://127.0.0.1:5070/ws?role=kiosk-->  [ten serwer]  <--WS ws://<IP_Pi>:5070/ws?role=pilot-->  [telefon]
                                                                          |
                                                                    GET /  -> pilot.html

Serwer sam NIE odtwarza radia i nie steruje jasnoscia - tylko przekazuje
komunikaty JSON miedzy kioskiem a pilotem oraz trzyma ostatni znany stan,
zeby nowo podlaczony pilot od razu widzial aktualna sytuacje.

Wymaga dwoch zaleznosci:
    pip3 install aiohttp zeroconf --break-system-packages

Uruchomienie:
    python3 server.py

Domyslnie nasluchuje na 0.0.0.0:5070 (widoczne w calej sieci Wi-Fi, w tym
z karty wlan1). Patrz README.md w tym katalogu po instrukcje autostartu.
"""

from __future__ import annotations

import asyncio
import glob
import json
import logging
import os
import pwd
import socket
import subprocess
from pathlib import Path

from aiohttp import web, WSMsgType
from zeroconf import ServiceInfo
from zeroconf.asyncio import AsyncZeroconf

HOST = "0.0.0.0"
PORT = 5070
PILOT_HTML_PATH = Path(__file__).parent / "pilot.html"

# Uzytkownik, na ktorym dziala sesja graficzna (labwc) na Pi - potrzebny
# tylko do wlaczenia menedzera Bluetooth jako osobnego okna (patrz
# get_wayland_env() nizej). Zmien, jesli uzywasz innej nazwy uzytkownika.
KIOSK_USER = "kaczmo"

# Typ uslugi mDNS, po ktorym aplikacja na telefonie (albo dowolne inne
# narzedzie do przegladania Bonjour/mDNS) moze ZNALEZC ten serwer w sieci
# lokalnej BEZ znajomosci adresu IP ani nazwy hosta - dziala tak samo w
# kazdej sieci Wi-Fi, do ktorej akurat podlaczysz Pi (dom, hotel, biuro...).
MDNS_SERVICE_TYPE = "_radarpilot._tcp.local."

# Statyczne pliki PWA (manifest, service worker, ikony) - serwowane wprost
# spod tego samego katalogu co server.py, zeby telefon mogl "zainstalowac"
# panel jako aplikacje na ekranie glownym.
STATIC_ASSETS = {
    "/manifest.json": ("manifest.json", "application/manifest+json"),
    "/sw.js": ("sw.js", "application/javascript"),
    "/icon-192.png": ("icon-192.png", "image/png"),
    "/icon-512.png": ("icon-512.png", "image/png"),
    "/icon-192-maskable.png": ("icon-192-maskable.png", "image/png"),
    "/icon-512-maskable.png": ("icon-512-maskable.png", "image/png"),
}

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("remote-control")

# Jeden kiosk (ostatnie polaczenie wygrywa - przydatne po przeladowaniu
# strony w Chromium), dowolna liczba pilotow (np. kilka telefonow naraz).
kiosk_ws: web.WebSocketResponse = None
pilot_wss: set = set()
last_state: dict = {}


async def handle_index(request: web.Request) -> web.Response:
    if not PILOT_HTML_PATH.exists():
        return web.Response(text="Brak pilot.html obok server.py", status=500)
    return web.Response(
        text=PILOT_HTML_PATH.read_text(encoding="utf-8"),
        content_type="text/html",
        charset="utf-8",
    )


def get_local_ip() -> str:
    """Zwraca lokalny adres IP interfejsu, przez ktory Pi laczy sie z siecia
    (np. wlan1) - bez wysylania zadnych danych na zewnatrz. Standardowa
    sztuczka: otwarcie gniazda UDP do dowolnego publicznego adresu tylko
    po to, zeby system wybral wlasciwy interfejs wyjsciowy; polaczenie
    nigdy faktycznie nie wysyla pakietu."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


CORS_HEADERS = {"Access-Control-Allow-Origin": "*"}


@web.middleware
async def cors_preflight_middleware(request: web.Request, handler):
    """Kiosk laduje strone z http://127.0.0.1:8080, a zapytania do tego
    serwera ida na port 5070 - dla przegladarki to inny "origin". Zwykle
    GET-y (np. /ip, /bluetooth/status) to tzw. "simple requests" i CORS im
    nie przeszkadza, ale POST-y z naglowkiem "Content-Type: application/json"
    (pair/connect/remove/scan/open) NIE sa "proste" - przegladarka najpierw
    wysyla zapytanie OPTIONS ("preflight"), pytajac o pozwolenie, i dopiero
    po pozytywnej odpowiedzi wysyla faktyczny POST. Bez tej obslugi
    przegladarka dostawala 405 na sam preflight i WLASCIWY POST nigdy nawet
    nie byl wysylany - stad przyciski Paruj/Polacz/Usun nic nie robily,
    mimo ze same funkcje po stronie serwera dzialaly poprawnie."""
    if request.method == "OPTIONS":
        return web.Response(status=200, headers={
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Max-Age": "3600",
        })
    response = await handler(request)
    response.headers.setdefault("Access-Control-Allow-Origin", "*")
    return response


async def handle_ip(request: web.Request) -> web.Response:
    # Naglowek CORS: kiosk laduje strone z http://127.0.0.1:8080, a to
    # zapytanie idzie do portu 5070 - to dla przegladarki inne "origin",
    # wiec bez tego naglowka fetch() zostalby zablokowany.
    return web.json_response(
        {"ip": get_local_ip(), "port": PORT},
        headers=CORS_HEADERS,
    )


def _bt_run(args: list, timeout: float = 6.0) -> str:
    """Uruchamia polecenie bluetoothctl/systemowe i zwraca jego stdout jako
    tekst. Rzuca wyjatek przy bledzie/przekroczeniu czasu - wywolujacy kod
    lapie to i zwraca sensowny blad do przegladarki, zamiast wywalac caly
    serwer."""
    result = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    return result.stdout


def bt_action(args: list, timeout: float = 15.0) -> tuple:
    """Wykonuje jedno polecenie bluetoothctl (pair/connect/disconnect/remove/
    trust) jako pojedyncze wywolanie argv - nowsze bluetoothctl (BlueZ 5.65+,
    a taki jest na pewno w Debianie 13 "trixie") obsluguje te podkomendy
    bezposrednio z linii polecen, bez potrzeby sesji interaktywnej. Zwraca
    (czy_sukces, polaczony_stdout_i_stderr) do pokazania w razie bledu."""
    try:
        result = subprocess.run(
            ["bluetoothctl"] + args, capture_output=True, text=True, timeout=timeout
        )
        return result.returncode == 0, (result.stdout + result.stderr)
    except (FileNotFoundError, subprocess.TimeoutExpired, subprocess.SubprocessError) as exc:
        return False, str(exc)


def bt_list_devices() -> list:
    """Lista WSZYSTKICH znanych urzadzen Bluetooth - sparowanych oraz tych
    dopiero co wykrytych skanowaniem, ale jeszcze niesparowanych - wraz ze
    statusem polaczenia i parowania. Dziala przez zwykle, systemowe
    bluetoothctl - nie wymaga sesji graficznej ani dostepu do Waylanda (w
    przeciwienstwie do otwarcia pelnego menedzera nizej), bo bluetoothctl
    rozmawia z bluetoothd przez systemowy D-Bus."""
    devices = []
    try:
        raw = _bt_run(["bluetoothctl", "devices"])
    except (FileNotFoundError, subprocess.TimeoutExpired, subprocess.SubprocessError):
        return devices

    for line in raw.splitlines():
        parts = line.strip().split(" ", 2)
        if len(parts) < 3 or parts[0] != "Device":
            continue
        mac, name = parts[1], parts[2]
        connected = False
        paired = False
        try:
            info = _bt_run(["bluetoothctl", "info", mac], timeout=4.0)
            connected = "Connected: yes" in info
            paired = "Paired: yes" in info
        except (subprocess.TimeoutExpired, subprocess.SubprocessError):
            pass
        devices.append({"mac": mac, "name": name, "connected": connected, "paired": paired})

    # kolejnosc: polaczone -> sparowane (ale nie polaczone) -> tylko wykryte
    devices.sort(key=lambda d: (not d["connected"], not d["paired"]))
    return devices


async def handle_bluetooth_status(request: web.Request) -> web.Response:
    loop = asyncio.get_event_loop()
    # bluetoothctl to kilka sekund blokujacych podprocesow - odpalamy w
    # osobnym watku, zeby nie zamrozic calego serwera (i innych polaczen
    # WebSocket) na ten czas.
    devices = await loop.run_in_executor(None, bt_list_devices)
    return web.json_response({"devices": devices}, headers=CORS_HEADERS)


async def handle_bluetooth_scan(request: web.Request) -> web.Response:
    """Wlacza skanowanie na 8 sekund (--timeout samo je wylacza), potem
    zwraca odswiezona liste - nowo wykryte urzadzenia pojawia sie w niej
    jako niesparowane. Wymaga stosunkowo swiezego bluetoothctl (BlueZ
    5.65+); w Debianie 13 "trixie" jest na pewno wystarczajaco nowy."""
    loop = asyncio.get_event_loop()

    def _scan():
        try:
            subprocess.run(
                ["bluetoothctl", "--timeout", "8", "scan", "on"],
                capture_output=True, text=True, timeout=12,
            )
        except (FileNotFoundError, subprocess.TimeoutExpired, subprocess.SubprocessError):
            pass
        return bt_list_devices()

    devices = await loop.run_in_executor(None, _scan)
    return web.json_response({"devices": devices}, headers=CORS_HEADERS)


async def _bt_mac_action_endpoint(request: web.Request, args_builder) -> web.Response:
    """Wspolna obsluga dla pair/connect/disconnect/remove - wszystkie
    przyjmuja {"mac": "..."} w JSON i roznia sie tylko poleceniem
    bluetoothctl do wykonania."""
    try:
        data = await request.json()
    except Exception:
        return web.json_response({"ok": False, "error": "zly JSON"}, status=400, headers=CORS_HEADERS)

    mac = data.get("mac")
    if not mac:
        return web.json_response({"ok": False, "error": "brak pola mac"}, status=400, headers=CORS_HEADERS)

    args = args_builder(mac)
    loop = asyncio.get_event_loop()
    ok, out = await loop.run_in_executor(None, lambda: bt_action(args))
    log.info("bluetooth %s -> ok=%s | %s", " ".join(args), ok, out.strip().replace("\n", " | "))
    return web.json_response({"ok": ok, "log": out[-500:]}, headers=CORS_HEADERS)


async def handle_bluetooth_pair(request: web.Request) -> web.Response:
    # pair + trust + connect w jednym tapnieciu - "trust" jest wazne, zeby
    # urzadzenie polaczylo sie samo przy kolejnym wlaczeniu (np. glosnik po
    # wlaczeniu zasilania), bez ponownego parowania za kazdym razem.
    try:
        data = await request.json()
    except Exception:
        return web.json_response({"ok": False, "error": "zly JSON"}, status=400, headers=CORS_HEADERS)

    mac = data.get("mac")
    if not mac:
        return web.json_response({"ok": False, "error": "brak pola mac"}, status=400, headers=CORS_HEADERS)

    loop = asyncio.get_event_loop()

    def _pair():
        bt_action(["pairable", "on"], timeout=6.0)
        ok_pair, out_pair = bt_action(["pair", mac])
        bt_action(["trust", mac])
        ok_connect, out_connect = bt_action(["connect", mac])
        try:
            bonded = "Bonded: yes" in _bt_run(["bluetoothctl", "info", mac], timeout=4.0)
        except Exception:
            bonded = None
        log.info("bluetooth bond %s -> Bonded=%s (yes = po restarcie Pi glosnik polaczy sie sam)", mac, bonded)
        return ok_pair or ok_connect, (out_pair + "\n" + out_connect)

    ok, out = await loop.run_in_executor(None, _pair)
    log.info("bluetooth pair %s -> ok=%s | %s", mac, ok, out.strip().replace("\n", " | "))
    return web.json_response({"ok": ok, "log": out[-500:]}, headers=CORS_HEADERS)


async def handle_bluetooth_connect(request: web.Request) -> web.Response:
    try:
        data = await request.json()
    except Exception:
        return web.json_response({"ok": False, "error": "zly JSON"}, status=400, headers=CORS_HEADERS)

    action = data.get("action")
    if action not in ("connect", "disconnect"):
        return web.json_response({"ok": False, "error": "action musi byc connect/disconnect"}, status=400, headers=CORS_HEADERS)

    return await _bt_mac_action_endpoint(request, lambda mac: [action, mac])


async def handle_bluetooth_remove(request: web.Request) -> web.Response:
    return await _bt_mac_action_endpoint(request, lambda mac: ["remove", mac])


def get_wayland_env() -> dict:
    """Zmienne srodowiskowe potrzebne, zeby aplikacja GUI (blueman-manager)
    odpalona z tego serwera (dzialajacego jako oddzielna usluga systemd,
    POZA sesja graficzna uzytkownika) w ogole wiedziala, do ktorego
    kompozytora Wayland (labwc) sie podlaczyc. Bez tego dostalibysmy blad
    "cannot open display" mimo ze sesja graficzna dziala normalnie."""
    uid = pwd.getpwnam(KIOSK_USER).pw_uid
    runtime_dir = f"/run/user/{uid}"
    candidates = sorted(glob.glob(os.path.join(runtime_dir, "wayland-*")))
    wayland_display = os.path.basename(candidates[0]) if candidates else "wayland-0"
    return {
        "XDG_RUNTIME_DIR": runtime_dir,
        "WAYLAND_DISPLAY": wayland_display,
        "HOME": pwd.getpwnam(KIOSK_USER).pw_dir,
    }


def bt_is_manager_running() -> bool:
    try:
        result = subprocess.run(["pgrep", "-x", "blueman-manager"], capture_output=True, timeout=3.0)
        return result.returncode == 0
    except (subprocess.TimeoutExpired, subprocess.SubprocessError):
        return False


def kill_blueman_applet() -> None:
    """blueman-applet (ikonka/powiadomienia w tle, osobna rzecz od
    blueman-manager) potrafi po rozlaczeniu urzadzenia zostawic na ekranie
    okienko, ktore samo sie nie zamyka - najpewniej dlatego, ze labwc nie ma
    wlasciwego demona powiadomien, wiec blueman nie ma jak ich poprawnie
    "wygasic". Nie jest nam do niczego potrzebny (menedzerem sterujemy
    bezposrednio, na zadanie, przez /bluetooth/open), wiec go po prostu
    nie wpuszczamy."""
    try:
        subprocess.run(["pkill", "-x", "blueman-applet"], capture_output=True, timeout=3.0)
    except (subprocess.TimeoutExpired, subprocess.SubprocessError, FileNotFoundError):
        pass


async def blueman_applet_guard(app: web.Application) -> None:
    """Zabija blueman-applet od razu przy starcie serwera, a potem co 30s w
    tle - na wypadek gdyby cos innego (np. D-Bus service activation przy
    zdarzeniu Bluetooth) probowalo go wskrzesic."""
    kill_blueman_applet()

    async def _loop():
        while True:
            await asyncio.sleep(30)
            kill_blueman_applet()

    app["blueman_guard_task"] = asyncio.create_task(_loop())


async def stop_blueman_applet_guard(app: web.Application) -> None:
    task = app.get("blueman_guard_task")
    if task:
        task.cancel()


async def handle_bluetooth_open(request: web.Request) -> web.Response:
    headers = {"Access-Control-Allow-Origin": "*"}
    if bt_is_manager_running():
        return web.json_response({"ok": True, "already_open": True}, headers=headers)

    try:
        env = os.environ.copy()
        env.update(get_wayland_env())
        subprocess.Popen(
            ["blueman-manager"],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except FileNotFoundError:
        return web.json_response(
            {"ok": False, "error": "blueman-manager nie jest zainstalowany (sudo apt install blueman)"},
            status=500,
            headers=headers,
        )
    except Exception as exc:
        log.exception("Nie udalo sie otworzyc blueman-manager")
        return web.json_response({"ok": False, "error": str(exc)}, status=500, headers=headers)

    return web.json_response({"ok": True, "already_open": False}, headers=headers)


async def handle_static(request: web.Request) -> web.Response:
    filename, content_type = STATIC_ASSETS[request.path]
    path = Path(__file__).parent / filename
    if not path.exists():
        return web.Response(status=404, text="brak pliku: " + filename)
    return web.Response(body=path.read_bytes(), content_type=content_type)


async def broadcast_to_pilots(message: dict) -> None:
    if not pilot_wss:
        return
    data = json.dumps(message)
    dead = set()
    for ws in pilot_wss:
        try:
            await ws.send_str(data)
        except (ConnectionResetError, RuntimeError):
            dead.add(ws)
    pilot_wss.difference_update(dead)


async def send_to_kiosk(message: dict) -> None:
    global kiosk_ws
    if kiosk_ws is None:
        return
    try:
        await kiosk_ws.send_str(json.dumps(message))
    except (ConnectionResetError, RuntimeError):
        kiosk_ws = None


async def handle_ws(request: web.Request) -> web.WebSocketResponse:
    global kiosk_ws
    role = request.query.get("role", "pilot")
    ws = web.WebSocketResponse(heartbeat=25)
    await ws.prepare(request)

    if role == "kiosk":
        kiosk_ws = ws
        log.info("kiosk polaczony")
    else:
        pilot_wss.add(ws)
        log.info("pilot polaczony (razem: %d)", len(pilot_wss))
        # nowy pilot od razu dostaje ostatni znany stan, jesli jest
        if last_state:
            await ws.send_str(json.dumps(last_state))

    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            try:
                data = json.loads(msg.data)
            except json.JSONDecodeError:
                continue

            if role == "kiosk" and data.get("type") == "state":
                last_state.clear()
                last_state.update(data)
                await broadcast_to_pilots(data)
            elif role == "kiosk" and data.get("type") == "log":
                log.info("kiosk audio-log: %s", data.get("event"))
            elif role != "kiosk" and data.get("type") == "cmd":
                log.info("cmd od pilota (%s): %s", request.remote, data)
                await send_to_kiosk(data)
    finally:
        if role == "kiosk":
            if kiosk_ws is ws:
                kiosk_ws = None
            log.info("kiosk rozlaczony")
        else:
            pilot_wss.discard(ws)
            log.info("pilot rozlaczony (razem: %d)", len(pilot_wss))

    return ws



# ---------- Wi-Fi (NetworkManager / nmcli) — tylko z localhost (panel kiosku) ----------
def _nm(args, timeout=15):
    try:
        r = subprocess.run(["nmcli"] + args, capture_output=True, text=True, timeout=timeout)
        return r.returncode == 0, (r.stdout + r.stderr)
    except (FileNotFoundError, subprocess.TimeoutExpired, subprocess.SubprocessError) as e:
        return False, str(e)


def _nm_split(line):
    """nmcli -t oddziela pola dwukropkiem, a dwukropek w tekscie poprzedza ukosnikiem."""
    parts, cur, esc = [], "", False
    for ch in line:
        if esc:
            cur += ch; esc = False
        elif ch == "\\":
            esc = True
        elif ch == ":":
            parts.append(cur); cur = ""
        else:
            cur += ch
    parts.append(cur)
    return parts


def wifi_iface():
    _, out = _nm(["-t", "-f", "DEVICE,TYPE,STATE", "dev"])
    best = None
    for ln in out.splitlines():
        p = _nm_split(ln)
        if len(p) >= 3 and p[1] == "wifi" and p[2] != "unmanaged":
            if p[2].startswith("connected"):
                return p[0]
            best = best or p[0]
    return best


def wifi_saved():
    """{ssid: nazwa profilu} dla zapisanych sieci Wi-Fi."""
    _, out = _nm(["-t", "-f", "NAME,TYPE", "connection", "show"])
    saved = {}
    for ln in out.splitlines():
        p = _nm_split(ln)
        if len(p) >= 2 and p[1] == "802-11-wireless":
            _, ssid = _nm(["-g", "802-11-wireless.ssid", "connection", "show", "id", p[0]])
            saved[ssid.strip() or p[0]] = p[0]
    return saved


def wifi_status():
    iface = wifi_iface()
    if not iface:
        return {"iface": None, "current": None, "signal": None, "networks": []}
    saved = wifi_saved()
    _, out = _nm(["-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "dev", "wifi", "list", "ifname", iface, "--rescan", "no"])
    nets, current, csig = {}, None, None
    for ln in out.splitlines():
        p = _nm_split(ln)
        if len(p) < 4 or not p[1]:
            continue
        inuse = p[0].strip() == "*"
        ssid, sig = p[1], (int(p[2]) if p[2].isdigit() else 0)
        n = nets.get(ssid)
        if n is None or inuse or (not n["inuse"] and sig > n["signal"]):
            nets[ssid] = {"ssid": ssid, "signal": sig, "secure": p[3].strip() not in ("", "--"),
                          "inuse": inuse, "saved": ssid in saved}
        if inuse:
            current, csig = ssid, sig
    order = sorted(nets.values(), key=lambda n: (not n["inuse"], -n["signal"]))
    return {"iface": iface, "current": current, "signal": csig, "networks": order}


FX_DIR = Path(__file__).resolve().parent / "fx"


async def handle_fx_thumb(request: web.Request) -> web.StreamResponse:
    """Miniatury efektów (viz_*.jpg / idle_*.jpg) dla aplikacji."""
    import re as _re
    name = request.match_info.get("name", "")
    if not _re.fullmatch(r"(viz|idle)_[a-z0-9_]+\.jpg", name):
        return web.Response(status=404)
    f = FX_DIR / name
    if not f.is_file():
        return web.Response(status=404)
    return web.FileResponse(f, headers={"Cache-Control": "public, max-age=86400", **CORS_HEADERS})


TRAFFIC_RADIUS_KM = 20.0   # korki tylko w obrebie okregu lotow (jak promien obserwacji samolotow)
TRAFFIC_CENTER = (51.1272, 16.8778)


def _tile_ll(z, x, y):
    import math as _m
    n = 2.0 ** z
    lon = x / n * 360.0 - 180.0
    lat = _m.degrees(_m.atan(_m.sinh(_m.pi * (1 - 2 * y / n))))
    return lat, lon


def _dist_km(lat, lon):
    import math as _m
    return _m.hypot((lat - TRAFFIC_CENTER[0]) * 111.2, (lon - TRAFFIC_CENTER[1]) * 111.2 * _m.cos(_m.radians(TRAFFIC_CENTER[0])))


def _traffic_tile_state(z, x, y):
    """'out' = caly kafelek poza okregiem, 'in' = caly w srodku, 'edge' = przecina brzeg okregu."""
    ds = []
    for i in range(5):
        for j in range(5):
            lat, lon = _tile_ll(z, x + i / 4.0, y + j / 4.0)
            ds.append(_dist_km(lat, lon))
    if min(ds) > TRAFFIC_RADIUS_KM * 1.05 and not _tile_has_center(z, x, y):
        return "out"
    if max(ds) <= TRAFFIC_RADIUS_KM:
        return "in"
    return "edge"


def _tile_has_center(z, x, y):
    la0, lo0 = _tile_ll(z, x, y)
    la1, lo1 = _tile_ll(z, x + 1, y + 1)
    return la1 <= TRAFFIC_CENTER[0] <= la0 and lo0 <= TRAFFIC_CENTER[1] <= lo1


_EMPTY_PNG = None


def _empty_png():
    global _EMPTY_PNG
    if _EMPTY_PNG is None:
        import io
        from PIL import Image
        b = io.BytesIO(); Image.new("RGBA", (256, 256), (0, 0, 0, 0)).save(b, "PNG"); _EMPTY_PNG = b.getvalue()
    return _EMPTY_PNG


def _traffic_restyle(png: bytes, z=None, x=None, y=None, edge=False) -> bytes:
    """Cienkie, czerwonawe linie: kolory TomTom (zolty/pomaranczowy/czerwony) -> jeden odcien czerwieni o sile zaleznej od spowolnienia, linie chudsze o 1 px."""
    try:
        import io
        from PIL import Image, ImageFilter
        im = Image.open(io.BytesIO(png)).convert("RGBA")
        px = im.load()
        w, h = im.size
        for yy in range(h):
            for xx in range(w):
                r, g, b, al = px[xx, yy]
                if al == 0:
                    continue
                if edge:   # kafelek na brzegu okregu: wycinamy to, co jest dalej niz promien
                    lat, lon = _tile_ll(z, x + (xx + 0.5) / w, y + (yy + 0.5) / h)
                    if _dist_km(lat, lon) > TRAFFIC_RADIUS_KM:
                        px[xx, yy] = (0, 0, 0, 0)
                        continue
                sev = 1.0 - min(1.0, g / 230.0)          # zolty (g wysokie) = lekkie, czerwony (g niskie) = duze spowolnienie
                px[xx, yy] = (236, 70, 62, int(al * (0.30 + 0.65 * sev)))
        alpha = im.getchannel("A").filter(ImageFilter.MinFilter(3))
        im.putalpha(alpha)
        out = io.BytesIO()
        im.save(out, "PNG", optimize=True)
        return out.getvalue()
    except Exception:
        return png


_trams = {}   # promien (km) -> {"t": czas, "data": lista}
TRAM_HOME = (51.1272, 16.8778)   # srodek mapy (jak HOME w panelu)
TRAM_RADIUS_KM = 5.0


async def handle_trams(request: web.Request) -> web.Response:
    """Tramwaje Wroclawia na zywo (otwarte API zbiorkom.live, typ 0 = tramwaj) w promieniu 5 km od stacji; odswiezane najwyzej co 8 s."""
    import time as _time, math as _math
    now = _time.time()
    try:
        rkm = float(request.query.get("r", "5"))
    except Exception:
        rkm = 5.0
    rkm = 20.0 if rkm >= 12 else 5.0       # tylko dwa zasiegi: 5 km albo cale miasto (20 km); dane pobierane dopiero na zadanie
    try:
        hlat = float(request.query.get("lat", TRAM_HOME[0])); hlon = float(request.query.get("lon", TRAM_HOME[1]))
        if not (-85 <= hlat <= 85 and -180 <= hlon <= 180):
            raise ValueError
    except Exception:
        hlat, hlon = TRAM_HOME
    key = (rkm, round(hlat, 3), round(hlon, 3))
    if len(_trams) > 20:
        _trams.clear()
    c = _trams.setdefault(key, {"t": 0.0, "data": []})
    if now - c["t"] > 1.8:
        try:
            import aiohttp
            dlat = rkm / 111.2
            dlon = rkm / (111.2 * _math.cos(_math.radians(hlat)))
            bbox = "%.5f,%.5f,%.5f,%.5f" % (hlon - dlon, hlat - dlat, hlon + dlon, hlat + dlat)
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8)) as sess:
                async with sess.get("https://api.zbiorkom.live/api6-open/wroclaw/positions/" + bbox,
                                    headers={"User-Agent": "FR24-station-hobby/1.0 (private, non-commercial)"}) as r:
                    j = await r.json(content_type=None)
            out = []
            for p in j.get("positions", []):
                v = p.get("vehicle") or {}
                if str(v.get("type")) != "0":
                    continue
                loc = p.get("location") or []
                if len(loc) != 2:
                    continue
                lo, la = loc
                if _math.hypot((la - hlat) * 111.2, (lo - hlon) * 111.2 * _math.cos(_math.radians(la))) > rkm:
                    continue
                age = now - (p.get("timestamp") or 0) / 1000.0
                if age > 120 or age < -60:
                    continue
                out.append({"l": str(p.get("routeName") or "?"), "lat": round(la, 6), "lon": round(lo, 6),
                            "age": round(age), "id": v.get("id"), "b": p.get("bearing")})
            c.update(t=now, data=out)
        except Exception:
            if now - c["t"] > 120:
                c["data"] = []
    return web.json_response({"ok": True, "trams": c["data"]}, headers=CORS_HEADERS)


_trains = {"t": 0.0, "data": []}
_train_hist = {}   # id -> lista (ts_ms, lat, lon) ostatnich roznych odczytow


async def handle_trains(request: web.Request) -> web.Response:
    """Pociagi na zywo (otwarte API zbiorkom.live, kanal pkp, typ 2) w promieniu 25 km od srodka mapy; odswiezane najwyzej co 5 s."""
    import time as _time, math as _math
    now = _time.time()
    try:
        hlat = float(request.query.get("lat", TRAM_HOME[0])); hlon = float(request.query.get("lon", TRAM_HOME[1]))
        if not (-85 <= hlat <= 85 and -180 <= hlon <= 180):
            raise ValueError
    except Exception:
        hlat, hlon = TRAM_HOME
    rkm = 25.0
    key = (round(hlat, 2), round(hlon, 2))
    if _trains.get("k") != key:
        _trains.update(k=key, t=0.0, data=[])
    if now - _trains["t"] > 1.8:
        try:
            import aiohttp
            dlat = rkm / 111.2
            dlon = rkm / (111.2 * _math.cos(_math.radians(hlat)))
            bbox = "%.5f,%.5f,%.5f,%.5f" % (hlon - dlon, hlat - dlat, hlon + dlon, hlat + dlat)
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8)) as sess:
                async with sess.get("https://api.zbiorkom.live/api6-open/pkp/positions/" + bbox,
                                    headers={"User-Agent": "FR24-station-hobby/1.0 (private, non-commercial)"}) as r:
                    j = await r.json(content_type=None)
            out = []
            for p in j.get("positions", []):
                v = p.get("vehicle") or {}
                if str(v.get("type")) != "2":
                    continue
                loc = p.get("location") or []
                if len(loc) != 2:
                    continue
                lo, la = loc
                age = now - (p.get("timestamp") or 0) / 1000.0
                if age > 180 or age < -60:
                    continue
                vid = str(v.get("id")) + "_" + str(p.get("routeName"))
                ts = p.get("timestamp") or 0
                hh = _train_hist.setdefault(vid, [])
                if not hh or ts > hh[-1][0]:
                    hh.append((ts, la, lo))
                    del hh[:-5]
                vn = ve = None
                if len(hh) >= 2:
                    # predkosc z najstarszego odczytu nie starszego niz 150 s do najnowszego
                    base = hh[-1]
                    ref = None
                    for h0 in hh[:-1]:
                        if base[0] - h0[0] <= 150000:
                            ref = h0; break
                    if ref is not None and base[0] - ref[0] >= 4000:
                        dt = (base[0] - ref[0]) / 1000.0
                        dn = (base[1] - ref[1]) * 111200.0
                        de = (base[2] - ref[2]) * 111200.0 * _math.cos(_math.radians(base[1]))
                        dd = _math.hypot(dn, de)
                        if dd > 25 and dd / dt < 75:
                            vn, ve = dn / dt, de / dt
                        elif dd <= 25:
                            vn, ve = 0.0, 0.0
                out.append({"l": str(p.get("routeName") or "?"), "ag": str(v.get("agency") or ""), "h": p.get("headsign") or "",
                            "lat": round(la, 6), "lon": round(lo, 6), "age": round(age), "id": v.get("id"),
                            "b": p.get("bearing"), "d": round((p.get("delay") or 0) / 1000.0),
                            "vn": None if vn is None else round(vn, 2), "ve": None if ve is None else round(ve, 2)})
            if len(_train_hist) > 400:
                _train_hist.clear()
            _trains.update(t=now, data=out)
        except Exception:
            if now - _trains["t"] > 120:
                _trains["data"] = []
    return web.json_response({"ok": True, "trains": _trains["data"]}, headers=CORS_HEADERS)



_traffic_cache = {}   # (z,x,y) -> (czas, bajty)


async def handle_traffic_tile(request: web.Request) -> web.Response:
    """Kafelki natężenia ruchu (TomTom, tylko spowolnienia) dla mapy lotów; klucz zostaje na stacji, kafelki w pamięci 3 min."""
    import time as _time
    try:
        z = int(request.match_info["z"]); x = int(request.match_info["x"]); y = int(request.match_info["y"])
    except Exception:
        return web.Response(status=404)
    if not (0 <= z <= 22 and 0 <= x < 2 ** z and 0 <= y < 2 ** z):
        return web.Response(status=404)
    state = _traffic_tile_state(z, x, y)
    if state == "out":
        return web.Response(body=_empty_png(), content_type="image/png", headers={"Cache-Control": "public, max-age=3600"})
    key = (z, x, y)
    now = _time.time()
    hit = _traffic_cache.get(key)
    if hit and now - hit[0] < 180:
        return web.Response(body=hit[1], content_type="image/png", headers={"Cache-Control": "public, max-age=120"})
    try:
        import aiohttp
        k = open(os.path.expanduser("~/.tomtom-key")).read().strip()
        url = "https://api.tomtom.com/traffic/map/4/tile/flow/relative-delay/%d/%d/%d.png?key=%s" % (z, x, y, k)
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=6)) as sess:
            async with sess.get(url) as r:
                if r.status != 200:
                    return web.Response(status=502)
                data = await r.read()
    except Exception:
        if hit:
            return web.Response(body=hit[1], content_type="image/png")
        return web.Response(status=502)
    import asyncio as _aio
    data = await _aio.get_event_loop().run_in_executor(None, _traffic_restyle, data, z, x, y, state == "edge")
    if len(_traffic_cache) > 600:
        _traffic_cache.clear()
    _traffic_cache[key] = (now, data)
    return web.Response(body=data, content_type="image/png", headers={"Cache-Control": "public, max-age=120"})


def _wifi_guard(request):
    if request.remote not in ("127.0.0.1", "::1"):
        return web.json_response({"ok": False, "error": "tylko z kiosku"}, status=403, headers=CORS_HEADERS)
    return None


async def handle_wifi_status(request: web.Request) -> web.Response:
    deny = _wifi_guard(request)
    if deny:
        return deny
    data = await asyncio.get_event_loop().run_in_executor(None, wifi_status)
    return web.json_response(data, headers=CORS_HEADERS)


async def handle_wifi_scan(request: web.Request) -> web.Response:
    deny = _wifi_guard(request)
    if deny:
        return deny
    loop = asyncio.get_event_loop()

    def _rescan():
        iface = wifi_iface()
        if iface:
            _nm(["dev", "wifi", "rescan", "ifname", iface], 10)

    await loop.run_in_executor(None, _rescan)
    await asyncio.sleep(4)
    data = await loop.run_in_executor(None, wifi_status)
    return web.json_response(data, headers=CORS_HEADERS)


async def handle_wifi_connect(request: web.Request) -> web.Response:
    deny = _wifi_guard(request)
    if deny:
        return deny
    try:
        data = await request.json()
    except Exception:
        return web.json_response({"ok": False, "error": "zly JSON"}, status=400, headers=CORS_HEADERS)
    ssid, pw = str(data.get("ssid") or ""), str(data.get("password") or "")
    if not ssid or ssid.startswith("-"):
        return web.json_response({"ok": False, "error": "zla nazwa sieci"}, status=400, headers=CORS_HEADERS)

    def _go():
        iface = wifi_iface()
        if not iface:
            return False, "brak karty Wi-Fi"
        saved = wifi_saved()
        if ssid in saved and not pw:
            args = ["-w", "30", "connection", "up", "id", saved[ssid], "ifname", iface]
        else:
            args = ["-w", "30", "dev", "wifi", "connect", ssid, "ifname", iface] + (["password", pw] if pw else [])
        return _nm(args, 40)

    ok, out = await asyncio.get_event_loop().run_in_executor(None, _go)
    log.info("wifi connect %r -> ok=%s", ssid, ok)   # hasla nie logujemy
    return web.json_response({"ok": ok, "error": "" if ok else out.strip()[-200:]}, headers=CORS_HEADERS)


async def handle_wifi_forget(request: web.Request) -> web.Response:
    deny = _wifi_guard(request)
    if deny:
        return deny
    try:
        ssid = str((await request.json()).get("ssid") or "")
    except Exception:
        return web.json_response({"ok": False, "error": "zly JSON"}, status=400, headers=CORS_HEADERS)

    def _go():
        st = wifi_status()
        if ssid == st.get("current"):
            return False, "nie mozna usunac aktywnej sieci"
        prof = wifi_saved().get(ssid)
        if not prof:
            return False, "siec nie jest zapisana"
        return _nm(["connection", "delete", "id", prof])

    ok, out = await asyncio.get_event_loop().run_in_executor(None, _go)
    return web.json_response({"ok": ok, "error": "" if ok else out.strip()[-200:]}, headers=CORS_HEADERS)


async def handle_system_poweroff(request: web.Request) -> web.Response:
    """Bezpieczne wyłączenie systemu (jak „Zamknij” w Raspberry Pi OS). Tylko z kiosku (localhost)."""
    deny = _wifi_guard(request)
    if deny:
        return deny

    def _go():
        try:
            r = subprocess.run(["systemctl", "poweroff", "--no-ask-password"], capture_output=True, text=True, timeout=20)
            return r.returncode == 0, (r.stdout + r.stderr).strip()
        except Exception as e:
            return False, str(e)

    ok, out = await asyncio.get_event_loop().run_in_executor(None, _go)
    log.info("poweroff z panelu -> ok=%s", ok)
    return web.json_response({"ok": ok, "error": "" if ok else out[-200:]}, headers=CORS_HEADERS)


EQ_FILE = os.path.join(os.path.expanduser("~"), "eq_settings.json")


async def handle_eq(request: web.Request) -> web.Response:
    """Zapamiętane ustawienia korektora graficznego (przeżywają restart). Tylko z kiosku."""
    deny = _wifi_guard(request)
    if deny:
        return deny
    if request.method == "POST":
        try:
            data = await request.json()
            gains = [int(max(-12, min(12, round(float(g))))) for g in (data.get("gains") or [])][:16]
        except Exception:
            return web.json_response({"ok": False, "error": "zle dane"}, status=400, headers=CORS_HEADERS)
        with open(EQ_FILE, "w") as f:
            json.dump({"gains": gains}, f)
        return web.json_response({"ok": True, "gains": gains}, headers=CORS_HEADERS)
    try:
        with open(EQ_FILE) as f:
            gains = json.load(f).get("gains", [])
    except Exception:
        gains = []
    return web.json_response({"ok": True, "gains": gains}, headers=CORS_HEADERS)


_cpu_prev = None


def _cpu_pct():
    global _cpu_prev
    with open("/proc/stat") as f:
        vals = list(map(int, f.readline().split()[1:]))
    idle, total = vals[3] + vals[4], sum(vals)
    prev, _cpu_prev = _cpu_prev, (idle, total)
    if not prev or total - prev[1] <= 0:
        return None
    return round(100.0 * (1 - (idle - prev[0]) / (total - prev[1])))


async def handle_fan_status(request: web.Request) -> web.Response:
    deny = _wifi_guard(request)
    if deny:
        return deny

    def _go():
        import urllib.request as _u
        return json.loads(_u.urlopen("http://127.0.0.1:5072/status", timeout=3).read())
    try:
        d = await asyncio.get_event_loop().run_in_executor(None, _go)
    except Exception as e:
        d = {"ok": False, "error": str(e)[:80]}
    return web.json_response(d, headers=CORS_HEADERS)


async def handle_fan_set(request: web.Request) -> web.Response:
    deny = _wifi_guard(request)
    if deny:
        return deny
    try:
        body = await request.json()
    except Exception:
        body = {}

    def _go():
        import urllib.request as _u
        req = _u.Request("http://127.0.0.1:5072/set", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}, method="POST")
        return json.loads(_u.urlopen(req, timeout=3).read())
    try:
        d = await asyncio.get_event_loop().run_in_executor(None, _go)
    except Exception as e:
        d = {"ok": False, "error": str(e)[:80]}
    return web.json_response(d, headers=CORS_HEADERS)


async def handle_system_stats(request: web.Request) -> web.Response:
    deny = _wifi_guard(request)
    if deny:
        return deny
    temp = mhz = None
    try:
        temp = int(open("/sys/class/thermal/thermal_zone0/temp").read()) / 1000.0
    except Exception:
        pass
    try:
        mhz = int(open("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq").read()) // 1000
    except Exception:
        pass
    return web.json_response({"ok": True, "temp": temp, "cpu": _cpu_pct(), "mhz": mhz}, headers=CORS_HEADERS)


_dht = {"temp": None, "hum": None, "t": 0.0}
_dht_hist = []
DHT_T_OFFSET = -1.8   # surowy 25,0 -> wzorzec 23,2 (06.11.2026 20:00)
DHT_H_OFFSET = -5.0   # surowe 49 -> wzorzec 44 (06.11.2026 20:00)


def _dht_loop():
    """Czyta czujnik DHT11 (sterownik IIO, GPIO22) co 5 s; błędy chwilowe ignoruje. Surowe wartosci, bez korekt."""
    import glob as _glob
    import time as _time
    while True:
        try:
            base = None
            for pth in _glob.glob("/sys/bus/iio/devices/iio:device*"):
                try:
                    if "dht11" in open(pth + "/name").read():
                        base = pth
                        break
                except Exception:
                    pass
            if base:
                t_raw = int(open(base + "/in_temp_input").read().strip()) / 1000.0
                h_raw = int(open(base + "/in_humidityrelative_input").read().strip()) / 1000.0
                # DHT11 co jakiś czas zwraca śmieci (np. 11,2 °C / 158 %): odrzucamy odczyty spoza zakresu,
                # a z reszty bierzemy medianę z ostatnich 7 próbek, żeby wartość nie skakała.
                if -10 <= t_raw <= 50 and 0 <= h_raw <= 100:
                    _dht_hist.append((t_raw, h_raw))
                    del _dht_hist[:-7]
                    ts = sorted(x[0] for x in _dht_hist); hs = sorted(x[1] for x in _dht_hist)
                    t = ts[len(ts) // 2] + DHT_T_OFFSET      # stała poprawka (jeden punkt odniesienia), °C
                    h = max(0.0, min(100.0, hs[len(hs) // 2] + DHT_H_OFFSET))   # stała poprawka, punkty %RH
                    _dht.update(temp=round(t, 1), hum=round(h, 1), t=_time.time())
        except Exception:
            pass
        _time.sleep(5)


import threading as _threading
_threading.Thread(target=_dht_loop, daemon=True).start()


def _bt_pairable_worker():
    """BlueZ 5.8x startuje z adapterem NIE-pairable (w kernelu brak flagi
    "bondable"). Wtedy parowanie konczy sie "Paired: yes, Bonded: no" -
    klucz laczenia NIE jest zapisywany na dysku, wiec po restarcie Pi
    glosnik (ktory klucz pamieta) nie moze sie polaczyc. Dlatego po starcie
    wlaczamy pairable (adapter bywa gotowy z opoznieniem - stad petla)."""
    import time as _t
    for _ in range(60):
        ok, out = bt_action(["pairable", "on"], timeout=8.0)
        if ok and "succeeded" in out.lower():
            log.info("bluetooth: pairable on (klucze parowania beda zapisywane)")
            return
        _t.sleep(3)
    log.warning("bluetooth: nie udalo sie wlaczyc pairable")


_threading.Thread(target=_bt_pairable_worker, daemon=True).start()


_metar_cache = {"t": 0.0, "body": b"[]"}


async def handle_metar(request: web.Request) -> web.Response:
    """Przekazuje METAR lotniska Wroclaw-Strachowice (EPWR) z aviationweather.gov - przegladarka kiosku blokuje CORS. Cache 2 min."""
    deny = _wifi_guard(request)
    if deny:
        return deny
    import time as _time
    import asyncio as _asyncio
    import urllib.request as _ur
    if _time.time() - _metar_cache["t"] > 120:
        def _get():
            r = _ur.urlopen(_ur.Request("https://aviationweather.gov/api/data/metar?ids=EPWR&format=json&hours=2",
                                        headers={"User-Agent": "lesnica-panel"}), timeout=10)
            return r.read()
        try:
            _metar_cache["body"] = await _asyncio.get_running_loop().run_in_executor(None, _get)
            _metar_cache["t"] = _time.time()
        except Exception as e:
            log.warning("metar: %s", e)
    return web.Response(body=_metar_cache["body"], content_type="application/json", headers=CORS_HEADERS)


async def handle_climate(request: web.Request) -> web.Response:
    deny = _wifi_guard(request)
    if deny:
        return deny
    import time as _time
    age = round(_time.time() - _dht["t"]) if _dht["t"] else None
    return web.json_response({"ok": True, "temp": _dht["temp"], "hum": _dht["hum"], "age": age}, headers=CORS_HEADERS)


# ---------- sterowanie klaśnięciami (KY-038, wyjście D0 -> GPIO17) ----------
# 2 klaśnięcia = start radia, 3 klaśnięcia = stop. Dłuższe serie / ciągły hałas są ignorowane.
CLAP_PIN = 17
CLAP_MIN_GAP = 0.12     # krótsze odstępy to ten sam klask (odbicia, drgania komparatora)
CLAP_MAX_GAP = 0.75     # dłuższa cisza kończy serię
CLAP_COOLDOWN = 1.5     # po wykonaniu polecenia kolejne klaśnięcia są ignorowane
CLAP_COMMANDS = {2: "play", 3: "pause"}
_clap_loop = None
_clap_state = {"claps": [], "last_cmd": 0.0, "events": 0}


def _clap_evaluate(seq, now, last_cmd):
    """Zwraca (akcja lub None, powód). seq = czasy kolejnych klaśnięć w serii (s)."""
    n = len(seq)
    action = CLAP_COMMANDS.get(n)
    if not action:
        return None, "liczba klaśnięć %d nie jest poleceniem" % n
    if any((b - a) > CLAP_MAX_GAP for a, b in zip(seq, seq[1:])):
        return None, "za duży odstęp"
    if now - last_cmd < CLAP_COOLDOWN:
        return None, "przerwa po poprzednim poleceniu"
    return action, "ok"


def _clap_send(msg):
    if _clap_loop is not None:
        asyncio.run_coroutine_threadsafe(send_to_kiosk(msg), _clap_loop)


def _clap_worker():
    import time as _t
    try:
        from gpiozero import DigitalInputDevice
        dev = DigitalInputDevice(CLAP_PIN, pull_up=True)
    except Exception as e:
        log.warning("klaskanie: nie mozna otworzyc GPIO%d: %s", CLAP_PIN, e)
        return
    samples = []
    for _ in range(50):
        samples.append(1 if dev.value else 0)
        _t.sleep(0.02)
    idle_active = sum(samples) > len(samples) / 2      # True: w spoczynku pin jest "aktywny" (niski) - odwrócona polaryzacja

    def on_sound():
        now = _t.monotonic()
        _clap_state["events"] += 1
        _clap_state["last_event"] = now
        c = _clap_state["claps"]
        if c and now - c[-1] < CLAP_MIN_GAP:
            return
        c.append(now)
        _clap_send({"type": "clap", "kind": "edge"})

    def set_polarity(idle):
        nonlocal idle_active
        idle_active = idle
        dev.when_activated = None
        dev.when_deactivated = None
        if idle:
            dev.when_deactivated = on_sound
        else:
            dev.when_activated = on_sound

    set_polarity(idle_active)
    last_check = _t.monotonic()
    log.info("klaskanie: nasluchiwanie GPIO%d (stan spoczynkowy %s)", CLAP_PIN, "niski" if idle_active else "wysoki")
    while True:
        _t.sleep(0.05)
        c = _clap_state["claps"]
        # co 10 s (w ciszy) sprawdź, czy stan spoczynkowy się nie zmienił (np. po przekręceniu potencjometru czułości)
        if _t.monotonic() - last_check > 10 and not c and _t.monotonic() - _clap_state.get("last_event", 0) > 3:
            last_check = _t.monotonic()
            vals = []
            for _ in range(10):
                vals.append(1 if dev.value else 0)
                _t.sleep(0.02)
            if sum(vals) in (0, 10) and (sum(vals) == 10) != idle_active:
                log.info("klaskanie: zmienił się stan spoczynkowy -> %s", "niski" if sum(vals) == 10 else "wysoki")
                set_polarity(sum(vals) == 10)
        if c and _t.monotonic() - c[-1] > CLAP_MAX_GAP:
            seq = list(c)
            c.clear()
            action, why = _clap_evaluate(seq, _t.monotonic(), _clap_state["last_cmd"])
            log.info("klaskanie: %d klasniec (odstepy %s) -> %s (%s)", len(seq), [round(b - a, 2) for a, b in zip(seq, seq[1:])], action, why)
            if action:
                _clap_state["last_cmd"] = _t.monotonic()
                _clap_send({"type": "cmd", "action": action})
            if len(seq) >= 2:
                _clap_send({"type": "clap", "kind": "seq", "n": len(seq), "action": action})


async def start_clap_listener(app):
    global _clap_loop
    _clap_loop = asyncio.get_running_loop()
    import threading as _th
    _th.Thread(target=_clap_worker, daemon=True).start()


PREFS_FILE = os.path.join(os.path.expanduser("~"), "kiosk_prefs.json")


async def handle_prefs(request: web.Request) -> web.Response:
    """Drobne zapamiętywane ustawienia kiosku (np. wybrany efekt radia w spoczynku). Tylko z kiosku."""
    deny = _wifi_guard(request)
    if deny:
        return deny
    try:
        with open(PREFS_FILE) as f:
            cur = json.load(f)
    except Exception:
        cur = {}
    if request.method == "POST":
        try:
            data = await request.json()
        except Exception:
            return web.json_response({"ok": False}, status=400, headers=CORS_HEADERS)
        if isinstance(data, dict):
            for k, v in data.items():
                if isinstance(k, str) and len(k) < 40 and isinstance(v, (int, float, str, bool)):
                    cur[k] = v
            with open(PREFS_FILE, "w") as f:
                json.dump(cur, f)
    return web.json_response(dict(cur, ok=True), headers=CORS_HEADERS)


async def handle_spotify_proxy(request: web.Request) -> web.Response:
    """Przekazuje /spotify/<x> do mostu Spotify (127.0.0.1:5071/pub/<x>): strona logowania, adres OAuth, wymiana kodu, callback."""
    import aiohttp
    tail = request.match_info.get("tail", "")
    url = "http://127.0.0.1:5071/pub/" + tail
    body = await request.read() if request.method == "POST" else None
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as sess:
            async with sess.request(request.method, url, params=request.query, data=body,
                                    headers={"Content-Type": request.headers.get("Content-Type", "application/json")}) as r:
                data = await r.read()
                return web.Response(body=data, status=r.status, content_type=r.content_type, charset="utf-8" if r.content_type.startswith("text/") else None)
    except Exception as e:
        return web.Response(text="Most Spotify niedostępny: %s" % e, status=502)


SP_ACTS = ("pause", "resume", "toggle", "next", "previous", "seek", "shuffle")


async def _sp_bridge(method, path, params=None):
    """Przekazuje polecenie do mostu Spotify (127.0.0.1:5071). Dla aplikacji na telefonie."""
    import aiohttp
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as sess:
            async with sess.request(method, "http://127.0.0.1:5071" + path, params=params) as r:
                data = await r.read()
                if r.status == 204 or not data:
                    return web.Response(status=204 if r.status == 204 else r.status, headers=CORS_HEADERS)
                return web.Response(body=data, status=r.status, content_type="application/json", headers=CORS_HEADERS)
    except Exception as e:
        return web.json_response({"ok": False, "error": "most Spotify niedostepny: %s" % e}, status=502, headers=CORS_HEADERS)


async def handle_sp_player(request: web.Request) -> web.Response:
    """Co teraz gra w Spotify (tytul, wykonawca, okladka, pozycja, losowo)."""
    return await _sp_bridge("GET", "/api/me/player", params=request.query)


async def handle_sp_auth(request: web.Request) -> web.Response:
    return await _sp_bridge("GET", "/auth/status")


async def handle_sp_control(request: web.Request) -> web.Response:
    act = request.match_info.get("act", "")
    if act not in SP_ACTS:
        return web.json_response({"ok": False, "error": "nieznane polecenie"}, status=400, headers=CORS_HEADERS)
    return await _sp_bridge("POST", "/control/" + act, params=request.query)


async def handle_remote_poweroff(request: web.Request) -> web.Response:
    """Wylaczenie stacji z aplikacji. Wymaga {"confirm": "POWEROFF"} w tresci."""
    try:
        data = await request.json()
    except Exception:
        data = {}
    if not isinstance(data, dict) or data.get("confirm") != "POWEROFF":
        return web.json_response({"ok": False, "error": "brak potwierdzenia"}, status=400, headers=CORS_HEADERS)
    log.info("poweroff z aplikacji (%s)", request.remote)
    await send_to_kiosk({"type": "cmd", "action": "pause"})

    def _go():
        try:
            r = subprocess.run(["systemctl", "poweroff", "--no-ask-password"], capture_output=True, text=True, timeout=20)
            return r.returncode == 0, (r.stdout + r.stderr).strip()
        except Exception as e:
            return False, str(e)

    ok, out = await asyncio.get_event_loop().run_in_executor(None, _go)
    return web.json_response({"ok": ok, "error": "" if ok else out[-200:]}, headers=CORS_HEADERS)


async def handle_remote_stats(request: web.Request) -> web.Response:
    """Statystyki stacji dla aplikacji (te same dane co /system/stats i /system/climate, ale z sieci)."""
    temp = mhz = None
    try:
        temp = int(open("/sys/class/thermal/thermal_zone0/temp").read()) / 1000.0
    except Exception:
        pass
    try:
        mhz = int(open("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq").read()) // 1000
    except Exception:
        pass
    return web.json_response(
        {"ok": True, "temp": temp, "cpu": _cpu_pct(), "mhz": mhz, "room_temp": _dht.get("temp"), "hum": _dht.get("hum")},
        headers=CORS_HEADERS,
    )


async def _sp_bridge_body(method, path, request):
    """Jak _sp_bridge, ale przekazuje tresc JSON (odtwarzanie, serduszko)."""
    import aiohttp
    try:
        body = await request.read()
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15)) as sess:
            async with sess.request(method, "http://127.0.0.1:5071" + path, data=body,
                                    headers={"Content-Type": "application/json"}) as r:
                data = await r.read()
                return web.Response(body=data, status=r.status, content_type="application/json", headers=CORS_HEADERS)
    except Exception as e:
        return web.json_response({"ok": False, "error": "most Spotify niedostepny: %s" % e}, status=502, headers=CORS_HEADERS)


async def handle_sp_api(request: web.Request) -> web.Response:
    """Przegladanie Spotify: me/tracks, me/playlists, me/albums, search, playlists/<id>/items, albums/<id>/tracks (biala lista w moscie)."""
    return await _sp_bridge("GET", "/api/" + request.match_info.get("tail", ""), params=request.query)


async def handle_sp_play(request: web.Request) -> web.Response:
    return await _sp_bridge_body("POST", "/play", request)


async def handle_sp_library(request: web.Request) -> web.Response:
    return await _sp_bridge_body("POST", "/library", request)


async def handle_remote_stats(request: web.Request) -> web.Response:
    """Statystyki stacji dla aplikacji (tylko odczyt): procesor + czujnik DHT11 w jednej odpowiedzi."""
    import time as _time
    temp = mhz = None
    try:
        temp = int(open("/sys/class/thermal/thermal_zone0/temp").read()) / 1000.0
    except Exception:
        pass
    try:
        mhz = int(open("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq").read()) // 1000
    except Exception:
        pass
    age = round(_time.time() - _dht["t"]) if _dht["t"] else None
    batt = None
    try:   # akumulatory UPS (ten sam odczyt co na panelu)
        import aiohttp
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=1.5)) as _s:
            async with _s.get("http://127.0.0.1:5063/api/battery") as _r:
                _j = await _r.json(content_type=None)
        if _j.get("ok") and _j.get("data"):
            batt = _j["data"]
    except Exception:
        pass
    return web.json_response({"ok": True, "temp": temp, "cpu": _cpu_pct(), "mhz": mhz,
                              "room": _dht["temp"], "hum": _dht["hum"], "age": age,
                              "batt": batt.get("percent") if batt else None,
                              "batt_v": batt.get("voltage") if batt else None,
                              "batt_chg": batt.get("charging") if batt else None}, headers=CORS_HEADERS)


async def handle_sp_api(request: web.Request) -> web.Response:
    """Odczyty z Spotify (ulubione, playlisty, albumy, szukaj) przez most; most sam filtruje dozwolone adresy."""
    return await _sp_bridge("GET", "/api/" + request.match_info.get("tail", ""), params=request.query)


async def _sp_bridge_post_body(request: web.Request, path: str) -> web.Response:
    import aiohttp
    body = await request.read()
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15)) as sess:
            async with sess.post("http://127.0.0.1:5071" + path, data=body,
                                 headers={"Content-Type": "application/json"}) as r:
                data = await r.read()
                return web.Response(body=data, status=r.status, content_type="application/json", headers=CORS_HEADERS)
    except Exception as e:
        return web.json_response({"ok": False, "error": "most Spotify niedostepny: %s" % e}, status=502, headers=CORS_HEADERS)


async def handle_sp_play(request: web.Request) -> web.Response:
    """Uruchamia wybrany album/playlistę/utwory na urządzeniu stacji (body: context_uri / uris / offset)."""
    return await _sp_bridge_post_body(request, "/play")


async def handle_sp_library(request: web.Request) -> web.Response:
    """Dodaje/usuwa utwór lub album z ulubionych (body: {uri, save})."""
    return await _sp_bridge_post_body(request, "/library")


QOBUZ_SCRIPT = "/home/kaczmo/qobuz-app.sh"


def qobuz_running() -> bool:
    try:
        r = subprocess.run(["pgrep", "-f", "[.]config/qobuz-app"], capture_output=True, timeout=3.0)
        return r.returncode == 0
    except (subprocess.TimeoutExpired, subprocess.SubprocessError):
        return False


def _user_env() -> dict:
    env = os.environ.copy()
    env.update(get_wayland_env())
    uid = pwd.getpwnam(KIOSK_USER).pw_uid
    env["DBUS_SESSION_BUS_ADDRESS"] = "unix:path=/run/user/%d/bus" % uid
    return env


QB_APP_ID = "chrome-play.qobuz.com__-Default"


async def handle_qobuz_open(request: web.Request) -> web.Response:
    """Uruchamia Qobuz (Chromium --app, profil ~/.config/qobuz-app) jako usługę użytkownika qobuz-app.
    Jeśli już działa - przywraca okno na wierzch (także zminimalizowane / schowane za panelem)."""
    headers = {"Access-Control-Allow-Origin": "*"}
    env = _user_env()
    if qobuz_running():
        try:
            subprocess.run(["wlrctl", "toplevel", "focus", "app_id:" + QB_APP_ID], env=env, capture_output=True, timeout=4.0)
        except (subprocess.TimeoutExpired, subprocess.SubprocessError, FileNotFoundError):
            pass
        return web.json_response({"ok": True, "already_open": True}, headers=headers)
    try:
        r = subprocess.run(["systemd-run", "--user", "--collect", "--unit=qobuz-app",
                            "-E", "XDG_RUNTIME_DIR=" + env["XDG_RUNTIME_DIR"], "-E", "WAYLAND_DISPLAY=" + env["WAYLAND_DISPLAY"],
                            QOBUZ_SCRIPT], env=env, capture_output=True, timeout=8.0)
        if r.returncode != 0:
            log.warning("systemd-run nie zadzialal (%s), start zwykly", r.stderr[-200:])
            subprocess.Popen([QOBUZ_SCRIPT], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             stdin=subprocess.DEVNULL, start_new_session=True)
    except Exception as exc:
        log.exception("Nie udalo sie uruchomic Qobuz")
        return web.json_response({"ok": False, "error": str(exc)}, status=500, headers=headers)
    return web.json_response({"ok": True, "already_open": False}, headers=headers)


async def handle_qobuz_close(request: web.Request) -> web.Response:
    headers = {"Access-Control-Allow-Origin": "*"}
    try:
        subprocess.run(["systemctl", "--user", "stop", "qobuz-app"], env=_user_env(), capture_output=True, timeout=8.0)
        subprocess.run(["pkill", "-f", "[.]config/qobuz-app"], capture_output=True, timeout=3.0)
    except (subprocess.TimeoutExpired, subprocess.SubprocessError):
        pass
    return web.json_response({"ok": True}, headers=headers)


async def handle_qobuz_hide(request: web.Request) -> web.Response:
    """Wysuwa panel (kiosk) na wierzch; okno Qobuz zostaje pod spodem i gra dalej."""
    try:
        subprocess.run(["wlrctl", "toplevel", "focus", "app_id:chromium"], env=_user_env(), capture_output=True, timeout=4.0)
    except (subprocess.TimeoutExpired, subprocess.SubprocessError, FileNotFoundError):
        pass
    return web.json_response({"ok": True}, headers={"Access-Control-Allow-Origin": "*"})


async def handle_qobuz_status(request: web.Request) -> web.Response:
    return web.json_response({"ok": True, "running": qobuz_running()}, headers={"Access-Control-Allow-Origin": "*"})


QB_FIND = ("(()=>{const l=[...document.querySelectorAll('audio,video')];const h=window.__qzM;"
           "return (h&&(h.currentSrc||h.src))?h:(l.find(e=>e.currentSrc||e.src)||l[0]||null);})()")
QB_STATE_JS = ("(()=>{const m=" + QB_FIND + ";const md=navigator.mediaSession&&navigator.mediaSession.metadata;"
               "const a=md&&md.artwork&&md.artwork.length?md.artwork[md.artwork.length-1].src:'';"
               "return JSON.stringify({has:!!(m||md),paused:m?m.paused:!(navigator.mediaSession&&navigator.mediaSession.playbackState==='playing'),t:m?m.currentTime:0,d:(m&&isFinite(m.duration))?m.duration:0,"
               "v:m?m.volume:1,title:md?md.title:'',artist:md?md.artist:'',album:md?md.album:'',art:a});})()")


async def _qb_cdp(expr: str, timeout: float = 3.0):
    """Wykonuje JavaScript w oknie Qobuz (Chromium z --remote-debugging-port=9223, tylko 127.0.0.1)."""
    import aiohttp
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=timeout)) as sess:
        async with sess.get("http://127.0.0.1:9223/json") as r:
            lst = await r.json(content_type=None)
        pg = next((t for t in lst if t.get("type") == "page" and "qobuz" in t.get("url", "")), None) \
            or next((t for t in lst if t.get("type") == "page"), None)
        if not pg:
            return None
        async with sess.ws_connect(pg["webSocketDebuggerUrl"]) as ws:
            await ws.send_json({"id": 1, "method": "Runtime.evaluate", "params": {"expression": expr, "returnByValue": True}})
            async for m in ws:
                d = json.loads(m.data)
                if d.get("id") == 1:
                    return d.get("result", {}).get("result", {}).get("value")
    return None


def _qb_mpris_name():
    try:
        out = subprocess.run(["pgrep", "-f", "[.]config/qobuz-app"], capture_output=True, text=True, timeout=3.0).stdout.split()
    except (subprocess.TimeoutExpired, subprocess.SubprocessError):
        return None
    for pid in sorted(int(x) for x in out):
        try:
            cmd = open("/proc/%d/cmdline" % pid, "rb").read()
        except OSError:
            continue
        if b"--type=" not in cmd:
            return "org.mpris.MediaPlayer2.chromium.instance%d" % pid
    return None


def _qb_mpris_call(method: str) -> bool:
    name = _qb_mpris_name()
    if not name:
        return False
    try:
        r = subprocess.run(["busctl", "--user", "call", name, "/org/mpris/MediaPlayer2", "org.mpris.MediaPlayer2.Player", method],
                           env=_user_env(), capture_output=True, timeout=4.0)
        return r.returncode == 0
    except (subprocess.TimeoutExpired, subprocess.SubprocessError):
        return False


_qb_art = {"key": None, "url": ""}
_qb_node = {"id": None, "t": 0.0}
MPRIS_IFACE = "org.mpris.MediaPlayer2.Player"


def _qb_mpris_state():
    """Stan odtwarzania z MPRIS (Chromium z oknem Qobuz): status, pozycja, długość, metadane."""
    name = _qb_mpris_name()
    if not name:
        return None
    try:
        r = subprocess.run(["busctl", "--user", "--json=short", "call", name, "/org/mpris/MediaPlayer2",
                            "org.freedesktop.DBus.Properties", "GetAll", "s", MPRIS_IFACE],
                           env=_user_env(), capture_output=True, text=True, timeout=4.0)
        if r.returncode != 0:
            return None
        d = json.loads(r.stdout)["data"][0]
    except Exception:
        return None
    md = {k: v.get("data") for k, v in (d.get("Metadata", {}).get("data", {}) or {}).items()}
    art = md.get("xesam:artist")
    return {"name": name, "status": d.get("PlaybackStatus", {}).get("data", "Stopped"),
            "pos_us": int(d.get("Position", {}).get("data", 0) or 0), "len_us": int(md.get("mpris:length", 0) or 0),
            "trackid": md.get("mpris:trackid"), "title": md.get("xesam:title", "") or "",
            "artist": ", ".join(art) if isinstance(art, list) else (art or ""), "album": md.get("xesam:album", "") or ""}


def _qb_mpris_method(name: str, method: str, *args) -> bool:
    try:
        r = subprocess.run(["busctl", "--user", "call", name, "/org/mpris/MediaPlayer2", MPRIS_IFACE, method] + list(args),
                           env=_user_env(), capture_output=True, timeout=4.0)
        return r.returncode == 0
    except (subprocess.TimeoutExpired, subprocess.SubprocessError):
        return False


def _qb_main_pid():
    n = _qb_mpris_name()
    return int(n.rsplit("instance", 1)[1]) if n else None


async def _qb_click_progress(frac: float) -> bool:
    """Przewijanie jak palcem: prawdziwe klikniecie w pasek postepu strony Qobuz (CDP Input), na pozycji frac (0..1)."""
    import aiohttp
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=5)) as sess:
        async with sess.get("http://127.0.0.1:9223/json") as r:
            lst = await r.json(content_type=None)
        pg = next((t for t in lst if t.get("type") == "page" and "qobuz" in t.get("url", "")), None)
        if not pg:
            return False
        async with sess.ws_connect(pg["webSocketDebuggerUrl"]) as ws:
            n = [0]

            async def call(method, params):
                n[0] += 1
                await ws.send_json({"id": n[0], "method": method, "params": params})
                async for m in ws:
                    d = json.loads(m.data)
                    if d.get("id") == n[0]:
                        return d.get("result", {})
                return {}
            ev = await call("Runtime.evaluate", {"returnByValue": True, "expression":
                "(()=>{const i=[...document.querySelectorAll('input[type=range]')].find(x=>x.getBoundingClientRect().width>600);"
                "if(!i)return null;const r=i.getBoundingClientRect();return JSON.stringify({x:r.left,y:r.top+r.height/2,w:r.width});})()"})
            val = (ev.get("result") or {}).get("value")
            if not val:
                return False
            g = json.loads(val)
            x = g["x"] + max(2.0, min(g["w"] - 2.0, frac * g["w"]))
            y = g["y"]
            await call("Input.dispatchMouseEvent", {"type": "mouseMoved", "x": x, "y": y})
            await call("Input.dispatchMouseEvent", {"type": "mousePressed", "x": x, "y": y, "button": "left", "buttons": 1, "clickCount": 1})
            await call("Input.dispatchMouseEvent", {"type": "mouseReleased", "x": x, "y": y, "button": "left", "buttons": 0, "clickCount": 1})
            return True


_qb_want = {"v": None, "title": None, "t": 0.0}


def _qb_volume_nodes():
    """Węzły PipeWire strumieni audio okna Qobuz (proces audio jest potomkiem głównego procesu Chromium Qobuz)."""
    main = _qb_main_pid()
    if not main:
        return []
    try:
        r = subprocess.run(["pw-dump"], env=_user_env(), capture_output=True, text=True, timeout=8.0)
        objs = json.loads(r.stdout)
    except Exception:
        return []
    found = []
    for o in objs:
        if o.get("type") != "PipeWire:Interface:Node":
            continue
        pr = (o.get("info") or {}).get("props") or {}
        if pr.get("media.class") != "Stream/Output/Audio":
            continue
        cur = int(pr.get("application.process.id", 0) or 0)
        for _ in range(8):
            if cur == main:
                found.append(o["id"])
                break
            try:
                cur = int(open("/proc/%d/stat" % cur).read().rsplit(")", 1)[1].split()[1])
            except Exception:
                break
    return found


def _qb_apply_volume(level: float) -> bool:
    nodes = _qb_volume_nodes()
    ok = False
    for n in nodes:
        try:
            r = subprocess.run(["wpctl", "set-volume", str(n), "%.2f" % level], env=_user_env(), capture_output=True, timeout=3.0)
            ok = ok or r.returncode == 0
        except Exception:
            pass
    return ok


async def _qb_set_volume_cdp(lv: float) -> bool:
    """Głośność Qobuz = .volume elementu audio strony; pilnuje też poziomu przy zmianie utworu.

    Qobuz przy starcie nowego utworu potrafi na chwilę ustawić własną głośność (np. 0.54),
    zanim panel zdąży wysłać 0.25 — stąd głośne uderzenie na początku. Nadpisujemy setter
    `volume` w stronie Qobuza, żeby każde ustawienie było od razu sprowadzone do poziomu
    ustalonego w panelu FR24.
    """
    try:
        js = """(()=>{const v=%s;window.__lesnicaVolTarget=v;
const P=HTMLMediaElement.prototype;const d=Object.getOwnPropertyDescriptor(P,'volume');
if(d&&d.get&&d.set&&!P.__lesnicaVolGuard){try{Object.defineProperty(P,'volume',{configurable:true,enumerable:d.enumerable,
get:function(){return d.get.call(this);},set:function(x){const t=window.__lesnicaVolTarget;
d.set.call(this,(typeof t==='number'&&isFinite(t))?t:x);}});P.__lesnicaVolGuard=true;}catch(e){}}
let n=0;const set=e=>{if(e){try{e.volume=v;}catch(e){}n++;}};
set(window.__qzM);document.querySelectorAll('audio,video').forEach(set);return n;})()""" % repr(float(lv))
        r = await _qb_cdp(js)
        return bool(r)
    except Exception:
        return False


_qb_volc = {"v": None, "t": 0.0}
_qb_qual = {"key": None, "t": 0.0, "txt": ""}
_qb_shuf = {"v": False, "t": 0.0}
QB_QUALITY_JS = ("(()=>{const e=document.querySelector('.player__settings-quality-text');"
                 "return e?e.innerText.replace(/\\s*\\n\\s*/g,' \\u00b7 ').replace(/\\s*-\\s*(Stereo|Mono)/i,'').trim():'';})()")
QB_SHUF_JS = ("(()=>{const e=document.querySelector('.player__action-shuffle');"
              "return e?e.classList.contains('player__action-shuffle--active'):null;})()")


async def _qb_get_volume_cdp():
    try:
        r = await _qb_cdp("(()=>{const e=window.__qzM;return e?e.volume:null;})()")
        return None if r is None else float(r)
    except Exception:
        return None


async def handle_qb_player(request: web.Request) -> web.Response:
    """Co teraz gra w Qobuz: tytuł, wykonawca, okładka, pozycja, głośność (MPRIS + okładka z karty sesji multimediów)."""
    if not qobuz_running():
        return web.json_response({"ok": True, "running": False}, headers=CORS_HEADERS)
    st = await asyncio.to_thread(_qb_mpris_state)
    if not st or not st["title"]:
        return web.json_response({"ok": True, "running": True, "has": False}, headers=CORS_HEADERS)
    key = st["title"] + "|" + st["album"]
    if _qb_art["key"] != key:
        url = ""
        try:
            raw = await _qb_cdp("(()=>{const md=navigator.mediaSession&&navigator.mediaSession.metadata;"
                                "return md&&md.artwork&&md.artwork.length?md.artwork[md.artwork.length-1].src:'';})()")
            url = raw or ""
        except Exception:
            pass
        _qb_art["key"], _qb_art["url"] = key, url
    import time as _t
    if _qb_want["v"] is not None and st["status"] == "Playing" and _qb_want["title"] != key and _t.time() - _qb_want["t"] > 3:
        _qb_want["t"] = _t.time()
        if await _qb_set_volume_cdp(_qb_want["v"]):
            _qb_want["title"] = key
    import time as _t2
    if _t2.time() - _qb_volc["t"] > 4:
        _qb_volc["v"], _qb_volc["t"] = await _qb_get_volume_cdp(), _t2.time()
    if _qb_qual["key"] != key or _t2.time() - _qb_qual["t"] > 3:
        try:
            q = await _qb_cdp(QB_QUALITY_JS)
            _qb_qual["txt"] = q if isinstance(q, str) else ""
        except Exception:
            pass
        _qb_qual["key"], _qb_qual["t"] = key, _t2.time()
    if _t2.time() - _qb_shuf["t"] > 3:
        try:
            sh = await _qb_cdp(QB_SHUF_JS)
            if sh is not None:
                _qb_shuf["v"] = bool(sh)
        except Exception:
            pass
        _qb_shuf["t"] = _t2.time()
    rv = _qb_volc["v"]
    if rv is not None:
        vol = int(round(rv * 100))
    else:
        vol = 100 if _qb_want["v"] is None else int(round(_qb_want["v"] * 100))
    return web.json_response({"ok": True, "running": True, "has": True, "playing": st["status"] == "Playing",
                              "title": st["title"], "artist": st["artist"], "album": st["album"], "art": _qb_art["url"], "quality": _qb_qual["txt"],
                              "pos_ms": st["pos_us"] // 1000, "dur_ms": st["len_us"] // 1000,
                              "volume": vol, "shuffle": bool(_qb_shuf["v"])}, headers=CORS_HEADERS)


async def handle_qb_control(request: web.Request) -> web.Response:
    act = request.match_info.get("act", "")
    if not qobuz_running():
        return web.json_response({"ok": False, "error": "Qobuz nie jest uruchomiony"}, status=409, headers=CORS_HEADERS)
    st = await asyncio.to_thread(_qb_mpris_state)
    # Głośność można ustawić także zanim MPRIS pokaże pierwszy utwór — dzięki
    # temu limit jest aktywny już przed startem piosenki z telefonu.
    if act != "volume" and not st:
        return web.json_response({"ok": False, "error": "brak sterowania odtwarzaniem"}, status=502, headers=CORS_HEADERS)
    name = st["name"] if st else None
    ok = False
    playing = None
    shuffle = None
    applied = None
    if act in ("play", "resume"):
        ok = await asyncio.to_thread(_qb_mpris_method, name, "Play")
    elif act == "pause":
        ok = await asyncio.to_thread(_qb_mpris_method, name, "Pause")
    elif act == "toggle":
        ok = await asyncio.to_thread(_qb_mpris_method, name, "PlayPause")
        await asyncio.sleep(0.3)
        st2 = await asyncio.to_thread(_qb_mpris_state)
        playing = bool(st2 and st2["status"] == "Playing")
    elif act == "stop":
        ok = await asyncio.to_thread(_qb_mpris_method, name, "Pause")
        try:
            await _qb_cdp("(()=>{const e=window.__qzM;if(e)e.currentTime=0;})()")
        except Exception:
            pass
    elif act in ("next", "previous"):
        ok = await asyncio.to_thread(_qb_mpris_method, name, "Next" if act == "next" else "Previous")
    elif act == "seek":
        try:
            us = max(0, int(float(request.query.get("position_ms", "0")) * 1000))
        except ValueError:
            return web.json_response({"ok": False, "error": "position_ms"}, status=400, headers=CORS_HEADERS)
        try:
            dur_us = st.get("len_us") or 0
            ok = False
            if dur_us:
                want = us / 1e6
                frac = min(1.0, max(0.0, us / dur_us))
                for attempt in range(3):
                    ok = bool(await _qb_click_progress(frac))
                    if not ok:
                        break
                    await asyncio.sleep(0.9)
                    raw = await _qb_cdp("(()=>{const e=window.__qzM;return e?e.currentTime:null;})()")
                    try:
                        got = float(raw)
                    except (TypeError, ValueError):
                        break
                    err = got - want - 0.9
                    print("qobuz seek: cel %.1fs, wynik %.1fs (proba %d, blad %.1fs)" % (want, got, attempt + 1, err), flush=True)
                    if abs(err) <= 3.0:
                        break
                    frac = min(1.0, max(0.0, frac - err / (dur_us / 1e6)))      # korekta o zmierzony blad
        except Exception:
            ok = False
        if not ok and st.get("trackid"):
            ok = await asyncio.to_thread(_qb_mpris_method, name, "SetPosition", "ox", st["trackid"], str(us))
    elif act == "shuffle":
        raw = request.query.get("state")
        want = None if raw is None else str(raw).lower() not in ("0", "false", "off", "no")
        try:
            cur = await _qb_cdp(QB_SHUF_JS)
        except Exception:
            cur = None
        if cur is None:
            ok = False
        else:
            cur = bool(cur)
            if want is None or want != cur:
                ok = bool(await _qb_cdp("(()=>{const e=document.querySelector('.player__action-shuffle');if(!e)return false;e.click();return true;})()"))
                await asyncio.sleep(0.25)
                try:
                    got = await _qb_cdp(QB_SHUF_JS)
                    cur = bool(got) if got is not None else not cur
                except Exception:
                    cur = not cur
            else:
                ok = True
            _qb_shuf["v"], _qb_shuf["t"] = cur, __import__('time').time()
            shuffle = cur
    elif act == "volume":
        try:
            lv = min(1.0, max(0.0, float(request.query.get("level", "50")) / 100.0))
        except ValueError:
            return web.json_response({"ok": False, "error": "level"}, status=400, headers=CORS_HEADERS)
        _qb_want["v"] = lv
        _qb_want["t"] = 0.0
        okv = await _qb_set_volume_cdp(lv)
        _qb_volc["v"], _qb_volc["t"] = (lv if okv else None), _t.time() if False else __import__('time').time()
        _qb_want["title"] = (st["title"] + "|" + st["album"]) if (okv and st) else None     # brak strumienia (pauza) - zastosujemy po starcie utworu
        applied = okv
        ok = True
    else:
        return web.json_response({"ok": False, "error": "nieznana akcja"}, status=400, headers=CORS_HEADERS)
    return web.json_response({"ok": ok, "playing": playing, "applied": applied,
                              "shuffle": shuffle if shuffle is not None else bool(_qb_shuf["v"])}, headers=CORS_HEADERS)


async def qobuz_stall_guard(app):
    """Gdy odtwarzacz Qobuz stoi (pozycja nie rusza mimo 'gra'), po 7 s uruchamia utwor od poczatku (MPRIS Previous)."""
    async def _loop():
        last_t, since, last_fix = None, 0.0, 0.0
        import time as _t
        while True:
            await asyncio.sleep(2)
            try:
                if not qobuz_running():
                    last_t = None
                    continue
                raw = await _qb_cdp("(()=>{const e=window.__qzM;return e?(e.paused||e.ended?'p':e.currentTime.toFixed(2)):'n';})()")
                now = _t.time()
                if raw in (None, "p", "n"):
                    last_t = None
                    continue
                if raw != last_t:
                    last_t, since = raw, now
                    continue
                if now - since >= 7 and now - last_fix >= 20:
                    st = await asyncio.to_thread(_qb_mpris_state)
                    if st:
                        await asyncio.to_thread(_qb_mpris_method, st["name"], "Previous")
                        last_fix = now
                        print("qobuz_stall_guard: utwor zawieszony na %s s -> restart utworu" % raw, flush=True)
                    last_t = None
            except Exception as e:
                print("qobuz_stall_guard:", e, flush=True)
    app["qobuz_stall_guard_task"] = asyncio.create_task(_loop())


def build_app() -> web.Application:
    app = web.Application(middlewares=[cors_preflight_middleware])
    app.router.add_get("/", handle_index)
    app.router.add_get("/ip", handle_ip)
    app.router.add_get("/bluetooth/status", handle_bluetooth_status)
    app.router.add_post("/bluetooth/scan", handle_bluetooth_scan)
    app.router.add_post("/bluetooth/pair", handle_bluetooth_pair)
    app.router.add_post("/bluetooth/connect", handle_bluetooth_connect)
    app.router.add_post("/bluetooth/remove", handle_bluetooth_remove)
    app.router.add_post("/bluetooth/open", handle_bluetooth_open)
    app.router.add_get("/wifi/status", handle_wifi_status)
    app.router.add_post("/wifi/scan", handle_wifi_scan)
    app.router.add_post("/wifi/connect", handle_wifi_connect)
    app.router.add_post("/wifi/forget", handle_wifi_forget)
    app.router.add_post("/system/poweroff", handle_system_poweroff)
    app.router.add_get("/eq", handle_eq)
    app.router.add_post("/eq", handle_eq)
    app.router.add_get("/system/stats", handle_system_stats)
    app.router.add_get("/fan/status", handle_fan_status)
    app.router.add_post("/fan/set", handle_fan_set)
    app.router.add_route("OPTIONS", "/fan/set", lambda r: web.Response(status=204, headers=CORS_HEADERS))
    app.router.add_get("/system/climate", handle_climate)
    app.router.add_get("/system/metar", handle_metar)
    app.router.add_get("/prefs", handle_prefs)
    app.router.add_route("*", "/spotify/{tail:.*}", handle_spotify_proxy)
    app.router.add_post("/prefs", handle_prefs)
    app.router.add_get("/ws", handle_ws)
    app.router.add_get("/sp/player", handle_sp_player)
    app.router.add_get("/sp/auth", handle_sp_auth)
    app.router.add_post("/sp/control/{act}", handle_sp_control)
    app.router.add_post("/remote/poweroff", handle_remote_poweroff)
    app.router.add_get("/fx/{name}", handle_fx_thumb)
    app.router.add_get("/traffic/{z}/{x}/{y}.png", handle_traffic_tile)
    app.router.add_get("/trams", handle_trams)
    app.router.add_get("/trains", handle_trains)
    app.router.add_post("/qobuz/open", handle_qobuz_open)
    app.router.add_post("/qobuz/close", handle_qobuz_close)
    app.router.add_get("/qobuz/status", handle_qobuz_status)
    app.router.add_post("/qobuz/hide", handle_qobuz_hide)
    app.router.add_get("/qb/player", handle_qb_player)
    app.router.add_post("/qb/control/{act}", handle_qb_control)
    from vu_feed import handle_vu
    app.router.add_get("/vu", handle_vu)
    app.router.add_get("/remote/stats", handle_remote_stats)
    app.router.add_get("/sp/api/{tail:.*}", handle_sp_api)
    app.router.add_post("/sp/play", handle_sp_play)
    app.router.add_post("/sp/library", handle_sp_library)
    app.router.add_get("/remote/stats", handle_remote_stats)
    app.router.add_get("/sp/api/{tail:.*}", handle_sp_api)
    app.router.add_post("/sp/play", handle_sp_play)
    app.router.add_post("/sp/library", handle_sp_library)
    for route_path in STATIC_ASSETS:
        app.router.add_get(route_path, handle_static)
    app.on_startup.append(register_mdns_service)
    app.on_startup.append(start_clap_listener)
    app.on_cleanup.append(unregister_mdns_service)
    app.on_startup.append(blueman_applet_guard)
    app.on_startup.append(qobuz_stall_guard)
    app.on_cleanup.append(stop_blueman_applet_guard)
    return app


async def register_mdns_service(app: web.Application) -> None:
    """Rejestruje ten serwer jako widoczna w sieci lokalnej usluge mDNS/
    Bonjour (typu _radarpilot._tcp), niezaleznie od hosta/adresu IP. Dzieki
    temu telefon moze GO ZNALEZC automatycznie, nawet w zupelnie nowej
    sieci Wi-Fi (inny dom, hotel, inna lokalizacja w podrozy) bez potrzeby
    znajomosci adresu ani wpisywania go recznie."""
    ip = get_local_ip()
    hostname = socket.gethostname()
    service_name = f"{hostname}.{MDNS_SERVICE_TYPE}"
    info = ServiceInfo(
        MDNS_SERVICE_TYPE,
        service_name,
        addresses=[socket.inet_aton(ip)],
        port=PORT,
        properties={"path": "/"},
        server=f"{hostname}.local.",
    )
    azc = AsyncZeroconf()
    try:
        await azc.async_register_service(info)
        log.info("mDNS: zarejestrowano usluge %s pod %s:%d", service_name, ip, PORT)
        app["azc"] = azc
        app["mdns_info"] = info
    except Exception:
        log.exception("mDNS: nie udalo sie zarejestrowac uslugi")
        await azc.async_close()


async def unregister_mdns_service(app: web.Application) -> None:
    azc = app.get("azc")
    info = app.get("mdns_info")
    if azc and info:
        try:
            await azc.async_unregister_service(info)
        except Exception:
            pass
        await azc.async_close()


if __name__ == "__main__":
    log.info("Startuje na %s:%d", HOST, PORT)
    web.run_app(build_app(), host=HOST, port=PORT, print=None)
