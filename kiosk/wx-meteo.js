/* Wspólny fallback pogody.
   api.open-meteo.com potrafi zwrócić 429 (dobowy limit zapytań na IP) i wtedy
   wszystkie panele pogody zostawały bez danych. Ten moduł udostępnia
   wxMeteoFetch(url, opts) — woła open-meteo, a gdy się nie uda, pobiera to
   samo z OpenWeatherMap i zwraca ODPOWIEDŹ W FORMACIE open-meteo, więc kod
   ekranów (ikony, opisy WMO, układy) nie wymaga żadnych zmian. */
(function(){
  var KEY = 'TWOJ_KLUCZ_OPENWEATHERMAP';
  var BASE = 'https://api.openweathermap.org/data/2.5/';

  function wmo(id){
    if (id >= 200 && id < 300) return id >= 211 ? 96 : 95;
    if (id >= 300 && id < 400) return id < 310 ? 51 : 53;
    if (id >= 500 && id < 600){
      if (id === 500) return 61;
      if (id === 501) return 63;
      if (id === 511) return 66;
      if (id >= 502 && id <= 504) return 65;
      if (id >= 520 && id <= 522) return 80;
      if (id >= 523) return 82;
      return 61;
    }
    if (id >= 600 && id < 700) return id <= 602 ? 73 : 71;
    if (id >= 700 && id < 800) return 45;
    if (id === 800) return 0;
    if (id === 801) return 1;
    if (id === 802) return 2;
    return 3;
  }
  function p2(n){ return (n < 10 ? '0' : '') + n; }
  function stamp(d, withTime){
    var s = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    return withTime ? s + 'T' + p2(d.getHours()) + ':' + p2(d.getMinutes()) : s;
  }
  function kmh(v){ return Math.round((v || 0) * 3.6); }
  function precipOf(st){
    return (st.rain && st.rain['3h']) || (st.snow && st.snow['3h']) || 0;
  }

  function build(lat, lon, days){
    var q = 'lat=' + lat + '&lon=' + lon + '&units=metric&lang=pl&appid=' + KEY;
    return Promise.all([
      fetch(BASE + 'weather?' + q).then(function(r){ if (!r.ok) throw new Error('OWM ' + r.status); return r.json(); }),
      fetch(BASE + 'forecast?' + q).then(function(r){ if (!r.ok) throw new Error('OWM ' + r.status); return r.json(); })
    ]).then(function(res){
      var cur = res[0], fc = res[1], now = new Date();

      var steps = (fc.list || []).map(function(st){
        return {
          t: new Date(st.dt * 1000),
          temp: st.main.temp,
          rh: st.main.humidity,
          code: wmo(st.weather[0].id),
          pop: Math.round((st.pop || 0) * 100),
          cl: (st.clouds && st.clouds.all) || 0,
          spd: kmh(st.wind && st.wind.speed),
          gst: kmh(st.wind && st.wind.gust),
          dir: st.wind ? st.wind.deg : 0,
          pr: precipOf(st),
          icon: String(st.weather[0].icon)
        };
      });
      if (!steps.length) throw new Error('brak prognozy');

      // najbliższy krok "w tył" — OWM daje co 3 h, a ekrany czytają tablice
      // godzinowe indeksem godziny, więc budujemy pełny, ciągły ciąg godzin
      function pick(t){
        var best = steps[0];
        for (var i = 0; i < steps.length; i++){
          if (steps[i].t.getTime() <= t.getTime()) best = steps[i]; else break;
        }
        return best;
      }

      var H = { time: [], temperature_2m: [], weather_code: [], precipitation_probability: [], is_day: [],
                wind_speed_10m: [], wind_gusts_10m: [], wind_direction_10m: [], cloud_cover: [],
                relative_humidity_2m: [], precipitation: [] };

      var nDays = Math.max(1, Math.min(days || 3, 5));
      var start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      var totalH = nDays * 24;
      for (var h = 0; h < totalH; h++){
        var t = new Date(start.getTime() + h * 3600 * 1000);
        var s = pick(t);
        H.time.push(stamp(t, true));
        H.temperature_2m.push(s.temp);
        H.weather_code.push(s.code);
        H.precipitation_probability.push(s.pop);
        H.is_day.push(s.icon.indexOf('n') > -1 ? 0 : 1);
        H.wind_speed_10m.push(s.spd);
        H.wind_gusts_10m.push(s.gst);
        H.wind_direction_10m.push(s.dir);
        H.cloud_cover.push(s.cl);
        H.relative_humidity_2m.push(s.rh);
        H.precipitation.push(s.pr);
      }

      // agregacja dzienna z rzeczywistych kroków 3-godzinnych
      var byDay = {}, order = [];
      steps.forEach(function(s){
        var key = stamp(s.t, false);
        if (!byDay[key]){
          byDay[key] = { max: -99, min: 99, pop: 0, cl: 0, n: 0, wmax: 0, gmax: 0, pr: 0, noon: null, dir: null };
          order.push(key);
        }
        var d = byDay[key];
        d.max = Math.max(d.max, s.temp);
        d.min = Math.min(d.min, s.temp);
        d.pop = Math.max(d.pop, s.pop);
        d.cl += s.cl; d.n++;
        d.wmax = Math.max(d.wmax, s.spd);
        d.gmax = Math.max(d.gmax, s.gst);
        d.pr += s.pr;
        if (s.t.getHours() === 12 && d.noon === null){ d.noon = s.code; d.dir = s.dir; }
      });

      var keys = order.sort().slice(0, nDays);
      // OWM nie podaje wschodu/zachodu dla kolejnych dni — bierzemy dzisiejszy
      // (w grudniu różnica to minuta-dwie) i wyliczamy z niego długość dnia
      var sr = cur.sys && cur.sys.sunrise ? new Date(cur.sys.sunrise * 1000) : now;
      var ss = cur.sys && cur.sys.sunset ? new Date(cur.sys.sunset * 1000) : now;
      var sunSec = Math.max(0, Math.round((ss - sr) / 1000));

      return {
        utc_offset_seconds: cur.timezone || 0,
        current: {
          time: stamp(now, true),
          temperature_2m: cur.main.temp,
          apparent_temperature: cur.main.feels_like,
          relative_humidity_2m: cur.main.humidity,
          wind_speed_10m: kmh(cur.wind && cur.wind.speed),
          wind_gusts_10m: kmh(cur.wind && cur.wind.gust),
          wind_direction_10m: cur.wind ? cur.wind.deg : 0,
          weather_code: wmo(cur.weather[0].id),
          is_day: String(cur.weather[0].icon).indexOf('n') > -1 ? 0 : 1,
          cloud_cover: (cur.clouds && cur.clouds.all) || 0,
          pressure_msl: cur.main.pressure,
          precipitation: (cur.rain && cur.rain['1h']) || (cur.snow && cur.snow['1h']) || 0
        },
        hourly: H,
        daily: {
          time: keys,
          weather_code: keys.map(function(k){ return byDay[k].noon != null ? byDay[k].noon : 3; }),
          temperature_2m_max: keys.map(function(k){ return byDay[k].max; }),
          temperature_2m_min: keys.map(function(k){ return byDay[k].min; }),
          precipitation_probability_max: keys.map(function(k){ return byDay[k].pop; }),
          precipitation_sum: keys.map(function(k){ return Math.round(byDay[k].pr * 10) / 10; }),
          sunrise: keys.map(function(){ return stamp(sr, true); }),
          sunset: keys.map(function(){ return stamp(ss, true); }),
          sunshine_duration: keys.map(function(k){
            var avg = byDay[k].cl / Math.max(1, byDay[k].n);
            return Math.round(sunSec * (1 - avg / 100));
          }),
          wind_speed_10m_max: keys.map(function(k){ return byDay[k].wmax; }),
          wind_gusts_10m_max: keys.map(function(k){ return byDay[k].gmax; }),
          wind_direction_10m_dominant: keys.map(function(k){ return byDay[k].dir != null ? byDay[k].dir : 0; })
        }
      };
    });
  }

  window.wxMeteoFetch = function(url, opts){
    return fetch(url, opts || {}).then(function(r){
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r;
    }).catch(function(){
      var m = /latitude=(-?[0-9.]+)/.exec(url);
      var n = /longitude=(-?[0-9.]+)/.exec(url);
      var dm = /forecast_days=(\d+)/.exec(url);
      var lat = m ? parseFloat(m[1]) : 51.1272;
      var lon = n ? parseFloat(n[1]) : 16.8778;
      var days = dm ? parseInt(dm[1], 10) : 3;
      return build(lat, lon, days).then(function(data){
        return { ok: true, status: 200, json: function(){ return Promise.resolve(data); } };
      });
    });
  };
})();
