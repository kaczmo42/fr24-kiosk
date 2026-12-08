/* Wskaźniki VU / widmo na pełnym ekranie (silnik przeniesiony ze stacji Volumio). Źródło: strumień /vu serwera pilota (podsłuch tego, co gra). */
(function(){
'use strict';
var vuCv = document.createElement('canvas'); vuCv.id = 'vu-canvas';
vuCv.style.cssText = 'display:none;position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147482900;opacity:0;pointer-events:none;transition:opacity .9s ease;background:#000';
document.body.appendChild(vuCv);
function sizeVu(){ vuCv.width = window.innerWidth; vuCv.height = window.innerHeight; }
sizeVu(); window.addEventListener('resize', function(){ sizeVu(); if (typeof vuGeom !== 'undefined') vuGeom = null; });
var vuToastEl = document.createElement('div');
vuToastEl.style.cssText = 'position:fixed;left:50%;bottom:70px;transform:translateX(-50%);background:rgba(10,12,16,.88);color:#e8dcc0;padding:10px 18px;border-radius:10px;font:600 22px sans-serif;z-index:2147482950;opacity:0;transition:opacity .25s;pointer-events:none';
document.body.appendChild(vuToastEl);
var vuToastT = null;
function vuToast(t){ vuToastEl.textContent = t; vuToastEl.style.opacity = 1; clearTimeout(vuToastT); vuToastT = setTimeout(function(){ vuToastEl.style.opacity = 0; }, 2200); }
        const VU_URL = 'http://127.0.0.1:5070/vu';
        const VU_REF_DBFS = -8;                      // stałe 0 VU w dBFS (RMS) - używane, gdy VU_AUTO = false
        const VU_AUTO = true;                        // automatyczna kalibracja: 0 VU = średni poziom utworu + VU_AVG_AT dB
        const VU_AVG_AT = 10;                         // średnia głośność utworu wskazuje ok. -6 VU, szczyty dochodzą do ok. 0 (mniejsza czułość: rzadziej pełne wychylenie)
        const VU_DELAY_MS = 400;                     // opóźnienie wskaźników, żeby zgrać je z dźwiękiem opóźnionym przez Bluetooth
        const VU_AVG_TAU = 15;                       // s - jak szybko kalibracja nadąża za zmianą głośności utworu
        let vuAvgDb = null, vuAvgN = 0;
        function vuRef() { return (VU_AUTO && vuAvgDb !== null) ? Math.max(-24, Math.min(-1, vuAvgDb + VU_AVG_AT)) : VU_REF_DBFS; }
        const VU_MARKS = [[-20, 0.00], [-10, 0.27], [-7, 0.40], [-5, 0.50], [-3, 0.61], [-2, 0.67], [-1, 0.73], [0, 0.79], [1, 0.86], [2, 0.93], [3, 1.00]];
        const VU_LABELS = [-20, -10, -7, -5, -3, 0, 3];
        const VU_A0 = -48 * Math.PI / 180, VU_A1 = 48 * Math.PI / 180;   // zakres wychylenia wskazówki
        const vuCanvas = document.getElementById('vu-canvas'); const vuCtx = vuCanvas.getContext('2d');
        let vuSource = null, vuRaf = null, vuRunning = false, vuLast = 0, vuGeom = null, vuFace = null;
        const vuAmp = [0, 0], vuTgt = [0, 0], vuLamp = [0, 0];

        // ===== WYBÓR STYLU WSKAŹNIKÓW VU (przycisk pod BT, zapamiętywany) =====
        const VU_STYLES = ['studio', 'rta', 'ppm', 'gold', 'amp', 'mac', 'dial', 'led', 'bars', 'spec', 'wave', 'ring', 'mirror', 'dots', 'neon', 'sun', 'vfd', 'orb', 'spheres', 'aurora', 'fountain', 'tunnel', 'galaxy', 'strings', 'ripples', 'candy', 'none'];
        const VU_NAMES = { gold: 'Złote wskaźniki VU', amp: 'Kremowe okrągłe zegary (styl wzmacniacza)', mac: 'Szerokie niebieskie wskaźniki na czarnym szkle (styl hi-fi)', dial: 'Okrągłe zegary neonowe', led: 'Paski LED poziome', bars: 'Słupki LED pionowe', spec: 'Analizator widma (słupki)', wave: 'Neonowa fala widma', ring: 'Okrągłe widmo', none: 'Bez efektu VU (góry i pogoda)' };
        VU_NAMES.mirror = 'Lustrzane widmo (ogień)'; VU_NAMES.dots = 'Matryca punktowa'; VU_NAMES.neon = 'Neonowa krzywa widma'; VU_NAMES.sun = 'Słońce (promienie widma)'; VU_NAMES.vfd = 'Wyświetlacz VFD z odbiciem';
        VU_NAMES.orb = 'Świecąca kula z kolcami widma'; VU_NAMES.spheres = 'Rząd błyszczących kul'; VU_NAMES.aurora = 'Zorza polarna'; VU_NAMES.fountain = 'Fontanna iskier'; VU_NAMES.tunnel = 'Tunel pulsujących pierścieni'; VU_NAMES.galaxy = 'Wirująca galaktyka'; VU_NAMES.strings = 'Drgające struny'; VU_NAMES.ripples = 'Fale na wodzie'; VU_NAMES.candy = 'Tęczowe kapsuły';
        VU_NAMES.studio = 'Studio: poziomy L/R + analizator'; VU_NAMES.rta = 'Analizator widma 1/3 oktawy'; VU_NAMES.ppm = 'Miernik szczytowy (drabinki L/R)';
        let vuStyle = 'gold';
        try { const sv = localStorage.getItem('fr24VuStyle'); if (VU_STYLES.indexOf(sv) >= 0) vuStyle = sv; } catch (e) {}
        const VU_PAL = {
            gold: { bg: '#0a0805', glow: 'rgba(60,40,15,0.25)', bezel: '#1a1510', rim: '#4a3d2a', f0: '#fdf1c4', f1: '#efd68a', f2: '#bf9640', ink: '#2b2012', red: '#9b1c1c', redArc: '#c62828', needle: '#120e08' },
            dial: { bg: '#030605', glow: 'rgba(20,80,50,0.25)', bezel: '#0a0f0d', rim: '#3b4f48', f0: '#1d2e28', f1: '#0f1a16', f2: '#070d0b', ink: '#7dffb0', red: '#ff5d5d', redArc: '#ff3b3b', needle: '#ffd166' },
            mac:  { bg: '#020304', glow: 'rgba(20,90,120,0.28)', bezel: '#050607', rim: '#aeb7bd', f0: '#1d8fb0', f1: '#0c4a63', f2: '#051c28', ink: '#e6f9ff', red: '#ff6b5e', redArc: '#ff5a4d', needle: '#ffffff' },
            amp:  { bg: '#050505', glow: 'rgba(40,40,40,0.30)', bezel: '#0c0c0c', rim: '#c9a227', f0: '#fbf7ea', f1: '#ece4cd', f2: '#cdc19c', ink: '#1a1a1a', red: '#b3261e', redArc: '#c62828', needle: '#b3261e' }
        };
        const VU_GEO = {
            gold: { asp: 1.5, a0: -48, a1: 48, py: 1.12, rr: 0.80, round: false },
            mac:  { asp: 2.0, a0: -50, a1: 50, py: 1.32, rr: 1.10, round: false },
            amp:  { asp: 1.0, a0: -135, a1: 135, round: true },
            dial: { asp: 1.0, a0: -135, a1: 135, round: true }
        };
        function vuGeo() { return VU_GEO[vuStyle] || VU_GEO.gold; }
        function vuClipPath(c, x, y, w, h) { if (vuGeo().round) { c.beginPath(); c.arc(x + w / 2, y + h / 2, h / 2, 0, 6.2832); } else { rrect(c, x, y, w, h, 8); } }
        function vuPal() { return VU_PAL[vuStyle] || VU_PAL.gold; }
        function vuMacDecor(c, W, H) {
            // czarne szkło: delikatny połysk u góry + cienka srebrna listwa
            const g = c.createLinearGradient(0, 0, 0, H * 0.55); g.addColorStop(0, 'rgba(255,255,255,0.07)'); g.addColorStop(1, 'rgba(255,255,255,0)');
            c.fillStyle = g; c.fillRect(0, 0, W, H * 0.55);
            c.lineWidth = 2; c.strokeStyle = 'rgba(174,183,189,0.75)'; rrect(c, 48, 8, W - 56, H - 16, 12); c.stroke();
            c.lineWidth = 1; c.strokeStyle = 'rgba(60,170,210,0.35)'; rrect(c, 54, 14, W - 68, H - 28, 8); c.stroke();
        }
        function vuAmpDecor(c, W, H) {
            // czarna „skóra" panelu: drobne rozjaśnione punkty + złota lamówka dookoła
            let seed = 12345;
            for (let i = 0; i < 5000; i++) {
                seed = (seed * 1103515245 + 12345) & 0x7fffffff;
                const x = seed % W; seed = (seed * 1103515245 + 12345) & 0x7fffffff; const y = seed % H;
                c.fillStyle = 'rgba(255,255,255,' + (0.025 + (seed % 7) * 0.006).toFixed(3) + ')'; c.fillRect(x, y, 2, 2);
            }
            c.lineWidth = 3; c.strokeStyle = '#c9a227'; rrect(c, 46, 8, W - 54, H - 16, 14); c.stroke();
            c.lineWidth = 1; c.strokeStyle = 'rgba(201,162,39,0.45)'; rrect(c, 52, 14, W - 66, H - 28, 10); c.stroke();
        }
        const VU_DBMIN = -36, VU_DBMAX = 3;
        const vuPk = [0, 0], vuPkT = [0, 0];
        function vuSegCol(i, n) { const db = VU_DBMIN + (VU_DBMAX - VU_DBMIN) * (i + 1) / n; return db >= 0 ? '#ff3b30' : (db >= -8 ? '#ffd60a' : '#30d158'); }

        // ----- widmo (24 pasma z vu_server.py) -----
        const VU_NB = 24;
        const vuBandTgt = new Array(VU_NB).fill(-90), vuBandV = new Array(VU_NB).fill(0), vuBandPk = new Array(VU_NB).fill(0), vuBandPkT = new Array(VU_NB).fill(0);
        function vuIsBars() { return vuStyle === 'led' || vuStyle === 'bars' || vuStyle === 'spec' || vuStyle === 'wave' || vuStyle === 'ring' || vuIsExtra(); }
        function vuIsArt() { return vuStyle === 'orb' || vuStyle === 'spheres' || vuStyle === 'aurora' || vuStyle === 'fountain' || vuStyle === 'tunnel' || vuStyle === 'galaxy' || vuStyle === 'strings' || vuStyle === 'ripples' || vuStyle === 'candy'; }
        function vuAvg(a, b) { let t = 0; for (let i = a; i < b; i++) { t += vuBandV[i]; } return t / (b - a); }
        function vuBandAt(t) { const fi = Math.max(0, Math.min(1, t)) * (VU_NB - 1), i0 = Math.floor(fi), i1 = Math.min(VU_NB - 1, i0 + 1), fr = fi - i0; return vuBandV[i0] * (1 - fr) + vuBandV[i1] * fr; }
        let vuX = { parts: [], rip: [], rot: 0, last: 0, pb: 0 };
        const VU_PRO_TRIM = 9;                       // dB mniejszej czułości dla mierników studyjnych (Studio / RTA / PPM)
        const VU_PRO_BAND = 9 / 30;                  // to samo dla widma (pasma mają zakres 30 dB)
        function vuIsPro() { return vuStyle === 'studio' || vuStyle === 'rta' || vuStyle === 'ppm'; }
        function vuLevels(dt, now) {
            const X = vuX; if (!X.lv) { X.lv = [-90, -90]; X.pk = [-90, -90]; X.pt = [0, 0]; }
            for (let k = 0; k < 2; k++) {
                const tau = (vuTgt[k] > vuAmp[k]) ? 0.02 : 0.22;
                vuAmp[k] += (vuTgt[k] - vuAmp[k]) * (1 - Math.exp(-dt / tau));
                const db = Math.max(-90, 20 * Math.log10(vuAmp[k] + 1e-6) - vuRef() - VU_PRO_TRIM);
                X.lv[k] = db;
                if (db >= X.pk[k]) { X.pk[k] = db; X.pt[k] = now + 1500; }
                else if (now > X.pt[k]) { X.pk[k] = Math.max(db, X.pk[k] - dt * 14); }
            }
        }
        function vuDbCol(db) { return db >= 0 ? '#ff3b30' : (db >= -9 ? '#ffd60a' : '#30d158'); }
        function vuDbFr(db) { return Math.max(0, Math.min(1, (db - VU_DBMIN) / (VU_DBMAX - VU_DBMIN))); }
        function vuFmtDb(db) { return db <= -80 ? '-∞' : ((db > 0 ? '+' : '') + db.toFixed(1)); }
        function vuRtaFaceGrid(c, x, y, w, h) {
            c.strokeStyle = 'rgba(150,180,220,0.14)'; c.lineWidth = 1; c.fillStyle = 'rgba(190,210,235,0.75)'; c.font = '600 11px system-ui,sans-serif'; c.textAlign = 'right';
            const labs = ['-6', '-12', '-18', '-24', '-30', '-36'];
            for (let k = 0; k < 6; k++) { const yy = Math.round(y + h * k / 5) + 0.5; c.beginPath(); c.moveTo(x, yy); c.lineTo(x + w, yy); c.stroke(); c.fillText(labs[k], x - 4, yy + 4); }
            c.textAlign = 'center';
            const fr = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 16000];
            for (let k = 0; k < fr.length; k++) {
                const t = Math.log(fr[k] / 50) / Math.log(16000 / 50), xx = x + t * w * (VU_NB - 1) / VU_NB + w / VU_NB / 2;
                c.strokeStyle = 'rgba(150,180,220,0.10)'; c.beginPath(); c.moveTo(Math.round(xx) + 0.5, y); c.lineTo(Math.round(xx) + 0.5, y + h); c.stroke();
                c.fillText(fr[k] >= 1000 ? (fr[k] / 1000) + 'k' : String(fr[k]), xx, y + h + 14);
            }
        }
        function vuRtaDraw(c, x, y, w, h) {
            const cw = w / VU_NB, gr = c.createLinearGradient(0, y + h, 0, y); gr.addColorStop(0, '#1fd6a0'); gr.addColorStop(0.55, '#7be04a'); gr.addColorStop(0.8, '#ffd60a'); gr.addColorStop(1, '#ff4a3a');
            c.fillStyle = gr;
            for (let i = 0; i < VU_NB; i++) { const bh = Math.max(1, Math.max(0, vuBandV[i] - VU_PRO_BAND) * h); c.fillRect(x + i * cw + 1.5, y + h - bh, cw - 3, bh); }
            c.fillStyle = '#eef6ff';
            for (let i = 0; i < VU_NB; i++) { c.fillRect(x + i * cw + 1.5, y + h - Math.max(0, vuBandPk[i] - VU_PRO_BAND) * h - 2, cw - 3, 2); }
            c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1.2; c.beginPath();
            for (let i = 0; i < VU_NB; i++) { const xx = x + (i + 0.5) * cw, yy = y + h - Math.max(0, vuBandV[i] - VU_PRO_BAND) * h; if (i === 0) c.moveTo(xx, yy); else c.lineTo(xx, yy); }
            c.stroke();
        }
        function vuIsExtra() { return vuIsPro() || vuIsArt() || vuStyle === 'mirror' || vuStyle === 'dots' || vuStyle === 'neon' || vuStyle === 'sun' || vuStyle === 'vfd'; }
        function vuBandUpdate(dt, now) {
            const ref = (vuAvgDb === null) ? -14 : vuAvgDb;
            for (let i = 0; i < VU_NB; i++) {
                const f = Math.max(0, Math.min(1, (vuBandTgt[i] + i * 0.5 - ref + 36) / 30));
                const tau = f > vuBandV[i] ? 0.035 : 0.14;
                vuBandV[i] += (f - vuBandV[i]) * (1 - Math.exp(-dt / tau));
                if (vuBandV[i] >= vuBandPk[i]) { vuBandPk[i] = vuBandV[i]; vuBandPkT[i] = now + 450; }
                else if (now > vuBandPkT[i]) { vuBandPk[i] = Math.max(vuBandV[i], vuBandPk[i] - dt * 0.7); }
            }
        }
        function vuSpecCol(r, n) { const fr = (r + 1) / n; return fr > 0.85 ? '#ff3b30' : (fr > 0.65 ? '#ffd60a' : '#30d158'); }
        function vuLayoutSpec() {
            const W = vuCanvas.width, H = vuCanvas.height;
            vuFace = document.createElement('canvas'); vuFace.width = W; vuFace.height = H;
            const c = vuFace.getContext('2d');
            const reserve = (W > 900) ? 82 : 58, left = 56, right = 56, top = 24;
            const g = { W: W, H: H, style: vuStyle, spec: true, x: left, w: W - left - right, y: top, h: H - top - reserve };
            if (vuStyle === 'spec') {
                c.fillStyle = '#050608'; c.fillRect(0, 0, W, H);
                g.rows = 20; g.cw = g.w / VU_NB; g.rh = (g.h - 6) / g.rows;
                c.globalAlpha = 0.13;
                for (let i = 0; i < VU_NB; i++) { for (let r = 0; r < g.rows; r++) { c.fillStyle = vuSpecCol(r, g.rows); c.fillRect(g.x + i * g.cw + 2, g.y + g.h - (r + 1) * g.rh + 1, g.cw - 4, g.rh - 2); } }
                c.globalAlpha = 1;
            } else if (vuStyle === 'wave') {
                const bg = c.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#04060d'); bg.addColorStop(1, '#0a1024');
                c.fillStyle = bg; c.fillRect(0, 0, W, H);
                g.cy = g.y + g.h / 2; g.amp = g.h * 0.46;
                c.strokeStyle = 'rgba(120,160,255,0.10)'; c.lineWidth = 1;
                for (let k = -2; k <= 2; k++) { c.beginPath(); c.moveTo(g.x, g.cy + k * g.amp / 2); c.lineTo(g.x + g.w, g.cy + k * g.amp / 2); c.stroke(); }
            } else if (vuStyle === 'mirror') {
                const bg = c.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0b0306'); bg.addColorStop(1, '#0b0306');
                c.fillStyle = bg; c.fillRect(0, 0, W, H);
                g.cy = g.y + g.h / 2; g.amp = g.h * 0.47; g.cw = g.w / VU_NB;
                c.strokeStyle = 'rgba(255,140,60,0.18)'; c.lineWidth = 1; c.beginPath(); c.moveTo(g.x, g.cy); c.lineTo(g.x + g.w, g.cy); c.stroke();
            } else if (vuStyle === 'dots') {
                c.fillStyle = '#04060a'; c.fillRect(0, 0, W, H);
                g.rows = 14; g.cw = g.w / VU_NB; g.rh = g.h / g.rows; g.dr = Math.min(g.cw, g.rh) * 0.36;
                c.fillStyle = 'rgba(120,170,255,0.10)';
                for (let i = 0; i < VU_NB; i++) { for (let r = 0; r < g.rows; r++) { c.beginPath(); c.arc(g.x + (i + 0.5) * g.cw, g.y + g.h - (r + 0.5) * g.rh, g.dr, 0, 6.2832); c.fill(); } }
            } else if (vuStyle === 'neon') {
                const bg = c.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#060312'); bg.addColorStop(1, '#0c0626');
                c.fillStyle = bg; c.fillRect(0, 0, W, H);
                g.base = g.y + g.h; g.amp = g.h * 0.92;
                c.strokeStyle = 'rgba(190,120,255,0.12)'; c.lineWidth = 1;
                for (let k = 0; k <= 4; k++) { c.beginPath(); c.moveTo(g.x, g.base - k * g.amp / 4); c.lineTo(g.x + g.w, g.base - k * g.amp / 4); c.stroke(); }
            } else if (vuStyle === 'sun') {
                const bg = c.createRadialGradient(W / 2, g.y + g.h / 2, 10, W / 2, g.y + g.h / 2, g.h); bg.addColorStop(0, '#1a0c02'); bg.addColorStop(1, '#040302');
                c.fillStyle = bg; c.fillRect(0, 0, W, H);
                g.cx = W / 2; g.cy = g.y + g.h / 2; g.R = g.h / 2 - 4; g.r0 = g.R * 0.30; g.nl = 96;
            } else if (vuStyle === 'vfd') {
                c.fillStyle = '#020807'; c.fillRect(0, 0, W, H);
                g.rows = 16; g.cw = g.w / VU_NB; g.rh = (g.h * 0.70) / g.rows; g.base = g.y + g.h * 0.72;
                c.globalAlpha = 0.10; c.fillStyle = '#5ef2ff';
                for (let i = 0; i < VU_NB; i++) { for (let r = 0; r < g.rows; r++) { c.fillRect(g.x + i * g.cw + 3, g.base - (r + 1) * g.rh + 1, g.cw - 6, g.rh - 2); } }
                c.globalAlpha = 1;
            } else if (vuIsPro()) {
                const bgp = c.createLinearGradient(0, 0, 0, H); bgp.addColorStop(0, '#0d1118'); bgp.addColorStop(1, '#05070a');
                c.fillStyle = bgp; c.fillRect(0, 0, W, H);
                vuX = { parts: [], rip: [], rot: 0, last: 0, pb: 0 };
                const panel = function (x, y, w, h) { rrect(c, x, y, w, h, 8); c.fillStyle = 'rgba(12,16,22,0.9)'; c.fill(); c.strokeStyle = 'rgba(120,150,190,0.25)'; c.lineWidth = 1; c.stroke(); };
                const ruler = function (x, y, w, up) {      // opis skali dB (0 = 0 VU)
                    const marks = [-30, -20, -10, -5, 0, 3];
                    c.font = '600 11px system-ui,sans-serif'; c.textAlign = 'center'; c.fillStyle = 'rgba(190,210,235,0.8)'; c.strokeStyle = 'rgba(190,210,235,0.45)'; c.lineWidth = 1;
                    for (let k = 0; k < marks.length; k++) {
                        const xx = Math.round(x + vuDbFr(marks[k]) * w) + 0.5;
                        c.beginPath(); c.moveTo(xx, y); c.lineTo(xx, y + 5); c.stroke(); c.fillText((marks[k] > 0 ? '+' : '') + marks[k], xx, y + 17);
                    }
                };
                if (vuStyle === 'studio') {
                    g.nseg = 52; g.mx = g.x + 30; g.mw = g.w - 30 - 82; g.bh = Math.round(g.h * 0.095); g.rows = [g.y + 8, g.y + 8 + g.bh + 10];
                    panel(g.x, g.y, g.w, g.bh * 2 + 10 + 16 + 30 + 8);
                    c.font = '800 16px system-ui,sans-serif'; c.textAlign = 'center'; c.fillStyle = '#9fb4cf';
                    c.fillText('L', g.x + 15, g.rows[0] + g.bh * 0.78); c.fillText('R', g.x + 15, g.rows[1] + g.bh * 0.78);
                    const sw = g.mw / g.nseg;
                    for (let k = 0; k < 2; k++) { c.globalAlpha = 0.14; for (let i = 0; i < g.nseg; i++) { c.fillStyle = vuDbCol(VU_DBMIN + (VU_DBMAX - VU_DBMIN) * (i + 1) / g.nseg); c.fillRect(g.mx + i * sw + 1, g.rows[k], sw - 2, g.bh); } c.globalAlpha = 1; }
                    ruler(g.mx, g.rows[1] + g.bh + 6, g.mw);
                    c.font = '600 10px system-ui,sans-serif'; c.textAlign = 'right'; c.fillStyle = 'rgba(190,210,235,0.6)'; c.fillText('dB (0 = 0 VU)', g.x + g.w - 8, g.rows[1] + g.bh + 23);
                    g.ry = g.y + g.bh * 2 + 10 + 16 + 30 + 8 + 16; g.rx = g.x + 30; g.rw = g.w - 30; g.rhh = g.y + g.h - 26 - g.ry;
                    vuRtaFaceGrid(c, g.rx, g.ry, g.rw, g.rhh);
                } else if (vuStyle === 'rta') {
                    g.rx = g.x + 30; g.ry = g.y + 14; g.rw = g.w - 30; g.rhh = g.h - 14 - 26;
                    panel(g.x - 4, g.y - 4, g.w + 8, g.h + 8);
                    vuRtaFaceGrid(c, g.rx, g.ry, g.rw, g.rhh);
                    c.font = '700 11px system-ui,sans-serif'; c.textAlign = 'left'; c.fillStyle = 'rgba(190,210,235,0.7)'; c.fillText('RTA 1/3 OKT.   dB wzgl. 0 VU', g.x + 6, g.y + 9);
                } else {
                    g.nseg = 52; g.bw = 104; g.sw = 74; g.bhh = g.h - 40; g.by = g.y + 6;
                    const tot = g.bw * 2 + g.sw + 36, x0 = Math.round(W / 2 - tot / 2);
                    g.bx = [x0, x0 + g.bw + g.sw + 36]; g.sx = x0 + g.bw + 18;
                    panel(x0 - 14, g.y - 4, tot + 28, g.h + 8);
                    const sh = g.bhh / g.nseg;
                    for (let k = 0; k < 2; k++) { c.globalAlpha = 0.14; for (let i = 0; i < g.nseg; i++) { c.fillStyle = vuDbCol(VU_DBMIN + (VU_DBMAX - VU_DBMIN) * (i + 1) / g.nseg); c.fillRect(g.bx[k], g.by + g.bhh - (i + 1) * sh + 1, g.bw, sh - 2); } c.globalAlpha = 1; }
                    c.font = '600 12px system-ui,sans-serif'; c.textAlign = 'center'; c.fillStyle = 'rgba(190,210,235,0.85)'; c.strokeStyle = 'rgba(190,210,235,0.45)'; c.lineWidth = 1;
                    const marks = [-30, -20, -10, -5, 0, 3];
                    for (let k = 0; k < marks.length; k++) {
                        const yy = Math.round(g.by + g.bhh - vuDbFr(marks[k]) * g.bhh) + 0.5;
                        c.beginPath(); c.moveTo(g.bx[0] + g.bw + 2, yy); c.lineTo(g.bx[0] + g.bw + 12, yy); c.moveTo(g.bx[1] - 12, yy); c.lineTo(g.bx[1] - 2, yy); c.stroke();
                        c.fillText((marks[k] > 0 ? '+' : '') + marks[k], g.sx + g.sw / 2, yy + 4);
                    }
                    c.font = '800 15px system-ui,sans-serif'; c.fillStyle = '#9fb4cf'; c.fillText('L', g.bx[0] + g.bw / 2, g.y + g.h - 16); c.fillText('R', g.bx[1] + g.bw / 2, g.y + g.h - 16);
                }
            } else if (vuIsArt()) {
                const bgc = { orb: ['#06040f', '#12082e'], spheres: ['#05070d', '#0d1428'], aurora: ['#020611', '#071236'], fountain: ['#03050a', '#0b1122'], tunnel: ['#02020a', '#0a0a1c'],
                              galaxy: ['#020208', '#0a0814'], strings: ['#05050a', '#0c0c18'], ripples: ['#02060a', '#06141c'], candy: ['#0a0610', '#190b26'] }[vuStyle];
                const bgg = c.createLinearGradient(0, 0, 0, H); bgg.addColorStop(0, bgc[0]); bgg.addColorStop(1, bgc[1]);
                c.fillStyle = bgg; c.fillRect(0, 0, W, H);
                g.cx = W / 2; g.cy = g.y + g.h / 2; g.R = g.h / 2 - 4; g.base = g.y + g.h; g.cw = g.w / VU_NB;
                vuX = { parts: [], rip: [], rot: 0, last: 0, pb: 0 };
            } else {
                c.fillStyle = '#04050a'; c.fillRect(0, 0, W, H);
                g.cx = W / 2; g.cy = g.y + g.h / 2; g.R = g.h / 2 - 6; g.r0 = Math.min(66, g.R * 0.36);
                c.strokeStyle = 'rgba(120,160,255,0.12)'; c.lineWidth = 1;
                for (let k = 0; k < 4; k++) { c.beginPath(); c.arc(g.cx, g.cy, g.r0 + (g.R - g.r0) * k / 3, 0, 6.2832); c.stroke(); }
                g.cols = []; for (let k = 0; k < 2 * VU_NB; k++) { const i = k < VU_NB ? k : (2 * VU_NB - 1 - k); g.cols.push('hsl(' + Math.round(175 + 175 * i / VU_NB) + ',95%,60%)'); }
            }
            vuGeom = g;
        }
        function vuDrawSpec(c, dt, now) {
            vuBandUpdate(dt, now);
            const g = vuGeom;
            if (vuStyle === 'spec') {
                for (let i = 0; i < VU_NB; i++) {
                    const lit = Math.round(vuBandV[i] * g.rows), pk = Math.min(g.rows - 1, Math.round(vuBandPk[i] * g.rows) - 1), x = g.x + i * g.cw + 2;
                    for (let r = 0; r < lit; r++) { c.fillStyle = vuSpecCol(r, g.rows); c.fillRect(x, g.y + g.h - (r + 1) * g.rh + 1, g.cw - 4, g.rh - 2); }
                    if (pk >= lit && pk >= 0) { c.fillStyle = '#e8f0ff'; c.fillRect(x, g.y + g.h - (pk + 1) * g.rh + 1, g.cw - 4, g.rh - 2); }
                }
            } else if (vuStyle === 'wave') {
                const n = VU_NB, px = [], py = [];
                px.push(g.x); py.push(vuBandV[0]);
                for (let i = 0; i < n; i++) { px.push(g.x + (i + 0.5) * g.w / n); py.push(vuBandV[i]); }
                px.push(g.x + g.w); py.push(vuBandV[n - 1]);
                for (let side = 0; side < 2; side++) {
                    const sg = side === 0 ? -1 : 1, al = side === 0 ? 1 : 0.35;
                    c.beginPath(); c.moveTo(px[0], g.cy);
                    c.lineTo(px[0], g.cy + sg * py[0] * g.amp);
                    for (let k = 1; k < px.length - 1; k++) { const mx = (px[k] + px[k + 1]) / 2, my = g.cy + sg * (py[k] + py[k + 1]) / 2 * g.amp; c.quadraticCurveTo(px[k], g.cy + sg * py[k] * g.amp, mx, my); }
                    c.lineTo(px[px.length - 1], g.cy + sg * py[py.length - 1] * g.amp);
                    c.lineTo(px[px.length - 1], g.cy); c.closePath();
                    const gr = c.createLinearGradient(0, g.cy - g.amp, 0, g.cy + g.amp);
                    if (side === 0) { gr.addColorStop(0, 'rgba(0,229,255,0.9)'); gr.addColorStop(1, 'rgba(150,60,255,0.12)'); } else { gr.addColorStop(0, 'rgba(150,60,255,0.12)'); gr.addColorStop(1, 'rgba(0,229,255,0.5)'); }
                    c.globalAlpha = al; c.fillStyle = gr; c.fill();
                    c.lineWidth = 3; c.strokeStyle = '#7df9ff'; c.stroke(); c.globalAlpha = 1;
                }
            } else if (vuStyle === 'mirror') {
                const up = c.createLinearGradient(0, g.cy - g.amp, 0, g.cy); up.addColorStop(0, '#ffe066'); up.addColorStop(0.5, '#ff8a1f'); up.addColorStop(1, '#ff2d55');
                c.fillStyle = up;
                for (let i = 0; i < VU_NB; i++) { const h = vuBandV[i] * g.amp; c.fillRect(g.x + i * g.cw + 2, g.cy - h, g.cw - 4, h); }
                c.globalAlpha = 0.4;
                for (let i = 0; i < VU_NB; i++) { const h = vuBandV[i] * g.amp; c.fillRect(g.x + i * g.cw + 2, g.cy + 2, g.cw - 4, h * 0.9); }
                c.globalAlpha = 1; c.fillStyle = '#fff3d0';
                for (let i = 0; i < VU_NB; i++) { c.fillRect(g.x + i * g.cw + 2, g.cy - vuBandPk[i] * g.amp - 3, g.cw - 4, 2); }
            } else if (vuStyle === 'dots') {
                for (let i = 0; i < VU_NB; i++) {
                    const lit = Math.round(vuBandV[i] * g.rows), pk = Math.min(g.rows - 1, Math.round(vuBandPk[i] * g.rows) - 1), cx = g.x + (i + 0.5) * g.cw;
                    for (let r = 0; r < lit; r++) { c.fillStyle = 'hsl(' + Math.round(185 + 150 * r / g.rows) + ',95%,60%)'; c.beginPath(); c.arc(cx, g.y + g.h - (r + 0.5) * g.rh, g.dr, 0, 6.2832); c.fill(); }
                    if (pk >= lit && pk >= 0) { c.fillStyle = '#ffffff'; c.beginPath(); c.arc(cx, g.y + g.h - (pk + 0.5) * g.rh, g.dr, 0, 6.2832); c.fill(); }
                }
            } else if (vuStyle === 'neon') {
                const n = VU_NB, px = [g.x], py = [vuBandV[0]];
                for (let i = 0; i < n; i++) { px.push(g.x + (i + 0.5) * g.w / n); py.push(vuBandV[i]); }
                px.push(g.x + g.w); py.push(vuBandV[n - 1]);
                const path = function () {
                    c.beginPath(); c.moveTo(px[0], g.base - py[0] * g.amp);
                    for (let k = 1; k < px.length - 1; k++) { const mx = (px[k] + px[k + 1]) / 2, my = g.base - (py[k] + py[k + 1]) / 2 * g.amp; c.quadraticCurveTo(px[k], g.base - py[k] * g.amp, mx, my); }
                    c.lineTo(px[px.length - 1], g.base - py[py.length - 1] * g.amp);
                };
                path(); c.lineTo(g.x + g.w, g.base); c.lineTo(g.x, g.base); c.closePath();
                const fg = c.createLinearGradient(0, g.base - g.amp, 0, g.base); fg.addColorStop(0, 'rgba(255,60,200,0.35)'); fg.addColorStop(1, 'rgba(80,40,255,0.02)');
                c.fillStyle = fg; c.fill();
                c.lineJoin = 'round'; path(); c.lineWidth = 11; c.strokeStyle = 'rgba(255,60,200,0.22)'; c.stroke();
                path(); c.lineWidth = 6; c.strokeStyle = 'rgba(120,120,255,0.45)'; c.stroke();
                path(); c.lineWidth = 2.5; c.strokeStyle = '#ffe9ff'; c.stroke();
            } else if (vuStyle === 'sun') {
                c.lineCap = 'round'; c.lineWidth = 4;
                const len = g.R - g.r0 - 6;
                for (let k = 0; k < g.nl; k++) {
                    const t = k < g.nl / 2 ? k / (g.nl / 2) : (g.nl - k) / (g.nl / 2), fi = t * (VU_NB - 1), i0 = Math.floor(fi), i1 = Math.min(VU_NB - 1, i0 + 1), fr = fi - i0;
                    const v = vuBandV[i0] * (1 - fr) + vuBandV[i1] * fr, a = -Math.PI / 2 + (k + 0.5) * 6.2832 / g.nl, ca = Math.cos(a), sa = Math.sin(a), l = 3 + v * len;
                    c.beginPath(); c.moveTo(g.cx + ca * g.r0, g.cy + sa * g.r0); c.lineTo(g.cx + ca * (g.r0 + l), g.cy + sa * (g.r0 + l));
                    c.strokeStyle = 'hsl(' + Math.round(55 - 50 * v) + ',100%,' + Math.round(52 + 10 * v) + '%)'; c.stroke();
                }
                const cg = c.createRadialGradient(g.cx, g.cy, 0, g.cx, g.cy, g.r0); cg.addColorStop(0, '#fff6c8'); cg.addColorStop(0.6, '#ffb020'); cg.addColorStop(1, 'rgba(255,90,0,0.2)');
                c.fillStyle = cg; c.beginPath(); c.arc(g.cx, g.cy, g.r0 - 3, 0, 6.2832); c.fill();
            } else if (vuStyle === 'vfd') {
                c.fillStyle = '#5ef2ff';
                for (let i = 0; i < VU_NB; i++) {
                    const lit = Math.round(vuBandV[i] * g.rows), x = g.x + i * g.cw + 3, w = g.cw - 6;
                    for (let r = 0; r < lit; r++) { c.fillRect(x, g.base - (r + 1) * g.rh + 1, w, g.rh - 2); }
                }
                c.globalAlpha = 0.14;
                for (let i = 0; i < VU_NB; i++) { const lit = Math.round(vuBandV[i] * g.rows), x = g.x + i * g.cw + 3, w = g.cw - 6; if (lit > 0) c.fillRect(x, g.base + 3, w, Math.min(lit, g.rows * 0.5) * g.rh); }
                c.globalAlpha = 1; c.fillStyle = '#d9fdff';
                for (let i = 0; i < VU_NB; i++) {
                    const lit = Math.round(vuBandV[i] * g.rows), pk = Math.min(g.rows - 1, Math.round(vuBandPk[i] * g.rows) - 1);
                    if (pk >= lit && pk >= 0) c.fillRect(g.x + i * g.cw + 3, g.base - (pk + 1) * g.rh + 1, g.cw - 6, g.rh - 2);
                }
            } else if (vuIsPro()) {
                vuLevels(dt, now);
                const X = vuX;
                if (vuStyle === 'studio') {
                    const sw = g.mw / g.nseg;
                    for (let k = 0; k < 2; k++) {
                        const lit = Math.round(vuDbFr(X.lv[k]) * g.nseg), pk = Math.min(g.nseg - 1, Math.round(vuDbFr(X.pk[k]) * g.nseg) - 1);
                        for (let i = 0; i < lit; i++) { c.fillStyle = vuDbCol(VU_DBMIN + (VU_DBMAX - VU_DBMIN) * (i + 1) / g.nseg); c.fillRect(g.mx + i * sw + 1, g.rows[k], sw - 2, g.bh); }
                        if (pk >= lit && pk >= 0) { c.fillStyle = '#f2f7ff'; c.fillRect(g.mx + pk * sw + 1, g.rows[k], sw - 2, g.bh); }
                        c.font = '700 16px ui-monospace,Menlo,monospace'; c.textAlign = 'right'; c.fillStyle = X.pk[k] >= 0 ? '#ff5a4d' : '#d6e4f7';
                        c.fillText(vuFmtDb(X.pk[k]), g.x + g.w - 8, g.rows[k] + g.bh * 0.78);
                    }
                    vuRtaDraw(c, g.rx, g.ry, g.rw, g.rhh);
                } else if (vuStyle === 'rta') {
                    vuRtaDraw(c, g.rx, g.ry, g.rw, g.rhh);
                } else {
                    const sh = g.bhh / g.nseg;
                    for (let k = 0; k < 2; k++) {
                        const lit = Math.round(vuDbFr(X.lv[k]) * g.nseg), pk = Math.min(g.nseg - 1, Math.round(vuDbFr(X.pk[k]) * g.nseg) - 1);
                        for (let i = 0; i < lit; i++) { c.fillStyle = vuDbCol(VU_DBMIN + (VU_DBMAX - VU_DBMIN) * (i + 1) / g.nseg); c.fillRect(g.bx[k], g.by + g.bhh - (i + 1) * sh + 1, g.bw, sh - 2); }
                        if (pk >= lit && pk >= 0) { c.fillStyle = '#f2f7ff'; c.fillRect(g.bx[k], g.by + g.bhh - (pk + 1) * sh + 1, g.bw, sh - 2); }
                        c.font = '700 15px ui-monospace,Menlo,monospace'; c.textAlign = 'center'; c.fillStyle = X.pk[k] >= 0 ? '#ff5a4d' : '#d6e4f7';
                        c.fillText(vuFmtDb(X.pk[k]), g.bx[k] + g.bw / 2 + 22, g.y + g.h - 16);
                    }
                }
            } else if (vuIsArt()) {
                const t = now / 1000, X = vuX, bass = vuAvg(0, 4), mid = vuAvg(4, 13), tre = vuAvg(13, VU_NB);
                const beat = (bass - X.pb > 0.10) && (now - X.last > 260); X.pb = bass; if (beat) { X.last = now; }
                X.rot += dt * (0.25 + bass * 1.6);
                if (vuStyle === 'orb') {
                    const r = g.R * (0.46 + 0.16 * bass), hue = 205 + 70 * mid;
                    const halo = c.createRadialGradient(g.cx, g.cy, r * 0.7, g.cx, g.cy, g.R * 1.05);
                    halo.addColorStop(0, 'hsla(' + hue + ',100%,60%,' + (0.20 + 0.25 * bass) + ')'); halo.addColorStop(1, 'hsla(' + hue + ',100%,60%,0)');
                    c.fillStyle = halo; c.fillRect(g.cx - g.R * 1.1, g.cy - g.R * 1.1, g.R * 2.2, g.R * 2.2);
                    const nl = 72; c.lineCap = 'round'; c.lineWidth = 4;
                    for (let k = 0; k < nl; k++) {
                        const tt = k < nl / 2 ? k / (nl / 2) : (nl - k) / (nl / 2), v = vuBandAt(tt), a = X.rot + k * 6.2832 / nl, ca = Math.cos(a), sa = Math.sin(a), l = 2 + v * g.R * 0.46;
                        c.strokeStyle = 'hsl(' + Math.round(hue + 80 * v) + ',100%,' + Math.round(55 + 15 * v) + '%)';
                        c.beginPath(); c.moveTo(g.cx + ca * r, g.cy + sa * r); c.lineTo(g.cx + ca * (r + l), g.cy + sa * (r + l)); c.stroke();
                    }
                    const sp = c.createRadialGradient(g.cx - r * 0.38, g.cy - r * 0.42, r * 0.05, g.cx, g.cy, r);
                    sp.addColorStop(0, '#ffffff'); sp.addColorStop(0.18, 'hsl(' + hue + ',100%,78%)'); sp.addColorStop(0.6, 'hsl(' + hue + ',90%,45%)'); sp.addColorStop(1, 'hsl(' + (hue + 30) + ',90%,14%)');
                    c.fillStyle = sp; c.beginPath(); c.arc(g.cx, g.cy, r, 0, 6.2832); c.fill();
                } else if (vuStyle === 'spheres') {
                    const n = 8, rmax = Math.min(g.w / n * 0.48, g.h * 0.30);
                    for (let i = 0; i < n; i++) {
                        const v = vuAvg(Math.floor(i * VU_NB / n), Math.floor((i + 1) * VU_NB / n)), r = rmax * (0.38 + 0.62 * v), x = g.x + (i + 0.5) * g.w / n, y = g.cy - v * g.h * 0.18, hue = 190 + i * 22;
                        c.fillStyle = 'rgba(0,0,0,0.35)'; c.beginPath(); c.ellipse(x, g.base - 6, r * 0.9, r * 0.22, 0, 0, 6.2832); c.fill();
                        const gr = c.createRadialGradient(x - r * 0.35, y - r * 0.38, r * 0.05, x, y, r);
                        gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.2, 'hsl(' + hue + ',100%,75%)'); gr.addColorStop(0.65, 'hsl(' + hue + ',90%,45%)'); gr.addColorStop(1, 'hsl(' + hue + ',90%,14%)');
                        c.fillStyle = gr; c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fill();
                    }
                } else if (vuStyle === 'aurora') {
                    for (let L = 0; L < 3; L++) {
                        const hue = 130 + L * 75, baseY = g.base - g.h * (0.12 + 0.22 * L), amp = g.h * (0.32 + 0.08 * L);
                        c.beginPath(); c.moveTo(g.x, g.base);
                        const N = 22;
                        for (let k = 0; k <= N; k++) {
                            const u = k / N, v = vuBandAt((u + 0.13 * L) % 1), y = baseY - amp * (0.18 + v * 0.95) - Math.sin(u * 6.2 + t * (0.8 + 0.3 * L) + L) * g.h * 0.05;
                            c.lineTo(g.x + u * g.w, y);
                        }
                        c.lineTo(g.x + g.w, g.base); c.closePath();
                        const gr = c.createLinearGradient(0, baseY - amp, 0, g.base); gr.addColorStop(0, 'hsla(' + hue + ',100%,60%,0.75)'); gr.addColorStop(1, 'hsla(' + hue + ',100%,45%,0.03)');
                        c.fillStyle = gr; c.fill();
                    }
                } else if (vuStyle === 'fountain') {
                    for (let i = 0; i < VU_NB; i++) {
                        const v = vuBandV[i];
                        if (v > 0.12 && X.parts.length < 260) {
                            let nsp = v * dt * 55 + Math.random(); nsp = Math.floor(nsp);
                            for (let q = 0; q < nsp; q++) { X.parts.push({ x: g.x + (i + 0.5) * g.cw, y: g.base - 4, vx: (Math.random() - 0.5) * 50, vy: -(110 + v * g.h * 1.1 + Math.random() * 60), life: 1.3 + Math.random() * 0.5, hue: 170 + i * 7 }); }
                        }
                    }
                    for (let k = X.parts.length - 1; k >= 0; k--) {
                        const q = X.parts[k]; q.life -= dt; if (q.life <= 0 || q.y > g.base) { X.parts.splice(k, 1); continue; }
                        q.vy += 380 * dt; q.x += q.vx * dt; q.y += q.vy * dt;
                        c.globalAlpha = Math.min(1, q.life); c.fillStyle = 'hsl(' + q.hue + ',100%,62%)'; c.fillRect(q.x - 1.5, q.y - 1.5, 3.2, 3.2);
                    }
                    c.globalAlpha = 1;
                    for (let i = 0; i < VU_NB; i++) { c.fillStyle = 'hsl(' + (170 + i * 7) + ',100%,60%)'; c.fillRect(g.x + i * g.cw + 3, g.base - 2 - vuBandV[i] * 18, g.cw - 6, 3 + vuBandV[i] * 18); }
                } else if (vuStyle === 'tunnel') {
                    if (beat || (now - X.last > 700 && (bass + mid) > 0.12)) { X.rip.push({ r: g.R * 0.14, hue: (t * 40) % 360, a: 1 }); X.last = now; }
                    for (let k = X.rip.length - 1; k >= 0; k--) {
                        const q = X.rip[k]; q.r += dt * g.R * (0.7 + 0.8 * mid); q.a -= dt * 0.75;
                        if (q.a <= 0 || q.r > g.R * 1.25) { X.rip.splice(k, 1); continue; }
                        c.globalAlpha = q.a; c.lineWidth = 2 + 7 * (q.r / g.R); c.strokeStyle = 'hsl(' + q.hue + ',100%,62%)';
                        c.beginPath(); c.arc(g.cx, g.cy, q.r, 0, 6.2832); c.stroke();
                    }
                    c.globalAlpha = 1;
                    const r = g.R * (0.12 + 0.12 * bass), cg = c.createRadialGradient(g.cx, g.cy, 0, g.cx, g.cy, r * 2.2); cg.addColorStop(0, '#ffffff'); cg.addColorStop(0.4, 'hsl(' + (200 + 80 * tre) + ',100%,60%)'); cg.addColorStop(1, 'rgba(0,0,0,0)');
                    c.fillStyle = cg; c.beginPath(); c.arc(g.cx, g.cy, r * 2.2, 0, 6.2832); c.fill();
                } else if (vuStyle === 'galaxy') {
                    const arms = 3, per = 70;
                    for (let a = 0; a < arms; a++) {
                        for (let k = 0; k < per; k++) {
                            const u = k / per, v = vuBandAt(u), ang = a * 6.2832 / arms + u * 5.2 + X.rot, rad = g.R * (0.08 + 0.92 * u);
                            const x = g.cx + Math.cos(ang) * rad * 1.35, y = g.cy + Math.sin(ang) * rad * 0.82, sz = 1.6 + v * 5 + (1 - u) * 1.5;
                            c.fillStyle = 'hsl(' + Math.round(220 + 120 * u - 40 * v) + ',100%,' + Math.round(55 + 25 * v) + '%)'; c.fillRect(x - sz / 2, y - sz / 2, sz, sz);
                        }
                    }
                    const cg = c.createRadialGradient(g.cx, g.cy, 0, g.cx, g.cy, g.R * (0.25 + 0.15 * bass)); cg.addColorStop(0, 'rgba(255,240,200,0.95)'); cg.addColorStop(1, 'rgba(255,160,60,0)');
                    c.fillStyle = cg; c.beginPath(); c.arc(g.cx, g.cy, g.R * 0.4, 0, 6.2832); c.fill();
                } else if (vuStyle === 'strings') {
                    c.lineWidth = 2.2; c.lineCap = 'round';
                    for (let i = 0; i < VU_NB; i++) {
                        const v = vuBandV[i], x0 = g.x + (i + 0.5) * g.cw, amp = (2 + v * g.cw * 1.9), ph = t * (6 + i * 0.5);
                        c.strokeStyle = 'hsl(' + Math.round(300 - i * 7) + ',100%,' + Math.round(55 + 20 * v) + '%)'; c.beginPath();
                        for (let k = 0; k <= 14; k++) { const u = k / 14, env = Math.sin(u * Math.PI), x = x0 + Math.sin(u * 9 + ph) * amp * env, y = g.y + u * g.h; if (k === 0) c.moveTo(x, y); else c.lineTo(x, y); }
                        c.stroke();
                    }
                } else if (vuStyle === 'ripples') {
                    if ((beat || (now - X.last > 650 && (bass + mid + tre) > 0.2)) && X.rip.length < 12) {
                        X.rip.push({ x: g.x + g.w * (0.12 + 0.76 * Math.random()), y: g.y + g.h * (0.18 + 0.64 * Math.random()), r: 4, hue: Math.round(170 + 130 * Math.random()), a: 1 }); X.last = now;
                    }
                    for (let k = X.rip.length - 1; k >= 0; k--) {
                        const q = X.rip[k]; q.r += dt * g.R * (0.55 + bass); q.a -= dt * 0.6;
                        if (q.a <= 0) { X.rip.splice(k, 1); continue; }
                        c.globalAlpha = q.a; c.lineWidth = 3; c.strokeStyle = 'hsl(' + q.hue + ',100%,65%)';
                        c.beginPath(); c.ellipse(q.x, q.y, q.r * 1.6, q.r * 0.7, 0, 0, 6.2832); c.stroke();
                        c.globalAlpha = q.a * 0.5; c.lineWidth = 2; c.beginPath(); c.ellipse(q.x, q.y, q.r * 1.05, q.r * 0.46, 0, 0, 6.2832); c.stroke();
                    }
                    c.globalAlpha = 1;
                } else if (vuStyle === 'candy') {
                    const wcap = g.cw * 0.56; c.lineCap = 'round'; c.lineWidth = wcap;
                    for (let i = 0; i < VU_NB; i++) {
                        const v = vuBandV[i], x = g.x + (i + 0.5) * g.cw, top = Math.max(0, v * (g.h - wcap)), hue = Math.round(i * 360 / VU_NB);
                        c.strokeStyle = 'hsl(' + hue + ',95%,60%)'; c.beginPath(); c.moveTo(x, g.base - wcap / 2); c.lineTo(x, g.base - wcap / 2 - top); c.stroke();
                        c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = wcap * 0.22; c.beginPath(); c.moveTo(x - wcap * 0.18, g.base - wcap / 2 - 1); c.lineTo(x - wcap * 0.18, g.base - wcap / 2 - top); c.stroke(); c.lineWidth = wcap;
                        const pk = Math.max(0, vuBandPk[i] * (g.h - wcap)); c.fillStyle = '#ffffff'; c.beginPath(); c.arc(x, g.base - wcap / 2 - pk - wcap * 0.9, wcap * 0.16, 0, 6.2832); c.fill();
                    }
                }
            } else {
                c.lineCap = 'round'; c.lineWidth = 7;
                const len = g.R - g.r0 - 8;
                for (let k = 0; k < 2 * VU_NB; k++) {
                    const i = k < VU_NB ? k : (2 * VU_NB - 1 - k), a = -Math.PI / 2 + (k + 0.5) * 6.2832 / (2 * VU_NB), ca = Math.cos(a), sa = Math.sin(a);
                    const l = 4 + vuBandV[i] * len;
                    c.beginPath(); c.moveTo(g.cx + ca * g.r0, g.cy + sa * g.r0); c.lineTo(g.cx + ca * (g.r0 + l), g.cy + sa * (g.r0 + l)); c.strokeStyle = g.cols[k]; c.stroke();
                    const pr = g.r0 + 4 + vuBandPk[i] * len + 8;
                    c.fillStyle = '#eaf4ff'; c.fillRect(g.cx + ca * pr - 1.5, g.cy + sa * pr - 1.5, 3, 3);
                }
            }
        }
        function vuLayoutBars() {
            if (vuStyle === 'spec' || vuStyle === 'wave' || vuStyle === 'ring' || vuIsExtra()) { vuLayoutSpec(); return; }
            const W = vuCanvas.width, H = vuCanvas.height, horiz = (vuStyle === 'led');
            vuFace = document.createElement('canvas'); vuFace.width = W; vuFace.height = H;
            const c = vuFace.getContext('2d');
            c.fillStyle = '#050608'; c.fillRect(0, 0, W, H);
            const reserve = (W > 900) ? 82 : 58, left = 56, right = 56, top = 24;
            const g = { W: W, H: H, style: vuStyle, horiz: horiz, n: horiz ? 48 : 28 };
            c.textBaseline = 'middle'; c.fillStyle = '#9aa0a6'; c.font = '600 15px sans-serif';
            const marks = [-30, -20, -10, -5, 0, 3];
            const fr = function(db) { return (db - VU_DBMIN) / (VU_DBMAX - VU_DBMIN); };
            if (horiz) {
                const x = left + 34, w = W - 2 * (left + 34), areaH = H - top - reserve - 30;
                const bh = Math.min(86, (areaH - 30) / 2), y0 = top + (areaH - (2 * bh + 30)) / 2;
                g.x = x; g.w = w; g.bh = bh; g.rows = [y0, y0 + bh + 30];
                c.textAlign = 'center';
                for (let r = 0; r < 2; r++) {
                    c.font = '800 26px sans-serif'; c.fillStyle = '#c8ccd0'; c.fillText(r === 0 ? 'L' : 'R', left + 10, g.rows[r] + bh / 2);
                    c.globalAlpha = 0.14;
                    for (let i = 0; i < g.n; i++) { c.fillStyle = vuSegCol(i, g.n); c.fillRect(x + i * w / g.n + 1, g.rows[r], w / g.n - 2, bh); }
                    c.globalAlpha = 1;
                }
                c.font = '600 15px sans-serif'; c.fillStyle = '#9aa0a6';
                for (let m = 0; m < marks.length; m++) { c.fillText((marks[m] > 0 ? '+' : '') + marks[m], x + fr(marks[m]) * w, g.rows[1] + bh + 16); }
                c.textAlign = 'left'; c.fillText('dB', x + w + 6, g.rows[1] + bh + 16);
            } else {
                const cw = Math.min(150, (W - left - right - 140) / 2), gapx = 140;
                const x0 = left + ((W - left - right) - (2 * cw + gapx)) / 2, y = top + 6, h = H - top - reserve - 26;
                g.cols = [x0, x0 + cw + gapx]; g.cw = cw; g.y = y; g.h = h;
                c.textAlign = 'center';
                for (let r = 0; r < 2; r++) {
                    c.globalAlpha = 0.14;
                    for (let i = 0; i < g.n; i++) { c.fillStyle = vuSegCol(i, g.n); const sh = h / g.n; c.fillRect(g.cols[r], y + h - (i + 1) * sh + 1, cw, sh - 2); }
                    c.globalAlpha = 1;
                    c.font = '800 24px sans-serif'; c.fillStyle = '#c8ccd0'; c.fillText(r === 0 ? 'L' : 'R', g.cols[r] + cw / 2, y + h + 20);
                }
                c.font = '600 15px sans-serif'; c.fillStyle = '#9aa0a6';
                const mx = x0 + cw + gapx / 2;
                for (let m = 0; m < marks.length; m++) { c.fillText((marks[m] > 0 ? '+' : '') + marks[m], mx, y + h - fr(marks[m]) * h); }
                c.fillText('dB', mx, y + h + 20);
            }
            vuGeom = g;
        }
        function vuDrawBars(c, dt, now) {
            if (vuGeom.spec) { vuDrawSpec(c, dt, now); return; }
            const g = vuGeom, n = g.n;
            for (let k = 0; k < 2; k++) {
                const tau = (vuTgt[k] > vuAmp[k]) ? 0.045 : 0.13;
                vuAmp[k] += (vuTgt[k] - vuAmp[k]) * (1 - Math.exp(-dt / tau));
                const vdb = 20 * Math.log10(vuAmp[k] + 1e-6) - vuRef();
                const f = Math.max(0, Math.min(1, (vdb - VU_DBMIN) / (VU_DBMAX - VU_DBMIN)));
                if (f >= vuPk[k]) { vuPk[k] = f; vuPkT[k] = now + 700; }
                else if (now > vuPkT[k]) { vuPk[k] = Math.max(f, vuPk[k] - dt * 0.5); }
                const lit = Math.round(f * n), pk = Math.min(n - 1, Math.round(vuPk[k] * n) - 1);
                for (let i = 0; i < lit; i++) { c.fillStyle = vuSegCol(i, n); vuSeg(c, g, k, i); }
                if (pk >= lit && pk >= 0) { c.fillStyle = vuSegCol(pk, n); vuSeg(c, g, k, pk); }
            }
        }
        function vuSeg(c, g, k, i) {
            if (g.horiz) { const sw = g.w / g.n; c.fillRect(g.x + i * sw + 1, g.rows[k], sw - 2, g.bh); }
            else { const sh = g.h / g.n; c.fillRect(g.cols[k], g.y + g.h - (i + 1) * sh + 1, g.cw, sh - 2); }
        }
        function vuConnect() {
            if (vuSource) return;
            try { vuSource = new EventSource(VU_URL); } catch (e) { vuSource = null; return; }
            vuSource.onmessage = function(ev) {
                let d0 = null;
                try { d0 = JSON.parse(ev.data); } catch (e) { return; }
                setTimeout(function() { if (vuSource) vuApply(d0); }, window.qbCardOn ? 150 : VU_DELAY_MS);   // opóźnienie zgrywające VU z dźwiękiem (Qobuz: mniejsze)
            };
        }
        function vuVolComp() {                      // kompensacja suwaka głośności: VU pokazuje natężenie niezależnie od głośności
            try { const sl = document.getElementById('radio-volume'); const v = Math.max(0.04, Math.min(1, (parseFloat(sl && sl.value) || 100) / 100)); return Math.min(24, -20 * Math.log10(v)); } catch (e) { return 0; }
        }
        function vuApply(d) {
                try {
                    if (d.on) {
                        const vc = vuVolComp(); if (vc > 0.05) { d = Object.assign({}, d, { l: d.l + vc, r: d.r + vc, pl: d.pl + vc, pr: d.pr + vc, b: d.b ? d.b.map(function(x){ return x + vc; }) : d.b }); }
                        vuTgt[0] = Math.pow(10, d.l / 20); vuTgt[1] = Math.pow(10, d.r / 20);
                        if (d.b) { for (let i = 0; i < VU_NB; i++) { vuBandTgt[i] = d.b[i]; } }
                        const m = (d.l + d.r) / 2;                       // wspólna kalibracja dla obu kanałów (zachowuje balans L/R)
                        if (vuAvgDb === null) { vuAvgDb = m; vuAvgN = 1; }
                        else { vuAvgN++; vuAvgDb += (m - vuAvgDb) * Math.max(1 - Math.exp(-1 / (30 * VU_AVG_TAU)), 1 / vuAvgN); }
                        const now = performance.now();
                        if (d.pl > -1) { vuLamp[0] = now + 450; } if (d.pr > -1) { vuLamp[1] = now + 450; }
                    } else { vuTgt[0] = 0; vuTgt[1] = 0; for (let i = 0; i < VU_NB; i++) { vuBandTgt[i] = -90; } }
                } catch (e) {}
        }
        function vuDisconnect() { if (vuSource) { vuSource.close(); vuSource = null; } }

        function vuFrac(db) {
            if (db <= VU_MARKS[0][0]) return 0; if (db >= VU_MARKS[VU_MARKS.length - 1][0]) return 1;
            for (let i = 1; i < VU_MARKS.length; i++) {
                if (db <= VU_MARKS[i][0]) { const a = VU_MARKS[i - 1], b = VU_MARKS[i]; return a[1] + (b[1] - a[1]) * (db - a[0]) / (b[0] - a[0]); }
            }
            return 1;
        }
        function rrect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

        function vuLayout() {
            if (vuIsBars()) { vuLayoutBars(); return; }
            const P = vuPal();
            const W = vuCanvas.width, H = vuCanvas.height;
            const left = 56, right = 56, top = 22, reserve = (W > 900) ? 82 : 58, gap = 30;
            const aw = W - left - right, ah = H - top - reserve;
            const G = vuGeo(); let fh = Math.min(ah, ((aw - gap) / 2) / G.asp); const fw = fh * G.asp;
            const x0 = left + (aw - (2 * fw + gap)) / 2, y0 = top + (ah - fh) / 2;
            const faces = [{ x: x0, y: y0 }, { x: x0 + fw + gap, y: y0 }];
            vuGeom = { W: W, H: H, fw: fw, fh: fh, faces: faces, style: vuStyle };
            // statyczna warstwa: tło + dwie tarcze
            vuFace = document.createElement('canvas'); vuFace.width = W; vuFace.height = H;
            const c = vuFace.getContext('2d');
            c.fillStyle = P.bg; c.fillRect(0, 0, W, H);
            const vg = c.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, W * 0.7);
            vg.addColorStop(0, P.glow); vg.addColorStop(1, 'rgba(0,0,0,0.6)'); c.fillStyle = vg; c.fillRect(0, 0, W, H);
            for (let k = 0; k < 2; k++) { vuDrawFace(c, faces[k].x, faces[k].y, fw, fh, k === 0 ? 'L' : 'R'); }
        }
        function vuPivot(x, y, w, h) { const G = vuGeo(); if (G.round) { return { px: x + w / 2, py: y + h / 2, r: h * 0.40 }; } return { px: x + w / 2, py: y + h * G.py, r: h * G.rr }; }
        function vuAngle(f) { const G = vuGeo(), a0 = G.a0 * Math.PI / 180, a1 = G.a1 * Math.PI / 180; return a0 + (a1 - a0) * f; }

        function vuDrawDial(c, x, y, w, h, tag) {
            const P = vuPal(), cx = x + w / 2, cy = y + h / 2, R = h / 2, p = vuPivot(x, y, w, h), fr0 = vuFrac(0);
            c.beginPath(); c.arc(cx, cy, R + 10, 0, 6.2832); c.fillStyle = P.bezel; c.fill(); c.lineWidth = 3; c.strokeStyle = P.rim; c.stroke();
            const g = c.createRadialGradient(cx, cy - R * 0.15, R * 0.05, cx, cy, R);
            g.addColorStop(0, P.f0); g.addColorStop(0.55, P.f1); g.addColorStop(1, P.f2);
            c.beginPath(); c.arc(cx, cy, R, 0, 6.2832); c.fillStyle = g; c.fill();
            c.save(); c.beginPath(); c.arc(cx, cy, R, 0, 6.2832); c.clip();
            c.beginPath(); c.arc(p.px, p.py, p.r - R * 0.01, vuAngle(fr0) - Math.PI / 2, vuAngle(1) - Math.PI / 2); c.lineWidth = R * 0.07; c.strokeStyle = P.redArc; c.stroke();
            c.beginPath(); c.arc(p.px, p.py, p.r, vuAngle(0) - Math.PI / 2, vuAngle(fr0) - Math.PI / 2); c.lineWidth = Math.max(2, R * 0.018); c.strokeStyle = P.ink; c.stroke();
            for (let i = 0; i <= 40; i++) {
                const f = i / 40, a = vuAngle(f) - Math.PI / 2, l0 = p.r - R * 0.045, l1 = p.r + R * 0.01;
                c.beginPath(); c.moveTo(p.px + Math.cos(a) * l0, p.py + Math.sin(a) * l0); c.lineTo(p.px + Math.cos(a) * l1, p.py + Math.sin(a) * l1);
                c.lineWidth = 1.2; c.strokeStyle = f >= fr0 ? P.red : P.ink; c.stroke();
            }
            c.textAlign = 'center'; c.textBaseline = 'middle';
            for (let i = 0; i < VU_MARKS.length; i++) {
                const db = VU_MARKS[i][0], a = vuAngle(VU_MARKS[i][1]) - Math.PI / 2, major = VU_LABELS.indexOf(db) >= 0, red = db >= 0;
                const l0 = p.r - R * (major ? 0.14 : 0.09), l1 = p.r + R * 0.025;
                c.beginPath(); c.moveTo(p.px + Math.cos(a) * l0, p.py + Math.sin(a) * l0); c.lineTo(p.px + Math.cos(a) * l1, p.py + Math.sin(a) * l1);
                c.lineWidth = Math.max(1.5, R * (major ? 0.022 : 0.012)); c.strokeStyle = red ? P.red : P.ink; c.stroke();
                if (major) { const lr = p.r - R * 0.26; c.font = '700 ' + Math.round(R * 0.115) + 'px sans-serif'; c.fillStyle = red ? P.red : P.ink; c.fillText((db > 0 ? '+' : '') + db, p.px + Math.cos(a) * lr, p.py + Math.sin(a) * lr); }
            }
            c.fillStyle = P.ink; c.font = 'italic 800 ' + Math.round(R * 0.22) + 'px sans-serif'; c.fillText('VU', cx, cy + R * 0.30);
            c.font = '700 ' + Math.round(R * 0.13) + 'px sans-serif'; c.fillText(tag, cx, cy + R * 0.52);
            c.beginPath(); c.arc(cx, cy + R * 0.72, h * 0.028, 0, 6.2832); c.fillStyle = '#5a2020'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = P.ink; c.stroke();
            const sh = c.createLinearGradient(0, y, 0, y + h * 0.6); sh.addColorStop(0, 'rgba(255,255,255,0.10)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
            c.fillStyle = sh; c.fillRect(x, y, w, h * 0.6);
            c.restore();
        }
        function vuDrawFace(c, x, y, w, h, tag) {
            if (vuGeo().round) { vuDrawDial(c, x, y, w, h, tag); return; }
            const P = vuPal();
            // oprawa
            rrect(c, x - 12, y - 12, w + 24, h + 24, 16); c.fillStyle = P.bezel; c.fill();
            c.lineWidth = 2; c.strokeStyle = P.rim; c.stroke();
            // tarcza (podświetlane złoto)
            const cx = x + w / 2, cyg = y + h * 0.95;
            const g = c.createRadialGradient(cx, cyg, h * 0.08, cx, cyg, h * 1.25);
            g.addColorStop(0, P.f0); g.addColorStop(0.45, P.f1); g.addColorStop(1, P.f2);
            rrect(c, x, y, w, h, 8); c.fillStyle = g; c.fill();
            c.save(); rrect(c, x, y, w, h, 8); c.clip();
            const p = vuPivot(x, y, w, h);
            // czerwona strefa 0..+3
            const fr0 = vuFrac(0), fr1 = 1;
            c.beginPath(); c.arc(p.px, p.py, p.r - h * 0.02, vuAngle(fr0) - Math.PI / 2, vuAngle(fr1) - Math.PI / 2); c.lineWidth = h * 0.04; c.strokeStyle = P.redArc; c.stroke();
            // łuk skali
            c.beginPath(); c.arc(p.px, p.py, p.r, vuAngle(0) - Math.PI / 2, vuAngle(fr0) - Math.PI / 2); c.lineWidth = Math.max(2, h * 0.012); c.strokeStyle = P.ink; c.stroke();
            // kreski i opisy
            c.textAlign = 'center'; c.textBaseline = 'middle';
            for (let i = 0; i < VU_MARKS.length; i++) {
                const db = VU_MARKS[i][0], a = vuAngle(VU_MARKS[i][1]) - Math.PI / 2;
                const major = VU_LABELS.indexOf(db) >= 0, red = db >= 0;
                const l0 = p.r - h * (major ? 0.07 : 0.045), l1 = p.r + h * 0.012;
                c.beginPath(); c.moveTo(p.px + Math.cos(a) * l0, p.py + Math.sin(a) * l0); c.lineTo(p.px + Math.cos(a) * l1, p.py + Math.sin(a) * l1);
                c.lineWidth = Math.max(1.5, h * (major ? 0.011 : 0.007)); c.strokeStyle = red ? P.red : P.ink; c.stroke();
                if (major) {
                    const lr = p.r + h * 0.075; c.font = '700 ' + Math.round(h * 0.075) + 'px sans-serif'; c.fillStyle = red ? P.red : P.ink;
                    c.fillText((db > 0 ? '+' : '') + db, p.px + Math.cos(a) * lr, p.py + Math.sin(a) * lr);
                }
            }
            // napisy
            c.fillStyle = P.ink; c.font = 'italic 800 ' + Math.round(h * 0.15) + 'px sans-serif'; c.fillText('VU', cx, y + h * 0.70);
            c.font = '700 ' + Math.round(h * 0.09) + 'px sans-serif'; c.textAlign = 'left'; c.fillText(tag, x + w * 0.07, y + h * 0.86);
            // dioda szczytu (wyłączona)
            c.beginPath(); c.arc(x + w * 0.9, y + h * 0.13, h * 0.035, 0, 6.2832); c.fillStyle = '#5a2020'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = P.ink; c.stroke();
            // winietowanie tarczy
            const vg = c.createLinearGradient(0, y, 0, y + h); vg.addColorStop(0, 'rgba(0,0,0,0.18)'); vg.addColorStop(0.25, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.22)');
            c.fillStyle = vg; c.fillRect(x, y, w, h);
            c.restore();
        }

        function drawVu(ts) {
            if (!vuRunning) return;
            vuRaf = requestAnimationFrame(drawVu);
            if (ts - vuLast < 40) return;
            const dt = vuLast ? Math.min(0.1, (ts - vuLast) / 1000) : 0.033; vuLast = ts;
            if (!vuGeom || vuGeom.W !== vuCanvas.width || vuGeom.H !== vuCanvas.height || vuGeom.style !== vuStyle) { vuLayout(); }
            const g = vuGeom, c = vuCtx, now = performance.now(), G = vuGeo();
            c.drawImage(vuFace, 0, 0);
            if (vuIsBars()) { vuDrawBars(c, dt, now); return; }
            for (let k = 0; k < 2; k++) {
                // balistyka VU: szybki narost, wolniejszy opad (w skali liniowej)
                const tau = (vuTgt[k] > vuAmp[k]) ? 0.07 : 0.14;
                vuAmp[k] += (vuTgt[k] - vuAmp[k]) * (1 - Math.exp(-dt / tau));
                const vdb = 20 * Math.log10(vuAmp[k] + 1e-6) - vuRef();
                const f = vuFrac(vdb);
                const x = g.faces[k].x, y = g.faces[k].y, w = g.fw, h = g.fh, p = vuPivot(x, y, w, h);
                const a = vuAngle(f) - Math.PI / 2, len = p.r + h * (G.round ? 0.02 : 0.05);
                c.save(); vuClipPath(c, x, y, w, h); c.clip();
                // cień i wskazówka
                c.lineCap = 'round';
                c.beginPath(); c.moveTo(p.px + 4, p.py + 4); c.lineTo(p.px + Math.cos(a) * len + 4, p.py + Math.sin(a) * len + 4);
                c.lineWidth = Math.max(2, h * 0.014); c.strokeStyle = 'rgba(40,25,5,0.28)'; c.stroke();
                c.beginPath(); c.moveTo(p.px, p.py); c.lineTo(p.px + Math.cos(a) * len, p.py + Math.sin(a) * len);
                c.lineWidth = Math.max(2, h * 0.012); c.strokeStyle = vuPal().needle; c.stroke();
                if (G.round) {
                    c.beginPath(); c.moveTo(p.px, p.py); c.lineTo(p.px - Math.cos(a) * h * 0.08, p.py - Math.sin(a) * h * 0.08);
                    c.lineWidth = Math.max(3, h * 0.02); c.strokeStyle = vuPal().needle; c.stroke();
                    c.beginPath(); c.arc(p.px, p.py, h * 0.035, 0, 6.2832); c.fillStyle = '#111'; c.fill(); c.lineWidth = 2; c.strokeStyle = vuPal().rim; c.stroke();
                }
                c.restore();
                // dioda szczytu
                if (now < vuLamp[k]) {
                    const lx = G.round ? x + w / 2 : x + w * 0.9, ly = G.round ? y + h * 0.86 : y + h * 0.13, lr = h * (G.round ? 0.028 : 0.035);
                    const lg = c.createRadialGradient(lx, ly, 0, lx, ly, lr * 3);
                    lg.addColorStop(0, 'rgba(255,60,60,0.9)'); lg.addColorStop(1, 'rgba(255,60,60,0)');
                    c.fillStyle = lg; c.fillRect(lx - lr * 3, ly - lr * 3, lr * 6, lr * 6);
                    c.beginPath(); c.arc(lx, ly, lr, 0, 6.2832); c.fillStyle = '#ff5252'; c.fill();
                }
            }
        }
        function startVu() {
            if (vuRunning) return;
            vuRunning = true; vuLast = 0; vuConnect(); vuRaf = requestAnimationFrame(drawVu);
        }
        function stopVu(keep) {
            vuRunning = false; if (vuRaf) { cancelAnimationFrame(vuRaf); vuRaf = null; }
            vuDisconnect();
            if (!keep) { vuCtx.clearRect(0, 0, vuCanvas.width, vuCanvas.height); vuAmp[0] = vuAmp[1] = vuTgt[0] = vuTgt[1] = 0; vuLamp[0] = vuLamp[1] = 0; }
        }
        
// ================== sterowanie: przycisk w panelu radia, wykrywanie dźwięku, pokaz po bezczynności ==================
var FR_IDLE_MS = 10000, SILENCE_DB = -62, SOUND_HOLD_MS = 2500, MIN_SOUND_MS = 1500;
var vuOn = false; try { vuOn = localStorage.getItem('fr24VuOn') === '1'; } catch (e) {}
var btn = document.getElementById('radio-vu-toggle'), detSrc = null, lastSound = 0, soundSince = 0, lastTouch = Date.now(), shown = false;
function paintBtn(){
  if (!btn) return;
  btn.classList.toggle('on', vuOn);
  var sm = btn.querySelector('small'); if (sm) sm.textContent = vuOn ? ((VU_STYLES.indexOf(vuStyle) + 1) + '/' + (VU_STYLES.length - 1)) : 'wył.';
}
function detConnect(){
  if (detSrc) return;
  try { detSrc = new EventSource(VU_URL); } catch (e) { detSrc = null; return; }
  detSrc.onmessage = function(ev){
    var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
    if (d.on && Math.max(d.l, d.r) > SILENCE_DB){ var n = Date.now(); lastSound = n; if (!soundSince) soundSince = n; }
  };
}
function detClose(){ if (detSrc){ detSrc.close(); detSrc = null; } soundSince = 0; lastSound = 0; }
function show(){
  if (shown) return; shown = true;
  vuGeom = null; vuCv.style.display = 'block'; void vuCv.offsetWidth; vuCv.style.pointerEvents = 'auto'; vuCv.style.opacity = 1; startVu();
}
function hide(){
  if (!shown) return; shown = false;
  vuCv.style.opacity = 0; vuCv.style.pointerEvents = 'none';
  setTimeout(function(){ if (!shown){ stopVu(); vuCv.style.display = 'none'; } }, 1000);
}
vuCv.addEventListener('pointerdown', function(e){ lastTouch = Date.now(); hide(); e.stopPropagation(); e.preventDefault(); }, true);
document.addEventListener('pointerdown', function(){ lastTouch = Date.now(); }, true);
setInterval(function(){
  if (!vuOn) return;
  var now = Date.now(), soundNow = now - lastSound < SOUND_HOLD_MS; if (!soundNow) soundSince = 0;
  var night = document.body.classList.contains('night-mode');
  var want = soundNow && now - soundSince > MIN_SOUND_MS && now - lastTouch >= FR_IDLE_MS && !night && vuStyle !== 'none';
  if (want && !shown) show();
  else if (shown && (!soundNow || night)) hide();
}, 500);
function setOn(v){
  vuOn = !!v; try { localStorage.setItem('fr24VuOn', vuOn ? '1' : '0'); } catch (e) {}
  if (vuOn){ detConnect(); lastTouch = Date.now(); } else { hide(); detClose(); }
  paintBtn(); vuToast(vuOn ? 'Wskaźniki VU: włączone (pojawią się przy dźwięku)' : 'Wskaźniki VU: wyłączone');
}
function nextStyle(){
  var n = VU_STYLES.length - 1;   // bez 'none'
  vuStyle = VU_STYLES[(VU_STYLES.indexOf(vuStyle) + 1) % n];
  try { localStorage.setItem('fr24VuStyle', vuStyle); } catch (e) {}
  vuGeom = null; paintBtn(); vuToast('VU: ' + (VU_NAMES[vuStyle] || vuStyle));
}
if (vuStyle === 'none') vuStyle = 'gold';
if (btn){
  var pt = null, longDone = false;
  btn.addEventListener('pointerdown', function(){ longDone = false; pt = setTimeout(function(){ longDone = true; if (!vuOn) setOn(true); nextStyle(); }, 650); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function(t){ btn.addEventListener(t, function(){ clearTimeout(pt); }); });
  btn.addEventListener('click', function(){ if (longDone){ longDone = false; return; } setOn(!vuOn); });
}
paintBtn(); if (vuOn) detConnect();
window.__fr24Vu = { on: function(){ return vuOn; }, set: setOn, show: show, hide: hide, next: nextStyle };
})();
