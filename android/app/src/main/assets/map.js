'use strict';
/* Camera mapping, and turning pictures, text and effects into colors for each mapped pixel.
   A map is a list with one entry per pixel: {x, y, r, c} or null if it was not found.
   x, y and r are fractions of the camera picture's width; c is how tightly grouped the light was, 0 to 1. */

let M = null;              // {n, pts, aspect, photo}
let mode = 'fx', fxName = 'Rainbow sweep', cols = ['FF6A00', '0050FF'], colIx = 0;
let img = null, imgX = 0, imgY = 0, imgRot = 0;     // img = {frames:[canvas], ms:[]}
let fixing = -1, sending = false;

const mapKey = () => 'map:' + (info.name || '');
function mapSave() { try { localStorage[mapKey()] = JSON.stringify(M); } catch (e) { toast("The map couldn't be saved on this device."); } }
function mapChanged() { M.mid = 1 + Math.floor(Math.random() * 2e6); M.unsent = true; mapSave(); mapSync(); }

/* ==================== sharing the map through the ESP32 ==================== */
/* Text form: base64 of {count, shape, then 8 bytes per pixel}. The background photo stays on this device. */
function packMap(m) {
  const d = new DataView(new ArrayBuffer(4 + m.n * 8));
  d.setUint16(0, m.n); d.setUint16(2, Math.round(m.aspect * 10000));
  m.pts.forEach((p, i) => { if (!p) return; const o = 4 + i * 8, u = (v, k) => Math.max(0, Math.min(65535, Math.round(v * k)));
    d.setUint16(o, u(p.x, 65535)); d.setUint16(o + 2, u(p.y, 20000)); d.setUint16(o + 4, u(p.r, 65535)); d.setUint8(o + 6, Math.round(p.c * 255)); d.setUint8(o + 7, 1); });
  return btoa(String.fromCharCode(...new Uint8Array(d.buffer)));
}
function unpackMap(t) {
  const u = Uint8Array.from(atob(t), c => c.charCodeAt(0)), d = new DataView(u.buffer), n = d.getUint16(0);
  if (n < 1 || u.length !== 4 + n * 8) throw new Error('bad map');
  const pts = [];
  for (let i = 0; i < n; i++) { const o = 4 + i * 8; pts.push(d.getUint8(o + 7) ? {x: d.getUint16(o) / 65535, y: d.getUint16(o + 2) / 20000, r: d.getUint16(o + 4) / 65535, c: d.getUint8(o + 6) / 255} : null); }
  return {n, pts, aspect: d.getUint16(2) / 10000};
}
let syncing = false, syncAfter = 0, pageWait = null;
function mapPageIn(v) { if (pageWait) { const w = pageWait; pageWait = null; w(v); } }
const readPage = () => new Promise(r => { pageWait = r; N.readMap(); setTimeout(() => { if (pageWait === r) { pageWait = null; r(''); } }, 2500); });

/* Sends a newly made map to the ESP32, or fetches the one it has if it differs from ours */
async function mapSync() {
  if (syncing || sending || updating || !live || info.v < 3 || stream || fixing >= 0 || Date.now() < syncAfter || S.mid === undefined) return;
  const mine = M && M.mid || 0, theirs = +S.mid;
  if (!(M && M.unsent) && (!theirs || theirs === mine) && !(M && !mine)) return;
  syncing = true; syncAfter = Date.now() + 15000;       // do not hammer it if something goes wrong
  try {
    if (M && (M.unsent || (!mine && !theirs))) {
      const m = M; if (!m.mid) m.mid = 1 + Math.floor(Math.random() * 2e6);
      const id = m.mid, bytes = new TextEncoder().encode(packMap(m));
      if (await upload('mup=' + id + ',' + bytes.length, id, bytes) && M === m && m.mid === id) { m.unsent = false; S.mid = String(id); mapSave(); syncAfter = 0; }
    } else if (theirs) {
      let text = '';
      for (let p = 0; p < 40; p++) {
        let got = '';
        for (let k = 0; k < 6 && !got; k++) {           // the answer names its page, so an old one is easy to spot
          if (!live || !await ask('cmd', 'mpg=' + p)) break;
          await sleep(30 + 40 * k);
          const v = await readPage(); if (v.startsWith(p + ':')) got = v;
        }
        if (!got) return;
        const body = got.slice(got.indexOf(':') + 1);
        text += body; if (body.length < 480) break;
      }
      M = {...unpackMap(text), mid: theirs}; layout = null; mapSave(); mapDraw(); syncAfter = 0;
    }
  } catch (e) { console.warn('map sync', e); } finally { syncing = false; }
}

/* Sends a block of bytes and waits until the ESP32 confirms it was stored */
async function upload(begin, id, all, progress) {
  let ok = await ask('cmd', begin);
  const step = info.v >= 4 && target.kind === 'wifi' ? 3840 : 480;     // Wi-Fi takes bigger pieces
  for (let off = 0; ok && off < all.length; off += step) {
    const part = all.subarray(off, off + step), b = new Uint8Array(part.length + 4);
    new DataView(b.buffer).setUint32(0, off, true); b.set(part, 4);
    const s = btoa(String.fromCharCode(...b));
    ok = await ask('data', s) || await ask('data', s);          // the controller ignores repeats
    if (progress) progress(Math.min(1, (off + step) / all.length));
  }
  if (ok) ok = await ask('cmd', 'fin=' + id);
  for (let k = 0; ok && k < 100 && S.upr !== id + 'ok' && S.upr !== id + 'er'; k++) await sleep(100);
  return ok && S.upr === id + 'ok';
}
function mapLoad() {
  try { M = JSON.parse(localStorage[mapKey()] || 'null'); } catch (e) { M = null; }
  layout = null; mapDraw();
}

/* ==================== camera ==================== */
let camId = '', camLocked = false, stream = null, camRun = 0, keepLit = 0;
const vid = $('vid'), grabC = document.createElement('canvas'), grabX = grabC.getContext('2d', {willReadFrequently: true});

function camMsg(m) { $('camMsg').textContent = m; }

async function listCameras() {
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.deviceId), el = $('camPick');
  const now = stream && stream.getVideoTracks()[0].getSettings().deviceId;
  el.textContent = ''; cams.forEach((c, i) => el.add(new Option(c.label || 'Camera ' + (i + 1), c.deviceId, false, c.deviceId === now)));
  el.hidden = cams.length < 2;
}
$('camPick').onchange = e => { camId = e.target.value; mapStop(); camOpen(); };

async function camOpen() {
  if (info.v < 2) return toast('Upload the new sketch to the ESP32 first. This one is too old for mapping.');
  fixEnd();
  const run = ++camRun;
  $('cam').hidden = false; $('camStart').hidden = true; $('camProg').hidden = true; $('camPick').hidden = true;
  $('over').getContext('2d').clearRect(0, 0, $('over').width, $('over').height);
  camMsg('Starting the camera…');
  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia({audio: false, video: {...(camId ? {deviceId: {exact: camId}} : {facingMode: {ideal: 'environment'}}), width: {ideal: 1280}, height: {ideal: 720}}});
  } catch (e) {
    if (run === camRun) { mapStop(); toast(e.name === 'NotAllowedError' ? "Allow the camera for this app in this device's settings to map your lights." : "The camera couldn't be started."); }
    return;
  }
  if (run !== camRun) { s.getTracks().forEach(t => t.stop()); return; }
  stream = s; vid.srcObject = s;
  await vid.play().catch(() => {});
  N.keepAwake(true);
  // everything on, so the view can be framed. The ESP32 leaves mapping by itself if this stops.
  const lit = () => { if (live) set('one', -2); };
  set('lvl', 255); lit(); keepLit = setInterval(lit, 5000);
  camMsg('All pixels are on. Fit every fiber end in the picture, prop the camera up, then start.');
  $('camStart').hidden = false;
  listCameras().catch(() => {});
}

function mapStop() {
  camRun++;
  clearInterval(keepLit);
  if (stream) {
    const t = stream.getVideoTracks()[0], end = () => t.stop();
    // hand the camera back on automatic, because webcams can remember a locked setting
    if (camLocked) Promise.race([Promise.allSettled(camLocked.map(k => t.applyConstraints({advanced: [{[k]: 'continuous'}]}))), sleep(1000)]).then(end); else end();
    camLocked = false; stream = null; vid.srcObject = null; if (live) set('one', -3);
  }
  N.keepAwake(false);
  $('cam').hidden = true;
}

const nextFrame = () => new Promise(r => {
  let done = false; const f = () => { if (!done) { done = true; r(); } };
  if (vid.requestVideoFrameCallback) vid.requestVideoFrameCallback(f);
  setTimeout(f, 250);
});

/* Current camera picture as brightness values, about 640 wide */
function grab() {
  const W = Math.min(640, vid.videoWidth), H = Math.round(W * vid.videoHeight / vid.videoWidth);
  if (grabC.width !== W || grabC.height !== H) { grabC.width = W; grabC.height = H; }
  grabX.drawImage(vid, 0, 0, W, H);
  const d = grabX.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] + 2 * d[j + 1] + d[j + 2]) >> 2;
  return {g, W, H};
}

/* What got brighter since the dark picture, smoothed over 3x3 to suppress sensor noise */
function brighter(a, ref) {
  const {W, H} = a, d = new Int16Array(W * H), t = new Int16Array(W * H);
  for (let i = 0; i < d.length; i++) { const v = a.g[i] - ref.g[i]; d[i] = v > 0 ? v : 0; }
  for (let y = 0; y < H; y++) for (let x = 1, i = y * W + 1; x < W - 1; x++, i++) t[i] = d[i - 1] + d[i] + d[i + 1];
  let peak = 0;
  d.fill(0);
  for (let y = 1; y < H - 1; y++) for (let x = 1, i = y * W + 1; x < W - 1; x++, i++) { const v = t[i - W] + t[i] + t[i + W]; d[i] = v / 9; if (d[i] > peak) peak = d[i]; }
  return {d, W, H, peak};
}

/* Finds the middle of a group of fiber ends, ignoring faint glow and the odd stray fiber */
function locate(b, minPeak) {
  if (b.peak < minPeak) return null;
  const thr = Math.max(minPeak * 0.7, b.peak * 0.35), P = [];
  let total = 0;
  const hx = new Float64Array(b.W), hy = new Float64Array(b.H);
  for (let y = 0, i = 0; y < b.H; y++) for (let x = 0; x < b.W; x++, i++) {
    const w = b.d[i]; if (w <= thr) continue;
    P.push([x, y, w]); total += w; hx[x] += w; hy[y] += w;
  }
  if (!P.length) return null;
  const mid = h => { let s = 0; for (let i = 0; i < h.length; i++) if ((s += h[i]) >= total / 2) return i; return 0; };
  let cx = mid(hx), cy = mid(hy), inside = 0, r = 0;
  for (let k = 0; k < 4; k++) {
    const D = P.map(p => [Math.hypot(p[0] - cx, p[1] - cy), p]).sort((a, c) => a[0] - c[0]);
    let s = 0, med = 0;
    for (const [q, p] of D) if ((s += p[2]) >= total / 2) { med = q; break; }
    const lim = Math.max(6, med * 2.5);
    let sx = 0, sy = 0, rr = 0; inside = 0;
    for (const [q, p] of D) { if (q > lim) break; sx += p[0] * p[2]; sy += p[1] * p[2]; rr += q * q * p[2]; inside += p[2]; }
    cx = sx / inside; cy = sy / inside; r = Math.sqrt(rr / inside);
  }
  return {x: (cx + 0.5) / b.W, y: (cy + 0.5) / b.W, r: r / b.W, c: inside / total, k: b.peak};
}

/* Stops the camera from re-adjusting between pixels, where the device supports it */
async function lockCamera() {
  const t = stream.getVideoTracks()[0], caps = t.getCapabilities ? t.getCapabilities() : {}, s = t.getSettings();
  for (const [k, extra] of [['exposureMode', ['exposureTime', 'iso']], ['focusMode', ['focusDistance']], ['whiteBalanceMode', ['colorTemperature']]]) {
    if (!(caps[k] || []).includes('manual')) continue;
    const c = {[k]: 'manual'};
    for (const e of extra) if (s[e]) c[e] = s[e];
    try { await t.applyConstraints({advanced: [c]}); (camLocked = camLocked || []).push(k); } catch (e) { /* keep automatic */ }
  }
}

async function camScan() {
  const run = camRun, n = +S.cnt, stop = m => { const e = new Error(m || ''); e.mine = true; return e; };
  const check = () => { if (run !== camRun || !live) throw stop(); };
  const light = async i => {
    for (let k = 0; k < 3; k++) { check(); if (await ask('cmd', 'one=' + i)) return; }
    check(); throw stop('The controller stopped answering. Move closer and try again.');
  };
  clearInterval(keepLit);
  $('camStart').hidden = true; $('camPick').hidden = true; $('camProg').hidden = false; $('camProg').value = 0;
  try {
    camMsg('Adjusting the camera. Keep the camera still.');
    await light(-2); await sleep(1200); await nextFrame(); check();
    grab(); const photo = grabC.toDataURL('image/jpeg', 0.6);
    await lockCamera(); await sleep(300);

    // two dark pictures: a reference, and how noisy the camera is
    await light(-1); await sleep(900); await nextFrame();
    let ref = grab(); await nextFrame(); await nextFrame();
    const W = ref.W, H = ref.H, minPeak = Math.max(12, brighter(grab(), ref).peak * 1.7);

    // how long until a change shows up in the picture?
    await light(-2);
    const t0 = performance.now(); let lag = 0;
    while (!lag) {
      await nextFrame(); check();
      if (brighter(grab(), ref).peak >= minPeak) lag = performance.now() - t0;
      else if (performance.now() - t0 > 3000) throw stop("The camera can't see the lights change. Dim the room or move closer, then try again.");
    }
    let wait = Math.min(700, lag + 70);

    // turn a single pixel down until it no longer blooms into a white blob
    let lvl = 255;
    for (const i of [n >> 1, n >> 2]) for (;;) {
      await light(i); await sleep(wait); await nextFrame(); check();
      const a = grab(), b = brighter(a, ref); let hot = 0, all = 0;
      for (let k = 0; k < b.d.length; k++) if (b.d[k] > minPeak && b.d[k] > b.peak * 0.35) { all++; if (a.g[k] > 250) hot++; }
      if (b.peak < minPeak || hot < all * 0.3 || lvl < 40) break;
      lvl = Math.round(lvl * 0.7);
      if (!await ask('cmd', 'lvl=' + lvl)) check();
    }

    const pts = new Array(n).fill(null), ox = $('over').getContext('2d');
    $('over').width = W; $('over').height = H;
    const pass = async (list, base) => {
      for (let k = 0; k < list.length; k++) {
        const i = list[k];
        if (k % 25 === 0) { await light(-1); await sleep(wait + 80); await nextFrame(); ref = grab(); }   // fresh dark picture
        await light(i); await sleep(wait); await nextFrame(); check();
        if (vid.videoHeight * W !== vid.videoWidth * H && Math.round(W * vid.videoHeight / vid.videoWidth) !== H) throw stop('The camera turned. Keep it still and try again.');
        const p = locate(brighter(grab(), ref), minPeak);
        if (p) {
          pts[i] = p;
          ox.strokeStyle = p.c > 0.6 ? '#4dff9a' : '#ffc233'; ox.lineWidth = 2;
          ox.beginPath(); ox.arc(p.x * W, p.y * W, Math.max(4, p.r * W), 0, 7); ox.stroke();
        }
        $('camProg').value = base + (k + 1) / n * (1 - base);
        camMsg('Mapping pixel ' + (i + 1) + ' of ' + n + '. Keep the camera still.');
      }
    };
    // Something much fainter than the other pixels is a flicker in the room, not a fiber group
    const dropFaint = () => {
      const k = pts.filter(Boolean).map(p => p.k).sort((a, b) => a - b), lim = (k[k.length >> 1] || 0) * 0.35;
      pts.forEach((p, i) => { if (p && p.k < lim) pts[i] = null; });
    };
    await pass([...pts.keys()], 0);
    dropFaint();
    const missed = [...pts.keys()].filter(i => !pts[i]);
    if (missed.length && missed.length < n) {   // second look, slower and at full brightness
      wait = Math.min(1000, wait * 1.6);
      await ask('cmd', 'lvl=255');
      camMsg('Looking again for ' + missed.length + ' missed.');
      await pass(missed, 1);
      dropFaint();
    }
    const found = pts.filter(Boolean).length;
    if (found < 2) throw stop('Only ' + found + ' pixels were found. Dim the room, move closer and try again.');
    for (const p of pts) if (p) { delete p.k; for (const k in p) p[k] = +p[k].toFixed(5); }
    M = {n, pts, aspect: H / W, photo}; layout = null;
    mapStop(); mapChanged(); mapDraw();
    toast(found === n ? 'All ' + n + ' pixels mapped.' : found + ' of ' + n + ' pixels mapped. Use Fix positions to place the rest.');
  } catch (e) {
    if (run !== camRun) return;
    if (!e.mine) console.error(e);
    mapStop(); toast(e.message && e.mine ? e.message : 'Mapping stopped because of an error. Try again.');
  }
}

/* ==================== layout and drawing ==================== */
const SW = 200;                 // width of the scene that gets sampled
let layout = null;              // {x0, y0, s, SH, leds:[{x, y, samples:[index]}]}
const scene = document.createElement('canvas'), sx = scene.getContext('2d', {willReadFrequently: true});

function makeLayout() {
  if (layout || !M) return layout;
  const P = M.pts.filter(Boolean);
  // typical distance between neighbors sets the smallest area each pixel averages over
  const near = P.map(p => { let m = 1; for (const q of P) if (q !== p) { const d = Math.hypot(p.x - q.x, p.y - q.y); if (d < m) m = d; } return m; }).sort((a, b) => a - b);
  const gap = near[near.length >> 1] || 0.05, pad = Math.max(gap * 0.6, 0.004);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of P) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  // very long, thin layouts get some extra room so the scene keeps a usable shape
  let w = x1 - x0, h = y1 - y0;
  if (h < w / 8) { y0 -= (w / 8 - h) / 2; h = w / 8; }
  if (w < h / 3) { x0 -= (h / 3 - w) / 2; w = h / 3; }
  const s = SW / w, SH = Math.max(8, Math.round(h * s));
  const leds = M.pts.map(p => {
    if (!p) return null;
    const X = (p.x - x0) * s, Y = (p.y - y0) * s, R = Math.max(p.r, gap * 0.35) * s, samples = [];
    for (let k = 0; k < 24; k++) {        // evenly spread points across the fiber group's area
      const r = R * Math.sqrt((k + 0.5) / 24), a = k * 2.39996;
      const i = Math.min(SW - 1, Math.max(0, Math.round(X + r * Math.cos(a) - 0.5))), j = Math.min(SH - 1, Math.max(0, Math.round(Y + r * Math.sin(a) - 0.5)));
      samples.push((j * SW + i) * 4);
    }
    return {x: X, y: Y, r: R, samples};
  });
  scene.width = SW; scene.height = SH;
  return layout = {x0, y0, s, SH, leds, dot: Math.max(1.5, gap * s * 0.42)};
}

const rgbOf = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
const T = 2 * Math.PI, wave = v => 0.5 + 0.5 * Math.sin(v * T);
const hueRGB = h => { h = ((h % 1) + 1) % 1 * 6; const c = v => Math.max(0, Math.min(1, v)) * 255; return [c(Math.abs(h - 3) - 1), c(2 - Math.abs(h - 2)), c(2 - Math.abs(h - 4))]; };
const blend = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/* Each effect gives a color for a place (x, y from the center, half-width = 1) and time t. All loop from t = 0 to 1. */
const FX = {
  'Rainbow sweep': {css: 'linear-gradient(120deg,red,#ff0,lime,cyan,blue,#f0f)', f: (x, y, t) => hueRGB((x + y * 0.6) * 0.5 - t)},
  Swirl: {css: 'conic-gradient(red,#ff0,lime,cyan,blue,#f0f,red)', f: (x, y, t) => hueRGB(Math.atan2(y, x) / T + Math.hypot(x, y) * 0.5 - t)},
  Ripple: {two: 1, css: 'repeating-radial-gradient(circle,A 0 4px,B 9px 13px,A 18px)', f: (x, y, t, a, b) => blend(a, b, wave(Math.hypot(x, y) * 1.5 - t * 3))},
  Plasma: {two: 1, css: 'radial-gradient(circle at 25% 40%,A,#0000 60%),radial-gradient(circle at 75% 60%,B,#0000 60%),#000',
    f: (x, y, t, a, b) => { const v = Math.sin((x * 0.9 + t) * T) + Math.sin((y * 0.8 - t * 2) * T) + Math.sin((x * 0.5 + y * 0.7 + t) * T); return blend(a, b, 0.5 + v / 6); }},
  Pulse: {two: 1, css: 'radial-gradient(circle,A,B)', f: (x, y, t, a, b) => blend(b, a, Math.max(0, Math.min(1, 1.6 * wave(t - 0.25) + 0.2 - Math.hypot(x, y))))},
  Radar: {two: 1, css: 'conic-gradient(A,B 40%,B)', f: (x, y, t, a, b) => { const k = (((Math.atan2(y, x) / T - t) % 1) + 1) % 1; return blend(b, a, k * k * k); }}
};

function textWidth() {
  sx.font = '700 ' + layout.SH * $('tsize').value / 100 + 'px system-ui,Roboto,sans-serif';
  return sx.measureText($('txt').value || ' ').width;
}

/* How long one loop is: {frames, fps} */
function plan() {
  const room = Math.max(1, Math.floor(((info.room || 850000) - 65536) / (3 * M.n))), cap = Math.min(400, room);
  if (mode === 'image') {
    if (!img || img.frames.length < 2) return {frames: 1, fps: 1};
    const secs = img.ms.reduce((a, b) => a + b, 0) / 1000;
    return {frames: Math.max(2, Math.min(cap, Math.round(secs * 15))), fps: Math.max(1, Math.min(60, Math.round(Math.min(cap, secs * 15) / secs)))};
  }
  if (mode === 'text') return {frames: Math.max(2, Math.min(cap, Math.ceil((textWidth() + SW) / 4))), fps: 15};
  return {frames: Math.min(cap, 75), fps: 15};
}

/* Draws the scene at loop position t and returns its bytes */
function drawScene(t) {
  const SH = layout.SH;
  sx.setTransform(1, 0, 0, 1, 0, 0); sx.fillStyle = '#000'; sx.fillRect(0, 0, SW, SH);
  if (mode === 'image' && img) {
    let k = 0;
    if (img.frames.length > 1) { let at = t * img.ms.reduce((a, b) => a + b, 0); while (k < img.frames.length - 1 && at >= img.ms[k]) at -= img.ms[k++]; }
    const c = img.frames[k], side = imgRot % 2, cw = side ? c.height : c.width, ch = side ? c.width : c.height;
    const z = Math.max(SW / cw, SH / ch) * $('zoom').value / 100;
    sx.imageSmoothingQuality = 'high';
    sx.translate(SW / 2 + imgX * SW, SH / 2 + imgY * SW); sx.rotate(imgRot * Math.PI / 2); sx.scale(z, z);
    sx.drawImage(c, -c.width / 2, -c.height / 2); sx.setTransform(1, 0, 0, 1, 0, 0);
  } else if (mode === 'text') {
    const w = textWidth();
    sx.fillStyle = '#' + cols[0]; sx.textBaseline = 'middle';
    sx.fillText($('txt').value, SW - t * (w + SW), SH * 0.53);
  }
  const d = sx.getImageData(0, 0, SW, SH);
  if (mode === 'fx') {
    const f = FX[fxName].f, a = rgbOf(cols[0]), b = rgbOf(cols[1]), p = d.data;
    for (let y = 0, i = 0; y < SH; y++) for (let x = 0; x < SW; x++, i += 4) {
      const c = f((x - SW / 2) / (SW / 2), (y - SH / 2) / (SW / 2), t, a, b);
      p[i] = c[0]; p[i + 1] = c[1]; p[i + 2] = c[2];
    }
    sx.putImageData(d, 0, 0);
  }
  return d.data;
}

/* Color of every pixel for one frame, 3 bytes each */
function sample(px, out, at) {
  layout.leds.forEach((l, i) => {
    let r = 0, g = 0, b = 0;
    if (l) { for (const s of l.samples) { r += px[s]; g += px[s + 1]; b += px[s + 2]; } const k = l.samples.length; r /= k; g /= k; b /= k; }
    out[at + i * 3] = r; out[at + i * 3 + 1] = g; out[at + i * 3 + 2] = b;
  });
}

let animT = 0, animId = 0, animLast = 0, photoImg = null;
function mapDraw() {
  const has = !!M && M.n === +S.cnt;
  $('noMap').hidden = !!M; $('hasMap').hidden = !M;
  $('mapWarn').textContent = M && !has ? 'This map is for ' + M.n + ' pixels, but the strip is set to ' + S.cnt + '. Map again.' : '';
  $('sendPic').disabled = $('fix').disabled = !has;
  if (!M) return;
  makeLayout();
  for (const b of $('modes').children) b.setAttribute('aria-pressed', b.dataset.m === mode);
  for (const e of document.querySelectorAll('[data-for]')) e.hidden = e.dataset.for !== mode;
  for (const b of $('fxs').children) { b.setAttribute('aria-pressed', b.dataset.n === fxName); b.firstChild.style.background = FX[b.dataset.n].css.replace(/A/g, '#' + cols[0]).replace(/\bB\b/g, '#' + cols[1]); }
  const two = mode === 'fx' && FX[fxName].two;
  $('pcol').hidden = !(two || mode === 'text'); $('pcpick').hidden = !two; if (!two) colIx = 0;
  [...$('pcpick').children].forEach((b, i) => { b.setAttribute('aria-pressed', i === colIx); b.firstChild.style.background = '#' + cols[i]; });
  if (!animId) { animLast = performance.now(); animId = requestAnimationFrame(tick); }
}

function tick(now) {
  if ($('picture').hidden || $('ctl').hidden || !M || !$('cam').hidden) { animId = 0; return; }
  animId = requestAnimationFrame(tick);
  if (now - animLast < 40 || sending) return;
  const dt = (now - animLast) / 1000; animLast = now;
  const c = $('view');
  if (fixing >= 0) return drawFixer(c);
  const L = makeLayout(), p = plan();
  animT = (animT + dt * p.fps / p.frames) % 1;
  const px = drawScene(p.frames > 1 ? animT : 0), out = new Uint8Array(M.n * 3), z = 3.2;
  sample(px, out, 0);
  if (c.width !== SW * z || c.height !== Math.round(L.SH * z)) { c.width = SW * z; c.height = Math.round(L.SH * z); }
  const x = c.getContext('2d');
  x.globalAlpha = 1; x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  x.globalAlpha = 0.22; x.drawImage(scene, 0, 0, c.width, c.height); x.globalAlpha = 1;
  L.leds.forEach((l, i) => {
    if (!l) return;
    x.fillStyle = `rgb(${out[i * 3]},${out[i * 3 + 1]},${out[i * 3 + 2]})`;
    x.beginPath(); x.arc(l.x * z, l.y * z, L.dot * z, 0, 7); x.fill();
  });
}

/* ==================== fixing positions by hand ==================== */
function fixStart() { fixDirty = false; fixing = Math.max(0, M.pts.findIndex(p => !p)); $('show').hidden = true; $('fixer').hidden = false; set('lvl', 255); fixPick(fixing); clearInterval(keepLit); keepLit = setInterval(() => live && fixing >= 0 && set('one', fixing), 5000); }
function fixEnd() {
  if (fixing < 0) return;
  fixing = -1; clearInterval(keepLit); $('show').hidden = false; $('fixer').hidden = true;
  if (live) set('one', -3);
  layout = null; if (fixDirty) mapChanged(); mapDraw();
}
function fixPick(i) {
  fixing = (i + M.n) % M.n; if (live) set('one', fixing);
  const miss = M.pts.filter(p => !p).length;
  $('fixMsg').textContent = 'Pixel ' + (fixing + 1) + ' of ' + M.n + ' is lit. ' + (M.pts[fixing] ? 'Drag its circle to move it, or tap another circle.' : "It wasn't found. Tap where it shows up.") + (miss ? ' ' + miss + ' missing.' : '');
  $('fMiss').hidden = !miss;
}
function drawFixer(c) {
  const W = 640, H = Math.round(W * M.aspect), x = c.getContext('2d');
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  if (!M.photo) photoImg = null;
  else if (!photoImg || photoImg.key !== M.photo) { photoImg = new Image(); photoImg.key = M.photo; photoImg.src = M.photo; }
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  if (photoImg && photoImg.complete && photoImg.naturalWidth) { x.globalAlpha = 0.6; x.drawImage(photoImg, 0, 0, W, H); x.globalAlpha = 1; }
  M.pts.forEach((p, i) => {
    if (!p) return;
    x.beginPath(); x.arc(p.x * W, p.y * W, i === fixing ? 13 : 6, 0, 7);
    x.lineWidth = i === fixing ? 4 : 2; x.strokeStyle = i === fixing ? '#fff' : p.c > 0.6 ? '#4dff9a' : '#ffc233'; x.stroke();
  });
}

let drag = null, fixDirty = false;
$('view').onpointerdown = e => {
  const b = $('view').getBoundingClientRect(), X = (e.clientX - b.left) / b.width, Y = (e.clientY - b.top) / b.width;
  $('view').setPointerCapture(e.pointerId);
  drag = {X, Y, ix: imgX, iy: imgY};
  if (fixing < 0) return;
  if (!M.pts[fixing]) { M.pts[fixing] = {x: X, y: Y, r: 0.008, c: 1}; fixDirty = true; fixPick(fixing); return; }
  let best = -1, bd = 0.05;
  M.pts.forEach((p, i) => { if (p) { const d = Math.hypot(p.x - X, p.y - Y) - (i === fixing ? 0.02 : 0); if (d < bd) { bd = d; best = i; } } });
  if (best < 0) drag = null; else if (best !== fixing) { fixPick(best); drag = null; }
};
$('view').onpointermove = e => {
  if (!drag) return;
  const b = $('view').getBoundingClientRect(), X = (e.clientX - b.left) / b.width, Y = (e.clientY - b.top) / b.width;
  if (fixing >= 0) { const p = M.pts[fixing]; if (Math.hypot(X - drag.X, Y - drag.Y) > 0.008 || drag.moved) { drag.moved = 1; fixDirty = true; p.x = Math.max(0, Math.min(1, X)); p.y = Math.max(0, Math.min(M.aspect, Y)); p.c = 1; } }
  else if (mode === 'image') { imgX = drag.ix + X - drag.X; imgY = drag.iy + Y - drag.Y; }
};
$('view').onpointerup = $('view').onpointercancel = () => drag = null;

/* ==================== picture files ==================== */
function shrink(src, w, h) {
  const k = Math.min(1, 600 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
async function openFile(f) {
  try {
    let r = null;
    if (window.ImageDecoder && f.type && await ImageDecoder.isTypeSupported(f.type)) {
      const d = new ImageDecoder({data: await f.arrayBuffer(), type: f.type});
      await d.tracks.ready; await d.completed;
      const n = Math.min(300, d.tracks.selectedTrack.frameCount);
      if (n > 1) {
        r = {frames: [], ms: []};
        for (let i = 0; i < n; i++) { const {image} = await d.decode({frameIndex: i}); r.frames.push(shrink(image, image.displayWidth, image.displayHeight)); r.ms.push(Math.max(20, (image.duration || 100000) / 1000)); image.close(); }
      }
      d.close();
    }
    if (!r) { const b = await createImageBitmap(f); r = {frames: [shrink(b, b.width, b.height)], ms: [1000]}; b.close(); }
    img = r; imgX = imgY = imgRot = 0; $('zoom').value = 100; animT = 0;
  } catch (e) { toast("That file couldn't be opened as a picture."); }
}

/* ==================== sending ==================== */
async function sendPicture() {
  if (mode === 'image' && !img) return toast('Choose a photo or GIF first.');
  if (mode === 'text' && !$('txt').value.trim()) return toast('Type some text first.');
  if (info.v < 2) return toast('Upload the new sketch to the ESP32 first.');
  while (syncing) await sleep(50);
  if (sending || updating) return;
  makeLayout();
  const p = plan(), n = M.n, all = new Uint8Array(p.frames * n * 3), btn = $('sendPic');
  sending = true; btn.disabled = true; N.keepAwake(true);
  try {
    for (let f = 0; f < p.frames; f++) { sample(drawScene(f / p.frames), all, f * n * 3); if (f % 10 === 9) await sleep(0); }
    const id = 1 + Math.floor(Math.random() * 30000);
    const ok = await upload(`spd=50;up=${id},${p.frames},${n},${p.fps}`, id, all, f => btn.textContent = 'Sending ' + Math.round(100 * f) + '%');
    toast(ok ? 'Showing on your lights.' : "The picture didn't get through. Stay close and send it again.");
  } finally { sending = false; btn.disabled = false; btn.textContent = 'Send to lights'; N.keepAwake(false); animLast = performance.now(); }
}

/* ==================== buttons ==================== */
for (const n in FX) { const b = document.createElement('button'); b.className = 'pat'; b.dataset.n = n; b.append(document.createElement('i'), n); b.onclick = () => { fxName = n; mapDraw(); }; $('fxs').append(b); }
for (const c of SWATCHES) { const b = document.createElement('button'); b.style.background = '#' + c; b.setAttribute('aria-label', 'Color #' + c); b.onclick = () => { cols[colIx] = c; mapDraw(); }; $('psw').append(b); }
$('pcpick').onclick = e => { const b = e.target.closest('button'); if (b) { colIx = +b.dataset.c; mapDraw(); } };
$('modes').onclick = e => { const b = e.target.closest('button'); if (b) { mode = b.dataset.m; animT = 0; mapDraw(); } };
$('mapGo').onclick = $('remap').onclick = camOpen;
$('camStart').onclick = camScan; $('camCancel').onclick = mapStop;
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); };
$('rot').onclick = () => imgRot = (imgRot + 1) % 4;
$('sendPic').onclick = sendPicture;
$('fix').onclick = fixStart; $('fDone').onclick = fixEnd;
$('fPrev').onclick = () => fixPick(fixing - 1); $('fNext').onclick = () => fixPick(fixing + 1);
$('fMiss').onclick = () => { for (let k = 1; k <= M.n; k++) if (!M.pts[(fixing + k) % M.n]) return fixPick(fixing + k); };
