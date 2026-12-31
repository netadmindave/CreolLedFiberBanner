package com.netadmindave.creolledfiberbanner;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.UUID;

/**
 * Talks to the controller over Bluetooth.
 *
 * HOW BLUETOOTH LOW ENERGY WORKS
 *   The ESP32 offers a SERVICE. Think of it as a wall of mailboxes. Each mailbox is called a CHARACTERISTIC
 *   and has its own address (a UUID). We can read some of them, and write to others.
 *   The ESP32 can also ring a bell when something in a mailbox changed: that is a NOTIFICATION.
 *   Bluetooth.h in the firmware is the other side of this file.
 *
 * WHY THERE IS A QUEUE
 *   Android can only do one read or write at a time. So we put every task in a line (a queue), and start the
 *   next one when the answer to the previous one has arrived.
 *
 * WHY EVERYTHING GOES THROUGH "mainThread"
 *   Android reports Bluetooth news on a thread of its own, which runs at the same time as the rest of the app.
 *   If two threads change the same variable at once, it can go wrong. So we pass all news to the main thread.
 */
@SuppressLint("MissingPermission")          // MainActivity checks the permission before it calls us
@SuppressWarnings("deprecation")            // we use some older functions, because they also work on older phones
final class BluetoothLink {

    // The addresses only differ in one digit. They must be the same as in Bluetooth.h.
    private static UUID makeAddress(int number) {
        return UUID.fromString("7a1e000" + number + "-5c3b-4f0e-9a52-6e656f706978");
    }
    private static final UUID SERVICE  = makeAddress(1);
    private static final UUID COMMANDS = makeAddress(2);             // we write commands here
    private static final UUID STATE    = makeAddress(3);             // the current settings
    private static final UUID INFO     = makeAddress(4);             // what the controller can do
    private static final UUID NETWORKS = makeAddress(5);             // Wi-Fi networks that it found
    private static final UUID DATA     = makeAddress(6);             // we write pieces of files here
    private static final UUID PAGE     = makeAddress(7);             // one page of a file

    // The switch that turns the bell on. This address is the same for every Bluetooth device in the world.
    private static final UUID BELL_SWITCH = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private final Context context;
    private final LinkListener listener;
    private final Handler mainThread = new Handler(Looper.getMainLooper());

    BluetoothLink(Context context, LinkListener listener) {
        this.context = context;
        this.listener = listener;
    }

    /** Returns null if this device has no Bluetooth. */
    private BluetoothAdapter getAdapter() {
        BluetoothManager manager = (BluetoothManager) context.getSystemService(Context.BLUETOOTH_SERVICE);
        return (manager == null) ? null : manager.getAdapter();
    }

    boolean isSwitchedOn() {
        BluetoothAdapter adapter = getAdapter();
        return adapter != null && adapter.isEnabled();
    }


    // ---------- Searching ----------

    private ScanCallback runningSearch = null;

    void startSearch() {
        stopSearch();
        if (!isSwitchedOn()) return;
        BluetoothLeScanner scanner = getAdapter().getBluetoothLeScanner();
        if (scanner == null) return;

        runningSearch = new ScanCallback() {
            @Override public void onScanResult(int type, ScanResult result) {
                BluetoothDevice found = result.getDevice();
                String name = null;
                if (result.getScanRecord() != null) name = result.getScanRecord().getDeviceName();
                if (name == null) name = found.getName();
                if (name == null) name = "";
                listener.onControllerFound("ble", found.getAddress(), name, result.getRssi());
            }
        };

        // Only show devices with our service. Otherwise we would see every headphone and watch in the room.
        ScanFilter onlyOurs = new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SERVICE)).build();
        ScanSettings fast = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        scanner.startScan(Collections.singletonList(onlyOurs), fast, runningSearch);
    }

    void stopSearch() {
        if (runningSearch == null) return;
        if (isSwitchedOn() && getAdapter().getBluetoothLeScanner() != null) {
            try {
                getAdapter().getBluetoothLeScanner().stopScan(runningSearch);
            } catch (IllegalStateException error) {
                // Bluetooth was switched off just now, so the search has stopped anyway
            }
        }
        runningSearch = null;
    }


    // ---------- Connecting ----------
    // The steps are: connect, ask for long messages, look up the mailboxes, turn on the bell, say hello, log in.

    private String address = null;                        // who we want to talk to, or null
    private int triesLeft = 0;                            // the first try often fails, so we try twice
    private BluetoothGatt connection = null;              // "GATT" is the official name for the mailbox system
    private BluetoothGattService service = null;
    private boolean lookingUpService = false;
    private boolean clearedOldLayout = false;
    private boolean saidHello = false;                    // we know the controller's name and challenge
    private boolean ready = false;                        // logged in

    void connect(String newAddress) {
        close();
        stopSearch();
        address = newAddress;
        triesLeft = 2;
        tryToConnect();
    }

    private void tryToConnect() {
        if (!isSwitchedOn()) {
            giveUp("Bluetooth is off.");
            return;
        }
        triesLeft--;
        lookingUpService = false;
        clearedOldLayout = false;
        BluetoothDevice controller = getAdapter().getRemoteDevice(address);
        connection = controller.connectGatt(context, false, new BluetoothNews(), BluetoothDevice.TRANSPORT_LE);
        mainThread.postDelayed(noAnswer, 12000);
    }

    // A Runnable is a piece of code that can be run later. This one runs if nothing happens for too long.
    private final Runnable noAnswer = new Runnable() {
        @Override public void run() {
            connectionFailed("The controller stopped answering.");
        }
    };

    private final Runnable tryAgain = new Runnable() {
        @Override public void run() {
            tryToConnect();
        }
    };

    private void connectionFailed(String message) {
        boolean shouldTryAgain = (!ready && triesLeft > 0 && address != null);
        cleanUp();
        if (shouldTryAgain) mainThread.postDelayed(tryAgain, 600);
        else giveUp(message);
    }

    private void giveUp(String message) {
        address = null;
        listener.onLinkChanged("down", message);
    }

    void close() {
        address = null;
        cleanUp();
    }

    private void cleanUp() {
        mainThread.removeCallbacks(noAnswer);
        mainThread.removeCallbacks(tryAgain);
        waitingTasks.clear();
        currentTask = null;
        service = null;
        ready = false;
        saidHello = false;
        if (connection != null) {
            connection.disconnect();
            connection.close();
            connection = null;
        }
    }

    /** key is the password mixed with the controller's challenge (see login.js). */
    void login(String key) {
        if (!saidHello || ready) return;
        String proof = PasswordProof.make(key, textToBytes("login"));
        addTask(new Task(COMMANDS, textToBytes("auth=" + proof)));
        addTask(new Task(INFO, null));                    // if the password was right, we can now read everything
        addTask(new Task(STATE, null));
    }


    // ---------- What the rest of the app can ask for ----------

    void send(String command) {
        sendBytes(COMMANDS, textToBytes(command));
    }

    void sendData(byte[] piece) {
        sendBytes(DATA, piece);
    }

    private void sendBytes(UUID mailbox, byte[] bytes) {
        if (ready) addTask(new Task(mailbox, bytes));
        else listener.onMessageSent(false);
    }

    void readNetworks() {
        if (ready) addTask(new Task(NETWORKS, null));
    }

    void readPage() {
        if (ready) addTask(new Task(PAGE, null));
    }

    private static byte[] textToBytes(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }


    // ---------- The queue ----------

    private static final class Task {
        final UUID mailbox;
        final byte[] bytesToWrite;                        // null means: read instead of write

        Task(UUID mailbox, byte[] bytesToWrite) {
            this.mailbox = mailbox;
            this.bytesToWrite = bytesToWrite;
        }

        boolean isRead() {
            return bytesToWrite == null;
        }
    }

    private final ArrayDeque<Task> waitingTasks = new ArrayDeque<Task>();
    private Task currentTask = null;

    private void addTask(Task task) {
        // If the same mailbox is already waiting to be read, reading it twice is of no use
        if (task.isRead()) {
            for (Task waiting : waitingTasks) {
                if (waiting.isRead() && waiting.mailbox.equals(task.mailbox)) return;
            }
        }
        waitingTasks.add(task);
        startNextTask();
    }

    private void startNextTask() {
        if (currentTask != null || service == null) return;          // still busy, or not connected
        currentTask = waitingTasks.poll();                           // takes the first one out of the line
        if (currentTask == null) return;                             // the line is empty

        mainThread.removeCallbacks(noAnswer);
        mainThread.postDelayed(noAnswer, 8000);

        boolean started = false;
        BluetoothGattCharacteristic mailbox = service.getCharacteristic(currentTask.mailbox);
        if (mailbox != null && currentTask.isRead()) {
            started = connection.readCharacteristic(mailbox);
        } else if (mailbox != null) {
            mailbox.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);        // "please confirm that you got it"
            mailbox.setValue(currentTask.bytesToWrite);
            started = connection.writeCharacteristic(mailbox);
        }
        if (!started) taskFinished(false, null);
    }

    private void taskFinished(boolean ok, byte[] answer) {
        Task task = currentTask;
        currentTask = null;
        mainThread.removeCallbacks(noAnswer);
        if (task == null) return;

        // Until we are logged in, every step has to work
        if (!ok && !ready) {
            connectionFailed("Couldn't log in to the controller.");
            return;
        }

        if (!task.isRead()) {
            if (ready) listener.onMessageSent(ok);
        } else if (ok && answer != null) {
            textArrived(task.mailbox, new String(answer, StandardCharsets.UTF_8));
        }
        startNextTask();
    }

    private void textArrived(UUID mailbox, String text) {
        if (mailbox.equals(INFO) && !saidHello) {
            // The first answer only has the controller's name and the challenge
            saidHello = true;
            listener.onTextArrived("info", text);
            listener.onLinkChanged("hello", "");
            return;
        }
        if (mailbox.equals(INFO) && !text.contains("max=")) {
            // We still do not get to see the list of what it can do, so the password was wrong
            waitingTasks.clear();
            listener.onLinkChanged("denied", "");
            return;
        }

        if (mailbox.equals(INFO)) listener.onTextArrived("info", text);
        if (mailbox.equals(NETWORKS)) listener.onTextArrived("nets", text);
        if (mailbox.equals(PAGE)) listener.onTextArrived("page", text);
        if (mailbox.equals(STATE)) {
            listener.onTextArrived("state", text);
            if (!ready) {
                ready = true;
                listener.onLinkChanged("up", "");
            }
        }
    }


    // ---------- Setting up the mailboxes ----------

    private void lookUpService() {
        if (lookingUpService) return;
        lookingUpService = true;
        if (!connection.discoverServices()) connectionFailed("Couldn't read from the controller.");
    }

    private void serviceFound() {
        service = connection.getService(SERVICE);
        boolean complete = (service != null && service.getCharacteristic(PAGE) != null
                            && service.getCharacteristic(STATE) != null);

        // Android remembers the mailboxes of a device. If the ESP32 got new firmware, they may have changed.
        // "refresh" makes Android look again. It is a hidden function, so we have to call it by its name.
        if (!complete && !clearedOldLayout) {
            clearedOldLayout = true;
            lookingUpService = false;
            service = null;
            try {
                connection.getClass().getMethod("refresh").invoke(connection);
            } catch (Exception error) {
                // This phone does not have it. Then we just look again.
            }
            final BluetoothGatt thisConnection = connection;
            mainThread.postDelayed(new Runnable() {
                @Override public void run() {
                    if (connection == thisConnection) lookUpService();
                }
            }, 400);
            return;
        }
        if (!complete) {
            connectionFailed("That device isn't running the CreolLedFiberBanner sketch.");
            return;
        }

        // Turn on the bell for STATE, so that we hear about it when a setting changes
        BluetoothGattCharacteristic state = service.getCharacteristic(STATE);
        connection.setCharacteristicNotification(state, true);
        BluetoothGattDescriptor bellSwitch = state.getDescriptor(BELL_SWITCH);
        boolean started = false;
        if (bellSwitch != null) {
            bellSwitch.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
            started = connection.writeDescriptor(bellSwitch);
        }
        if (!started) sayHello();                         // otherwise we do that when the bell is on
    }

    private void sayHello() {
        addTask(new Task(INFO, null));
    }


    // ---------- News from Android ----------
    // Android calls these methods. Each one passes the news on to the main thread.

    private final class BluetoothNews extends BluetoothGattCallback {

        // Runs the code on the main thread, unless this news is about an old connection that we already closed
        private void onMainThread(final BluetoothGatt source, final Runnable code) {
            mainThread.post(new Runnable() {
                @Override public void run() {
                    if (source == connection) code.run();
                }
            });
        }

        @Override public void onConnectionStateChange(BluetoothGatt source, final int status, final int newState) {
            onMainThread(source, new Runnable() {
                @Override public void run() {
                    boolean ok = (status == BluetoothGatt.GATT_SUCCESS);
                    if (ok && newState == BluetoothProfile.STATE_CONNECTED) {
                        connection.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH);
                        // Normally a message can only have 20 bytes. Ask for the maximum of 517.
                        boolean asked = connection.requestMtu(517);
                        if (!asked) lookUpService();
                    } else if (ready) {
                        connectionFailed("The Bluetooth connection dropped.");
                    } else {
                        connectionFailed("Couldn't connect. Move closer and try again.");
                    }
                }
            });
        }

        // "MTU" is the maximum length of a message
        @Override public void onMtuChanged(BluetoothGatt source, int mtu, int status) {
            onMainThread(source, new Runnable() {
                @Override public void run() { lookUpService(); }
            });
        }

        @Override public void onServicesDiscovered(BluetoothGatt source, int status) {
            onMainThread(source, new Runnable() {
                @Override public void run() { serviceFound(); }
            });
        }

        @Override public void onDescriptorWrite(BluetoothGatt source, BluetoothGattDescriptor descriptor, int status) {
            onMainThread(source, new Runnable() {
                @Override public void run() { sayHello(); }
            });
        }

        @Override public void onCharacteristicRead(BluetoothGatt source, BluetoothGattCharacteristic mailbox, int status) {
            final boolean ok = (status == BluetoothGatt.GATT_SUCCESS);
            // Make a copy now, because Android will reuse the original for the next message
            final byte[] answer = (mailbox.getValue() == null) ? null : mailbox.getValue().clone();
            onMainThread(source, new Runnable() {
                @Override public void run() { taskFinished(ok, answer); }
            });
        }

        @Override public void onCharacteristicWrite(BluetoothGatt source, BluetoothGattCharacteristic mailbox, int status) {
            final boolean ok = (status == BluetoothGatt.GATT_SUCCESS);
            onMainThread(source, new Runnable() {
                @Override public void run() { taskFinished(ok, null); }
            });
        }

        // The bell rang. A notification can be cut short, so we do not use its text but read the mailbox.
        @Override public void onCharacteristicChanged(BluetoothGatt source, BluetoothGattCharacteristic mailbox) {
            onMainThread(source, new Runnable() {
                @Override public void run() {
                    if (ready) addTask(new Task(STATE, null));
                }
            });
        }
    }
}
