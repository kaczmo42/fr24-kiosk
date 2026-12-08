/* Wygaszacz „Góry z pogodą” dla stacji FlightRadar24 (lesnica-panel.html) — ta sama scena co na Volumio.
   Pogoda dla punktu wybranego na mapie (HOME z panelu). Otwierany przyciskiem w panelu pogody, zamykany dotknięciem.
   Pogoda: słońce / księżyc (z fazą), chmury, mgła, mżawka, deszcz, śnieg, burza z błyskawicami.
   Pozycja słońca i księżyca liczona z wschodu i zachodu dla współrzędnych LOC, więc działa z czasem letnim i zimowym.
   Test: ambient-test.html?code=61&cloud=95&wind=20&light=1&frac=0.4&age=0.5&bolt=1 */
(function(){
  "use strict";
  var ov = document.createElement("div"); ov.id = "mtn-saver";
  var cv = document.createElement("canvas"); cv.id = "mtn-canvas"; ov.appendChild(cv);
  var FONT = "'JetBrains Mono', ui-monospace, 'DejaVu Sans Mono', monospace", isOpen = false, openedAt = 0, hideTimer = null, placeTxt = "", placeAt = 0;
  var Q = 0.5, LV = 1, GAP = 28, LEVELS = [[0.6, 12], [0.5, 12], [0.42, 12], [0.36, 12]], clockIv = null, perf = { n: 0, t0: 0, skip: 0 };
  var nightOn = false, lastAct = Date.now(), nightIv = null, sleepTimer = null, lastPX = -1, lastPY = -1;
  var nEl = document.createElement("div"), nTxt = document.createElement("div");
  var cvB = document.createElement("canvas"), tEl = document.createElement("div"), dEl = document.createElement("div"), pEl = document.createElement("div");
  var W = 848, H = 480, HOR = Math.round(H * 0.72), LH = H - HOR - 6;
  var LOC = { lat: 51.1272, lon: 16.8778 };
  function syncLoc(){ try { var h = window.__HOME; if (h && isFinite(h.lat) && isFinite(h.lon)){ LOC.lat = h.lat; LOC.lon = h.lon; } } catch (e) {} }
  var TEST = window.AMB_TEST || null;
  var S = { code: 0, cl: null, wind: 8, fetched: 0 };
  var raf = null, last = 0, stopTimer = null, fTimer = null, built = null, lastCheck = -1e9;
  var ST = { cy: null, D: null, hor: [12, 42, 58] };
  var BG, M1, M2, M3, F, LAKE, MOON, SUNG, MOONG, CLS = [], STARS = [], CLD = [];
  var meteor = { t0: -99, x: 0, y: 0 }, CLC = [], cph = 0, fph = 0;
  var bolt = { t0: -99, next: 2, pts: [], br: [] };

  function rnd(i, k){ var x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); }
  function mkF(w, h){ var e = document.createElement("canvas"); e.width = w; e.height = h; return e; }
  function mk(w, h){ var e = mkF(Math.max(1, Math.ceil(w * Q)), Math.max(1, Math.ceil(h * Q))); e.__w = w; e.__h = h; return e; }
  function G(c){ var g = c["getContext"]("2d"); g.setTransform(c.width / c.__w, 0, 0, c.height / c.__h, 0, 0); return g; }
  function cl(v, a, b){ return v < a ? a : (v > b ? b : v); }
  function mix(a, b, t){ return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function mul(c, k){ return [c[0] * k, c[1] * k, c[2] * k]; }
  function rgb(c, a){ return "rgba(" + Math.round(c[0]) + "," + Math.round(c[1]) + "," + Math.round(c[2]) + "," + (a === undefined ? 1 : a) + ")"; }
  function ridge(x){ return Math.min(1, Math.abs(Math.sin(x * 0.9) * 0.5 + Math.sin(x * 2.3 + 1.3) * 0.3 + Math.sin(x * 5.1 + 2) * 0.15) * 0.95 + 0.08 * Math.sin(x * 0.3)); }

  /* ---------- słońce i księżyc ---------- */
  function sunTimes(base){            // base = Date.UTC(rok, mies, dzień) lokalnej daty
    var y = new Date(base).getUTCFullYear(), N = Math.round((base - Date.UTC(y, 0, 0)) / 86400000), rad = Math.PI / 180;
    var decl = 23.44 * rad * Math.sin(2 * Math.PI * (284 + N) / 365), lat = LOC.lat * rad;
    var cosH = (Math.sin(-0.833 * rad) - Math.sin(lat) * Math.sin(decl)) / (Math.cos(lat) * Math.cos(decl));
    var Hh = Math.acos(cl(cosH, -1, 1)) / rad / 15;
    var B = 2 * Math.PI * (N - 81) / 364, eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);
    var noon = 12 - LOC.lon / 15 - eot / 60;
    return { rise: base + (noon - Hh) * 3600000, set: base + (noon + Hh) * 3600000 };
  }
  function cycle(now){
    if (window.__ambLight !== undefined) return { L: +window.__ambLight, day: +window.__ambLight >= 0.5, frac: +window.__ambFrac };
    if (TEST && TEST.light !== undefined){ var Lt = cl(+TEST.light, 0, 1); return { L: Lt, day: Lt >= 0.5, frac: TEST.frac !== undefined ? +TEST.frac : 0.4 }; }
    var nd = new Date(now), base = Date.UTC(nd.getFullYear(), nd.getMonth(), nd.getDate()), T = sunTimes(base);
    var m = Math.min(now - T.rise, T.set - now), L = cl((m / 60000 + (m >= 0 ? 30 : 70)) / (m >= 0 ? 60 : 140), 0, 1), day = now >= T.rise && now <= T.set, frac;
    if (day) frac = (now - T.rise) / (T.set - T.rise);
    else if (now < T.rise){ var p = sunTimes(base - 86400000).set; frac = (now - p) / (T.rise - p); }
    else { var n = sunTimes(base + 86400000).rise; frac = (now - T.set) / (n - T.set); }
    return { L: L, day: day, frac: cl(frac, 0, 1) };
  }
  function moonAge(now){ var a = (((now / 86400000 + 2440587.5) - 2451550.1) / 29.530588853) % 1; return a < 0 ? a + 1 : a; }

  /* ---------- pogoda ---------- */
  function derive(){
    var c = S.code, p = { type: 0, i: 0 };
    var rainI = { 61: 0.4, 63: 0.7, 65: 1, 66: 0.55, 67: 0.95, 80: 0.45, 81: 0.75, 82: 1, 95: 0.85, 96: 1, 99: 1 };
    var snowI = { 71: 0.4, 73: 0.7, 75: 1, 77: 0.35, 85: 0.5, 86: 1 };
    if (c >= 51 && c <= 57){ p.type = 1; p.i = c === 51 ? 0.3 : (c === 53 ? 0.5 : 0.7); }
    else if (rainI[c] !== undefined){ p.type = 2; p.i = rainI[c]; }
    else if (snowI[c] !== undefined){ p.type = 3; p.i = snowI[c]; }
    var thunder = (c === 95 || c === 96 || c === 99), fog = (c === 45 || c === 48);
    var cv0 = (S.cl === null || S.cl === undefined || isNaN(S.cl)) ? null : cl(S.cl / 100, 0, 1), cover;
    if (c === 0) cover = cv0 === null ? 0.05 : Math.min(cv0, 0.12);
    else if (c === 1) cover = cv0 === null ? 0.2 : cl(cv0, 0.12, 0.4);
    else if (c === 2) cover = cv0 === null ? 0.5 : cl(cv0, 0.35, 0.75);
    else if (c === 3) cover = cv0 === null ? 0.95 : Math.max(cv0, 0.85);
    else cover = Math.max(cv0 === null ? 0.95 : cv0, 0.9);
    var heavy = thunder ? 1 : (p.type === 2 ? 0.35 + 0.45 * p.i : (p.type === 1 ? 0.3 : (p.type === 3 ? 0.2 : 0)));
    return { p: p, thunder: thunder, fog: fog, cover: cover, heavy: heavy, wind: S.wind || 0 };
  }
  function fetchWx(){
    if (TEST) return;
    clearTimeout(fTimer); syncLoc(); var reqKey = LOC.lat.toFixed(3) + "," + LOC.lon.toFixed(3);
    var url = "https://api.open-meteo.com/v1/forecast?latitude=" + LOC.lat + "&longitude=" + LOC.lon +
      "&current=weather_code,cloud_cover,wind_speed_10m,temperature_2m,wind_direction_10m,pressure_msl,wind_gusts_10m&hourly=precipitation_probability&timezone=auto&forecast_days=1";
    var ctl = new AbortController(), to = setTimeout(function(){ ctl.abort(); }, 9000);
    (window.wxMeteoFetch ? window.wxMeteoFetch(url, { signal: ctl.signal, cache: "no-store" }) : fetch(url, { signal: ctl.signal, cache: "no-store" })).then(function(r){ clearTimeout(to); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function(w){
        var c = w && w.current; if (!c || c.weather_code === undefined || c.weather_code === null) throw new Error("brak danych");
        S.code = c.weather_code; S.cl = c.cloud_cover; S.wind = c.wind_speed_10m || 0; S.fetched = Date.now();
        S.temp = c.temperature_2m; S.wdir = c.wind_direction_10m; S.gust = c.wind_gusts_10m || 0; S.pres = c.pressure_msl; S.off = w.utc_offset_seconds;
        try { var hp = w.hourly && w.hourly.precipitation_probability, ht = w.hourly && w.hourly.time, ix = 0, pre = String(c.time || "").slice(0, 13);
          if (ht && pre) for (var q = 0; q < ht.length; q++) if (String(ht[q]).slice(0, 13) === pre){ ix = q; break; }
          S.pp = hp ? (hp[ix] || 0) : 0; } catch (e) {}
        S.loc = reqKey;
        try { if (window.WxBlend) WxBlend.refine(LOC.lat, LOC.lon, S, "code", "cl"); } catch (e) {}
        fTimer = setTimeout(fetchWx, 5 * 60 * 1000);
      })
      .catch(function(){ clearTimeout(to); fTimer = setTimeout(fetchWx, 60 * 1000); });
  }

  /* ---------- warstwy statyczne (przebudowa przy zmianie pogody / pory dnia) ---------- */
  function range(base, amp, f, seed, fillFn, stroke){
    var m = mk(W, H), g = G(m);
    g.beginPath(); g.moveTo(0, H);
    for (var x = 0; x <= W; x += 4) g.lineTo(x, base - ridge(x * f + seed * 10) * amp);
    g.lineTo(W, H); g.closePath(); g.fillStyle = fillFn(g); g.fill();
    if (stroke){
      g.beginPath();
      for (var x2 = 0; x2 <= W; x2 += 4){ var y = base - ridge(x2 * f + seed * 10) * amp; if (x2 === 0) g.moveTo(x2, y); else g.lineTo(x2, y); }
      g.strokeStyle = stroke; g.lineWidth = 1.6; g.stroke();
    }
    return m;
  }
  function cloudSprite(seed, lit, shade){
    var s = mk(320, 120), g = G(s), n = 13;
    for (var i = 0; i < n; i++){
      var u = i / (n - 1), mid = 1 - Math.abs(u - 0.5) * 2;
      var x = 40 + u * 240 + (rnd(i, seed) - 0.5) * 30, r = 26 + mid * 22 + rnd(i, seed + 1) * 14, y = 70 - mid * 18 + (rnd(i, seed + 2) - 0.5) * 14;
      var gr = g.createRadialGradient(x, y - r * 0.25, 0, x, y, r);
      gr.addColorStop(0, rgb(lit, 0.95)); gr.addColorStop(0.6, rgb(lit, 0.55)); gr.addColorStop(1, rgb(lit, 0));
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
    }
    g.globalCompositeOperation = "source-atop";
    var sg = g.createLinearGradient(0, 30, 0, 105); sg.addColorStop(0, rgb(shade, 0)); sg.addColorStop(1, rgb(shade, 0.75));
    g.fillStyle = sg; g.fillRect(0, 0, 320, 120);
    return s;
  }
  function moonSprite(age){
    var s = mk(64, 64), g = G(s), r = 22, cx = 32, cy = 32;
    g.fillStyle = "rgba(48,60,84,0.9)"; g.beginPath(); g.arc(cx, cy, r, 0, 6.2832); g.fill();
    var waxing = age < 0.5, k = Math.cos(2 * Math.PI * age);
    g.beginPath(); g.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, !waxing);
    g.ellipse(cx, cy, Math.max(0.01, r * Math.abs(k)), r, 0, Math.PI / 2, -Math.PI / 2, waxing === (k > 0));
    g.closePath();
    var gr = g.createRadialGradient(cx - 6, cy - 6, 2, cx, cy, r); gr.addColorStop(0, "#f4f6fb"); gr.addColorStop(1, "#cfd6e2");
    g.fillStyle = gr; g.fill();
    return s;
  }
  var SUNC = {};
  function sunSpr(fr){      // kolor słońca zależy od wysokości: pomarańcz -> mocny żółty -> pełny dzień -> żółty -> blady pomarańcz
    var e = Math.sin(Math.PI * Math.min(1, Math.max(0, fr))), k = Math.round(e * 12), set = fr > 0.5 ? 1 : 0, key = k + "_" + set;
    if (SUNC[key]) return SUNC[key];
    var u = Math.min(1, k / 12 / 0.55), v = Math.max(0, (k / 12 - 0.55) / 0.45);
    function mix(a, b, t){ return Math.round(a + (b - a) * t); }
    var lo = set ? [244, 158, 84] : [255, 138, 40], md = [255, 208, 52], hi = [255, 240, 150];
    var c1 = u < 1 ? [mix(lo[0], md[0], u), mix(lo[1], md[1], u), mix(lo[2], md[2], u)] : [mix(md[0], hi[0], v), mix(md[1], hi[1], v), mix(md[2], hi[2], v)];
    var core = [mix(c1[0], 255, 0.55 * v + 0.2 * u), mix(c1[1], 252, 0.55 * v + 0.2 * u), mix(c1[2], 235, 0.5 * v + 0.15 * u)];
    function R(a, al){ return "rgba(" + a[0] + "," + a[1] + "," + a[2] + "," + al + ")"; }
    SUNC[key] = glowSprite(340, [[0, R(core, 1)], [0.07, R(core, 1)], [0.095, R(c1, 0.7)], [0.3, R(c1, 0.22)], [1, R(c1, 0)]]);
    return SUNC[key];
  }
  var FX = { init: 0, nm: 0, ns: 0, nl: 0, np: 0, m: null, s: [], l: null, p: null };
  function skyFx(ctx, t, sa){   // spadające gwiazdy (rzadko, różne kierunki), satelity, pociąg Starlink, samolot z mrugającymi światłami
    var i, R = Math.random;
    if (!FX.init){ FX.init = 1; FX.nm = t + 25 + R() * 60; FX.ns = t + 6 + R() * 20; FX.nl = t + 90 + R() * 180; FX.np = t + 12 + R() * 40; }
    function path(a, b, y0, y1, sl){ var dir = R() < 0.5 ? 1 : -1, sp = a + R() * (b - a); return { x0: dir > 0 ? -20 : W + 20, y0: HOR * (y0 + R() * (y1 - y0)), vx: dir * sp, vy: (R() * 2 - 1) * sl * sp, t0: t, fadeAt: R() < 0.4 ? 0.35 + R() * 0.4 : 2 }; }
    ctx.globalAlpha = 1;
    if (sa > 0.5 && !FX.m && t > FX.nm){
      var th = (12 + R() * 58) * Math.PI / 180, sg = R() < 0.5 ? 1 : -1, ln = 200 + R() * 140;
      FX.m = { x: W * (0.12 + 0.76 * R()), y: HOR * (0.04 + 0.34 * R()), dx: sg * Math.cos(th) * ln, dy: Math.sin(th) * ln, t0: t, d: 0.6 + R() * 0.5, tl: 0.28 + R() * 0.2 };
    }
    if (FX.m){
      var m = FX.m, mp = (t - m.t0) / m.d;
      if (mp >= 1){ FX.m = null; FX.nm = t + 70 + R() * 140; }
      else {
        var hx = m.x + m.dx * mp, hy = m.y + m.dy * mp, tx = hx - m.dx * m.tl, ty = hy - m.dy * m.tl, gr = ctx.createLinearGradient(tx, ty, hx, hy), ma = Math.min(1, (1 - mp) * 1.6) * sa;
        gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(1, "rgba(255,255,255," + (0.9 * ma).toFixed(2) + ")");
        ctx.strokeStyle = gr; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
      }
    }
    if (sa > 0.4 && t > FX.ns && FX.s.length < 2){ FX.s.push(path(22, 44, 0.06, 0.45, 0.18)); FX.ns = t + 45 + R() * 90; }
    for (i = FX.s.length - 1; i >= 0; i--){
      var st = FX.s[i], u = t - st.t0, x = st.x0 + st.vx * u, y = st.y0 + st.vy * u, fr = (x + 20) / (W + 40);
      if (st.vx < 0) fr = 1 - fr;
      if (x < -30 || x > W + 30 || y < 0 || y > HOR){ FX.s.splice(i, 1); continue; }
      var al = sa * 0.85 * Math.min(1, u / 1.5) * (fr > st.fadeAt ? Math.max(0, 1 - (fr - st.fadeAt) / 0.08) : 1);
      if (al > 0.02){ ctx.fillStyle = "rgba(240,244,255," + al.toFixed(2) + ")"; ctx.beginPath(); ctx.arc(x, y, 1.35, 0, 6.2832); ctx.fill(); }
    }
    if (sa > 0.4 && !FX.l && t > FX.nl){ FX.l = path(38, 52, 0.1, 0.4, 0.12); FX.l.n = 7 + Math.floor(R() * 4); FX.l.sp = 15 + R() * 4; }
    if (FX.l){
      var l = FX.l, ul = t - l.t0, vm = Math.sqrt(l.vx * l.vx + l.vy * l.vy), ux = l.vx / vm, uy = l.vy / vm, ins = 0, la = sa * 0.6 * Math.min(1, ul / 1.5);
      for (i = 0; i < l.n; i++){
        var lx = l.x0 + l.vx * ul - ux * i * l.sp, ly = l.y0 + l.vy * ul - uy * i * l.sp;
        if (lx < -10 || lx > W + 10 || ly < 0 || ly > HOR) continue;
        ins++; ctx.fillStyle = "rgba(235,240,255," + (la * (0.75 + 0.25 * Math.sin(t * 5 + i * 1.7))).toFixed(2) + ")"; ctx.beginPath(); ctx.arc(lx, ly, 1.05, 0, 6.2832); ctx.fill();
      }
      if (ul > 3 && !ins){ FX.l = null; FX.nl = t + 240 + R() * 240; }
    }
    if (sa > 0.3 && !FX.p && t > FX.np){ FX.p = path(20, 32, 0.08, 0.4, 0.1); FX.p.ph = R(); }
    if (FX.p){
      var q = FX.p, uq = t - q.t0, qx = q.x0 + q.vx * uq, qy = q.y0 + q.vy * uq;
      if (qx < -30 || qx > W + 30 || qy < 0 || qy > HOR){ FX.p = null; FX.np = t + 60 + R() * 100; }
      else {
        var qa = sa * Math.min(1, uq / 2), bk = (t + q.ph * 3) % 1.0, sb = (t * 0.62 + q.ph) % 1 < 0.05;
        ctx.fillStyle = "rgba(255,238,210," + (0.3 * qa).toFixed(2) + ")"; ctx.beginPath(); ctx.arc(qx, qy, 0.9, 0, 6.2832); ctx.fill();
        if (bk < 0.14){ ctx.fillStyle = "rgba(255,50,40," + (0.28 * qa).toFixed(2) + ")"; ctx.beginPath(); ctx.arc(qx, qy, 5, 0, 6.2832); ctx.fill(); ctx.fillStyle = "rgba(255,70,55," + (0.95 * qa).toFixed(2) + ")"; ctx.beginPath(); ctx.arc(qx, qy, 1.7, 0, 6.2832); ctx.fill(); }
        if (sb){ ctx.fillStyle = "rgba(255,255,255," + (0.22 * qa).toFixed(2) + ")"; ctx.beginPath(); ctx.arc(qx, qy, 6, 0, 6.2832); ctx.fill(); ctx.fillStyle = "rgba(255,255,255," + (0.95 * qa).toFixed(2) + ")"; ctx.beginPath(); ctx.arc(qx, qy, 1.6, 0, 6.2832); ctx.fill(); }
      }
    }
  }
  function glowSprite(size, stops){
    var s = mk(size, size), g = G(s), h = size / 2, gr = g.createRadialGradient(h, h, 0, h, h, h);
    stops.forEach(function(p){ gr.addColorStop(p[0], p[1]); });
    g.fillStyle = gr; g.fillRect(0, 0, size, size); return s;
  }
  /* ---------- pory roku: trawa, kwiaty, liście, śnieg, woda (tylko za dnia) ---------- */
  var SEA = null;
  var GRN = [[58, 118, 48], [92, 150, 58], [128, 176, 70], [46, 96, 52], [150, 185, 80]];
  var FLW = [[255, 224, 80], [250, 250, 244], [246, 150, 192], [172, 124, 224], [236, 72, 62], [130, 182, 242], [255, 170, 60]];
  var LEA = [[190, 48, 34], [226, 122, 34], [236, 192, 52], [150, 70, 30], [122, 134, 52], [208, 84, 36], [176, 150, 40]];
  function g2(c){ return G(c); }
  function seasonParams(now){   // kalendarz skorygowany o aktualną temperaturę i pogodę (śnieg leży tylko gdy zimno lub sypie)
    var r = seasonCal(now);
    if (SCN === "gory" || SCN === "foto" || window.__ambDoy !== undefined || typeof S === "undefined" || S.temp === undefined || S.temp === null) return r;   // oryginalne góry: wyłącznie kalendarz, bez zmian
    var T = +S.temp, snowing = (S.code >= 71 && S.code <= 77) || S.code === 85 || S.code === 86, st = cl((2 - T) / 6, 0, 1);
    var sn = cl(0.3 * r.sn + 0.7 * st, 0, 1); if (snowing) sn = Math.max(sn, 0.6); if (T > 8) sn = 0;
    var warm = cl((T - 6) / 10, 0, 1), gr = r.gr * (0.35 + 0.65 * warm) + (T > 14 ? 0.1 : 0);
    return { sn: sn, fl: r.fl * warm, au: r.au * (sn > 0.5 ? 0.3 : 1), gr: cl(gr, 0, 1) };
  }
  function seasonCal(now){
    var lat = (typeof LOC !== "undefined" ? LOC : HOME).lat, nd = new Date(now);
    var d = Math.floor((Date.UTC(nd.getFullYear(), nd.getMonth(), nd.getDate()) - Date.UTC(nd.getFullYear(), 0, 0)) / 86400000);
    if (TEST && TEST.doy !== undefined) d = +TEST.doy;
    if (window.__ambDoy !== undefined) d = +window.__ambDoy;
    if (lat < 0) d = (d + 182) % 365;
    if (Math.abs(lat) < 25) return { sn: 0, fl: 0.7, au: 0, gr: 1 };
    // [dzień roku, śnieg, kwiaty, jesień, zieleń]
    var A = [[0, 1, 0, 0, 0.1], [60, 0.8, 0, 0, 0.1], [85, 0.15, 0.05, 0, 0.5], [110, 0, 0.5, 0, 0.85], [140, 0, 1, 0, 1], [175, 0, 0.85, 0, 1], [215, 0, 0.5, 0, 0.9],
             [250, 0, 0.15, 0.1, 0.7], [275, 0, 0, 0.8, 0.35], [300, 0, 0, 1, 0.1], [320, 0.15, 0, 0.7, 0], [335, 0.7, 0, 0.15, 0], [350, 1, 0, 0, 0], [366, 1, 0, 0, 0.1]];
    for (var i = 1; i < A.length; i++) if (d <= A[i][0]){
      var a = A[i - 1], b = A[i], u = (d - a[0]) / (b[0] - a[0]);
      return { sn: a[1] + (b[1] - a[1]) * u, fl: a[2] + (b[2] - a[2]) * u, au: a[3] + (b[3] - a[3]) * u, gr: a[4] + (b[4] - a[4]) * u };
    }
    return { sn: 1, fl: 0, au: 0, gr: 0 };
  }
  function seasonKey(){ SEA = seasonParams(Date.now()); return [SEA.sn, SEA.fl, SEA.au, SEA.gr].map(function(v){ return Math.round(v * 8); }).join(""); }
  function speckle(M, SE, dy, depth){
    if (dy < 0.04) return;
    var g = g2(M), k = Math.max(1, W / 848), front = depth === 3, haze = front ? 0 : 0.3, seed = depth * 100, i, j, n;
    var y0 = front ? HOR - 58 : HOR - 120, y1 = front ? HOR + 6 : HOR - 26;
    function pickc(a, q){ return a[Math.floor(rnd(q, seed + 9) * a.length) % a.length]; }
    function hz(col){ return haze ? mix(col, [150, 170, 190], haze) : col; }
    g.save(); g.globalCompositeOperation = "source-atop";
    var wg = SE.gr * (1 - SE.au) * (1 - SE.sn), wa = SE.au * (1 - SE.sn * 0.6), ws = SE.sn, tot = wg + wa + ws;
    if (tot > 0.03){
      n = Math.round((front ? 190 : 220) * k);
      for (i = 0; i < n; i++){
        var x = rnd(i, seed + 1) * W, y = y0 + rnd(i, seed + 2) * (y1 - y0), r = 3 + rnd(i, seed + 3) * 8, q = rnd(i, seed + 4) * tot, col, al;
        if (q < ws){ col = rnd(i, seed + 6) > 0.45 ? [244, 248, 255] : [186, 205, 226]; al = 0.6; }
        else if (q < ws + wa){ col = pickc(LEA, i); al = 0.4 + 0.4 * rnd(i, seed + 5); }
        else { col = pickc(GRN, i); al = 0.3 + 0.35 * rnd(i, seed + 5); }
        g.fillStyle = rgb(hz(col), al * dy * Math.min(1, tot)); g.beginPath(); g.ellipse(x, y, r, r * 0.55, 0, 0, 6.2832); g.fill();
      }
    }
    if (SE.fl * (1 - SE.sn) > 0.04){
      var nc = Math.round((front ? 46 : 30) * k * SE.fl);
      for (i = 0; i < nc; i++){
        var cx = rnd(i, seed + 11) * W, cy2 = y0 + 6 + rnd(i, seed + 12) * (y1 - y0 - 6), c0 = pickc(FLW, i + 50);
        for (j = 0; j < 9; j++){
          var fx = cx + (rnd(i * 9 + j, seed + 13) - 0.5) * 26, fy = cy2 + (rnd(i * 9 + j, seed + 14) - 0.5) * 9, fr = (front ? 1.0 : 0.7) + rnd(i * 9 + j, seed + 15) * (front ? 1.5 : 0.8);
          g.fillStyle = rgb(hz(rnd(i * 9 + j, seed + 16) > 0.8 ? pickc(FLW, i * 9 + j) : c0), 0.92 * dy * (1 - SE.sn)); g.beginPath(); g.arc(fx, fy, fr, 0, 6.2832); g.fill();
        }
      }
    }
    if (SE.sn > 0.25){   // zaśnieżone drzewa iglaste
      var nt = Math.round((front ? 80 : 110) * k * SE.sn);
      for (i = 0; i < nt; i++){
        var tx = rnd(i, seed + 21) * W, ty = y0 + 8 + rnd(i, seed + 22) * (y1 - y0 - 8), th = (front ? 9 : 6) + rnd(i, seed + 23) * (front ? 12 : 6);
        g.fillStyle = rgb(hz([34, 66, 58]), 0.9 * dy * SE.sn); g.beginPath(); g.moveTo(tx, ty - th); g.lineTo(tx + th * 0.38, ty); g.lineTo(tx - th * 0.38, ty); g.closePath(); g.fill();
        g.fillStyle = rgb(hz([246, 250, 255]), 0.85 * dy * SE.sn); g.beginPath(); g.moveTo(tx, ty - th); g.lineTo(tx + th * 0.28, ty - th * 0.45); g.lineTo(tx - th * 0.28, ty - th * 0.45); g.closePath(); g.fill();
      }
    }
    g.restore();
  }

  /* ---------- wybór krajobrazu: gory (oryginał) / dolina / las / pola ---------- */
  var SCN = "gory", MON = "none", ALT = null;
  try { SCN = localStorage.getItem("ambScene") || "gory"; MON = localStorage.getItem("ambMon") || "none"; } catch (e) {}
  if (["gory", "dolina", "las", "pola", "jezioro", "zorza", "bor", "mgly", "morze", "kanion", "fiord", "fuji", "tarasy", "lawenda", "wyspy", "inwersja", "wodospad", "grecja", "amalfi", "rzym"].indexOf(SCN) < 0) SCN = "gory"; MON = "none";
  function sm(u){ return 0.5 + 0.5 * (Math.sin(u) * 0.5 + Math.sin(u * 2.3 + 1.3) * 0.3 + Math.sin(u * 4.1 + 2) * 0.2); }
  function rangeFn(fn, fillFn){
    var m = mk(W, H), g = G(m);
    g.beginPath(); g.moveTo(0, H);
    for (var x = 0; x <= W; x += 3) g.lineTo(x, fn(x));
    g.lineTo(W, H); g.closePath(); g.fillStyle = fillFn(g); g.fill();
    return m;
  }
  function drawTree(g, x, y, h, kd, col, snowy, lit){
    var dk = mul(col, 0.7), lt = mix(col, lit || [255, 240, 200], 0.2), i;
    if (kd === 0){
      var tiers = h > 26 ? 4 : (h > 16 ? 3 : (h > 9 ? 2 : 1)), th = h / (tiers * 0.72 + 0.28);
      for (i = 0; i < tiers; i++){
        var by = y - i * th * 0.72, w = h * (0.25 - i * 0.032), ty = by - th;
        g.fillStyle = rgb(dk); g.beginPath(); g.moveTo(x, ty); g.lineTo(x + w, by); g.lineTo(x - w, by); g.closePath(); g.fill();
        g.fillStyle = rgb(lt); g.beginPath(); g.moveTo(x, ty); g.lineTo(x, by); g.lineTo(x - w, by); g.closePath(); g.fill();
        if (snowy > 0.2){ g.fillStyle = rgb([246, 250, 255], 0.88 * snowy); g.beginPath(); g.moveTo(x, ty); g.lineTo(x + w * 0.7, ty + (by - ty) * 0.7); g.lineTo(x + w * 0.2, ty + (by - ty) * 0.6); g.lineTo(x - w * 0.3, ty + (by - ty) * 0.72); g.lineTo(x - w * 0.7, ty + (by - ty) * 0.7); g.closePath(); g.fill(); }
      }
    } else if (snowy > 0.55){
      var bc = mix([84, 72, 66], col, 0.2);
      g.strokeStyle = rgb(bc); g.lineWidth = Math.max(0.6, h * 0.05); g.lineCap = "round";
      g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - h * 0.62);
      for (i = 0; i < 6; i++){ var by2 = y - h * (0.3 + 0.1 * i), dir = i % 2 ? 1 : -1, ln = h * (0.28 - 0.025 * i); g.moveTo(x, by2); g.lineTo(x + dir * ln, by2 - ln * 0.9); }
      g.stroke();
      g.strokeStyle = "rgba(244,248,255," + (0.8 * snowy).toFixed(2) + ")"; g.lineWidth = Math.max(0.5, h * 0.025);
      g.beginPath(); for (i = 0; i < 6; i++){ var by3 = y - h * (0.3 + 0.1 * i), dir2 = i % 2 ? 1 : -1, ln2 = h * (0.28 - 0.025 * i); g.moveTo(x + dir2 * ln2 * 0.3, by3 - ln2 * 0.27 - h * 0.012); g.lineTo(x + dir2 * ln2, by3 - ln2 * 0.9 - h * 0.012); } g.stroke();
    } else {
      var r = h * 0.3;
      g.fillStyle = rgb(mul(col, 0.45)); g.fillRect(x - Math.max(0.5, h * 0.03), y - h * 0.32, Math.max(1, h * 0.06), h * 0.32);
      g.fillStyle = rgb(dk); g.beginPath(); g.arc(x, y - h * 0.55, r, 0, 6.2832); g.arc(x - r * 0.6, y - h * 0.42, r * 0.74, 0, 6.2832); g.arc(x + r * 0.6, y - h * 0.42, r * 0.74, 0, 6.2832); g.fill();
      g.fillStyle = rgb(col); g.beginPath(); g.arc(x - r * 0.12, y - h * 0.62, r * 0.82, 0, 6.2832); g.arc(x - r * 0.62, y - h * 0.48, r * 0.58, 0, 6.2832); g.fill();
      g.fillStyle = rgb(lt, 0.8); g.beginPath(); g.arc(x - r * 0.3, y - h * 0.72, r * 0.46, 0, 6.2832); g.fill();
      if (snowy > 0.2){ g.fillStyle = rgb([240, 246, 252], 0.6 * snowy); g.beginPath(); g.arc(x - r * 0.1, y - h * 0.82, r * 0.6, 0, 6.2832); g.fill(); }
    }
  }
  function treeLine(g, fn, n, band, hmin, hmax, seed, tcol, snowy, cf, x0, x1, lit, dep){
    var k = Math.max(1, W / 848), it = [], i;
    for (i = 0; i < n; i++){
      var x = x0 + rnd(i, seed) * (x1 - x0), d = rnd(i, seed + 1);
      it.push({ x: x, y: fn(x) + 1 + d * band, d: d, h: (hmin + rnd(i, seed + 2) * (hmax - hmin)) * k * (dep ? 0.55 + 0.9 * d : 0.85 + 0.3 * d), kd: rnd(i, seed + 3) < cf ? 0 : 1, q: rnd(i, seed + 4) });
    }
    it.sort(function(a, b){ return a.y - b.y; });
    for (i = 0; i < it.length; i++){ var o = it[i]; drawTree(g, o.x, o.y, o.h, o.kd, tcol(o.q, o.kd), snowy, lit); }
  }
  function altScene(SE, dy, L, c, hor, m1s, m2s, m3s, snow){
    ALT = {}; var s = SCN, k = Math.max(1, W / 848);
    if (s !== "dolina" && s !== "pola" && s !== "las") return;
    var lm = 0.2 + 0.8 * L * (1 - 0.18 * c), wg = SE.gr * (1 - SE.au) * (1 - SE.sn), wa = SE.au * (1 - SE.sn * 0.6), ws = SE.sn, tt = Math.max(0.01, wg + wa + ws);
    var lit = mix([255, 220, 160], [255, 255, 255], L);
    function base(haze, dark){
      var col = mix(mix(mix([54, 96, 50], [92, 136, 60], SE.fl * 0.6), [150, 92, 42], wa / tt), [226, 232, 242], ws / tt);
      return mix(mul(col, lm * (dark || 1)), hor, haze);
    }
    function fpal(q, q2){
      var r = q * tt, ix = Math.floor(q2 * 977);
      if (r < ws) return q2 < 0.6 ? [238, 243, 250] : [38, 68, 58];
      if (r < ws + wa) return q2 < 0.22 ? [34, 66, 48] : LEA[ix % LEA.length];
      return q2 < 0.3 ? [26, 60, 42] : GRN[ix % GRN.length];
    }
    function tcol(haze){ return function(q, kd){
      var col, r = q * tt;
      if (kd === 0) col = [24 + q * 14, 58 + q * 22, 42 + q * 10];
      else col = r < ws ? [104, 94, 88] : (r < ws + wa ? LEA[Math.floor(q * 977) % LEA.length] : GRN[Math.floor(q * 977) % GRN.length]);
      return mix(mul(col, lm), hor, haze);
    }; }
    function canopy(g, fn, band, n, seed, haze, r0, r1){
      g.save(); g.globalCompositeOperation = "source-atop";
      for (var i = 0; i < n; i++){
        var x = rnd(i, seed) * W, y = fn(x) + 2 + Math.pow(rnd(i, seed + 1), 0.8) * band, rr = (r0 + rnd(i, seed + 2) * (r1 - r0)) * k, col = fpal(rnd(i, seed + 3), rnd(i, seed + 4));
        g.fillStyle = rgb(mix(mul(col, lm * (0.78 + 0.4 * rnd(i, seed + 5))), hor, haze), 0.6 + 0.35 * rnd(i, seed + 6)); g.beginPath(); g.ellipse(x, y, rr, rr * 0.78, 0, 0, 6.2832); g.fill();
      }
      g.restore();
    }
    function ground(top, bot, ymin){ return function(gg){ var gr = gg.createLinearGradient(0, ymin, 0, ymin + 140); gr.addColorStop(0, rgb(top)); gr.addColorStop(1, rgb(bot)); return gr; }; }
    var snC = SE.sn > 0.25, g, f1, fn2, f3, i;
    function far(c1, ymin){
      return function(gg){
        var gr = gg.createLinearGradient(0, ymin, 0, ymin + 120);
        if (snC){ gr.addColorStop(0, rgb(snow)); gr.addColorStop(0.1 + 0.35 * SE.sn, rgb(mix(snow, c1, 0.25))); gr.addColorStop(0.75, rgb(c1)); }
        else { gr.addColorStop(0, rgb(mix(c1, hor, 0.2))); gr.addColorStop(0.5, rgb(c1)); }
        gr.addColorStop(1, rgb(mul(c1, 0.92))); return gr; };
    }
    if (s === "dolina"){
      f1 = function(x){ return HOR - 82 - 96 * sm(x * 0.0065 + 1.5); };
      fn2 = function(x){ return HOR - 30 - 62 * sm(x * 0.011 + 4); };
      f3 = function(x){ return HOR + 2 - 18 * sm(x * 0.019 + 9); };
      M1 = rangeFn(f1, far(base(0.3), HOR - 178)); g = G(M1); canopy(g, f1, 110, 2600 * k, 311, 0.3, 0.9, 2.0); treeLine(g, f1, 90, 8, 8, 14, 312, tcol(0.52), SE.sn, 0.7, 0, W, lit);
      M2 = rangeFn(fn2, ground(base(0.12), base(0.14, 0.85), HOR - 92)); g = G(M2); canopy(g, fn2, 90, 3200 * k, 322, 0.1, 1.1, 2.6); treeLine(g, fn2, 120, 8, 10, 17, 323, tcol(0.3), SE.sn, 0.55, 0, W, lit);
      M3 = rangeFn(f3, ground(base(0.08), base(0.1, 0.8), HOR - 16)); g = G(M3); treeLine(g, f3, 170, 18, 12, 26, 341, tcol(0.08), SE.sn, 0.45, 0, W, lit, true);
    } else if (s === "pola"){
      f1 = function(x){ return HOR - 104 - 84 * sm(x * 0.0055 + 1); };
      fn2 = function(x){ return HOR - 46 - 72 * sm(x * 0.008 + 3); };
      f3 = function(x){ return HOR + 3 - 34 * sm(x * 0.011 + 7); };
      M1 = rangeFn(f1, far(base(0.3), HOR - 188)); g = G(M1); canopy(g, f1, 90, 900 * k, 311, 0.3, 0.9, 1.8); treeLine(g, f1, 120, 6, 6, 10, 312, tcol(0.4), SE.sn, 0.5, 0, W, lit);
      M2 = rangeFn(fn2, ground(base(0.18), base(0.18, 0.9), HOR - 118)); g = G(M2);
      var P = [[[236, 242, 250], [222, 230, 242], [206, 216, 232], [246, 250, 255]], [[172, 122, 58], [152, 102, 50], [98, 122, 54], [198, 158, 74], [124, 84, 48]], [[96, 140, 58], [132, 166, 70], [190, 178, 78], [228, 202, 62], [72, 120, 54]]];
      g.save(); g.globalCompositeOperation = "source-atop";
      var oo = 0, bi = 0, xx2;
      while (oo < 140){
        var thk = (6 + oo * 0.14 + rnd(bi, 420) * 5) * k, sx = -rnd(bi, 421) * 140;
        while (sx < W){
          var sw = (46 + rnd(Math.floor(sx) + bi * 7, 430) * 150) * k, r0 = rnd(Math.floor(sx) + bi * 13, 440) * tt, pal = r0 < ws ? P[0] : (r0 < ws + wa ? P[1] : P[2]), pc = pal[Math.floor(rnd(Math.floor(sx) + bi * 3, 404) * pal.length) % pal.length];
          g.fillStyle = rgb(mix(mul(pc, lm * (0.88 + 0.22 * rnd(bi, sx + 5))), hor, Math.max(0.04, 0.24 - oo * 0.0015)));
          g.beginPath(); g.moveTo(sx, fn2(sx) + oo);
          for (xx2 = sx; xx2 <= sx + sw; xx2 += 6) g.lineTo(xx2, fn2(xx2) + oo + (xx2 - sx) * 0.03 * (bi % 2 ? 1 : -1));
          for (xx2 = sx + sw; xx2 >= sx; xx2 -= 6) g.lineTo(xx2, fn2(xx2) + oo + thk + (xx2 - sx) * 0.03 * (bi % 2 ? 1 : -1));
          g.closePath(); g.fill();
          g.strokeStyle = rgb([30, 50, 30], 0.2); g.lineWidth = 0.8; g.beginPath(); g.moveTo(sx, fn2(sx) + oo); g.lineTo(sx + sw, fn2(sx + sw) + oo); g.stroke();
          sx += sw;
        }
        oo += thk; bi++;
      }
      g.restore();
      treeLine(g, fn2, 90, 6, 8, 13, 331, tcol(0.28), SE.sn, 0.2, 0, W, lit);
      M3 = rangeFn(f3, ground(base(0.05), base(0.06, 0.85), HOR - 24)); g = G(M3); treeLine(g, f3, 52, 8, 11, 20, 341, tcol(0.05), SE.sn, 0.15, 0, W, lit, true);
    } else {
      f1 = function(x){ return HOR - 60 - 70 * sm(x * 0.008 + 2.2); };
      fn2 = function(x){ var t = x / W, e = Math.pow(Math.abs(t - 0.5) * 2, 1.5); return HOR - 24 - 42 * sm(x * 0.012 + 6) - 70 * e; };
      f3 = function(x){ var t = x / W, e = Math.pow(Math.abs(t - 0.5) * 2, 1.2); return HOR + 6 - 10 * sm(x * 0.02 + 3) - 95 * e; };
      M1 = rangeFn(f1, far(base(0.3), HOR - 130)); g = G(M1); canopy(g, f1, 90, 2400 * k, 311, 0.3, 0.9, 2.0); treeLine(g, f1, 80, 8, 8, 14, 312, tcol(0.52), SE.sn, 0.7, 0, W, lit);
      M2 = rangeFn(fn2, ground(base(0.12), base(0.14, 0.85), HOR - 136)); g = G(M2); canopy(g, fn2, 100, 3400 * k, 322, 0.1, 1.1, 2.7); treeLine(g, fn2, 140, 10, 11, 20, 323, tcol(0.3), SE.sn, 0.55, 0, W, lit);
      M3 = rangeFn(f3, ground(base(0.05), base(0.08, 0.8), HOR - 100)); g = G(M3); treeLine(g, f3, 260, 40, 14, 30, 341, tcol(0.05), SE.sn, 0.45, 0, W, lit, true);
    }
    var vl = s === "dolina", mist = mk(W, H), mg = G(mist), mc0 = mix(hor, [255, 255, 255], 0.3), nm = Math.round((vl ? 34 : (s === "las" ? 14 : 16)) * k), b;
    for (b = 0; b < nm; b++){
      var bx = rnd(b, 411) * W, by = HOR - 34 + rnd(b, 412) * 36, bw = 90 + rnd(b, 413) * 200, bh = 12 + rnd(b, 414) * 22, gr2 = mg.createRadialGradient(bx, by, 0, bx, by, bw);
      gr2.addColorStop(0, rgb(mc0, vl ? 0.55 : 0.3)); gr2.addColorStop(1, rgb(mc0, 0));
      mg.save(); mg.translate(bx, by); mg.scale(1, bh / bw); mg.translate(-bx, -by); mg.fillStyle = gr2; mg.beginPath(); mg.arc(bx, by, bw, 0, 6.2832); mg.fill(); mg.restore();
    }
    ALT.mist = mist; ALT.mistA = vl ? 0.9 : 0.6;
    if (vl || s === "las"){
      var fg = mk(W, H), fgg = G(fg);
      var slope = function(a0, a1, dir){
        var ffn = function(x){ var u = cl(dir > 0 ? (x - a0) / (a1 - a0) : (a1 - x) / (a1 - a0), 0, 1), s3 = u * u * (3 - 2 * u); return H + 10 - s3 * (H + 10 - (HOR - (s === "las" ? 34 : 60))) - 8 * sm(x * 0.03) * s3; };
        var x0 = Math.min(a0, a1), x1 = Math.max(a0, a1), xx;
        var gg = fgg.createLinearGradient(0, HOR - 60, 0, H); gg.addColorStop(0, rgb(base(0.05, 0.9))); gg.addColorStop(1, rgb(base(0.0, 0.62)));
        fgg.fillStyle = gg; fgg.beginPath(); fgg.moveTo(x0, H + 12);
        for (xx = x0; xx <= x1; xx += 4) fgg.lineTo(xx, ffn(xx)); fgg.lineTo(x1, H + 12); fgg.closePath(); fgg.fill();
        treeLine(fgg, ffn, Math.round(300 * k), 130, 16, 38, dir > 0 ? 351 : 361, tcol(0.0), SE.sn, 0.4, x0 + (x1 - x0) * 0.1, x1, lit, true);
      };
      if (vl) slope(W * 0.3, W, 1); else { slope(0, W * 0.34, -1); slope(W * 0.66, W, 1); }
      ALT.fg = fg;
    }
  var rf = mk(W, H), rg = G(rf);   // zbiór do odbicia w wodzie: grzbiety + mgła
  rg.drawImage(M1, 0, 0, W, H); rg.drawImage(M2, 0, 0, W, H); rg.globalAlpha = 0.7; rg.drawImage(mist, 0, 0, W, H); rg.globalAlpha = 1; rg.drawImage(M3, 0, 0, W, H);
  ALT.refl = rf;
  var vg = mk(W, H), vgg = G(vg), vr = vgg.createRadialGradient(W / 2, H * 0.52, H * 0.35, W / 2, H * 0.52, W * 0.62);
  vr.addColorStop(0, "rgba(0,0,0,0)"); vr.addColorStop(1, "rgba(0,0,0,0.3)"); vgg.fillStyle = vr; vgg.fillRect(0, 0, W, H); ALT.vig = vg;
  }
  function drawRefl(ctx, t, D){   // ruchome odbicie brzegu w jeziorze: falowanie rośnie ku widzowi, zanika z głębokością
  var y0 = HOR + 6, wa = 1 + (D.wind || 0) * 0.08, lh = H - y0, qs = ALT.refl.width / W, y, u, sy, off;
  for (y = y0; y < H; y += 2){
    u = (y - y0) / lh; sy = y0 - (y - y0) * 0.85; if (sy < 0) break;
    off = (Math.sin(y * 0.33 - t * 1.7 + Math.sin(y * 0.06) * 3) * (0.6 + 2.8 * u) + Math.sin(y * 0.12 + t * 0.8) * (0.4 + 1.6 * u)) * wa;
    ctx.globalAlpha = 0.5 * Math.pow(1 - u, 1.3) + 0.04;
    ctx.drawImage(ALT.refl, 0, sy * qs, ALT.refl.width, 1.7 * qs + 0.5, off, y, W, 2.2);
  }
  ctx.globalAlpha = 1;
}

  /* ====== scena „jezioro”: malowane góry z jeziorem, drzewa kołyszące się na wietrze, woda z odbiciem; prawdziwa pogoda ====== */
  var JZ = (function(){
    var W = 0, H = 0, HZ = 0, WB = 0, K = 1, P = null, skyC = null, ridC = null, fgC = null, A = null, a = null, vign = null, mistSpr = null;
    var V = "jezioro", clouds = [], cloudSpr = [], near = [], shim = [], glit = [], ripples = [], birds = [], streaks = [], fsun = -1;
    function hx(h){ h = h.replace("#", ""); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
    function R(s){ return function(){ s |= 0; s = s + 0x6D2B79F5 | 0; var t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
    var SEAS = {
      spring: { ridge: [[104, 132, 122], [88, 142, 98], [66, 128, 74]], tree: ["#7cc15a", "#9bd36a", "#5aa04a", "#f0c4d2", "#f6ecf1"], conif: ["#3f7a4a", "#356a42"], grass: "#6fa84e", cap: 0.35 },
      summer: { ridge: [[84, 118, 104], [56, 114, 64], [40, 96, 48]], tree: ["#2f7a3a", "#3c8f45", "#25683a", "#4aa04e", "#1f5a34"], conif: ["#1f5a34", "#25683a"], grass: "#3f8a3c", cap: 0 },
      autumn: { ridge: [[120, 104, 98], [158, 112, 58], [132, 84, 38]], tree: ["#e8a020", "#f2b630", "#d6781c", "#c4571a", "#8fa23a"], conif: ["#2f5a34", "#244a2c"], grass: "#8a7a34", cap: 0.15 },
      winter: { ridge: [[176, 190, 206], [200, 210, 222], [222, 230, 238]], tree: ["#dfe6ec", "#c9d3db", "#edf1f4", "#b9c6d2", "#f4f7f9"], conif: ["#1f3a30", "#2c4638"], grass: "#e6edf2", cap: 1 }
    };
    var SKYT = { night: ["#050917", "#101b3d", "#243660"].map(hx), dawn: ["#47557f", "#d58a6c", "#f7d29a"].map(hx), day: ["#4f86c8", "#86b2e0", "#cfe2f0"].map(hx) };
    var GREYT = { night: [26, 32, 46], dawn: [134, 120, 124], day: [122, 130, 140] }, HAZT = { night: [40, 52, 90], dawn: [246, 214, 170], day: [222, 230, 238] };
    function bl(q, n, w, d){ return [q[0] * n[0] + q[1] * w[0] + q[2] * d[0], q[0] * n[1] + q[1] * w[1] + q[2] * d[1], q[0] * n[2] + q[1] * w[2] + q[2] * d[2]]; }
    function seasonOf(SE){
      if (SE.sn >= 0.45) return "winter";
      if (SE.au >= 0.5) return "autumn";
      if (SE.fl >= 0.35) return "spring";
      return SE.gr > 0.5 ? "summer" : "autumn";
    }
    function tn(c, k){ return mix(mul(c, P.LT), P.haze, k); }
    function prof(x, ph){ var t = x / W * 7.2; return (Math.sin(t + ph[0]) * 0.5 + Math.sin(t * 2.3 + ph[1]) * 0.3 + Math.sin(t * 5.1 + ph[2]) * 0.14 + 0.95) / 1.9; }
    function gtop(x){ var f = Math.pow(Math.abs(2 * x / W - 1), GE); return WB - 6 - (WB - 6 - (HZ + 44 * K)) * f; }

    function build(w, h, L, c, D, SE, cy, variant){
      V = variant || "jezioro";
      W = Math.round(w); H = Math.round(h); HZ = Math.round(H * ({ morze: 0.40, kanion: 0.56, fiord: 0.47, fuji: 0.52, inwersja: 0.5, wodospad: 0.3, grecja: 0.5, amalfi: 0.45, rzym: 0.5, tarasy: 0.36, lawenda: 0.45, wyspy: 0.62 }[V] || 0.5)); GE = V === "fiord" ? 3.3 : 2.3; NW = V === "kanion" || V === "tarasy" || V === "lawenda" || V === "wyspy" || V === "wodospad" || V === "grecja" || V === "amalfi" || V === "rzym"; WB = Math.round(H * 0.885); K = H / 480;
      var q = [cl((0.3 - L) / 0.3, 0, 1), 0, cl((L - 0.4) / 0.4, 0, 1)]; q[1] = Math.max(0, 1 - q[0] - q[2]);
      var g = cl(c * 0.8 + D.heavy * 0.3 + (D.fog ? 0.3 : 0), 0, 1), sea = seasonOf(SE); if (V === "mgly") g = cl(g + 0.25, 0, 1);
      var grey = bl(q, GREYT.night, GREYT.dawn, GREYT.day);
      P = { g: g, q: q, n: q[0], sea: sea, se: SEAS[sea], grey: grey, LT: (0.3 + 0.7 * L) * (1 - 0.28 * g), haze: mix(bl(q, HAZT.night, HAZT.dawn, HAZT.day), grey, g * 0.7), L: L, fog: D.fog || V === "mgly", D: D, SE: SE };
      P.sky = [0, 1, 2].map(function(i){ return mix(bl(q, SKYT.night[i], SKYT.dawn[i], SKYT.day[i]), grey, g); });
      P.ld = cy.frac < 0.5 ? -1 : 1;
      A = mk(W, HZ + 2); a = G(A);
      fsun = -1; setFrac(cy.frac);
      buildFg(); buildSprites(); buildParticles();
    }
    function setFrac(fr){
      if (!P || Math.abs(fr - fsun) < 0.012) return; fsun = fr;
      P.sunX = W * (0.12 + 0.76 * fr); P.sunY = HZ - Math.sin(Math.PI * fr) * HZ * 0.74 + 4;
      P.ld = fr < 0.5 ? -1 : 1;
      buildSky(); buildRidges();
    }
    function buildSky(){
      skyC = mk(W, HZ + 2); var c = G(skyC), r = R(3), i, g = P.g, q = P.q;
      var gr = c.createLinearGradient(0, 0, 0, HZ); gr.addColorStop(0, rgb(P.sky[0])); gr.addColorStop(0.55, rgb(P.sky[1])); gr.addColorStop(1, rgb(P.sky[2]));
      c.fillStyle = gr; c.fillRect(0, 0, W, HZ + 2);
      if (q[0] > 0.1 && g < 0.85){ c.fillStyle = "#fff"; for (i = 0; i < Math.round(230 * W / 848); i++){ c.globalAlpha = (0.25 + r() * 0.6) * (1 - g) * q[0]; c.fillRect(r() * W, r() * HZ * 0.85, 1.3 * K, 1.3 * K); } c.globalAlpha = 1; }
      var sa = 0.95 * (1 - g * 0.85), gcol = mix(mix([170, 190, 240], [255, 190, 110], Math.min(1, q[1] * 1.4)), [255, 236, 190], q[2]);
      var rg = c.createRadialGradient(P.sunX, P.sunY, 3, P.sunX, P.sunY, (q[0] > 0.5 ? 150 : 300) * K);
      rg.addColorStop(0, rgb(gcol, sa * (q[0] > 0.5 ? 0.5 : 0.85))); rg.addColorStop(0.3, rgb(gcol, sa * 0.28)); rg.addColorStop(1, rgb(gcol, 0));
      c.fillStyle = rg; c.fillRect(0, 0, W, HZ + 2);
      var vis = cl(1 - g / 0.62, 0, 1);
      if (vis > 0){
        if (q[0] > 0.5){
          c.fillStyle = rgb([243, 239, 224], 0.95 * vis); c.beginPath(); c.arc(P.sunX, P.sunY, 16 * K, 0, 7); c.fill();
          c.fillStyle = rgb([200, 198, 186], 0.35 * vis); c.beginPath(); c.arc(P.sunX - 5 * K, P.sunY - 3 * K, 4 * K, 0, 7); c.arc(P.sunX + 4 * K, P.sunY + 4 * K, 3 * K, 0, 7); c.fill();
        } else { c.fillStyle = rgb([255, 246, 220], 0.98 * vis); c.beginPath(); c.arc(P.sunX, P.sunY, (q[1] > 0.5 ? 26 : 20) * K, 0, 7); c.fill(); }
      }
    }
    function buildRidges(){
      if (X[V + "R"]) return X[V + "R"]();
      if (V === "morze") return X.morzeR(); if (V === "kanion") return X.kanionR(); if (V === "fiord") return X.fiordR();
      ridC = mk(W, HZ + 2); var c = G(ridC), se = P.se, i, li, g = P.g;
      var amps = [165, 118, 74], offs = [20, 6, 0], hz = [0.5, 0.3, 0.12], nsp = [230, 330, 400], phs = [[0.4, 1.9, 0.7], [2.6, 0.3, 3.1], [4.1, 2.2, 1.2]];
      for (li = 0; li < 3; li++){
        var amp = amps[li] * K, col = tn(se.ridge[li], hz[li] + g * 0.22), r = R(40 + li), top = HZ - amp - offs[li] * K - 4;
        c.save(); c.beginPath(); c.moveTo(0, HZ + 2);
        for (var x = 0; x <= W; x += 3) c.lineTo(x, HZ - amp * prof(x, phs[li]) - offs[li] * K);
        c.lineTo(W, HZ + 2); c.closePath(); c.fillStyle = rgb(col); c.fill(); c.clip();
        // oświetlenie od strony słońca i cień po przeciwnej
        var lg = c.createLinearGradient(0, 0, W, 0), lt = rgb([255, 236, 190], 0.16 * P.q[2] * (1 - g)), dk = rgb([0, 0, 0], 0.15);
        var sp = cl(P.sunX / W, 0, 1); lg.addColorStop(0, sp > 0.5 ? dk : lt); lg.addColorStop(1, sp > 0.5 ? lt : dk); c.fillStyle = lg; c.fillRect(0, top, W, HZ - top + 2);
        for (i = 0; i < nsp[li] * W / 848; i++){
          var bx = r() * W, by = top + r() * (HZ - top), rr = (2 + r() * (3 + li * 2)) * K, tc = hx(se.tree[(r() * se.tree.length) | 0]);
          if (P.sea === "winter" && r() < 0.6) tc = hx(se.conif[(r() * 2) | 0]);
          c.fillStyle = rgb(tn(tc, hz[li] + 0.1 + g * 0.2), (0.3 + r() * 0.35) * (P.sea === "winter" ? 0.8 : 1)); c.beginPath(); c.ellipse(bx, by, rr, rr * 0.62, 0, 0, 7); c.fill();
        }
        // sylwetki drzew na grani
        if (li > 0){
          for (var x2 = 0; x2 < W; x2 += 2.1 + (2 - li)){
            var ty = HZ - amp * prof(x2, phs[li]) - offs[li] * K, th = (3 + r() * 7) * K * (0.55 + li * 0.35), cc = tn(hx(se.conif[(r() * 2) | 0]), hz[li] + 0.05 + g * 0.2);
            c.fillStyle = rgb(cc, 0.85); c.beginPath(); c.moveTo(x2 - th * 0.2, ty + 2); c.lineTo(x2, ty - th); c.lineTo(x2 + th * 0.2, ty + 2); c.fill();
          }
        }
        var snow = P.sea === "winter" ? [0.95, 0.85, 0.7][li] : (li === 0 ? se.cap : 0);
        if (snow > 0){ var sg = c.createLinearGradient(0, top, 0, HZ - amp * 0.3), sc = mul(mix([248, 250, 253], P.haze, 0.2), Math.max(0.45, P.LT + 0.1)); sg.addColorStop(0, rgb(sc, 0.95 * snow)); sg.addColorStop(1, rgb(sc, 0)); c.fillStyle = sg; c.fillRect(0, top, W, HZ - top); }
        var fg = c.createLinearGradient(0, HZ - amp * 0.55, 0, HZ); fg.addColorStop(0, rgb(P.haze, 0)); fg.addColorStop(1, rgb(P.haze, (0.55 + g * 0.3) * (li === 2 ? 0.55 : 1)));
        c.fillStyle = fg; c.fillRect(0, HZ - amp - 20, W, amp + 22); c.restore();
      }
      var r2 = R(77);
      for (var x3 = 0; x3 < W; x3 += 2.2){
        var hh = (3 + r2() * 9) * K, c3 = tn(hx(se.conif[(r2() * 2) | 0]), 0.15 + g * 0.2);
        c.fillStyle = rgb(c3); c.beginPath(); c.moveTo(x3, HZ + 1); c.lineTo(x3 + hh * 0.28, HZ + 1 - hh); c.lineTo(x3 + hh * 0.56, HZ + 1); c.fill();
        if (P.sea === "winter"){ c.fillStyle = rgb([240, 245, 250], 0.8); c.beginPath(); c.moveTo(x3 + hh * 0.28, HZ + 1 - hh); c.lineTo(x3 + hh * 0.42, HZ + 1 - hh * 0.55); c.lineTo(x3 + hh * 0.14, HZ + 1 - hh * 0.55); c.fill(); }
      }
    }

    // ---- drzewa ----
    function branch(c, r, x, y, ang, len, wid, dep, s, hz, snow){
      var x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len, tr = tn([66, 50, 40], hz);
      c.strokeStyle = rgb(tr); c.lineWidth = Math.max(0.5, wid); c.lineCap = "round"; c.beginPath(); c.moveTo(x, y); c.lineTo(x2, y2); c.stroke();
      if (snow && dep >= 1){ c.strokeStyle = rgb(tn([246, 249, 252], hz * 0.4), 0.85); c.lineWidth = Math.max(0.5, wid * 0.55); c.beginPath(); c.moveTo(x, y - wid * 0.35); c.lineTo(x2, y2 - wid * 0.35); c.stroke(); }
      if (dep <= 0) return;
      var n = dep > 1 ? 2 : 2 + ((r() * 2) | 0);
      for (var i = 0; i < n; i++) branch(c, r, x2, y2, ang + (i - (n - 1) / 2) * (0.55 + r() * 0.4) + (r() - 0.5) * 0.25, len * (0.66 + r() * 0.12), wid * 0.66, dep - 1, s, hz, snow);
    }
    function drawTree(c, x, y, s, T){
      var hz = T.hz, r = R(Math.floor(T.c * 1e6) + 11), i, ld = P.ld, se = P.se, win = P.sea === "winter";
      if (T.k){
        var col = tn(hx(se.conif[(T.c * 2) | 0]), hz), h = 52 * s, w = 24 * s, nt = 5;
        c.fillStyle = rgb(mul(col, 0.6)); c.fillRect(x - 1.4 * s, y - 5 * s, 2.8 * s, 6 * s);
        for (var j = 0; j < nt; j++){
          var yy = y - 4 * s - j * h * 0.19, ww = w * (1 - j * 0.17), th = h * 0.31, tp = [x, yy - th], k;
          c.fillStyle = rgb(mul(col, 0.88 + j * 0.05)); c.beginPath(); c.moveTo(tp[0], tp[1]);
          for (k = 1; k <= 3; k++){ c.lineTo(x + ww * 0.5 * (k / 3) + (r() - 0.3) * s * 1.6, yy - th + th * (k / 3) - (k < 3 ? 1.2 * s : 0)); }
          c.lineTo(x + ww * 0.5, yy);
          for (k = 3; k >= 1; k--){ c.lineTo(x - ww * 0.5 * (k / 3) - (r() - 0.3) * s * 1.6, yy - th + th * (k / 3) - (k < 3 ? 1.2 * s : 0)); }
          c.lineTo(x - ww * 0.5, yy); c.lineTo(x, yy - th * 0.18); c.closePath(); c.fill();
          c.fillStyle = "rgba(0,0,0,0.24)"; c.beginPath(); if (ld < 0){ c.moveTo(x, tp[1]); c.lineTo(x + ww * 0.5, yy); c.lineTo(x, yy - th * 0.2); } else { c.moveTo(x, tp[1]); c.lineTo(x - ww * 0.5, yy); c.lineTo(x, yy - th * 0.2); } c.closePath(); c.fill();
          if (win){ c.fillStyle = rgb(tn([248, 250, 253], hz * 0.5), 0.93); c.beginPath(); c.moveTo(x, tp[1]); c.lineTo(x + ww * 0.34, yy - th * 0.38); c.lineTo(x + ww * 0.12, yy - th * 0.3); c.lineTo(x - ww * 0.1, yy - th * 0.4); c.lineTo(x - ww * 0.34, yy - th * 0.36); c.closePath(); c.fill(); }
        }
        return;
      }
      var tr = tn([74, 52, 36], hz * 0.8);
      c.fillStyle = rgb(tr); c.beginPath(); c.moveTo(x - 2 * s, y); c.lineTo(x - 1.1 * s, y - 17 * s); c.lineTo(x + 1.1 * s, y - 17 * s); c.lineTo(x + 2 * s, y); c.fill();
      c.fillStyle = rgb(mul(tr, 0.62)); c.beginPath(); c.moveTo(x + 0.3 * s, y); c.lineTo(x + 0.5 * s, y - 17 * s); c.lineTo(x + 1.1 * s, y - 17 * s); c.lineTo(x + 2 * s, y); c.fill();
      if (win){
        branch(c, r, x, y - 15 * s, -Math.PI / 2 + (r() - 0.5) * 0.2, 14 * s, 1.7 * s, 3, s, hz, true);
        branch(c, r, x, y - 11 * s, -Math.PI / 2 - 0.7, 9 * s, 1.2 * s, 2, s, hz, true); branch(c, r, x, y - 12 * s, -Math.PI / 2 + 0.7, 9 * s, 1.2 * s, 2, s, hz, true);
        return;
      }
      var pal = se.tree, bs = [];
      for (i = 0; i < 11; i++) bs.push({ x: (r() - 0.5) * 22 * s, y: -(20 + r() * 20) * s, r: (6.5 + r() * 5.5) * s, p: pal[((T.c + i * 0.37 + T.c2) * pal.length | 0) % pal.length] });
      bs.sort(function(p, q){ return p.y - q.y; });
      for (i = 0; i < bs.length; i++){ var b = bs[i], cc = tn(hx(b.p), hz); c.fillStyle = rgb(mul(cc, 0.68)); c.beginPath(); c.ellipse(x + b.x, y + b.y + 1.6 * s, b.r * 1.06, b.r * 0.92, 0, 0, 7); c.fill(); }
      for (i = 0; i < bs.length; i++){ b = bs[i]; cc = tn(hx(b.p), hz); c.fillStyle = rgb(cc); c.beginPath(); c.ellipse(x + b.x, y + b.y, b.r, b.r * 0.88, 0, 0, 7); c.fill(); }
      for (i = 0; i < bs.length; i++){ b = bs[i]; cc = mix(tn(hx(b.p), hz), [255, 244, 190], 0.26 * P.LT); c.fillStyle = rgb(cc, 0.8); c.beginPath(); c.ellipse(x + b.x + ld * b.r * 0.3, y + b.y - b.r * 0.3, b.r * 0.58, b.r * 0.46, 0, 0, 7); c.fill(); }
      if (s > 0.5) for (i = 0; i < 26; i++){ cc = tn(hx(pal[(r() * pal.length) | 0]), hz); c.fillStyle = rgb(cc, 0.85); c.beginPath(); c.ellipse(x + (r() - 0.5) * 26 * s, y - (16 + r() * 26) * s, (0.8 + r() * 1.0) * s, (0.7 + r() * 0.7) * s, 0, 0, 7); c.fill(); }
      if (P.sea === "spring"){ c.fillStyle = rgb(tn([250, 238, 244], hz), 0.9); for (i = 0; i < 9; i++){ c.beginPath(); c.arc(x + (r() - 0.5) * 24 * s, y - (18 + r() * 22) * s, 1.5 * s, 0, 7); c.fill(); } }
    }
    function buildFg(){
      if (X[V + "F"]) return X[V + "F"]();
      if (V === "morze") return X.morzeF(); if (V === "kanion") return X.kanionF();
      fgC = mk(W, H); var c = G(fgC), se = P.se, r = R(91), i, g = P.g, win = P.sea === "winter";
      var gcol = tn(hx(V === "fiord" ? (win ? "#e4eaee" : "#5b695e") : se.grass), 0.06 + g * 0.18);
      c.beginPath(); c.moveTo(0, H); for (var x = 0; x <= W; x += 4) c.lineTo(x, gtop(x) + Math.sin(x * 0.05) * 2 * K); c.lineTo(W, H); c.closePath();
      var gg = c.createLinearGradient(0, HZ, 0, H); gg.addColorStop(0, rgb(mul(gcol, 0.8))); gg.addColorStop(1, rgb(mul(gcol, 0.6))); c.fillStyle = gg; c.fill();
      c.save(); c.clip();
      for (i = 0; i < W * H / 55; i++){ var px = r() * W, py = HZ + r() * (H - HZ), lit = r() < 0.5; c.fillStyle = lit ? rgb(mix(gcol, [255, 255, 235], 0.25), 0.28) : rgb(mul(gcol, 0.55), 0.3); c.fillRect(px, py, (win ? 3 : 1) * K, (win ? 1 : 3 + r() * 3) * K); }
      c.restore();
      // trzciny i kamienie na brzegu
      for (var rx = 0; rx < W; rx += 5 + r() * 6){
        var yb = gtop(rx) + 3 * K; if (yb < HZ + 20 * K) continue;
        for (i = 0; i < 3; i++){ var hh = (8 + r() * 17) * K, bx = rx + i * 2.2 * K, lean = (r() - 0.5) * 5 * K; c.strokeStyle = rgb(tn(win ? [190, 180, 150] : (P.sea === "autumn" ? [176, 150, 82] : [96, 128, 62]), 0.1 + g * 0.2)); c.lineWidth = 1.1 * K; c.beginPath(); c.moveTo(bx, yb); c.quadraticCurveTo(bx + lean * 0.3, yb - hh * 0.55, bx + lean, yb - hh); c.stroke(); if (i === 1 && r() < 0.3){ c.fillStyle = rgb(tn([84, 60, 40], 0.1)); c.fillRect(bx + lean - 1 * K, yb - hh - 1 * K, 2 * K, 5 * K); } }
      }
      for (i = 0; i < 40; i++){ var kx = r() * W, ky = gtop(kx) + (1 + r() * 9) * K, kr = (2 + r() * 4) * K; c.fillStyle = rgb(tn([110, 112, 114], 0.1 + g * 0.2)); c.beginPath(); c.ellipse(kx, ky, kr, kr * 0.6, 0, 0, 7); c.fill(); c.fillStyle = rgb(tn(win ? [250, 252, 255] : [160, 162, 160], 0.1), 0.7); c.beginPath(); c.ellipse(kx + 0.5 * K, ky - kr * 0.25, kr * 0.7, kr * 0.28, 0, 0, 7); c.fill(); }
      // drzewa: dalsze wypalone w tle, bliskie jako ruchome sprite'y
      var T = [], n = Math.round((V === "fiord" ? 90 : 260) * W * H / (848 * 480));
      for (i = 0; i < n; i++){ var tx = r() * W, t0 = gtop(tx) - 2, ty = t0 + Math.pow(r(), 1.5) * (H + 30 - t0); if (ty > H + 24) continue; T.push({ x: tx, y: ty, k: r() < (V === "bor" || V === "fiord" ? 0.94 : (win ? 0.7 : 0.42)), c: r(), c2: r(), c3: r() }); }
      T.sort(function(p, q){ return p.y - q.y; }); near = [];
      T.forEach(function(t){
        var fr = (t.y - HZ) / (H - HZ), s = (0.34 + fr * 1.05) * K, hz = 0.05 + P.g * 0.25 * (1 - fr);
        if (fr > 0.42 && near.length < 90){
          var sw = Math.ceil(66 * s) + 10, sh = Math.ceil(72 * s) + 10, sp = mk(sw, sh), sc = G(sp); t.hz = hz;
          drawTree(sc, sw / 2, sh - 6, s, t); near.push({ x: t.x, y: t.y, spr: sp, ox: sw / 2, oy: sh - 6, ph: t.c3 * 6.28 });
        } else { t.hz = hz; drawTree(c, t.x, t.y, s, t); }
      });
    }
    function buildSprites(){
      var g = P.g, cc = mul(mix([255, 255, 255], P.grey, g * 0.7), P.LT), r, i, v;
      if (P.q[1] > 0.3) cc = mix(cc, [255, 190, 150], 0.35 * P.q[1]); if (P.n > 0.3) cc = mix(cc, [16, 22, 40], 0.4 * P.n);
      cloudSpr = [];
      for (v = 0; v < 6; v++){ var c = mk(520, 170), x = G(c); r = R(200 + v); x.filter = "blur(11px)"; for (i = 0; i < 9; i++){ x.fillStyle = rgb(mul(cc, 0.86 + r() * 0.14), 0.8); x.beginPath(); x.ellipse(160 + r() * 200, 80 + r() * 20, 30 + r() * 50, 12 + r() * 16, 0, 0, 7); x.fill(); } cloudSpr.push(c); }
      clouds = []; var n = Math.round(4 + g * 12 + (P.D.cover > 0.6 ? 4 : 0)), r2 = R(11);
      for (var j = 0; j < n; j++) clouds.push({ s: cloudSpr[j % 6], x: r2() * W * 1.2 - 120, y: 6 * K + r2() * (HZ - 120 * K) * (g > 0.6 ? 0.6 : 1), v: 3 + r2() * 8, k: (0.8 + r2() * 0.9) * K, a: (0.5 + r2() * 0.4) * (g < 0.1 ? 0.7 : 1) });
      mistSpr = mk(760, 100); var mc = G(mistSpr), r3 = R(31); mc.filter = "blur(16px)";
      for (var q = 0; q < 14; q++){ var mx = r3() * 760, my = 42 + r3() * 18, mrx = 60 + r3() * 90, mry = 10 + r3() * 14; mc.fillStyle = rgb(mix(P.haze, [255, 255, 255], 0.3), 0.5); for (var wr = -1; wr <= 1; wr++){ mc.beginPath(); mc.ellipse(mx + wr * 760, my, mrx, mry, 0, 0, 7); mc.fill(); } }
      vign = mk(W, H); var vc = G(vign), vg = vc.createRadialGradient(W / 2, H / 2, H * 0.5, W / 2, H / 2, W * 0.58); vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,0.36)"); vc.fillStyle = vg; vc.fillRect(0, 0, W, H);
    }
    function buildParticles(){
      var r = R(8), i; shim = []; glit = []; ripples = []; streaks = []; birds = []; caps = []; for (i = 0; i < 90; i++) caps.push([Math.random(), Math.random(), Math.random()]);
      for (i = 0; i < 180; i++) shim.push([r(), r(), 20 + r() * 50, r() * 6]);
      for (i = 0; i < 90; i++) glit.push([r(), r(), r()]);
      for (i = 0; i < 16; i++) streaks.push({ x: r() * W, y: HZ + 12 * K + r() * (WB - HZ - 30 * K), l: (30 + r() * 80) * K, v: 6 + r() * 12, ph: r() * 6 });
      if (P.q[2] + P.q[1] > 0.4 && P.D.p.type === 0 && P.g < 0.75) for (i = 0; i < 6; i++) birds.push({ x: r() * W, y: (34 + r() * (HZ * 0.45)) * 1, v: 14 + r() * 14, ph: r() * 6, s: (0.8 + r() * 0.6) * K });
    }


    var caps = [], falls = [], GE = 2.3, NW = false;
    var X = {
      by: null, fx: null,
      morzeR: function(){
        ridC = mk(W, HZ + 2); var c = G(ridC), li, x;
        for (li = 0; li < 2; li++){
          var col = tn(P.se.ridge[2], 0.55 + li * 0.2 + P.g * 0.2), h0 = (li ? 14 : 26) * K;
          c.fillStyle = rgb(col, 0.92); c.beginPath(); c.moveTo(0, HZ + 2);
          for (x = 0; x <= W; x += 4){ var env = Math.max(0, Math.sin((x / W + li * 0.37) * 3.1 + 1.2)); c.lineTo(x, HZ - h0 * env * (0.6 + 0.4 * Math.sin(x * 0.03 + li))); }
          c.lineTo(W, HZ + 2); c.closePath(); c.fill();
        }
        var hg = c.createLinearGradient(0, HZ - 30 * K, 0, HZ + 2); hg.addColorStop(0, rgb(P.haze, 0)); hg.addColorStop(1, rgb(P.haze, 0.6)); c.fillStyle = hg; c.fillRect(0, HZ - 30 * K, W, 32 * K);
      },
      morzeF: function(){
        fgC = mk(W, H); var c = G(fgC), r = R(92), g = P.g, win = P.sea === "winter", i, x, y; near = [];
        var rock = tn(win ? [118, 116, 118] : [128, 104, 84], 0.08 + g * 0.18);
        var xe = W * 0.30, yt = function(x){ return HZ - 30 * K + Math.sin(x * 0.011) * 6 * K + Math.sin(x * 0.037) * 3 * K + Math.pow(x / xe, 2) * 40 * K; };
        var fx = function(y){ return xe + Math.max(0, y - yt(xe)) * 0.13 + Math.sin(y * 0.06) * 4 * K; };
        c.save(); c.beginPath(); c.moveTo(0, H); c.lineTo(0, yt(0));
        for (x = 0; x <= xe; x += 6) c.lineTo(x, yt(x));
        for (y = yt(xe); y <= H + 8; y += 6) c.lineTo(fx(y), y);
        c.lineTo(0, H); c.closePath();
        var cg = c.createLinearGradient(0, 0, xe * 1.2, 0); cg.addColorStop(0, rgb(mul(rock, P.ld < 0 ? 1.05 : 0.85))); cg.addColorStop(1, rgb(mul(rock, P.ld < 0 ? 0.62 : 0.9)));
        c.fillStyle = cg; c.fill(); c.clip();
        for (y = HZ - 40 * K; y < H; y += (9 + r() * 9) * K){ c.fillStyle = r() < 0.5 ? rgb(mul(rock, 0.7), 0.3) : rgb(mix(rock, [255, 235, 200], 0.3), 0.18); c.fillRect(0, y, xe * 1.5, (1.5 + r() * 2.5) * K); }
        for (i = 0; i < 60; i++){ var cx = r() * xe * 1.2, cy = HZ - 20 * K + r() * (H - HZ); c.strokeStyle = rgb(mul(rock, 0.5), 0.28); c.lineWidth = K; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + (r() - 0.5) * 8 * K, cy + (8 + r() * 26) * K); c.stroke(); }
        var og = c.createLinearGradient(0, H * 0.7, 0, H); og.addColorStop(0, rgb(mul(rock, 0.4), 0)); og.addColorStop(1, rgb(mul(rock, 0.4), 0.6)); c.fillStyle = og; c.fillRect(0, H * 0.7, xe * 1.5, H * 0.3);
        c.restore();
        var gcol = win ? [244, 247, 250] : (P.sea === "autumn" ? [160, 130, 62] : (P.sea === "spring" ? [104, 164, 74] : [78, 134, 62]));
        c.fillStyle = rgb(tn(gcol, 0.06 + g * 0.15)); c.beginPath(); c.moveTo(0, yt(0) + 12 * K);
        for (x = 0; x <= xe; x += 5) c.lineTo(x, yt(x) - K + Math.sin(x * 0.3) * 1.2 * K);
        for (x = xe; x >= 0; x -= 5) c.lineTo(x, yt(x) + (9 + 5 * Math.sin(x * 0.07)) * K);
        c.closePath(); c.fill();
        for (i = 0; i < 11; i++){ var tx = (0.02 + r() * 0.26) * W; drawTree(c, tx, yt(tx) + 5 * K, (0.9 + r() * 0.8) * K, { k: r() < 0.7, c: r(), c2: r(), c3: r(), hz: 0.08 + g * 0.15 }); }
        var sand = { summer: [226, 208, 160], spring: [208, 194, 152], autumn: [190, 172, 132], winter: [238, 242, 246] }[P.sea], sc = tn(sand, 0.05 + g * 0.18);
        var by = function(x){ return H * 0.97 - Math.pow(Math.max(0, (x - W * 0.42) / (W * 0.58)), 1.5) * H * 0.26; };
        c.beginPath(); c.moveTo(W * 0.42, H + 2); for (x = W * 0.42; x <= W; x += 6) c.lineTo(x, by(x)); c.lineTo(W, H + 2); c.closePath();
        var sg = c.createLinearGradient(0, H * 0.7, 0, H); sg.addColorStop(0, rgb(mul(sc, 0.78))); sg.addColorStop(0.25, rgb(sc)); sg.addColorStop(1, rgb(mul(sc, 0.9))); c.fillStyle = sg; c.fill();
        c.strokeStyle = rgb(mul(sc, 0.62), 0.45); c.lineWidth = 7 * K; c.beginPath();
        for (x = W * 0.42; x <= W; x += 6){ if (x === W * 0.42) c.moveTo(x, by(x) + 5 * K); else c.lineTo(x, by(x) + 5 * K); } c.stroke();
        for (i = 0; i < 500; i++){ var sx = W * 0.45 + r() * W * 0.55, sy = by(sx) + 10 * K + r() * (H - by(sx)); if (sy > H) continue; c.fillStyle = r() < 0.5 ? rgb(mul(sc, 0.8), 0.35) : rgb(mix(sc, [255, 255, 255], 0.4), 0.35); c.fillRect(sx, sy, (1 + r() * 2) * K, K); }
        for (i = 0; i < 90; i++){ var gx = W * 0.62 + r() * W * 0.38, gy = by(gx) + (14 + r() * 40) * K; if (gy > H) continue; c.strokeStyle = rgb(tn(win ? [200, 190, 160] : (P.sea === "autumn" ? [176, 150, 82] : [112, 140, 70]), 0.1), 0.9); c.lineWidth = 1.1 * K; for (var q = 0; q < 4; q++){ c.beginPath(); c.moveTo(gx + q * 2 * K, gy); c.quadraticCurveTo(gx + q * 2 * K + (q - 1.5) * 2 * K, gy - 8 * K, gx + q * 3 * K - 4 * K, gy - (12 + r() * 10) * K); c.stroke(); } }
        for (i = 0; i < 22; i++){ var kx = W * 0.4 + r() * W * 0.6, ky = by(kx) + (6 + r() * 60) * K; if (ky > H) continue; var kr = (3 + r() * 7) * K; c.fillStyle = rgb(tn([104, 100, 98], 0.12)); c.beginPath(); c.ellipse(kx, ky, kr, kr * 0.6, 0, 0, 7); c.fill(); c.fillStyle = rgb(tn(win ? [250, 252, 255] : [170, 166, 160], 0.1), 0.7); c.beginPath(); c.ellipse(kx, ky - kr * 0.25, kr * 0.7, kr * 0.3, 0, 0, 7); c.fill(); }
        X.by = by; X.fx = fx;
      },
      sea: function(c, t, wind){
        var WH = WB - HZ, k, x, y, i, by = X.by, fx = X.fx;
        c.lineWidth = K;
        for (k = 0; k < 16; k++){
          var u = k / 16, y0 = HZ + 6 * K + Math.pow(u, 1.5) * (WH - 16 * K), amp = (0.8 + u * 3.2) * K * (0.6 + Math.min(wind, 30) / 25), sp = 0.5 + u * 0.7;
          c.strokeStyle = rgb(mix(P.sky[2], [255, 255, 255], 0.5), 0.10 + 0.10 * u); c.beginPath();
          for (x = 0; x <= W; x += 14){ var yy = y0 + Math.sin(x * (0.012 - u * 0.006) + t * sp + k) * amp; if (x === 0) c.moveTo(x, yy); else c.lineTo(x, yy); }
          c.stroke();
        }
        var cap = Math.min(1, wind / 28);
        if (cap > 0.05){ c.fillStyle = rgb([245, 250, 255], 0.55 * cap); for (i = 0; i < caps.length; i++){ var p = caps[i], cy2 = HZ + 8 * K + Math.pow(p[1], 1.4) * (WH - 20 * K), cx2 = (p[0] * W + t * (10 + p[2] * 18)) % W, ph = Math.sin(t * 1.6 + i); if (ph > 0) c.fillRect(cx2, cy2, (6 + p[2] * 14 + (cy2 - HZ) * 0.05) * K * ph, (1 + (cy2 - HZ) / WH * 1.6) * K); } }
        if (by){
          c.strokeStyle = "rgba(250,252,255,0.8)"; c.lineWidth = 2.2 * K; c.beginPath();
          for (x = W * 0.42, i = 0; x <= W; x += 8, i++){ var y2 = by(x) - K + Math.sin(t * 0.9 + x * 0.02) * 2.4 * K; if (i) c.lineTo(x, y2); else c.moveTo(x, y2); } c.stroke();
          c.fillStyle = "rgba(250,252,255,0.45)";
          for (y = HZ + 40 * K; y < H; y += 9 * K){ c.beginPath(); c.ellipse(fx(y) + 4 * K + Math.sin(t * 1.1 + y * 0.12) * 3 * K, y, (5 + 3 * Math.sin(t + y)) * K, 1.6 * K, 0, 0, 7); c.fill(); }
        }
      },
      kanionR: function(){
        ridC = mk(W, HZ + 2); var c = G(ridC), g = P.g, win = P.sea === "winter", li, x, i;
        var base = { summer: [196, 108, 62], spring: [188, 112, 72], autumn: [180, 116, 74], winter: [172, 126, 112] }[P.sea];
        var hz = [0.55, 0.3, 0.1], hs = [95, 130, 150];
        for (li = 0; li < 3; li++){
          var r = R(70 + li), col = tn(mul(base, 0.92 - li * 0.12), hz[li] + g * 0.2), hmax = hs[li] * K, segs = [];
          x = -40 * K * li;
          while (x < W + 60){ var wd = (90 + r() * 190) * K * (1 - li * 0.15), ht = hmax * (0.45 + r() * 0.55), gap = (30 + r() * 80) * K, sl = (14 + r() * 14) * K; segs.push([x, wd, ht, sl]); x += wd + sl * 2 + gap; }
          c.save(); c.beginPath(); c.moveTo(0, HZ + 2); c.lineTo(0, HZ);
          segs.forEach(function(s){ c.lineTo(s[0], HZ); c.lineTo(s[0] + s[3], HZ - s[2] * 0.62); c.lineTo(s[0] + s[3] + 4 * K, HZ - s[2]); c.lineTo(s[0] + s[3] + s[1] - 4 * K, HZ - s[2]); c.lineTo(s[0] + s[3] + s[1], HZ - s[2] * 0.62); c.lineTo(s[0] + s[3] * 2 + s[1], HZ); });
          c.lineTo(W, HZ); c.lineTo(W, HZ + 2); c.closePath(); c.fillStyle = rgb(col); c.fill(); c.clip();
          for (var yy = HZ - hmax, k = 0; yy < HZ; yy += (7 + r() * 6) * K, k++){ c.fillStyle = (k & 1) ? rgb(mul(col, 0.78), 0.35) : rgb(mix(col, [255, 220, 170], 0.3), 0.22); c.fillRect(0, yy, W, (1.2 + r() * 1.6) * K); }
          segs.forEach(function(s){
            c.fillStyle = "rgba(0,0,0,0.2)"; c.beginPath();
            if (P.ld < 0){ c.moveTo(s[0] + s[3] + s[1] - 4 * K, HZ - s[2]); c.lineTo(s[0] + s[3] + s[1], HZ - s[2] * 0.62); c.lineTo(s[0] + s[3] * 2 + s[1], HZ); c.lineTo(s[0] + s[3] + s[1] - 4 * K, HZ); }
            else { c.moveTo(s[0] + s[3] + 4 * K, HZ - s[2]); c.lineTo(s[0] + s[3], HZ - s[2] * 0.62); c.lineTo(s[0], HZ); c.lineTo(s[0] + s[3] + 4 * K, HZ); }
            c.closePath(); c.fill();
            if (win){ c.fillStyle = rgb(tn([246, 249, 252], 0.15), 0.92); c.fillRect(s[0] + s[3] + 2 * K, HZ - s[2] - K, s[1] - 4 * K, 5 * K);
              for (var z = 0; z < 7; z++){ var zx = s[0] + s[3] + 6 * K + (z / 7) * (s[1] - 12 * K); c.fillStyle = rgb([246, 249, 252], 0.5); c.fillRect(zx, HZ - s[2], (1.5 + (z % 3)) * K, (6 + ((z * 7) % 17)) * K); } }
          });
          var hg = c.createLinearGradient(0, HZ - hmax * 0.6, 0, HZ); hg.addColorStop(0, rgb(P.haze, 0)); hg.addColorStop(1, rgb(P.haze, 0.5 + g * 0.2)); c.fillStyle = hg; c.fillRect(0, HZ - hmax - 4, W, hmax + 6);
          c.restore();
        }
      },
      kanionF: function(){
        fgC = mk(W, H); var c = G(fgC), r = R(93), g = P.g, win = P.sea === "winter", i, x; near = [];
        var sand = { summer: [228, 186, 120], spring: [214, 184, 124], autumn: [208, 166, 108], winter: [226, 214, 202] }[P.sea], scol = tn(sand, 0.04 + g * 0.18);
        var gr = c.createLinearGradient(0, HZ, 0, H); gr.addColorStop(0, rgb(mix(scol, P.haze, 0.45))); gr.addColorStop(0.35, rgb(scol)); gr.addColorStop(1, rgb(mul(scol, 0.72)));
        c.fillStyle = gr; c.fillRect(0, HZ, W, H - HZ);
        for (i = 0; i < 6; i++){
          var yb = HZ + (0.06 + i * 0.16) * (H - HZ), amp = (6 + i * 7) * K, ph = r() * 6, fr = 0.004 + r() * 0.003;
          c.beginPath(); c.moveTo(0, H);
          for (x = 0; x <= W; x += 6) c.lineTo(x, yb + Math.sin(x * fr + ph) * amp + Math.sin(x * fr * 2.7 + ph) * amp * 0.35);
          c.lineTo(W, H); c.closePath();
          var dg = c.createLinearGradient(0, yb - amp, 0, yb + amp * 3); dg.addColorStop(0, rgb(mix(scol, [255, 240, 205], 0.35 * P.LT))); dg.addColorStop(0.25, rgb(scol)); dg.addColorStop(1, rgb(mul(scol, 0.8))); c.fillStyle = dg; c.fill();
          c.strokeStyle = rgb(mul(scol, 0.66), 0.45); c.lineWidth = 1.4 * K; c.beginPath();
          for (x = 0; x <= W; x += 6){ var yy2 = yb + Math.sin(x * fr + ph) * amp + Math.sin(x * fr * 2.7 + ph) * amp * 0.35; if (x === 0) c.moveTo(x, yy2); else c.lineTo(x, yy2); } c.stroke();
        }
        for (i = 0; i < 700; i++){ var rx = r() * W, ry = HZ + 10 * K + r() * (H - HZ - 10 * K); c.strokeStyle = r() < 0.5 ? rgb(mul(scol, 0.8), 0.2) : rgb(mix(scol, [255, 255, 255], 0.4), 0.22); c.lineWidth = K; c.beginPath(); c.moveTo(rx, ry); c.quadraticCurveTo(rx + 5 * K, ry - 1.5 * K, rx + 10 * K, ry); c.stroke(); }
        var items = [];
        for (i = 0; i < 46; i++){ var f = Math.pow(r(), 0.85); items.push({ x: r() * W, y: HZ + (0.1 + f * 0.88) * (H - HZ), s: (0.35 + f * 1.0) * K, t: r(), c: r() }); }
        items.sort(function(p, q){ return p.y - q.y; });
        items.forEach(function(it){
          var s = it.s, x = it.x, y = it.y;
          if (win){ c.fillStyle = rgb([248, 250, 253], 0.85); c.beginPath(); c.ellipse(x, y + 1, 16 * s, 3.2 * s, 0, 0, 7); c.fill(); }
          if (it.t < 0.5){
            var gcn = tn(win ? [92, 120, 96] : (P.sea === "autumn" ? [96, 116, 70] : [64, 122, 74]), 0.08 + g * 0.2), w = 6 * s;
            c.fillStyle = "rgba(0,0,0,0.18)"; c.beginPath(); c.ellipse(x + 6 * s, y + 1, 14 * s, 3 * s, 0, 0, 7); c.fill();
            c.fillStyle = rgb(gcn);
            [[x - w / 2, y - 42 * s, w, 42 * s], [x - w / 2 - 12 * s, y - 24 * s, 12 * s + 1, 5 * s], [x - w / 2 - 12 * s, y - 32 * s, 5 * s, 13 * s], [x + w / 2 - 1, y - 18 * s, 11 * s, 5 * s], [x + w / 2 + 6 * s, y - 28 * s, 5 * s, 15 * s]].forEach(function(q){ c.beginPath(); c.roundRect(q[0], q[1], q[2], q[3], Math.min(q[2], q[3]) / 2); c.fill(); });
            c.fillStyle = rgb(mix(gcn, [190, 230, 160], 0.3), 0.6); c.fillRect(x + P.ld * w * 0.28 - 0.5 * s, y - 40 * s, s, 38 * s);
            if (win){ c.fillStyle = rgb([248, 250, 253], 0.95); c.beginPath(); c.ellipse(x, y - 42 * s, w * 0.6, 2.2 * s, 0, 0, 7); c.fill(); }
            if (P.sea === "spring"){ c.fillStyle = rgb([244, 120, 160]); for (var q = 0; q < 4; q++){ c.beginPath(); c.arc(x + (q - 1.5) * 3 * s, y - 43 * s - (q % 2) * 2 * s, 1.8 * s, 0, 7); c.fill(); } }
          } else {
            var shc = tn(win ? [120, 128, 112] : [112, 128, 96], 0.12 + g * 0.2);
            for (var j = 0; j < 4; j++){ c.fillStyle = rgb(mul(shc, 0.85 + j * 0.06)); c.beginPath(); c.ellipse(x + (j - 1.5) * 6 * s, y - (4 + (j % 2) * 3) * s, 7 * s, 5 * s, 0, 0, 7); c.fill(); }
            if (win){ c.fillStyle = rgb([248, 250, 253], 0.8); c.beginPath(); c.ellipse(x, y - 8 * s, 12 * s, 2.5 * s, 0, 0, 7); c.fill(); }
            if (P.sea === "spring" && it.c < 0.6){ c.fillStyle = rgb(it.c < 0.3 ? [250, 214, 70] : [244, 130, 170]); for (var q2 = 0; q2 < 6; q2++){ c.beginPath(); c.arc(x + (q2 - 2.5) * 4 * s, y - (4 + (q2 % 3) * 3) * s, 1.5 * s, 0, 7); c.fill(); } }
          }
        });
        for (i = 0; i < 30; i++){ var kx = r() * W, ky = HZ + 14 * K + r() * (H - HZ - 14 * K), kr = (2 + r() * 6) * K * (0.5 + (ky - HZ) / (H - HZ)); c.fillStyle = rgb(tn([150, 96, 70], 0.1 + g * 0.2)); c.beginPath(); c.ellipse(kx, ky, kr, kr * 0.6, 0, 0, 7); c.fill(); c.fillStyle = rgb(tn(win ? [250, 252, 255] : [200, 150, 120], 0.1), 0.6); c.beginPath(); c.ellipse(kx, ky - kr * 0.25, kr * 0.7, kr * 0.28, 0, 0, 7); c.fill(); }
      },
      fiordR: function(){
        ridC = mk(W, HZ + 2); var c = G(ridC), se = P.se, g = P.g, win = P.sea === "winter", li, x, i; falls = [];
        for (li = 0; li < 2; li++){
          var col = tn(mix(se.ridge[li], [150, 160, 176], 0.4), 0.4 + li * 0.14 + g * 0.2), amp = (li ? 118 : 172) * K;
          c.save(); c.beginPath(); c.moveTo(0, HZ + 2);
          for (x = 0; x <= W; x += 5){ var n = Math.abs(Math.sin(x * 0.006 + li * 2 + 1)) * 0.6 + Math.abs(Math.sin(x * 0.017 + li)) * 0.3 + Math.abs(Math.sin(x * 0.05 + li * 3)) * 0.1; c.lineTo(x, HZ - amp * n * 0.92 - 12 * K * li); }
          c.lineTo(W, HZ + 2); c.closePath(); c.fillStyle = rgb(col); c.fill(); c.clip();
          var sg = c.createLinearGradient(0, HZ - amp, 0, HZ - amp * 0.35), sc = mul(mix([248, 250, 253], P.haze, 0.2), Math.max(0.5, P.LT + 0.1));
          sg.addColorStop(0, rgb(sc, win ? 1 : 0.8)); sg.addColorStop(1, rgb(sc, 0)); c.fillStyle = sg; c.fillRect(0, 0, W, HZ);
          var hg = c.createLinearGradient(0, HZ - amp * 0.7, 0, HZ); hg.addColorStop(0, rgb(P.haze, 0)); hg.addColorStop(1, rgb(P.haze, 0.3 + g * 0.2)); c.fillStyle = hg; c.fillRect(0, 0, W, HZ + 2);
          c.restore();
        }
        [-1, 1].forEach(function(sd){
          var r2 = R(sd < 0 ? 87 : 88), x0 = sd < 0 ? 0 : W, wide = W * (sd < 0 ? 0.37 : 0.33), hh = HZ * 0.93, ph = sd * 1.7;
          var hf = function(u){ return hh * Math.pow(1 - u, 0.8) * (0.88 + 0.12 * Math.sin(u * 19 + ph)) * (0.9 + 0.1 * Math.sin(u * 41 + ph)); };
          var rock = tn(win ? [96, 104, 112] : [70, 76, 80], 0.1 + g * 0.18), k, u;
          c.save(); c.beginPath(); c.moveTo(x0, HZ + 2);
          for (k = 0; k <= 48; k++){ u = k / 48; c.lineTo(x0 - sd * wide * u, HZ - hf(u)); }
          c.lineTo(x0 - sd * wide, HZ + 2); c.closePath();
          var wg = c.createLinearGradient(0, 0, 0, HZ); wg.addColorStop(0, rgb(mul(rock, 1.15))); wg.addColorStop(1, rgb(mix(rock, P.haze, 0.35))); c.fillStyle = wg; c.fill(); c.clip();
          for (i = 0; i < 90; i++){ var sx = x0 - sd * r2() * wide, ln = (30 + r2() * 120) * K, tp = HZ - hf(Math.abs(sx - x0) / wide); c.strokeStyle = r2() < 0.5 ? rgb(mul(rock, 0.55), 0.22) : rgb(mix(rock, [255, 255, 255], 0.3), 0.12); c.lineWidth = (1 + r2() * 3) * K; c.beginPath(); c.moveTo(sx, tp + r2() * 10 * K); c.lineTo(sx + (r2() - 0.5) * 8 * K, tp + ln); c.stroke(); }
          var sg2 = c.createLinearGradient(0, 0, 0, HZ); sg2.addColorStop(0, rgb([246, 249, 252], win ? 0.95 : 0.4)); sg2.addColorStop(win ? 0.7 : 0.3, rgb([246, 249, 252], win ? 0.7 : 0)); sg2.addColorStop(1, rgb([246, 249, 252], 0)); c.fillStyle = sg2; c.fillRect(Math.min(x0, x0 - sd * wide), 0, wide, HZ);
          for (i = 0; i < 520; i++){ var u2 = r2() * 0.95, tx = x0 - sd * wide * u2, ty = HZ - r2() * hf(u2) * 0.46, th = (5 + r2() * 10) * K, tc = tn(hx(se.conif[(r2() * 2) | 0]), 0.2 + (HZ - ty) / HZ * 0.2 + g * 0.2);
            c.fillStyle = rgb(tc, 0.92); c.beginPath(); c.moveTo(tx - th * 0.28, ty + 2); c.lineTo(tx, ty - th); c.lineTo(tx + th * 0.28, ty + 2); c.fill();
            if (win){ c.fillStyle = rgb([240, 245, 250], 0.7); c.beginPath(); c.moveTo(tx, ty - th); c.lineTo(tx + th * 0.14, ty - th * 0.6); c.lineTo(tx - th * 0.14, ty - th * 0.6); c.fill(); }
            else if (P.sea === "autumn" && r2() < 0.45){ c.fillStyle = rgb(tn(hx(se.tree[(r2() * 4) | 0]), 0.2), 0.8); c.beginPath(); c.ellipse(tx, ty - th * 0.3, th * 0.45, th * 0.4, 0, 0, 7); c.fill(); } }
          c.restore();
          var fu = sd < 0 ? 0.3 : 0.4; falls.push({ x: x0 - sd * wide * fu, y0: HZ - hf(fu) * 0.82, y1: HZ - 3 * K, w: (sd < 0 ? 6 : 4) * K });
        });
      },
      falls: function(c, t){
        var win = P.sea === "winter", i, k;
        for (i = 0; i < falls.length; i++){
          var f = falls[i], w = f.w; c.save();
          if (win){ c.fillStyle = rgb(tn([226, 238, 248], 0.1), 0.85); c.fillRect(f.x - w / 2, f.y0, w, f.y1 - f.y0); c.fillStyle = "rgba(255,255,255,0.6)"; c.fillRect(f.x - w / 4, f.y0, w / 4, f.y1 - f.y0); }
          else {
            c.fillStyle = rgb(mul([40, 50, 56], P.LT), 0.4); c.fillRect(f.x - w * 0.9, f.y0, w * 1.8, f.y1 - f.y0);
            c.strokeStyle = rgb(tn([240, 248, 255], 0.1 + P.g * 0.1), 0.8); c.lineWidth = w / 4; c.setLineDash([9 * K, 5 * K]);
            for (k = 0; k < 4; k++){ c.lineDashOffset = -t * (70 + k * 17); c.beginPath(); c.moveTo(f.x - w / 2 + k * w / 3, f.y0); c.lineTo(f.x - w / 2 + k * w / 3 + Math.sin(k) * 1.5 * K, f.y1); c.stroke(); }
            c.setLineDash([]);
          }
          var pu = 0.7 + 0.3 * Math.sin(t * 1.3 + i), mg = c.createRadialGradient(f.x, f.y1, 2, f.x, f.y1, 26 * K * pu);
          mg.addColorStop(0, rgb([245, 250, 255], 0.55)); mg.addColorStop(1, rgb([245, 250, 255], 0)); c.fillStyle = mg; c.fillRect(f.x - 30 * K, f.y1 - 26 * K, 60 * K, 40 * K);
          c.restore();
        }
      }
    };


    var pet = [], glints = [], isl = [], clb = [];
    // ---------- WULKAN I WIŚNIE ----------
    X.fujiR = function(){
      ridC = mk(W, HZ + 2); var c = G(ridC), g = P.g, win = P.sea === "winter", li, x, i, r = R(121);
      for (li = 0; li < 2; li++){
        var col = tn(mix(P.se.ridge[li], [120, 130, 160], 0.45), 0.35 + li * 0.15 + g * 0.2), amp = (li ? 38 : 70) * K;
        c.fillStyle = rgb(col); c.beginPath(); c.moveTo(0, HZ + 2);
        for (x = 0; x <= W; x += 5) c.lineTo(x, HZ - amp * (0.5 + 0.5 * Math.sin(x * 0.004 + li * 2.1) * Math.sin(x * 0.011 + li)) - 6 * K * li);
        c.lineTo(W, HZ + 2); c.closePath(); c.fill();
      }
      var cx = W * 0.64, hv = HZ * 0.86, bw = W * 0.31, capH = { winter: 0.7, spring: 0.45, autumn: 0.3, summer: 0.16 }[P.sea];
      var pf = function(x){ var a = Math.abs((x - cx) / bw); return a >= 1 ? 0 : hv * Math.pow(1 - a, 1.55) * (1 + 0.012 * Math.sin(x * 0.11)); };
      c.save(); c.beginPath(); c.moveTo(cx - bw, HZ + 2); for (x = cx - bw; x <= cx + bw; x += 3) c.lineTo(x, HZ - pf(x)); c.lineTo(cx + bw, HZ + 2); c.closePath();
      var vc = tn(win ? [108, 118, 150] : [86, 102, 146], 0.2 + g * 0.2), vg = c.createLinearGradient(0, HZ - hv, 0, HZ);
      vg.addColorStop(0, rgb(mix(vc, [255, 255, 255], 0.12 * P.LT))); vg.addColorStop(1, rgb(mix(vc, P.haze, 0.5)));
      c.fillStyle = vg; c.fill(); c.clip();
      var sh = c.createLinearGradient(cx - bw, 0, cx + bw, 0); sh.addColorStop(0, rgb([0, 0, 0], P.ld < 0 ? 0 : 0.28)); sh.addColorStop(0.5, rgb([0, 0, 0], 0)); sh.addColorStop(1, rgb([0, 0, 0], P.ld < 0 ? 0.28 : 0)); c.fillStyle = sh; c.fillRect(cx - bw, 0, bw * 2, HZ + 2);
      var sy0 = HZ - hv * capH, sc = mix([246, 248, 252], P.haze, 0.25); sc = mix(mul(sc, Math.max(0.5, P.LT + 0.1)), [255, 214, 210], 0.35 * P.q[1]);
      var jf = function(x){ return sy0 + Math.sin(x * 0.09) * 6 * K + Math.sin(x * 0.23 + 1) * 3 * K + Math.abs(x - cx) * 0.18; };
      c.fillStyle = rgb(sc, 0.96); c.beginPath(); c.moveTo(cx - bw, 0); for (x = cx - bw; x <= cx + bw; x += 3) c.lineTo(x, jf(x)); c.lineTo(cx + bw, 0); c.closePath(); c.fill();
      for (i = 0; i < 26; i++){ var sx = cx + (r() - 0.5) * bw * 1.2, sl = (8 + r() * 26) * K * (win ? 1.4 : 0.8); c.fillStyle = rgb(sc, 0.9); c.beginPath(); c.moveTo(sx - 2 * K, jf(sx)); c.lineTo(sx + 2 * K, jf(sx)); c.lineTo(sx + (r() - 0.5) * 2 * K, jf(sx) + sl); c.fill(); }
      for (i = 0; i < 14; i++){ var rx = cx + (r() - 0.5) * bw * 1.3, ry0 = jf(rx) + 10 * K; c.strokeStyle = rgb(mul(vc, 0.7), 0.25); c.lineWidth = (1 + r() * 2) * K; c.beginPath(); c.moveTo(rx, ry0); c.lineTo(rx + (rx - cx) * 0.25, HZ); c.stroke(); }
      c.restore();
      var lx = cx + bw * 0.18, ly = HZ - hv * 0.72; c.save(); c.translate(lx, ly); c.scale(1, 0.18); var lg = c.createRadialGradient(0, 0, 2, 0, 0, 90 * K); lg.addColorStop(0, rgb([255, 255, 255], 0.4 * (1 - g))); lg.addColorStop(1, rgb([255, 255, 255], 0)); c.fillStyle = lg; c.beginPath(); c.arc(0, 0, 90 * K, 0, 7); c.fill(); c.restore();
      var hg = c.createLinearGradient(0, HZ - hv * 0.5, 0, HZ); hg.addColorStop(0, rgb(P.haze, 0)); hg.addColorStop(1, rgb(P.haze, 0.55 + g * 0.25)); c.fillStyle = hg; c.fillRect(0, HZ - hv, W, hv + 2);
      var r2 = R(77);
      for (x = 0; x < W; x += 2.2){ var hh = (3 + r2() * 11) * K, c3 = tn(hx(P.se.conif[(r2() * 2) | 0]), 0.2 + g * 0.2); c.fillStyle = rgb(c3); c.beginPath(); c.moveTo(x, HZ + 1); c.lineTo(x + hh * 0.28, HZ + 1 - hh); c.lineTo(x + hh * 0.56, HZ + 1); c.fill(); if (win){ c.fillStyle = rgb([240, 245, 250], 0.8); c.beginPath(); c.moveTo(x + hh * 0.28, HZ + 1 - hh); c.lineTo(x + hh * 0.42, HZ + 1 - hh * 0.55); c.lineTo(x + hh * 0.14, HZ + 1 - hh * 0.55); c.fill(); } }
    };
    X.fujiF = function(){
      fgC = mk(W, H); var c = G(fgC), r = R(122), g = P.g, sea = P.sea, win = sea === "winter", i, x; near = []; pet = [];
      var by = function(x){ return H * 0.935 - Math.sin(x * 0.004 + 1) * H * 0.02 - Math.pow(Math.abs(2 * x / W - 1), 3) * H * 0.09; };
      var gcol = tn(win ? [236, 240, 246] : (sea === "autumn" ? [150, 126, 62] : (sea === "spring" ? [108, 170, 84] : [74, 134, 64])), 0.06 + g * 0.18);
      c.beginPath(); c.moveTo(0, H); for (x = 0; x <= W; x += 6) c.lineTo(x, by(x)); c.lineTo(W, H); c.closePath(); c.fillStyle = rgb(gcol); c.fill();
      for (i = 0; i < 260; i++){ var gx = r() * W, gy = by(gx) + r() * (H - by(gx)) + 2 * K; c.strokeStyle = rgb(tn(win ? [200, 205, 210] : (sea === "autumn" ? [176, 150, 82] : [96, 150, 70]), 0.1), 0.8); c.lineWidth = K; c.beginPath(); c.moveTo(gx, gy); c.quadraticCurveTo(gx + 1.5 * K, gy - 5 * K, gx + (r() - 0.5) * 6 * K, gy - (7 + r() * 8) * K); c.stroke(); }
      for (i = 0; i < 18; i++){ var kx = r() * W, ky = by(kx) + (2 + r() * 12) * K, kr = (3 + r() * 6) * K; c.fillStyle = rgb(tn([106, 102, 100], 0.12)); c.beginPath(); c.ellipse(kx, ky, kr, kr * 0.6, 0, 0, 7); c.fill(); c.fillStyle = rgb(tn(win ? [250, 252, 255] : [170, 166, 160], 0.1), 0.7); c.beginPath(); c.ellipse(kx, ky - kr * 0.25, kr * 0.7, kr * 0.3, 0, 0, 7); c.fill(); }
      var bcol = tn([58, 40, 36], 0.05 + g * 0.1);
      var blos = function(c2, x, y, s){
        var k, a;
        if (win){ if (r() < 0.4){ c2.fillStyle = rgb([248, 250, 253], 0.9); c2.beginPath(); c2.ellipse(x, y - 1.2 * s, 2.6 * s, 1 * s, 0, 0, 7); c2.fill(); } return; }
        if (sea === "spring"){
          for (k = 0; k < 6; k++){ a = k / 6 * 6.283 + r(); c2.fillStyle = rgb(tn(r() < 0.3 ? [255, 255, 255] : [250, 190, 214], 0.05), 0.95); c2.beginPath(); c2.ellipse(x + Math.cos(a) * 3.2 * s, y + Math.sin(a) * 3.2 * s, 2.8 * s, 2.2 * s, a, 0, 7); c2.fill(); }
          c2.fillStyle = rgb(tn([240, 120, 160], 0.05)); c2.beginPath(); c2.arc(x, y, 1.1 * s, 0, 7); c2.fill();
        } else {
          var lc = sea === "autumn" ? [[206, 58, 30], [232, 128, 28], [244, 176, 44]][(r() * 3) | 0] : [[58, 122, 52], [82, 148, 60], [46, 104, 56]][(r() * 3) | 0];
          for (k = 0; k < 4; k++){ a = r() * 6.283; c2.fillStyle = rgb(tn(lc, 0.05), 0.95); c2.beginPath(); c2.ellipse(x + Math.cos(a) * 3 * s, y + Math.sin(a) * 3 * s, 3.4 * s, 2 * s, a, 0, 7); c2.fill(); }
        }
      };
      var limb = function(c2, x, y, ang, len, wid, dep, s){
        var x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len, mx = (x + x2) / 2 + (r() - 0.5) * len * 0.25, my = (y + y2) / 2 + (r() - 0.5) * len * 0.25;
        c2.strokeStyle = rgb(bcol); c2.lineCap = "round"; c2.lineWidth = Math.max(0.8, wid); c2.beginPath(); c2.moveTo(x, y); c2.quadraticCurveTo(mx, my, x2, y2); c2.stroke();
        if (win && dep < 4){ c2.strokeStyle = rgb([246, 249, 252], 0.85); c2.lineWidth = Math.max(0.6, wid * 0.4); c2.beginPath(); c2.moveTo(x, y - wid * 0.3); c2.quadraticCurveTo(mx, my - wid * 0.3, x2, y2 - wid * 0.3); c2.stroke(); }
        if (dep <= 0){ for (var q = 0; q < 6; q++) blos(c2, x2 + (r() - 0.5) * 14 * s, y2 + (r() - 0.5) * 12 * s, s); return; }
        var n = 2 + (dep > 3 ? 0 : (r() < 0.5 ? 1 : 0));
        for (var i2 = 0; i2 < n; i2++) limb(c2, x2, y2, ang + (i2 - (n - 1) / 2) * (0.5 + r() * 0.5) + (r() - 0.5) * 0.3, len * (0.62 + r() * 0.14), wid * 0.62, dep - 1, s);
        if (dep < 4) for (var q2 = 0; q2 < 3; q2++) blos(c2, mx + (r() - 0.5) * 18 * s, my + (r() - 0.5) * 14 * s, s);
      };
      var sw = Math.ceil(W * 0.75), sh2 = Math.ceil(H * 0.8), spl = mk(sw, sh2), cl2 = G(spl), oyl = sh2 * 0.18;
      limb(cl2, 0, oyl, 0.2, W * 0.2, 12 * K, 5, K * 1.05); near.push({ x: -14 * K, y: H * 0.08, spr: spl, ox: 0, oy: oyl, ph: 1.1 });
      var spr = mk(Math.ceil(W * 0.6), Math.ceil(H * 0.8)), cr2 = G(spr), oyr = spr.__h * 0.12;
      limb(cr2, spr.__w, oyr, Math.PI - 0.15, W * 0.15, 9 * K, 5, K * 0.95); near.push({ x: W + 14 * K, y: H * 0.02, spr: spr, ox: spr.__w, oy: oyr, ph: 2.4 });
      if (sea === "spring" || sea === "autumn") for (i = 0; i < 70; i++) pet.push({ x: Math.random() * W, y: Math.random() * H, s: Math.random(), ph: Math.random() * 6, rot: Math.random() * 6, z: (2 + Math.random() * 2.4) * K, c: sea === "spring" ? "rgba(252,200,220,0.92)" : "rgba(222,110,36,0.9)" });
    };
    X.fujiFx = function(c, t, dt, wind){
      if (!pet.length) return; var i, p, w = 12 + Math.min(wind, 40) * 1.2;
      for (i = 0; i < pet.length; i++){ p = pet[i]; p.x += (w * (0.5 + p.s) + Math.sin(t + p.ph) * 8) * dt; p.y += (14 + 14 * p.s) * dt; p.rot += dt * (1 + p.s * 2);
        if (p.y > H + 6 || p.x > W + 10){ p.y = -6; p.x = Math.random() * W * 0.8 - W * 0.1; }
        c.fillStyle = p.c; c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.beginPath(); c.ellipse(0, 0, p.z, p.z * 0.55, 0, 0, 7); c.fill(); c.restore(); }
    };
    // ---------- TARASY RYŻOWE ----------
    X.palm = function(k, x, y, s){
      var c2 = X.palmC, sea = P.sea;
      if (s > 0.62 * K && near.length < 40){ var sw = Math.ceil(70 * s) + 8, sh = Math.ceil(92 * s) + 8, sp = mk(sw, sh); c2 = G(sp); near.push({ x: x, y: y, spr: sp, ox: sw / 2, oy: sh - 4, ph: x }); x = sw / 2; y = sh - 4; }
      var r = R(Math.floor(x * 13 + k * 7) + 5), lean = (r() - 0.5) * 12 * s, hgt = (46 + r() * 22) * s;
      c2.strokeStyle = rgb(tn([92, 70, 50], 0.1)); c2.lineWidth = 3.2 * s; c2.lineCap = "round"; c2.beginPath(); c2.moveTo(x, y); c2.quadraticCurveTo(x + lean * 0.3, y - hgt * 0.55, x + lean, y - hgt); c2.stroke();
      var tx = x + lean, ty = y - hgt, f, a;
      for (f = 0; f < 9; f++){
        a = (f / 9) * 6.283 + r() * 0.3; var L = (20 + r() * 10) * s, ex = tx + Math.cos(a) * L, ey = ty + Math.sin(a) * L * 0.5 + L * 0.38;
        c2.strokeStyle = rgb(tn([48, 112, 58], 0.1 + P.g * 0.15)); c2.lineWidth = 2.6 * s; c2.beginPath(); c2.moveTo(tx, ty); c2.quadraticCurveTo(tx + Math.cos(a) * L * 0.6, ty - L * 0.3, ex, ey); c2.stroke();
        c2.strokeStyle = rgb(tn([110, 170, 80], 0.1), 0.7); c2.lineWidth = 0.9 * s; c2.beginPath(); c2.moveTo(tx, ty); c2.quadraticCurveTo(tx + Math.cos(a) * L * 0.6, ty - L * 0.3 - s, ex, ey - s); c2.stroke();
      }
    };
    X.tarasyR = function(){
      ridC = mk(W, HZ + 2); var c = G(ridC), g = P.g, win = P.sea === "winter", li, i, k, r;
      var cols = [[110, 150, 150], [78, 128, 108], [52, 104, 80]];
      for (li = 0; li < 3; li++){
        r = R(131 + li); var col0 = win ? mix(cols[li], [150, 160, 170], 0.4) : cols[li], col = tn(col0, 0.45 - li * 0.12 + g * 0.2), n = 7 + li * 3;
        for (i = 0; i < n; i++){
          var tx = (i + r()) / n * W, tw = (36 + r() * 60) * K * (1 + li * 0.2), th = (0.35 + r() * 0.65) * HZ * (0.95 - li * 0.2);
          c.fillStyle = rgb(col); c.beginPath(); c.moveTo(tx - tw, HZ + 2); c.lineTo(tx - tw * 0.8, HZ - th * 0.7); c.quadraticCurveTo(tx - tw * 0.5, HZ - th, tx, HZ - th); c.quadraticCurveTo(tx + tw * 0.5, HZ - th, tx + tw * 0.8, HZ - th * 0.75); c.lineTo(tx + tw, HZ + 2); c.closePath(); c.fill();
          for (k = 0; k < 14; k++){ c.fillStyle = rgb(tn(r() < 0.5 ? [64, 120, 76] : [96, 148, 84], 0.4 - li * 0.1 + g * 0.2), 0.55); c.beginPath(); c.ellipse(tx + (r() - 0.5) * tw * 1.2, HZ - th * (0.35 + r() * 0.65), (3 + r() * 5) * K, (2 + r() * 3) * K, 0, 0, 7); c.fill(); }
        }
        var mg = c.createLinearGradient(0, HZ - HZ * 0.8, 0, HZ); mg.addColorStop(0, rgb(P.haze, 0)); mg.addColorStop(1, rgb(P.haze, 0.45 + li * 0.1)); c.fillStyle = mg; c.fillRect(0, 0, W, HZ + 2);
      }
    };
    X.tarasyF = function(){
      fgC = mk(W, H); var c = G(fgC), r = R(132), g = P.g, sea = P.sea, win = sea === "winter", i, x, k, N = 13; near = []; glints = []; X.palmC = c;
      var cur = function(k, x){ var t = k / N, y = HZ + (H - HZ) * Math.pow(t, 1.75), a = (1.5 + 15 * t) * K; return y + Math.sin(x * (0.006 + 0.002 * (k % 3)) + k * 1.9) * a + Math.sin(x * 0.017 + k * 0.7) * a * 0.4; };
      c.fillStyle = rgb(tn(sea === "spring" ? P.sky[2] : [90, 130, 70], 0.3)); c.fillRect(0, HZ, W, H - HZ);
      for (k = 0; k < N; k++){
        var t = (k + 0.5) / N, flooded = sea === "spring" || (win && r() < 0.5) || (sea === "autumn" && r() < 0.18);
        c.beginPath(); c.moveTo(0, cur(k, 0)); for (x = 0; x <= W; x += 8) c.lineTo(x, cur(k, x)); for (x = W; x >= 0; x -= 8) c.lineTo(x, cur(k + 1, x) + 2 * K); c.closePath();
        var top = cur(k, W / 2), bot = cur(k + 1, W / 2);
        if (flooded){ var wg = c.createLinearGradient(0, top, 0, bot); wg.addColorStop(0, rgb(mix(P.sky[2], P.haze, 0.2))); wg.addColorStop(1, rgb(mix(P.sky[1], [40, 70, 80], 0.25))); c.fillStyle = wg; }
        else { var rc = { summer: [86, 154, 58], autumn: [216, 172, 62], winter: [124, 106, 84], spring: [90, 150, 70] }[sea]; c.fillStyle = rgb(tn(mix(rc, [255, 240, 150], 0.15 * (k % 2)), 0.08 + g * 0.2 + (1 - t) * 0.25)); }
        c.fill(); c.save(); c.clip();
        if (!flooded){
          var cnt = 70 + k * 40;
          for (i = 0; i < cnt; i++){ var gx = r() * W, gy = top + r() * (bot - top + 10 * K), hh = (2 + 7 * t) * K; c.strokeStyle = rgb(tn(sea === "autumn" ? [236, 196, 80] : (win ? [150, 130, 100] : [60, 130, 44]), 0.1 + (1 - t) * 0.25), 0.7); c.lineWidth = (0.8 + 0.8 * t) * K; c.beginPath(); c.moveTo(gx, gy); c.lineTo(gx + (r() - 0.5) * 2 * K, gy - hh); c.stroke(); }
        } else {
          var dg = c.createLinearGradient(0, top, 0, top + 10 * K * (0.4 + t)); dg.addColorStop(0, rgb([20, 30, 22], 0.35)); dg.addColorStop(1, rgb([20, 30, 22], 0)); c.fillStyle = dg; c.fillRect(0, top - 6 * K, W, 24 * K * (0.4 + t));
          for (i = 0; i < 40 + 25 * k; i++){ var sx = r() * W, sy = top + (0.3 + r() * 0.7) * (bot - top); c.fillStyle = rgb(tn([70, 140, 60], 0.1 + (1 - t) * 0.2), 0.85); c.fillRect(sx, sy, 1.4 * K, (2 + 3 * t) * K); }
          for (i = 0; i < 5; i++) glints.push([r() * W, top + (0.3 + r() * 0.6) * (bot - top), (14 + r() * 40) * K * (0.5 + t), r() * 6]);
        }
        c.restore();
        c.strokeStyle = rgb(tn(win ? [120, 104, 88] : [128, 100, 62], 0.12 + (1 - t) * 0.2)); c.lineWidth = (1.4 + 3.4 * t) * K; c.beginPath(); for (x = 0; x <= W; x += 8){ if (x === 0) c.moveTo(x, cur(k, x)); else c.lineTo(x, cur(k, x)); } c.stroke();
        c.strokeStyle = rgb(tn([170, 190, 110], 0.1 + (1 - t) * 0.2), win ? 0.2 : 0.55); c.lineWidth = (0.8 + 1.2 * t) * K; c.beginPath(); for (x = 0; x <= W; x += 8){ var yy2 = cur(k, x) - (0.7 + 1.6 * t) * K; if (x === 0) c.moveTo(x, yy2); else c.lineTo(x, yy2); } c.stroke();
        if (k > 2 && r() < 0.85) for (var pp = 0; pp < 2; pp++){ var px = r() * W; X.palm(k, px, cur(k, px) + K, (0.35 + t * 1.1) * K); }
      }
      var hz2 = c.createLinearGradient(0, HZ, 0, HZ + 30 * K); hz2.addColorStop(0, rgb(P.haze, 0.5)); hz2.addColorStop(1, rgb(P.haze, 0)); c.fillStyle = hz2; c.fillRect(0, HZ, W, 30 * K);
    };
    X.tarasyFx = function(c, t){ var i, p; for (i = 0; i < glints.length; i++){ p = glints[i]; var al = 0.5 * Math.max(0, Math.sin(t * 1.4 + p[3])) * (1 - P.g * 0.6); if (al < 0.03) continue; c.fillStyle = rgb([255, 250, 235], al); c.fillRect(p[0] + Math.sin(t * 0.5 + p[3]) * 4 * K, p[1], p[2], 1.2 * K); } };
    // ---------- POLA LAWENDY ----------
    X.lawendaR = function(){
      ridC = mk(W, HZ + 2); var c = G(ridC), g = P.g, sea = P.sea, win = sea === "winter", li, i, x, r;
      var base = [[132, 150, 190], [128, 148, 118], [112, 140, 88]], amp = [86, 52, 26];
      for (li = 0; li < 3; li++){
        r = R(141 + li); var col0 = win ? mix(base[li], [226, 232, 240], 0.6) : base[li], col = tn(col0, 0.4 - li * 0.1 + g * 0.2), a = amp[li] * K, ph = li * 2.3;
        var hy = function(x){ return HZ - a * (0.55 + 0.45 * Math.sin(x * (0.003 + li * 0.0012) + ph) * Math.cos(x * 0.0071 + li)) - li * 4 * K; };
        c.save(); c.beginPath(); c.moveTo(0, HZ + 2); for (x = 0; x <= W; x += 5) c.lineTo(x, hy(x)); c.lineTo(W, HZ + 2); c.closePath(); c.fillStyle = rgb(col); c.fill(); c.clip();
        if (li > 0){
          var pc = { spring: [[184, 204, 96], [236, 212, 70], [120, 168, 90]], summer: [[206, 176, 96], [112, 150, 70], [150, 112, 190]], autumn: [[170, 120, 70], [196, 168, 100], [120, 110, 70]], winter: [[245, 248, 252], [226, 232, 240], [210, 220, 232]] }[sea];
          for (i = 0; i < 26; i++){ var x0 = r() * W, w0 = (30 + r() * 110) * K, dx = (r() - 0.5) * 60 * K, y0 = HZ - a * 1.2; c.fillStyle = rgb(tn(pc[(r() * 3) | 0], 0.3 - li * 0.08 + g * 0.2), 0.55); c.beginPath(); c.moveTo(x0, y0); c.lineTo(x0 + w0, y0); c.lineTo(x0 + w0 + dx, HZ + 2); c.lineTo(x0 + dx, HZ + 2); c.closePath(); c.fill(); }
          for (i = 0; i < 12; i++){ var cx2 = r() * W, cy2 = hy(cx2) + 2 * K, ch = (14 + r() * 14) * K * (1 + li * 0.3); c.fillStyle = rgb(tn(win ? [60, 84, 70] : [36, 70, 44], 0.3 - li * 0.06 + g * 0.2), 0.95); c.beginPath(); c.ellipse(cx2, cy2 - ch / 2, 2.4 * K * (1 + li * 0.3), ch / 2, 0, 0, 7); c.fill(); }
        }
        var hg = c.createLinearGradient(0, HZ - a * 1.2, 0, HZ); hg.addColorStop(0, rgb(P.haze, 0)); hg.addColorStop(1, rgb(P.haze, 0.5 + g * 0.2)); c.fillStyle = hg; c.fillRect(0, HZ - a * 1.4, W, a * 1.5 + 2);
        c.restore();
      }
    };
    X.lawendaF = function(){
      fgC = mk(W, H); var c = G(fgC), r = R(142), g = P.g, sea = P.sea, win = sea === "winter", i, x, u, NR = 30; near = [];
      var vx = W * 0.52, vy = HZ + 8 * K, sp = W * 0.07;
      var dirt = tn(win ? [232, 238, 246] : (sea === "autumn" ? [170, 142, 104] : [196, 170, 132]), 0.05 + g * 0.18);
      var gg = c.createLinearGradient(0, HZ, 0, H); gg.addColorStop(0, rgb(mix(dirt, P.haze, 0.4))); gg.addColorStop(1, rgb(mul(dirt, 0.85))); c.fillStyle = gg; c.fillRect(0, HZ, W, H - HZ);
      var rowc = { summer: [[150, 104, 196], [128, 88, 176], [176, 132, 216]], spring: [[104, 128, 92], [120, 140, 100], [136, 150, 112]], autumn: [[142, 134, 92], [160, 148, 100], [126, 120, 82]], winter: [[244, 247, 252], [226, 234, 244], [208, 220, 234]] }[sea];
      for (var st = 0; st <= 90; st++){
        u = st / 90; var t = 0.05 + 0.97 * Math.pow(u, 1.7);
        for (i = -NR / 2; i <= NR / 2; i++){
          var bxn = vx + (i + 0.5) * sp, bx = vx + (bxn - vx) * t, by = vy + (H + 24 * K - vy) * t, rw = sp * 0.62 * t * 1.0;
          if (bx < -rw || bx > W + rw) continue;
          var cc = rowc[(r() * 3) | 0], rx = rw * (0.62 + 0.4 * r()), ry = rx * 0.58;
          c.fillStyle = rgb(tn(mul(cc, 0.72), (1 - t) * 0.35 + g * 0.15)); c.beginPath(); c.ellipse(bx + (r() - 0.5) * rw * 0.2, by + ry * 0.35, rx, ry, 0, 0, 7); c.fill();
          c.fillStyle = rgb(tn(cc, (1 - t) * 0.35 + g * 0.15)); c.beginPath(); c.ellipse(bx + (r() - 0.5) * rw * 0.2, by - ry * 0.1, rx * 0.88, ry * 0.8, 0, 0, 7); c.fill();
          if (sea === "summer" && t > 0.3){ c.strokeStyle = rgb(tn([196, 160, 236], 0.1), 0.8); c.lineWidth = Math.max(0.8, 1.1 * t) * K; for (var q = 0; q < 3; q++){ var qx = bx + (r() - 0.5) * rx * 1.4; c.beginPath(); c.moveTo(qx, by - ry * 0.3); c.lineTo(qx + (r() - 0.5) * 2 * K, by - ry * (0.9 + r() * 0.6)); c.stroke(); } }
          if (win && t > 0.35 && r() < 0.18){ c.fillStyle = rgb([70, 96, 76], 0.8); c.fillRect(bx + (r() - 0.5) * rx, by - ry * 0.6, 1.6 * K * t, 3 * K * t); }
          if ((sea === "spring" || sea === "summer") && t > 0.25 && r() < 0.06){ c.fillStyle = rgb([218, 44, 38], 0.95); c.beginPath(); c.arc(bx + sp * t * 0.5 * (r() < 0.5 ? 1 : -1), by + ry * 0.4, 1.6 * K * t + 0.6 * K, 0, 7); c.fill(); }
        }
      }
      var hz2 = c.createLinearGradient(0, HZ, 0, HZ + 24 * K); hz2.addColorStop(0, rgb(P.haze, 0.55)); hz2.addColorStop(1, rgb(P.haze, 0)); c.fillStyle = hz2; c.fillRect(0, HZ, W, 24 * K);
    };
    X.lawendaFx = function(c, t, dt, wind){
      for (var k = 0; k < 3; k++){
        var x = ((t * (40 + wind * 3) + k * W / 3) % (W + 400)) - 200, gr = c.createLinearGradient(x - 120 * K, 0, x + 120 * K, 0);
        gr.addColorStop(0, rgb([255, 255, 255], 0)); gr.addColorStop(0.5, rgb([255, 240, 255], 0.10 * (1 - P.g * 0.6))); gr.addColorStop(1, rgb([255, 255, 255], 0));
        c.fillStyle = gr; c.fillRect(x - 120 * K, HZ + 10 * K, 240 * K, H - HZ - 10 * K);
      }
    };
    // ---------- LATAJĄCE WYSPY ----------
    X.island = function(c, cx, cy, w, hz, seed, tiny){
      var r = R(seed * 17 + 3), win = P.sea === "winter", sea = P.sea, d = w * 0.62, i, n = 9;
      var rock = tn(win ? [128, 126, 134] : [118, 98, 88], hz * 0.6 + 0.05), tcol = tn(win ? [238, 242, 248] : (sea === "autumn" ? [176, 140, 60] : (sea === "spring" ? [120, 178, 90] : [84, 150, 70])), hz * 0.5);
      var L = [], Rr = [];
      for (i = 1; i <= n; i++){ var u = i / (n + 1); L.push([cx - w / 2 * (1 - u * 0.96) + (r() - 0.5) * w * 0.05, cy + d * Math.pow(u, 0.85) * (0.88 + 0.24 * r())]); Rr.push([cx + w / 2 * (1 - u * 0.96) + (r() - 0.5) * w * 0.05, cy + d * Math.pow(u, 0.85) * (0.88 + 0.24 * r())]); }
      c.beginPath(); c.moveTo(cx - w / 2, cy); L.forEach(function(p){ c.lineTo(p[0], p[1]); }); c.lineTo(cx + (r() - 0.5) * w * 0.06, cy + d * 1.05); for (i = Rr.length - 1; i >= 0; i--) c.lineTo(Rr[i][0], Rr[i][1]); c.lineTo(cx + w / 2, cy); c.closePath();
      var rg = c.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0); rg.addColorStop(0, rgb(mul(rock, P.ld < 0 ? 1.12 : 0.72))); rg.addColorStop(1, rgb(mul(rock, P.ld < 0 ? 0.72 : 1.12)));
      c.fillStyle = rg; c.fill();
      if (!tiny){
        c.save(); c.clip();
        for (i = 0; i < 9; i++){ var yy = cy + d * (0.08 + i * 0.1); c.strokeStyle = rgb(mul(rock, 0.55), 0.28); c.lineWidth = (1 + r() * 1.6) * K; c.beginPath(); c.moveTo(cx - w / 2, yy - 4 * K); c.quadraticCurveTo(cx, yy + 6 * K + r() * 4 * K, cx + w / 2, yy - 4 * K); c.stroke(); }
        var sh = c.createLinearGradient(0, cy, 0, cy + d); sh.addColorStop(0, rgb([0, 0, 0], 0)); sh.addColorStop(1, rgb([10, 16, 30], 0.45 + 0.25 * P.n)); c.fillStyle = sh; c.fillRect(cx - w / 2, cy, w, d * 1.1);
        c.restore();
        c.strokeStyle = rgb(tn([70, 56, 44], 0.1), 0.8); c.lineWidth = 1.2 * K;
        for (i = 0; i < 9; i++){ var rx = cx - w * 0.38 + r() * w * 0.76, ry = cy + 4 * K, rl = (10 + r() * 36) * K * (1 - Math.abs(rx - cx) / w); c.beginPath(); c.moveTo(rx, ry); c.quadraticCurveTo(rx + (r() - 0.5) * 8 * K, ry + rl * 0.5, rx + (r() - 0.5) * 10 * K, ry + rl); c.stroke(); }
      }
      var th = Math.max(5 * K, w * 0.05), ux;
      c.fillStyle = rgb(mul(tcol, 0.75)); c.beginPath(); c.moveTo(cx - w / 2 - 2 * K, cy + 2 * K);
      for (i = 0; i <= 12; i++){ ux = i / 12; c.lineTo(cx - w / 2 + w * ux, cy - th * 0.6 * Math.sin(ux * Math.PI) + Math.sin(ux * 9 + seed) * 1.5 * K); }
      c.lineTo(cx + w / 2 + 2 * K, cy + 2 * K);
      for (i = 12; i >= 0; i--){ ux = i / 12; c.lineTo(cx - w / 2 + w * ux, cy + th * (0.7 + 0.5 * Math.sin(ux * 7 + seed))); }
      c.closePath(); c.fill();
      c.fillStyle = rgb(tcol); c.beginPath(); c.moveTo(cx - w / 2, cy);
      for (i = 0; i <= 12; i++){ ux = i / 12; c.lineTo(cx - w / 2 + w * ux, cy - th * 0.6 * Math.sin(ux * Math.PI) + Math.sin(ux * 9 + seed) * 1.5 * K); }
      c.lineTo(cx + w / 2, cy); c.lineTo(cx, cy + th * 0.25); c.closePath(); c.fill();
      var glow = [];
      if (!tiny){
        var nt = Math.round(w / 22 / K);
        for (i = 0; i < nt; i++){ var tx = cx - w * 0.42 + r() * w * 0.84, ts = (0.35 + r() * 0.5) * K * (w / (200 * K)), ty = cy - th * 0.6 * Math.sin(Math.PI * (tx - (cx - w / 2)) / w) + 2 * K;
          drawTree(c, tx, ty, Math.min(1.15 * K, ts), { k: r() < 0.45, c: r(), c2: r(), c3: r(), hz: hz * 0.5 }); if (r() < 0.5) glow.push([tx, ty - 3 * K]); }
      }
      return { glow: glow, fx: cx + w * 0.47 + 2 * K, fy: cy };
    };
    X.wyspyR = function(){
      ridC = mk(W, HZ + 2); var c = G(ridC), r = R(151), i;
      for (i = 0; i < 6; i++){ var x = (0.08 + i * 0.17 + r() * 0.05) * W, y = HZ - (30 + r() * 120) * K, w = (24 + r() * 40) * K; X.island(c, x, y, w, 0.9, i, true); }
    };
    X.wyspyF = function(){
      fgC = mk(W, H); var c = G(fgC), r = R(152), g = P.g, i, j; near = []; isl = []; clb = [];
      var top = mix(P.haze, [255, 244, 232], 0.25 * P.q[2] + 0.4 * P.q[1]), bot = mix(mul([232, 238, 248], P.LT + 0.1), P.grey, g * 0.5);
      top = mix(top, [30, 40, 80], 0.6 * P.n); bot = mix(bot, [40, 52, 96], 0.6 * P.n);
      var gr = c.createLinearGradient(0, HZ, 0, H); gr.addColorStop(0, rgb(mix(top, P.sky[2], 0.3), 0)); gr.addColorStop(0.18, rgb(mix(top, P.sky[2], 0.3), 0.9)); gr.addColorStop(1, rgb(bot)); c.fillStyle = gr; c.fillRect(0, HZ, W, H - HZ);
      for (i = 0; i < 70; i++){
        var u = Math.pow(r(), 0.8), y = HZ + 6 * K + u * (H - HZ), s = (30 + 130 * u) * K * (0.6 + r() * 0.8), x = r() * W;
        c.fillStyle = rgb(mix(bot, [90, 100, 130], 0.45 + 0.2 * P.n), 0.35); c.beginPath(); c.ellipse(x, y + s * 0.16, s * 1.05, s * 0.34, 0, 0, 7); c.fill();
        for (j = 0; j < 5; j++){ var ex = x + (j - 2) * s * 0.34 + (r() - 0.5) * s * 0.1, ey = y - Math.sin(j * 0.78) * s * 0.12, es = s * (0.34 + 0.22 * Math.sin(j * 0.78));
          var cg = c.createRadialGradient(ex + P.ld * es * 0.2, ey - es * 0.25, es * 0.1, ex, ey, es); cg.addColorStop(0, rgb(mix(top, [255, 255, 255], 0.55 * P.LT), 0.96)); cg.addColorStop(1, rgb(mix(top, bot, 0.5), 0.9));
          c.fillStyle = cg; c.beginPath(); c.ellipse(ex, ey, es, es * 0.62, 0, 0, 7); c.fill(); }
      }
      var defs = [[0.09, -150, 150, 0], [0.30, -100, 200, 0], [0.80, -125, 210, 0], [0.94, -205, 110, 0], [0.54, -215, 330, 1]];
      defs.forEach(function(df, i){
        var w = df[2] * K, topy = 90 * K, d = w * 0.62 + 20 * K, sw = Math.ceil(w + 50 * K), sh = Math.ceil(topy + d + 20 * K), sp = mk(sw, sh), c2 = G(sp);
        var info = X.island(c2, sw / 2, topy, w, df[3] ? 0.04 : 0.14, i + 3, false);
        isl.push({ x: df[0] * W, y: HZ + df[1] * K, spr: sp, ox: sw / 2, oy: topy, ph: i * 1.7, grp: df[3], w: w, info: info, fall: i === 1 || i === 2 || i === 4 });
      });
    };
    X.islands = function(c, t, grp){
      var i, p, k, night = P.q[0] > 0.25;
      for (i = 0; i < isl.length; i++){
        p = isl[i]; if (p.grp !== grp) continue;
        var by = Math.sin(t * 0.45 + p.ph) * 3.5 * K, ix = p.x, iy = p.y + by;
        c.drawImage(p.spr, ix - p.ox, iy - p.oy, p.spr.__w, p.spr.__h);
        if (p.fall){
          var fx = ix - p.ox + p.info.fx, fy = iy - p.oy + p.info.fy, len = Math.max(60 * K, HZ + 110 * K - fy);
          if (P.sea === "winter"){ c.fillStyle = rgb([226, 238, 250], 0.85); c.fillRect(fx - 1.6 * K, fy, 3.2 * K, len * 0.8); }
          else {
            c.strokeStyle = rgb(tn([240, 248, 255], 0.1), 0.8); c.lineWidth = 1.1 * K; c.setLineDash([8 * K, 5 * K]);
            for (k = 0; k < 3; k++){ c.lineDashOffset = -t * (60 + k * 14); c.beginPath(); c.moveTo(fx - 2 * K + k * 2 * K, fy); c.lineTo(fx - 2 * K + k * 2 * K + Math.sin(t + k) * 1.5 * K, fy + len); c.stroke(); }
            c.setLineDash([]);
          }
        }
        if (night) for (k = 0; k < p.info.glow.length; k++){
          var gp = p.info.glow[k], ga = P.q[0] * (0.5 + 0.5 * Math.sin(t * 1.7 + k * 2 + i)), gx = ix - p.ox + gp[0], gy = iy - p.oy + gp[1];
          var gg = c.createRadialGradient(gx, gy, 0, gx, gy, 9 * K); gg.addColorStop(0, rgb([120, 240, 220], 0.7 * ga)); gg.addColorStop(1, rgb([120, 240, 220], 0)); c.fillStyle = gg; c.fillRect(gx - 9 * K, gy - 9 * K, 18 * K, 18 * K);
        }
      }
    };
    X.wyspyFx = function(c, t, dt, wind, D){
      var i, p;
      if (!clb.length) for (i = 0; i < 9; i++) clb.push({ s: cloudSpr[i % 6], x: Math.random() * W, y: HZ + (0.05 + 0.9 * Math.random()) * (H - HZ), k: (0.7 + Math.random() * 1.1) * K, v: 4 + Math.random() * 10, a: 0.35 + Math.random() * 0.3 });
      for (i = 0; i < clb.length; i++){ p = clb[i]; p.x += p.v * dt; if (p.x > W + 20) p.x = -520 * p.k; c.globalAlpha = p.a; c.drawImage(p.s, p.x, p.y, 520 * p.k, 170 * p.k); }
      c.globalAlpha = 1; X.islands(c, t, 1);
    };


    // ---------- INWERSJA: MORZE MGIEŁ ----------
    var fogW = [];
    X.inwersjaR = function(){
      ridC = mk(W, HZ + 2); var c = G(ridC), g = P.g, win = P.sea === "winter", li, x, r;
      var cols = [[150, 150, 178], [118, 120, 150], [92, 98, 124]], amp = [34, 22, 14];
      for (li = 0; li < 3; li++){
        r = R(161 + li); var col = tn(win ? mix(cols[li], [220, 226, 236], 0.4) : cols[li], 0.25 + li * 0.08 + g * 0.2), a = amp[li] * K, ph = li * 1.7 + 0.6;
        c.fillStyle = rgb(col); c.beginPath(); c.moveTo(0, HZ + 2);
        for (x = 0; x <= W; x += 4){ var env = li === 0 ? 1 : (0.25 + 0.75 * Math.pow(Math.abs(2 * x / W - 1), 1.3)); c.lineTo(x, HZ - a * env * (0.5 + 0.5 * Math.sin(x * 0.0045 + ph) * Math.sin(x * 0.013 + li * 2) + 0.15 * Math.sin(x * 0.05 + li)) - (li ? 0 : 6 * K)); }
        c.lineTo(W, HZ + 2); c.closePath(); c.fill();
        if (li === 0){ c.strokeStyle = rgb(mix(P.haze, [255, 220, 170], 0.3 * P.q[1]), 0.5); c.lineWidth = K; c.stroke(); }
      }
      var hg = c.createLinearGradient(0, HZ - 50 * K, 0, HZ); hg.addColorStop(0, rgb(P.haze, 0)); hg.addColorStop(1, rgb(P.haze, 0.6)); c.fillStyle = hg; c.fillRect(0, HZ - 50 * K, W, 52 * K);
    };
    X.inwersjaF = function(){
      fgC = mk(W, H); var c = G(fgC), r = R(162), g = P.g, sea = P.sea, win = sea === "winter", i, j, x, y; near = []; fogW = [];
      var warm = mix([255, 252, 246], [255, 196, 130], P.q[1] * 0.9), fogc = mix(mix(P.haze, warm, 0.55), [40, 50, 90], 0.6 * P.n);
      fogc = mix(fogc, P.grey, g * 0.5);
      var fogLayer = function(y0, y1, n, al, sc){
        for (var k = 0; k < n; k++){
          var fx = r() * W, fy = y0 + r() * (y1 - y0), s2 = (70 + r() * 150) * K * sc;
          var gr = c.createRadialGradient(fx, fy, 0, fx, fy, s2); gr.addColorStop(0, rgb(mix(fogc, [255, 255, 255], 0.35 * P.LT), al)); gr.addColorStop(1, rgb(fogc, 0));
          c.save(); c.translate(fx, fy); c.scale(1, 0.26); c.translate(-fx, -fy); c.fillStyle = gr; c.fillRect(fx - s2, fy - s2, s2 * 2, s2 * 2); c.restore();
        }
      };
      var vy = H * 0.74, vc = tn(win ? [72, 84, 90] : (sea === "autumn" ? [96, 80, 44] : [40, 76, 52]), 0.1 + g * 0.1);
      c.fillStyle = rgb(mix(vc, fogc, 0.35)); c.fillRect(0, vy, W, H - vy);
      fogLayer(HZ + 4 * K, H * 0.7, 70, 0.55, 1.0);
      for (x = 0; x < W * 0.7; x += 5){ var th = (5 + r() * 12) * K, ty = vy + (r() - 0.3) * 20 * K; c.fillStyle = rgb(mix(vc, fogc, 0.3 + r() * 0.2)); c.beginPath(); c.moveTo(x, ty); c.lineTo(x + th * 0.3, ty - th); c.lineTo(x + th * 0.6, ty); c.fill(); }
      fogLayer(H * 0.55, H * 0.8, 60, 0.6, 1.1);
      var hy = function(x){ var u = (x - W * 0.42) / (W * 0.58); if (u < 0) return H + 40; return H * 0.52 + (1 - Math.pow(Math.min(1, u), 0.7)) * H * 0.5 - Math.sin(x * 0.012) * 5 * K; };
      var pal = { autumn: [[232, 140, 30], [244, 186, 52], [200, 84, 28], [160, 150, 50], [60, 90, 58]], spring: [[150, 198, 92], [188, 214, 110], [110, 168, 84], [240, 220, 230], [52, 96, 60]], summer: [[64, 126, 56], [92, 148, 64], [52, 108, 62], [120, 160, 70], [38, 84, 52]], winter: [[236, 240, 246], [214, 222, 232], [190, 202, 216], [120, 134, 140], [64, 84, 78]] }[sea];
      c.fillStyle = rgb(tn(mul(pal[2], 0.55), 0.1 + g * 0.1)); c.beginPath(); c.moveTo(W * 0.42, H + 4); for (x = W * 0.42; x <= W; x += 6) c.lineTo(x, hy(x)); c.lineTo(W, H + 4); c.closePath(); c.fill();
      var rows = 17;
      for (var rw = 0; rw < rows; rw++){
        var t = rw / rows, sz = (8 + 40 * Math.pow(t, 1.3)) * K, cnt = Math.round(W * 0.58 / (sz * 0.8)) + 4;
        for (i = 0; i < cnt; i++){
          x = W * 0.42 + (i / cnt) * W * 0.6 + (r() - 0.5) * sz;
          y = hy(Math.max(W * 0.42, Math.min(W, x))) + (t * (H - H * 0.52) * 0.95) * (0.5 + r() * 0.5) * (x < W * 0.55 ? 0.3 : 1) + sz * 0.5;
          if (y > H + sz) continue;
          var col = pal[(r() * pal.length) | 0], dist = 1 - t, cc = tn(col, 0.0 + g * 0.15 + dist * 0.12);
          cc = mix(cc, fogc, Math.max(0, 0.25 - t * 0.9));
          if (col === pal[4] || r() < 0.28){
            c.fillStyle = rgb(mul(tn(sea === "winter" ? [74, 96, 86] : [34, 70, 48], 0.1 + g * 0.15), 0.8 + dist * 0.2));
            c.beginPath(); c.moveTo(x - sz * 0.22, y); c.lineTo(x, y - sz * 1.9); c.lineTo(x + sz * 0.22, y); c.fill();
            c.beginPath(); c.moveTo(x - sz * 0.34, y - sz * 0.3); c.lineTo(x, y - sz * 1.7); c.lineTo(x + sz * 0.34, y - sz * 0.3); c.fill();
            if (win){ c.fillStyle = rgb([236, 242, 248], 0.85); c.beginPath(); c.moveTo(x, y - sz * 1.9); c.lineTo(x + sz * 0.2, y - sz * 1.1); c.lineTo(x - sz * 0.2, y - sz * 1.1); c.fill(); }
          } else {
            c.fillStyle = rgb(mul(cc, 0.62)); c.beginPath(); c.rect(x - sz * 0.04, y - sz * 0.6, sz * 0.08, sz * 0.6); c.fill();
            c.fillStyle = rgb(mul(cc, 0.8)); c.beginPath(); c.ellipse(x + sz * 0.12, y - sz * 0.95, sz * 0.46, sz * 0.5, 0, 0, 7); c.fill();
            c.fillStyle = rgb(cc); c.beginPath(); c.ellipse(x - sz * 0.06, y - sz * 1.05, sz * 0.42, sz * 0.46, 0, 0, 7); c.fill();
            c.fillStyle = rgb(mix(cc, [255, 240, 190], 0.28), 0.8); c.beginPath(); c.ellipse(x - sz * 0.16, y - sz * 1.2, sz * 0.22, sz * 0.2, 0, 0, 7); c.fill();
          }
        }
        if (rw === 6 || rw === 13) fogLayer(hy(W * 0.7) + 40 * K * t, hy(W * 0.7) + 160 * K, 16, 0.32, 0.9);
      }
      fogLayer(H * 0.6, H * 0.86, 30, 0.45, 1.2);
      var lc = tn(win ? [68, 84, 78] : [22, 48, 34], 0.05 + g * 0.1);
      for (i = 0; i < 6; i++){ var tx = r() * W * 0.12, ts = (60 + r() * 90) * K, ty = H + 6 * K; c.fillStyle = rgb(lc); c.beginPath(); c.moveTo(tx - ts * 0.17, ty); c.lineTo(tx, ty - ts * 2.2); c.lineTo(tx + ts * 0.17, ty); c.fill(); for (j = 0; j < 8; j++){ var by = ty - ts * (0.25 + j * 0.22), bw = ts * (0.5 - j * 0.05); c.beginPath(); c.moveTo(tx - bw, by); c.lineTo(tx, by - ts * 0.4); c.lineTo(tx + bw, by); c.fill(); } }
      for (i = 0; i < 40; i++) fogW.push({ x: r() * W, y: HZ + (0.04 + 0.5 * r()) * (H * 0.82 - HZ), s: (90 + r() * 170) * K, v: 2 + r() * 6, a: 0.10 + r() * 0.12 });
    };
    X.inwersjaFx = function(c, t, dt, wind){
      var warm = mix([255, 252, 246], [255, 196, 130], P.q[1] * 0.9), fc = mix(mix(P.haze, warm, 0.55), [40, 50, 90], 0.6 * P.n);
      for (var i = 0; i < fogW.length; i++){ var f = fogW[i]; f.x += (f.v + wind * 0.15) * dt; if (f.x > W + f.s) f.x = -f.s;
        c.save(); c.translate(f.x, f.y); c.scale(1, 0.24); var gr = c.createRadialGradient(0, 0, 0, 0, 0, f.s); gr.addColorStop(0, rgb(fc, f.a)); gr.addColorStop(1, rgb(fc, 0)); c.fillStyle = gr; c.fillRect(-f.s, -f.s, f.s * 2, f.s * 2); c.restore(); }
    };


    var lightsA = [], boatsA = [];
    X.bush = function(c, x, y, sz, col){
      for (var k = 0; k < 4; k++){ c.fillStyle = rgb(mul(col, 0.7 + 0.2 * k / 3)); c.beginPath(); c.ellipse(x + (k - 1.5) * sz * 0.35, y - sz * (0.25 + 0.1 * (k % 2)), sz * 0.5, sz * 0.38, 0, 0, 7); c.fill(); }
      c.fillStyle = rgb(mix(col, [255, 255, 220], 0.2), 0.7); c.beginPath(); c.ellipse(x - sz * 0.1, y - sz * 0.5, sz * 0.3, sz * 0.2, 0, 0, 7); c.fill();
    };
    X.sea = function(c, y0, y1){
      var g = P.g, nt = P.n, i, u, r = R(181);
      var top = mix(mix(P.sky[2], P.haze, 0.35), [20, 40, 80], 0.5 * nt), bot = mix(tn([22, 104, 134], 0.1 + g * 0.2), [10, 20, 50], 0.6 * nt);
      bot = mix(bot, P.grey, g * 0.4);
      var gr = c.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, rgb(top)); gr.addColorStop(1, rgb(bot)); c.fillStyle = gr; c.fillRect(0, y0, W, y1 - y0);
      for (i = 0; i < 220; i++){ u = Math.pow(r(), 1.4); var y = y0 + u * (y1 - y0), x = r() * W, l = (8 + 60 * u) * K * (0.5 + r()); c.strokeStyle = rgb(mix(top, [255, 255, 255], 0.35), 0.1 + 0.18 * u); c.lineWidth = (0.6 + 1.4 * u) * K; c.beginPath(); c.moveTo(x, y); c.lineTo(x + l, y); c.stroke(); }
      for (i = 0; i < 26; i++){ u = r(); glints.push([r() * W, y0 + (0.05 + 0.9 * u) * (y1 - y0), (10 + 50 * u) * K, r() * 6]); }
    };
    // ---------- WODOSPAD W SKALNEJ SZCZELINIE ----------
    X.wodospadR = function(){
      ridC = mk(W, HZ + 2); var c = G(ridC), g = P.g, win = P.sea === "winter", li, x;
      for (li = 0; li < 2; li++){
        c.fillStyle = rgb(tn(win ? [170, 178, 190] : [112, 130, 116], 0.4 + li * 0.12 + g * 0.2)); c.beginPath(); c.moveTo(0, HZ + 2);
        for (x = 0; x <= W; x += 6) c.lineTo(x, HZ - (28 - li * 10) * K * (0.5 + 0.5 * Math.sin(x * 0.006 + li * 2) * Math.sin(x * 0.017 + li)) - 8 * K);
        c.lineTo(W, HZ + 2); c.fill();
      }
      var hg = c.createLinearGradient(0, 0, 0, HZ); hg.addColorStop(0, rgb(P.haze, 0)); hg.addColorStop(1, rgb(P.haze, 0.55)); c.fillStyle = hg; c.fillRect(0, 0, W, HZ + 2);
    };
    X.wodospadF = function(){
      fgC = mk(W, H); var c = G(fgC), r = R(172), g = P.g, sea = P.sea, win = sea === "winter", i, x, y; near = [];
      var cx = W * 0.5, lip = H * 0.2, pool = H * 0.8, fw = W * 0.07;
      var rock = tn(win ? [150, 156, 168] : [140, 118, 96], 0.06 + g * 0.15);
      var top = function(x){ return H * 0.16 + Math.sin(x * 0.012) * 6 * K + Math.sin(x * 0.04) * 3 * K; };
      c.beginPath(); c.moveTo(0, H); for (x = 0; x <= W; x += 6) c.lineTo(x, top(x)); c.lineTo(W, H); c.closePath();
      var bg = c.createLinearGradient(0, H * 0.15, 0, H); bg.addColorStop(0, rgb(mul(rock, 0.85))); bg.addColorStop(1, rgb(mul(rock, 0.45))); c.fillStyle = bg; c.fill();
      c.save(); c.clip();
      for (i = 0; i < 60; i++){ y = H * 0.17 + r() * H * 0.75; c.strokeStyle = rgb(mul(rock, 0.45), 0.3); c.lineWidth = (1 + r() * 2.2) * K; c.beginPath(); c.moveTo(0, y); for (x = 0; x <= W; x += 30) c.lineTo(x, y + (r() - 0.5) * 5 * K); c.stroke(); }
      for (i = 0; i < 80; i++){ c.fillStyle = rgb(win ? [236, 240, 246] : (sea === "autumn" ? [190, 140, 50] : [70, 120, 60]), 0.35); c.beginPath(); c.ellipse(r() * W, H * 0.2 + r() * H * 0.6, (6 + r() * 20) * K, (2 + r() * 4) * K, 0, 0, 7); c.fill(); }
      c.restore();
      for (x = 0; x < W; x += 26 * K){ if (Math.abs(x - cx) < fw * 1.3) continue; drawTree(c, x + r() * 18 * K, top(x) + 4 * K, (0.8 + r() * 0.6) * K, { k: r() < 0.5, c: r(), c2: r(), c3: r(), hz: 0.3 }); }
      var wl = function(y){ return fw * (0.8 + 0.5 * (y - lip) / (pool - lip)); };
      c.beginPath(); c.moveTo(cx - fw * 0.8, lip); c.lineTo(cx + fw * 0.8, lip); c.lineTo(cx + wl(pool), pool); c.lineTo(cx - wl(pool), pool); c.closePath();
      var wc = win ? [214, 232, 248] : [238, 247, 253], wg = c.createLinearGradient(0, lip, 0, pool); wg.addColorStop(0, rgb(tn(wc, 0.05 + g * 0.1))); wg.addColorStop(1, rgb(mix(tn(wc, 0.05), [150, 190, 210], 0.35))); c.fillStyle = wg; c.fill();
      for (i = 0; i < 30; i++){ var sx = cx + (r() - 0.5) * fw * 1.5, ln = (40 + r() * 140) * K, sy = lip + r() * (pool - lip - ln); c.strokeStyle = rgb([255, 255, 255], 0.28); c.lineWidth = (1 + r() * 2) * K; c.beginPath(); c.moveTo(sx, sy); c.lineTo(sx + (sx - cx) * 0.05, sy + ln); c.stroke(); }
      if (win) for (x = cx - fw * 0.8; x < cx + fw * 0.8; x += 5 * K){ var il = (8 + r() * 40) * K; c.fillStyle = rgb([226, 240, 250], 0.95); c.beginPath(); c.moveTo(x, lip); c.lineTo(x + 4 * K, lip); c.lineTo(x + 2 * K, lip + il); c.fill(); }
      var pg = c.createLinearGradient(0, pool, 0, H); pg.addColorStop(0, rgb(mix(tn([70, 150, 160], 0.1 + g * 0.2), P.sky[2], 0.2))); pg.addColorStop(1, rgb(tn(win ? [60, 100, 120] : [26, 86, 100], 0.1)));
      c.fillStyle = pg; c.fillRect(0, pool, W, H - pool);
      for (i = 0; i < 70; i++){ var py = pool + Math.pow(r(), 1.3) * (H - pool), pxx = r() * W; c.strokeStyle = rgb([255, 255, 255], 0.14 + 0.14 * (py - pool) / (H - pool)); c.lineWidth = (0.8 + (py - pool) / (H - pool) * 1.4) * K; c.beginPath(); c.moveTo(pxx, py); c.lineTo(pxx + (10 + r() * 50) * K, py); c.stroke(); }
      var side = function(sg){
        var edge = function(y){ return W * 0.27 * (1 - Math.pow(y / H, 1.1) * 0.45) + Math.sin(y * 0.03 + sg) * 10 * K + Math.sin(y * 0.09) * 4 * K; }, x0 = sg < 0 ? 0 : W;
        c.beginPath(); c.moveTo(x0, -4); for (y = 0; y <= H; y += 6) c.lineTo(sg < 0 ? edge(y) : W - edge(y), y); c.lineTo(x0, H + 4); c.closePath();
        var sg2 = c.createLinearGradient(x0, 0, sg < 0 ? W * 0.3 : W * 0.7, 0); sg2.addColorStop(0, rgb(mul(rock, 0.4))); sg2.addColorStop(1, rgb(mul(rock, sg * P.ld < 0 ? 1.15 : 0.8))); c.fillStyle = sg2; c.fill();
        c.save(); c.clip();
        for (i = 0; i < 46; i++){ y = r() * H; c.strokeStyle = rgb(mul(rock, 0.4), 0.35); c.lineWidth = (1.2 + r() * 2.5) * K; c.beginPath(); c.moveTo(x0, y); c.lineTo(sg < 0 ? W * 0.3 : W * 0.7, y + (r() - 0.5) * 12 * K); c.stroke(); }
        for (i = 0; i < 50; i++){ c.fillStyle = rgb(mul(rock, 1.2), 0.15); c.fillRect(sg < 0 ? r() * W * 0.28 : W - r() * W * 0.28, r() * H, (10 + r() * 30) * K, (3 + r() * 6) * K); }
        c.restore();
        for (i = 0; i < 40; i++){ y = H * (0.08 + r() * 0.85); var bx = sg < 0 ? edge(y) - r() * 50 * K : W - edge(y) + r() * 50 * K; X.bush(c, bx, y, (10 + r() * 18) * K, tn(win ? [226, 234, 240] : (sea === "autumn" ? [[200, 90, 30], [226, 160, 40], [150, 120, 40]][(r() * 3) | 0] : [[60, 120, 56], [86, 144, 60], [44, 96, 56]][(r() * 3) | 0]), 0.06 + g * 0.1)); }
        for (i = 0; i < 4; i++) drawTree(c, sg < 0 ? r() * W * 0.2 : W - r() * W * 0.2, H * (0.04 + r() * 0.4) + 40 * K, (1.1 + r() * 0.5) * K, { k: r() < 0.6, c: r(), c2: r(), c3: r(), hz: 0.05 });
      };
      side(-1); side(1);
      for (i = 0; i < 16; i++){ var bx2 = W * 0.18 + r() * W * 0.64, by2 = pool + 10 * K + r() * (H - pool - 10 * K), br = (10 + r() * 34) * K * (0.6 + (by2 - pool) / (H - pool));
        c.fillStyle = rgb(mul(rock, 0.55)); c.beginPath(); c.ellipse(bx2, by2, br, br * 0.55, 0, 0, 7); c.fill(); c.fillStyle = rgb(mul(rock, 0.95), 0.8); c.beginPath(); c.ellipse(bx2 - br * 0.2, by2 - br * 0.18, br * 0.7, br * 0.28, 0, 0, 7); c.fill();
        c.fillStyle = rgb([255, 255, 255], 0.5); c.beginPath(); c.ellipse(bx2, by2 + br * 0.45, br * 1.1, br * 0.14, 0, 0, 7); c.fill(); }
    };
    X.wodospadFx = function(c, t, dt, wind){
      var cx = W * 0.5, lip = H * 0.2, pool = H * 0.8, fw = W * 0.07, win = P.sea === "winter", i, k;
      if (!win){ c.lineWidth = 1.4 * K; for (i = 0; i < 34; i++){ var u = (i * 0.6180339) % 1, off = (t * (120 + (i % 5) * 30) + i * 53) % (pool - lip), px = cx + (u - 0.5) * fw * 1.5 * (1 + 0.6 * off / (pool - lip)); c.strokeStyle = rgb([255, 255, 255], 0.38); c.beginPath(); c.moveTo(px, lip + off); c.lineTo(px, lip + off + (16 + (i % 4) * 8) * K); c.stroke(); } }
      for (i = 0; i < 7; i++){ var a = (win ? 0.07 : 0.2) + 0.1 * Math.sin(t * 0.8 + i), gx = cx + (i - 3) * fw * 0.45, gy = pool - 2 * K - ((t * 14 + i * 20) % 70) * K, rr = (44 + (i % 3) * 22) * K;
        var gr = c.createRadialGradient(gx, gy, 0, gx, gy, rr); gr.addColorStop(0, rgb([255, 255, 255], a)); gr.addColorStop(1, rgb([255, 255, 255], 0)); c.fillStyle = gr; c.fillRect(gx - rr, gy - rr, rr * 2, rr * 2); }
      for (k = 0; k < 3; k++){ var rr2 = ((t * 30 + k * 40) % 120) * K; c.strokeStyle = rgb([255, 255, 255], 0.45 * (1 - rr2 / (120 * K))); c.lineWidth = 1.6 * K; c.beginPath(); c.ellipse(cx, pool + 10 * K, rr2 * 1.4, rr2 * 0.3, 0, 0, 7); c.stroke(); }
    };
    // ---------- GRECJA: RUINY ŚWIĄTYNI NAD MORZEM ----------
    X.grecjaR = function(){
      ridC = mk(W, HZ + 2); var c = G(ridC), g = P.g, r = R(183), li, i;
      for (li = 0; li < 2; li++) for (i = 0; i < 3; i++){
        var ix = (0.06 + i * 0.3 + r() * 0.12) * W, iw = (90 + r() * 180) * K * (1 - li * 0.25), ih = (7 + r() * 20) * K * (1 + li * 0.4);
        c.fillStyle = rgb(mix(tn([118, 136, 170], 0.45 + g * 0.2), P.haze, 0.2 + li * 0.15)); c.beginPath(); c.moveTo(ix - iw, HZ + 2); c.quadraticCurveTo(ix - iw * 0.4, HZ - ih, ix, HZ - ih * 0.9); c.quadraticCurveTo(ix + iw * 0.5, HZ - ih * 1.1, ix + iw, HZ + 2); c.fill();
      }
      var hg = c.createLinearGradient(0, HZ - 30 * K, 0, HZ); hg.addColorStop(0, rgb(P.haze, 0)); hg.addColorStop(1, rgb(P.haze, 0.5)); c.fillStyle = hg; c.fillRect(0, HZ - 30 * K, W, 32 * K);
    };
    X.grecjaF = function(){
      fgC = mk(W, H); var c = G(fgC), r = R(184), g = P.g, sea = P.sea, win = sea === "winter", i, x, y; near = []; glints = [];
      X.sea(c, HZ, H);
      var px0 = W * 0.4, plY = H * 0.57;
      var lt = function(x){ if (x < W * 0.4) return H * 0.9; if (x < W * 0.52) return H * 0.9 - (x - W * 0.4) / (W * 0.12) * (H * 0.9 - plY) * (0.4 + 0.6 * Math.pow((x - W * 0.4) / (W * 0.12), 0.7)); return plY - (x - W * 0.52) / (W * 0.48) * H * 0.04 + Math.sin(x * 0.03) * 1.5 * K; };
      var stone = tn([212, 192, 160], 0.06 + g * 0.15);
      c.beginPath(); c.moveTo(W * 0.37, H); for (x = W * 0.37; x <= W; x += 5) c.lineTo(x, lt(x)); c.lineTo(W, H); c.closePath();
      var cg = c.createLinearGradient(0, plY, 0, H); cg.addColorStop(0, rgb(mul(stone, 1.0))); cg.addColorStop(1, rgb(mul(stone, 0.5))); c.fillStyle = cg; c.fill();
      c.save(); c.clip();
      for (i = 0; i < 90; i++){ y = plY + r() * (H - plY); c.strokeStyle = rgb(mul(stone, 0.45), 0.28); c.lineWidth = (1 + r() * 2.2) * K; c.beginPath(); c.moveTo(W * 0.38, y); for (x = W * 0.38; x <= W; x += 40) c.lineTo(x, y + (r() - 0.5) * 6 * K); c.stroke(); }
      for (i = 0; i < 40; i++){ c.fillStyle = rgb(mul(stone, 0.4 + r() * 0.2), 0.22); c.beginPath(); c.ellipse(W * 0.4 + r() * W * 0.6, plY + 20 * K + r() * (H - plY - 20 * K), (20 + r() * 80) * K, (4 + r() * 10) * K, 0, 0, 7); c.fill(); }
      c.restore();
      var gcol = win ? [112, 146, 84] : (sea === "autumn" ? [160, 136, 80] : (sea === "spring" ? [122, 164, 70] : [182, 156, 84]));
      for (i = 0; i < 26; i++){ x = W * 0.42 + r() * W * 0.55; y = lt(x) + (14 + r() * (H - plY) * 0.7) * K; if (x < W * 0.5 && y < lt(x) + 20 * K) continue; X.bush(c, x, y, (10 + r() * 18) * K, tn(win ? [110, 140, 90] : [[100, 120, 70], [128, 130, 80], [90, 110, 64]][(r() * 3) | 0], 0.1 + g * 0.1)); }
      c.fillStyle = rgb(tn(gcol, 0.06 + g * 0.18)); c.beginPath(); c.moveTo(W * 0.4, lt(W * 0.4)); for (x = W * 0.4; x <= W; x += 5) c.lineTo(x, lt(x)); for (x = W; x >= W * 0.4; x -= 5) c.lineTo(x, lt(x) + 12 * K * (x > W * 0.52 ? 1 : (x - W * 0.4) / (W * 0.12))); c.closePath(); c.fill();
      for (i = 0; i < 14; i++){ var fx = W * 0.4 + r() * W * 0.13; c.fillStyle = rgb([255, 255, 255], 0.55); c.beginPath(); c.ellipse(fx, H * 0.9 + r() * 6 * K, (14 + r() * 26) * K, 3 * K, 0, 0, 7); c.fill(); }
      var tx0 = W * 0.56, sp = W * 0.045, colH = 140 * K, d0 = 22 * K, d1 = 17 * K, by = lt(tx0 + 3.5 * sp) - 2 * K;
      var mar = mix(tn([234, 222, 198], 0.05 + g * 0.12), [255, 200, 150], 0.3 * P.q[1]);
      for (i = 0; i < 3; i++){ c.fillStyle = rgb(mul(mar, 0.8 + 0.07 * i)); c.fillRect(tx0 - (14 - i * 4) * K, by - i * 5 * K - 5 * K, sp * 7 + d0 + (28 - i * 8) * K, 5 * K); }
      var yb = by - 15 * K, frac = [1, 1, 0.55, 1, 0.3, 1, 1, 0.72], beam = [1, 1, 1, 0, 0, 0, 1, 0];
      for (i = 0; i < 8; i++){
        var cxx = tx0 + i * sp + d0 / 2, h = colH * frac[i], g2 = c.createLinearGradient(cxx - d0 / 2, 0, cxx + d0 / 2, 0);
        g2.addColorStop(0, rgb(mul(mar, P.ld > 0 ? 0.62 : 1.0))); g2.addColorStop(1, rgb(mul(mar, P.ld > 0 ? 1.0 : 0.62)));
        c.fillStyle = g2; c.beginPath(); c.moveTo(cxx - d0 / 2, yb); c.lineTo(cxx - d1 / 2, yb - h);
        if (frac[i] < 1){ c.lineTo(cxx - d1 / 4, yb - h - 4 * K); c.lineTo(cxx, yb - h + 3 * K); c.lineTo(cxx + d1 / 3, yb - h - 5 * K); }
        c.lineTo(cxx + d1 / 2, yb - h); c.lineTo(cxx + d0 / 2, yb); c.closePath(); c.fill();
        c.strokeStyle = rgb(mul(mar, 0.5), 0.25); c.lineWidth = K; for (var f = -2; f <= 2; f++){ c.beginPath(); c.moveTo(cxx + f * d0 * 0.17, yb); c.lineTo(cxx + f * d1 * 0.17, yb - h); c.stroke(); }
        if (frac[i] === 1){ c.fillStyle = rgb(mul(mar, 0.9)); c.fillRect(cxx - d1 * 0.75, yb - h - 4 * K, d1 * 1.5, 4 * K); c.beginPath(); c.moveTo(cxx - d1 * 0.5, yb - h); c.lineTo(cxx + d1 * 0.5, yb - h); c.lineTo(cxx + d1 * 0.75, yb - h - 4 * K); c.lineTo(cxx - d1 * 0.75, yb - h - 4 * K); c.fill(); }
      }
      for (i = 0; i < 7; i++) if (beam[i] && beam[i + 1] !== undefined && frac[i] === 1 && frac[i + 1] === 1){
        var bx = tx0 + i * sp + d0 / 2 - 2 * K, bw = sp + 4 * K, bt = yb - colH - 4 * K; c.fillStyle = rgb(mul(mar, 0.95)); c.fillRect(bx, bt - 20 * K, bw, 16 * K); c.fillStyle = rgb(mul(mar, 0.7), 0.7); for (var tr = 0; tr < 5; tr++) c.fillRect(bx + (tr + 0.5) * bw / 5, bt - 18 * K, 2 * K, 11 * K);
        c.fillStyle = rgb(mul(mar, 1.05)); c.fillRect(bx - 3 * K, bt - 25 * K, bw + 6 * K, 5 * K); }
      for (i = 0; i < 5; i++){ var dx = tx0 - 40 * K + r() * sp * 8.5, dr = (6 + r() * 7) * K; c.fillStyle = rgb(mul(mar, 0.85)); c.beginPath(); c.ellipse(dx, by + 2 * K, dr * 1.8, dr * 0.7, 0, 0, 7); c.fill(); c.fillStyle = rgb(mul(mar, 1.05)); c.fillRect(dx - dr * 1.8, by - dr * 0.4, dr * 3.6, dr * 0.9); }
      var oliv = function(ox, oy, s){ c.strokeStyle = rgb(tn([90, 74, 60], 0.08), 1); c.lineWidth = 4 * s; c.lineCap = "round"; c.beginPath(); c.moveTo(ox, oy); c.quadraticCurveTo(ox - 8 * s, oy - 16 * s, ox + 3 * s, oy - 30 * s); c.stroke(); c.beginPath(); c.moveTo(ox - 2 * s, oy - 18 * s); c.lineTo(ox + 14 * s, oy - 34 * s); c.stroke();
        for (var k = 0; k < 9; k++){ c.fillStyle = rgb(tn([126 + r() * 20, 140, 96], 0.1 + g * 0.1), 0.95); c.beginPath(); c.ellipse(ox + (r() - 0.3) * 26 * s, oy - (32 + r() * 14) * s, (10 + r() * 8) * s, (6 + r() * 4) * s, 0, 0, 7); c.fill(); } };
      var cyp = function(ox, oy, s){ c.fillStyle = rgb(tn([34, 64, 44], 0.1 + g * 0.1)); c.beginPath(); c.moveTo(ox, oy - 90 * s); c.quadraticCurveTo(ox + 12 * s, oy - 40 * s, ox + 7 * s, oy); c.lineTo(ox - 7 * s, oy); c.quadraticCurveTo(ox - 12 * s, oy - 40 * s, ox, oy - 90 * s); c.fill(); };
      oliv(W * 0.51, lt(W * 0.51) + 4 * K, 1.1 * K); oliv(W * 0.95, lt(W * 0.95) + 6 * K, 1.3 * K); cyp(W * 0.52, lt(W * 0.52) + 2 * K, 1 * K); cyp(W * 0.545, lt(W * 0.545) + 2 * K, 0.8 * K); cyp(W * 0.985, lt(W * 0.985) + 2 * K, 1.2 * K);
      for (i = 0; i < 300; i++){ x = W * 0.5 + r() * W * 0.5; y = lt(x) + r() * 12 * K; c.strokeStyle = rgb(tn(gcol, 0.1), 0.85); c.lineWidth = K; c.beginPath(); c.moveTo(x, y); c.lineTo(x + (r() - 0.5) * 4 * K, y - (4 + r() * 8) * K); c.stroke(); }
      if (sea === "spring" || sea === "summer") for (i = 0; i < 60; i++){ x = W * 0.5 + r() * W * 0.5; y = lt(x) + r() * 8 * K; c.fillStyle = rgb(r() < 0.6 ? [214, 48, 40] : [248, 214, 60], 0.95); c.beginPath(); c.arc(x, y - 3 * K, 1.4 * K, 0, 7); c.fill(); }
      for (i = 0; i < 7; i++){ var rx = r() * W * 0.28, ry = H * 0.92 + r() * H * 0.1, rr = (24 + r() * 50) * K; c.fillStyle = rgb(mul(stone, 0.55)); c.beginPath(); c.ellipse(rx, ry, rr, rr * 0.5, 0, 0, 7); c.fill(); c.fillStyle = rgb(mul(stone, 0.95), 0.85); c.beginPath(); c.ellipse(rx - rr * 0.15, ry - rr * 0.18, rr * 0.7, rr * 0.28, 0, 0, 7); c.fill(); c.fillStyle = rgb([255, 255, 255], 0.5); c.beginPath(); c.ellipse(rx, ry + rr * 0.4, rr * 1.1, rr * 0.12, 0, 0, 7); c.fill(); }
    };
    X.grecjaFx = function(c, t, dt, wind, D){
      X.tarasyFx(c, t);
      var sx = ((t * 7) % (W * 0.5)) + W * 0.05, sy = HZ + 26 * K, bob = Math.sin(t * 1.1) * 1.2 * K;
      c.fillStyle = rgb(tn([250, 250, 248], 0.1), 0.95); c.beginPath(); c.moveTo(sx, sy - 34 * K + bob); c.lineTo(sx + 16 * K, sy - 4 * K + bob); c.lineTo(sx, sy - 4 * K + bob); c.fill();
      c.fillStyle = rgb(tn([240, 236, 228], 0.1), 0.95); c.beginPath(); c.moveTo(sx - 2 * K, sy - 28 * K + bob); c.lineTo(sx - 12 * K, sy - 4 * K + bob); c.lineTo(sx - 2 * K, sy - 4 * K + bob); c.fill();
      c.fillStyle = rgb(tn([96, 66, 50], 0.1)); c.beginPath(); c.moveTo(sx - 14 * K, sy - 3 * K + bob); c.lineTo(sx + 18 * K, sy - 3 * K + bob); c.lineTo(sx + 12 * K, sy + 2 * K + bob); c.lineTo(sx - 10 * K, sy + 2 * K + bob); c.fill();
    };
    // ---------- AMALFI: WŁOSKIE WYBRZEŻE ----------
    X.amalfiR = function(){
      ridC = mk(W, HZ + 2); var c = G(ridC), g = P.g, r = R(191), li, x;
      for (li = 0; li < 3; li++){
        c.fillStyle = rgb(mix(tn([112 - li * 10, 128 - li * 8, 150], 0.35 + li * 0.1 + g * 0.2), P.haze, 0.2 + li * 0.1)); c.beginPath(); c.moveTo(W * (0.55 + li * 0.1), HZ + 2);
        for (x = W * (0.55 + li * 0.1); x <= W; x += 6) c.lineTo(x, HZ - (46 - li * 12) * K * Math.pow(Math.sin((x - W * (0.55 + li * 0.1)) / (W * (0.45 - li * 0.1)) * 1.4), 0.8) - 4 * K * li);
        c.lineTo(W, HZ + 2); c.fill();
      }
    };
    X.amalfiF = function(){
      fgC = mk(W, H); var c = G(fgC), r = R(192), g = P.g, sea = P.sea, win = sea === "winter", i, x, y; near = []; glints = []; lightsA = []; boatsA = [];
      X.sea(c, HZ, H);
      var sl = function(x){ return H * 0.12 + Math.pow(Math.min(1, x / (W * 0.62)), 1.05) * H * 0.76 + Math.sin(x * 0.03) * 3 * K; };
      var shore = H * 0.87, earth = tn(win ? [150, 150, 140] : [130, 118, 84], 0.08 + g * 0.15);
      c.beginPath(); c.moveTo(0, shore); for (x = 0; x <= W * 0.62; x += 5) c.lineTo(x, sl(x)); c.lineTo(W * 0.64, shore); c.closePath(); c.fillStyle = rgb(earth); c.fill();
      var rc = function(x){ return H * 0.88 - Math.pow(Math.max(0, (x - W * 0.8) / (W * 0.2)), 0.6) * H * 0.42; };
      c.beginPath(); c.moveTo(W * 0.78, shore); for (x = W * 0.78; x <= W; x += 5) c.lineTo(x, rc(x)); c.lineTo(W, shore); c.closePath(); c.fillStyle = rgb(mul(earth, 0.9)); c.fill();
      var pal = [[238, 196, 120], [230, 140, 110], [244, 226, 190], [214, 118, 84], [236, 170, 140], [190, 206, 190], [248, 236, 214], [226, 184, 96]], roofc = [196, 92, 62];
      var house = function(hx, hy, s){
        var w = (16 + r() * 18) * s, h = (12 + r() * 12) * s, col = tn(pal[(r() * pal.length) | 0], 0.05 + g * 0.15);
        c.fillStyle = rgb(col); c.fillRect(hx, hy - h, w, h); c.fillStyle = rgb(mul(col, P.ld > 0 ? 0.8 : 0.9)); c.fillRect(hx + w * 0.7, hy - h, w * 0.3, h);
        c.fillStyle = rgb(tn(roofc, 0.08 + g * 0.1)); c.beginPath(); if (r() < 0.6){ c.moveTo(hx - 2 * s, hy - h); c.lineTo(hx + w * 0.5, hy - h - 6 * s); c.lineTo(hx + w + 2 * s, hy - h); } else { c.rect(hx - 2 * s, hy - h - 2 * s, w + 4 * s, 3 * s); } c.fill();
        for (var k = 0; k < 2; k++){ var wx = hx + w * (0.2 + 0.4 * k), wy = hy - h * 0.7; c.fillStyle = rgb([60, 52, 62], 0.9); c.fillRect(wx, wy, 3 * s, 5 * s); c.fillStyle = rgb(r() < 0.5 ? [70, 120, 100] : [90, 110, 150], 0.9); c.fillRect(wx - 1 * s, wy, 1 * s, 5 * s); c.fillRect(wx + 3 * s, wy, 1 * s, 5 * s); if (r() < 0.5) lightsA.push([wx + 1 * s, wy + 2 * s, s]); }
      };
      for (var row = 0; row < 40; row++){ var ry = H * 0.14 + row * 15 * K;
        if (ry > shore) break;
        for (x = -10 * K; x < W * 0.64; x += (14 + r() * 16) * K){ if (ry < sl(x) + 3 * K || ry > shore - 2 * K || ry > shore - 4 * K + (x > W * 0.6 ? -40 : 0)) continue;
          var q = r(); if (q < 0.25) X.bush(c, x + 8 * K, ry, (14 + r() * 12) * K, tn(q < 0.1 ? [226, 80, 130] : [[60, 120, 56], [86, 140, 62], [210, 170, 60]][(r() * 3) | 0], 0.06 + g * 0.1)); else if (q < 0.32){ c.fillStyle = rgb(tn([32, 62, 42], 0.1 + g * 0.1)); c.beginPath(); c.moveTo(x, ry); c.quadraticCurveTo(x + 4 * K, ry - 20 * K, x + 3 * K, ry - 44 * K); c.quadraticCurveTo(x + 10 * K, ry - 20 * K, x + 8 * K, ry); c.fill(); } else house(x, ry, (0.85 + 0.5 * ry / H) * K); }
      }
      var chx = W * 0.33, chy = H * 0.6, cw = 56 * K;
      c.fillStyle = rgb(tn([244, 232, 204], 0.06 + g * 0.12)); c.fillRect(chx, chy - 40 * K, cw, 40 * K);
      for (i = 0; i < 12; i++){ c.fillStyle = rgb(i % 2 ? tn([232, 192, 70], 0.06) : tn([70, 150, 110], 0.06)); c.beginPath(); c.ellipse(chx + cw / 2, chy - 40 * K, cw * 0.4, 26 * K, 0, Math.PI + i * Math.PI / 12, Math.PI + (i + 1) * Math.PI / 12); c.lineTo(chx + cw / 2, chy - 40 * K); c.fill(); }
      var twx = chx + cw + 6 * K; c.fillStyle = rgb(tn([238, 214, 170], 0.06 + g * 0.12)); c.fillRect(twx, chy - 90 * K, 15 * K, 90 * K); c.fillStyle = rgb([50, 44, 50], 0.9); c.beginPath(); c.arc(twx + 7.5 * K, chy - 74 * K, 3.5 * K, Math.PI, 0); c.rect(twx + 4 * K, chy - 74 * K, 7 * K, 10 * K); c.fill();
      c.fillStyle = rgb(tn([196, 92, 62], 0.08)); c.beginPath(); c.moveTo(twx - 2 * K, chy - 90 * K); c.lineTo(twx + 7.5 * K, chy - 112 * K); c.lineTo(twx + 17 * K, chy - 90 * K); c.fill();
      for (i = 0; i < 8; i++){ x = W * 0.8 + r() * W * 0.2; X.bush(c, x, rc(x) + 6 * K, (14 + r() * 10) * K, tn([[60, 120, 56], [44, 96, 56]][i % 2], 0.08)); }
      c.fillStyle = rgb(tn([222, 204, 160], 0.06 + g * 0.1)); c.fillRect(W * 0.9, rc(W * 0.9) - 54 * K, 24 * K, 60 * K); for (i = 0; i < 4; i++) c.fillRect(W * 0.9 + i * 7 * K, rc(W * 0.9) - 60 * K, 4 * K, 7 * K);
      c.fillStyle = rgb(tn([194, 174, 140], 0.08 + g * 0.1)); c.fillRect(0, shore - 4 * K, W * 0.64, 12 * K); c.fillStyle = rgb([255, 255, 255], 0.45); c.fillRect(0, shore + 8 * K, W * 0.64, 2 * K);
      for (i = 0; i < 4; i++){ boatsA.push({ x: W * (0.1 + i * 0.12), y: H * 0.93 + (i % 2) * 6 * K, c: [[238, 238, 236], [60, 110, 170], [200, 60, 50], [240, 190, 60]][i], ph: i * 1.3 }); }
      for (i = 0; i < 6; i++){ var rx = W * 0.6 + r() * W * 0.38, ry = H * 0.95 + r() * H * 0.08, rr = (20 + r() * 40) * K; c.fillStyle = rgb(tn([150, 140, 126], 0.1)); c.beginPath(); c.ellipse(rx, ry, rr, rr * 0.45, 0, 0, 7); c.fill(); c.fillStyle = rgb([255, 255, 255], 0.45); c.beginPath(); c.ellipse(rx, ry + rr * 0.35, rr * 1.1, rr * 0.1, 0, 0, 7); c.fill(); }
    };
    X.amalfiFx = function(c, t, dt, wind, D){
      X.tarasyFx(c, t); var i, k, nt = P.q[0];
      for (i = 0; i < boatsA.length; i++){ var b = boatsA[i], by = b.y + Math.sin(t * 0.9 + b.ph) * 1.6 * K, bs = 1.4 * K; c.fillStyle = rgb(tn(b.c, 0.1)); c.beginPath(); c.moveTo(b.x - 14 * bs, by); c.lineTo(b.x + 14 * bs, by); c.lineTo(b.x + 9 * bs, by + 6 * bs); c.lineTo(b.x - 9 * bs, by + 6 * bs); c.fill(); c.fillStyle = rgb([255, 255, 255], 0.5); c.fillRect(b.x - 12 * bs, by + 5 * bs, 24 * bs, 1.2 * bs); }
      var mx = W * 0.95 - ((t * 14) % (W * 0.6)), my = H * 0.72 + Math.sin(t * 0.2) * 4 * K;
      c.fillStyle = rgb(tn([245, 245, 245], 0.1)); c.beginPath(); c.moveTo(mx - 16 * K, my); c.lineTo(mx + 16 * K, my); c.lineTo(mx + 10 * K, my + 6 * K); c.lineTo(mx - 12 * K, my + 6 * K); c.fill(); c.fillStyle = rgb(tn([60, 110, 170], 0.1)); c.fillRect(mx - 4 * K, my - 6 * K, 9 * K, 6 * K);
      for (k = 0; k < 2; k++){ c.strokeStyle = rgb([255, 255, 255], 0.5 - k * 0.2); c.lineWidth = 2 * K; c.beginPath(); c.moveTo(mx + 14 * K, my + 5 * K); c.lineTo(mx + (60 + k * 40) * K, my + (5 + k * 4) * K - k * 3 * K); c.stroke(); }
      if (nt > 0.2) for (i = 0; i < lightsA.length; i++){ var l = lightsA[i], a = nt * (0.55 + 0.45 * Math.sin(t * 0.7 + i * 1.9)); c.fillStyle = rgb([255, 214, 120], a); c.fillRect(l[0], l[1], 3 * l[2], 5 * l[2]); }
    };
    // ---------- RZYM: AKWEDUKT I PINIE ----------
    X.rzymR = function(){
      ridC = mk(W, HZ + 2); var c = G(ridC), g = P.g, win = P.sea === "winter", r = R(193), li, x;
      for (li = 0; li < 3; li++){
        c.fillStyle = rgb(mix(tn(win ? [190, 196, 204] : [[146, 156, 140], [128, 142, 112], [108, 126, 88]][li], 0.4 - li * 0.08 + g * 0.2), P.haze, 0.3 - li * 0.08)); c.beginPath(); c.moveTo(0, HZ + 2);
        for (x = 0; x <= W; x += 5) c.lineTo(x, HZ - (30 - li * 8) * K * (0.5 + 0.5 * Math.sin(x * (0.004 + li * 0.002) + li * 2.6)) - 4 * K * li); c.lineTo(W, HZ + 2); c.fill();
        for (x = 0; x < W; x += (30 + r() * 60) * K){ if (r() < 0.6) continue; var th = (16 + r() * 14) * K; c.fillStyle = rgb(tn([44, 66, 46], 0.3 + g * 0.2)); c.beginPath(); c.ellipse(x, HZ - (30 - li * 8) * K * 0.5 - th, 9 * K, 3.5 * K, 0, 0, 7); c.fill(); c.fillRect(x - K, HZ - (30 - li * 8) * K * 0.5 - th, 2 * K, th); }
      }
    };
    X.rzymF = function(){
      fgC = mk(W, H); var c = G(fgC), r = R(194), g = P.g, sea = P.sea, win = sea === "winter", i, x, y; near = [];
      var gcol = win ? [150, 170, 120] : (sea === "autumn" ? [170, 140, 80] : (sea === "spring" ? [130, 170, 80] : [186, 160, 88]));
      c.fillStyle = rgb(mix(tn(gcol, 0.3 + g * 0.2), P.haze, 0.35)); c.fillRect(0, HZ, W, H - HZ);
      var h1 = function(x){ return H * 0.56 + Math.sin(x * 0.004 + 1) * 10 * K + Math.sin(x * 0.011) * 4 * K; };
      c.beginPath(); c.moveTo(0, H); for (x = 0; x <= W; x += 6) c.lineTo(x, h1(x)); c.lineTo(W, H); c.closePath(); c.fillStyle = rgb(mix(tn(gcol, 0.2 + g * 0.2), P.haze, 0.2)); c.fill();
      var aw = Math.ceil(W * 0.88), ah = Math.ceil(H * 0.52), spr = mk(aw, ah), sc = G(spr), pw = 20 * K, spn = 48 * K, pitch = pw + spn, ph = 96 * K, yt = ah - ph - 40 * K, n = Math.floor(aw / pitch);
      var tuf = tn(win ? [196, 186, 172] : [200, 160, 116], 0.06 + g * 0.15); tuf = mix(tuf, [255, 190, 130], 0.25 * P.q[1]);
      sc.fillStyle = rgb(tuf); sc.fillRect(0, yt, aw, ah - yt);
      for (y = yt; y < ah; y += 7 * K){ sc.strokeStyle = rgb(mul(tuf, 0.6), 0.22); sc.lineWidth = K; sc.beginPath(); sc.moveTo(0, y); sc.lineTo(aw, y); sc.stroke(); }
      for (i = 0; i < 500; i++){ sc.fillStyle = rgb(mul(tuf, 0.6 + r() * 0.5), 0.35); sc.fillRect(r() * aw, yt + r() * (ah - yt), (3 + r() * 8) * K, (2 + r() * 3) * K); }
      sc.globalCompositeOperation = "destination-out"; sc.fillStyle = "#000";
      for (i = 0; i < n; i++){ var ax = i * pitch + pw / 2; sc.beginPath(); sc.moveTo(ax, ah + 2); sc.lineTo(ax, ah - ph + spn / 2); sc.arc(ax + spn / 2, ah - ph + spn / 2, spn / 2, Math.PI, 0); sc.lineTo(ax + spn, ah + 2); sc.closePath(); sc.fill(); }
      sc.beginPath(); sc.moveTo(aw * 0.66, yt - 2); for (x = aw * 0.66; x <= aw; x += 8 * K) sc.lineTo(x, yt + (x - aw * 0.66) / (aw * 0.34) * (ah - yt) * 0.6 + (r() - 0.5) * 12 * K); sc.lineTo(aw + 2, yt - 2); sc.closePath(); sc.fill();
      sc.beginPath(); sc.moveTo(-2, yt - 2); for (y = yt; y <= ah; y += 8 * K) sc.lineTo((r() * 18) * K * (y - yt) / (ah - yt), y); sc.lineTo(-2, ah + 2); sc.closePath(); sc.fill();
      sc.globalCompositeOperation = "source-over";
      for (i = 0; i < 40; i++){ sc.fillStyle = rgb(tn(win ? [236, 240, 244] : (sea === "autumn" ? [190, 120, 40] : [70, 120, 56]), 0.08), 0.85); sc.beginPath(); sc.ellipse(r() * aw * 0.7, yt + (r() * 0.3) * (ah - yt) - 2 * K, (6 + r() * 14) * K, (3 + r() * 5) * K, 0, 0, 7); sc.fill(); }
      c.drawImage(spr, W * 0.06, H * 0.72 - ah, spr.__w, spr.__h);
      var gn = c.createLinearGradient(0, H * 0.7, 0, H); gn.addColorStop(0, rgb(mix(tn(gcol, 0.1 + g * 0.18), P.haze, 0.1))); gn.addColorStop(1, rgb(tn(mul(gcol, 0.85), 0.06 + g * 0.15)));
      var h2 = function(x){ return H * 0.74 + Math.sin(x * 0.006 + 2) * 12 * K + Math.sin(x * 0.019) * 3 * K; };
      c.beginPath(); c.moveTo(0, H); for (x = 0; x <= W; x += 6) c.lineTo(x, h2(x)); c.lineTo(W, H); c.closePath(); c.fillStyle = gn; c.fill();
      c.fillStyle = rgb(tn(win ? [226, 226, 220] : [206, 186, 150], 0.06 + g * 0.12)); c.beginPath(); c.moveTo(W * 0.46, h2(W * 0.46)); c.bezierCurveTo(W * 0.44, H * 0.82, W * 0.58, H * 0.88, W * 0.5, H * 0.95); c.lineTo(W * 0.64, H); c.lineTo(W * 0.36, H); c.bezierCurveTo(W * 0.48, H * 0.9, W * 0.4, H * 0.82, W * 0.48, h2(W * 0.48)); c.closePath(); c.fill();
      for (i = 0; i < 360; i++){ x = r() * W; y = h2(x) + r() * (H - h2(x)); c.strokeStyle = rgb(tn(gcol, 0.1), 0.85); c.lineWidth = K; c.beginPath(); c.moveTo(x, y); c.lineTo(x + (r() - 0.5) * 4 * K, y - (4 + r() * 9) * K * (0.6 + y / H)); c.stroke(); }
      if (sea === "spring" || sea === "summer") for (i = 0; i < 110; i++){ x = r() * W; y = h2(x) + 4 * K + r() * (H - h2(x)); if (Math.abs(x - W * 0.5) < W * 0.08 && y > H * 0.8) continue; c.fillStyle = rgb(r() < 0.7 ? [210, 40, 36] : [250, 216, 70], 0.95); c.beginPath(); c.arc(x, y, (1.2 + 1.6 * y / H) * K, 0, 7); c.fill(); }
      var pine = function(px, py, s, hgt){ c.strokeStyle = rgb(tn([84, 60, 48], 0.1), 1); c.lineWidth = 5 * s; c.lineCap = "round"; c.beginPath(); c.moveTo(px, py); c.quadraticCurveTo(px + 6 * s, py - hgt * 0.5, px - 2 * s, py - hgt); c.stroke();
        for (var k = 0; k < 9; k++){ var kx = px - 2 * s + (k - 4) * 14 * s + (r() - 0.5) * 6 * s, ky = py - hgt - Math.abs(k - 4) * 2.5 * s + (r() - 0.5) * 6 * s; c.fillStyle = rgb(tn([48, 78, 48], 0.1 + g * 0.1), 0.98); c.beginPath(); c.ellipse(kx, ky, 18 * s, 8 * s, 0, 0, 7); c.fill(); c.fillStyle = rgb(tn([84, 118, 64], 0.1), 0.6); c.beginPath(); c.ellipse(kx, ky - 3 * s, 12 * s, 4 * s, 0, 0, 7); c.fill(); } };
      pine(W * 0.09, H * 1.02, 1.6 * K, H * 0.62); pine(W * 0.9, H * 0.86, 1.0 * K, H * 0.34);
      var cyp = function(ox, oy, s){ c.fillStyle = rgb(tn([34, 64, 44], 0.1 + g * 0.1)); c.beginPath(); c.moveTo(ox, oy - 90 * s); c.quadraticCurveTo(ox + 12 * s, oy - 40 * s, ox + 7 * s, oy); c.lineTo(ox - 7 * s, oy); c.quadraticCurveTo(ox - 12 * s, oy - 40 * s, ox, oy - 90 * s); c.fill(); };
      for (i = 0; i < 5; i++) cyp(W * (0.62 + i * 0.045), h2(W * (0.62 + i * 0.045)) + 4 * K, (0.7 + 0.1 * i) * K);
      for (i = 0; i < 6; i++){ var rx = W * 0.2 + r() * W * 0.3, ry = H * 0.88 + r() * H * 0.1, rr = (10 + r() * 22) * K; c.fillStyle = rgb(mul(tuf, 0.6)); c.beginPath(); c.ellipse(rx, ry, rr, rr * 0.5, 0, 0, 7); c.fill(); c.fillStyle = rgb(mul(tuf, 1.0), 0.85); c.beginPath(); c.ellipse(rx - rr * 0.2, ry - rr * 0.2, rr * 0.7, rr * 0.28, 0, 0, 7); c.fill(); }
    };
    X.rzymFx = function(c, t, dt, wind, D){ X.lawendaFx(c, t, dt, wind); };

    function mist(c, off, y, h){ for (var x = -((off % 760) + 760) % 760; x < W; x += 760) c.drawImage(mistSpr, x, y, 760, h); }
    function frame(ctx, t, dt, wind, D){
      var g = P.g, i, y, dy, p, WH = WB - HZ;
      // niebo, chmury, góry, mgła
      a.drawImage(skyC, 0, 0, W, HZ + 2);
      for (i = 0; i < clouds.length; i++){ var cl_ = clouds[i]; cl_.x += cl_.v * dt; if (cl_.x > W + 20) cl_.x = -520 * cl_.k; a.globalAlpha = cl_.a; a.drawImage(cl_.s, cl_.x, cl_.y, 520 * cl_.k, 170 * cl_.k); }
      a.globalAlpha = 1;
      if (V === "zorza" && P.q[0] > 0.25 && g < 0.8){
        var ak = cl((P.q[0] - 0.25) / 0.5, 0, 1) * (1 - g / 0.8), bi, ax;
        a.save(); a.globalCompositeOperation = "lighter";
        for (bi = 0; bi < 3; bi++){
          var y0 = HZ * (0.22 + bi * 0.13), ag = a.createLinearGradient(0, y0 - HZ * 0.2, 0, y0 + HZ * 0.34), hue = bi === 1 ? [110, 60, 200] : [60, 230, 150];
          ag.addColorStop(0, rgb(hue, 0)); ag.addColorStop(0.35, rgb(hue, 0.42 * ak)); ag.addColorStop(0.7, rgb([40, 200, 170], 0.18 * ak)); ag.addColorStop(1, rgb(hue, 0));
          a.fillStyle = ag; a.beginPath();
          for (ax = 0; ax <= W; ax += 12){ a.lineTo(ax, y0 + Math.sin(ax * 0.006 + t * 0.35 + bi * 2) * HZ * 0.09 + Math.sin(ax * 0.017 - t * 0.5) * HZ * 0.03 - HZ * 0.2); }
          for (ax = W; ax >= 0; ax -= 12){ a.lineTo(ax, y0 + HZ * 0.3 + Math.sin(ax * 0.009 - t * 0.4 + bi) * HZ * 0.07 + Math.sin(ax * 0.03 + t * 0.9) * HZ * 0.03); }
          a.closePath(); a.fill();
        }
        a.restore();
      }
      if (D.p.type === 2 || D.thunder){ a.fillStyle = rgb(mul(P.grey, 0.55), 0.2); a.fillRect(0, 0, W, HZ); }
      // ptaki
      if (birds.length){ a.strokeStyle = rgb(tn([30, 34, 40], 0.3), 0.8); a.lineWidth = 1.1 * K; for (i = 0; i < birds.length; i++){ p = birds[i]; p.x += p.v * dt; if (p.x > W + 20) p.x = -20; var fl = Math.sin(t * 7 + p.ph) * 3 * p.s, by = p.y + Math.sin(t * 0.6 + p.ph) * 4; a.beginPath(); a.moveTo(p.x - 6 * p.s, by - fl); a.quadraticCurveTo(p.x - 2 * p.s, by - 2 * p.s, p.x, by); a.quadraticCurveTo(p.x + 2 * p.s, by - 2 * p.s, p.x + 6 * p.s, by - fl); a.stroke(); } }
      a.drawImage(ridC, 0, 0, W, HZ + 2);
      if (V === "fiord") X.falls(a, t);
      var dr = (t * (5 + g * 4)) % 760, ml = Math.min(0.95, 0.35 + 0.5 * g + (V === "mgly" ? 0.2 : 0)) * (P.fog ? 1 : 0.85);
      a.globalAlpha = ml; mist(a, dr, HZ - 70 * K, 100 * K);
      a.globalAlpha = Math.min(0.7, 0.2 + 0.5 * g); mist(a, t * 9 + 200, HZ - 34 * K, 100 * K); a.globalAlpha = 1;
      ctx.drawImage(A, 0, 0, W, HZ + 2);
      // woda: odbicie z falowaniem, Fresnel (dalej mocniejsze odbicie)
      if (!NW){
      var deep = mul([34, 70, 84], P.LT * (P.n > 0.5 ? 1.25 : 1)); if (P.sea === "autumn") deep = mix(deep, [70, 62, 44], 0.25); if (P.sea === "winter") deep = mix(deep, [90, 110, 124], 0.3);
      if (V === "morze") deep = mul({ summer: [40, 122, 140], spring: [44, 108, 126], autumn: [56, 92, 104], winter: [54, 72, 88] }[P.sea], P.LT * (P.n > 0.5 ? 1.25 : 1));
      ctx.fillStyle = rgb(deep); ctx.fillRect(0, HZ, W, H - HZ);
      var wv = (1 + Math.min(wind, 40) / 20) * (V === "morze" ? 1.7 : 1);
      for (y = HZ; y < WB + 8; y += 2){ dy = y - HZ; var sy = HZ - 1 - dy * 0.78; if (sy < 0) break;
        var off = (Math.sin(dy * 0.42 + t * 1.7) * (1 + dy * 0.035) + Math.sin(dy * 0.13 - t * 0.8) * 2.2 + Math.sin(dy * 0.9 + t * 2.6) * 0.35) * wv;
        ctx.globalAlpha = 0.93 - 0.42 * Math.min(1, dy / WH); ctx.drawImage(A, 0, Math.floor(sy * Q), A.width, 1, off, y, W, 2); }
      ctx.globalAlpha = 1;
      var wg = ctx.createLinearGradient(0, HZ, 0, WB); wg.addColorStop(0, rgb(deep, 0)); wg.addColorStop(1, rgb(deep, 0.6)); ctx.fillStyle = wg; ctx.fillRect(0, HZ, W, H - HZ);
      // smugi wiatru na wodzie
      if (wind > 5){ ctx.fillStyle = rgb(mul(deep, 0.5), Math.min(0.12, wind / 300)); for (i = 0; i < streaks.length; i++){ p = streaks[i]; var sx = ((p.x + t * p.v * (wind / 10)) % (W + 200)) - 100; ctx.beginPath(); ctx.ellipse(sx, p.y, p.l, (1.4 + (p.y - HZ) / WH * 2.2) * K, 0, 0, 7); ctx.fill(); } }
      // połysk fal
      var sh = mix(P.sky[2], [255, 255, 255], 0.55), ar = P.n > 0.5 ? 0.5 : 1;
      for (i = 0; i < shim.length; i++){ var q = shim[i], yy = HZ + 3 + Math.pow(q[1], 1.25) * (WH - 8), xx = (q[0] * W + t * q[2] * 0.4) % W, al = (0.5 + 0.5 * Math.sin(t * 2.1 + i)) * 0.26 * ar * (1 - g * 0.4); ctx.fillStyle = rgb(sh, al); ctx.fillRect(xx, yy, (6 + (yy - HZ) * 0.22) * K, 1.2 * K); }
      if (g < 0.7 && P.sunY < HZ - 6){ var gl = P.n > 0.5 ? [220, 230, 255] : [255, 238, 196];
        for (i = 0; i < glit.length; i++){ var gq = glit[i], gy = HZ + 5 + Math.pow(gq[0], 1.2) * (WH - 14), gd = gy - HZ, gx = P.sunX + Math.sin(t * 1.3 + i * 1.7) * (8 + gd * 0.33) + (gq[1] - 0.5) * (16 + gd * 0.55), ga = (0.35 + 0.65 * Math.abs(Math.sin(t * 2.4 + i * 2.1))) * 0.6 * (1 - g) * (P.n > 0.5 ? 0.7 : 1); ctx.fillStyle = rgb(gl, ga); ctx.fillRect(gx, gy, (8 + gq[2] * 22) * K, 1.5 * K); } }
      if (V === "morze") X.sea(ctx, t, wind);
      // kręgi na wodzie
      var rate = D.p.type === 2 ? 6 + 10 * D.p.i : (D.p.type === 1 ? 4 : 0.5);
      if (Math.random() < rate * dt) ripples.push({ x: W * 0.12 + Math.random() * W * 0.76, y: HZ + 14 + Math.random() * (WH - 30), a: 0 });
      ctx.lineWidth = 1;
      for (i = ripples.length - 1; i >= 0; i--){ p = ripples[i]; p.a += dt; if (p.a > 1.6){ ripples.splice(i, 1); continue; } var rr = p.a * 15 * K, ry = rr * (0.16 + (p.y - HZ) / WH * 0.22); ctx.strokeStyle = "rgba(235,243,250," + ((1 - p.a / 1.6) * 0.5).toFixed(3) + ")"; ctx.beginPath(); ctx.ellipse(p.x, p.y, rr, ry, 0, 0, 7); ctx.stroke(); }
      }
      // brzegi, trzciny, drzewa
      if (V === "wyspy") X.islands(ctx, t, 0);
      ctx.drawImage(fgC, 0, 0, W, H);
      var amp = 0.012 + Math.min(wind, 50) * 0.0016;
      for (i = 0; i < near.length; i++){ p = near[i]; var gust = Math.sin(t * 0.5 + p.x * 0.003) * 0.5 + 0.5, sk = -(Math.sin(t * 1.4 + p.ph) * 0.35 + gust * 0.9) * amp;
        ctx.save(); ctx.translate(p.x, p.y); ctx.transform(1, 0, sk, 1, 0, 0); ctx.drawImage(p.spr, -p.ox, -p.oy, p.spr.__w, p.spr.__h); ctx.restore(); }
      if (X[V + "Fx"]) X[V + "Fx"](ctx, t, dt, wind, D);
      // mgła nad brzegiem
      ctx.globalAlpha = Math.min(0.8, 0.14 + 0.55 * g + (P.fog ? 0.2 : 0)); mist(ctx, t * 7, HZ + 6 * K, 100 * K);
      ctx.globalAlpha = Math.min(0.6, 0.5 * g); mist(ctx, t * 5 + 100, WB - 46 * K, 100 * K);
      ctx.globalAlpha = 1; ctx.drawImage(vign, 0, 0, W, H);
    }
    return { build: build, setFrac: setFrac, frame: frame, ready: function(){ return !!(P && skyC && fgC); } };
  })();

  function isJZ(n){ return n === "jezioro" || n === "zorza" || n === "bor" || n === "mgly" || n === "morze" || n === "kanion" || n === "fiord" || n === "fuji" || n === "tarasy" || n === "lawenda" || n === "wyspy" || n === "inwersja" || n === "wodospad" || n === "grecja" || n === "amalfi" || n === "rzym"; }
  function setScene(s, m){
    if (s) SCN = s; if (m !== undefined) MON = m;
    try { localStorage.setItem("ambScene", SCN); localStorage.setItem("ambMon", MON); } catch (e) {}
    built = null;
  }

  /* ---------- tryb zdjęć: prawdziwe zdjęcie + pogoda, pora dnia, ruchoma woda, kołyszące się drzewa i wszystkie efekty na wierzchu ---------- */
  var PH = { list: null, loading: false, cur: "", img: null, show: null };
  function phSeason(SE){ return SE.sn > 0.45 ? "zima" : (SE.au > 0.4 ? "jesien" : (SE.fl > 0.5 ? "wiosna" : "lato")); }
  function phHas(p, se){ return ("," + (p.season || "any") + ",").indexOf("," + se + ",") >= 0; }
  function phPick(SE){
    var pool = PH.list.filter(function(p){ return MON === "wszystko" || MON === "none" || p.cat === MON; });
    if (!pool.length) pool = PH.list;
    var se = phSeason(SE), ex = pool.filter(function(p){ return phHas(p, se); }), an = pool.filter(function(p){ return phHas(p, "any"); }), m = ex.length ? ex : (an.length ? an : pool);
    return m[Math.floor(Date.now() / 1800000) % m.length];
  }
  function phCheck(){
    if (SCN !== "foto") return;
    if (PH.list === null && !PH.loading){
      PH.loading = true;
      fetch("lesnica-foto/manifest.json?" + Date.now()).then(function(r){ return r.json(); }).then(function(m){ PH.list = Object.keys(m).map(function(k){ var o = m[k]; o.meta = o.meta || {}; return o; }); PH.loading = false; }).catch(function(){ PH.list = []; PH.loading = false; });
    }
    if (!PH.list || !PH.list.length) return;
    var p = phPick(SEA || seasonParams(Date.now()));
    if (p && p.file !== PH.cur){
      PH.cur = p.file; var im = new Image();
      im.onload = function(){ if (PH.cur === p.file){ PH.img = im; PH.show = p; } };
      im.src = "lesnica-foto/" + p.file;
    }
  }
  function drawPhoto(ctx, t, L, c, D, cy){
    var im = PH.img, md = PH.show.meta || {}, iw = im.naturalWidth, ih = im.naturalHeight;
    var s = Math.max(W / iw, H / ih) * 1.03, dw = iw * s, dh = ih * s, fy = md.fy !== undefined ? md.fy : cl((md.hz || 0.35) + 0.22, 0.4, 0.72);
    var dx = (W - dw) / 2, dy = cl(H * 0.5 - fy * dh, H - dh, 0), wd = D.wind || 0, y, u, a, off, i;
    ctx.drawImage(im, dx, dy, dw, dh);
    function strip(y, hgt, o, al){ var sy = (y - dy) / s; if (al < 1) ctx.globalAlpha = al; ctx.drawImage(im, 0, sy, iw, hgt / s + 0.6, dx + o, y, dw, hgt + 0.6); if (al < 1) ctx.globalAlpha = 1; }
    var wt = md.water ? dy + md.water[0] * dh : 1e9;
    if (md.sway){   // drzewa: pasy zdjęcia przesuwane falą, najsilniej przy czubkach
      var z0 = Math.max(0, dy + md.sway[0] * dh), z1 = Math.min(H, dy + md.sway[1] * dh, wt - 2), am = 0.55 + wd * 0.1;
      for (y = z0; y < z1; y += 3){ u = (y - z0) / Math.max(1, z1 - z0); a = am * Math.pow(1 - u, 1.4); off = Math.sin(t * 1.25 + y * 0.045 + Math.sin(t * 0.37) * 2) * a + Math.sin(t * 0.71 + y * 0.11) * a * 0.4; strip(y, 3, off, 1); }
    }
    if (md.water){   // woda: falowanie odbicia rośnie ku dołowi (perspektywa) + błyski
      var w0 = Math.max(0, dy + md.water[0] * dh), w1 = Math.min(H, dy + md.water[1] * dh), wa = 1 + wd * 0.1;
      for (y = w0; y < w1; y += 2){ u = (y - w0) / Math.max(1, w1 - w0); a = (0.5 + 2.6 * u) * wa; off = Math.sin(y * 0.3 - t * 1.9 + Math.sin(y * 0.05) * 3) * a + Math.sin(y * 0.13 + t * 0.9) * a * 0.6; strip(y + Math.sin(y * 0.21 + t * 1.3) * 0.8 * u, 2, off, Math.min(1, 0.15 + u * 6)); }
      var gl = cy.day ? "255,240,205" : "200,220,255", ga = (cy.day ? 0.5 * (1 - c) : 0.3) * cl(L * 1.6 + 0.2, 0, 1);
      for (i = 0; i < 46; i++){
        var gy = w0 + (w1 - w0) * (0.05 + 0.95 * rnd(i, 501)), gu = (gy - w0) / Math.max(1, w1 - w0), gx = (rnd(i, 502) * W + t * (3 + rnd(i, 503) * 7)) % W, gw = (8 + rnd(i, 504) * 26) * (0.5 + gu);
        ctx.fillStyle = "rgba(" + gl + "," + (ga * (0.15 + 0.85 * Math.max(0, Math.sin(t * (1 + rnd(i, 505) * 2) + i * 1.7))) * 0.8).toFixed(3) + ")"; ctx.fillRect(gx, gy, gw, 1);
      }
    }
    // światło: noc ściemnia, zachmurzenie szarzeje, wschód/zachód ociepla
    var f = cl(L * 1.5, 0, 1);
    ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = rgb(mix([52, 66, 120], [255, 255, 255], Math.pow(f, 0.9))); ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "source-over";
    var ga2 = c * 0.38 * (0.4 + 0.6 * f); if (ga2 > 0.01){ ctx.fillStyle = rgb(mix([150, 158, 170], [70, 76, 88], D.heavy || 0), ga2); ctx.fillRect(0, 0, W, H); }
    if (cy.day){ var fe = Math.min(cy.frac, 1 - cy.frac), wm = Math.max(0, (0.16 - fe) / 0.16) * (1 - c * 0.7); if (wm > 0.02){ ctx.globalCompositeOperation = "overlay"; ctx.fillStyle = "rgba(255,140,60," + (0.45 * wm).toFixed(2) + ")"; ctx.fillRect(0, 0, W, H); ctx.globalCompositeOperation = "source-over"; } }
    var cr = PH.show;
    if (cr && cr.title){ ctx.font = "11px sans-serif"; ctx.textAlign = "right"; ctx.fillStyle = "rgba(255,255,255,0.5)"; ctx.fillText("Foto: " + (cr.artist || "autor") + " · " + (cr.license || "") + " · Wikimedia Commons", W - 12, IY - 6); ctx.textAlign = "left"; }
  }

  function build(cy, age, D){
    var L = cy.L, c = D.cover, warm = Math.pow(Math.max(0, 1 - Math.abs(L - 0.5) * 2), 1.3) * (1 - c * 0.75);
    var top = mix([2, 3, 10], [58, 118, 196], L), mid = mix([7, 17, 31], [112, 168, 224], L), hor = mix([12, 42, 58], [196, 222, 240], L);
    var k = 1 - 0.5 * D.heavy, cw = Math.min(1, c * 0.9 + (D.fog ? 0.3 : 0));
    top = mix(top, mul(mix([8, 10, 16], [120, 130, 144], L), k), cw);
    mid = mix(mid, mul(mix([14, 18, 26], [152, 160, 170], L), k), cw);
    hor = mix(hor, mul(mix([22, 28, 38], [180, 186, 192], L), k), cw);
    hor = mix(hor, [255, 150, 80], warm * 0.75); mid = mix(mid, [150, 95, 125], warm * 0.35);
    if (!cy.day && L > 0.02 && L < 0.5){   // AFTERGLOW: poświata po zachodzie (lub przed wschodem)
      var pg = 1 - L / 0.5, ag = Math.sin(Math.PI * Math.min(1, 0.15 + pg * 0.85)) * (1 - c * 0.6) * (cy.frac > 0.5 ? 1 : 0.7), A1 = [255, 120, 40], A2 = [255, 196, 70], A3 = [160, 205, 130], A4 = [70, 130, 205], ac;
      ac = pg < 0.3 ? mix(A1, A2, pg / 0.3) : pg < 0.62 ? mix(A2, A3, (pg - 0.3) / 0.32) : mix(A3, A4, (pg - 0.62) / 0.38);
      hor = mix(hor, ac, 1.0 * ag); mid = mix(mid, mix([225, 120, 105], [64, 104, 176], pg), 0.8 * ag); top = mix(top, mix([120, 78, 130], [26, 40, 96], pg), 0.7 * ag);
    }
    ST.hor = hor;
    BG = mk(W, H); var bg = G(BG);
    var sky = bg.createLinearGradient(0, 0, 0, HOR); sky.addColorStop(0, rgb(top)); sky.addColorStop(0.55, rgb(mid)); sky.addColorStop(1, rgb(hor));
    bg.fillStyle = sky; bg.fillRect(0, 0, W, H);
    if (!STARS.length) for (var i = 0, ns = Math.round(150 * Math.max(1, W / 848)); i < ns; i++) STARS.push({ x: rnd(i, 1) * W, y: rnd(i, 2) * HOR * 0.85, r: 0.4 + rnd(i, 3) * 1.1, ph: rnd(i, 4) * 6.28, sp: 0.6 + rnd(i, 5) * 2.2 });

    var dk = 1 - 0.22 * c;
    var m1 = mul(mix([10, 23, 39], [96, 116, 142], L), dk), m2 = mul(mix([6, 16, 28], [58, 78, 86], L), dk), m3 = mul(mix([3, 10, 18], [30, 46, 44], L), dk * 0.95);
    var snow = mix(mix([44, 60, 84], [240, 245, 252], L), [196, 202, 212], c * 0.55 * L);
    var topY = HOR - 62 - 125;
    var SE = SEA || seasonParams(Date.now()), dy = cl((L - 0.35) / 0.65, 0, 1) * (1 - 0.4 * c);
    function seasonal(def, hzv){
      var tg = mix(mix([52, 104, 44], [104, 160, 62], SE.fl), [130, 150, 170], hzv), ta = mix([146, 92, 38], [130, 130, 150], hzv), ts = mix([228, 235, 246], [200, 215, 232], hzv), col = def;
      col = mix(col, tg, cl(SE.gr * (1 - SE.au * 0.8), 0, 1) * dy);
      col = mix(col, ta, SE.au * dy); col = mix(col, ts, SE.sn * dy);
      return col;
    }
    var m1s = mix(seasonal(m1, 0.15), m1, 0.35), m2s = seasonal(m2, 0.3), m3s = seasonal(m3, 0), snStop = 0.14 + 0.36 * SE.sn + 0.06 * SE.au;
    M1 = range(HOR - 62, 125, 0.006, 1, function(g){ var gr = g.createLinearGradient(0, topY, 0, topY + 95); gr.addColorStop(0, rgb(snow)); gr.addColorStop(snStop, rgb(snow)); gr.addColorStop(Math.min(0.96, snStop + 0.3), rgb(m1s)); gr.addColorStop(1, rgb(m1s)); return gr; }, "rgba(200,222,245," + (0.14 + 0.24 * (1 - L)).toFixed(2) + ")");
    M2 = range(HOR - 26, 92, 0.009, 2, function(){ return rgb(m2s); }, null);
    M3 = range(HOR + 6, 62, 0.013, 3, function(){ return rgb(m3s); }, null);
    speckle(M2, SE, dy, 2); speckle(M3, SE, dy, 3);
    altScene(SE, dy, L, c, hor, m1s, m2s, m3s, snow);
    if (isJZ(SCN)) JZ.build(W, H, L, c, D, SE, cy, SCN);

    var tint = mix(mix([110, 150, 180], [240, 244, 250], L), [170, 176, 184], c * 0.5);
    F = mk(W, 90); var fg = G(F);
    for (var b = 0, nb = Math.round(26 * Math.max(1, W / 848)); b < nb; b++){
      var bx = rnd(b, 11) * W, by = 20 + rnd(b, 12) * 50, br = 40 + rnd(b, 13) * 70;
      [-W, 0, W].forEach(function(o){ var gr = fg.createRadialGradient(bx + o, by, 0, bx + o, by, br); gr.addColorStop(0, rgb(tint, 0.16)); gr.addColorStop(1, rgb(tint, 0)); fg.fillStyle = gr; fg.fillRect(0, 0, W, 90); });
    }
    var lt = mix(hor, [10, 30, 40], 0.45), lb = mix(mid, [4, 10, 16], 0.75), wk = dy * (1 - 0.5 * c);
    lt = mix(lt, mix([84, 176, 204], [128, 150, 150], SE.au), wk * 0.75 * (1 - SE.sn));
    lb = mix(lb, mix([18, 96, 148], [48, 72, 88], SE.au), wk * 0.75 * (1 - SE.sn));
    lt = mix(lt, [208, 226, 240], wk * 0.85 * SE.sn); lb = mix(lb, [152, 184, 206], wk * 0.8 * SE.sn);
    LAKE = mk(W, LH); var lg = g2(LAKE), lk = lg.createLinearGradient(0, 0, 0, LH);
    lk.addColorStop(0, rgb(lt)); lk.addColorStop(1, rgb(lb)); lg.fillStyle = lk; lg.fillRect(0, 0, W, LH);
    if (dy > 0.1){
      var RC = SE.sn > 0.5 ? [[244, 248, 255], [186, 205, 226]] : (SE.au > 0.4 ? LEA : (SE.fl > 0.25 ? FLW.concat(GRN) : GRN)), nrf = Math.round(70 * Math.max(1, W / 848));
      for (var rj = 0; rj < nrf; rj++){
        var rx = rnd(rj, 71) * W, rh = 5 + rnd(rj, 72) * 22, rw = 2 + rnd(rj, 73) * 7, rcc = RC[Math.floor(rnd(rj, 74) * RC.length) % RC.length], rgd = lg.createLinearGradient(0, 0, 0, rh);
        rgd.addColorStop(0, rgb(rcc, 0.34 * wk)); rgd.addColorStop(1, rgb(rcc, 0)); lg.fillStyle = rgd; lg.fillRect(rx, 0, rw, rh);
      }
      if (SE.sn > 0.3){
        lg.strokeStyle = "rgba(255,255,255," + (0.28 * wk * SE.sn).toFixed(2) + ")"; lg.lineWidth = 1;
        for (var ci = 0; ci < 14; ci++){ var cx0 = rnd(ci, 81) * W, cy0 = rnd(ci, 82) * LH; lg.beginPath(); lg.moveTo(cx0, cy0); lg.lineTo(cx0 + (rnd(ci, 83) - 0.5) * 120, cy0 + (rnd(ci, 84) - 0.2) * 30); lg.lineTo(cx0 + (rnd(ci, 85) - 0.5) * 200, cy0 + (rnd(ci, 86) - 0.2) * 40); lg.stroke(); }
      }
    }

    var lit = mix([64, 78, 104], [255, 255, 255], L), shade = mix([20, 26, 40], [150, 160, 178], L);
    lit = mix(lit, mul(lit, 0.55), D.heavy); shade = mul(shade, 1 - 0.35 * D.heavy);
    lit = mix(lit, [255, 190, 140], warm * 0.55);
    CLS = [0, 1, 2, 3].map(function(s){ return cloudSprite(s * 7 + 3, lit, shade); });
    var NR = 14, WS = Math.min(1.5, Math.max(1, W / 848 * 0.8));
    if (!CLD.length) for (var j = 0; j < NR + 2; j++) CLD.push(j < NR ?
      { k: j % 4, s: (0.8 + rnd(j, 61) * 1.0) * WS, y: 6 + rnd(j, 62) * 150, v: 0.6 + rnd(j, 63) * 0.8, x0: rnd(j, 64), a: 0.55 + rnd(j, 65) * 0.4 } :
      { k: j % 4, s: 2.6 + (j - NR) * 0.5, y: -24 + (j - NR) * 26, v: 0.35, x0: rnd(j, 64), a: 0.6 });
    CLC = CLD.map(function(o){ var w = Math.round(320 * o.s), h = Math.round(120 * o.s), e = mk(w, h); G(e).drawImage(CLS[o.k], 0, 0, w, h); return e; });   // chmury w docelowym rozmiarze, bez skalowania w każdej klatce
    MOON = moonSprite(age);
    if (!SUNG){
      SUNG = glowSprite(240, [[0, "rgba(255,252,232,1)"], [0.07, "rgba(255,248,215,1)"], [0.095, "rgba(255,232,170,0.6)"], [0.3, "rgba(255,205,125,0.2)"], [1, "rgba(255,190,110,0)"]]);
      MOONG = glowSprite(160, [[0, "rgba(200,220,255,0.30)"], [1, "rgba(200,220,255,0)"]]);
    }
  }
  function check(){
    var now = Date.now(), cy = cycle(now), age = (TEST && TEST.age !== undefined) ? +TEST.age : moonAge(now), D = derive();
    var key = [S.code, Math.round(D.cover * 20), Math.round(cy.L * 40), Math.round(age * 30), seasonKey(), SCN, MON].join("|");
    if (key !== built){ built = key; build(cy, age, D); }
    phCheck();
    ST.cy = cy; ST.D = D;
  }

  /* ---------- dyskretne dane pogodowe (temperatura, wiatr, opady %, ciśnienie) ---------- */
  var INFO = null, infoKey = "", IH = 130, IY = H - 130;
  function tempColor(T){
    var cold = [140, 195, 255], neu = [205, 225, 238], warm = [255, 205, 150];
    return T < 10 ? mix(cold, neu, Math.max(0, Math.min(1, (T + 5) / 15))) : mix(neu, warm, Math.max(0, Math.min(1, (T - 10) / 18)));
  }
  function cardinal(d){ return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(((d % 360) + 360) % 360 / 45) % 8]; }
  function renderInfo(){
    if (S.temp === undefined || S.temp === null) { INFO = null; return; }
    var cvI = cvB, g = cvB["getContext"]("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, IH);
    var sh = g.createLinearGradient(0, 0, 0, IH); sh.addColorStop(0, "rgba(0,0,0,0)"); sh.addColorStop(1, "rgba(0,0,0,0.30)"); g.fillStyle = sh; g.fillRect(0, 0, W, IH);
    g.globalAlpha = 0.87;
    var slate = [190, 210, 225], ice = [225, 238, 248], blue = [175, 208, 236];
    g.shadowColor = "rgba(0,0,0,0.5)"; g.shadowBlur = 6; g.lineCap = "round"; g.lineJoin = "round";
    var rT = Math.round(S.temp);
    g.font = "400 38px " + FONT; g.textBaseline = "alphabetic"; g.textAlign = "left";
    g.fillStyle = rgb(tempColor(S.temp), 0.92);
    g.fillText((rT < 0 ? "−" : "") + Math.abs(rT) + "°", 32, 60);
    // wiatr: kompas z kierunkiem, w którym wieje
    var cx = 48, cy = 102, th = ((S.wdir || 0) + 180) * Math.PI / 180, vx = Math.sin(th), vy = -Math.cos(th);
    g.lineWidth = 1.2; g.strokeStyle = rgb(slate, 0.38); g.beginPath(); g.arc(cx, cy, 15, 0, 6.2832); g.stroke();
    g.strokeStyle = rgb(slate, 0.55); g.beginPath(); g.moveTo(cx, cy - 15); g.lineTo(cx, cy - 19); g.stroke();
    var hx = cx + vx * 10, hy = cy + vy * 10;
    g.lineWidth = 1.7; g.strokeStyle = rgb(ice, 0.92);
    g.beginPath(); g.moveTo(cx - vx * 9, cy - vy * 9); g.lineTo(hx, hy); g.stroke();
    g.beginPath(); g.moveTo(hx - vx * 5 + vy * 4, hy - vy * 5 - vx * 4); g.lineTo(hx + vx * 3, hy + vy * 3); g.lineTo(hx - vx * 5 - vy * 4, hy - vy * 5 + vx * 4); g.stroke();
    g.font = "15px " + FONT; g.fillStyle = rgb(slate, 0.85); g.fillText(cardinal(S.wdir || 0) + "  " + Math.round(S.wind || 0) + " km/h" + ((S.gust || 0) >= (S.wind || 0) + 8 ? " \u00b7 porywy " + Math.round(S.gust) : ""), 74, 107);
    // prawdopodobieństwo opadów
    var pp = Math.max(0, Math.min(100, Math.round(S.pp || 0))), pt = pp + "%";
    g.font = "400 38px " + FONT; g.textAlign = "right"; g.fillStyle = rgb(blue, 0.92); g.fillText(pt, W - 32, 60);
    var tw = g.measureText(pt).width, dx = W - 32 - tw - 24, y0 = 30, f = pp / 100;
    function drop(){ g.beginPath(); g.moveTo(dx, y0); g.bezierCurveTo(dx + 2, y0 + 7, dx + 9, y0 + 13, dx + 9, y0 + 19); g.arc(dx, y0 + 19, 9, 0, Math.PI, false); g.bezierCurveTo(dx - 9, y0 + 13, dx - 2, y0 + 7, dx, y0); g.closePath(); }
    g.save(); drop(); g.clip(); g.shadowBlur = 0; g.fillStyle = "rgba(120,175,225,0.6)"; g.fillRect(dx - 10, y0 + 28 - 28 * f, 20, 30); g.restore();
    g.lineWidth = 1.3; g.strokeStyle = rgb(blue, 0.75); drop(); g.stroke();
    // ciśnienie
    var ps = Math.round(S.pres || 1013) + " hPa";
    g.font = "15px " + FONT; g.textAlign = "right"; g.fillStyle = rgb(slate, 0.85); g.fillText(ps, W - 32, 107);
    var pw = g.measureText(ps).width, gx = W - 32 - pw - 26, gy = 110;
    var fr = Math.max(0, Math.min(1, ((S.pres || 1013) - 980) / 60)), ph = Math.PI + fr * Math.PI, nr = Math.PI + (33 / 60) * Math.PI;
    g.lineWidth = 1.2; g.strokeStyle = rgb(slate, 0.38); g.beginPath(); g.arc(gx, gy, 15, Math.PI, 2 * Math.PI); g.stroke();
    g.strokeStyle = rgb(slate, 0.6); g.beginPath(); g.moveTo(gx + 13 * Math.cos(nr), gy + 13 * Math.sin(nr)); g.lineTo(gx + 18 * Math.cos(nr), gy + 18 * Math.sin(nr)); g.stroke();
    g.fillStyle = rgb(ice, 0.95); g.beginPath(); g.arc(gx + 15 * Math.cos(ph), gy + 15 * Math.sin(ph), 3, 0, 6.2832); g.fill();
    g.shadowBlur = 0; g.lineWidth = 1; g.strokeStyle = "rgba(190,210,225,0.2)";
    [0, 1].forEach(function(k){ var x0 = k ? W - 150 : 32, x1 = k ? W - 32 : 150; g.beginPath(); for (var x = x0; x <= x1; x += 4){ var y = IH - 12 + Math.sin(x * 0.09 + k * 2) * 1.6; if (x === x0) g.moveTo(x, y); else g.lineTo(x, y); } g.stroke(); });
    INFO = cvI;
  }
  function drawInfo(){ var key = [S.temp, S.wdir, S.pp, S.pres, S.wind, S.gust, W].join("|"); if (key !== infoKey){ infoKey = key; renderInfo(); } }

  /* ---------- opady ---------- */
  var PN = 320, PR = [], SN = [], i0;
  function genParticles(){
    var k = Math.max(1, W / 848); PN = Math.round(320 * k); PR = []; SN = []; STARS = []; CLD = [];
    for (i0 = 0; i0 < PN; i0++) PR.push({ x: rnd(i0, 41) * (W + 160) - 80, y: rnd(i0, 42) * (H + 60), v: 0.75 + rnd(i0, 43) * 0.5, z: rnd(i0, 45) > 0.5 ? 1 : 0 });
    for (i0 = 0; i0 < Math.round(240 * k); i0++) SN.push({ x: rnd(i0, 51) * W, y: rnd(i0, 52) * H, v: 25 + rnd(i0, 53) * 55, r: 0.9 + rnd(i0, 54) * 2.1, ph: rnd(i0, 55) * 6.28, f: 0.5 + rnd(i0, 56) * 1.3, a: 6 + rnd(i0, 57) * 14 });
  }
  genParticles();

  function drawRain(ctx, t, D, L){
    var I = D.p.i, dz = D.p.type === 1, n = Math.round(PN * (dz ? 0.35 : 0.2 + 0.8 * I)), sl = cl(D.wind / 45, 0, 1) * 0.5 + 0.06;
    var base = dz ? 520 : 820, len = dz ? 9 : 16 + 10 * I, col = mix([150, 175, 210], [205, 218, 236], L), W2 = W + 160;
    for (var layer = 0; layer < 2; layer++){
      ctx.beginPath();
      for (var i = 0; i < n; i++){
        var p = PR[i]; if (p.z !== layer) continue;
        var vy = base * p.v * (layer ? 1 : 0.7), yt = p.y + t * vy, y = yt % (H + 60) - 30, x = (((p.x - sl * yt) % W2) + W2) % W2 - 80, ln = len * (layer ? 1 : 0.7);
        ctx.moveTo(x + sl * ln, y - ln); ctx.lineTo(x, y);
      }
      ctx.strokeStyle = rgb(col, (layer ? 0.5 : 0.28) * (0.6 + 0.4 * I)); ctx.lineWidth = layer ? 1.3 : 1; ctx.stroke();
    }
  }
  function drawSnow(ctx, t, D, L){
    var n = Math.round(SN.length * (0.2 + 0.8 * D.p.i)), drift = cl(D.wind / 40, 0, 1) * 35 + 6;
    ctx.fillStyle = rgb(mix([215, 225, 240], [255, 255, 255], L), 0.85); ctx.beginPath();
    for (var i = 0; i < n; i++){
      var s = SN[i], y = (s.y + t * s.v) % (H + 20) - 10, x = (((s.x + Math.sin(t * s.f + s.ph) * s.a - t * drift * (0.4 + s.r * 0.2)) % (W + 20)) + W + 20) % (W + 20) - 10;
      ctx.moveTo(x + s.r, y); ctx.arc(x, y, s.r, 0, 6.2832);
    }
    ctx.fill();
  }
  /* ---------- wiatr: zamieć liści (jesień), zawieja śnieżna (zima), kołyszące się drzewa, krzewy i trawy z płatkami (wiosna, lato) ---------- */
  var WF = { s: 0, w: 0, last: 0, gust: 1, inited: false, leaves: [], flakes: [], bits: [], trees: [], bushes: [], blades: [] };
  var WF_LEAF = [[196, 58, 38], [214, 112, 34], [226, 168, 52], [150, 92, 38], [178, 70, 30], [120, 84, 36]];
  var WF_FLW = [[255, 255, 255], [255, 226, 120], [255, 170, 200], [190, 160, 240], [255, 140, 110]];
  function wfSpeed(){ if (window.__ambWind !== undefined) return +window.__ambWind; return Math.max(S.wind || 0, 0.75 * (S.gust || 0)); }
  function wfDir(){ var wd = window.__ambWdir !== undefined ? +window.__ambWdir : (S.wdir === undefined || S.wdir === null ? 270 : S.wdir); return Math.sin((wd + 180) * Math.PI / 180) < -0.15 ? -1 : 1; }
  function wfInit(){
    var i; WF.inited = true; WF.leaves = []; WF.flakes = []; WF.bits = []; WF.trees = []; WF.bushes = []; WF.blades = [];
    for (i = 0; i < 120; i++) WF.leaves.push({ x: rnd(i, 61) * 900, y: -1, yn: rnd(i, 62), sz: 4 + rnd(i, 63) * 5, rot: rnd(i, 64) * 6.28, sp: 0.55 + rnd(i, 65) * 0.9, ph: rnd(i, 66) * 6.28, c: Math.floor(rnd(i, 67) * WF_LEAF.length) % WF_LEAF.length, spin: (rnd(i, 68) - 0.5) * 6, g: rnd(i, 69) });
    for (i = 0; i < 260; i++) WF.flakes.push({ x: rnd(i, 71) * 900, y: -1, yn: rnd(i, 72), sp: 0.5 + rnd(i, 73), len: 5 + rnd(i, 74) * 12, ph: rnd(i, 75) * 6.28 });
    for (i = 0; i < 46; i++) WF.bits.push({ x: rnd(i, 81) * 900, y: -1, yn: rnd(i, 82), sp: 0.5 + rnd(i, 83) * 0.9, ph: rnd(i, 84) * 6.28, sz: 1.4 + rnd(i, 85) * 2 });
    for (i = 0; i < 4; i++) WF.trees.push({ x: [0.045, 0.955, 0.2, 0.82][i], h: [190, 175, 120, 130][i], ph: rnd(i, 91) * 6.28 });
    for (i = 0; i < 9; i++) WF.bushes.push({ x: (i + 0.5 + (rnd(i, 92) - 0.5) * 0.6) / 9, h: 26 + rnd(i, 93) * 24, ph: rnd(i, 94) * 6.28 });
    for (i = 0; i < 90; i++) WF.blades.push({ x: (i + rnd(i, 95)) / 90, h: 16 + rnd(i, 96) * 30, ph: rnd(i, 97) * 6.28, f: rnd(i, 98) > 0.82 ? 1 + Math.floor(rnd(i, 99) * 5) % 5 : 0 });
  }
  /* fale na jeziorze: duże (długie, powolne) i małe (krótkie, szybkie) fale rosną z siłą wiatru, przy silnym wietrze pojawiają się białe grzywy */
  function wfWaves(ctx, t, sw, dir, gust, k, kh, L){
    var y0 = HOR + 8, lh = H - 2 - y0, rows = 17, i, x, u, y, A, wl, spd, ph, v, hi, foam, base = mix(ST.hor, [255, 255, 255], 0.5), a = (0.7 + 0.3 * L), lw;
    var big = Math.min(1, sw * 1.15), ripple = 0.35 + 0.65 * Math.min(1, sw * 2), stormK = cl((sw - 0.65) / 0.3, 0, 1);
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (i = 0; i < rows; i++){
      u = (i + 0.5) / rows; y = y0 + lh * Math.pow(u, 1.5);
      A = (0.5 + 8 * u) * big * kh * (0.35 + 0.65 * Math.min(1.3, gust));
      wl = (60 + 330 * u) * k; spd = (0.5 + 1.6 * big) * (0.6 + 0.8 * u); ph = i * 1.7;
      lw = (0.8 + 1.8 * u) * kh;
      ctx.beginPath(); foam = [];
      for (x = -12; x <= W + 12; x += 12){
        /* sztorm: co jakiś czas przechodzi bardzo wysoka fala (obwiednia przesuwająca się wzdłuż jeziora) */
        var sg = 0; if (stormK > 0){ sg = Math.sin(t * 0.33 * spd - dir * x / (W * 0.45) + i * 0.25 + 1.3) * Math.sin(t * 0.11 + x / (W * 0.9) + 2.1); sg = sg > 0.03 ? Math.pow((sg - 0.03) / 0.97, 1.1) : 0; }
        var AA = A * (1 + stormK * (1.3 + 6.5 * sg)); if (AA * 1.4 > (window.__wfAmp || 0)) window.__wfAmp = AA * 1.4;
        v = Math.sin(x / wl * 6.2832 - dir * t * spd * 2 + ph) + 0.4 * Math.sin(x / (wl * 0.33) * 6.2832 - dir * t * spd * 3.1 + ph * 2);
        var yy = y + v * AA + Math.sin(x * 0.11 / k - dir * t * 4 + i) * 0.7 * ripple * kh * (0.4 + u);
        if (x === -12) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
        if ((v > 1.05 - 0.35 * sg * stormK) && big > 0.45 && u > 0.3) foam.push(x, yy);
      }
      ctx.lineWidth = lw; ctx.strokeStyle = rgb(base, (0.04 + 0.2 * big * ripple) * (0.4 + 0.6 * u) * a); ctx.stroke();
      if (foam.length){
        ctx.beginPath();
        for (var q = 0; q < foam.length; q += 2){ ctx.moveTo(foam[q] - 5 * k, foam[q + 1] + 0.5); ctx.lineTo(foam[q] + 6 * k, foam[q + 1] - 0.5); }
        ctx.lineWidth = lw * 1.1; ctx.strokeStyle = rgb([255, 255, 255], Math.min(0.75, (big - 0.4) * 1.1) * (0.35 + 0.65 * u) * a); ctx.stroke();
      }
    }
  }
  /* nieregularne podmuchy: losowy cel co 1-6 s (czasem niemal cisza), narastanie szybsze niż opadanie, drobne drgania */
  function wfGust(t, dt){
    if (WF.gV === undefined){ WF.gV = 0.7; WF.gT = 0.7; WF.gNext = 0; }
    if (t >= WF.gNext){
      var r = Math.random();
      WF.gT = r < 0.22 ? 0.06 + Math.random() * 0.25 : (r < 0.6 ? 0.55 + Math.random() * 0.35 : 0.95 + Math.random() * 0.6);
      WF.gNext = t + 1.2 + Math.random() * 4.5 + (WF.gT < 0.35 ? Math.random() * 3 : 0);
    }
    WF.gV += (WF.gT - WF.gV) * Math.min(1, dt * (WF.gT > WF.gV ? 1.6 : 0.7));
    return Math.max(0.04, WF.gV * (1 + 0.1 * Math.sin(t * 5.3) + 0.06 * Math.sin(t * 9.1 + 1)));
  }
  function wfBlob(ctx, x, y, r){ ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 6.2832); }
  function wfTree(ctx, x, base, h, sw, trunk, crown, hi, t, s, gust, ph){
    var tw = h * 0.035 + 2, cx = x + sw, cyc = base - h * 0.55, j, B = [[0, 0, 0.36], [-0.28, 0.1, 0.26], [0.28, 0.12, 0.27], [-0.12, -0.28, 0.26], [0.16, -0.3, 0.25], [0, -0.5, 0.2], [-0.34, -0.18, 0.2], [0.36, -0.12, 0.2]], fl;
    ctx.fillStyle = trunk; ctx.beginPath(); ctx.moveTo(x - tw, base);
    ctx.quadraticCurveTo(x - tw * 0.6 + sw * 0.25, base - h * 0.4, cx - tw * 0.45, cyc); ctx.lineTo(cx + tw * 0.45, cyc);
    ctx.quadraticCurveTo(x + tw * 0.6 + sw * 0.25, base - h * 0.4, x + tw, base); ctx.closePath(); ctx.fill();
    ctx.fillStyle = crown; ctx.beginPath();
    for (j = 0; j < B.length; j++){ fl = Math.sin(t * (3.2 + j * 0.7) + ph + j) * s * gust * h * 0.02; wfBlob(ctx, cx + B[j][0] * h + fl, cyc + B[j][1] * h * 0.7 + fl * 0.4, B[j][2] * h); }
    ctx.fill();
    ctx.fillStyle = hi; ctx.beginPath();
    for (j = 0; j < 6; j += 1){ if (j === 1 || j === 2) continue; fl = Math.sin(t * (3.2 + j * 0.7) + ph + j) * s * gust * h * 0.02; wfBlob(ctx, cx + B[j][0] * h - h * 0.05 + fl, cyc + B[j][1] * h * 0.7 - h * 0.06 + fl * 0.4, B[j][2] * h * 0.55); }
    ctx.fill();
  }
  /* losowe powiewy liści (z góry, od strony wiatru, jak z koron drzew) i zawieruchy śnieżne zamiast stałego, jednostajnego strumienia */
  function wfPick(pool){ var n = pool.length, i0 = (WF.pi = ((WF.pi || 0) + 7) % n), q, p; for (q = 0; q < n; q++){ p = pool[(i0 + q) % n]; if (!p.on) return p; } return null; }
  function wfLeafAt(x, y){ var p = wfPick(WF.leaves); if (!p) return; p.on = true; p.x = x; p.y = y; p.fade = 1; p.rest = 0; p.lp = null; p.w = false; p.sink = 0; p.rot = Math.random() * 6.28; }
  function wfFlakeAt(x, y){ var p = wfPick(WF.flakes); if (!p) return; p.on = true; p.x = x; p.y = y; p.fade = 1; p.rest = 0; p.lp = null; p.w = false; p.sink = 0; }
  /* zawirowania: co jakiś czas po scenie przesuwa się wir, w którym liście lub śnieg krążą w pętlach i unoszą się w górę */
  function wfVortUpdate(t, dt, s, dir, k, kh, on){
    var V = WF.vx;
    if (!V){
      if (on && s > 0.2 && t >= (WF.vNext || 0)){
        WF.vx = V = { x: dir > 0 ? -60 * k : W + 60 * k, y: H * (0.55 + 0.35 * Math.random()), r: (65 + 55 * Math.random()) * k, age: 0, life: 4 + 4 * Math.random(), sp: dir * (70 + 260 * s) * k, sw: Math.random() < 0.5 ? 1 : -1 };
      }
      return;
    }
    V.age += dt; V.x += V.sp * dt; V.y += Math.sin(t * 0.9 + V.life) * 14 * kh * dt;
    V.f = Math.sin(Math.PI * Math.min(1, V.age / V.life));
    if (V.age >= V.life || V.x < -140 * k || V.x > W + 140 * k){ WF.vx = null; WF.vNext = t + 7 + Math.random() * 16; }
  }
  function wfVort(p, dt, k, kh){
    var V = WF.vx; if (!V) return;
    var dx = p.x - V.x, dy = (p.y - V.y) * 1.6, d = Math.sqrt(dx * dx + dy * dy) + 0.001;
    if (d > V.r * 1.5) return;
    var f = V.f * (1 - d / (V.r * 1.5)); f *= f * (3 - 2 * Math.min(1, f * 1.5));
    var tang = 330 * k * f * V.sw;
    p.x += (-dy / d) * tang * dt - dx * 0.5 * f * dt;
    p.y += ((dx / d) * tang * 0.45 * kh - 190 * kh * f - dy * 0.15 * f) * dt;
  }
  function drawWind(ctx, t, D, L){
    var dt = WF.last ? Math.min(0.1, Math.max(0, t - WF.last)) : 0; WF.last = t;
    var v = wfSpeed(), tgt = cl((v - 16) / 34, 0, 1), s, i, j, p;
    WF.s += (tgt - WF.s) * Math.min(1, dt * 0.7); s = WF.s;
    WF.w += (cl((v - 5) / 40, 0, 1) - WF.w) * Math.min(1, dt * 0.7);
    WF.calm = s < 0.03 ? (WF.calm || 0) + dt : 0; WF.sKeep = Math.max(s, (WF.sKeep || 0) - dt * 0.03); var fa = WF.calm > 7 ? cl(1 - (WF.calm - 7) / 9, 0, 1) : 1;
    if (s < 0.02 && WF.w < 0.02 && WF.calm > 16) return;
    if (!WF.inited) wfInit();
    var SE = SEA || seasonParams(Date.now()), dir = wfDir(), k = W / 848, kh = H / 480;
    var gust = wfGust(t, dt); window.__wfG = gust;
    var wsn = SE.sn, wau = SE.au * (1 - 0.5 * SE.sn), wve = Math.max(0, SE.gr - 0.8 * SE.au - SE.sn), tot = Math.max(1, wsn + wau + wve);
    wsn /= tot; wau /= tot; wve /= tot;
    window.__wfStat = { ground: WF.ground, vx: !!WF.vx, w: WF.w, s: WF.s, lp: (function(){ var n = 0, q; for (q = 0; q < WF.leaves.length; q++) if (WF.leaves[q].lp) n++; for (q = 0; q < WF.flakes.length; q++) if (WF.flakes[q].lp) n++; return n; })() };
    var lo = HOR * 0.4, span = H - lo; WF.ground = 0; wfVortUpdate(t, dt, s, dir, k, kh, wau > 0.3 || wsn > 0.3);
    if (WF.w > 0.02) wfWaves(ctx, t, WF.w, dir, gust, k, kh, L);
    if (WF.calm > 16){ ctx.globalAlpha = 1; return; }
    window.__wfStat.on = (function(){ var n = 0, q; for (q = 0; q < WF.leaves.length; q++) if (WF.leaves[q].on) n++; for (q = 0; q < WF.flakes.length; q++) if (WF.flakes[q].on) n++; return n; })();
    var EV = WF.ev || (WF.ev = { nl: 0, ns: 0, L: null, S: null, trL: 0, trS: 0, sq: 0 });
    // --- jesień: przypadkowe powiewy liści ---
    if (wau > 0.03){
      if (t >= EV.nl){
        var sideL = Math.random() < 0.7;
        EV.L = { until: t + 1.0 + Math.random() * 2.2, rate: (8 + 22 * s) * (0.5 + Math.random()), x0: sideL ? (dir > 0 ? -20 * k : W + 20 * k) : Math.random() * W, wide: (sideL ? 80 : 170) * k, y0: HOR * (0.34 + 0.5 * Math.random()), hh: 60 * kh, acc: 0 };
        EV.nl = t + (7 + Math.random() * 16) / (0.5 + s);
      }
      if (EV.L){
        if (t > EV.L.until) EV.L = null;
        else { EV.L.acc += EV.L.rate * dt; while (EV.L.acc >= 1){ EV.L.acc -= 1; wfLeafAt(EV.L.x0 + (Math.random() - 0.5) * EV.L.wide, EV.L.y0 + (Math.random() - 0.5) * EV.L.hh); } }
      }
      EV.trL += dt * (0.12 + 0.8 * s) * wau;
      while (EV.trL >= 1){ EV.trL -= 1; wfLeafAt((dir > 0 ? 0 : 0.5 * W) + Math.random() * 0.5 * W, HOR * (0.34 + 0.5 * Math.random())); }
      var cols = [];
      for (j = 0; j < WF_LEAF.length; j++) cols.push(rgb(mul(WF_LEAF[j], 0.35 + 0.65 * L), 0.92));
      for (i = 0; i < WF.leaves.length; i++){
        p = WF.leaves[i]; if (!p.on) continue;
        if (p.w){   // liść na wodzie: faluje razem z falami, dryfuje i po kilku sekundach tonie (maleje i zanika)
          var gyw = H - 3 - p.g * 26 * kh;
          p.x += dir * (10 + 45 * WF.w + 20 * s) * dt; p.rest += dt; WF.ground++;
          if (p.rest > 2.5 + p.g * 4) p.sink += dt * 7 * kh;
          var sf = p.sink ? cl(1 - p.sink / (15 * kh), 0, 1) : 1;
          if (sf <= 0 || p.x > W + 70 || p.x < -70){ p.on = false; continue; }
          var bob = Math.sin(p.x * 0.02 / k - dir * t * (1.2 + 1.6 * WF.w) + p.g * 6.3) * (1.2 + 7 * WF.w) * kh, szw = p.sz * (0.8 + 0.4 * kh) * (0.6 + 0.4 * sf);
          p.rot += Math.sin(t * 1.7 + p.ph) * 0.5 * dt;
          ctx.globalAlpha = fa * sf * 0.9;
          ctx.save(); ctx.translate(p.x, gyw + bob + p.sink); ctx.scale(1, 0.55); ctx.rotate(p.rot); ctx.fillStyle = cols[p.c];
          ctx.beginPath(); ctx.moveTo(-szw, 0); ctx.quadraticCurveTo(0, -szw * 0.75, szw, 0); ctx.quadraticCurveTo(0, szw * 0.75, -szw, 0); ctx.fill(); ctx.restore();
          continue;
        }
        // gdy wiatr słabnie (lift -> 0), liście opadają na ziemię i leżą; w podmuchu znów się unoszą i lecą
        var lift = cl((gust - 0.35) / 0.5, 0, 1), gy = H - 3 - p.g * 26 * kh, onG = p.y >= gy - 0.5;
        p.x += dir * (40 + 380 * s) * gust * p.sp * k * dt * (onG ? lift * lift : 1);
        p.y += ((Math.sin(t * 1.9 + p.ph) * 60 * s + Math.cos(p.x * 0.013 + t * 1.1) * 38 * s) * (0.25 + 0.75 * lift) + 14 + (1 - lift) * 85 * (0.7 + 0.6 * p.sp) - lift * lift * lift * 70 * s * (0.5 + 0.5 * p.sp)) * kh * dt;
        p.rot += p.spin * (onG ? 0.05 : 0.25 + (1 + 2.5 * s) * lift) * dt;
        /* co któryś liść robi pętlę w górę; im słabszy wiatr, tym wolniej */
        if (!onG && lift > 0.12 && !p.lp && Math.random() < dt * 0.03 * (0.6 + s)) p.lp = { a: 0, dur: (1.1 + Math.random() * 0.9) * (1.6 - 0.9 * s), r: (22 + Math.random() * 28) * k, sg: Math.random() < 0.8 ? 1 : -1 };
        if (p.lp){ var da = 6.2832 / p.lp.dur * dt; p.x += dir * p.lp.sg * p.lp.r * Math.cos(p.lp.a) * da; p.y -= p.lp.r * 1.25 * kh * Math.sin(p.lp.a) * da; p.rot += p.spin * 3 * dt; p.lp.a += da; if (p.lp.a >= 6.2832) p.lp = null; }
        wfVort(p, dt, k, kh); if (WF.vx && Math.abs(p.x - WF.vx.x) < WF.vx.r) p.rot += p.spin * 3 * WF.vx.f * dt;
        if (p.x > W + 70 || p.x < -70){ p.on = false; continue; }
        if (p.y > gy) p.y = gy; else if (p.y < HOR * 0.3) p.y = HOR * 0.3;
        if (p.y >= gy - 0.5){ p.w = true; p.rest = 0; p.sink = 0; }
        var sz = p.sz * (0.8 + 0.4 * kh);
        ctx.globalAlpha = p.fade * fa;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = cols[p.c];
        ctx.beginPath(); ctx.moveTo(-sz, 0); ctx.quadraticCurveTo(0, -sz * 0.75, sz, 0); ctx.quadraticCurveTo(0, sz * 0.75, -sz, 0); ctx.fill(); ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
    // --- zima: przypadkowe zawieruchy śnieżne (tylko prawdziwa zima, nie kilka płatków późną jesienią) ---
    EV.sq = 0;
    if (wsn > 0.2){
      var sk = cl((wsn - 0.2) / 0.4, 0, 1);
      if (t >= EV.ns){
        EV.S = { t0: t, until: t + 2.5 + Math.random() * 5, rate: (35 + 120 * s) * (0.6 + Math.random() * 0.8), acc: 0 };
        EV.ns = t + (8 + Math.random() * 18) / (0.4 + s);
      }
      if (EV.S){
        var fr = (t - EV.S.t0) / (EV.S.until - EV.S.t0);
        if (fr >= 1) EV.S = null;
        else {
          EV.sq = Math.sin(Math.PI * fr);
          EV.S.acc += EV.S.rate * EV.sq * sk * dt;
          while (EV.S.acc >= 1){ EV.S.acc -= 1; wfFlakeAt(dir > 0 ? -20 * k + Math.random() * 130 * k : W + 20 * k - Math.random() * 130 * k, HOR * 0.3 + Math.random() * (H * 0.9 - HOR * 0.3)); }
        }
      }
      EV.trS += dt * (0.3 + 1.6 * s) * sk;
      while (EV.trS >= 1){ EV.trS -= 1; wfFlakeAt(Math.random() * W, HOR * 0.3 + Math.random() * H * 0.2); }
      var sc = mix([205, 218, 236], [255, 255, 255], L);
      ctx.lineCap = "round";
      for (var pass = 0; pass < 2; pass++){
        ctx.beginPath();
        for (i = pass; i < WF.flakes.length; i += 2){
          p = WF.flakes[i]; if (!p.on) continue;
          if (p.w){   // płatek na wodzie: kołysze się na falach, dryfuje i szybko się topi
            p.x += dir * (8 + 35 * WF.w) * dt; p.fade -= dt * 0.5; WF.ground++;
            if (p.fade <= 0 || p.x > W + 50 || p.x < -50){ p.on = false; continue; }
            var byw = H - 2 - p.yn * 22 * kh + Math.sin(p.x * 0.02 / k - dir * t * (1.2 + 1.6 * WF.w) + p.yn * 6.3) * (1 + 6 * WF.w) * kh;
            ctx.moveTo(p.x, byw); ctx.lineTo(p.x - dir * 3 * k * p.fade, byw);
            continue;
          }
          // gdy wiatr słabnie, śnieg opada i zalega przy ziemi; w podmuchu znów się unosi
          var lf = cl((gust - 0.35) / 0.5, 0, 1), sg = H - 2 - p.yn * 22 * kh, sOn = p.y >= sg - 0.5;
          p.x += dir * (110 + 620 * s) * (1 + EV.sq) * gust * p.sp * k * dt * (sOn ? lf * lf : 1);
          p.y += (Math.sin(t * 2.3 + p.ph) * 26 * s * (0.25 + 0.75 * lf) + 14 * p.sp + (1 - lf) * 70 * (0.6 + 0.5 * p.sp) - lf * lf * lf * 60 * s * (0.5 + 0.5 * p.sp)) * kh * dt;
          if (!sOn && lf > 0.12 && !p.lp && Math.random() < dt * 0.02 * (0.6 + s)) p.lp = { a: 0, dur: (0.9 + Math.random() * 0.7) * (1.6 - 0.9 * s), r: (14 + Math.random() * 20) * k, sg: Math.random() < 0.8 ? 1 : -1 };
          if (p.lp){ var da = 6.2832 / p.lp.dur * dt; p.x += dir * p.lp.sg * p.lp.r * Math.cos(p.lp.a) * da; p.y -= p.lp.r * 1.25 * kh * Math.sin(p.lp.a) * da; p.lp.a += da; if (p.lp.a >= 6.2832) p.lp = null; }
          wfVort(p, dt, k, kh);
          if (p.x > W + 50 || p.x < -50){ p.on = false; continue; }
          if (p.y > sg) p.y = sg; else if (p.y < HOR * 0.3) p.y = HOR * 0.3;
          if (p.y >= sg - 0.5){ p.w = true; p.rest = 0; p.fade = 1; }
          var ln = p.len * (0.4 + s) * (sOn ? 0.2 : 0.35 + 0.65 * lf) * p.fade;
          ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - dir * ln, p.y - ln * 0.08);
        }
        ctx.lineWidth = pass ? 1.8 * kh : 1.1 * kh; ctx.strokeStyle = rgb(sc, (pass ? 0.8 : 0.5) * fa); ctx.stroke();
      }
      ctx.fillStyle = rgb(sc, 0.09 * s * Math.min(1, wsn * 1.3) * fa * (0.1 + 0.9 * EV.sq));
      var HB = [[HOR - 8, 22], [HOR + 34, 26], [H - 64, 34]];
      for (j = 0; j < HB.length; j++){
        ctx.beginPath(); ctx.moveTo(0, HB[j][0]);
        for (var x = 0; x <= W + 16; x += 16) ctx.lineTo(x, HB[j][0] + Math.sin(x * 0.016 - dir * t * (1.4 + 2 * s) + j * 2) * 7 * s);
        for (x = W + 16; x >= 0; x -= 16) ctx.lineTo(x, HB[j][0] + HB[j][1] * kh + Math.sin(x * 0.02 - dir * t * (1.1 + 1.6 * s) + j) * 6 * s);
        ctx.closePath(); ctx.fill();
      }
    }
    // --- wiosna i lato: drzewa, krzewy i trawy poruszane wiatrem + płatki / pyłki ---
    if (wve > 0.03){
      var va = cl(s * 6, 0, 1) * Math.min(1, wve * 1.6), spring = cl(SE.fl * 1.2, 0, 1);
      var gc = mix([36, 86, 44], [100, 152, 66], spring * 0.6), tone = mix(mul(gc, 0.22 + 0.78 * L), [10, 16, 26], (1 - L) * 0.55);
      var crown = rgb(tone, 1), hi = rgb(mix(tone, [190, 230, 140], 0.28), 0.5), trunk = rgb(mix(mul([70, 50, 34], 0.25 + 0.75 * L), [8, 12, 20], (1 - L) * 0.5), 1);
      var base = H + 6, sw;
      ctx.globalAlpha = va;
      for (i = 0; i < WF.trees.length && !isJZ(SCN); i++){
        p = WF.trees[i]; var th = p.h * kh;
        sw = dir * s * gust * th * 0.15 + Math.sin(t * 1.5 + p.ph) * s * th * 0.025;
        wfTree(ctx, p.x * W, base, th, sw, trunk, crown, hi, t, s, gust, p.ph);
      }
      for (i = 0; i < WF.bushes.length && !isJZ(SCN); i++){
        p = WF.bushes[i]; var bh = p.h * kh, bx = p.x * W + dir * s * gust * bh * 0.12 + Math.sin(t * 2.1 + p.ph) * s * bh * 0.03, by = H + 4 - bh * 0.45;
        ctx.fillStyle = crown; ctx.beginPath();
        wfBlob(ctx, bx - bh * 0.28, by + bh * 0.05, bh * 0.3); wfBlob(ctx, bx + bh * 0.26, by + bh * 0.06, bh * 0.28); wfBlob(ctx, bx, by - bh * 0.12, bh * 0.36); wfBlob(ctx, bx + 0.02 * bh, by + bh * 0.1, bh * 0.3);
        ctx.fill();
      }
      ctx.lineCap = "round"; ctx.lineWidth = 1.6 * kh; ctx.strokeStyle = crown; ctx.beginPath();
      for (i = 0; i < WF.blades.length; i++){
        p = WF.blades[i]; var gh = p.h * kh, gx = p.x * W, bend = dir * s * gust * gh * 0.75 + Math.sin(t * 3.2 + p.ph) * s * gh * 0.18;
        p.tx = gx + bend; p.ty = H + 3 - gh * 0.85;
        ctx.moveTo(gx, H + 3); ctx.quadraticCurveTo(gx + bend * 0.15, H + 3 - gh * 0.6, p.tx, p.ty);
      }
      ctx.stroke();
      if (SE.fl > 0.15){
        for (i = 0; i < WF.blades.length; i++){
          p = WF.blades[i]; if (!p.f) continue;
          var fc = WF_FLW[p.f - 1]; ctx.fillStyle = rgb(mul(fc, 0.4 + 0.6 * L), Math.min(1, SE.fl * 1.3));
          ctx.beginPath(); ctx.arc(p.tx, p.ty, 2.6 * kh, 0, 6.2832); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      // płatki (wiosna) albo pyłki i drobne źdźbła (lato)
      var nb = Math.round(46 * Math.min(1, s * 1.5) * Math.min(1, wve * 1.5)), bc = spring > 0.5 ? mix([255, 215, 230], [255, 255, 255], 0.3) : [205, 218, 130];
      ctx.fillStyle = rgb(mul(bc, 0.4 + 0.6 * L), 0.85); ctx.beginPath();
      for (i = 0; i < nb; i++){
        p = WF.bits[i]; if (p.y < 0) p.y = lo + p.yn * span;
        p.x += dir * (90 + 520 * s) * gust * p.sp * k * dt;
        p.y += (Math.sin(t * 2.4 + p.ph) * 45 * s + 6) * kh * dt;
        if (p.x > W + 20) p.x = -20; else if (p.x < -20) p.x = W + 20;
        if (p.y > H + 8) p.y = lo; else if (p.y < HOR * 0.3) p.y = HOR * 0.3;
        ctx.moveTo(p.x + p.sz, p.y); ctx.ellipse(p.x, p.y, p.sz * 1.4, p.sz * 0.8, p.ph, 0, 6.2832);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function genBolt(){
    var rd = TEST ? function(){ return 0.37; } : Math.random;
    var x = W * (0.15 + 0.7 * rd()), y0 = 30 + rd() * 30, ye = HOR - 10 - rd() * 50, pts = [[x, y0]], y = y0, i;
    for (i = 1; i <= 9; i++){ x += (rd() - 0.5) * 60; y = y0 + (ye - y0) * i / 9 + (rd() - 0.5) * 10; pts.push([x, y]); }
    var b = pts[3 + Math.floor(rd() * 3)], br = [[b[0], b[1]]], bx = b[0], by = b[1], dir = rd() > 0.5 ? 1 : -1;
    for (i = 0; i < 4; i++){ bx += dir * (10 + rd() * 22); by += 16 + rd() * 16; br.push([bx, by]); }
    bolt.pts = pts; bolt.br = br;
  }
  function path(ctx, pts){ ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); }


  /* ---------- zegar jak na Volumio + nazwa miejsca (DOM, ostry tekst) ---------- */
  function updTexts(){
    var now = Date.now(), has = typeof S.off === "number", p2 = function(n){ return (n < 10 ? "0" : "") + n; }, hm, ds;
    if (has){   // czas i data w strefie wybranego na mapie miejsca
      var z = new Date(now + S.off * 1000);
      hm = p2(z.getUTCHours()) + ":" + p2(z.getUTCMinutes()) + ":" + p2(z.getUTCSeconds());
      ds = z.toLocaleDateString("pl-PL", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
    } else {
      var d = new Date(now); hm = p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds());
      ds = d.toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long" });
    }
    ds = ds.charAt(0).toUpperCase() + ds.slice(1);
    if (has && S.off !== -new Date(now).getTimezoneOffset() * 60){ var om = Math.round(S.off / 60), ao = Math.abs(om); ds += " \u00b7 UTC" + (om < 0 ? "\u2212" : "+") + Math.floor(ao / 60) + (ao % 60 ? ":" + p2(ao % 60) : ""); }
    tEl.textContent = hm; dEl.textContent = ds;
    try { var el = document.getElementById("weather-place-name"), pn = el ? el.textContent.trim() : ""; pEl.textContent = (pn && pn !== "\u2026") ? pn : ""; } catch (e) {}
  }
  // Rytm klatek: ekran tej stacji oddaje klatki co ok. 45 ms, więc rysujemy co drugi takt — stały odstęp zamiast na przemian 45/68 ms (to było „zacinanie”).
  var gapSet = true, ivs = [], prevTs = 0;
  function perfTick(ts){
    if (gapSet) return;
    if (perf.skip && ts - perf.skip < 1500) return;
    perf.skip = 0;
    if (prevTs){ ivs.push(ts - prevTs); }
    prevTs = ts;
    if (ivs.length >= 45){ ivs.sort(function(a, b){ return a - b; }); var med = ivs[ivs.length >> 1]; GAP = Math.min(40, Math.max(12, Math.round(med * 0.8))); gapSet = true; }
  }

  /* ---------- klatka ---------- */
  function frame(ts){ var a0 = performance.now(), l0 = last; frameInner(ts); if (last !== l0){ window.__mtnJS = (window.__mtnJS || 0) + performance.now() - a0; window.__mtnD = (window.__mtnD || 0) + 1; } }
  function frameInner(ts){
    raf = requestAnimationFrame(frame);
    if (document.hidden || ts - last < GAP) return;      // ok. 30 klatek/s przy 60 Hz (równe odstępy co 2 odświeżenia)
    var dtf = last ? Math.min(0.1, (ts - last) / 1000) : 0; last = ts;
    if (ts - lastCheck > 2000 || !built){ lastCheck = ts; check(); }
    perfTick(ts);
    window.__mtnF = (window.__mtnF || 0) + 1;
    var t = ts / 1000, ctx = cv.getContext("2d"), D = ST.D, cy = ST.cy, L = cy.L, c = D.cover, i;
    ctx.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0); ctx.globalAlpha = 1; ctx.imageSmoothingEnabled = true;
    var PHO = (SCN === "foto" && PH.show && PH.img) ? PH : null, px = 0, py = 0, bodyA = 0, fogA = 0, fs = 0;
    if (PHO){ drawPhoto(ctx, t, L, c, D, cy); fogA = Math.min(0.95, 0.25 + (D.fog ? 0.45 : 0) + 0.25 * D.heavy + 0.12 * c); }
    else if (isJZ(SCN) && JZ.ready()){ JZ.setFrac(cy.frac); JZ.frame(ctx, t, dtf || 0.033, wfSpeed(), D); }
    else {
    ctx.drawImage(BG, 0, 0, W, H);

    // gwiazdy i meteor: tylko w nocy, przy małym zachmurzeniu
    var sa = cl((0.08 - L) / 0.08, 0, 1) * (1 - Math.min(1, c * 1.05));
    if (sa > 0.02){
      for (i = 0; i < STARS.length; i += 2){ var s = STARS[i], al = sa * (0.15 + 0.55 * (0.5 + 0.5 * Math.sin(t * s.sp + s.ph))); ctx.fillStyle = "rgba(235,245,255," + al.toFixed(2) + ")"; ctx.beginPath(); ctx.arc(s.x, s.y, s.r * 0.9, 0, 6.2832); ctx.fill(); }
      skyFx(ctx, t, sa);
    }

    // słońce lub księżyc na łuku nad górami
    var px = W * (0.12 + 0.76 * cy.frac), py = HOR * 0.82 - Math.sin(Math.PI * cy.frac) * HOR * 0.64, bodyA = 0;
    if (cy.day){
      bodyA = 0.2 + 0.8 * Math.pow(1 - c, 1.3); ctx.globalAlpha = bodyA; (function(){ var fe = Math.min(cy.frac, 1 - cy.frac), ed = Math.max(0, (0.14 - fe) / 0.14); if (ed > 0){ var ga = ctx.globalAlpha, rg = ctx.createRadialGradient(px, HOR, 0, px, HOR, W * 0.5); rg.addColorStop(0, "rgba(255,120,30," + (0.55 * ed * (cy.frac > 0.5 ? 1 : 0.65)).toFixed(3) + ")"); rg.addColorStop(0.45, "rgba(255,140,50," + (0.18 * ed).toFixed(3) + ")"); rg.addColorStop(1, "rgba(255,140,50,0)"); ctx.globalAlpha = 1; ctx.fillStyle = rg; ctx.fillRect(0, 0, W, HOR + 4); ctx.globalAlpha = ga; } })(); ctx.drawImage(sunSpr(cy.frac), px - 170, py - 170, 340, 340);
    } else {
      var ed2 = cl((L - 0.02) / 0.48, 0, 1) * (1 - c * 0.6);
      if (ed2 > 0.01){ var gx = cy.frac > 0.5 ? W * 0.86 : W * 0.14, rg2 = ctx.createRadialGradient(gx, HOR, 0, gx, HOR, W * 0.8); rg2.addColorStop(0, "rgba(255,120,30," + (0.85 * ed2 * (cy.frac > 0.5 ? 1 : 0.6)).toFixed(3) + ")"); rg2.addColorStop(0.45, "rgba(255,150,60," + (0.3 * ed2).toFixed(3) + ")"); rg2.addColorStop(0.75, "rgba(255,190,80," + (0.08 * ed2).toFixed(3) + ")"); rg2.addColorStop(1, "rgba(255,150,60,0)"); ctx.globalAlpha = 1; ctx.fillStyle = rg2; ctx.fillRect(0, 0, W, HOR + 4); }
      bodyA = cl((0.15 - L) / 0.15, 0, 1) * (1 - c * 0.88);
      if (bodyA > 0.02){ ctx.globalAlpha = bodyA; ctx.drawImage(MOONG, px - 80, py - 80, 160, 160); ctx.drawImage(MOON, px - 32, py - 32, 64, 64); }
    }
    ctx.globalAlpha = 1;

    // chmury (za szczytami): faza ruchu jest całkowana w czasie, więc zmiana wiatru nie powoduje skoków
    var n = c < 0.05 ? 0 : Math.min(CLD.length, Math.ceil(c * CLD.length)), spd = 5 + D.wind * 0.8;
    cph += dtf * spd;
    for (i = 0; i < n; i++){
      var o = CLD[i], cwid = CLC[i].__w, span = W + cwid, cx = ((o.x0 * span + cph * o.v) % span) - cwid;   // wjazd i wyjazd całej chmury poza ekranem
      ctx.globalAlpha = o.a * (0.45 + 0.55 * c); ctx.drawImage(CLC[i], cx, o.y, CLC[i].__w, CLC[i].__h);
    }
    ctx.globalAlpha = 1;

    // góry z warstwami mgły
    var fogA = Math.min(0.95, 0.25 + (D.fog ? 0.45 : 0) + 0.25 * D.heavy + 0.12 * c), fs = 6 + D.wind * 0.5;
    fph += dtf * fs;
    ctx.drawImage(M1, 0, 0, W, H);
    var off = -(fph % W); ctx.globalAlpha = fogA * 0.8; ctx.drawImage(F, off, HOR - 95, W, 90); ctx.drawImage(F, off + W, HOR - 95, W, 90);
    ctx.globalAlpha = 1; ctx.drawImage(M2, 0, 0, W, H);
    if (ALT && ALT.mist){ ctx.globalAlpha = Math.min(1, ALT.mistA * (0.55 + 0.45 * fogA)); ctx.drawImage(ALT.mist, 0, 0, W, H); ctx.globalAlpha = 1; }
    var off2 = ((fph * 1.6) % W) - W; ctx.globalAlpha = fogA * 0.65; ctx.drawImage(F, off2, HOR - 55, W, 90); ctx.drawImage(F, off2 + W, HOR - 55, W, 90);
    ctx.globalAlpha = 1; ctx.drawImage(M3, 0, 0, W, H);
    if (ALT && ALT.mill) drawMill(ctx, t);

    // jezioro: kolory nieba, migotanie, odbicie słońca/księżyca, kręgi od deszczu
    ctx.drawImage(LAKE, 0, HOR + 6, W, LH);
    if (ALT && ALT.refl) drawRefl(ctx, t, D);
    var sc = mix(ST.hor, [255, 255, 255], 0.35);
    for (i = 0; i < 14; i++){ var yy = HOR + 12 + rnd(i, 21) * (LH - 12), xx = (rnd(i, 22) * W + t * (6 + rnd(i, 23) * 10)) % W; ctx.fillStyle = rgb(sc, 0.06 + 0.1 * (0.5 + 0.5 * Math.sin(t * 1.5 + i))); ctx.fillRect(xx, yy, 18 + rnd(i, 24) * 26, 1); }
    var gA = cy.day ? 0.5 * (1 - c) : bodyA * 0.45;
    if (gA > 0.04 && cy.frac > 0.02 && cy.frac < 0.98){
      for (var y = 0; y < LH; y += 5){
        var u = y / LH, gx = px + Math.sin(y * 0.7 + t * 3) * (5 + u * 40), gw = (8 + u * 50) * (0.5 + 0.5 * Math.sin(y * 1.3 + t * 4));
        ctx.fillStyle = cy.day ? "rgba(255,235,190," + (gA * (1 - u)).toFixed(2) + ")" : "rgba(205,225,255," + (gA * (1 - u)).toFixed(2) + ")";
        ctx.fillRect(gx - gw / 2, HOR + 6 + y, gw, 2);
      }
    }
    if (D.p.type === 1 || D.p.type === 2){
      var rn = Math.round(18 * D.p.i) + 3; ctx.lineWidth = 1; ctx.strokeStyle = rgb(mix([150, 175, 210], [220, 230, 245], L), 0.35);
      for (i = 0; i < rn; i++){
        var ph = t * 1.3 + rnd(i, 31) * 5, idx = Math.floor(ph), fr = ph - idx, rx = rnd(i + idx * 7, 32) * W, ry = HOR + 14 + rnd(i + idx * 7, 33) * (LH - 20);
        ctx.globalAlpha = 1 - fr; ctx.beginPath(); ctx.ellipse(rx, ry, 2 + fr * 14, 0.6 + fr * 3.5, 0, 0, 6.2832); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    }
    if (ALT && ALT.fg && !PHO) ctx.drawImage(ALT.fg, 0, 0, W, H);
    if (ALT && ALT.vig && !PHO) ctx.drawImage(ALT.vig, 0, 0, W, H);
    // mgła (kod 45/48): jasna zasłona nad dolinami
    if (D.fog){
      var fc = mix([60, 66, 76], [205, 210, 218], L), fgr = ctx.createLinearGradient(0, HOR - 260, 0, H);
      fgr.addColorStop(0, rgb(fc, 0)); fgr.addColorStop(0.6, rgb(fc, 0.6)); fgr.addColorStop(1, rgb(fc, 0.38));
      ctx.fillStyle = fgr; ctx.fillRect(0, 0, W, H); ctx.fillStyle = rgb(fc, 0.16); ctx.fillRect(0, 0, W, H);
    }

    // opady
    if (D.p.type === 1 || D.p.type === 2) drawRain(ctx, t, D, L);
    else if (D.p.type === 3) drawSnow(ctx, t, D, L);
    try { drawWind(ctx, t, D, L); } catch (e) { window.__wfErr = String(e && e.stack || e); }
    drawInfo();

    // burza: błyskawice i rozbłyski nieba
    if (D.thunder){
      if (TEST && TEST.bolt){ if (!bolt.pts.length) genBolt(); bolt.t0 = t - 0.02; }
      else if (t > bolt.next){ genBolt(); bolt.t0 = t; bolt.next = t + 3 + Math.random() * 9; }
      var dt = t - bolt.t0, env = dt < 0 ? 0 : (dt < 0.07 ? 1 : (dt < 0.13 ? 0.25 : (dt < 0.2 ? 0.85 : Math.max(0, 0.85 * (1 - (dt - 0.2) / 0.3)))));
      if (env > 0.01){
        ctx.fillStyle = "rgba(205,220,255," + (0.38 * env).toFixed(3) + ")"; ctx.fillRect(0, 0, W, H);
        if (dt < 0.28){
          ctx.lineJoin = "round"; ctx.lineCap = "round";
          ctx.strokeStyle = "rgba(160,190,255," + (0.35 * env).toFixed(3) + ")"; ctx.lineWidth = 7; path(ctx, bolt.pts); ctx.stroke(); path(ctx, bolt.br); ctx.stroke();
          ctx.strokeStyle = "rgba(255,255,255," + env.toFixed(3) + ")"; ctx.lineWidth = 2.2; path(ctx, bolt.pts); ctx.stroke(); ctx.lineWidth = 1.4; path(ctx, bolt.br); ctx.stroke();
        }
      }
    }
  }

  /* ---------- tryb nocny (jak w głównym panelu: okno nocne + 1 min bezczynności, budzenie dotykiem / kliknięciem / ruchem myszy) ---------- */
  function updNightClock(){ var d = new Date(), p2 = function(n){ return (n < 10 ? "0" : "") + n; }; nTxt.textContent = p2(d.getHours()) + ":" + p2(d.getMinutes()) + ":" + p2(d.getSeconds()); }
  function wakeMain(){ try { if (window.__fr24Night) window.__fr24Night.wake(); } catch (e) {} }
  function setNight(on){
    nightOn = on; clearTimeout(sleepTimer);
    if (on){
      updNightClock(); nEl.style.transition = "opacity 2.5s ease"; nEl.style.opacity = "1";
      sleepTimer = setTimeout(function(){ if (nightOn && raf){ cancelAnimationFrame(raf); raf = null; } }, 2800);   // po wygaszeniu stop animacji (oszczędność procesora)
    } else { nEl.style.transition = "opacity .6s ease"; nEl.style.opacity = "0"; startAnim(); }
  }
  function nightTick(){
    if (!isOpen) return;
    var N = window.__fr24Night, want = false;
    if (N){
      var rem = N.remote();
      want = rem !== null ? !!rem : (N.isNight() && Date.now() - lastAct >= (window.__nightIdleMs || 60000) && !N.radio());
    }
    if (want !== nightOn) setNight(want);
    if (nightOn) updNightClock();
  }

  function layout(){
    var dpr = window.devicePixelRatio || 1, u = 1 / dpr;
    W = Math.max(480, Math.round(window.innerWidth * dpr)); H = Math.max(300, Math.round(window.innerHeight * dpr));
    HOR = Math.round(H * 0.72); LH = H - HOR - 6; IY = H - 130;
    genParticles(); WF.inited = false; built = null; INFO = null; infoKey = ""; perf.t0 = 0; ivs = []; prevTs = 0;
    cv.width = Math.round(W * Q); cv.height = Math.round(H * Q);
    cvB.width = W; cvB.height = IH; cvB.style.height = (IH * u) + "px";
    ov.style.setProperty("--u", u + "px");
  }
  function startAnim(){ if (raf) return; last = 0; perf.t0 = 0; perf.skip = 0; raf = requestAnimationFrame(frame); }
  function doStop(){
    if (raf){ cancelAnimationFrame(raf); raf = null; }
    var c2 = cv.getContext("2d"); c2.setTransform(1, 0, 0, 1, 0, 0); c2.clearRect(0, 0, cv.width, cv.height);
  }
  function show(){
    if (!isOpen) return;
    ov.style.display = "block"; void ov.offsetWidth; ov.style.opacity = "1"; updTexts(); clearInterval(clockIv); clockIv = setInterval(updTexts, 1000); nightOn = false; lastAct = Date.now(); nEl.style.opacity = "0"; clearInterval(nightIv); nightIv = setInterval(nightTick, 1000); startAnim();
    setTimeout(function(){ if (isOpen) document.documentElement.classList.add("mtn-on"); }, 900);
  }
  function open(){
    if (isOpen) return;
    isOpen = true; openedAt = Date.now(); clearTimeout(hideTimer);
    if (!document.body.contains(ov)) document.body.appendChild(ov);
    syncLoc(); layout();
    var key = LOC.lat.toFixed(3) + "," + LOC.lon.toFixed(3), stale = S.loc !== key || Date.now() - S.fetched > 2 * 60 * 1000;
    if (!stale){ show(); return; }
    var f0 = S.fetched; fetchWx();
    var tries = 0, iv = setInterval(function(){ tries++; if (S.fetched !== f0 || tries > 30 || !isOpen){ clearInterval(iv); show(); } }, 100);
  }
  function close(){
    if (!isOpen) return;
    window.__mtnClose = new Error("close").stack;
    isOpen = false; clearTimeout(fTimer); fTimer = null; clearInterval(clockIv); clearInterval(nightIv); clearTimeout(sleepTimer); nightOn = false; nEl.style.opacity = "0"; document.documentElement.classList.remove("mtn-on"); ov.style.opacity = "0";
    hideTimer = setTimeout(function(){ ov.style.display = "none"; doStop(); }, 800);
  }
  ov.style.cssText = "position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483000;background:#000;display:none;opacity:0;transition:opacity .8s ease;cursor:none;touch-action:none;";
  cv.style.cssText = "width:100%;height:100%;display:block;";
  cvB.style.cssText = "position:absolute;left:0;bottom:0;width:100%;opacity:1;pointer-events:none;";
  var wrap = document.createElement("div"); wrap.style.cssText = "position:absolute;left:0;right:0;bottom:calc(8 * var(--u));text-align:center;pointer-events:none;";
  tEl.style.cssText = "font:800 calc(68 * var(--u))/1 " + FONT + ";color:#4fe0a5;letter-spacing:calc(1 * var(--u));";
  dEl.style.cssText = "font:calc(19 * var(--u))/1.2 " + FONT + ";color:#7d90a6;margin-top:calc(4 * var(--u));";
  pEl.style.cssText = "position:absolute;left:0;right:0;top:calc(14 * var(--u));text-align:center;font:calc(15 * var(--u))/1 " + FONT + ";color:rgba(190,210,225,.55);pointer-events:none;";
  wrap.appendChild(tEl); wrap.appendChild(dEl); ov.appendChild(cvB); ov.appendChild(wrap); ov.appendChild(pEl);
  nEl.style.cssText = "position:absolute;left:0;top:0;right:0;bottom:0;background:#000;opacity:0;transition:opacity 2.5s ease;pointer-events:none;display:flex;align-items:center;justify-content:center;";
  nTxt.style.cssText = "font-family:'Fraunces',serif;font-weight:600;font-size:min(19vw,58vh);color:#F4E9C2;opacity:.14;letter-spacing:-0.02em;white-space:nowrap;";
  nEl.appendChild(nTxt); ov.appendChild(nEl);
  var st = document.createElement("style"); st.textContent = "html.mtn-on body > *:not(#mtn-saver){visibility:hidden !important}"; document.head.appendChild(st);
  ov.addEventListener("pointerdown", function(e){
    e.preventDefault(); e.stopPropagation(); lastAct = Date.now(); wakeMain();
    if (nightOn){ setNight(false); return; }          // dotyk budzi ze snu (nie zamyka wygaszacza)
    if (Date.now() - openedAt < 600) return;
    close();
  }, true);
  ov.addEventListener("pointermove", function(e){
    if (e.pointerType !== "mouse") return;
    if (lastPX >= 0 && Math.hypot(e.clientX - lastPX, e.clientY - lastPY) < 4) return;
    lastPX = e.clientX; lastPY = e.clientY; lastAct = Date.now(); wakeMain(); if (nightOn) setNight(false);
  }, true);
  document.addEventListener("keydown", function(e){ if (!isOpen) return; lastAct = Date.now(); wakeMain(); if (nightOn){ setNight(false); return; } if (e.key === "Escape") close(); });
  window.addEventListener("resize", function(){ if (isOpen) layout(); });
  window.MountainSaver = { setScene: function(a, b){ setScene(a, b); }, getScene: function(){ return [SCN, MON, PH.show ? PH.show.file : ""]; }, open: open, close: close, isOpen: function(){ return isOpen; }, level: function(i){ LV = i; Q = LEVELS[i][0]; GAP = LEVELS[i][1]; layout(); perf.t0 = 0; perf.skip = performance.now() + 1e7; }, dbg: function(){ built = null; try { check(); return "ok " + typeof SUNG + " " + typeof M1; } catch (e) { return String(e.stack).slice(0, 600); } }, state: function(){ return { SEA: SEA, S: S, LOC: LOC, cy: ST.cy, cover: ST.D && ST.D.cover, Q: Q, GAP: GAP, W: W, H: H }; } };
})();
