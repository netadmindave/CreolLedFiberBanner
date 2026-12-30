package com.netadmindave.creolledfiberbanner;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import org.json.JSONObject;

public final class MainActivity extends Activity implements Out {
    /** The page's address. Nothing is fetched from it: requests are answered from the app's own files.
     *  An https address is needed because the WebView only allows the camera on secure pages. */
    private static final String HOST = "appassets.androidplatform.net";
    private WebView web;
    private PermissionRequest camRequest;
    private ValueCallback<Uri[]> fileCallback;
    private boolean picking;
    private BleLink ble;
    private WifiLink wifi;
    private boolean viaWifi, loaded, scanWanted, askedToEnable;

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        ble = new BleLink(getApplicationContext(), this);
        wifi = new WifiLink(getApplicationContext(), this);
        web = new WebView(this);
        web.setBackgroundColor(0xFF15171B);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) {
                if (!loaded) { loaded = true; js("resume()"); }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String scheme = u.getScheme();
                if ("blob".equals(scheme) || "data".equals(scheme)) return null;
                String f = u.getLastPathSegment();
                if (HOST.equals(u.getHost()) && ("index.html".equals(f) || "map.js".equals(f) || "updates.js".equals(f) || "desktop.js".equals(f) || "secure.js".equals(f))) {
                    try {
                        return new WebResourceResponse(f.endsWith(".js") ? "text/javascript" : "text/html", "utf-8", getAssets().open(f));
                    } catch (IOException ignored) { }
                }
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest r) {
                boolean cameraOnly = r.getResources().length == 1
                    && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r.getResources()[0]);
                if (!cameraOnly || !HOST.equals(r.getOrigin().getHost())) { r.deny(); return; }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { r.grant(r.getResources()); return; }
                camRequest = r;
                requestPermissions(new String[]{Manifest.permission.CAMERA}, 3);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest r) { camRequest = null; }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                try { picking = true; startActivityForResult(i, 4); }
                catch (RuntimeException e) { picking = false; fileCallback = null; return false; }
                return true;
            }
        });
        setContentView(web);
        web.loadUrl("https://" + HOST + "/index.html");
    }

    @Override protected void onStart() { super.onStart(); if (loaded) js("resume()"); }

    /** Let go of the controller in the background, so another device can connect to it. */
    @Override protected void onStop() {
        super.onStop();
        if (picking) return;      // only choosing a picture, so stay connected
        stopAll();
        js("paused()");
    }

    @Override protected void onDestroy() { stopAll(); web.destroy(); super.onDestroy(); }

    private void stopAll() {
        scanWanted = false;
        if (granted()) { ble.stopScan(); ble.close(); }
        wifi.stopScan();
        wifi.close();
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("back()", new ValueCallback<String>() {
            @Override public void onReceiveValue(String v) { if (!"true".equals(v)) finish(); }
        });
    }

    // ---- permissions ----
    private static String[] needed() {
        return Build.VERSION.SDK_INT >= 31
            ? new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT}
            : new String[]{Manifest.permission.ACCESS_FINE_LOCATION};
    }

    private boolean granted() {
        for (String p : needed()) if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) return false;
        return true;
    }

    private void scanBle(boolean mayAsk) {
        if (!granted()) {
            if (mayAsk) requestPermissions(needed(), 1);
            else js("btProblem('Allow Nearby devices (Location on older phones) for this app in Android settings to use Bluetooth.')");
            return;
        }
        if (!ble.enabled()) {
            js("btProblem('Bluetooth is off. Turn it on to find controllers that are not on Wi-Fi yet.')");
            if (!askedToEnable) {
                askedToEnable = true;
                try { startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), 2); }
                catch (RuntimeException ignored) { }   // no Bluetooth on this device
            }
            return;
        }
        js("btProblem('')");
        ble.startScan();
    }

    @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) {
        if (code == 3) {
            PermissionRequest q = camRequest;
            camRequest = null;
            if (q == null) return;
            if (r.length > 0 && r[0] == PackageManager.PERMISSION_GRANTED) q.grant(q.getResources()); else q.deny();
        } else if (scanWanted) scanBle(false);
    }

    @Override protected void onActivityResult(int code, int result, Intent d) {
        if (code == 4) {
            picking = false;
            Uri u = result == RESULT_OK && d != null ? d.getData() : null;
            if (fileCallback != null) fileCallback.onReceiveValue(u == null ? null : new Uri[]{u});
            fileCallback = null;
        }
        if (code == 2 && result == RESULT_OK && scanWanted) scanBle(false);
    }

    // ---- page -> phone ----
    private final class Bridge {
        @JavascriptInterface public void startScan() { runOnUiThread(new Runnable() { @Override public void run() {
            scanWanted = true; wifi.startScan(); scanBle(true); } }); }

        @JavascriptInterface public void stopScan() { runOnUiThread(new Runnable() { @Override public void run() { endScan(); } }); }

        @JavascriptInterface public void connect(final String kind, final String id) {
            runOnUiThread(new Runnable() { @Override public void run() {
                endScan();
                viaWifi = "wifi".equals(kind);
                if (granted()) ble.close();
                wifi.close();
                if (viaWifi) wifi.connect(id);
                else if (granted()) ble.connect(id);
                else link("down", "Bluetooth permission is missing.");
            } });
        }

        @JavascriptInterface public void disconnect() { runOnUiThread(new Runnable() { @Override public void run() {
            if (granted()) ble.close(); wifi.close(); } }); }

        @JavascriptInterface public void send(final String cmd) { runOnUiThread(new Runnable() { @Override public void run() {
            if (viaWifi) wifi.send(cmd); else ble.send(cmd); } }); }

        @JavascriptInterface public void sendData(final String b64) { runOnUiThread(new Runnable() { @Override public void run() {
            if (viaWifi) wifi.sendData(b64); else ble.sendData(Base64.decode(b64, Base64.DEFAULT)); } }); }

        @JavascriptInterface public void keepAwake(final boolean on) { runOnUiThread(new Runnable() { @Override public void run() {
            if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); } }); }

        @JavascriptInterface public void login(final String key) { runOnUiThread(new Runnable() { @Override public void run() {
            if (viaWifi) wifi.login(key); else ble.login(key); } }); }

        @JavascriptInterface public int appBuild() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode; }
            catch (PackageManager.NameNotFoundException e) { return 0; }
        }

        @JavascriptInterface public void fetch(final int id, final String path) {
            new Thread(new Runnable() { @Override public void run() {
                final String data = Releases.fetch(path);
                runOnUiThread(new Runnable() { @Override public void run() { js("onFetch(" + id + "," + q(data) + ")"); } });
            } }).start();
        }

        /** Opens a release download in the browser, which then offers to install it. */
        @JavascriptInterface public void openRelease(final String path) { runOnUiThread(new Runnable() { @Override public void run() {
            if (!Releases.allowed(path)) return;
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(Releases.BASE + path))); }
            catch (RuntimeException e) { js("toast('No browser was found to open the download.')"); }
        } }); }

        @JavascriptInterface public void readMap() { runOnUiThread(new Runnable() { @Override public void run() {
            if (viaWifi) wifi.readMap(); else ble.readMap(); } }); }

        @JavascriptInterface public void readNets() { runOnUiThread(new Runnable() { @Override public void run() { ble.readNets(); } }); }
    }

    private void endScan() {
        scanWanted = false;
        if (granted()) ble.stopScan();
        wifi.stopScan();
    }

    // ---- phone -> page ----
    private void js(String code) { if (loaded) web.evaluateJavascript(code, null); }
    private static String q(String s) { return JSONObject.quote(s == null ? "" : s); }

    @Override public void text(String what, String v) { js("onText(" + q(what) + "," + q(v) + ")"); }
    @Override public void link(String s, String m) { js("onLink(" + q(s) + "," + q(m) + ")"); }
    @Override public void sent(boolean ok) { js("onSent(" + ok + ")"); }
    @Override public void found(final String kind, final String id, final String name, final int rssi) {
        runOnUiThread(new Runnable() { @Override public void run() {
            js("onFound(" + q(kind) + "," + q(id) + "," + q(name) + "," + rssi + ")"); } });
    }
}
