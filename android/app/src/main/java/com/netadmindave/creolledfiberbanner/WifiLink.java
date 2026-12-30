package com.netadmindave.creolledfiberbanner;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;

/** Wi-Fi side: finds controllers with mDNS and talks to them with small HTTP requests. */
@SuppressWarnings("deprecation")
final class WifiLink {
    private static final String TYPE = "_fiberbanner._tcp";
    private final Out out;
    private final NsdManager nsd;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Handler net;
    private volatile int session = 0;      // a new number makes answers from older connections void
    private String host;
    private volatile String key = "", nonce = "";
    private long counter;                  // only touched on the network thread

    private static final class Denied extends IOException { }

    private int misses;
    private boolean up;

    private NsdManager.DiscoveryListener listener;
    private final ArrayDeque<NsdServiceInfo> toResolve = new ArrayDeque<NsdServiceInfo>();
    private boolean resolving;

    WifiLink(Context ctx, Out out) {
        this.out = out;
        nsd = (NsdManager) ctx.getSystemService(Context.NSD_SERVICE);
        HandlerThread t = new HandlerThread("net");
        t.start();
        net = new Handler(t.getLooper());
    }

    // ---- discovery ----
    void startScan() {
        stopScan();
        if (nsd == null) return;
        listener = new NsdManager.DiscoveryListener() {
            @Override public void onServiceFound(final NsdServiceInfo s) {
                main.post(new Runnable() { @Override public void run() { toResolve.add(s); resolveNext(); } });
            }
            @Override public void onServiceLost(NsdServiceInfo s) { }
            @Override public void onDiscoveryStarted(String t) { }
            @Override public void onDiscoveryStopped(String t) { }
            @Override public void onStartDiscoveryFailed(String t, int e) { }
            @Override public void onStopDiscoveryFailed(String t, int e) { }
        };
        try { nsd.discoverServices(TYPE, NsdManager.PROTOCOL_DNS_SD, listener); }
        catch (RuntimeException e) { listener = null; }
    }

    void stopScan() {
        toResolve.clear();
        if (listener == null) return;
        try { nsd.stopServiceDiscovery(listener); } catch (IllegalArgumentException ignored) { }
        listener = null;
    }

    private void resolveNext() {   // Android resolves only one service at a time
        if (resolving || toResolve.isEmpty()) return;
        resolving = true;
        nsd.resolveService(toResolve.poll(), new NsdManager.ResolveListener() {
            @Override public void onResolveFailed(NsdServiceInfo s, int e) { done(null, null); }
            @Override public void onServiceResolved(NsdServiceInfo s) {
                InetAddress a = s.getHost();
                done(a == null ? null : a.getHostAddress(), s.getServiceName());
            }
            private void done(final String ip, final String name) {
                main.post(new Runnable() { @Override public void run() {
                    resolving = false;
                    if (ip != null && listener != null) out.found("wifi", ip, name, 0);
                    resolveNext();
                } });
            }
        });
    }

    // ---- connection ----
    void connect(String h) {
        close();
        host = h.indexOf(':') >= 0 && h.indexOf('[') < 0 && h.indexOf('.') < 0 ? "[" + h + "]" : h;
        key = "";
        nonce = "";
        final int s = session;
        final String target = host;
        net.post(new Runnable() { @Override public void run() {
            try {
                final String info = request(target, "/info", null);     // only a name and a challenge
                if (!info.startsWith("v=")) throw new IOException("not a controller");
                post(s, new Runnable() { @Override public void run() {
                    int n = info.indexOf(";nonce=");
                    nonce = n < 0 ? "" : info.substring(n + 7);
                    out.text("info", info);
                    out.link("hello", "");
                } });
            } catch (Exception e) { failed(s, target); }
        } });
    }

    private void failed(int s, final String target) {
        post(s, new Runnable() { @Override public void run() {
            close();
            out.link("down", "No controller answered at " + target + ". Check that this phone is on the same network.");
        } });
    }

    /** k is HMAC(password, challenge) in hex, or empty for a sketch without passwords. */
    void login(String k) {
        if (up || host == null) return;
        key = k;
        final int s = session;
        final String target = host;
        net.post(new Runnable() { @Override public void run() {
            try {
                final String info = request(target, "/info", null);
                final String state = request(target, "/state", null);
                post(s, new Runnable() { @Override public void run() {
                    up = true; misses = 0;
                    out.text("info", info);
                    out.text("state", state);
                    out.link("up", "");
                    main.postDelayed(poll, 2500);
                } });
            } catch (Denied e) {
                post(s, new Runnable() { @Override public void run() { key = ""; out.link("denied", ""); } });
            } catch (Exception e) { failed(s, target); }
        } });
    }

    void close() { session++; up = false; main.removeCallbacks(poll); }

    void send(String cmd) { post("/set", cmd); }
    void readMap() {
        if (!up) return;
        final int s = session;
        final String target = host;
        net.post(new Runnable() { @Override public void run() {
            try {
                final String v = request(target, "/map", null);
                post(s, new Runnable() { @Override public void run() { out.text("map", v); } });
            } catch (Exception ignored) { }   // the page asks again
        } });
    }

    void sendData(String base64) { post("/data", base64); }

    private void post(final String path, final String body) {
        if (!up) { out.sent(false); return; }
        final int s = session;
        final String target = host;
        net.post(new Runnable() { @Override public void run() {
            boolean ok;
            try { request(target, path, body); ok = true; } catch (Exception e) { ok = false; }
            final boolean r = ok;
            post(s, new Runnable() { @Override public void run() { out.sent(r); } });
        } });
    }

    private final Runnable poll = new Runnable() { @Override public void run() {
        final int s = session;
        final String target = host;
        net.post(new Runnable() { @Override public void run() {
            String v = null;
            try { v = request(target, "/state", null); } catch (Exception ignored) { }
            final String state = v;
            post(s, new Runnable() { @Override public void run() {
                if (state != null) { misses = 0; out.text("state", state); }
                else if (++misses >= 3) { close(); out.link("down", "The Wi-Fi connection dropped."); return; }
                main.postDelayed(poll, 2500);
            } });
        } });
    } };

    private void post(final int s, final Runnable r) {
        main.post(new Runnable() { @Override public void run() { if (s == session) r.run(); } });
    }

    private String request(String host, String path, String body) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("http://" + host + path).openConnection();
        try {
            c.setConnectTimeout(3000);
            c.setReadTimeout(3000);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Connection", "close");
            byte[] b = body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8);
            if (!key.isEmpty()) {     // prove we know the password, with a counter so the request can't be replayed
                long n = ++counter;
                byte[] head = (n + "\n" + path + "\n").getBytes(StandardCharsets.UTF_8), all = new byte[head.length + b.length];
                System.arraycopy(head, 0, all, 0, head.length);
                System.arraycopy(b, 0, all, head.length, b.length);
                c.setRequestProperty("X-Auth", nonce + "." + n + "." + Proof.of(key, all));
            }
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "text/plain");
                c.setFixedLengthStreamingMode(b.length);
                c.getOutputStream().write(b);
            }
            if (c.getResponseCode() == 401) throw new Denied();
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            InputStream in = c.getInputStream();
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] buf = new byte[1024];
            int n;
            while ((n = in.read(buf)) > 0 && o.size() < 8192) o.write(buf, 0, n);
            return new String(o.toByteArray(), StandardCharsets.UTF_8);
        } finally { c.disconnect(); }
    }
}
