# FR24 / LEŚNICA — kiosk radarowy na Raspberry Pi (wersja darmowa)

Panel naścienny (kiosk Chromium) pokazujący w jednym układzie: radar lotów ADS-B,
pociągi i tramwaje w okolicy, pogodę i animowaną panoramę gór oraz radio
internetowe ze wskaźnikiem VU. Dodatkowo — jeśli masz sprzęt — status UPS HAT
(bateria INA219) i obroty dwóch wentylatorów.

**Wszystkie dane pochodzą z publicznych, bezpłatnych źródeł — do uruchomienia
lotów, pogody i radia nie potrzebujesz żadnego klucza API ani konta.**

## Skąd są dane

| Funkcja | Źródło | Koszt / klucz |
|---------|--------|---------------|
| Loty (radar ADS-B) | `opendata.adsb.fi` | darmowe, bez klucza |
| Pogoda, prognoza, wschód/zachód słońca | `api.open-meteo.com` | darmowe, bez klucza |
| Pogoda — fallback, gdy Open-Meteo zwróci 429 (dobowy limit na IP) | `api.met.no` (MET Norway) | darmowe, bez klucza |
| Radar opadów | `api.rainviewer.com` | darmowe, bez klucza |
| Radio internetowe (lista stacji) | Radio Browser (`all.api.radio-browser.info`) | darmowe, bez klucza |
| Tramwaje i pociągi | `api.zbiorkom.live` (otwarte API, Wrocław/PKP) | darmowe, bez klucza |
| METAR lotniska EPWR | `aviationweather.gov` | darmowe, bez klucza |
| Kafelki mapy | CARTO `dark_all`, OpenRailwayMap | publiczny klucz Carto w kodzie strony |

Czego **nie ma** w tej wersji (bo wymaga konta lub opłaty): pioruny (Xweather),
kafelki chmur/opadów OpenWeatherMap i korki TomTom. Panel nie pyta o nie i nie
wysyła żadnych kluczy.

Moduł `services/spotify-bridge/` jest **opcjonalny** — wymaga darmowego konta
Spotify, `librespot` i logowania OAuth. Radio działa bez niego; wpis „Spotify"
usunięto z listy stacji, żeby nic nie wisiało martwe.

### Spotify i Qobuz (opcjonalne)

- **Spotify** — przycisk otwiera panel biblioteki. Gdy nie ma logowania, panel
  pokazuje ekran z klikalnym linkiem `<adres-stacji>:5070/spotify/login`
  (stronę serwuje mostek z `services/spotify-bridge/`). Gdy mostek nie działa,
  pojawia się komunikat, jak go uruchomić — zamiast pustej listy z błędem.
- **Qobuz** — przycisk woła `/qobuz/open` na `:5070` (skrypt `qobuz-app.sh`
  nie jest częścią repo). Gdy to nie odpowiada, otwiera ekran logowania
  `https://play.qobuz.com/login`.

Oba adresy liczone są od hosta, z którego otwarto panel (na kiosku
`127.0.0.1`, z laptopa — adres Raspberry Pi).

## Sprzęt (opcjonalny poza samym Pi)

- Raspberry Pi (Raspberry Pi OS) z ekranem kioskowym ~1280×400
  (strona projektowana na viewport CSS 1643×515, skalowanie przez `--k`)
- UPS HAT z INA219 (napięcie, prąd, procent naładowania) — bez niego panel
  pokazuje „—" w kaflu baterii
- 2 wentylatory: PWM na GPIO18 i GPIO13, tachometr na GPIO23/24
- DHT11 przez sterownik IIO na GPIO22 (temperatura i wilgotność w pokoju)

## Struktura

```
kiosk/                     # UI serwowane statycznie (http.server :8000)
  lesnica-panel.html       # cały panel: HTML + CSS + JS
  lesnica-decks.js         # talerze / kaseta / gramofon (animacje odtwarzacza)
  lesnica-gory.js          # animowana panorama gór z pogodą
  vu-fr24.js               # wskaźnik VU i spektrum
  wx-meteo.js              # dostęp do Open-Meteo
  wx-icons.js              # ikony pogody
  wx-blend.js              # mieszanie warunków / efekty
  leaflet.min.js/.css      # Leaflet 1.9 (BSD-2-Clause)

services/
  opensky_proxy.py         # loty: adsb.fi -> format OpenSky (:5057), bez klucza
  remote-control/server.py # API panelu + WebSocket pilota (:5070)
  remote-control/pilot.html# strona pilota z telefonu
  battery_proxy.py         # UPS HAT przez INA219 (:5063) — wymaga sprzętu
  fan-control-v3.py        # regulator PWM + tachometr (:5072) — wymaga sprzętu
  fan-monitor.py           # metryki CPU/temp/RPM (:5073)
  fan_model.py, fan_policy.py
  INA219.py                # sterownik układu INA219 (smbus)
  spotify-bridge/bridge.py # OPCJONALNY mostek Spotify (:5071)
  systemd/                 # unity systemd
```

## Porty (wszystkie na loopback)

| Port | Proces | Rola | Wymagane? |
|------|--------|------|-----------|
| 8000 | `python3 -m http.server` (`radar-web.service`) | statyczne UI kiosku | tak |
| 5057 | `opensky_proxy.py` | loty z adsb.fi | tak (loty) |
| 5070 | `remote-control/server.py` | API panelu: pogoda/tramwaje/pociągi/METAR/klimat, WebSocket pilota | tak |
| 5063 | `battery_proxy.py` | UPS HAT | tylko ze sprzętem |
| 5072 | `fan-control-v3.py` | PWM wentylatorów | tylko ze sprzętem |
| 5073 | `fan-monitor.py` | metryki i obroty | tylko ze sprzętem |
| 5071 | `spotify-bridge/bridge.py` | Spotify | opcjonalne |

## Instalacja

```bash
sudo apt install python3-pip python3-smbus
pip3 install --break-system-packages aiohttp zeroconf lgpio
```

UI: skopiuj katalog `kiosk/` na Pi (np. do `/home/pi/fr24/kiosk`) i podmień
`WorkingDirectory`/`ExecStart` w `services/systemd/radar-web.service` — serwuje
katalog, w którym leży `lesnica-panel.html`.

Minimalny zestaw do lotów, pogody i radia:

```bash
sudo cp services/systemd/{radar-web,opensky-proxy}.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now radar-web opensky-proxy
python3 services/remote-control/server.py     # albo własny unit dla :5070
```

Pełny zestaw (z UPS i wentylatorami):

```bash
sudo cp services/systemd/*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now radar-web opensky-proxy battery-proxy fan-control ups-monitor
```

`fan-monitor.py` startuje z crontaba użytkownika:

```
@reboot sleep 30 && cd /home/pi/fr24/services && setsid nohup python3 fan-monitor.py >> fan-monitor.out 2>&1 < /dev/null &
```

Kiosk: Chromium w trybie `--kiosk` na `http://127.0.0.1:8000/lesnica-panel.html`.

## Ścieżki

Unity i skrypty mają wpisane `/home/kaczmo/...` (tak jest na urządzeniu, z
którego powstało to repo). Na nowej instalacji podmień je na własne:

```bash
grep -rl '/home/kaczmo' services | xargs sed -i 's#/home/kaczmo#/home/pi#g'
```

## Rzeczy spoza repo

- `ups-monitor.service` uruchamia `/usr/local/bin/ups_shutdown.py` — skrypt
  decydujący o awaryjnym wyłączeniu przy niskiej baterii, nie jest tu dołączony.
- Wentylator 1 potrzebuje włączonego sprzętowego PWM w `/boot/firmware/config.txt`:
  `dtoverlay=pwm,pin=18,func=2`. `fan-control-v3.py` przełącza GPIO13 na PWM1
  sam (`pinctrl`).
- Korki (TomTom) są w panelu, ale **domyślnie wyłączone** i wymagają własnego
  klucza w `~/.tomtom-key`.

## Uwagi

- Pilot (`:5070/`) nie ma autoryzacji — każdy w tej samej sieci może sterować
  kioskiem. Traktuj to jak urządzenie w zaufanej sieci LAN.
- Leaflet (`kiosk/leaflet.min.js`) to wersja 1.9 na licencji BSD-2-Clause.
- To snapshot działającej instalacji, nie instalator „od zera" — patrz sekcja
  „Rzeczy spoza repo".
