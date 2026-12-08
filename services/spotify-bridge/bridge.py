#!/usr/bin/env python3
"""Most Spotify -> kiosk.
1) librespot (Spotify Connect "Kiosk Leśnica") -> PCM -> strumień WAV http://127.0.0.1:5071/stream.wav
   (gra przez ten sam <audio> co radio, więc działa korektor, przestrzeń i widmo)
2) logowanie OAuth 2.0 (PKCE) + proxy do Spotify Web API dla panelu (biblioteka, playlisty, sterowanie)."""
import asyncio, base64, hashlib, json, os, re, secrets, struct, time, urllib.parse
import aiohttp
from aiohttp import web

HOST, PORT = "0.0.0.0", 5071
DEVICE_NAME = "Kiosk Leśnica"
CACHE = os.path.expanduser("~/.cache/librespot")
RATE, CH, BITS = 44100, 2, 16

CLIENT_ID = "9d570f67d8fa407a9500d7eded0ec62e"
REDIRECT = "http://127.0.0.1:5070/spotify/callback"
SCOPES = ("user-library-read playlist-read-private playlist-read-collaborative "
          "user-read-playback-state user-modify-playback-state user-read-currently-playing user-library-modify")
TOKEN_FILE = os.path.expanduser("~/spotify-bridge/token.json")
API = "https://api.spotify.com/v1"
ACCOUNTS = "https://accounts.spotify.com"

clients = set()
buf = bytearray()                       # PCM z librespot czekający na wysłanie (zawsze wielokrotność 4 B przy odczycie z przodu)
CHUNK = RATE * CH * BITS // 8 // 10     # 0,1 s = 17640 B
BUF_LIMIT = CHUNK * 15                  # maks. ok. 1,5 s zapasu; dalej wstrzymujemy librespot (pipe daje dane szybciej niż w czasie rzeczywistym)
state = {"running": False, "restarts": 0}
pending = {}  # state -> code_verifier
http = None


# ---------------------------------------------------------------- strumień audio
def wav_header():
    return (b"RIFF" + struct.pack("<I", 0xFFFFFFFF) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, CH, RATE, RATE * CH * BITS // 8, CH * BITS // 8, BITS)
            + b"data" + struct.pack("<I", 0xFFFFFFFF))


async def run_librespot():
    os.makedirs(CACHE, exist_ok=True)
    while True:
        cmd = ["librespot", "--name", DEVICE_NAME, "--backend", "pipe", "--format", "S16",
               "--bitrate", "320", "--initial-volume", "100", "--volume-ctrl", "fixed",
               "--cache", CACHE, "--disable-audio-cache", "--device-type", "speaker"]
        proc = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE, stderr=open("/tmp/librespot.log", "ab"))
        state["running"] = True
        state["proc"] = proc
        try:
            while True:
                if len(buf) > BUF_LIMIT:
                    await asyncio.sleep(0.02)   # wstrzymanie = przeciwciśnienie na rurze, librespot czeka
                    continue
                chunk = await proc.stdout.read(16384)
                if not chunk:
                    break
                buf.extend(chunk)
        finally:
            state["running"] = False
            try: proc.kill()
            except Exception: pass
            await proc.wait()
        state["restarts"] += 1
        await asyncio.sleep(3)


CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Retry-After", "Cache-Control": "no-store"}

# Limit zapytań Spotify (429 QUOTA_EXCEEDED potrafi zablokować aplikację na ponad godzinę): wspólna pamięć podręczna dla
# wszystkich klientów (panel, decki, aplikacja) i pełne wstrzymanie zapytań, dopóki trwa blokada (kolejne zapytania ją wydłużają).
RL = {"until": 0.0}
RCACHE = {}
LOCKS = {}


def rl_left():
    return max(0, int(RL["until"] - time.time()))


def rl_json(left):
    return {"error": {"status": 429, "message": "Limit zapytań Spotify", "retry_after": left}}
SILENCE = b"\x00" * CHUNK


async def pacer():
    """Co 0,1 s wysyła dokładnie 0,1 s dźwięku (albo ciszy) do wszystkich słuchaczy — tempo czasu rzeczywistego.
    Bez tego dane szły szybciej niż się odtwarzają, a nadmiar był gubiony (trzaski, a przy ucięciu w pół ramki szum)."""
    nxt = time.monotonic()
    while True:
        nxt += 0.1
        if len(buf) >= CHUNK:
            data = bytes(buf[:CHUNK]); del buf[:CHUNK]
        else:
            n = len(buf) // 4 * 4
            data = bytes(buf[:n]) + b"\x00" * (CHUNK - n); del buf[:n]
        for q in list(clients):
            if q.full():
                try: q.get_nowait()
                except Exception: pass
            q.put_nowait(data)
        d = nxt - time.monotonic()
        if d > 0:
            await asyncio.sleep(d)
        else:
            nxt = time.monotonic()


async def stream(request):
    resp = web.StreamResponse(headers=dict(CORS, **{"Content-Type": "audio/wav"}))
    await resp.prepare(request)
    q = asyncio.Queue(maxsize=30)
    clients.add(q)
    try:
        await resp.write(wav_header())
        while True:
            await resp.write(await q.get())
    except (ConnectionResetError, asyncio.CancelledError):
        pass
    finally:
        clients.discard(q)
    return resp


async def status(request):
    return web.json_response({"librespot": state["running"], "clients": len(clients), "restarts": state["restarts"], "device": DEVICE_NAME, "limit_s": rl_left()}, headers=CORS)


# ---------------------------------------------------------------- tokeny
def load_tokens():
    try:
        with open(TOKEN_FILE) as f:
            return json.load(f)
    except Exception:
        return None


def save_tokens(t):
    tmp = TOKEN_FILE + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(t, f)
    os.replace(tmp, TOKEN_FILE)


async def token_request(data):
    async with http.post(ACCOUNTS + "/api/token", data=data) as r:
        js = await r.json(content_type=None)
        if r.status != 200:
            raise RuntimeError("token: %s %s" % (r.status, js))
        return js


async def get_access_token():
    t = load_tokens()
    if not t:
        return None
    if time.time() < t.get("expires_at", 0) - 60:
        return t["access_token"]
    try:
        js = await token_request({"grant_type": "refresh_token", "refresh_token": t["refresh_token"], "client_id": CLIENT_ID})
    except Exception:
        return None
    t["access_token"] = js["access_token"]
    t["expires_at"] = time.time() + js.get("expires_in", 3600)
    if js.get("refresh_token"):
        t["refresh_token"] = js["refresh_token"]
    if js.get("scope"):
        t["scope"] = js["scope"]
    save_tokens(t)
    return t["access_token"]


def new_auth_url():
    verifier = secrets.token_urlsafe(64)[:100]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    st = secrets.token_urlsafe(16)
    pending[st] = verifier
    while len(pending) > 10:
        pending.pop(next(iter(pending)))
    q = urllib.parse.urlencode({"response_type": "code", "client_id": CLIENT_ID, "scope": SCOPES, "redirect_uri": REDIRECT,
                                "state": st, "code_challenge_method": "S256", "code_challenge": challenge})
    return ACCOUNTS + "/authorize?" + q


async def finish_login(code, st):
    verifier = pending.pop(st, None)
    if not verifier:
        raise RuntimeError("Nieznany lub wygasły znacznik state — zacznij logowanie od nowa.")
    js = await token_request({"grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT,
                              "client_id": CLIENT_ID, "code_verifier": verifier})
    save_tokens({"access_token": js["access_token"], "refresh_token": js["refresh_token"], "expires_at": time.time() + js.get("expires_in", 3600), "scope": js.get("scope", "")})


# ---------------------------------------------------------------- trasy publiczne (przez remote-control :5070/spotify/...)
LOGIN_HTML = """<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spotify — logowanie kiosku</title>
<style>body{font-family:system-ui,sans-serif;background:#0b0f14;color:#e6f1f5;max-width:560px;margin:0 auto;padding:20px}
a.btn,button{display:inline-block;background:#1db954;color:#000;border:0;border-radius:10px;padding:12px 18px;font-size:16px;text-decoration:none;cursor:pointer}
textarea{width:100%;box-sizing:border-box;height:110px;background:#141a22;color:#e6f1f5;border:1px solid #2a3442;border-radius:8px;padding:8px;font-size:14px}
li{margin:14px 0}code{background:#141a22;padding:2px 5px;border-radius:4px}#msg{margin-top:12px;font-weight:600}</style></head><body>
<h2>Spotify na kiosku</h2>
<ol>
<li><a class="btn" id="go" href="#">1. Zaloguj w Spotify</a><br><small>Otworzy się strona Spotify. Zaloguj się i zaakceptuj.</small></li>
<li>Na końcu przeglądarka pokaże błąd połączenia z <code>127.0.0.1</code> — to normalne.
Skopiuj <b>cały adres</b> z paska (zaczyna się od <code>http://127.0.0.1:5070/spotify/callback?code=</code>) i wklej tutaj:<br>
<textarea id="u" placeholder="http://127.0.0.1:5070/spotify/callback?code=...&state=..."></textarea><br><br>
<button id="send">2. Zakończ logowanie</button><div id="msg"></div></li></ol>
<script>
document.getElementById('go').onclick=async(e)=>{e.preventDefault();const r=await fetch('/spotify/auth/url');const j=await r.json();location.href=j.url;};
document.getElementById('send').onclick=async()=>{const m=document.getElementById('msg');m.textContent='…';
const r=await fetch('/spotify/auth/exchange',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:document.getElementById('u').value.trim()})});
const j=await r.json();m.textContent=j.ok?'Zalogowano. Możesz zamknąć tę stronę i wrócić do kiosku.':('Błąd: '+(j.error||r.status));};
</script></body></html>"""


async def pub_login(request):
    return web.Response(text=LOGIN_HTML, content_type="text/html")


async def pub_auth_url(request):
    return web.json_response({"url": new_auth_url()})


async def pub_exchange(request):
    try:
        data = await request.json()
        q = urllib.parse.parse_qs(urllib.parse.urlparse(data.get("url", "")).query)
        if "error" in q:
            raise RuntimeError("Spotify: " + q["error"][0])
        await finish_login(q["code"][0], q["state"][0])
        return web.json_response({"ok": True})
    except Exception as e:
        return web.json_response({"ok": False, "error": str(e)[:200]}, status=400)


async def pub_callback(request):
    try:
        if "error" in request.query:
            raise RuntimeError("Spotify: " + request.query["error"])
        await finish_login(request.query["code"], request.query["state"])
        return web.Response(text="<meta charset=utf-8><body style='font-family:sans-serif;background:#0b0f14;color:#e6f1f5;padding:30px'><h2>Zalogowano w Spotify ✔</h2>Możesz wrócić do kiosku.", content_type="text/html")
    except Exception as e:
        return web.Response(text="Błąd logowania: %s" % e, status=400)


# ---------------------------------------------------------------- trasy lokalne (panel kiosku)
async def auth_status(request):
    tok = await get_access_token()
    name = None
    if tok:
        async with http.get(API + "/me", headers={"Authorization": "Bearer " + tok}) as r:
            if r.status == 200:
                name = (await r.json()).get("display_name") or "ok"
            elif r.status in (401, 403):
                tok = None
    sc = (load_tokens() or {}).get("scope", "")
    return web.json_response({"logged_in": bool(tok and name), "name": name, "can_save": "user-library-modify" in sc}, headers=CORS)


async def auth_logout(request):
    try: os.remove(TOKEN_FILE)
    except Exception: pass
    return web.json_response({"ok": True}, headers=CORS)


API_GET_OK = re.compile(r"^(search|me/library/contains|me/playlists|me/tracks|me/albums|me/shows|me/player|me/player/devices|me/player/currently-playing|"
                        r"playlists/[A-Za-z0-9]+/items|albums/[A-Za-z0-9]+/tracks|shows/[A-Za-z0-9]+/episodes)$")


async def api_get(request):
    tail = request.match_info["tail"]
    if not API_GET_OK.match(tail):
        return web.json_response({"error": "niedozwolone"}, status=403, headers=CORS)
    tok = await get_access_token()
    if not tok:
        return web.json_response({"error": "niezalogowany"}, status=401, headers=CORS)
    left = rl_left()
    if left:
        return web.json_response(rl_json(left), status=429, headers=dict(CORS, **{"Retry-After": str(left)}))
    key = tail + "?" + urllib.parse.urlencode(sorted(request.query.items()))
    ttl = {"me/player": 3.0, "me/player/devices": 8.0, "me/player/currently-playing": 3.0}.get(tail, 0)
    lock = LOCKS.setdefault(key, asyncio.Lock())
    async with lock:
        c = RCACHE.get(key)
        if ttl and c and c[0] > time.time():
            return web.Response(body=c[2], status=c[1], content_type="application/json", headers=CORS)
        left = rl_left()
        if left:
            return web.json_response(rl_json(left), status=429, headers=dict(CORS, **{"Retry-After": str(left)}))
        async with http.get(API + "/" + tail, params=request.query, headers={"Authorization": "Bearer " + tok}) as r:
            body = await r.read()
            st = r.status
        if ttl and st in (200, 204):
            RCACHE[key] = (time.time() + (ttl * 1.0 if (st == 204 and tail == "me/player") else ttl), st, body)
        return web.Response(body=body, status=st, content_type="application/json", headers=CORS)


async def find_device(tok):
    async with http.get(API + "/me/player/devices", headers={"Authorization": "Bearer " + tok}) as r:
        if r.status != 200:
            return None
        for d in (await r.json()).get("devices", []):
            if d.get("name") == DEVICE_NAME:
                return d.get("id")
    return None


async def uri_context(tok, uri):
    """Spotify (librespot) odrzuca PUT /me/player/play z samą listą `uris` (403 Restriction violated) — gra tylko z kontekstem.
    Dla utworu / odcinka znajdujemy więc album / program i gramy go z offsetem na wybranym elemencie."""
    m = re.match(r"^spotify:(track|episode):([A-Za-z0-9]+)$", uri or "")
    if not m:
        return None
    kind, id_ = m.groups()
    try:
        async with http.get(API + ("/tracks/" if kind == "track" else "/episodes/") + id_, headers={"Authorization": "Bearer " + tok}) as r:
            if r.status != 200:
                return None
            j = await r.json()
    except Exception:
        return None
    return ((j.get("album") if kind == "track" else j.get("show")) or {}).get("uri")


async def is_playing(tok):
    try:
        async with http.get(API + "/me/player", headers={"Authorization": "Bearer " + tok}) as r:
            if r.status != 200:
                return False
            j = await r.json()
            return bool(j.get("is_playing"))
    except Exception:
        return False


async def heal_after_play(payload, gen):
    """Po zmianie sieci (np. logowanie do portalu w hotelu) librespot potrafi zostać z martwą sesją: Spotify przyjmuje
    polecenie (204), ale nic nie gra. Gdy po kilku sekundach nic nie gra, restartujemy librespot i ponawiamy polecenie."""
    await asyncio.sleep(6)
    if gen != state.get("play_gen"):
        return
    tok = await get_access_token()
    if not tok or await is_playing(tok):
        return
    p = state.get("proc")
    if p:
        try: p.kill()
        except Exception: pass
    await asyncio.sleep(14)
    tok = await get_access_token()
    dev = None
    for _ in range(6):
        dev = await find_device(tok)
        if dev:
            break
        await asyncio.sleep(2)
    if dev and gen == state.get("play_gen"):
        try:
            async with http.put(API + "/me/player/play", params={"device_id": dev}, json=payload, headers={"Authorization": "Bearer " + tok}) as r:
                await r.text()
        except Exception:
            pass


async def play(request):
    tok = await get_access_token()
    if not tok:
        return web.json_response({"error": "niezalogowany"}, status=401, headers=CORS)
    if rl_left():
        return web.json_response({"ok": False, "status": 429, "detail": "Limit zapytań Spotify - spróbuj za %d min" % ((rl_left() + 59) // 60)}, headers=CORS)
    try:
        body = await request.json()
    except Exception:
        body = {}
    payload = {k: body[k] for k in ("context_uri", "uris", "offset") if k in body}
    dev = None
    for _ in range(4):
        dev = await find_device(tok)
        if dev:
            break
        await asyncio.sleep(1.5)
    if not dev:
        return web.json_response({"error": "Urządzenie „%s” niewidoczne w Spotify. Wybierz je raz w aplikacji na telefonie." % DEVICE_NAME}, status=404, headers=CORS)
    if payload.get("uris") and "context_uri" not in payload:
        uris = [u for u in payload["uris"] if isinstance(u, str)]
        ctx = await uri_context(tok, uris[0]) if uris else None
        if ctx:
            payload = {"context_uri": ctx, "offset": {"uri": uris[0]}}
            # Bez doklejania reszty do kolejki Spotify: zostawione w niej utwory podbierały potem "next" zamiast kolejnego utworu albumu.
    async def put_play(device):
        async with http.put(API + "/me/player/play", params={"device_id": device}, json=payload, headers={"Authorization": "Bearer " + tok}) as rr_:
            return rr_.status, await rr_.text()
    st, txt = await put_play(dev)
    if st in (404, 502, 503):
        # urządzenie widoczne, ale martwe (np. po zmianie sieci): restart librespot i jedna ponowna próba
        p = state.get("proc")
        if p:
            try: p.kill()
            except Exception: pass
        await asyncio.sleep(14)
        dev2 = None
        for _ in range(6):
            dev2 = await find_device(tok)
            if dev2:
                break
            await asyncio.sleep(2)
        if dev2:
            st, txt = await put_play(dev2)
    class _R:  # zgodność z dalszym kodem
        status = st
    r = _R()
    if True:
        if r.status in (200, 202, 204):
            state["play_gen"] = state.get("play_gen", 0) + 1
            asyncio.ensure_future(heal_after_play(payload, state["play_gen"]))
        return web.json_response({"ok": r.status in (200, 202, 204), "status": r.status, "detail": txt[:200]}, headers=CORS)


_dev_cache = {"id": None, "t": 0.0}


async def cached_device(tok, force=False):
    """Id urządzenia z pamięci podręcznej (60 s) — bez dodatkowego zapytania do Spotify przy każdym poleceniu."""
    if not force and _dev_cache["id"] and time.monotonic() - _dev_cache["t"] < 60:
        return _dev_cache["id"]
    dev = await find_device(tok)
    _dev_cache["id"] = dev
    _dev_cache["t"] = time.monotonic()
    return dev


async def control(request):
    act = request.match_info["act"]
    tok = await get_access_token()
    if not tok:
        return web.json_response({"error": "niezalogowany"}, status=401, headers=CORS)
    if rl_left():
        return web.json_response({"ok": False, "status": 429, "detail": "Limit zapytań Spotify - spróbuj za %d min" % ((rl_left() + 59) // 60)}, headers=CORS)
    H = {"Authorization": "Bearer " + tok}
    table = {"pause": ("PUT", "/me/player/pause"), "resume": ("PUT", "/me/player/play"),
             "next": ("POST", "/me/player/next"), "previous": ("POST", "/me/player/previous"),
             "seek": ("PUT", "/me/player/seek"), "shuffle": ("PUT", "/me/player/shuffle")}
    toggled = None
    if act == "toggle":          # przełącz wg PRAWDZIWEGO stanu Spotify (nie wg stanu zapamiętanego w panelu)
        playing = False
        async with http.get(API + "/me/player", headers=H) as r:
            if r.status == 200:
                try:
                    playing = bool((await r.json()).get("is_playing"))
                except Exception:
                    playing = False
        act = "pause" if playing else "resume"
        toggled = not playing
    if act not in table:
        return web.json_response({"error": "niedostępne"}, status=400, headers=CORS)
    m, path = table[act]
    params = {}
    if act == "seek":            # przewijanie: ?position_ms=<ms od początku utworu>
        try:
            params["position_ms"] = str(max(0, int(request.query["position_ms"])))
        except Exception:
            return web.json_response({"error": "zła pozycja"}, status=400, headers=CORS)
    elif act == "shuffle":       # losowo: ?state=true|false
        st = request.query.get("state", "")
        if st not in ("true", "false"):
            return web.json_response({"error": "zły stan"}, status=400, headers=CORS)
        params["state"] = st
    status = 0
    for attempt in range(2):     # drugi raz: odśwież urządzenie, gdyby zniknęło (np. po restarcie librespot)
        dev = await cached_device(tok, force=(attempt == 1))
        if not dev:
            return web.json_response({"error": "niedostępne"}, status=400, headers=CORS)
        params["device_id"] = dev
        async with http.request(m, API + path, params=params, headers=H) as r:
            status = r.status
        if status in (200, 202, 204):
            break
        if status not in (404, 502, 503):
            break
    out = {"ok": status in (200, 202, 204), "status": status}
    if toggled is not None and out["ok"]:
        out["playing"] = toggled
    return web.json_response(out, headers=CORS)


async def library(request):
    """Dodaj/usuń z biblioteki (serca w panelu): body {uri, save}. Wymaga zgody user-library-modify."""
    tok = await get_access_token()
    if not tok:
        return web.json_response({"ok": False, "error": "login"}, status=401, headers=CORS)
    try:
        b = await request.json()
        uri = b["uri"]
        if not re.match(r"^spotify:(track|album):[A-Za-z0-9]+$", uri):
            raise ValueError("uri")
    except Exception:
        return web.json_response({"ok": False, "error": "zły adres"}, status=400, headers=CORS)
    m = "PUT" if b.get("save") else "DELETE"
    async with http.request(m, API + "/me/library", params={"uris": uri}, headers={"Authorization": "Bearer " + tok}) as r:
        txt = await r.text()
        err = None
        if r.status in (401, 403):
            err = "scope"
        elif r.status >= 300:
            err = "HTTP %s" % r.status
        return web.json_response({"ok": r.status < 300, "status": r.status, "error": err, "detail": txt[:200]}, headers=CORS)


@web.middleware
async def cors_mw(request, handler):
    if request.method == "OPTIONS":
        return web.Response(status=204, headers=dict(CORS, **{"Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS", "Access-Control-Allow-Headers": "Content-Type"}))
    if request.method != "GET":
        RCACHE.clear()
    return await handler(request)


async def _on_req_end(session, ctx, params):
    r = params.response
    if r.status == 429 and "api.spotify.com" in str(params.url):
        try:
            ra = int(r.headers.get("Retry-After", "60"))
        except Exception:
            ra = 60
        RL["until"] = time.time() + min(max(ra, 5), 7200) + 2


async def device_watch():
    """Po zmianie sieci / zaniku internetu librespot potrafi zostać z martwą sesją: proces działa, ale Spotify nie ma
    "Kiosk Leśnica" na liście urządzeń. Gdy urządzenia brakuje 3 kontrole z rzędu (~2 min), restartujemy librespot
    (pętla run_librespot uruchomi go ponownie). Błąd sieci / limit / brak logowania = stan nieznany, nic nie robimy."""
    missing = 0
    last_fix = 0.0
    await asyncio.sleep(60)
    while True:
        await asyncio.sleep(45)
        try:
            if rl_left() or not state.get("running"):
                missing = 0
                continue
            tok = await get_access_token()
            if not tok:
                continue
            async with http.get(API + "/me/player/devices", headers={"Authorization": "Bearer " + tok}) as r:
                if r.status != 200:
                    continue
                devs = (await r.json()).get("devices", [])
            if any(d.get("name") == DEVICE_NAME for d in devs):
                missing = 0
                continue
            missing += 1
            if missing >= 3 and time.time() - last_fix > 300:
                print("device_watch: brak '%s' na liście urządzeń (%d kontrole) - restart librespot" % (DEVICE_NAME, missing), flush=True)
                missing = 0
                last_fix = time.time()
                pr = state.get("proc")
                if pr:
                    try: pr.kill()
                    except Exception: pass
        except asyncio.CancelledError:
            raise
        except Exception:
            pass


async def on_start(app):
    global http
    tc = aiohttp.TraceConfig()
    tc.on_request_end.append(_on_req_end)
    http = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15), trace_configs=[tc])
    app["lib"] = asyncio.create_task(run_librespot())
    app["pacer"] = asyncio.create_task(pacer())
    app["devwatch"] = asyncio.create_task(device_watch())


app = web.Application(middlewares=[cors_mw])
app.router.add_get("/stream.wav", stream)
app.router.add_get("/status", status)
app.router.add_get("/pub/login", pub_login)
app.router.add_get("/pub/auth/url", pub_auth_url)
app.router.add_post("/pub/auth/exchange", pub_exchange)
app.router.add_get("/pub/callback", pub_callback)
app.router.add_get("/auth/status", auth_status)
app.router.add_post("/auth/logout", auth_logout)
app.router.add_get("/api/{tail:.*}", api_get)
app.router.add_post("/play", play)
app.router.add_post("/library", library)
app.router.add_post("/control/{act}", control)
app.on_startup.append(on_start)
web.run_app(app, host=HOST, port=PORT, print=None)
