/* Decki: odtwarzacz CD, magnetofon kasetowy, gramofon — pełnoekranowa nakładka sterowana Spotify / Qobuz.
   Własny projekt; dane: Spotify (127.0.0.1:5071) i Qobuz (127.0.0.1:5070/qb). Przycisk otwierający: #radio-decks-toggle. */
(function(){
'use strict';
if (window.LesnicaDecks) return;
var BR = 'http://127.0.0.1:5071', QB = 'http://127.0.0.1:5070/qb', QV = 'http://127.0.0.1:8769/qb';
/* 'bridges' = mostki Spotify/Qobuz (panel FR24), 'volumio' = socket.io Volumio (volumiostacja) */
var MODE = 'bridges';
var navUntil = 0, spBack = 0, spT = 0;
(function(){ var f0 = window.fetch; if (!f0 || f0.__dk) return; var f1 = function(u){ try { if (/\/control\/(next|previous)/.test(String((u && u.url) || u))) navUntil = Date.now() + 7000; } catch (e) {} return f0.apply(this, arguments); }; f1.__dk = 1; window.fetch = f1; })();
var DECKS = ['cd', 'kaseta', 'gramofon'], NAMES = { cd: 'CD', kaseta: 'KASETA', gramofon: 'GRAMOFON' };
var ACC = { cd: '#46c9ff', kaseta: '#ffb23e', gramofon: '#ff8a4a' };
var deck = 'cd'; try { var sv = localStorage.getItem('lesnicaDeck'); if (DECKS.indexOf(sv) >= 0) deck = sv; } catch (e) {}
var open = false, S = { src: '', has: false, title: '', artist: '', cover: '', pos: 0, dur: 0, at: 0, playing: false, shuffle: false };
var cov = new Image(), covUrl = '', hold = 0, seeking = false, seekF = 0;
cov.onload = function(){ fullKey = ''; };   /* okładka dotarła po pierwszym malowaniu: odśwież całą planszę */
var halted = false;   /* stop (nie pauza): zatrzymuje talerz/szpule i odkłada ramię gramofonu */
var ang = 0, w = 0, armD = 0, armInit = false, raf = 0, last = 0, lastPaint = 0, paintGap = 16, paintEma = 6, paintCount = 0, frameNo = 0, fullKey = '', W = 1280, H = 400, sc = 1;
/* animacje wkładania nośnika (tylko przy starcie pierwszego utworu po ciszy) */
var ins = { on: false, deck: '', t: 0 }, INS_DUR = { cd: 3.0, kaseta: 1.8, gramofon: 1.9 };
var trigGuard = 0;   /* ostatnie wyzwolenie efektu (ms) - blokuje dublowanie */
function seg(t, a, b){ return Math.max(0, Math.min(1, (t - a) / (b - a))); }
function eo3(x){ return 1 - Math.pow(1 - x, 3); }
function eio(x){ return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
function startIns(){ ins.on = true; ins.deck = deck; ins.t = 0; w = 0; armInit = false; }
/* Natychmiastowe wyzwolenie efektu z panelu (po starcie utworu): bez pauzy/przewijania. */
var trigSrc = '';
function trigger(src, quality){
  var now = Date.now(); if (src === trigSrc && now - trigGuard < 4000) return;   // nie dubluj tego samego źródła
  trigGuard = now; trigSrc = src; halted = false; justStopped = 0;
  var d = deckFor({ src: src, quality: quality || '' });
  setDeck(d); closeSpPage(); startIns(); openD(); frontPanel();
}

/* ---------- DOM ---------- */
var css = document.createElement('style');
css.textContent =
'#dk{position:fixed;inset:0;z-index:450000;display:none;background:#0a0c0f;overflow:hidden;font-family:"Barlow Condensed","Barlow",system-ui,sans-serif;color:#eef3f7;user-select:none;-webkit-user-select:none;touch-action:manipulation}' +
'#dk.on{display:block}#dk canvas{position:absolute;left:0;top:0}' +
'#dk .pn{position:absolute;top:0;bottom:0;overflow:hidden}#dk .pi{position:absolute;left:0;top:0;width:480px;height:400px;transform-origin:0 0}' +
'#dk .src{position:absolute;left:30px;top:26px;font:600 15px/1 "Barlow Condensed","Barlow",system-ui,sans-serif;letter-spacing:.22em;opacity:.55}' +
'#dk .ti{position:absolute;left:30px;top:52px;width:330px;max-height:92px;padding-bottom:4px;overflow:hidden;font:700 32px/1.14 "Barlow Condensed","Barlow",system-ui,sans-serif;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}' +
'#dk .ar{position:absolute;left:30px;top:142px;width:330px;font:500 22px/1.1 "Barlow Condensed","Barlow",system-ui,sans-serif;opacity:.75;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
'#dk .sk{position:absolute;left:30px;top:196px;width:330px;height:40px;display:flex;align-items:center;gap:10px;font:600 16px/1 "Barlow Condensed","Barlow",system-ui,sans-serif;font-variant-numeric:tabular-nums}' +
'#dk .bar{position:relative;flex:1;height:34px;display:flex;align-items:center;touch-action:none}' +
'#dk .bar i{display:block;width:100%;height:6px;border-radius:3px;background:rgba(255,255,255,.16)}' +
'#dk .bar b{position:absolute;left:0;top:14px;height:6px;border-radius:3px;background:var(--ac)}' +
'#dk .bar u{position:absolute;top:50%;left:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:#fff;box-shadow:0 1px 5px rgba(0,0,0,.7)}' +
'#dk .tr{position:absolute;left:30px;top:248px;width:330px;display:flex;gap:8px;justify-content:space-between}' +
'#dk .tr button{flex:1;height:64px;border:0;border-radius:12px;color:#eef3f7;display:flex;align-items:center;justify-content:center;padding:0;cursor:pointer;touch-action:manipulation;' +
'background:linear-gradient(#4a5058,#2a2f35 55%,#22262b);box-shadow:0 3px 0 #0b0d10,inset 0 1px 0 rgba(255,255,255,.22),0 6px 10px rgba(0,0,0,.5)}' +
'#dk .tr button:active{transform:translateY(3px);box-shadow:0 0 0 #0b0d10,inset 0 1px 6px rgba(0,0,0,.6)}' +
'#dk .tr .pp{background:linear-gradient(var(--ac),color-mix(in srgb,var(--ac) 62%,#000));color:#06121a;flex:1.35}' +
'#dk .tr .rnd.on{background:linear-gradient(var(--ac),color-mix(in srgb,var(--ac) 62%,#000));color:#06121a;box-shadow:0 3px 0 #0b0d10,inset 0 1px 0 rgba(255,255,255,.3),0 0 14px color-mix(in srgb,var(--ac) 40%,transparent)}' +
'#dk .tr svg{width:30px;height:30px;fill:currentColor}' +
'#dk .sw{position:absolute;left:30px;top:336px;width:330px;display:flex;gap:7px}' +
'#dk .sw button{flex:1;height:42px;border-radius:21px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.05);color:#eef3f7;font:700 14px/1 "Barlow Condensed","Barlow",system-ui,sans-serif;letter-spacing:.08em;cursor:pointer;touch-action:manipulation}' +
'#dk .sw button.on{background:var(--ac);color:#06121a;border-color:transparent}' +
'#dk .jog{position:absolute;left:380px;top:84px;width:84px;height:84px;border-radius:50%;touch-action:none;cursor:grab;background:conic-gradient(#646b75,#2b3037 6%,#646b75 12.5%,#2b3037 18.5%,#646b75 25%,#2b3037 31%,#646b75 37.5%,#2b3037 43.5%,#646b75 50%,#2b3037 56%,#646b75 62.5%,#2b3037 68.5%,#646b75 75%,#2b3037 81%,#646b75 87.5%,#2b3037 93.5%,#646b75);box-shadow:0 0 0 3px #15181c,0 5px 12px rgba(0,0,0,.65),inset 0 0 0 2px rgba(255,255,255,.14)}' +
'#dk .jog i{position:absolute;left:50%;top:6px;width:9px;height:9px;margin-left:-4.5px;border-radius:50%;background:var(--ac);box-shadow:0 0 6px var(--ac)}' +
'#dk .jog b{position:absolute;inset:23px;border-radius:50%;background:radial-gradient(#3b4148,#1a1d21);box-shadow:inset 0 0 0 1px rgba(255,255,255,.14),inset 0 2px 6px rgba(0,0,0,.6)}' +
'#dk .jl,#dk .vl{position:absolute;left:372px;width:100px;text-align:center;font:600 11px/1 "Barlow Condensed","Barlow",system-ui,sans-serif;letter-spacing:.2em;opacity:.5}#dk .jl{top:174px}#dk .vl{top:382px}' +
'#dk .vol{position:absolute;left:390px;top:200px;width:64px;height:176px;touch-action:none;cursor:pointer}' +
'#dk .vol i{position:absolute;left:50%;top:0;bottom:0;width:10px;margin-left:-5px;border-radius:5px;background:#0b0d10;box-shadow:inset 0 1px 4px rgba(0,0,0,.8),0 0 0 1px rgba(255,255,255,.14)}' +
'#dk .vol b{position:absolute;left:50%;bottom:0;width:4px;margin-left:-2px;border-radius:2px;background:var(--ac);height:50%}' +
'#dk .vol u{position:absolute;left:50%;width:44px;height:24px;margin-left:-22px;bottom:50%;margin-bottom:-12px;border-radius:6px;background:linear-gradient(#eceef0,#9aa0a7 55%,#6d737a);box-shadow:0 3px 8px rgba(0,0,0,.7),inset 0 1px 0 #fff}' +
'#dk .vol u::after{content:"";position:absolute;left:8px;right:8px;top:11px;height:2px;background:#2a2d31;border-radius:1px}' +
'#dk .pn{z-index:3}#dk .x{position:absolute;right:0;top:0;width:76px;height:76px;border:0;background:none;color:#fff;opacity:.2;font:300 40px/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation;z-index:4}' +
'#dk .x:active{opacity:.6}' +
/* układ pionowy (ekran volumiostacji 848x480): sztuka u góry, pasek sterowania u dołu */
'#dk.tall .pn{left:0;right:0;top:auto;bottom:0;width:auto;height:auto}' +
'#dk.tall .pi{left:0;top:0}' +
'#dk.tall .src{left:20px;top:8px;font-size:12px;letter-spacing:.22em}' +
'#dk.tall .ti{left:20px;top:24px;width:470px;max-height:32px;font-size:25px;line-height:1.22;-webkit-line-clamp:1}' +
'#dk.tall .ar{left:20px;top:58px;width:470px;font-size:17px}' +
'#dk.tall .sk{left:20px;top:88px;width:470px;height:26px;gap:8px;font-size:13px}' +
'#dk.tall .bar{height:26px}#dk.tall .bar b{top:10px;height:5px}#dk.tall .bar u{width:14px;height:14px;margin:-7px 0 0 -7px}' +
'#dk.tall .tr{left:508px;top:10px;width:320px;height:52px;gap:6px}' +
'#dk.tall .tr button{height:52px;border-radius:10px}' +
'#dk.tall .tr .pp{flex:1.3}#dk.tall .tr svg{width:24px;height:24px}' +
'#dk.tall .sw{left:508px;top:70px;width:320px;height:34px;gap:6px}' +
'#dk.tall .sw button{height:34px;border-radius:17px;font-size:12px}' +
'#dk.tall .jog,#dk.tall .jl,#dk.tall .vl,#dk.tall .vol{display:none}' +
'#dk.tall .x{width:64px;height:64px;font-size:34px;opacity:.3}';
document.head.appendChild(css);

var root = document.createElement('div'); root.id = 'dk';
root.innerHTML = '<canvas></canvas><div class="pn"><div class="pi">' +
  '<div class="src"></div><div class="ti"></div><div class="ar"></div>' +
  '<div class="sk"><span class="c0">0:00</span><div class="bar"><i></i><b></b><u></u></div><span class="c1">0:00</span></div>' +
  '<div class="tr"><button type="button" class="rnd" data-a="random" aria-label="Losowo" aria-pressed="false"></button><button type="button" data-a="prev" aria-label="Poprzedni"></button><button type="button" class="pp" data-a="pp" aria-label="Odtwarzaj / pauza"></button>' +
  '<button type="button" data-a="stop" aria-label="Stop"></button><button type="button" data-a="next" aria-label="Następny"></button></div>' +
  '<div class="jog"><b></b><i></i></div><div class="jl">PRZEWIJANIE</div><div class="vol"><i></i><b></b><u></u></div><div class="vl">VOL</div><div class="sw"></div></div></div><button type="button" class="x" aria-label="Zamknij">×</button>';
document.body.appendChild(root);
var cv = root.querySelector('canvas'), ctx = cv.getContext('2d'), pn = root.querySelector('.pn'), pi = root.querySelector('.pi');
/* osobna, mała kanwa na obracającą się etykietę: duża kanwa nie musi być wtedy przemalowywana w miejscu etykiety */
var lab = document.createElement('canvas'); lab.id = 'dklab'; lab.style.zIndex = '2'; root.insertBefore(lab, pn);
var lctx = lab.getContext('2d'), cvX0 = 0, cvY0 = 0, cvScale = 1;
var kasBaseKey = '';
var eSrc = root.querySelector('.src'), eTi = root.querySelector('.ti'), eAr = root.querySelector('.ar'), eC0 = root.querySelector('.c0'), eC1 = root.querySelector('.c1');
var bar = root.querySelector('.bar'), bFill = bar.querySelector('b'), bKn = bar.querySelector('u'), sw = root.querySelector('.sw');
var IC = { prev: '<svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>', next: '<svg viewBox="0 0 24 24"><path d="M16 6h2v12h-2zM6 18V6l8.5 6z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>', pause: '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>', stop: '<svg viewBox="0 0 24 24"><path d="M7 7h10v10H7z"/></svg>',
  shuf: '<svg viewBox="0 0 24 24"><path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z"/></svg>' };
var bPrev = root.querySelector('[data-a=prev]'), bPP = root.querySelector('[data-a=pp]'), bStop = root.querySelector('[data-a=stop]'), bNext = root.querySelector('[data-a=next]'), bRnd = root.querySelector('[data-a=random]');
bPrev.innerHTML = IC.prev; bNext.innerHTML = IC.next; bStop.innerHTML = IC.stop; bPP.innerHTML = IC.play; bRnd.innerHTML = IC.shuf;
DECKS.forEach(function(d){ var b = document.createElement('button'); b.type = 'button'; b.textContent = NAMES[d]; b.dataset.d = d; sw.appendChild(b); });

function setDeck(d){ deck = d; kasBaseKey = ''; try { localStorage.setItem('lesnicaDeck', d); } catch (e) {} root.style.setProperty('--ac', ACC[d]);
  Array.prototype.forEach.call(sw.children, function(b){ b.classList.toggle('on', b.dataset.d === d); }); armInit = false; labPlace(); }
sw.addEventListener('click', function(e){ e.stopPropagation(); var b = e.target.closest('button'); if (b) { ins.on = false; setDeck(b.dataset.d); } });

/* ---------- koło przewijania i pionowa głośność ---------- */
var jog = root.querySelector('.jog'), jdrag = null;
function jAng(e){ var r = jog.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)); }
jog.addEventListener('pointerdown', function(e){ if (!S.dur) return; e.stopPropagation(); e.preventDefault(); try { jog.setPointerCapture(e.pointerId); } catch (x) {} seekF = frac(); jdrag = { a: jAng(e) }; seeking = true; });
jog.addEventListener('pointermove', function(e){ if (!jdrag) return; var a = jAng(e), d = a - jdrag.a; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; jdrag.a = a;
  seekF = Math.max(0, Math.min(1, seekF + d / (2 * Math.PI) * 60000 / S.dur)); });   // jeden obrót = minuta utworu
function jEnd(){ if (!jdrag) return; jdrag = null; seeking = false; var ms = Math.round(seekF * S.dur); S.pos = ms; S.at = Date.now(); hold = Date.now() + 1800; post('/control/seek?position_ms=' + ms).then(function(){ setTimeout(poll, 800); }); }
jog.addEventListener('pointerup', jEnd); jog.addEventListener('pointercancel', jEnd);
var vol = root.querySelector('.vol'), vFill = vol.querySelector('b'), vKn = vol.querySelector('u'), vLab = root.querySelector('.vl'), mvol = document.getElementById('radio-volume'), vdrag = false, vHold = 0;
function vSet(v, fire){ v = Math.max(0, Math.min(100, Math.round(v))); vFill.style.height = v + '%'; vKn.style.bottom = v + '%'; vLab.textContent = 'VOL  ' + v;
  if (fire && mvol) { mvol.value = v; mvol.dispatchEvent(new Event('input', { bubbles: true })); mvol.dispatchEvent(new Event('change', { bubbles: true })); } }
function vOf(e){ var r = vol.getBoundingClientRect(); return (1 - (e.clientY - r.top) / r.height) * 100; }
vol.addEventListener('pointerdown', function(e){ e.stopPropagation(); e.preventDefault(); vdrag = true; try { vol.setPointerCapture(e.pointerId); } catch (x) {} vSet(vOf(e), true); });
vol.addEventListener('pointermove', function(e){ if (vdrag) vSet(vOf(e), true); });
function vEnd(){ vdrag = false; vHold = Date.now() + 2500; }
vol.addEventListener('pointerup', vEnd); vol.addEventListener('pointercancel', vEnd);

/* ---------- dane ---------- */
function pickImg(imgs){ if (!imgs || !imgs.length) return ''; var b = null; imgs.forEach(function(i){ if ((i.width || 0) >= 300 && (!b || i.width < b.width)) b = i; }); return (b || imgs[0]).url || ''; }
var SP = null, QS = null, busy = false;
async function pollSp(){ if (Date.now() < spBack) return undefined; try { var r = await fetch(BR + '/api/me/player'); if (r.status === 429) { var ra = parseInt(r.headers.get('Retry-After') || '30', 10) || 30; spBack = Date.now() + Math.min(30, Math.max(3, ra)) * 1000; return undefined; } if (r.status === 204) return null; if (r.status !== 200) { spBack = Date.now() + 3000; return undefined; } var j = await r.json(); var it = j && j.item; if (!it) return null;
  return { src: 'sp', title: it.name || '', artist: it.artists ? it.artists.map(function(a){ return a.name; }).join(', ') : ((it.show && it.show.name) || ''),
    album: (it.album && it.album.name) || (it.show && it.show.name) || '',
    cover: pickImg((it.album && it.album.images) || it.images || (it.show && it.show.images)), pos: j.progress_ms || 0, dur: it.duration_ms || 0, playing: !!j.is_playing, shuffle: !!j.shuffle_state }; } catch (e) { spBack = Date.now() + 3000; return undefined; } }
async function pollQb(){ try { var r = await fetch(QB + '/player'); var j = await r.json(); if (!(j && j.running && j.has)) return null;
  return { src: 'qb', title: j.title || '', artist: j.artist || '', album: j.album || '', cover: j.art || '', quality: j.quality || '', pos: j.pos_ms || 0, dur: j.dur_ms || 0, playing: !!j.playing, shuffle: !!j.shuffle }; } catch (e) { return null; } }
/* jakość utworu -> deck: Hi-Res/CD-quality -> CD, lossy (mp3/aac/320) -> gramofon, FLAC 16/44.1 -> kaseta */
function deckFor(c){
  var q = c.quality || '';
  if (c.src === 'vm' || c.src === 'td') {   /* Volumio: jakość z getState (bitdepth/samplerate/bitrate) */
    if (/24 ?BIT|(88|96|176|192) ?KHZ/.test(q)) return 'cd';
    if (/16 ?BIT/.test(q)) return 'kaseta';
    return 'gramofon';
  }
  if (/hi-?res|24[- ]?bit|\b(88|96|176|192)(\.\d)?\s*khz/i.test(q)) return 'cd';
  if (/mp3|aac|lossy|\b(128|192|256|320)\s*kbps/i.test(q) && !/flac|cd|16[- ]?bit/i.test(q)) return 'gramofon';
  if (c.src !== 'qb') return 'gramofon';   /* Spotify: 320 kbps lossy, brak info o jakosci */
  return 'kaseta';
}
var lastP = null, lastKey = '', lastSrc = '';
var lastAlb = '';   /* album ostatnio granego utworu - animacja tylko przy zmianie plyty (albumu/okladki) */
function albKey(c){ return c.album ? ('a|' + c.album) : ('t|' + (c.title || '')); }
function spPageOpen(){ var o = document.getElementById('spotify-overlay'); return !!(o && !o.hidden && o.offsetParent !== null); }
function closeSpPage(){ var o = document.getElementById('spotify-overlay'), b = document.getElementById('sp-close'); if (o && !o.hidden && b) b.click(); }
var lastPos = 0, lastAt = 0, lastDurV = 0, lastPl = false, pendSel = 0, dkLog = (window.__dkLog = []);
var sawPlayback = false, stopSeenAt = 0, autoHidden = false, spLast = null;   /* ostatni znany stan Spotify (null = brak/stop) */
var manualClosed = false;   /* użytkownik ręcznie zamknął deck - nie otwieraj automatycznie, dopóki odtwarzanie się nie zatrzyma */
var justStopped = 0;   /* timestamp ostatniego STOP - blokuje pozorne auto-starty (0:05) z Qobuza */
/* Stop (a nie pauza): Qobuz wraca na 0 lub do konca, Spotify nie ma aktywnego stanu albo stoi na 0/koncu. */
function srcStopped(c){ if (!c) return true; if (c.playing) return false; var pos = c.pos || 0, dur = c.dur || 0; return pos < 500 || (dur > 0 && pos >= dur - 800); }
function maybeAutoHide(playing, b, a){
  if (autoHidden) return;
  var qbStop = !b || srcStopped(b);
  var spStop = (a === null) ? true : (a === undefined) ? null : srcStopped(a);
  var both = !playing && qbStop && spStop !== null && spStop;
  if (playing) { if (open) sawPlayback = true; stopSeenAt = 0; }
  if (!sawPlayback || !both) { if (!both) stopSeenAt = 0; return; }
  if (!stopSeenAt) stopSeenAt = Date.now();
  if (Date.now() - stopSeenAt >= 2000) { stopSeenAt = 0; autoHidden = true; close(); dlog('stop: chowam deck'); }
}
/* start z efektem: po wykryciu wyboru wstrzymujemy utwór, otwieramy efekt, przewijamy na początek i wznawiamy od razu po otwarciu */
function holdTrack(c, openFx){
  trigGuard = Date.now();
  hold = Date.now() + 1500; openFx(); setTimeout(poll, 600);   // utwór już gra (Qobuz i Spotify): tylko animacja, bez pauzy i przewijania na 0
  dlog('efekt bez pauzy (utwór gra dalej)');
}
function dlog(m){ dkLog.push(new Date().toTimeString().slice(0, 8) + ' ' + m); if (dkLog.length > 60) dkLog.shift(); }
function frontPanel(){
  if (MODE === 'volumio') {
    if (S.src === 'qb') { try { fetch('http://127.0.0.1:8769/qobuz/hide', { cache: 'no-store' }).catch(function(){}); } catch (e) {} }
    return;
  }
  try { fetch('http://127.0.0.1:5070/qobuz/hide', { method: 'POST' }).catch(function(){}); } catch (e) {}
}
function autoStart(c){
  if (!c.title) return;                                          // chwilowy brak tytułu przy ładowaniu: nie traktuj jak nowy utwór

  var now = Date.now(), key = c.src + '|' + c.title + '|' + c.artist, first = (lastKey === '' && lastP === null), ch = !first && key !== lastKey;
  var prevEst = lastPos + (lastPl ? now - lastAt : 0), prevDur = lastDurV, wasPl = lastPl;
  var auto = wasPl && prevDur > 0 && prevEst >= prevDur - 8000;  // naturalne przejście do następnego utworu
  var nav = now < navUntil;                                      // przyciski następny / poprzedni
  lastP = !!c.playing; lastKey = key; lastPos = c.pos || 0; lastAt = now; lastDurV = c.dur || 0; lastPl = !!c.playing;
  if (first) { lastAlb = albKey(c); dlog('pierwszy odczyt: ' + key + (c.playing ? ' (gra)' : '')); if ((c.src === 'qb' || c.src === 'td') && c.playing && !open && !manualClosed) { dlog('EFEKT (pierwszy start ' + (c.src === 'td' ? 'Tidal' : 'Qobuz') + '): ' + key); holdTrack(c, function(){ setDeck(deckFor(c)); closeSpPage(); startIns(); openD(); frontPanel(); }); } return; }
  var alb = albKey(c), newAlb = (alb !== lastAlb);
  if (newAlb) {                                                 // efekt tylko przy zmianie plyty - kolejne utwory z tego samego albumu bez animacji
    if (ch && !auto && !nav) { pendSel = now; dlog('nowy album: ' + (c.album || '?') + ' | ' + key + (c.playing ? ' (gra)' : ' (czeka na start)')); }
    else { pendSel = 0; dlog('inna plyta bez efektu (' + (auto ? 'auto' : nav ? 'nawigacja' : 'ten sam utwor') + '): ' + key); }
    lastAlb = alb;
  } else if (ch) { dlog('ten sam album bez efektu: ' + key); }
  if (pendSel && now - pendSel > 60000) { pendSel = 0; dlog('wybór wygasł bez startu'); }
  if (pendSel && c.playing && !manualClosed) { pendSel = 0; if (now - trigGuard < 6000) { dlog('wybór pominięty (efekt już trwa): ' + key); } else { dlog('EFEKT (start z efektem): ' + key); holdTrack(c, function(){ setDeck(deckFor(c)); closeSpPage(); startIns(); openD(); frontPanel(); }); } }   // wybór utworu: efekt od razu, z animacją wkładania
}
/* ---------- dane i sterowanie: volumiostacja (socket.io Volumio) ---------- */
var vSock = null, vState = null, vLastKey = '', qbLastKey = '', qbPrevPlaying = false, qbLastPlayAt = 0, radioPlaySince = 0, tdPrevPlaying = false, tdLastKey = '';
function volConnect(){
  if (vSock || typeof window.io !== 'function') return;
  try {
    vSock = window.io.connect('http://127.0.0.1:3000');
    vSock.on('pushState', function(d){ vState = d; });
    vSock.on('connect', function(){ try { vSock.emit('getState', ''); } catch (e) {} });
    vSock.emit('getState', '');
  } catch (e) { vSock = null; }
}
function volQuality(d){
  var a = []; if (d.bitdepth) a.push(String(d.bitdepth) + ' bit'); if (d.samplerate) a.push(String(d.samplerate) + ' kHz');
  if (!a.length && d.bitrate) a.push(String(d.bitrate));
  return a.join(' / ').toUpperCase();
}
function volCur(d){
  if (!d) return null;
  var title = String(d.title || ''), artist = String(d.artist || '');
  if (!title || /^Now Playing info goes here$/.test(title)) { title = artist || ''; artist = (d.trackType === 'webradio' ? 'RADIO' : ''); }
  if (!title) return null;
  var _svc = String(d.service || ''), _tt = String(d.trackType || '');
  var _td = /tidal/i.test(_svc + ' ' + _tt);
  return { src: _td ? 'td' : 'vm', title: title, artist: artist, album: d.album || '', cover: d.albumart || '', quality: volQuality(d),
    pos: (d.seek || 0) * 1000, dur: (d.duration || 0) * 1000, playing: d.status === 'play', shuffle: !!d.random, status: d.status || 'stop',
    service: _svc, trackType: _tt };
}
async function pollVolumio(){
  volConnect();
  /* Qobuz na volumiostacji działa w osobnym oknie Chromium (8769) - odpytujemy go niezależnie od Volumio */
  var q = null;
  try {
    var rq = await fetch(QV + '/player', { cache: 'no-store' });
    var jq = await rq.json();
    if (jq && jq.running && jq.has) q = { src: 'qb', title: jq.title || '', artist: jq.artist || '', album: jq.album || '', cover: jq.art || '', quality: jq.quality || '', pos: jq.pos_ms || 0, dur: jq.dur_ms || 0, playing: !!jq.playing, shuffle: !!jq.shuffle };
  } catch (e) { q = null; }
  if (q && (q.playing || S.src === 'qb')) {
    if (q.playing && justStopped && Date.now() - justStopped < 6000 && (q.pos || 0) < 8000) {
      halted = true; paintPanel();
      qbPost('/control/stop').then(function(){ setTimeout(poll, 600); });
      return;
    }
    if (q.playing) justStopped = 0;
    if (q.playing) qbLastPlayAt = Date.now();
    var qbStarted = q.playing && !qbPrevPlaying;
    qbPrevPlaying = q.playing;
    var qkey = q.src + '|' + q.title + '|' + q.artist + '|' + q.album, qfresh = qkey !== qbLastKey;
    if (q.src !== lastSrc) { lastSrc = q.src; lastKey = ''; lastP = false; lastPl = !!q.playing; lastPos = q.pos || 0; lastAt = Date.now(); lastDurV = q.dur || 0; pendSel = 0; dlog('źródło: ' + q.src); }
    var qKeep = Date.now() < hold && S.src === 'qb';
    S.src = 'qb'; S.has = true; S.title = q.title; S.artist = q.artist; S.cover = q.cover; S.dur = q.dur; S.q = q.quality;
    S.playing = q.playing; S.shuffle = q.shuffle;
    halted = !q.playing;
    if (!qKeep) {
      var _cur = curPos();
      var _pc = (S.playing !== q.playing);
      if (_pc || (q.playing && Math.abs(q.pos - _cur) > 2000) || (!q.playing && (q.pos || 0) < 1000)) { S.pos = q.pos; S.at = Date.now(); }
    }
    if (qfresh) { qbLastKey = qkey; kasBaseKey = ''; autoStart(q); if (open && sawPlayback) startIns(); }
    if ((qbStarted || qfresh) && !open && (!manualClosed || qfresh)) { setDeck(deckFor(q)); closeSpPage(); startIns(); openD(); frontPanel(); }
    paintPanel();
    return;
  }
  /* Tidal (plugin Volumio): dyskretne utwory, nie radio - traktuj jak Qobuza */
  var c = volCur(vState);
  var isTidal = !!(c && c.src === 'td');
  if (isTidal) {
    if (c.playing && justStopped && Date.now() - justStopped < 6000 && (c.pos || 0) < 8000) {
      halted = true; paintPanel();
      volPost('/control/pause').then(function(){ return volPost('/control/seek?position_ms=0'); }).then(function(){ setTimeout(poll, 800); });
      return;
    }
    if (c.playing) justStopped = 0;
    var tdStarted = c.playing && !tdPrevPlaying;
    tdPrevPlaying = c.playing;
    var tdkey = c.src + '|' + c.title + '|' + c.artist + '|' + c.album, tdfresh = tdkey !== tdLastKey;
    if (c.src !== lastSrc) { lastSrc = c.src; lastKey = ''; lastP = false; lastPl = !!c.playing; lastPos = c.pos || 0; lastAt = Date.now(); lastDurV = c.dur || 0; pendSel = 0; dlog('źródło: ' + c.src); }
    var tdKeep = Date.now() < hold && S.src === c.src;
    S.src = c.src; S.has = true; S.title = c.title; S.artist = c.artist; S.cover = c.cover; S.dur = c.dur; S.q = c.quality;
    if (!tdKeep) {
      var _ctd = curPos();
      var _ptd = (S.playing !== c.playing);
      if (_ptd || (c.playing && Math.abs(c.pos - _ctd) > 2000) || (!c.playing && (c.pos || 0) < 1000)) { S.pos = c.pos; S.at = Date.now(); }
    }
    S.playing = c.playing; S.shuffle = !!c.shuffle;
    halted = !c.playing;
    if (tdfresh) { tdLastKey = tdkey; kasBaseKey = ''; autoStart(c); if (open && sawPlayback) startIns(); }
    if ((tdStarted || tdfresh) && !open && (!manualClosed || tdfresh)) { setDeck(deckFor(c)); closeSpPage(); startIns(); openD(); frontPanel(); }
    paintPanel();
    return;
  }
  manualClosed = false;
  qbPrevPlaying = false;
  tdPrevPlaying = false;
  if (S.src === 'qb' && Date.now() - (qbLastPlayAt || 0) < 4000) { paintPanel(); return; }   // krótki bufor po zatrzymaniu Qobuza: nie pokazuj radia
  if (c && c.playing) { if (!radioPlaySince) radioPlaySince = Date.now(); } else { radioPlaySince = 0; }
  if (S.src === 'qb' && c && c.playing && Date.now() - radioPlaySince < 2000) { paintPanel(); return; }   // radio musi grać co najmniej 2s, zanim zastąpi Qobuza
  if (S.src === 'qb' && !(c && c.playing)) { paintPanel(); return; }   // chwilowa pauza Qobuza przy zmianie utworu: nie pokazuj zatrzymanego radia
  if (!c) { if (S.has) { S.has = false; S.playing = false; paintPanel(); } return; }
  var key = c.src + '|' + c.title + '|' + c.artist + '|' + c.album, fresh = key !== vLastKey;
  if (c.src !== lastSrc) { lastSrc = c.src; lastKey = ''; lastP = false; lastPl = !!c.playing; lastPos = c.pos || 0; lastAt = Date.now(); lastDurV = c.dur || 0; pendSel = 0; dlog('źródło: ' + c.src); }
  S.src = 'vm'; S.has = true; S.title = c.title; S.artist = c.artist; S.cover = c.cover; S.dur = c.dur; S.q = c.quality;
  S.pos = c.pos; S.at = Date.now(); S.playing = c.playing; S.shuffle = !!c.shuffle;
  halted = !c.playing && c.status === 'stop';
  if (fresh) { vLastKey = key; kasBaseKey = ''; if (open && sawPlayback) startIns(); }   /* radio: animacja tylko gdy nakładka już otwarta */
  paintPanel();
}
function detectMode(){
  if (MODE === 'volumio') return;
  if (typeof window.io !== 'function') return;   /* strona bez socket.io (panel FR24) */
  var t = setTimeout(function(){ if (typeof window.io === 'function' && !vState) MODE = 'volumio'; }, 1200);
  fetch(QB + '/player', { cache: 'no-store' }).then(function(){ clearTimeout(t); }).catch(function(){ clearTimeout(t); MODE = 'volumio'; });
}

async function poll(){
  if (busy || window.__decksFake) return; busy = true;
  if (MODE === 'volumio') { await pollVolumio(); busy = false; return; }
  var b = await pollQb(), a, qp = !!(b && b.playing);
  if (qp) a = null;                                                // gra Qobuz: nie odpytujemy Spotify, żeby stary stan nie podmieniał decku
  else {
    var gap = pendSel ? 800 : ((S.src === 'sp' && S.playing) ? 1500 : 1200);   // szybsze wykrycie startu (most i tak cache'uje)
    if (Date.now() - spT < gap) a = undefined; else { a = await pollSp(); if (a !== undefined) { spT = Date.now(); spLast = a; } }
  }
  busy = false;
  var aStop = (a === undefined) ? spLast : a;   /* przy 429 używamy ostatniego znanego stanu Spotify */
  if (a === undefined && !qp) { maybeAutoHide(false, b, aStop); paintPanel(); return; }   // Spotify pominięty lub limit 429: nie ruszaj stanu
  if (a === undefined) a = null;
  // źródło: grające ma pierwszeństwo, potem ostatnio aktywne źródło - pauza/przełączenie Qobuza nie pokazuje okładki Spotify
  var c = qp ? b : ((a && a.playing) ? a : (b && b.playing) ? b : (S.src === 'qb') ? (b || a) : (S.src === 'sp') ? (a || b) : (window.spCardOn && a) ? a : (a || b));
  if (c && S.has && c.src !== S.src && !c.playing) { maybeAutoHide(false, b, aStop); paintPanel(); return; }   // zatrzymane/niepełne inne źródło nie podmienia okładki i tytułu
  if (!c) { S.has = false; S.playing = false; S.shuffle = false; lastP = false; lastKey = ''; maybeAutoHide(false, b, aStop); paintPanel(); return; }
  if (c.src !== lastSrc) {                                         // zmiana źródła: efekt otwiera trigger z panelu, nie autoStart
    lastSrc = c.src; lastKey = ''; lastP = false; lastPl = !!c.playing; lastPos = c.pos || 0; lastAt = Date.now(); lastDurV = c.dur || 0; pendSel = 0;
    dlog('źródło: ' + c.src);
  }
  // pozorne auto-start (0:05) po STOP: Qobuz sam wznawia odtwarzanie - blokuj
  if (c.playing && justStopped && Date.now() - justStopped < 6000 && (c.pos || 0) < 8000) {
    halted = true;
    paintPanel();
    if (S.src === 'qb') post('/control/stop').then(function(){ setTimeout(poll, 600); });
    else post('/control/pause').then(function(){ return post('/control/seek?position_ms=0'); }).then(function(){ setTimeout(poll, 800); });
    return;
  }
  var _wasPlaying = S.playing;
  if (S.playing && !c.playing && (c.pos || 0) < 8000) halted = true;   // stop z zewnątrz
  if (c.playing) { halted = false; justStopped = 0; }
  var keep = Date.now() < hold && S.src === c.src;
  S.src = c.src; S.has = true; S.title = c.title; S.artist = c.artist; S.cover = c.cover; S.dur = c.dur; S.q = c.quality || ''; S.shuffle = !!c.shuffle; autoStart(c);
  if (!keep) {
    var _cur = curPos();
    var _pc = (_wasPlaying !== c.playing);
    if (_pc || (c.playing && Math.abs(c.pos - _cur) > 2000) || (!c.playing && (c.pos || 0) < 1000)) { S.pos = c.pos; S.at = Date.now(); }
    S.playing = c.playing;
  }
  if (autoHidden && c.playing) { autoHidden = false; if (!open) { trigGuard = 0; trigSrc = ''; trigger(c.src, c.quality || ''); } }
  maybeAutoHide(!!c.playing, b, aStop);
  paintPanel();
}
function curPos(){ return S.dur ? Math.min(S.dur, S.pos + (S.playing ? Date.now() - S.at : 0)) : 0; }
function frac(){ return seeking ? seekF : (S.dur ? curPos() / S.dur : 0); }
var fmt = function(ms){ var s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

/* sterowanie na volumiostacji: komendy socket.io Volumio zamiast mostków */
function volPost(path){
  try {
    if (!vSock) volConnect();
    var m = /^\/control\/seek\?position_ms=(\d+)/.exec(path);
    if (m) { vSock.emit('seek', Math.round(parseInt(m[1], 10) / 1000)); return Promise.resolve({}); }
    m = /^\/control\/(next|previous)$/.exec(path);
    if (m) { vSock.emit(m[1] === 'next' ? 'next' : 'prev'); return Promise.resolve({}); }
    m = /^\/control\/(play|pause|stop|toggle)$/.exec(path);
    if (m) { vSock.emit(m[1]); return Promise.resolve({}); }
    if (/^\/control\/shuffle/.test(path)) return Promise.resolve({});
  } catch (e) {}
  return Promise.resolve(null);
}
function qbPost(path){
  try {
    var m = /^\/control\/seek\?position_ms=(\d+)/.exec(path);
    if (m) { fetch(QV + '/control/seek?position_ms=' + m[1], { cache: 'no-store' }).catch(function(){}); return Promise.resolve({}); }
    m = /^\/control\/(next|previous)$/.exec(path);
    if (m) { fetch(QV + '/control/' + m[1], { cache: 'no-store' }).catch(function(){}); return Promise.resolve({}); }
    m = /^\/control\/(play|pause|stop|toggle)$/.exec(path);
    if (m) { var cmd = (m[1] === 'toggle') ? (S.playing ? 'pause' : 'play') : m[1]; fetch(QV + '/control/' + cmd, { cache: 'no-store' }).catch(function(){}); return Promise.resolve({}); }
    if (/^\/control\/shuffle/.test(path)) { fetch(QV + '/control/shuffle?state=' + (S.shuffle ? 'true' : 'false'), { cache: 'no-store' }).catch(function(){}); return Promise.resolve({}); }
  } catch (e) {}
  return Promise.resolve(null);
}
function post(path){ if (MODE === 'volumio') { if (S.src === 'qb') return qbPost(path); return volPost(path); } var base = S.src === 'qb' ? QB : BR; return fetch(base + path, { method: 'POST' }).then(function(r){ return r.json().catch(function(){ return null; }); }).catch(function(){ return null; }); }
function setPlay(p){ if (p) halted = false; S.pos = curPos(); S.at = Date.now(); S.playing = p; hold = Date.now() + 2500; paintPanel(); }
root.querySelector('.tr').addEventListener('click', function(e){
  e.stopPropagation(); var b = e.target.closest('button'); if (!b || !S.has) return; var a = b.dataset.a;
  if (a === 'prev') post('/control/previous').then(function(){ setTimeout(poll, 800); });
  else if (a === 'next') post('/control/next').then(function(){ setTimeout(poll, 800); });
  else if (a === 'random') { var ns = !S.shuffle; S.shuffle = ns; paintPanel();
    post('/control/shuffle?state=' + (ns ? 'true' : 'false')).then(function(j){ if (j && typeof j.shuffle === 'boolean') { S.shuffle = j.shuffle; paintPanel(); } setTimeout(poll, 800); }); }
  else if (a === 'pp') { var np = !S.playing; setPlay(np);
    if (S.src === 'qb') post('/control/' + (np ? 'play' : 'pause')).then(function(){ setTimeout(poll, 800); });
    else post('/control/toggle').then(function(j){ if (j && typeof j.playing === 'boolean') setPlay(j.playing); setTimeout(poll, 900); }); }
  else if (a === 'stop') { justStopped = Date.now(); halted = true; setPlay(false); S.pos = 0;
    if (S.src === 'qb') post('/control/stop').then(function(){ setTimeout(poll, 600); });
    else post('/control/pause').then(function(){ return post('/control/seek?position_ms=0'); }).then(function(){ setTimeout(poll, 800); }); }
});
function fOf(e){ var r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); }
bar.addEventListener('pointerdown', function(e){ if (!S.dur) return; e.stopPropagation(); seeking = true; try { bar.setPointerCapture(e.pointerId); } catch (x) {} seekF = fOf(e); e.preventDefault(); });
bar.addEventListener('pointermove', function(e){ if (seeking) seekF = fOf(e); });
bar.addEventListener('pointerup', function(){ if (!seeking) return; seeking = false; var ms = Math.round(seekF * S.dur); S.pos = ms; S.at = Date.now(); hold = Date.now() + 1800; post('/control/seek?position_ms=' + ms).then(function(){ setTimeout(poll, 800); }); });
bar.addEventListener('pointercancel', function(){ seeking = false; });
root.querySelector('.x').addEventListener('click', function(e){ e.stopPropagation(); close(); });
root.addEventListener('click', function(e){ e.stopPropagation(); });

function paintPanel(){
  eSrc.textContent = S.has ? ((S.src === 'qb' ? 'QOBUZ' : S.src === 'td' ? 'TIDAL' : S.src === 'vm' ? 'VOLUMIO' : 'SPOTIFY') + (S.q ? '  ·  ' + S.q : '')) : 'BRAK ODTWARZANIA';
  eTi.textContent = S.has ? S.title : 'Włącz utwór w Spotify lub Qobuz'; eAr.textContent = S.has ? S.artist : '';
  bPP.innerHTML = S.playing ? IC.pause : IC.play;
  bRnd.classList.toggle('on', !!S.shuffle); bRnd.setAttribute('aria-pressed', S.shuffle ? 'true' : 'false');
  if (S.cover !== covUrl) { covUrl = S.cover; if (covUrl) cov.src = covUrl; else cov.removeAttribute('src'); }
}
var _pb = 0;
function paintBar(){
  var _n = Date.now(); if (!seeking && _n - _pb < 200) return; _pb = _n;
  var f = frac(); bFill.style.width = (100 * f) + '%'; bKn.style.left = (100 * f) + '%';
  eC0.textContent = fmt(f * S.dur); eC1.textContent = fmt(S.dur);
  jog.style.transform = 'rotate(' + ((f * S.dur / 60000 * 360) % 360).toFixed(1) + 'deg)';
  if (!vdrag && Date.now() > vHold && mvol) vSet(+mvol.value || 0, false);
}

/* ---------- rysowanie ---------- */
function ready(){ return cov.complete && cov.naturalWidth > 0 && covUrl; }
function rr(x, y, w2, h2, r){ ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w2, y, x + w2, y + h2, r); ctx.arcTo(x + w2, y + h2, x, y + h2, r); ctx.arcTo(x, y + h2, x, y, r); ctx.arcTo(x, y, x + w2, y, r); ctx.closePath(); }
function coverDisc(r){
  ctx.save(); ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.clip();
  if (ready()) ctx.drawImage(cov, -r, -r, 2 * r, 2 * r);
  else { var g = ctx.createLinearGradient(-r, -r, r, r); g.addColorStop(0, '#3b4a63'); g.addColorStop(1, '#14181f'); ctx.fillStyle = g; ctx.fillRect(-r, -r, 2 * r, 2 * r); ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.font = '700 ' + (r * .5) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('♪', 0, 0); }
  var sh = ctx.createRadialGradient(0, 0, r * .1, 0, 0, r); sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(.85, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.35)'); ctx.fillStyle = sh; ctx.fillRect(-r, -r, 2 * r, 2 * r);
  ctx.restore();
}
function bgPlate(c1, c2){ var g = ctx.createLinearGradient(0, 0, 0, 400); g.addColorStop(0, c1); g.addColorStop(1, c2); ctx.fillStyle = g; ctx.fillRect(0, 0, 800, 400); }
function brushed(alpha){ ctx.save(); ctx.globalAlpha = alpha; for (var y = 0; y < 400; y += 3) { ctx.fillStyle = (y / 3) % 2 ? '#fff' : '#000'; ctx.fillRect(0, y, 800, 1); } ctx.restore(); }

/* warstwy w pamięci podręcznej: części nieruchome rysujemy raz (Pi renderuje programowo, więc to kluczowe dla płynności) */
var CC = {};
function cache(name, sig, w, h, fn){
  var c = CC[name]; if (!c) c = CC[name] = document.createElement('canvas');
  if (c._s !== sig) { c.width = Math.ceil(w * sc); c.height = Math.ceil(h * sc); var m = ctx; ctx = c.getContext('2d'); ctx.setTransform(sc, 0, 0, sc, 0, 0); try { fn(); } finally { ctx = m; } c._s = sig; }
  return c;
}
function KEY(){ return sc + '|' + (ready() ? covUrl : ''); }
/* warstwa pamięci podręcznej dla fragmentu rysunku (współrzędne ekranu 800x400) */
function cacheAt(name, sig, x, y, w, h, fn){
  var c = cache(name, sig, w, h, function(){ ctx.save(); ctx.translate(-x, -y); fn(); ctx.restore(); });
  return c;
}

/* ===== CD ===== */
/* napis jakosci na CD: Qobuz podaje ja w /qb/player, Spotify nie - dla Spotify pokazujemy realny strumien librespot (Ogg 320 kbps -> PCM 16-bit/44.1 kHz) */
function cdQual(){
  if (!S.has) return 'NO DISC';
  if (S.q) return S.q.toUpperCase();
  if (S.src === 'sp') return 'OGG 320 KBPS  ·  PCM 16-BIT 44.1 kHz';
  return 'AUDIO';
}

function cdStatic(){
  bgPlate('#2a2e34', '#17191d'); brushed(.035);
  rr(14, 14, 772, 372, 22); ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 2; ctx.stroke();
  var cx = 250, cy = 200, R = 160;
  var g = ctx.createRadialGradient(cx, cy, R * .2, cx, cy, R + 24); g.addColorStop(0, '#0b0c0e'); g.addColorStop(1, '#202328');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R + 22, 0, 7); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = 3; ctx.stroke();
  var lx = 470, ly = 60, lw = 290, lh = 120; rr(lx, ly, lw, lh, 10); ctx.fillStyle = '#04100f'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.font = '600 15px "Barlow Condensed",sans-serif'; ctx.fillText('COMPACT', lx, 240); ctx.font = '700 40px "Barlow Condensed",sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.78)'; ctx.fillText('disc  DIGITAL', lx, 276);
  ctx.fillStyle = 'rgba(255,255,255,.42)'; ctx.font = '600 14px "Barlow Condensed",sans-serif'; ctx.fillText(cdQual(), lx, 308, 288);
  ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.fillText('SYNC', lx + 22, 351);
  var spg = ctx.createRadialGradient(cx - 4, cy - 4, 2, cx, cy, 24); spg.addColorStop(0, '#f1f3f5'); spg.addColorStop(1, '#6d747c'); ctx.fillStyle = spg; ctx.beginPath(); ctx.arc(cx, cy, 22, 0, 7); ctx.fill(); ctx.fillStyle = '#16181b'; ctx.beginPath(); ctx.arc(cx, cy, 6, 0, 7); ctx.fill();
}
function cdDisc(){
  var R = 160; ctx.translate(R + 4, R + 4);
  var d = ctx.createRadialGradient(0, 0, R * .2, 0, 0, R); d.addColorStop(0, '#d9dde2'); d.addColorStop(.5, '#b5bac1'); d.addColorStop(1, '#8e949c');
  ctx.fillStyle = d; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.fill();
  if (ctx.createConicGradient) { var cg = ctx.createConicGradient(0, 0, 0);
    [['rgba(255,70,120,.0)', 0], ['rgba(255,70,170,.30)', .08], ['rgba(70,170,255,.34)', .17], ['rgba(70,255,200,.24)', .27], ['rgba(255,255,255,0)', .36],
     ['rgba(255,200,80,.0)', .5], ['rgba(255,120,60,.28)', .58], ['rgba(120,90,255,.34)', .68], ['rgba(80,220,255,.26)', .78], ['rgba(255,255,255,0)', .88], ['rgba(255,70,120,0)', 1]].forEach(function(s){ cg.addColorStop(s[1], s[0]); });
    ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.arc(0, 0, R * .3, 0, 7, true); ctx.fill(); }
  
}
function cdTop(){
  var R = 160; ctx.translate(R, R);
  var cp2 = ctx.createRadialGradient(-5, -5, 2, 0, 0, 22); cp2.addColorStop(0, '#f1f3f5'); cp2.addColorStop(1, '#6d747c'); ctx.fillStyle = cp2; ctx.beginPath(); ctx.arc(0, 0, 20, 0, 7); ctx.fill();
  ctx.fillStyle = '#16181b'; ctx.beginPath(); ctx.arc(0, 0, 6, 0, 7); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.clip(); var gl = ctx.createLinearGradient(-R, -R, R * .4, R * .4); gl.addColorStop(0, 'rgba(255,255,255,.16)'); gl.addColorStop(.5, 'rgba(255,255,255,0)'); ctx.fillStyle = gl; ctx.fillRect(-R, -R, 2 * R, 2 * R); ctx.restore();
}
/* Etykieta i piasta CD: obraca się tylko mała okładka, nie cała płyta. */
function cdLabelImg(){ var r = 160 * .64; return cache('cdl', KEY() + '|' + r, 2 * r, 2 * r, function(){ ctx.translate(r, r); coverDisc(r); }); }
function cdHubImg(){ var r = 160 * .2; return cache('cdh', sc + '', 2 * r, 2 * r, function(){ ctx.translate(r, r); ctx.fillStyle = '#c7ccd2'; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill(); ctx.fillStyle = '#0d0f12'; ctx.beginPath(); ctx.arc(0, 0, r * .35, 0, 7); ctx.fill(); }); }

function drawLid(k, fade){
  var cx = 250, hy = 14, Wd = 372, Hd = 372, y1 = hy + k * Hd, sp = 1 + (1 - k) * .1;
  ctx.save(); ctx.globalAlpha = fade;
  ctx.beginPath(); ctx.moveTo(cx - Wd / 2, hy); ctx.lineTo(cx + Wd / 2, hy); ctx.lineTo(cx + Wd / 2 * sp, y1); ctx.lineTo(cx - Wd / 2 * sp, y1); ctx.closePath();
  ctx.fillStyle = 'rgba(22,28,36,' + (.28 + .32 * (1 - k)).toFixed(3) + ')'; ctx.fill();
  var lg = ctx.createLinearGradient(cx - Wd / 2, hy, cx + Wd / 2, y1 + 1); lg.addColorStop(0, 'rgba(255,255,255,.22)'); lg.addColorStop(.45, 'rgba(255,255,255,.03)'); lg.addColorStop(.5, 'rgba(255,255,255,0)'); ctx.fillStyle = lg; ctx.fill();
  ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(210,220,230,.55)'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#7b828a'; rr(cx - 60, hy - 6, 36, 10, 3); ctx.fill(); rr(cx + 24, hy - 6, 36, 10, 3); ctx.fill();
  if (k > .97) { ctx.fillStyle = 'rgba(255,255,255,.5)'; rr(cx - 22, y1 - 10, 44, 7, 3); ctx.fill(); }
  ctx.restore();
}
function drawCD(){
  var R = 160, cx = 250, cy = 200, ct = (ins.on && ins.deck === 'cd') ? ins.t : 99, de = eo3(seg(ct, 0, 1.2));
  ctx.drawImage(cache('cds', sc + '|' + cdQual(), 800, 400, cdStatic), 0, 0, 800, 400);
  if (ct < 1.6) { var sa = .38 * de * (1 - seg(ct, 1.2, 1.6)), shg = ctx.createRadialGradient(cx, cy + 8, R * .5, cx, cy + 8, R + 14); shg.addColorStop(0, 'rgba(0,0,0,' + sa.toFixed(3) + ')'); shg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = shg; ctx.beginPath(); ctx.arc(cx, cy + 8, R + 14, 0, 7); ctx.fill(); }
  var dsc = (1 + (1 - de) * .35) * (1 - Math.sin(seg(ct, 1.1, 1.5) * Math.PI) * .012);
  ctx.save(); ctx.translate(cx + (1 - de) * 70, cy - (1 - de) * 430); ctx.scale(dsc, dsc);
  ctx.drawImage(cache('cdd', sc + '', 2 * R + 8, 2 * R + 8, cdDisc), -(R + 4), -(R + 4), 2 * R + 8, 2 * R + 8);
  if (ins.on) { var rl = R * .64; ctx.save(); ctx.rotate(ang); ctx.drawImage(cdLabelImg(), -rl, -rl, 2 * rl, 2 * rl); ctx.restore(); }   /* poza animacją wkładania etykieta jest na osobnej kanwie */
  var rh = R * .2; ctx.drawImage(cdHubImg(), -rh, -rh, 2 * rh, 2 * rh);
  ctx.restore();
  if (ct >= 1.15) { ctx.save(); ctx.globalAlpha = seg(ct, 1.15, 1.4); ctx.drawImage(cache('cdt', sc + '', 2 * R, 2 * R, cdTop), cx - R, cy - R, 2 * R, 2 * R); ctx.restore(); }
  if (ct >= 1.5 && ct < 3.0) drawLid(eio(seg(ct, 1.55, 2.5)), 1 - seg(ct, 2.55, 2.95));
  var lx = 470, ly = 60, a = ACC.cd, tstr = fmt(curPos());
  ctx.drawImage(cacheAt('cdtxt', sc + '|' + tstr + '|' + (S.playing ? 1 : 0) + '|' + (S.has ? 1 : 0) + '|' + a, lx + 10, ly + 12, 276, 112, function(){
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = a;
    ctx.font = '700 70px "Barlow Condensed",monospace'; ctx.fillText(tstr, lx + 22, ly + 82);
    ctx.font = '600 16px "Barlow Condensed",sans-serif'; ctx.fillText(S.playing ? '▶  PLAY' : (S.has ? '❚❚  PAUSE' : 'NO DISC'), lx + 22, ly + 108);
  }), lx + 10, ly + 12, 276, 112);
  var f = frac(); ctx.fillStyle = 'rgba(70,201,255,.18)'; ctx.fillRect(lx + 150, ly + 98, 120, 6); ctx.fillStyle = a; ctx.fillRect(lx + 150, ly + 98, 120 * f, 6);
  ctx.fillStyle = S.playing ? '#46ff9a' : '#3a4048'; ctx.beginPath(); ctx.arc(lx + 8, 346, 6, 0, 7); ctx.fill();
}

/* ===== KASETA ===== */
/* drzwiczki walkmana: ramka + przyciemnione szkło + refleksy (rysowane po kasecie, wiec kaseta jest "w srodku") */
function kasLid(){
  var G = kasGeo(), lx = G.x0 - 20, ly = G.y0 - 16, lw = G.cw + 40, lh = G.ch + 32;
  ctx.save();
  rr(lx, ly, lw, lh, 14); ctx.strokeStyle = 'rgba(255,255,255,.34)'; ctx.lineWidth = 2.5; ctx.stroke();
  rr(lx + 3.5, ly + 3.5, lw - 7, lh - 7, 12); ctx.strokeStyle = 'rgba(0,0,0,.42)'; ctx.lineWidth = 1.5; ctx.stroke();
  var g = ctx.createLinearGradient(lx, ly, lx + lw * .6, ly + lh);
  g.addColorStop(0, 'rgba(22,28,34,.34)'); g.addColorStop(.42, 'rgba(14,18,22,.12)'); g.addColorStop(.5, 'rgba(14,18,22,.05)'); g.addColorStop(1, 'rgba(12,16,20,.30)');
  rr(lx + 1.5, ly + 1.5, lw - 3, lh - 3, 13); ctx.fillStyle = g; ctx.fill();
  /* brak refleksów */
  ctx.fillStyle = '#3a3f45'; rr(lx + 26, ly - 6, 54, 10, 4); ctx.fill(); rr(lx + lw - 80, ly - 6, 54, 10, 4); ctx.fill();
  ctx.restore();
}

var KR = { hub: 25, rMin: 32, rMax: 55 };
var reelA = [0, 0];
function fitText(t, maxW){ if (ctx.measureText(t).width <= maxW) return t; while (t.length > 3 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1); return t + '…'; }
function reelBodyImg(rp){
  return cache('krb', sc + '|' + rp, 2 * rp, 2 * rp, function(){
    var hubR = KR.hub; ctx.translate(rp, rp);
    var g = ctx.createRadialGradient(-rp * .25, -rp * .25, hubR, 0, 0, rp); g.addColorStop(0, '#4a4d52'); g.addColorStop(.6, '#2e3136'); g.addColorStop(1, '#17191c');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rp, 0, 7); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.10)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,.30)'; ctx.lineWidth = .7; ctx.beginPath(); for (var r = hubR + 4; r < rp - 1; r += 4) { ctx.moveTo(r, 0); ctx.arc(0, 0, r, 0, 7); } ctx.stroke();
  });
}
function reel(cx, cy, rp, rot, hubR){
  var q = Math.round(rp * 2) / 2; ctx.drawImage(reelBodyImg(q), cx - q, cy - q, 2 * q, 2 * q);
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
  ctx.fillStyle = '#eceae2'; ctx.beginPath(); ctx.arc(0, 0, hubR, 0, 7); ctx.fill();
  ctx.fillStyle = '#9d9a90'; ctx.beginPath(); ctx.arc(0, 0, hubR * .98, 0, 7); ctx.arc(0, 0, hubR * .9, 0, 7, true); ctx.fill();
  ctx.fillStyle = '#0b0c0e'; ctx.beginPath(); ctx.arc(0, 0, hubR * .64, 0, 7); ctx.fill();
  ctx.fillStyle = '#eceae2'; for (var i = 0; i < 6; i++) { ctx.save(); ctx.rotate(i * Math.PI / 3); ctx.beginPath(); ctx.moveTo(hubR * .64, -hubR * .09); ctx.lineTo(hubR * .38, -hubR * .05); ctx.lineTo(hubR * .38, hubR * .05); ctx.lineTo(hubR * .64, hubR * .09); ctx.closePath(); ctx.fill(); ctx.restore(); }
  ctx.restore();
}
function kasGeo(){ var u = 5.2, cw = 100.4 * u, ch = 63.8 * u, g = { u: u, cw: cw, ch: ch, x0: 400 - cw / 2, y0: 22, cx: 400, mm: function(v){ return v * u; } };
  g.wx = g.x0 + g.mm(15); g.wy = g.y0 + g.mm(26.4); g.ww = g.mm(70.4); g.wh = g.mm(21); return g; }
function kasStatic(){
  bgPlate('#1a1c1f', '#0a0c10');
  ctx.save(); ctx.globalAlpha = .08; for (var x = 0; x < 800; x += 7) { ctx.fillStyle = (x / 7) % 3 ? '#000' : '#fff'; ctx.fillRect(x, 0, 2, 400); } ctx.restore();
  var G = kasGeo(), cw = G.cw, ch = G.ch, x0 = G.x0, y0 = G.y0, cx = G.cx, mm = G.mm;
  var bx = 20, by = 4, bw = 760, bh = 392;
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 22; ctx.shadowOffsetY = 8; rr(bx, by, bw, bh, 26); var bgm = ctx.createLinearGradient(0, by, 0, by + bh); bgm.addColorStop(0, '#cfd4da'); bgm.addColorStop(.5, '#a3aab2'); bgm.addColorStop(1, '#717880'); ctx.fillStyle = bgm; ctx.fill(); ctx.restore();
  ctx.save(); rr(bx, by, bw, bh, 26); ctx.clip(); ctx.globalAlpha = .07; for (var yy = by; yy < by + bh; yy += 3) { ctx.fillStyle = (yy / 3) % 2 ? '#fff' : '#000'; ctx.fillRect(bx, yy, bw, 1); } ctx.restore();
  rr(bx, by, bw, bh, 26); ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = 2; ctx.stroke();
  var rx0 = x0 - 16, ry0 = y0 - 12, rw0 = cw + 32, rh0 = ch + 24;
  rr(rx0, ry0, rw0, rh0, 18); ctx.fillStyle = '#121417'; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.lineWidth = 3; ctx.stroke();
  rr(rx0 + 1, ry0 + 1, rw0 - 2, rh0 - 2, 17); ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 1; ctx.stroke();
  [bx + 110, bx + bw - 170].forEach(function(hx){ rr(hx, by + 1, 60, 8, 3); ctx.fillStyle = '#3a3f45'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 1; ctx.stroke(); });
  var jx = bx + 52, jy = 200, jg = ctx.createRadialGradient(jx - 3, jy - 3, 2, jx, jy, 18); jg.addColorStop(0, '#e2e5e8'); jg.addColorStop(1, '#6a7078'); ctx.fillStyle = jg; ctx.beginPath(); ctx.arc(jx, jy, 18, 0, 7); ctx.fill(); ctx.fillStyle = '#0c0d0f'; ctx.beginPath(); ctx.arc(jx, jy, 8, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(20,24,28,.6)'; ctx.font = '700 11px "Barlow Condensed",sans-serif'; ctx.textAlign = 'center'; ctx.fillText('PHONES', jx, jy + 36);
  /* suwak głośności usunięty - na obudowie walkmana zostaje czysty panel */
  rr(bx + 26, by + bh - 24, 60, 9, 4); ctx.fillStyle = '#ff8a4a'; ctx.fill();
  ctx.fillStyle = 'rgba(20,24,28,.55)'; ctx.font = '700 12px "Barlow Condensed",sans-serif'; ctx.textAlign = 'right'; ctx.fillText('PERSONAL  STEREO', bx + bw - 30, by + bh - 14);
  var Lx0 = cx - mm(22), Rx0 = cx + mm(22), rcy0 = G.wy + G.wh / 2;   // pusta wnęka: wrzeciona (widoczne tylko przed włożeniem kasety)
  [Lx0, Rx0].forEach(function(sx){ var wg = ctx.createRadialGradient(sx - 3, rcy0 - 3, 2, sx, rcy0, 17); wg.addColorStop(0, '#c9ced4'); wg.addColorStop(1, '#565c63'); ctx.fillStyle = wg; ctx.beginPath(); ctx.arc(sx, rcy0, 16, 0, 7); ctx.fill();
    ctx.fillStyle = '#14161a'; for (var q = 0; q < 6; q++) { var qa = q * Math.PI / 3; ctx.beginPath(); ctx.arc(sx + Math.cos(qa) * 9, rcy0 + Math.sin(qa) * 9, 3, 0, 7); ctx.fill(); } });
}
function kasCass(){
  var G = kasGeo(), cw = G.cw, ch = G.ch, x0 = G.x0, y0 = G.y0, cx = G.cx, mm = G.mm;
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.65)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 12; rr(x0, y0, cw, ch, mm(3)); ctx.fillStyle = '#34383d'; ctx.fill(); ctx.restore();
  rr(x0, y0, cw, ch, mm(3)); ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1.6; ctx.stroke();
  rr(x0 + 4, y0 + 4, cw - 8, ch - 8, mm(2.4)); ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1.2; ctx.stroke();
  [[4.6, 4.6], [95.8, 4.6], [4.6, 59.2], [95.8, 59.2], [50.2, 3.4]].forEach(function(p, i){ var sx = x0 + mm(p[0]), sy = y0 + mm(p[1]), rs = i === 4 ? 3.4 : 5.2;
    var sg = ctx.createRadialGradient(sx - 1.5, sy - 1.5, 1, sx, sy, rs); sg.addColorStop(0, '#c9ced4'); sg.addColorStop(1, '#6a7078'); ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, rs, 0, 7); ctx.fill();
    ctx.strokeStyle = '#2a2d31'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(sx - rs * .6, sy); ctx.lineTo(sx + rs * .6, sy); ctx.moveTo(sx, sy - rs * .6); ctx.lineTo(sx, sy + rs * .6); ctx.stroke(); });
  var lx = x0 + mm(8.2), ly = y0 + mm(3.2), lw2 = mm(84), lh = mm(21.5);
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 1; rr(lx, ly, lw2, lh, 5); ctx.fillStyle = '#f1e9d6'; ctx.fill(); ctx.restore();
  ctx.save(); rr(lx, ly, lw2, lh, 5); ctx.clip(); ctx.fillStyle = '#d6392c'; ctx.fillRect(lx, ly, lw2, 11); ctx.fillStyle = '#ef9a2e'; ctx.fillRect(lx, ly + 11, lw2, 4); ctx.fillStyle = '#e9c63a'; ctx.fillRect(lx, ly + 15, lw2, 2);
  var ci = lh - 30; ctx.fillStyle = '#b9ad90'; ctx.fillRect(lx + 12, ly + 24, ci, ci); if (ready()) ctx.drawImage(cov, lx + 12, ly + 24, ci, ci);
  ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 1; ctx.strokeRect(lx + 12, ly + 24, ci, ci);
  var tx = lx + ci + 28, tw = lw2 - ci - 28 - 70; ctx.fillStyle = '#2a2420'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = 'italic 700 28px "Barlow Condensed",Georgia,serif'; ctx.fillText(fitText(S.has ? S.title : 'NO TAPE', tw), tx, ly + 54);
  ctx.font = 'italic 500 21px "Barlow Condensed",Georgia,serif'; ctx.fillStyle = '#4a423a'; ctx.fillText(fitText(S.has ? S.artist : '', tw), tx, ly + 80);
  ctx.strokeStyle = 'rgba(60,50,40,.28)'; ctx.lineWidth = 1; for (var k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(tx, ly + 62 + k * 26); ctx.lineTo(lx + lw2 - 74, ly + 62 + k * 26); ctx.stroke(); }
  ctx.fillStyle = '#2a2420'; ctx.font = '800 44px "Barlow Condensed",sans-serif'; ctx.textAlign = 'center'; ctx.fillText('A', lx + lw2 - 36, ly + 70); ctx.strokeStyle = '#2a2420'; ctx.lineWidth = 2; ctx.strokeRect(lx + lw2 - 58, ly + 30, 44, 50);
  ctx.textAlign = 'right'; ctx.font = '700 11px "Barlow Condensed",sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillText('STEREO  ·  C-90  ·  TYPE II', lx + lw2 - 10, ly + 9);
  ctx.restore();
  var wx = G.wx, wy = G.wy, ww = G.ww, wh = G.wh;
  rr(wx, wy, ww, wh, mm(3.4)); ctx.fillStyle = '#0a0b0d'; ctx.fill();
  rr(wx, wy, ww, wh, mm(3.4)); ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1.6; ctx.stroke();
  var by0 = y0 + mm(48.6), by1 = y0 + ch - mm(1.2);
  ctx.beginPath(); ctx.moveTo(x0 + mm(11), by0); ctx.lineTo(x0 + mm(89.4), by0); ctx.lineTo(x0 + mm(80), by1); ctx.lineTo(x0 + mm(20.4), by1); ctx.closePath();
  var bg2 = ctx.createLinearGradient(0, by0, 0, by1); bg2.addColorStop(0, '#202327'); bg2.addColorStop(1, '#14161a'); ctx.fillStyle = bg2; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 1.4; ctx.stroke();
  var hy = (by0 + by1) / 2 + 3; ctx.fillStyle = '#050608';
  rr(cx - mm(6.8), hy - mm(2.3), mm(13.6), mm(4.6), 4); ctx.fill();
  [-30, -17.5, 17.5, 30].forEach(function(o, i){ ctx.beginPath(); ctx.arc(cx + mm(o), hy + 1, mm(i === 0 || i === 3 ? 1.5 : 2.2), 0, 7); ctx.fill(); });
  ctx.fillStyle = '#b9bfc6'; ctx.fillRect(cx - mm(4), hy - mm(1.1), mm(8), 2);
}
/* styczna z punktu G do okręgu (O, r); side = +1 / -1 wybiera stronę */
function tangent(O, r, G, side){
  var dx = G.x - O.x, dy = G.y - O.y, D = Math.sqrt(dx * dx + dy * dy); if (D < r + 1) r = D - 1;
  var ph = Math.atan2(dy, dx), al = Math.acos(r / D), q = ph + side * al; return { x: O.x + r * Math.cos(q), y: O.y + r * Math.sin(q) };
}
function drawKaseta(){
  var G = kasGeo(), cx = G.cx, mm = G.mm, wx = G.wx, wy = G.wy, ww = G.ww, wh = G.wh;
  var kt = (ins.on && ins.deck === 'kaseta') ? ins.t : 99, ke = eo3(seg(kt, 0, 1.1)), kd = -(1 - ke) * 415 + Math.sin(seg(kt, 1.05, 1.55) * Math.PI) * 3.5, ks = 1 + (1 - ke) * .16, kcy = G.y0 + G.ch / 2;
  var baseKey = KEY() + '|' + S.title + '|' + S.artist + '|' + S.has + '|' + sc;
  var kasImg = cache('kas', baseKey, 800, 400, kasCass);
  ctx.drawImage(cache('kasb', sc + '', 800, 400, kasStatic), 0, 0, 800, 400);
  if (kt < 1.6) { ctx.save(); rr(G.x0 - 16, G.y0 - 12, G.cw + 32, G.ch + 24, 18); ctx.fillStyle = 'rgba(0,0,0,' + (.5 * ke * (1 - seg(kt, 1.1, 1.6))).toFixed(3) + ')'; ctx.fill(); ctx.restore(); }
  ctx.save(); ctx.translate(cx, kcy); ctx.scale(ks, ks); ctx.translate(-cx, -kcy + kd);
  ctx.drawImage(kasImg, 0, 0, 800, 400);
  ctx.save(); rr(wx + 1, wy + 1, ww - 2, wh - 2, mm(3.4)); ctx.clip();
  var f = frac(), rcy = wy + wh / 2, hub = KR.hub, rMin = KR.rMin, rMax = KR.rMax, Lx = cx - mm(22), Rx = cx + mm(22);
  var rL = Math.sqrt(rMin * rMin + (rMax * rMax - rMin * rMin) * (1 - f)), rR = Math.sqrt(rMin * rMin + (rMax * rMax - rMin * rMin) * f);
  // taśma schodzi z ZEWNĘTRZNYCH boków zwojów (lewy od lewej, prawy od prawej) do rolek prowadzących po bokach (±30 mm, jak w kasStatic), dalej pod głowicą; obie szpule obracają się przeciwnie do ruchu wskazówek zegara
  var hy = ((G.y0 + mm(48.6)) + (G.y0 + G.ch - mm(1.2))) / 2 + 3, TH = 45 * Math.PI / 180, cT = Math.cos(TH), sT = Math.sin(TH), R1 = { x: (Lx - rL * cT) - ((hy - (rcy - rL * sT)) / cT) * sT, y: hy }, R2 = { x: (Rx + rR * cT) + ((hy - (rcy - rR * sT)) / cT) * sT, y: hy };   /* taśma schodzi na zewnątrz pod kątem 45° od pionu: z lewej szpuli w lewo, z prawej w prawo */
  var T1 = tangent({ x: Lx, y: rcy }, rL, R1, 1), T2 = tangent({ x: Rx, y: rcy }, rR, R2, -1);
  ctx.strokeStyle = '#523929'; ctx.lineWidth = 2.8; ctx.lineCap = 'butt'; ctx.beginPath(); ctx.moveTo(T1.x, T1.y); ctx.lineTo(R1.x, R1.y); ctx.lineTo(R2.x, R2.y); ctx.lineTo(T2.x, T2.y); ctx.stroke();
  reel(Lx, rcy, rL, reelA[0], hub); reel(Rx, rcy, rR, reelA[1], hub);
  ctx.restore();
  ctx.restore();
  var lidA = seg(kt, 0.5, 1.15);   /* drzwiczki zamykaja sie tuz po wsunieciu kasety */
  if (lidA > 0.001) { var lx0 = G.x0 - 24, ly0 = G.y0 - 20, lw0 = G.cw + 48, lh0 = G.ch + 40;
    ctx.save(); ctx.globalAlpha = lidA; ctx.drawImage(cacheAt('kaslid', sc + '', lx0, ly0, lw0, lh0, kasLid), lx0, ly0, lw0, lh0); ctx.restore(); }
  ctx.save(); ctx.globalAlpha = seg(kt, 1.2, 1.7); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.font = '700 20px "Barlow Condensed",monospace'; ctx.fillStyle = '#1b1e22'; ctx.fillText(fmt(curPos()) + ' / ' + fmt(S.dur), G.x0 - 8, 387); ctx.restore();
}

/* ===== GRAMOFON ===== */
function armStylus(d, C, P, L){
  var dx = C.x - P.x, dy = C.y - P.y, D = Math.sqrt(dx * dx + dy * dy), ux = dx / D, uy = dy / D, a = (L * L - d * d + D * D) / (2 * D), h2 = L * L - a * a;
  var h = h2 > 0 ? Math.sqrt(h2) : 0, mx = P.x + a * ux, my = P.y + a * uy;
  var p1 = { x: mx - uy * h, y: my + ux * h }, p2 = { x: mx + uy * h, y: my - ux * h };
  return p1.y > p2.y ? p1 : p2;
}
var dtS = 0.016, armA = Math.PI / 2;
var GR = { PS: 376, px0: 212, py0: 12, R: 134 };
GR.cx = GR.px0 + 160; GR.cy = GR.py0 + 206; GR.P = { x: GR.px0 + GR.PS - 50, y: GR.py0 + 58 }; GR.L = 243; var HK = 1.15;   /* HK = skala główki ramienia */
/* ramię: prosta rurka, potem jeden łuk o 20 stopni w lewo i główka; czubek igły dokładnie w odległości L od osi */
var ARM = (function(){ var L = GR.L, r = 200, b = 20 * Math.PI / 180, h = 36 * HK, Ls = 0, T;
  function tip(ls){ return { x: ls + r * Math.sin(b) + h * Math.cos(b), y: r * (1 - Math.cos(b)) + h * Math.sin(b) }; }
  var lo = 0, hi = L; for (var i = 0; i < 40; i++) { Ls = (lo + hi) / 2; T = tip(Ls); if (Math.sqrt(T.x * T.x + T.y * T.y) > L) hi = Ls; else lo = Ls; }
  T = tip(Ls); return { Ls: Ls, r: r, b: b, h: h, T: T, rot: -Math.atan2(T.y, T.x), A: { x: Ls + r * Math.sin(b), y: r * (1 - Math.cos(b)) } }; })();
function gramStatic(){
  var PS = GR.PS, px0 = GR.px0, py0 = GR.py0, cx = GR.cx, cy = GR.cy, R = GR.R;
  bgPlate('#1a1c1f', '#0a0c10');
  ctx.save(); ctx.globalAlpha = .1; for (var y = 0; y < 400; y += 5) { ctx.fillStyle = (y / 5) % 3 ? '#000' : '#7a7f85'; ctx.fillRect(0, y + (y % 11), 800, 1.4); } ctx.restore();
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 28; ctx.shadowOffsetY = 12; rr(px0, py0, PS, PS, 12);
  var pg = ctx.createLinearGradient(px0, py0, px0 + PS, py0 + PS); pg.addColorStop(0, '#2a2d31'); pg.addColorStop(.5, '#1a1c1f'); pg.addColorStop(1, '#0d0e10'); ctx.fillStyle = pg; ctx.fill(); ctx.restore();
  ctx.save(); rr(px0, py0, PS, PS, 12); ctx.clip();
  for (var gy = py0; gy < py0 + PS; gy += 4) { ctx.strokeStyle = (gy / 4) % 3 ? 'rgba(0,0,0,.10)' : 'rgba(200,205,210,.06)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px0, gy); for (var gx = px0; gx <= px0 + PS; gx += 24) ctx.lineTo(gx, gy + Math.sin(gx * .03 + gy * .17) * 1.6); ctx.stroke(); }
  var vv = ctx.createLinearGradient(px0, py0, px0, py0 + 40); vv.addColorStop(0, 'rgba(255,255,255,.14)'); vv.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = vv; ctx.fillRect(px0, py0, PS, 40);
  ctx.restore();
  rr(px0, py0, PS, PS, 12); ctx.strokeStyle = 'rgba(255,255,255,.2)'; ctx.lineWidth = 1.6; ctx.stroke();
  rr(px0 + 7, py0 + 7, PS - 14, PS - 14, 8); ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 1.4; ctx.stroke();
  [[px0 + 18, py0 + 18], [px0 + PS - 18, py0 + 18], [px0 + 18, py0 + PS - 18], [px0 + PS - 18, py0 + PS - 18]].forEach(function(p){ var sg = ctx.createRadialGradient(p[0] - 1.5, p[1] - 1.5, 1, p[0], p[1], 6); sg.addColorStop(0, '#d6dade'); sg.addColorStop(1, '#6d737a'); ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(p[0], p[1], 5.5, 0, 7); ctx.fill(); ctx.strokeStyle = '#2a2d31'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(p[0] - 3, p[1]); ctx.lineTo(p[0] + 3, p[1]); ctx.stroke(); });
  var tg = ctx.createRadialGradient(cx, cy, 20, cx, cy, R + 14); tg.addColorStop(0, '#a9afb5'); tg.addColorStop(1, '#5a5f65');
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 5; ctx.fillStyle = tg; ctx.beginPath(); ctx.arc(cx, cy, R + 12, 0, 7); ctx.fill(); ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, R + 12, 0, 7); ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,.35)'; for (var i = 0; i < 36; i++) { var q = i * Math.PI / 18; ctx.fillRect(cx + Math.cos(q) * (R + 7) - 1, cy + Math.sin(q) * (R + 7) - 1, 2, 2); }
  var mtg = ctx.createRadialGradient(cx, cy, 8, cx, cy, R - 2); mtg.addColorStop(0, '#2a2c30'); mtg.addColorStop(1, '#1a1c1f'); ctx.fillStyle = mtg; ctx.beginPath(); ctx.arc(cx, cy, R - 2, 0, 7); ctx.fill();
  ctx.fillStyle = '#d7dbe0'; ctx.beginPath(); ctx.arc(cx, cy, 4.5, 0, 7); ctx.fill();
  // pokrętło prędkości
  var kx = px0 + PS - 54, ky = py0 + PS - 46, kg = ctx.createRadialGradient(kx - 4, ky - 4, 2, kx, ky, 16); kg.addColorStop(0, '#d8dce0'); kg.addColorStop(1, '#62686f');
  ctx.fillStyle = kg; ctx.beginPath(); ctx.arc(kx, ky, 15, 0, 7); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.strokeStyle = '#1d2023'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(kx - 7, ky - 9); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.font = '700 13px "Barlow Condensed",sans-serif'; ctx.textAlign = 'right'; ctx.fillText('33⅓', kx - 22, ky + 5);
  // podstawa osi: stalowy dysk z pierścieniem i wieżyczką łożyska
  var P0 = GR.P, bs0 = ctx.createRadialGradient(P0.x - 9, P0.y - 9, 3, P0.x, P0.y, 38); bs0.addColorStop(0, '#eceff1'); bs0.addColorStop(.6, '#9ba2a9'); bs0.addColorStop(1, '#5a6068');
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3; ctx.fillStyle = bs0; ctx.beginPath(); ctx.arc(P0.x, P0.y, 34, 0, 7); ctx.fill(); ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(P0.x, P0.y, 34, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(P0.x, P0.y, 25, 0, 7); ctx.stroke();
  // podpórka ramienia: wspornik pod zagiętą częścią rurki, na którym ramię spoczywa poza talerzem (w spoczynku obrót dokładnie o 90°; pozycja z geometrii ramienia)
  var P = GR.P, ph = ARM.b * .75, pxr = P.x - ARM.r * (1 - Math.cos(ph)), pyr = P.y + ARM.Ls + ARM.r * Math.sin(ph);
  ctx.save(); ctx.translate(pxr, pyr); ctx.rotate(Math.PI / 2 + ph);
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 6; ctx.shadowOffsetX = 2; ctx.shadowOffsetY = 3; rr(-10, -15, 20, 30, 6); ctx.fillStyle = '#2a2d31'; ctx.fill(); ctx.restore();
  var scg = ctx.createLinearGradient(0, -15, 0, 15); scg.addColorStop(0, '#767c83'); scg.addColorStop(.5, '#3d4147'); scg.addColorStop(1, '#24272b');
  rr(-10, -15, 20, 30, 6); ctx.fillStyle = scg; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.fillStyle = '#b9bec4'; rr(-7, -12.5, 14, 5, 2.5); ctx.fill(); rr(-7, 7.5, 14, 5, 2.5); ctx.fill();
  rr(-8, -6, 16, 12, 3); ctx.fillStyle = '#0c0d0f'; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.65)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
}
function gramBody(){
  var R = GR.R; ctx.translate(R + 2, R + 2);
  var vg = ctx.createRadialGradient(0, 0, 10, 0, 0, R); vg.addColorStop(0, '#16171a'); vg.addColorStop(1, '#0a0a0c'); ctx.fillStyle = vg; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.fill();
  ctx.lineWidth = .8; ctx.strokeStyle = 'rgba(255,255,255,.04)'; ctx.beginPath(); for (var r = R * .36; r < R - 2; r += 2.3) { ctx.moveTo(r, 0); ctx.arc(0, 0, r, 0, 7); } ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.beginPath(); for (var r2 = R * .5; r2 < R - 2; r2 += 23) { ctx.moveTo(r2, 0); ctx.arc(0, 0, r2, 0, 7); } ctx.stroke();
}
/* Obraca się tylko mała etykieta, rowki winylu są symetryczne i zostają nieruchome. */
function gramLabelImg(){ var r = GR.R * .33; return cache('grl', KEY() + '|' + r, 2 * r, 2 * r, function(){ ctx.translate(r, r); coverDisc(r); }); }
function gramHi(){
  var R = GR.R; ctx.translate(R + 2, R + 2);
  ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.arc(0, 0, R * .34, 0, 7, true); ctx.clip();
  [[-.9, .25], [2.25, .25]].forEach(function(s){ var gg = ctx.createRadialGradient(0, 0, 0, 0, 0, R); gg.addColorStop(0, 'rgba(255,255,255,0)'); gg.addColorStop(1, 'rgba(255,255,255,.2)'); ctx.fillStyle = gg; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, s[0] - s[1] / 2, s[0] + s[1] / 2); ctx.closePath(); ctx.fill(); });
}
// zagięte ramię (jak w profesjonalnych gramofonach): prosta rurka, łuk i skośna główka; czubek igły dokładnie w (L, 0)
function armPath(){ ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(ARM.Ls, 0); ctx.arc(ARM.Ls, ARM.r, ARM.r, -Math.PI / 2, -Math.PI / 2 + ARM.b); }
function drawGramofon(){
  var cx = GR.cx, cy = GR.cy, R = GR.R, P = GR.P, L = GR.L;
  ctx.drawImage(cache('grs', sc + '', 800, 400, gramStatic), 0, 0, 800, 400);
  var gt = (ins.on && ins.deck === 'gramofon') ? ins.t : 99, ge = eo3(seg(gt, 0, 1.2)), gsc = (1 + (1 - ge) * .3) * (1 - Math.sin(seg(gt, 1.1, 1.5) * Math.PI) * .012);
  if (gt < 1.6) { var gsa = .4 * ge * (1 - seg(gt, 1.2, 1.6)), gsg = ctx.createRadialGradient(cx, cy + 6, R * .5, cx, cy + 6, R + 10); gsg.addColorStop(0, 'rgba(0,0,0,' + gsa.toFixed(3) + ')'); gsg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = gsg; ctx.beginPath(); ctx.arc(cx, cy + 6, R + 10, 0, 7); ctx.fill(); }
  ctx.save(); ctx.translate(cx - (1 - ge) * 60, cy - (1 - ge) * 430); ctx.scale(gsc, gsc);
  ctx.drawImage(cache('grb', sc + '', 2 * R + 4, 2 * R + 4, gramBody), -(R + 2), -(R + 2), 2 * R + 4, 2 * R + 4);
  if (ins.on) { var rl = R * .33; ctx.save(); ctx.rotate(ang); ctx.drawImage(gramLabelImg(), -rl, -rl, 2 * rl, 2 * rl); ctx.restore(); }
  ctx.fillStyle = '#d7dbe0'; ctx.beginPath(); ctx.arc(0, 0, 4.5, 0, 7); ctx.fill();
  ctx.drawImage(cache('grh', sc + '', 2 * R + 4, 2 * R + 4, gramHi), -R - 2, -R - 2, 2 * R + 4, 2 * R + 4); ctx.restore();
  var C = { x: cx, y: cy }, outer = R * .96, inner = R * .38, fr = Math.min(1, Math.max(0, frac()));
  var onRec = S.has && (S.playing || fr > 0.001) && !(ins.on && ins.deck === 'gramofon');
  var Sy = armStylus(outer - (outer - inner) * fr, C, P, L), tgt = onRec ? Math.atan2(Sy.y - P.y, Sy.x - P.x) : Math.PI / 2 - ARM.rot;   // w spoczynku: dokładnie prostopadle do dolnej krawędzi plinty
  var lifted = !(S.has && S.playing) || (ins.on && ins.deck === 'gramofon');
  if (!armInit) { armA = tgt; armInit = true; }
  armA += (tgt - armA) * Math.min(1, dtS * (S.playing ? 3.2 : 1.5)); var th = armA;
  var sx = lifted ? 6 : 3, sy2 = lifted ? 9 : 4;
  ctx.save(); ctx.translate(P.x + sx, P.y + sy2); ctx.rotate(th + ARM.rot); ctx.globalAlpha = lifted ? .22 : .4; ctx.strokeStyle = '#000'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; armPath(); ctx.lineTo(ARM.T.x, ARM.T.y); ctx.stroke(); ctx.restore();
  ctx.save(); ctx.translate(P.x, P.y); ctx.rotate(th + ARM.rot); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = '#8b9199'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-50, 0); ctx.lineTo(0, 0); ctx.stroke();
  var cwg = ctx.createLinearGradient(0, -12, 0, 12); cwg.addColorStop(0, '#f2f4f6'); cwg.addColorStop(.45, '#aab0b7'); cwg.addColorStop(1, '#5f656c');
  ctx.fillStyle = cwg; rr(-56, -11, 30, 22, 4); ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); [-48, -42, -36, -30].forEach(function(gx){ ctx.moveTo(gx, -10); ctx.lineTo(gx, 10); }); ctx.stroke();
  armPath(); ctx.strokeStyle = '#767c83'; ctx.lineWidth = 5.6; ctx.stroke();
  armPath(); ctx.strokeStyle = '#d6dadd'; ctx.lineWidth = 3.8; ctx.stroke();
  ctx.save(); ctx.translate(-.6, -1); armPath(); ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.restore();
  ctx.save(); ctx.translate(ARM.A.x, ARM.A.y); ctx.rotate(ARM.b); ctx.scale(HK, HK);
  ctx.fillStyle = '#16181b'; rr(-3, -8, 44, 16, 3); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.strokeStyle = '#cfd3d8'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(8, -7); ctx.lineTo(8, -17); ctx.quadraticCurveTo(8, -22, 15, -22); ctx.stroke();
  ctx.fillStyle = '#2b2f34'; rr(19, -6, 19, 12, 2); ctx.fill(); ctx.fillStyle = ACC.gramofon; ctx.fillRect(36, -3, 4, 6);
  ctx.restore();
  ctx.restore();
  ctx.fillStyle = '#b9bec4'; ctx.beginPath(); ctx.arc(P.x, P.y, 11, 0, 7); ctx.fill(); ctx.fillStyle = '#2a2d31'; ctx.beginPath(); ctx.arc(P.x, P.y, 3.5, 0, 7); ctx.fill();
  ctx.fillStyle = S.playing ? ACC.gramofon : '#444a50'; ctx.beginPath(); ctx.arc(GR.px0 + GR.PS - 50, GR.py0 + GR.PS - 76, 4, 0, 7); ctx.fill();
}

function frame(t){
  raf = requestAnimationFrame(frame); if (!open) return;
  var dt = last ? Math.min(.1, (t - last) / 1000) : .016; last = t; dtS = dt;
  if (ins.on) { ins.t += dt; if (ins.t >= (INS_DUR[ins.deck] || 2)) ins.on = false; }
  var target = (S.has && !halted && (S.playing || deck === 'cd' || deck === 'gramofon')) ? 1 : 0; w += (target - w) * Math.min(1, dt * (target ? 2.2 : 1.1));   // pauza: CD i gramofon kręcą dalej, kaseta staje; stop zatrzymuje wszystko
  var base = deck === 'cd' ? 4.5 : 3.49; ang = (ang + w * base * dt) % (Math.PI * 2);
  if (deck === 'kaseta') { var f = frac(), rMin = KR.rMin, rMax = KR.rMax, rL = Math.sqrt(rMin * rMin + (rMax * rMax - rMin * rMin) * (1 - f)), rR = Math.sqrt(rMin * rMin + (rMax * rMax - rMin * rMin) * f);
    reelA[0] = (reelA[0] - w * (230 / rL) * dt) % (Math.PI * 2); reelA[1] = (reelA[1] - w * (230 / rR) * dt) % (Math.PI * 2); }
  if (t - lastPaint < paintGap) return; lastPaint = t;
  var t0 = performance.now();
  ctx.setTransform(sc, 0, 0, sc, 0, 0);
  var key = deck + '|' + sc + '|' + (ready() ? covUrl : '') + '|' + S.title + '|' + (S.playing ? 1 : 0);
  frameNo++;
  if (ins.on || key !== fullKey) {   /* pełne malowanie: wsuwanie nośnika, zmiana decku, okładki, tytułu */
    fullKey = key; ctx.clearRect(0, 0, 800, 400); drawArt();
  } else {                            /* tylko obszary, które się ruszają - reszta zostaje na kanwie */
    var rects = dynRects();
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i]; if (r[4] && frameNo % r[4]) continue;
      ctx.save(); ctx.beginPath(); ctx.rect(r[0], r[1], r[2], r[3]); ctx.clip(); drawArt(); ctx.restore();
    }
  }
  labPaint();
  paintBar();
  /* kadencja malowania zależna od kosztu klatki: 60 fps, gdy jest zapas, 30 fps, gdy procesor nie wyrabia */
  paintEma += (performance.now() - t0 - paintEma) * 0.15;
  paintGap = paintEma > 9 ? 33 : 16;
  paintCount++;
}
function drawArt(){ if (deck === 'cd') drawCD(); else if (deck === 'kaseta') drawKaseta(); else drawGramofon(); }
/* obszary ruchome: etykieta płyty/winylu, okienko kasety, ramię gramofonu, licznik i pasek; 5. pole = malowanie co N klatek */
function dynRects(){
  if (deck === 'cd') return [[478, 66, 280, 116, 8], [614, 152, 132, 16, 0], [468, 336, 26, 24, 8]];
  if (deck === 'kaseta') { var G = kasGeo(); return [[G.wx - 7, G.wy - 7, G.ww + 14, G.wh + 14, 0], [G.x0 - 12, 366, 250, 32, 8]]; }
  return [[232, 56, 376, 288, 3], [GR.px0 + GR.PS - 58, GR.py0 + GR.PS - 84, 22, 24, 8]];
}
function labGeom(){ if (deck === 'cd') return { r: 160 * .64, x: 250, y: 200 }; if (deck === 'gramofon') return { r: GR.R * .33, x: GR.cx, y: GR.cy }; return null; }
function labPlace(){ var g = labGeom(); if (!g) { lab.style.display = 'none'; return; }
  var s = cvScale; lab.style.display = (ins.on ? 'none' : '');
  var css = Math.max(8, Math.round(2 * g.r * s));   /* całkowite piksele: brak rozmycia i widocznej krawędzi warstwy */
  lab.style.left = Math.round(cvX0 + (g.x - g.r) * s) + 'px'; lab.style.top = Math.round(cvY0 + (g.y - g.r) * s) + 'px';
  lab.style.width = css + 'px'; lab.style.height = css + 'px';
  var dpr = window.devicePixelRatio || 1, px = Math.max(8, Math.round(css * dpr)); lab.width = px; lab.height = px;
}
function labPaint(){ var g = labGeom(); if (!g) return; lab.style.display = (ins.on ? 'none' : ''); if (ins.on) return;
  var px = lab.width || 1, k = px / (2 * g.r);
  lctx.setTransform(k, 0, 0, k, 0, 0); lctx.clearRect(0, 0, 2 * g.r, 2 * g.r);
  lctx.save(); lctx.translate(g.r, g.r); lctx.rotate(ang);
  lctx.drawImage(deck === 'cd' ? cdLabelImg() : gramLabelImg(), -g.r, -g.r, 2 * g.r, 2 * g.r);
  lctx.restore();
}
function layout(){
  W = window.innerWidth; H = window.innerHeight; kasBaseKey = ''; fullKey = '';
  var tall = (W / H) < 2.4;   // volumiostacja (848x480) i inne ekrany 16:9: układ pionowy; panoramiczny pasek (1280x400): układ poziomy
  root.classList.toggle('tall', tall);
  if (!tall) {
    var ls = Math.min(W / 1280, H / 400); sc = Math.min(ls, 1.0);   // sc = rozdzielczosc rysowania, ls = skala układu
    var ox = Math.round((W - 1280 * ls) / 2), oy = Math.round((H - 400 * ls) / 2);
    cvScale = ls; cvX0 = ox; cvY0 = oy;
    pi.style.width = '480px'; pi.style.height = '400px'; pi.style.transformOrigin = '0 0';
    cv.width = Math.round(800 * sc); cv.height = Math.round(400 * sc); cv.style.left = ox + 'px'; cv.style.top = oy + 'px'; cv.style.width = (800 * ls) + 'px'; cv.style.height = (400 * ls) + 'px';
    pn.style.left = (ox + 800 * ls) + 'px'; pn.style.width = (480 * ls) + 'px'; pn.style.top = oy + 'px'; pn.style.bottom = 'auto'; pn.style.height = (400 * ls) + 'px';
    pi.style.transform = 'scale(' + ls + ')';
    labPlace();
    return;
  }
  /* pion: plansza nośnika nad pasem sterowania 848x132 (proporcje ekranu zachowane, bez rozciągania) */
  var sp = Math.min(1.35, W / 848), panelH = 132 * sp, artH = Math.max(120, H - panelH);
  var sa = Math.min(W / 800, artH / 400); sc = Math.min(sa, 1.0);
  var aw = 800 * sa, ah = 400 * sa, ax = Math.round((W - aw) / 2), ay = Math.round((artH - ah) / 2);
  cvScale = sa; cvX0 = ax; cvY0 = ay;
  cv.width = Math.round(800 * sc); cv.height = Math.round(400 * sc);
  cv.style.left = ax + 'px'; cv.style.top = ay + 'px'; cv.style.width = aw + 'px'; cv.style.height = ah + 'px';
  pn.style.left = '0px'; pn.style.width = W + 'px'; pn.style.top = Math.round(artH) + 'px'; pn.style.bottom = 'auto'; pn.style.height = Math.round(panelH) + 'px';
  pi.style.width = '848px'; pi.style.height = '132px'; pi.style.transformOrigin = '0 0';
  pi.style.transform = 'scale(' + sp + ')';
  labPlace();
}
function openD(){ if (open) return; autoHidden = false; manualClosed = false; open = true; sawPlayback = !!S.playing; document.body.classList.add('deck-open'); root.classList.add('on'); setDeck(deck); layout(); armInit = false; last = 0; lastPaint = 0; fullKey = ''; paintPanel(); poll(); if (!raf) raf = requestAnimationFrame(frame); }
function close(){ open = false; ins.on = false; document.body.classList.remove('deck-open'); root.classList.remove('on'); if (!autoHidden) { sawPlayback = false; stopSeenAt = 0; manualClosed = true; } if (raf) { cancelAnimationFrame(raf); raf = 0; } }
window.addEventListener('resize', function(){ if (open) layout(); });
detectMode();
(function tick(){ poll(); setTimeout(tick, 700); })();

/* ---------- przycisk w panelu radia ---------- */
function addBtn(){
  var row = document.getElementById('radio-eq-toggle-row'); if (!row || document.getElementById('radio-decks-toggle')) return;
  var vu = document.getElementById('radio-vu-toggle'); var b = document.createElement('button'); b.id = 'radio-decks-toggle'; b.type = 'button';
  b.innerHTML = '<svg class="bti" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="6" width="19" height="12" rx="2.2"/><circle cx="8.5" cy="12" r="2.4"/><circle cx="15.5" cy="12" r="2.4"/><path d="M8.5 15.6h7"/></svg>';
  if (vu) { var sm = vu.querySelector('small'); if (sm) { var s2 = document.createElement('small'); s2.textContent = 'Decki'; b.appendChild(s2); } }
  b.addEventListener('click', function(e){ e.stopPropagation(); openD(); });
  row.insertBefore(b, vu || null);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addBtn); else addBtn();
window.LesnicaDecks = { stats: function(){ return { paints: paintCount, gap: paintGap, work: Math.round(paintEma * 10) / 10 }; }, insDeck: function(){ return ins.on ? ins.deck : ''; }, open: openD, close: close, setDeck: setDeck, trigger: trigger, insert: function(d){ if (d) setDeck(d); halted = false; justStopped = 0; startIns(); openD(); }, state: S, isOpen: function(){ return open; }, _cov: cov };
})();
