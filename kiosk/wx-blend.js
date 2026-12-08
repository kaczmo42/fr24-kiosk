/* Zgodny odczyt zachmurzenia z kilku modeli pogodowych (ECMWF, ICON-EU, ICON-D2, ARPEGE/AROME, GFS, UKMO).
   Jeden model potrafi się mylić (np. pokazać szczelne zachmurzenie, gdy słońce przebija przez cienkie chmury),
   więc bierzemy medianę. Chmury niskie, średnie i wysokie liczą się wg zachmurzenia łącznego (ostrożnie ze słońcem),
   a OPADY (tylko przy prawdopodobieństwie >= 50%) mają pierwszeństwo: jeśli co najmniej 2 modele (albo mediana) dają opad >= 0,1 mm/h, godzina dostaje kod mżawki/deszczu,
   nigdy słońca ani "słońca przez chmury".
   API: WxBlend.get(lat, lon) -> Promise<{eff, code, n}|null>;  WxBlend.refine(lat, lon, obj, codeKey, clKey) */
(function () {
  var MODELS = ["ecmwf_ifs025", "icon_eu", "icon_d2", "meteofrance_seamless", "gfs_seamless", "ukmo_seamless"];
  var cache = {}, pending = {}, TTL = 5 * 60 * 1000;
  function eff(low, mid, high) { low = low || 0; var up = Math.max(mid || 0, high || 0); return low + (100 - low) * 0.85 * up / 100; }
  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); var n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : null; }
  function codeFor(e) { return e < 5 ? 0 : e < 22 ? 1 : e < 50 ? 2 : 3; }
  function rainCode(mm, t) { var tt = (t != null ? t : (metV ? metV.temp : null)); if (tt != null && tt <= 1) return mm < 1 ? 71 : mm < 4 ? 73 : 75; return mm < 0.3 ? 51 : mm < 1 ? 61 : mm < 4 ? 63 : 65; }   // mżawka / słaby / umiarkowany / silny deszcz
  var PP_MIN = 50;   // opady (deszcz/mżawka) pokazujemy dopiero od tego prawdopodobieństwa, %
  function isRain(c) { return (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || (c >= 71 && c <= 77) || c === 85 || c === 86; }   // opady: deszcz i sniegu
  function key(lat, lon) { return (+lat).toFixed(2) + "," + (+lon).toFixed(2); }
  // METAR EPWR i stacja IMGW Wrocław opisują tylko okolicę lotniska: dla innej lokalizacji nie nadpisują temperatury ani pogody
  var OBS_LAT = 51.1094, OBS_LON = 16.8803, OBS_KM = 25;
  function nearObs(lat, lon) { var dy = (lat - OBS_LAT) * 111.2, dx = (lon - OBS_LON) * 111.2 * Math.cos(lat * Math.PI / 180); return Math.sqrt(dx * dx + dy * dy) <= OBS_KM; }
  function get(lat, lon) {
    var k = key(lat, lon), c = cache[k];
    if (c && Date.now() - c.t < TTL) return Promise.resolve(c.b);
    if (pending[k]) return pending[k];
    var url = "https://api.open-meteo.com/v1/forecast?latitude=" + lat + "&longitude=" + lon +
      "&hourly=cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation&models=" + MODELS.join(",") + "&timezone=auto&forecast_days=2";
    var ctl = new AbortController(), to = setTimeout(function () { ctl.abort(); }, 9000);
    pending[k] = fetch(url, { signal: ctl.signal, cache: "no-store" }).then(function (r) { clearTimeout(to); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) {
        var h = d.hourly, loc = new Date(Date.now() + (d.utc_offset_seconds || 0) * 1000).toISOString().slice(0, 13), ix = -1;
        for (var i = 0; i < h.time.length; i++) if (String(h.time[i]).slice(0, 13) === loc) { ix = i; break; }
        if (ix < 0) throw new Error("brak godziny");
        function at(j) {
          var vals = [], pr = [];
          MODELS.forEach(function (m) {
            var pp = h["precipitation_" + m]; if (pp && pp[j] != null) pr.push(pp[j]);
            var lo = h["cloud_cover_low_" + m], mi = h["cloud_cover_mid_" + m], hi = h["cloud_cover_high_" + m];
            if (lo && mi && hi && lo[j] != null && mi[j] != null && hi[j] != null) vals.push(eff(lo[j], mi[j], hi[j]));
          });
          if (vals.length < 3) return null;
          var e = median(vals), mm = pr.length ? median(pr) : 0, votes = pr.filter(function (x) { return x >= 0.2; }).length;
          var wet = pr.length >= 3 && (mm >= 0.3 || votes >= 4), mx = pr.length ? Math.max.apply(null, pr) : 0;
          var code = wet ? rainCode(Math.max(mm, mx * 0.5)) : codeFor(e);
          return { eff: Math.round(wet ? Math.max(e, 85) : e), code: code, n: vals.length, wet: wet, dry: codeFor(e), effDry: Math.round(e), prob: pr.length >= 3 ? Math.round(100 * votes / pr.length) : 0 };
        }
        var b = at(ix), all = {}, dry = {}, probM = {}, off = d.utc_offset_seconds || 0;
        for (var j = 0; j < h.time.length; j++) { var bj = at(j); if (bj) { var ek = Math.round((Date.parse(h.time[j] + "Z") - off * 1000) / 3600000); all[ek] = bj.code; dry[ek] = bj.dry; probM[ek] = bj.prob; } }
        cache[k] = { t: Date.now(), b: b, all: all, dry: dry, prob: probM }; delete pending[k]; return b;
      })
      .catch(function () { clearTimeout(to); delete pending[k]; return null; });
    return pending[k];
  }
  function refine(lat, lon, obj, ck, lk) {
    function ap(b, met) {
      if (b && b.prob != null) obj.pp = Math.max(obj.pp || 0, b.prob);
      var mf = !!(met && met.fresh);
      if (mf && met.code >= 45) { obj[ck] = met.code; obj[lk] = 90; return; }   // METAR: opad / mgła / burza teraz
      var pp = obj.pp, low = ((pp != null && pp < PP_MIN && !obj.real) || mf);   // METAR bez zjawisk = brak opadu teraz
      if (obj[ck] == null) return;
      if (low && isRain(obj[ck])) { obj[ck] = b ? b.dry : codeFor(obj[lk] != null ? obj[lk] : 80); if (b) obj[lk] = b.effDry; }
      else if (b && (obj[ck] <= 3 || (b.wet && obj[ck] < 51))) { var useWet = b.wet && !low; obj[ck] = useWet ? b.code : b.dry; obj[lk] = useWet ? b.eff : b.effDry; }
      // METAR widzi tylko chmury niskie (CAVOK != czyste niebo): może podnieść zachmurzenie, nigdy go nie obniża
      if (mf && obj[ck] <= 3 && met.cov > obj[ck]) { obj[ck] = met.cov; obj[lk] = Math.max(obj[lk] || 0, met.cl); }
    }
    var near = nearObs(lat, lon), c = cache[key(lat, lon)]; if (c && c.b) ap(c.b, near ? metV : null);
    Promise.all([get(lat, lon), imgw(), metar()]).then(function (r) {
      var o = near ? r[1] : null, mt = near ? r[2] : null; obj.real = !!(o && o.rfresh && o.mm > 0);
      if (!(mt && mt.fresh) && obj.real && obj[ck] != null && obj[ck] < 51) { if (r[0] && r[0].prob != null) obj.pp = Math.max(obj.pp || 0, r[0].prob); obj[ck] = rainCode(Math.min(o.mm, 1.5)); obj[lk] = 90; return; }
      ap(r[0], mt);
    });
  }
  // poprawia kody pogody (tylko 0-3, czyli bez opadów/mgły) w odpowiedzi Open-Meteo: godzinowych i dziennych (południe)
  function patch(lat, lon, w) {
    return Promise.all([get(lat, lon), imgw(), metar()]).then(function (rr) {
      var near = nearObs(lat, lon), obs = near ? rr[1] : null, met = near ? rr[2] : null, real = !!(obs && obs.rfresh && obs.mm > 0);
      function applyObs(C) {
        if (!C) return;
        if (met && met.fresh) {   // obserwacja z lotniska Strachowice (METAR)
          if (met.code >= 45) C.weather_code = met.code;   // opad / mgła / burza teraz
          else {
            if (isRain(C.weather_code)) C.weather_code = (c && c.b) ? c.b.dry : 3;   // METAR bez zjawisk = nie pada
            if (C.weather_code <= 3 && met.cov > C.weather_code) C.weather_code = met.cov;   // METAR widzi tylko niskie chmury: może tylko podnieść zachmurzenie
          }
        }
        if (obs && obs.tfresh && !isNaN(obs.temp)) { C.temperature_2m = obs.temp; if (!isNaN(obs.hum)) C.relative_humidity_2m = obs.hum; }   // pomiar IMGW
      }
      var c = cache[key(lat, lon)]; if (!c || !c.all || !w) { if (w) applyObs(w.current); return w; }
      var off = w.utc_offset_seconds || 0;
      function look(iso) { var ep = Math.round((Date.parse(iso + "Z") - off * 1000) / 3600000); return c.all[ep]; }
      try {
        function lookD(iso) { var ep = Math.round((Date.parse(iso + "Z") - off * 1000) / 3600000); return c.dry ? c.dry[ep] : undefined; }
        var H = w.hourly, D = w.daily, C = w.current;
        var pm = c.prob || {};
        if (H && H.time && H.precipitation_probability) H.time.forEach(function (t, i) { var v = pm[Math.round((Date.parse(t + "Z") - off * 1000) / 3600000)]; if (v != null && v > (H.precipitation_probability[i] || 0)) H.precipitation_probability[i] = v; });
        if (D && D.time && D.precipitation_probability_max && H && H.time && H.precipitation_probability) D.time.forEach(function (t, i) { var mx = D.precipitation_probability_max[i] || 0; H.time.forEach(function (ht, j) { if (String(ht).slice(0, 10) === t && H.precipitation_probability[j] > mx) mx = H.precipitation_probability[j]; }); D.precipitation_probability_max[i] = mx; });
        if (H && H.time && H.weather_code) H.time.forEach(function (t, i) {
          var pp = H.precipitation_probability ? H.precipitation_probability[i] : null, low = (pp != null && pp < PP_MIN), d = lookD(t);
          if (low && isRain(H.weather_code[i])) H.weather_code[i] = (d !== undefined ? d : 3);
          var v = look(t);
          if (v !== undefined && H.weather_code[i] <= 3) H.weather_code[i] = (low && isRain(v) && d !== undefined) ? d : v;
          if (pp != null && pp >= 55 && H.weather_code[i] <= 2) H.weather_code[i] = 3;
        });
        if (D && D.time && D.weather_code) D.time.forEach(function (t, i) {
          var pp = D.precipitation_probability_max ? D.precipitation_probability_max[i] : null, low = (pp != null && pp < PP_MIN), d = lookD(t + "T12:00");
          if (low && isRain(D.weather_code[i])) D.weather_code[i] = (d !== undefined ? d : 3);
          var v = look(t + "T12:00");
          if (v !== undefined && D.weather_code[i] <= 3) D.weather_code[i] = (low && isRain(v) && d !== undefined) ? d : v;
        });
        if (C) {
          var cpp = null;
          if (H && H.time && H.precipitation_probability && C.time) { var pre = String(C.time).slice(0, 13); for (var q = 0; q < H.time.length; q++) if (String(H.time[q]).slice(0, 13) === pre) { cpp = H.precipitation_probability[q]; break; } }
          var clow = (cpp != null && cpp < PP_MIN && !real);
          if (c.b && (C.weather_code <= 3 || (c.b.wet && C.weather_code < 51))) C.weather_code = (c.b.wet && clow) ? c.b.dry : c.b.code;
          if (clow && isRain(C.weather_code)) C.weather_code = c.b ? c.b.dry : 3;
          if (real && C.weather_code < 51) C.weather_code = rainCode(Math.min(obs.mm, 1.5));   // stacja IMGW raportuje opad
          if (!clow && C.precipitation >= 0.1 && C.weather_code < 51) C.weather_code = rainCode(C.precipitation, C.temperature_2m);   // realny opad teraz (tylko przy wysokim prawdopodobieństwie)
          applyObs(C);
        }
      } catch (e) {}
      return w;
    });
  }
  // METAR EPWR (Wrocław-Strachowice, co 30 min): rzeczywiste zachmurzenie i zjawiska (deszcz, mżawka, mgła).
  // Bezpośrednio z aviationweather.gov; gdy przeglądarka blokuje CORS (FR24) - przez lokalny serwer :5070/system/metar.
  var metV = null, metT = 0;
  function metParse(arr) {
    var m = arr && arr[0]; if (!m) return null;
    var age = (Date.now() - (m.obsTime || 0) * 1000) / 60000;
    var rank = { SKC: 0, CLR: 0, NSC: 0, NCD: 0, CAVOK: 0, FEW: 1, SCT: 2, BKN: 2, OVC: 3, VV: 3 }, pct = [0, 20, 45, 90], cov = 0;
    (m.clouds || []).forEach(function (c) { var r = rank[c.cover]; if (r != null && r > cov) cov = r; });
    if (!(m.clouds && m.clouds.length) && m.cover && rank[m.cover] != null) cov = rank[m.cover];
    var wx = String(m.wxString || "").toUpperCase(), code = cov;
    if (/TS/.test(wx)) code = 95; else if (/SN|SG|PL|GS/.test(wx)) code = 71; else if (/DZ/.test(wx)) code = 51;
    else if (/\+RA/.test(wx)) code = 65; else if (/-RA/.test(wx)) code = 61; else if (/RA|SH/.test(wx)) code = 63; else if (/FG/.test(wx)) code = 45;
    return { code: code, cov: cov, cl: pct[cov], wx: wx, temp: m.temp, fresh: age > -10 && age < 60 };
  }
  function metar() {
    if (Date.now() - metT < 5 * 60 * 1000) return Promise.resolve(metV);
    metT = Date.now();
    var u = "https://aviationweather.gov/api/data/metar?ids=EPWR&format=json&hours=2";
    return fetch(u, { cache: "no-store" }).then(function (r) { return r.json(); })
      .catch(function () { return fetch("http://127.0.0.1:5070/system/metar", { cache: "no-store" }).then(function (r) { return r.json(); }); })
      .then(function (a) { metV = metParse(a); return metV; }).catch(function () { return null; });
  }
  // obserwacja IMGW (stacja Wrocław): realny opad ma pierwszeństwo przed prognozą; błąd/CORS = po cichu pomijamy
  var imgwT = 0, imgwV = null;
  function imgw() {
    if (Date.now() - imgwT < 5 * 60 * 1000) return Promise.resolve(imgwV);
    imgwT = Date.now();
    return fetch("https://danepubliczne.imgw.pl/api/data/synop/station/wroclaw", { cache: "no-store" }).then(function (r) { return r.json(); })
      .then(function (d) { var ts = Date.parse(String(d.data_pomiaru) + "T" + String(d.godzina_pomiaru).padStart(2, "0") + ":00:00"); imgwV = { mm: parseFloat(d.suma_opadu) || 0, t: d.godzina_pomiaru, temp: parseFloat(d.temperatura), hum: parseFloat(d.wilgotnosc_wzgledna), pres: parseFloat(d.cisnienie), rfresh: !isNaN(ts) && (Date.now() - ts) < 70 * 60 * 1000 && (Date.now() - ts) > -3600 * 1000, fresh: !isNaN(ts) && (Date.now() - ts) < 2 * 3600 * 1000 && (Date.now() - ts) > -3600 * 1000, tfresh: !isNaN(ts) && (Date.now() - ts) < 4 * 3600 * 1000 && (Date.now() - ts) > -3600 * 1000 }; return imgwV; }).catch(function () { return null; });
  }
  window.WxBlend = { get: get, refine: refine, patch: patch, imgw: imgw, metar: metar, rainCode: rainCode };
})();
