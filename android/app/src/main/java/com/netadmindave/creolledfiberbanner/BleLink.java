package com.netadmindave.creolledfiberbanner;

import android.annotation.SuppressLint;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.UUID;

/** Bluetooth LE side: scanning, connecting, and one-at-a-time reads and writes. */
@SuppressLint("MissingPermission")
@SuppressWarnings("deprecation")
final class BleLink {
    private static UUID id(int n) { return UUID.fromString("7a1e000" + n + "-5c3b-4f0e-9a52-6e656f706978"); }
    private static final UUID SVC = id(1), CMD = id(2), STATE = id(3), INFO = id(4), NETS = id(5), DATA = id(6), MAP = id(7);
    private static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private static final class Op {
        final UUID ch; final byte[] data;   // data == null means read
        Op(UUID ch, byte[] data) { this.ch = ch; this.data = data; }
    }

    private final Context ctx;
    private final Out out;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayDeque<Op> queue = new ArrayDeque<Op>();
    private Op current;
    private BluetoothGatt gatt;
    private BluetoothGattService svc;
    private boolean up, greeted, discovering, refreshed;
    private String address;
    private int triesLeft;
    private ScanCallback scan;

    BleLink(Context ctx, Out out) { this.ctx = ctx; this.out = out; }

    private BluetoothAdapter adapter() {
        BluetoothManager m = (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    boolean enabled() { BluetoothAdapter a = adapter(); return a != null && a.isEnabled(); }

    void startScan() {
        stopScan();
        BluetoothAdapter a = adapter();
        BluetoothLeScanner s = a == null ? null : a.getBluetoothLeScanner();
        if (s == null) return;
        scan = new ScanCallback() {
            @Override public void onScanResult(int type, final ScanResult r) {
                ScanRecord rec = r.getScanRecord();
                String n = rec == null ? null : rec.getDeviceName();
                if (n == null) n = r.getDevice().getName();
                out.found("ble", r.getDevice().getAddress(), n == null ? "" : n, r.getRssi());
            }
        };
        ScanFilter f = new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SVC)).build();
        ScanSettings st = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        s.startScan(Collections.singletonList(f), st, scan);
    }

    void stopScan() {
        if (scan == null) return;
        ScanCallback c = scan;
        scan = null;
        BluetoothAdapter a = adapter();
        if (a == null || !a.isEnabled() || a.getBluetoothLeScanner() == null) return;
        try { a.getBluetoothLeScanner().stopScan(c); } catch (IllegalStateException ignored) { }
    }

    void connect(String addr) {
        close();
        stopScan();
        address = addr;
        triesLeft = 2;
        open();
    }

    private void open() {
        BluetoothAdapter a = adapter();
        if (a == null || !a.isEnabled()) { fail("Bluetooth is off."); return; }
        triesLeft--;
        discovering = false;
        refreshed = false;
        gatt = a.getRemoteDevice(address).connectGatt(ctx, false, new Cb(), BluetoothDevice.TRANSPORT_LE);
        main.postDelayed(watchdog, 12000);
    }

    private final Runnable watchdog = new Runnable() {
        @Override public void run() { lost("The controller stopped answering."); }
    };

    /** The connection failed or dropped. Retry while still connecting, because first attempts often fail. */
    private void lost(String msg) {
        boolean retry = !up && triesLeft > 0 && address != null;
        shut();
        if (retry) main.postDelayed(reopen, 600);
        else fail(msg);
    }

    private final Runnable reopen = new Runnable() { @Override public void run() { open(); } };

    private void fail(String msg) { address = null; out.link("down", msg); }

    private void shut() {
        main.removeCallbacks(watchdog);
        main.removeCallbacks(reopen);
        queue.clear();
        current = null;
        svc = null;
        up = false;
        greeted = false;
        if (gatt != null) { gatt.disconnect(); gatt.close(); gatt = null; }
    }

    void close() { address = null; shut(); }

    void send(String cmd) {
        if (!up) { out.sent(false); return; }
        push(new Op(CMD, cmd.getBytes(StandardCharsets.UTF_8)));
    }

    void sendData(byte[] chunk) {
        if (!up) { out.sent(false); return; }
        push(new Op(DATA, chunk));
    }

    void readNets() { if (up) push(new Op(NETS, null)); }

    /** key is HMAC(password, challenge) in hex, or empty for a sketch without passwords. */
    void login(String key) {
        if (!greeted || up) return;
        if (!key.isEmpty()) {
            String proof = Proof.of(key, "login".getBytes(StandardCharsets.UTF_8));
            queue.add(new Op(CMD, ("auth=" + proof).getBytes(StandardCharsets.UTF_8)));
        }
        queue.add(new Op(INFO, null));
        queue.add(new Op(STATE, null));
        next();
    }

    void readMap() { if (up) push(new Op(MAP, null)); }

    private void push(Op op) {
        if (op.data == null) for (Op q : queue) if (q.data == null && q.ch.equals(op.ch)) return;
        queue.add(op);
        next();
    }

    private void next() {
        if (current != null || gatt == null || svc == null) return;
        current = queue.poll();
        if (current == null) return;
        main.removeCallbacks(watchdog);
        main.postDelayed(watchdog, 8000);
        BluetoothGattCharacteristic c = svc.getCharacteristic(current.ch);
        boolean ok = false;
        if (c != null) {
            if (current.data == null) ok = gatt.readCharacteristic(c);
            else {
                c.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
                c.setValue(current.data);
                ok = gatt.writeCharacteristic(c);
            }
        }
        if (!ok) finished(false, null);
    }

    private void finished(boolean ok, byte[] value) {
        Op op = current;
        current = null;
        main.removeCallbacks(watchdog);
        if (op == null) return;
        if (op.data != null) {
            if (up) out.sent(ok);
            else if (!ok) { lost("Couldn't log in to the controller."); return; }
        } else if (ok && value != null) {
            String s = new String(value, StandardCharsets.UTF_8);
            if (!up && op.ch.equals(INFO)) {
                if (!greeted) { greeted = true; out.text("info", s); out.link("hello", ""); next(); return; }
                if (!s.contains("pats=")) { queue.clear(); out.link("denied", ""); return; }
            }
            out.text(op.ch.equals(INFO) ? "info" : op.ch.equals(NETS) ? "nets" : op.ch.equals(MAP) ? "map" : "state", s);
            if (!up && op.ch.equals(STATE)) { up = true; out.link("up", ""); }
        } else if (!up) { lost("Couldn't read from the controller."); return; }
        next();
    }

    private final class Cb extends BluetoothGattCallback {
        private void post(final BluetoothGatt g, final Runnable r) {
            main.post(new Runnable() { @Override public void run() { if (g == gatt) r.run(); } });
        }

        private void discover(BluetoothGatt g) {
            if (discovering) return;
            discovering = true;
            if (!g.discoverServices()) lost("Couldn't read from the controller.");
        }

        @Override public void onConnectionStateChange(final BluetoothGatt g, final int status, final int st) {
            post(g, new Runnable() { @Override public void run() {
                if (st == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                    g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH);
                    if (!g.requestMtu(517)) discover(g);
                } else if (st == BluetoothProfile.STATE_DISCONNECTED || status != BluetoothGatt.GATT_SUCCESS) {
                    lost(up ? "The Bluetooth connection dropped." : "Couldn't connect. Move closer and try again.");
                }
            } });
        }

        @Override public void onMtuChanged(final BluetoothGatt g, int mtu, int status) {
            post(g, new Runnable() { @Override public void run() { discover(g); } });
        }

        @Override public void onServicesDiscovered(final BluetoothGatt g, final int status) {
            post(g, new Runnable() { @Override public void run() {
                BluetoothGattService s = g.getService(SVC);
                BluetoothGattCharacteristic c = s == null ? null : s.getCharacteristic(STATE);
                BluetoothGattDescriptor d = c == null ? null : c.getDescriptor(CCCD);
                if ((d == null || s.getCharacteristic(MAP) == null) && !refreshed) {
                    // Android remembers the old sketch's Bluetooth layout after an update; make it look again.
                    refreshed = true;
                    discovering = false;
                    try { g.getClass().getMethod("refresh").invoke(g); } catch (Exception ignored) { }
                    main.postDelayed(new Runnable() { @Override public void run() { if (g == gatt) discover(g); } }, 400);
                    return;
                }
                if (d == null) { lost("That device isn't running the CreolLedFiberBanner sketch."); return; }
                svc = s;
                g.setCharacteristicNotification(c, true);
                d.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                if (!g.writeDescriptor(d)) ready();
            } });
        }

        private void ready() {
            queue.add(new Op(INFO, null));   // before logging in this holds only a name and a challenge
            next();
        }

        @Override public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) {
            post(g, new Runnable() { @Override public void run() { ready(); } });
        }

        @Override public void onCharacteristicRead(BluetoothGatt g, BluetoothGattCharacteristic c, final int status) {
            final byte[] v = c.getValue() == null ? null : c.getValue().clone();
            post(g, new Runnable() { @Override public void run() { finished(status == BluetoothGatt.GATT_SUCCESS, v); } });
        }

        @Override public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, final int status) {
            post(g, new Runnable() { @Override public void run() { finished(status == BluetoothGatt.GATT_SUCCESS, null); } });
        }

        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) {
            // The notification may be cut short, so it only signals that a full read is due.
            post(g, new Runnable() { @Override public void run() { if (up) push(new Op(STATE, null)); } });
        }
    }
}
