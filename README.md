# FR24 / LEŚNICA — kiosk radarowy na Raspberry Pi

Panel naścienny (kiosk Chromium) pokazujący w jednym układzie: radar lotów ADS-B,
pociągi i tramwaje w okolicy, pogodę i animowaną panoramę gór, radio internetowe
ze wskaźnikiem VU, status UPS HAT (bateria INA219) oraz temperatury i obroty
dwóch wentylatorów. Do tego pilot z telefonu przez WebSocket.

Snapshot działającej instalacji — nie jest to projekt „od zera do bohatera”,
tylko kod, który faktycznie chodzi na urządzeniu.

## Sprzęt

- Raspberry Pi (Raspberry Pi OS) z ekranem kioskowym ~1280×400
  (strona projektowana na viewport CSS 1643×515, skalowanie przez `--k`)
- UPS HAT z układem INA219 (napięcie, prąd, procent naładowania)
- 2 wentylatory: PWM na GPIO18, tachometr na GPIO23
- DHT22 / czujnik klimatu (temperatura i wilgotność w pomieszczeniu)

## Struktura

```
kiosk/                     # UI serwowane statycznie (http.server :8000)
  lesnica-panel.html       # cały panel: HTML + CSS + JS
  lesnica-decks.js         # talerze / kaseta / gramofon (animacje odtwarzacza)
  lesnica-gory.js          # animowana panorama gór z pogodą
  vu-fr24.js               # wskaźnik VU i spektrum
  wx-meteo.js              # prognoza (Open-Meteo)
  wx-icons.js              # ikony pogody
  wx-blend.js              # mieszanie warunków / efekty
  leaflet.min.js/.css      # Leaflet 1.9 (BSD-2-Clause)

services/
  remote-control/server.py # API + WebSocket dla pilota (:5070)
  remote-control/pilot.html# strona pilota z telefonu
  spotify-bridge/bridge.py # mostek Spotify: strumień WAV + sterowanie (:5071)
  opensky_proxy.py         # lokalne proxy ADS-B / OpenSky (:5057)
  battery_proxy.py         # odczyt UPS HAT przez INA219 (:5063)
  fan-control-v3.py        # regulator PWM + odczyt tachometru (:5072)
  fan-monitor.py           # metryki CPU/temp/RPM dla panelu (:5073)
  fan_model.py, fan_policy.py # model termiczny używany przez fan-control
  INA219.py                # sterownik układu INA219 (smbus)
  systemd/                 # unity systemd dla powyższych
```

## Porty (wszystkie na loopback)

| Port | Proces | Rola |
|------|--------|------|
| 8000 | `python3 -m http.server` (`radar-web.service`) | statyczne UI kiosku |
| 5070 | `remote-control/server.py` | API panelu (pogoda, pociągi, tramwaje, klimat, statystyki, BT, IP, EQ) + WebSocket pilota |
| 5071 | `spotify-bridge/bridge.py` | strumień audio `stream.wav`, `POST /control/pause` |
| 5057 | `opensky_proxy.py` | dane ADS-B (OpenSky) z cache |
| 5063 | `battery_proxy.py` | `GET /api/battery` — procent, napięcie, prąd |
| 5072 | `fan-control-v3.py` | `GET /api/now` — PWM, RPM, temperatura |
| 5073 | `fan-monitor.py` | metryki systemowe i obroty obu wentylatorów |

## Instalacja

```bash
sudo apt install python3-pip python3-smbus
pip3 install --break-system-packages aiohttp zeroconf lgpio
```

UI: skopiuj katalog `kiosk/` na Pi (np. do `/home/pi/fr24/kiosk`) i podmień
`WorkingDirectory`/`ExecStart` w `services/systemd/radar-web.service` — serwuje
katalog, w którym leży `lesnica-panel.html`.

Usługi:

```bash
sudo cp services/systemd/*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now radar-web fan-control battery-proxy opensky-proxy ups-monitor
```

`fan-monitor.py` nie ma unitu — startuje z crontaba użytkownika:

```
@reboot sleep 30 && cd /home/pi/fr24/services && setsid nohup python3 fan-monitor.py >> fan-monitor.out 2>&1 < /dev/null &
```

Kiosk: Chromium w trybie `--kiosk` na `http://127.0.0.1:8000/lesnica-panel.html`.

## Klucze API (uzupełnij po sklonowaniu)

W repo wartości kluczy są zastąpione placeholderami — wstaw swoje:

| Plik | Co wstawić |
|------|-----------|
| `kiosk/lesnica-panel.html` | `OWM_API_KEY` — OpenWeatherMap (główny klucz pogody) |
| `kiosk/lesnica-panel.html` | `XWEATHER_CLIENT_ID`, `XWEATHER_CLIENT_SECRET` — pioruny (Xweather) |
| `kiosk/wx-meteo.js` | `KEY` — ten sam klucz OpenWeatherMap dla prognozy |
| `services/systemd/opensky-proxy.service` | `OPENSKY_CLIENT_SECRET` (para client_id/secret z OpenSky) |

Kafelki mapy korzystają z publicznego klucza Carto (`cb1_...`) wbudowanego
w stronę — to klucz publiczny, bez uprawnień do konta.

## Uwagi

- Dane lotów pochodzą z OpenSky / adsb.fi (open data), pogoda z Open-Meteo
  i OpenWeatherMap, kafelki z Carto `dark_all` oraz OpenRailwayMap.
- Leaflet (`kiosk/leaflet.min.js`) to wersja 1.9 na licencji BSD-2-Clause.
- Pilot (`:5070/`) nie ma autoryzacji — każdy w tej samej sieci może sterować
  kioskiem. Traktuj to jak urządzenie w zaufanej sieci LAN.
- `ups-monitor.service` uruchamia `/usr/local/bin/ups_shutdown.py`, który nie
  jest częścią tego repo (decyduje o awaryjnym wyłączeniu przy niskiej baterii).
