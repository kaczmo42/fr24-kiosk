/* Realistyczne ikony pogody (własny rysunek): puszyste, objętościowe chmury kłębiaste z miękkim cieniowaniem,
   słońce wtopione w chmury (prześwituje i rozświetla ich brzeg), drobny deszcz, iskrzący śnieg, cienka błyskawica.
   WxIcons.svg(code, { size: 56, sunCol: 'rgb(255,214,70)', night: false, anim: false }) -> tekst <svg> (viewBox 0 0 100 100)
   WxIcons.nightCloud(innerMoonSvg, size) -> noc z przejaśnieniami (księżyc za chmurą) */
(function () {
  var ik = 0, ANIM = false;
  function A(x) { return ANIM ? x : ''; }
  var TONES = {
    light: ['#ffffff', '#f1f5fa', '#cdd8e5', '#a3b2c5'],
    mid:   ['#f4f7fa', '#d6dfe9', '#adbacb', '#7f8fa4'],
    dark:  ['#cfd6e0', '#a4afbd', '#778394', '#4c5667'],
    night: ['#dce3ee', '#aab6c8', '#7b879c', '#515c72']
  };
  function defs(u, tones) {
    var o = '<filter id="' + u + 'bl" x="-10%" y="-10%" width="120%" height="125%"><feGaussianBlur stdDeviation="1.15"/></filter>' +
      '<filter id="' + u + 'b2" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.6"/></filter>' +
      '<filter id="' + u + 'gl" filterUnits="userSpaceOnUse" x="-20" y="-20" width="140" height="140"><feGaussianBlur stdDeviation="3.2"/></filter>';
    tones.forEach(function (t) {
      var c = TONES[t];
      o += '<linearGradient id="' + u + t + 'v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + c[1] + '"/><stop offset=".55" stop-color="' + c[2] + '"/><stop offset="1" stop-color="' + c[3] + '"/></linearGradient><radialGradient id="' + u + t + '" cx="38%" cy="30%" r="78%"><stop offset="0" stop-color="' + c[0] + '"/><stop offset=".55" stop-color="' + c[1] + '"/><stop offset="1" stop-color="' + c[2] + '"/></radialGradient>';
    });
    return '<defs>' + o + '</defs>';
  }
  // chmura: nieregularna, gładka bryła; kształt = zniekształcone (szum) rozmyte elipsy, objętość = oświetlenie z mapy wysokości (feDiffuseLighting)
  var CT = {
    light: ['#ffffff', '#f1f4f8', '#8d9bb0', 0.42, 0.66],
    mid:   ['#f6f8fb', '#dfe6ee', '#7d8aa0', 0.44, 0.6],
    dark:  ['#c4ccd8', '#8f9bad', '#4a5568', 0.55, 0.36],
    night: ['#dbe2ee', '#b1bccd', '#6f7b92', 0.5, 0.46]
  };
  function cloud(u, tone, tx, ty, sc, op) {
    var c = CT[tone] || CT.light, id = u + tone + (Math.abs(tx * 7 + ty * 3) | 0), seed = (Math.abs(tx * 3 + ty) | 0) % 9 + 2;
    var d = '<defs><linearGradient id="' + id + 'g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + c[0] + '"/><stop offset=".5" stop-color="' + c[1] + '"/><stop offset="1" stop-color="' + c[2] + '"/></linearGradient>' +
      '<filter id="' + id + 'f" x="-20%" y="-30%" width="140%" height="160%" color-interpolation-filters="sRGB">' +
      '<feTurbulence type="fractalNoise" baseFrequency="0.055" numOctaves="4" seed="' + seed + '" result="n"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="n" scale="11" xChannelSelector="R" yChannelSelector="G" result="d"/>' +
      '<feGaussianBlur in="d" stdDeviation="1.6" result="shape"/><feGaussianBlur in="shape" stdDeviation="3.6" result="h"/>' +
      '<feDiffuseLighting in="h" surfaceScale="8" diffuseConstant="1.15" lighting-color="#fff" result="lit"><feDistantLight azimuth="235" elevation="52"/></feDiffuseLighting>' +
      '<feComponentTransfer in="lit" result="l2"><feFuncR type="linear" slope="' + c[3] + '" intercept="' + c[4] + '"/><feFuncG type="linear" slope="' + c[3] + '" intercept="' + c[4] + '"/><feFuncB type="linear" slope="' + c[3] + '" intercept="' + (c[4] + 0.01) + '"/></feComponentTransfer>' +
      '<feComposite in="l2" in2="shape" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="m"/><feComposite in="m" in2="shape" operator="in"/></filter></defs>';
    var V = [   // trzy różne, asymetryczne kształty: kłębiasty wierzch, długi niski ogon po lewej, miękka podstawa
      '<ellipse cx="22" cy="72" rx="20" ry="3.5"/><ellipse cx="50" cy="68" rx="40" ry="8"/><ellipse cx="36" cy="58" rx="14" ry="10"/><ellipse cx="52" cy="51" rx="13" ry="12"/><ellipse cx="68" cy="55" rx="17" ry="11"/><ellipse cx="82" cy="64" rx="10" ry="7"/>',
      '<ellipse cx="18" cy="72" rx="16" ry="3"/><ellipse cx="52" cy="68" rx="42" ry="8"/><ellipse cx="30" cy="60" rx="12" ry="8"/><ellipse cx="46" cy="53" rx="16" ry="12"/><ellipse cx="66" cy="50" rx="12" ry="11"/><ellipse cx="80" cy="60" rx="12" ry="8"/>',
      '<ellipse cx="25" cy="72" rx="22" ry="3.5"/><ellipse cx="55" cy="68" rx="38" ry="8"/><ellipse cx="40" cy="60" rx="15" ry="9"/><ellipse cx="58" cy="52" rx="18" ry="12"/><ellipse cx="46" cy="52" rx="8" ry="7"/><ellipse cx="76" cy="60" rx="11" ry="8"/>'
    ];
    var sh = '<g filter="url(#' + id + 'f)" fill="url(#' + id + 'g)"><g transform="translate(0 70) scale(1 1.35) translate(0 -70)">' + V[(seed + ik) % 3] + '</g></g>';
    return d + '<g transform="translate(' + tx + ' ' + ty + ') scale(' + sc + ')" opacity="' + (op || 1) + '">' + sh + '' + '</g>';
  }
  function sunBody(u, cx, cy, R, col, code2) {
    return '<defs><radialGradient id="' + u + 'sg" cx="45%" cy="42%" r="60%"><stop offset="0" stop-color="#fffbe2"/><stop offset=".45" stop-color="' + col + '"/><stop offset="1" stop-color="' + col + '" stop-opacity=".92"/></radialGradient>' +
      '<radialGradient id="' + u + 'sh" cx="50%" cy="50%" r="50%"><stop offset=".42" stop-color="' + col + '" stop-opacity=".6"/><stop offset=".7" stop-color="' + col + '" stop-opacity=".2"/><stop offset="1" stop-color="' + col + '" stop-opacity="0"/></radialGradient></defs>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + (code2 ? R * 1.3 : R * 1.55) + '" fill="url(#' + u + 'sh)"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + R + '" fill="url(#' + u + 'sg)"/>';
  }
  function fine(xs, y0, len, col, w) {   // deszcz: dwie grupy smug przesuwane w dół skokowo (CSS steps, lekko dla procesora)
    function grp(sel, ph) {
      var o = '<g class="' + (ANIM ? 'wxr' : '') + '" style="' + (ANIM ? 'animation-delay:-' + ph + 's' : '') + '" stroke-linecap="round" stroke="' + col + '">';
      xs.forEach(function (x, i) {
        if (i % 2 !== sel) return;
        var l = len * (0.7 + 0.3 * ((i * 5) % 4) / 3), yy = y0 + ((i * 3) % 5) * 2.2;
        o += '<line x1="' + x + '" y1="' + yy.toFixed(1) + '" x2="' + (x - l * 0.28).toFixed(1) + '" y2="' + (yy + l).toFixed(1) + '" stroke-width="' + w + '" opacity="' + (0.35 + 0.45 * ((i * 7) % 5) / 4).toFixed(2) + '"/>';
      });
      return o + '</g>';
    }
    return (ANIM ? '<style>@keyframes wxr{from{transform:translate(0,-7px)}to{transform:translate(-2px,7px)}}.wxr{animation:wxr .8s steps(6) infinite}@keyframes wxs{from{transform:translate(0,-8px)}to{transform:translate(2px,8px)}}.wxs{animation:wxs 3s steps(12) infinite}</style>' : '') + grp(0, 0) + grp(1, 0.4);
  }
  function sparkle(u, n, x0, x1, y0, y1) {   // śnieg: dwie grupy płatków opadają skokowo (CSS steps)
    var gs = ['', ''];
    for (var i = 0; i < n; i++) {
      var a = Math.sin(i * 12.9898 + 1.3) * 43758.5453, b = Math.sin(i * 78.233 + 2.1) * 12345.6789, c = Math.sin(i * 39.346 + 5.7) * 9876.543;
      a -= Math.floor(a); b -= Math.floor(b); c -= Math.floor(c);
      gs[i % 2] += '<circle cx="' + (x0 + a * (x1 - x0)).toFixed(1) + '" cy="' + (y0 + b * (y1 - y0)).toFixed(1) + '" r="' + (0.7 + c * 1.1).toFixed(2) + '" opacity="' + (0.55 + 0.45 * c).toFixed(2) + '"/>';
    }
    return (ANIM ? '<style>@keyframes wxs{from{transform:translate(0,-8px)}to{transform:translate(2px,8px)}}.wxs{animation:wxs 3s steps(12) infinite}</style>' : '') +
      '<g filter="url(#' + u + 'bl)" fill="#fff"><g class="' + (ANIM ? 'wxs' : '') + '">' + gs[0] + '</g><g class="' + (ANIM ? 'wxs' : '') + '" style="' + (ANIM ? 'animation-delay:-1.5s' : '') + '">' + gs[1] + '</g></g>';
  }
  // realistyczna błyskawica: postrzępiony, rozgałęziony kanał (losowe przesunięcie środka odcinka), poświata, migotanie (SMIL)
  function rnd(seed) { var x = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function jag(x1, y1, x2, y2, disp, seed, depth, pts) {
    if (depth === 0) { pts.push([x2, y2]); return; }
    var mx = (x1 + x2) / 2 + (rnd(seed) - 0.5) * disp, my = (y1 + y2) / 2 + (rnd(seed + 9) - 0.5) * disp * 0.3;
    jag(x1, y1, mx, my, disp / 2, seed * 2 + 1, depth - 1, pts); jag(mx, my, x2, y2, disp / 2, seed * 2 + 2, depth - 1, pts);
  }
  function path(x1, y1, x2, y2, disp, seed, depth) { var p = [[x1, y1]]; jag(x1, y1, x2, y2, disp, seed, depth, p); return p.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' '); }
  function boltOne(u, x0, seed, dur, begin) {
    var main = path(x0, 62, x0 - 6 + rnd(seed) * 10, 99, 16, seed, 4);
    var m = main.split(' '), pick = function (i) { return m[Math.min(i, m.length - 1)].split(','); };
    var b1s = pick(5), b2s = pick(10);
    var br1 = path(+b1s[0], +b1s[1], +b1s[0] + 12, +b1s[1] + 14, 8, seed + 3, 3), br2 = path(+b2s[0], +b2s[1], +b2s[0] - 11, +b2s[1] + 11, 7, seed + 5, 3);
    var an = '<animate attributeName="opacity" values="0;0;1;.3;1;.12;.7;0;0" keyTimes="0;.5;.52;.55;.58;.64;.68;.76;1" dur="' + dur + 's" begin="' + begin + 's" repeatCount="indefinite"/>';
    return '<g opacity="' + (ANIM ? 0 : 1) + '">' + A(an) +
      '<g filter="url(#' + u + 'gl)"><polyline points="' + main + '" fill="none" stroke="#7fa9ff" stroke-width="6"/></g>' +
      '<g fill="none" stroke-linejoin="round" stroke-linecap="round"><polyline points="' + main + '" stroke="#cfe0ff" stroke-width="2"/><polyline points="' + main + '" stroke="#fff" stroke-width="0.9"/>' +
      '<polyline points="' + br1 + '" stroke="#cfe0ff" stroke-width="1"/><polyline points="' + br2 + '" stroke="#cfe0ff" stroke-width=".9"/></g></g>';
  }
  function bolt(u) { return boltOne(u, 60, 3, 3.7, 0) + boltOne(u, 42, 7, 5.9, 1.3); }
  function boltFlash(u) {   // rozbłysk chmury przy uderzeniu (warstwa nad chmurą)
    return '<g filter="url(#' + u + 'gl)"><ellipse cx="52" cy="52" rx="30" ry="12" fill="#cfe0ff" opacity="0"><animate attributeName="opacity" values="0;0;.5;.12;.45;0;0" keyTimes="0;.5;.52;.56;.58;.72;1" dur="3.7s" repeatCount="indefinite"/></ellipse></g>';
  }
  function moon(u, cx, cy, r) {   // sierp księżyca z delikatną pulsującą poświatą
    return '<defs><mask id="' + u + 'mk"><rect width="100" height="100" fill="#fff"/><circle cx="' + (cx + r * 0.62) + '" cy="' + (cy - r * 0.3) + '" r="' + (r * 0.88) + '" fill="#000"/></mask>' +
      '<radialGradient id="' + u + 'mg" cx="40%" cy="40%" r="70%"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#cfd6e2"/></radialGradient>' +
      '<radialGradient id="' + u + 'mh" cx="50%" cy="50%" r="50%"><stop offset=".5" stop-color="#dfe8ff" stop-opacity=".35"/><stop offset="1" stop-color="#dfe8ff" stop-opacity="0"/></radialGradient></defs>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 1.5) + '" fill="url(#' + u + 'mh)"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="url(#' + u + 'mg)" mask="url(#' + u + 'mk)"/>';
  }
  function stars(n, x0, x1, y0, y1) {   // migoczące gwiazdki
    var o = '<g fill="#fff">';
    for (var i = 0; i < n; i++) {
      var a = Math.abs(Math.sin(i * 7.3 + 2)), b = Math.abs(Math.sin(i * 3.1 + 5)), d = (2 + a * 2.5).toFixed(1);
      o += '<circle cx="' + (x0 + a * (x1 - x0)).toFixed(1) + '" cy="' + (y0 + b * (y1 - y0)).toFixed(1) + '" r="' + (0.6 + b * 0.7).toFixed(2) + '" opacity=".8">' +
        A('<animate attributeName="opacity" values=".15;1;.15" dur="' + d + 's" begin="-' + (a * 3).toFixed(1) + 's" repeatCount="indefinite"/>') + '</circle>';
    }
    return o + '</g>';
  }
  function svg(code, o) {
    o = o || {}; var size = o.size || 56, col = o.sunCol || 'rgb(255,200,40)', u = 'wi' + (ik++), night = !!o.night, under = '', main = '', over = '', T = night ? 'night' : null;
    var MI = o.moonInner;   // prawdziwy księżyc w aktualnej fazie (wnętrze SVG viewBox 0 0 100 100) zamiast domyślnego sierpa
    function mn(uu, cx, cy, r) { return MI ? '<svg x="' + (cx - r * 1.45) + '" y="' + (cy - r * 1.45) + '" width="' + (r * 2.9) + '" height="' + (r * 2.9) + '" viewBox="0 0 100 100">' + MI + '</svg>' : moon(uu, cx, cy, r); }
    ANIM = o.anim === true;   // animacje tylko na żądanie (panel Aktualnie)
    var back = night ? mn(u, 30, 28, 17) : '';
    if (code === 0) main = night ? mn(u, 48, 48, 26) : sunBody(u, 50, 50, 30, col);
    else if (code === 1 || code === 2) {
      main = night ? defs(u, ['night']) + mn(u, 34, 30, 22) + cloud(u, 'night', 4, -2, 0.95, 0.97) :
        defs(u, ['light']) + sunBody(u, 36, 34, 30, col, 1) + cloud(u, 'light', 4, 0, 0.95, 0.97) +
        '<defs><radialGradient id="' + u + 'wg"><stop offset="0" stop-color="' + col + '" stop-opacity=".4"/><stop offset="1" stop-color="' + col + '" stop-opacity="0"/></radialGradient></defs><circle cx="46" cy="52" r="24" fill="url(#' + u + 'wg)"/>';
      if (night) over = stars(4, 55, 92, 8, 40);
    }
    else if (code === 45 || code === 48) {
      var bars = [[50, 70, 40, 5], [44, 80, 34, 5], [54, 90, 42, 5]].map(function (b) { return '<ellipse cx="' + b[0] + '" cy="' + b[1] + '" rx="' + b[2] + '" ry="' + b[3] + '" fill="rgba(214,224,236,.7)"/>'; }).join('');
      main = defs(u, [T || 'light']) + back + cloud(u, T || 'light', 4, -6, 0.88, 0.95) + '<g filter="url(#' + u + 'b2)">' + bars + '</g>';
    }
    else if (code >= 51 && code <= 57) { under = fine([20,25,30,35,40,45,50,55,60,65,70,75,80,85], 52, 24, '#cfe4fa', 0.9); main = defs(u, [T || 'mid']) + back + cloud(u, T || 'mid', 4, -4, 0.9); }
    else if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) { under = fine([18,23,28,33,38,43,48,53,58,63,68,73,78,83,88], 50, 34, '#bcd8f7', 1); main = defs(u, [T || 'dark']) + back + cloud(u, T || 'dark', 4, -6, 0.9); }
    else if ((code >= 71 && code <= 77) || code === 85 || code === 86) { under = sparkle(u, 50, 14, 90, 54, 99); main = defs(u, [T || 'mid']) + back + cloud(u, T || 'mid', 4, -6, 0.9); }
    else if (code >= 95) { under = fine([22, 30, 38, 76, 84], 50, 30, '#a9d0f7', 0.9) + bolt(u); over = boltFlash(u); main = defs(u, [T || 'dark']) + back + cloud(u, T || 'dark', 4, -8, 0.9); }
    else main = defs(u, [T || 'mid']) + back + cloud(u, T || 'mid', -2, -3, 1.0);
    var NS = ' xmlns="http://www.w3.org/2000/svg"', VB = ' viewBox="0 0 100 100"';
    if (!ANIM || !(under || over)) {
      return '<svg width="' + size + '" height="' + size + '"' + VB + NS + '>' + defs(u, []) + under + main + over + '</svg>';
    }
    var W = typeof size === 'number' ? size + 'px' : size;
    var base = '<svg width="100%" height="100%"' + VB + NS + '>' + defs(u, []) + main + '</svg>';
    var lay = 'position:absolute;left:0;top:0;width:100%;height:100%;';
    var num = typeof size === 'number';   // liczba: rozmiar nadaje niewidoczny SVG (słucha CSS strony), tekst (np. 100%): rozmiar kontenera
    return '<span style="position:relative;display:inline-block;line-height:0;vertical-align:top' + (num ? '' : ';width:' + W + ';height:' + W) + '">' +
      (num ? '<svg width="' + size + '" height="' + size + '"' + VB + NS + ' style="visibility:hidden"></svg>' : '') +
      (under ? '<svg style="' + lay + '"' + VB + NS + '>' + defs(u, []) + under + '</svg>' : '') +
      '<img alt="" style="' + lay + '" src="data:image/svg+xml;charset=utf-8,' + encodeURIComponent(base) + '">' +
      (over ? '<svg style="' + lay + '"' + VB + NS + '>' + defs(u, []) + over + '</svg>' : '') + '</span>';
  }
  function nightCloud(moonInner, size) { return svg(2, { size: size, night: true }); }
  window.WxIcons = { svg: svg, nightCloud: nightCloud, setAnim: function (v) { ANIM = !!v; } };
})();
