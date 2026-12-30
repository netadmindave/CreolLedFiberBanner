'use strict';
/* Gives the shared page the same "Native" functions the Android app has, using Web Bluetooth and HTTP. */
document.documentElement.style.colorScheme = 'dark';
const uuid = n => `7a1e000${n}-5c3b-4f0e-9a52-6e656f706978`;
const SVC = uuid(1), CH = {cmd: uuid(2), state: uuid(3), info: uuid(4), nets: uuid(5), data: uuid(6), map: uuid(7)};
let link = null;                                   // the current connection: {kind, close, send, data, read}
const unhex = h => Uint8Array.from(h.match(/../g) || [], x => parseInt(x, 16));
const nap = ms => new Promise(r => setTimeout(r, ms));

/* ---------- Bluetooth: finding ---------- */
let again = false, searching = false, wanted = null, seen = new Map();
/* Run by main.js as a user action. The promise stays open until a device is picked or the search is canceled. */
async function bleSearch() {
  if (searching) return;
  if (!navigator.bluetooth || !await navigator.bluetooth.getAvailability()) {
    btProblem('Bluetooth is off, or this PC has none. Turn it on in Windows settings, or connect over Wi-Fi.');
    if (wanted) { wanted = null; onLink('down', 'Bluetooth is not available.'); }
    return;
  }
  btProblem(''); searching = true;
  let dev = null;
  try { dev = await navigator.bluetooth.requestDevice({filters: [{services: [SVC]}]}); } catch (e) { /* canceled */ }
  searching = false;
  if (again) { again = false; Host.bleSearch(); return; }
  if (dev && wanted) { const w = wanted; wanted = null; clearTimeout(w.timer); bleOpen(dev); }
}
Host.onDevices(list => {
  for (const d of list) { seen.set(d.id, d.name); if (!wanted) onFound('ble', d.id, d.name, -60); }
  if (wanted && list.some(d => d.id === wanted.id)) Host.blePick(wanted.id);
});
Host.onWifi((ip, name) => onFound('wifi', ip, name, 0));

function bleConnect(id) {
  wanted = {id, timer: setTimeout(async () => {
    wanted = null; await Host.blePick(''); onLink('down', "Couldn't find it over Bluetooth. Move closer and try again.");
  }, 20000)};
  // while a search is running its device list keeps coming, and the handler above picks from it
  if (!searching) Host.bleSearch(); else if (seen.has(id)) Host.blePick(id);
}

/* ---------- Bluetooth: connected ---------- */
async function bleOpen(dev) {
  const me = {kind: 'ble', open: true}, ch = {};
  let chain = Promise.resolve(), reading = 0, timer = 0;
  const down = msg => { if (!me.open) return; me.close(); if (link === me) { link = null; onLink('down', msg); } };
  let up = false;
  const gone = () => { if (me.login) down('The Bluetooth connection dropped.'); };
  // Windows allows one Bluetooth operation at a time
  const queue = f => { const r = chain.then(() => { if (!me.open) throw new Error('closed'); return Promise.race([f(), nap(9000).then(() => { throw new Error('timeout'); })]); }); chain = r.catch(() => {}); return r; };
  const text = v => new TextDecoder().decode(v);
  me.read = name => queue(async () => { reading++; try { return text(await ch[name].readValue()); } finally { reading--; } });
  me.write = (name, bytes) => queue(() => ch[name].writeValueWithResponse(bytes));
  me.close = () => { me.open = false; clearInterval(timer); dev.removeEventListener('gattserverdisconnected', gone); try { dev.gatt.disconnect(); } catch {} };
  if (link) link.close();
  link = me;
  dev.addEventListener('gattserverdisconnected', gone);
  try {
    let svc = null;
    for (let k = 0; !svc; k++) {
      try { svc = await (await Promise.race([dev.gatt.connect(), nap(15000).then(() => { throw new Error('timeout'); })])).getPrimaryService(SVC); }
      catch (e) { if (k >= 2 || !me.open) throw e; await nap(700); }
    }
    for (const n in CH) { try { ch[n] = await svc.getCharacteristic(CH[n]); } catch (e) { if (n !== 'map' && n !== 'data') throw e; } }
    let due = false;
    const refresh = async () => { if (due) return; due = true; try { const s = await me.read('state'); due = false; if (me.open) onText('state', s); } catch { due = false; } };
    // reading a value raises this same event, so only react to the ones that arrive between reads
    ch.state.addEventListener('characteristicvaluechanged', () => { if (up && !reading) refresh(); });
    await ch.state.startNotifications();
    me.login = async key => {
      try {
        if (key) await me.write('cmd', utf8('auth=' + hexOf(hmac(unhex(key), 'login'))));
        const info = await me.read('info');
        if (!info.includes('pats=')) { if (me.open) onLink('denied', ''); return; }
        const state = await me.read('state');
        if (!me.open) return;
        up = true;
        onText('info', info); onText('state', state); onLink('up', '');
        timer = setInterval(refresh, 3000);        // catches a change that was announced during a read
      } catch (e) { down("Couldn't log in to the controller."); }
    };
    const hi = await me.read('info');              // before logging in: only a name and a challenge
    if (me.open) { onText('info', hi); onLink('hello', ''); }
  } catch (e) { console.warn(e); down("Couldn't connect over Bluetooth. Move closer and try again."); }
}

/* ---------- Wi-Fi ---------- */
async function wifiOpen(host) {
  const me = {kind: 'wifi', open: true};
  let timer = 0, misses = 0;
  if (link) link.close();
  link = me;
  me.close = () => { me.open = false; clearTimeout(timer); };
  const down = msg => { if (!me.open) return; me.close(); if (link === me) { link = null; onLink('down', msg); } };
  // one request at a time, because the ESP32 insists that the counter keeps rising
  let chain = Promise.resolve(), key = null, nonce = '', counter = 0;
  const request = (path, body) => {
    const r = chain.then(() => {
      let auth = null;
      if (key) { const n = ++counter; auth = nonce + '.' + n + '.' + hexOf(hmac(key, n + '\n' + path + '\n' + (body || ''))); }
      return Host.http(host, path, body, auth);
    });
    chain = r.catch(() => {});
    return r;
  };
  me.read = name => request('/' + name);
  me.write = (name, v) => request(name === 'cmd' ? '/set' : '/data', v);
  const missing = () => down('No controller answered at ' + host + '. Check that this PC is on the same network.');
  const poll = async () => {
    try { const s = await me.read('state'); if (!me.open) return; misses = 0; onText('state', s); }
    catch { if (++misses >= 3) return down('The Wi-Fi connection dropped.'); }
    if (me.open) timer = setTimeout(poll, 1500);
  };
  me.login = async k => {
    key = k ? unhex(k) : null;
    try {
      const info = await me.read('info'), state = await me.read('state');
      if (!me.open) return;
      onText('info', info); onText('state', state); onLink('up', '');
      timer = setTimeout(poll, 1500);
    } catch (e) { if (!me.open) return; key = null; if (/HTTP 401/.test(e.message)) onLink('denied', ''); else missing(); }
  };
  try {
    const hi = await me.read('info');
    if (!me.open) return;
    if (!hi.startsWith('v=')) throw new Error('not a controller');
    nonce = parse(hi).nonce || '';
    onText('info', hi); onLink('hello', '');
  } catch (e) { missing(); }
}

/* ---------- what the page calls ---------- */
const later = (l, p, f) => p.then(v => { if (l === link && l.open) f(true, v); }, () => { if (l === link && l.open) f(false, ''); });
window.Native = {
  platform: 'windows',
  appBuild: () => Host.build,
  startScan() {
    seen = new Map(); Host.mdns(true);
    if (searching && !wanted) { again = true; Host.blePick(''); }      // start over, so every device is announced again
    else if (!searching) Host.bleSearch();
  },
  stopScan() { Host.mdns(false); if (searching && !wanted) Host.blePick(''); },
  connect(kind, id) {
    Host.mdns(false);
    if (link) { link.close(); link = null; }
    if (wanted) { clearTimeout(wanted.timer); wanted = null; }
    if (kind === 'wifi') { if (searching) Host.blePick(''); wifiOpen(id); } else bleConnect(id);
  },
  login(key) { if (link && link.login) link.login(key); },
  disconnect() { if (link) { link.close(); link = null; } },
  send(c) { const l = link; if (!l) return onSent(false); later(l, l.write('cmd', l.kind === 'wifi' ? c : new TextEncoder().encode(c)), ok => onSent(ok)); },
  sendData(b) { const l = link; if (!l) return onSent(false); later(l, l.write('data', l.kind === 'wifi' ? b : Uint8Array.from(atob(b), x => x.charCodeAt(0))), ok => onSent(ok)); },
  readNets() { const l = link; if (l && l.kind === 'ble') later(l, l.read('nets'), (ok, v) => ok && onText('nets', v)); },
  readMap() { const l = link; if (l) later(l, l.read('map'), (ok, v) => ok && onText('map', v)); },
  keepAwake(on) { Host.awake(!!on); },
  fetch(id, p) { Host.fetchRelease(p).then(b => onFetch(id, b), () => onFetch(id, '')); },
  openRelease(p) { Host.openRelease(p); }
};
addEventListener('load', () => resume());
