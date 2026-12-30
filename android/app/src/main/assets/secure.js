'use strict';
/* Password handling. The password never leaves this device: the ESP32 sends a random challenge, and both
   sides work out key = HMAC-SHA256(password, challenge). See "Password" in the sketch. */
const utf8 = s => typeof s === 'string' ? new TextEncoder().encode(s) : s;
const hexOf = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

const sha256 = (() => {
  const K = [], H0 = [];
  const frac = x => (x - Math.floor(x)) * 4294967296 | 0;
  for (let n = 2; K.length < 64; n++) {
    let prime = true; for (let f = 2; f * f <= n; f++) if (n % f === 0) { prime = false; break; }
    if (!prime) continue;
    if (H0.length < 8) H0.push(frac(Math.sqrt(n)));
    K.push(frac(Math.cbrt(n)));
  }
  return msg => {
    const len = msg.length, all = new Uint8Array((len + 72 >> 6) << 6), d = new DataView(all.buffer), h = H0.slice(), w = new Int32Array(64);
    all.set(msg); all[len] = 128;
    d.setUint32(all.length - 8, Math.floor(len / 536870912)); d.setUint32(all.length - 4, len << 3);
    const rot = (x, n) => x >>> n | x << 32 - n;
    for (let o = 0; o < all.length; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = d.getInt32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2];
        w[i] = w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ a >>> 3) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ b >>> 10) | 0;
      }
      let [a, b, c, e4, e, f, g, z] = h;
      for (let i = 0; i < 64; i++) {
        const t1 = z + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i] | 0;
        const t2 = (rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + (a & b ^ a & c ^ b & c) | 0;
        z = g; g = f; f = e; e = e4 + t1 | 0; e4 = c; c = b; b = a; a = t1 + t2 | 0;
      }
      [a, b, c, e4, e, f, g, z].forEach((v, i) => h[i] = h[i] + v | 0);
    }
    const out = new Uint8Array(32), od = new DataView(out.buffer);
    h.forEach((v, i) => od.setInt32(i * 4, v));
    return out;
  };
})();

function hmac(key, msg) {
  key = utf8(key); msg = utf8(msg);
  if (key.length > 64) key = sha256(key);
  const a = new Uint8Array(64 + msg.length).fill(0x36, 0, 64), b = new Uint8Array(96).fill(0x5c, 0, 64);
  key.forEach((k, i) => { a[i] ^= k; b[i] ^= k; });
  a.set(msg, 64); b.set(sha256(a), 64);
  return sha256(b);
}

/* Encrypts a short secret: 8 random characters, then the bytes in hex */
function seal(key, text) {
  const iv = hexOf(crypto.getRandomValues(new Uint8Array(4))), t = utf8(text), out = new Uint8Array(t.length);
  for (let i = 0, pad; i < t.length; i++) {
    if (i % 32 === 0) { const m = new Uint8Array(13); m.set(utf8('seal' + iv)); m[12] = i / 32; pad = hmac(key, m); }
    out[i] = t[i] ^ pad[i % 32];
  }
  return iv + hexOf(out);
}

/* ---------- logging in ---------- */
let hello = {}, linkKey = null, tryingPw = '';
const pwKey = () => 'pw:' + (hello.name || '');
const savedPw = () => { try { return localStorage[pwKey()] || ''; } catch (e) { return ''; } };
const savePw = p => { try { if (p) localStorage[pwKey()] = p; else delete localStorage[pwKey()]; } catch (e) {} };

/* The controller said hello. Log in with the remembered password, or ask for it. */
function loginStart() {
  if (!hello.nonce) { linkKey = null; N.login(''); return; }       // a sketch from before passwords existed
  const p = savedPw();
  if (p) login(p); else askPassword('');
}
function login(p) { tryingPw = p; linkKey = hmac(p, hello.nonce); $('searchMsg').textContent = 'Logging in to ' + target.name; N.login(hexOf(linkKey)); }
function loginDenied() {
  savePw('');
  askPassword('That password was not accepted. After several wrong tries, wait 20 seconds.');
}
function loginDone() { if (tryingPw) { savePw(tryingPw); tryingPw = ''; } }

function askPassword(err) {
  $('pwTitle').textContent = 'Password for ' + target.name; $('pwErr').textContent = err; $('pwIn').value = '';
  $('pwSheet').hidden = false; $('pwIn').focus();
}
function pwCancel() { if ($('pwSheet').hidden) return false; $('pwSheet').hidden = true; $('pwIn').value = ''; return true; }
$('pwForm').onsubmit = e => { e.preventDefault(); const p = $('pwIn').value; if (!p) return; pwCancel(); login(p); };
$('pwNo').onclick = () => { pwCancel(); leave(); };

/* ---------- changing it ---------- */
$('pwChange').onsubmit = async e => {
  e.preventDefault();
  const p = $('pwNew').value, n = utf8(p).length;
  if (n < 4 || n > 32) return toast('Use 4 to 32 characters.');
  if (!linkKey) return toast('This sketch has no password yet. Update it over USB first.');
  const id = 1 + Math.floor(Math.random() * 30000);
  let ok = await ask('cmd', 'npw=' + id + ',' + seal(linkKey, p));
  for (let k = 0; ok && k < 60 && S.upr !== id + 'ok' && S.upr !== id + 'er'; k++) await sleep(100);
  if (ok && S.upr === id + 'ok') { savePw(p); $('pwNew').value = ''; $('pwNew').blur(); toast('Password changed. Other phones and PCs will ask for it.'); }
  else toast("The password wasn't changed. Try again.");
};
