'use strict';
/* Updates from github.com/netadmindave/CreolLedFiberBanner. The firmware file is signed, and the ESP32
   checks the signature itself, so a damaged or altered file is refused no matter how it got here. */

let updating = false, latest = null, expectBuild = 0, fetchId = 0;
const fetches = {}, APP_BUILD = N.appBuild();

function onFetch(id, b64) { const f = fetches[id]; delete fetches[id]; if (f) f(b64); }
const release = path => new Promise(r => { fetches[++fetchId] = r; N.fetch(fetchId, path); });
const buildName = b => b ? 'build ' + b : 'a build compiled by hand';

function updatesDraw() {
  const app = 'This app is ' + buildName(APP_BUILD) + '. ';
  $('upInfo').textContent = app + (info.v < 4 ? "The controller's sketch is too old for wireless updates." :
    'The controller has version ' + info.ver + ', ' + buildName(info.fw) + (info.flash ? ', with ' + info.flash + ' MB of flash.' : '.'));
  const fw = latest && latest.firmware && latest.firmware[info.chip];
  $('upFw').hidden = updating || !fw || info.fw >= latest.build || info.v < 4 || !info.ota;
  $('upApp').hidden = updating || !latest || !APP_BUILD || APP_BUILD >= latest.build || !latest[N.platform || 'android'];
  $('upCheck').hidden = updating;
}

function updatesLinked() {
  if (expectBuild) {
    const ok = info.fw === expectBuild;
    $('upMsg').textContent = ok ? 'The controller is now on build ' + expectBuild + '.' : 'The controller went back to ' + buildName(info.fw) + ', because the update did not start properly.';
    toast($('upMsg').textContent);
    expectBuild = 0;
  }
  updatesDraw();
}

$('upCheck').onclick = async () => {
  $('upCheck').disabled = true; $('upMsg').textContent = 'Checking…';
  const b = await release('latest/download/update.json');
  $('upCheck').disabled = false;
  try { latest = JSON.parse(atob(b)); if (!(latest.build > 0)) throw 0; }
  catch (e) { latest = null; $('upMsg').textContent = "Couldn't get the latest release. Check the internet connection and try again."; updatesDraw(); return; }
  updatesDraw();
  const fw = latest.firmware && latest.firmware[info.chip];
  $('upMsg').textContent = info.v < 4 || !info.ota ? 'Install build ' + latest.build + ' once over USB. After that, updates can come from here.'
    : !fw ? 'There is no ready-made firmware for the ' + info.chip + '. Update it with Arduino IDE.'
    : $('upFw').hidden && $('upApp').hidden ? 'Everything is up to date.'
    : 'Build ' + latest.build + ' is available.' + ($('upFw').hidden ? '' : target.kind === 'wifi' ? ' The lights go dark for a minute or two.' : ' Over Bluetooth this can take several minutes. Wi-Fi is faster.');
};

$('upFw').onclick = async () => {
  if (updating || sending || syncing) return toast('Wait for the current transfer to finish.');
  const fw = latest.firmware[info.chip], build = latest.build, msg = m => $('upMsg').textContent = m;
  updating = true; N.keepAwake(true); updatesDraw(); mapStop(); fixEnd();
  try {
    msg('Downloading build ' + build + '…');
    const b64 = await release('download/build-' + build + '/' + fw.file);
    const bytes = b64 ? Uint8Array.from(atob(b64), c => c.charCodeAt(0)) : new Uint8Array(0);
    if (bytes.length !== fw.size) return msg("The download didn't finish. Try again.");
    if (!live) return msg('The controller disconnected. Reconnect and try again.');
    $('upProg').hidden = false; $('upProg').value = 0;
    const id = 1 + Math.floor(Math.random() * 30000);
    const ok = await upload(`fwup=${id},${bytes.length},${fw.sig}`, id, bytes, f => {
      $('upProg').value = f; msg('Updating the controller, ' + Math.floor(f * 100) + '%. Keep it powered and stay close.');
    });
    if (ok) { expectBuild = build; msg('Installed. The controller is restarting…'); }
    else msg('The update was not installed, so the controller keeps its current version. Try again' + (target.kind === 'wifi' ? '.' : ', or switch to Wi-Fi control first.'));
  } finally { updating = false; $('upProg').hidden = true; N.keepAwake(false); updatesDraw(); }
};
$('upApp').onclick = () => N.openRelease('download/build-' + latest.build + '/' + latest[N.platform || 'android']);
