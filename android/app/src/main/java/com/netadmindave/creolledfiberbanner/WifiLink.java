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
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;

/**
 * Talks to the controller over Wi-Fi.
 *
 * The ESP32 is a tiny web server, and we ask it for pages, just like a web browser does:
 *     GET  /info    what the controller can do
 *     GET  /state   the current settings
 *     GET  /map     a page of the pixel map
 *     POST /set     a command, such as "pat=4;spd=60"
 *     POST /data    a piece of a file
 * WebControl.h in the firmware is the other side of this file.
 *
 * WHY THERE ARE TWO THREADS
 *   Waiting for an answer can take seconds. If the main thread did that, the whole app would freeze. So all
 *   requests run on the "network thread", and the results go back to the main thread.
 */
@SuppressWarnings("deprecation")            // we use some older functions, because they also work on older phones
final class WifiLink {

    private static final int TIME_BETWEEN_CHECKS = 2500;             // milliseconds

    private final LinkListener listener;
    private final NsdManager serviceFinder;
    private final Handler mainThread = new Handler(Looper.getMainLooper());
    private final Handler networkThread;

    WifiLink(Context context, LinkListener listener) {
        this.listener = listener;
        serviceFinder = (NsdManager) context.getSystemService(Context.NSD_SERVICE);
        HandlerThread thread = new HandlerThread("network");
        thread.start();
        networkThread = new Handler(thread.getLooper());
    }


    // ---------- Searching ----------
    // Devices can announce on the network what they offer. This is called mDNS or "service discovery".
    // First we hear that a service exists. Then we have to ask for its address, one service at a time.

    private NsdManager.DiscoveryListener runningSearch = null;
    private final ArrayDeque<NsdServiceInfo> servicesWithoutAddress = new ArrayDeque<NsdServiceInfo>();
    private boolean askingForAddress = false;

    void startSearch() {
        stopSearch();
        if (serviceFinder == null) return;
        runningSearch = new NsdManager.DiscoveryListener() {
            @Override public void onServiceFound(final NsdServiceInfo service) {
                mainThread.post(new Runnable() {
                    @Override public void run() {
                        servicesWithoutAddress.add(service);
                        askForNextAddress();
                    }
                });
            }
            // Android wants these to exist, but we have nothing to do for them
            @Override public void onServiceLost(NsdServiceInfo service) { }
            @Override public void onDiscoveryStarted(String type) { }
            @Override public void onDiscoveryStopped(String type) { }
            @Override public void onStartDiscoveryFailed(String type, int error) { }
            @Override public void onStopDiscoveryFailed(String type, int error) { }
        };
        try {
            serviceFinder.discoverServices("_fiberbanner._tcp", NsdManager.PROTOCOL_DNS_SD, runningSearch);
        } catch (RuntimeException error) {
            runningSearch = null;                         // too many searches at once. You can still type the address.
        }
    }

    void stopSearch() {
        servicesWithoutAddress.clear();
        if (runningSearch == null) return;
        try {
            serviceFinder.stopServiceDiscovery(runningSearch);
        } catch (IllegalArgumentException error) {
            // it had already stopped
        }
        runningSearch = null;
    }

    private void askForNextAddress() {
        if (askingForAddress || servicesWithoutAddress.isEmpty()) return;
        askingForAddress = true;
        serviceFinder.resolveService(servicesWithoutAddress.poll(), new NsdManager.ResolveListener() {
            @Override public void onServiceResolved(NsdServiceInfo service) {
                if (service.getHost() == null) addressArrived(null, null);
                else addressArrived(service.getHost().getHostAddress(), service.getServiceName());
            }
            @Override public void onResolveFailed(NsdServiceInfo service, int error) {
                addressArrived(null, null);
            }
        });
    }

    private void addressArrived(final String address, final String name) {
        mainThread.post(new Runnable() {
            @Override public void run() {
                askingForAddress = false;
                if (address != null && runningSearch != null) listener.onControllerFound("wifi", address, name, 0);
                askForNextAddress();
            }
        });
    }


    // ---------- Asking the controller something ----------

    private String address = null;
    private boolean ready = false;                        // logged in

    // Every connection gets a new number. When an answer arrives, we can see if it belongs to an old
    // connection, and then we ignore it.
    private int connectionNumber = 0;

    // For the password. "volatile" means that both threads always see the newest value.
    private volatile String key = "";
    private volatile String challenge = "";
    private long requestCounter = 0;                      // only the network thread uses this one

    /** What to do with the answer. Runs on the main thread. */
    private interface AnswerHandler {
        void onAnswer(String text);                       // text is null if it failed
    }

    /** The controller did not accept our password. */
    private static final class WrongPassword extends IOException { }

    /** Sends a request on the network thread. body is null for GET. */
    private void ask(final String path, final String body, final AnswerHandler handler) {
        final String askedAddress = address;
        final int askedConnection = connectionNumber;
        networkThread.post(new Runnable() {
            @Override public void run() {
                String answer = null;
                boolean denied = false;
                try {
                    answer = request(askedAddress, path, body);
                } catch (WrongPassword error) {
                    denied = true;
                } catch (Exception error) {
                    // No answer. Then "answer" is still null.
                }
                final String finalAnswer = answer;
                final boolean finalDenied = denied;
                mainThread.post(new Runnable() {
                    @Override public void run() {
                        if (askedConnection != connectionNumber) return;       // an answer for an old connection
                        if (finalDenied && !ready) passwordRefused();
                        else handler.onAnswer(finalAnswer);
                    }
                });
            }
        });
    }

    /** Does the actual work, and waits for the answer. */
    private String request(String address, String path, String body) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL("http://" + address + path).openConnection();
        try {
            connection.setConnectTimeout(3000);           // milliseconds
            connection.setReadTimeout(3000);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Connection", "close");
            if (!key.isEmpty()) {
                connection.setRequestProperty("X-Auth", makeProof(path, body));
            }

            if (body != null) {                           // having something to send makes it a POST
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "text/plain");
                connection.setFixedLengthStreamingMode(bytes.length);
                connection.getOutputStream().write(bytes);
            }

            int code = connection.getResponseCode();      // 200 means OK, 401 means "you may not see this"
            if (code == 401) throw new WrongPassword();
            if (code != 200) throw new IOException("The controller answered with code " + code);

            InputStream input = connection.getInputStream();
            ByteArrayOutputStream answer = new ByteArrayOutputStream();
            byte[] piece = new byte[1024];
            int length = input.read(piece);
            while (length > 0 && answer.size() < 8192) {
                answer.write(piece, 0, length);
                length = input.read(piece);
            }
            return new String(answer.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            connection.disconnect();
        }
    }

    /**
     * Shows that this request comes from someone who knows the password.
     * The counter goes up every time. So if someone records a request and sends it again, it does not work.
     */
    private String makeProof(String path, String body) {
        requestCounter++;
        String message = requestCounter + "\n" + path + "\n";
        if (body != null) message += body;
        String proof = PasswordProof.make(key, message.getBytes(StandardCharsets.UTF_8));
        return challenge + "." + requestCounter + "." + proof;
    }


    // ---------- Connecting ----------

    void connect(String newAddress) {
        close();
        key = "";
        challenge = "";
        address = newAddress;
        // The newer, longer kind of address (IPv6, with colons) needs [ ] around it
        boolean isLongAddress = newAddress.contains(":") && !newAddress.contains("[") && !newAddress.contains(".");
        if (isLongAddress) address = "[" + newAddress + "]";

        ask("/info", null, new AnswerHandler() {
            @Override public void onAnswer(String info) {
                if (info == null || !info.startsWith("v=")) {
                    noController();
                    return;
                }
                int start = info.indexOf(";nonce=");      // "nonce" is the technical word for the challenge
                if (start >= 0) challenge = info.substring(start + 7);
                listener.onTextArrived("info", info);
                listener.onLinkChanged("hello", "");
            }
        });
    }

    /** newKey is the password mixed with the controller's challenge (see login.js). */
    void login(String newKey) {
        if (ready || address == null) return;
        key = newKey;
        ask("/info", null, new AnswerHandler() {
            @Override public void onAnswer(String info) {
                if (info == null) {
                    noController();
                    return;
                }
                listener.onTextArrived("info", info);
                readFirstState();
            }
        });
    }

    private void readFirstState() {
        ask("/state", null, new AnswerHandler() {
            @Override public void onAnswer(String state) {
                if (state == null) {
                    noController();
                    return;
                }
                ready = true;
                failedChecks = 0;
                listener.onTextArrived("state", state);
                listener.onLinkChanged("up", "");
                mainThread.postDelayed(checkState, TIME_BETWEEN_CHECKS);
            }
        });
    }

    private void passwordRefused() {
        key = "";
        listener.onLinkChanged("denied", "");
    }

    private void noController() {
        String failedAddress = address;
        close();
        listener.onLinkChanged("down", "No controller answered at " + failedAddress
                               + ". Check that this phone is on the same network.");
    }

    void close() {
        connectionNumber++;
        ready = false;
        mainThread.removeCallbacks(checkState);
    }


    // ---------- What the rest of the app can ask for ----------

    void send(String command) {
        post("/set", command);
    }

    void sendData(String base64) {
        post("/data", base64);
    }

    private void post(String path, String body) {
        if (!ready) {
            listener.onMessageSent(false);
            return;
        }
        ask(path, body, new AnswerHandler() {
            @Override public void onAnswer(String answer) {
                listener.onMessageSent(answer != null);
            }
        });
    }

    void readMap() {
        if (!ready) return;
        ask("/map", null, new AnswerHandler() {
            @Override public void onAnswer(String page) {
                if (page != null) listener.onTextArrived("map", page);         // if it failed, the page asks again
            }
        });
    }


    // ---------- Staying up to date ----------
    // Over Wi-Fi the controller cannot ring a bell, so we ask for the settings every few seconds.

    private int failedChecks = 0;

    private final Runnable checkState = new Runnable() {
        @Override public void run() {
            ask("/state", null, new AnswerHandler() {
                @Override public void onAnswer(String state) {
                    if (state != null) {
                        failedChecks = 0;
                        listener.onTextArrived("state", state);
                    } else {
                        failedChecks++;
                    }
                    if (failedChecks >= 3) {
                        close();
                        listener.onLinkChanged("down", "The Wi-Fi connection dropped.");
                    } else {
                        mainThread.postDelayed(checkState, TIME_BETWEEN_CHECKS);
                    }
                }
            });
        }
    };
}
