'use strict';
/* The window, plus the few things a web page can't do itself: plain HTTP to the ESP32, finding it on the
   network, choosing a Bluetooth device, and downloading releases. */
const {app, BrowserWindow, ipcMain, protocol, session, shell, powerSaveBlocker, Menu} = require('electron');
const path = require('path'), fs = require('fs'), http = require('http'), os = require('os'), dgram = require('dgram');
const dns = require('dns-packet');

const UI = path.join(__dirname, 'ui'), ORIGIN = 'app://banner';
const RELEASES = 'https://github.com/netadmindave/CreolLedFiberBanner/releases/';
const BUILD = (() => { try { return +fs.readFileSync(path.join(__dirname, 'build.txt'), 'utf8') || 0; } catch { return 0; } })();
const TYPES = {'.html': 'text/html', '.js': 'text/javascript'};
let win = null, pick = null, blocker = null, mdns = null;

protocol.registerSchemesAsPrivileged([{scheme: 'app', privileges: {standard: true, secure: true, supportFetchAPI: true}}]);
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());

const ours = f => !!f && f.url.startsWith(ORIGIN + '/');
const send = (...a) => { if (win && !win.isDestroyed()) win.webContents.send(...a); };

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  protocol.handle('app', async req => {
    const name = path.basename(new URL(req.url).pathname), type = TYPES[path.extname(name)];
    try { if (!type) throw 0; return new Response(await fs.promises.readFile(path.join(UI, name)), {headers: {'content-type': type + '; charset=utf-8'}}); }
    catch { return new Response('', {status: 404}); }
  });
  // the page may use the camera (never the microphone) and Bluetooth, and nothing else
  const fine = (perm, origin, d) => origin.startsWith(ORIGIN) && (perm === 'media' ? !(d.mediaTypes || [d.mediaType]).includes('audio') : perm === 'bluetooth');
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, d) => cb(fine(perm, d.requestingUrl || '', d)));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin, d) => fine(perm, origin, d));

  win = new BrowserWindow({
    width: 560, height: 900, minWidth: 380, minHeight: 500, backgroundColor: '#15171b', title: app.getName(),
    icon: process.platform === 'linux' ? path.join(__dirname, 'icon.png') : undefined,
    webPreferences: {preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false}
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({action: 'deny'}));
  wc.on('will-navigate', e => e.preventDefault());
  // called again and again while Windows finds devices; the last callback is the one to answer
  wc.on('select-bluetooth-device', (e, devices, cb) => { e.preventDefault(); pick = cb; send('ble-devices', devices.map(d => ({id: d.deviceId, name: d.deviceName}))); });
  win.loadURL(ORIGIN + '/index.html');
});

function handle(name, fn) { ipcMain.handle(name, (e, ...a) => { if (!ours(e.senderFrame)) throw new Error('blocked'); return fn(...a); }); }

ipcMain.on('build', e => { e.returnValue = BUILD; });
// Web Bluetooth only starts from a user action, so the page's own search function is run as one
handle('ble-search', () => { win.webContents.executeJavaScript('bleSearch()', true).catch(() => {}); });
handle('ble-pick', id => { if (pick) { const p = pick; pick = null; p(id); } });

/* ---- HTTP to the ESP32 ---- */
handle('http', (host, p, body, auth) => new Promise((res, rej) => {
  if (typeof host !== 'string' || !/^[A-Za-z0-9.\-]{1,80}(:\d{1,5})?$/.test(host) || !['/info', '/state', '/map', '/set', '/data'].includes(p)) return rej(new Error('bad request'));
  const [hostname, port] = host.split(':'), headers = {};
  if (body != null) { headers['Content-Type'] = 'text/plain'; headers['Content-Length'] = Buffer.byteLength(body); }
  if (typeof auth === 'string' && /^[0-9a-f.]{1,140}$/.test(auth)) headers['X-Auth'] = auth;
  const r = http.request({hostname, port: port || 80, path: p, method: body == null ? 'GET' : 'POST', agent: false, headers}, m => {
    let s = ''; m.setEncoding('utf8');
    m.on('data', d => { s += d; if (s.length > 8192) r.destroy(new Error('too long')); });
    m.on('end', () => m.statusCode === 200 ? res(s) : rej(new Error('HTTP ' + m.statusCode)));
  });
  r.setTimeout(4000, () => r.destroy(new Error('timeout')));
  r.on('error', rej); r.end(body == null ? undefined : body);
}));

/* ---- finding it on the network (mDNS) ----
   Asks from an ordinary port, so answers come straight back and Windows Firewall has nothing to ask about. */
function mdnsStop() { if (mdns) { clearInterval(mdns.timer); mdns.socks.forEach(s => { try { s.close(); } catch {} }); mdns = null; } }
handle('mdns', on => {
  mdnsStop();
  if (!on) return;
  const q = dns.encode({type: 'query', id: 0, questions: [{type: 'PTR', name: '_fiberbanner._tcp.local'}]}), socks = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list) {
    if (a.family !== 'IPv4' || (a.internal && !process.env.BANNER_TEST)) continue;
    const s = dgram.createSocket('udp4');
    s.on('error', () => {});
    s.on('message', (m, from) => {
      try { for (const x of [...dns.decode(m).answers]) if (x.type === 'PTR' && x.name.toLowerCase() === '_fiberbanner._tcp.local') send('found-wifi', from.address, String(x.data).split('.')[0]); } catch {}
    });
    s.bind(0, a.address, () => { try { s.setMulticastInterface(a.address); s.setMulticastTTL(255); } catch {} });
    socks.push(s);
  }
  const ask = () => socks.forEach(s => { try { s.send(q, 5353, '224.0.0.251'); } catch {} });
  mdns = {socks, timer: setInterval(ask, 2000)};
  setTimeout(ask, 100);
});

/* ---- releases ---- */
const okPath = p => typeof p === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9._\/-]*$/.test(p) && !p.includes('..');
handle('fetch-release', async p => {
  if (!okPath(p)) return '';
  try {
    const r = await require('electron').net.fetch((process.env.BANNER_TEST || RELEASES) + p, {cache: 'no-store', credentials: 'omit'});
    if (!r.ok) return '';
    const b = Buffer.from(await r.arrayBuffer());
    return b.length > 8 * 1024 * 1024 ? '' : b.toString('base64');
  } catch { return ''; }
});
handle('open-release', p => { if (okPath(p)) shell.openExternal(RELEASES + p); });

handle('awake', on => {
  if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
  else if (!on && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
});
