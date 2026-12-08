# Zdalne sterowanie LEŚNICA RADAR — pilot z telefonu

Ten katalog dodaje możliwość sterowania kioskiem (radio: play/pauza, głośność,
wybór stacji; ekran: wymuszenie trybu ciemnego/jasnego) z przeglądarki telefonu
w tej samej sieci Wi-Fi.

## Jak to działa

```
[kiosk w Chromium na Pi]  <-- WS 127.0.0.1:5070 -->  [server.py]  <-- WS z sieci -->  [telefon: http://IP_Pi:5070]
```

- `server.py` to mały pośrednik: trzyma jedno połączenie z kioskiem i dowolną
  liczbę połączeń z pilotami (telefonami), przekazuje komendy w jedną stronę,
  a stan (grająca stacja, głośność, status) w drugą.
- `pilot.html` to strona sterująca, serwowana przez `server.py` pod adresem
  głównym (`/`).
- Sam plik `lesnica-radar.html` (kiosk) został już dopisany o klienta
  WebSocket łączącego się z `ws://127.0.0.1:5070/ws?role=kiosk` — nic więcej
  nie musisz w nim zmieniać.

**Ważne ograniczenie dot. jasności ekranu:** to, czym steruje pilot, to ta sama
nakładka CSS, która już wcześniej ściemniała ekran w nocy — **nie** fizyczna
podświetlana matrycy Waveshare 7.9". Ekran Waveshare HDMI zwykle nie ma
sterowania jasnością przez software (chyba że akurat Twój model wspiera
DDC/CI przez `ddcutil` — to trzeba sprawdzić osobno, `ddcutil detect`).

## Instalacja na Raspberry Pi

1. Skopiuj cały katalog `remote-control/` obok `lesnica-radar.html`, np. do
   `/home/pi/lesnica-radar/remote-control/`.

2. Zainstaluj jedyną zależność:
   ```bash
   pip3 install aiohttp --break-system-packages
   ```

3. Uruchom ręcznie, żeby sprawdzić czy działa:
   ```bash
   cd /home/pi/lesnica-radar/remote-control
   python3 server.py
   ```
   Powinieneś zobaczyć w logu `Startuje na 0.0.0.0:5070`.

4. Podmień na Pi plik `lesnica-radar.html` na wersję z tego folderu (ta, która
   już zawiera klienta WebSocket) i przeładuj kiosk (lub zrestartuj Chromium).
   W logu serwera powinno pojawić się `kiosk połączony`.

5. Sprawdź IP Raspberry Pi na karcie Wi-Fi (wlan1):
   ```bash
   ip addr show wlan1 | grep "inet "
   ```
   albo po prostu `hostname -I`.

6. Z telefonu (w tej samej sieci Wi-Fi) wejdź w przeglądarce na:
   ```
   http://<IP_Pi>:5070/
   ```
   Powinna się pokazać kropka „połączono" i lista stacji.

## Autostart przy uruchomieniu Pi (systemd)

```bash
sudo cp remote-control.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now remote-control.service
```

Sprawdzenie statusu / logów:
```bash
sudo systemctl status remote-control.service
journalctl -u remote-control.service -f
```

Jeśli używasz innej nazwy użytkownika lub innej ścieżki niż `/home/pi/...`,
popraw pola `User=` i `WorkingDirectory=`/`ExecStart=` w pliku
`remote-control.service` przed skopiowaniem.

## Firewall

Jeśli na Pi masz aktywny `ufw` lub podobny firewall, dopuść port 5070:
```bash
sudo ufw allow 5070/tcp
```

## Szybki test bez telefonu

Z laptopa w tej samej sieci możesz wejść w przeglądarce na
`http://<IP_Pi>:5070/` — działa identycznie jak na telefonie.

## Co dalej można rozbudować (nieobjęte tym patchem)

- **Prawdziwa głośność systemowa** (ALSA, `amixer`) zamiast tylko poziomu
  strumienia `<audio>` — jeśli chcesz sterować faktycznym wyjściem audio Pi
  (np. gdy radio idzie przez zewnętrzny wzmacniacz), to osobna, niewielka
  zmiana w `server.py` (wywołanie `amixer set Master X%` po komendzie
  `setVolume`).
- **Zabezpieczenie dostępu** — obecnie każdy w tej samej sieci Wi-Fi, kto zna
  adres IP i port, może sterować kioskiem (brak logowania/hasła). Jeśli sieć
  Wi-Fi jest dzielona z kimś jeszcze, warto dodać prosty token/hasło w URL-u
  pilota.
