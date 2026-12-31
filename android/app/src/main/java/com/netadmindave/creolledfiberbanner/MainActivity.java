package com.netadmindave.creolledfiberbanner;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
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
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * The Android app.
 *
 * THE IDEA
 *   Everything you see is a web page, stored inside the app (the "assets" folder). This class shows that page in a
 *   WebView, which is a web browser without buttons. The Windows app shows the same page, so we only had to
 *   write it once.
 *
 *   A web page may not use Bluetooth or the network freely. This class does that for it:
 *     - The page calls functions of the phone. They are in FunctionsForPage, at the bottom.
 *     - The phone calls functions of the page, with callPage().
 *   device.js is the page's side of this bridge, and lists all functions.
 *
 * THE OTHER FILES
 *   BluetoothLink   talks to the controller over Bluetooth
 *   WifiLink        talks to the controller over Wi-Fi
 *   LinkListener    how those two report what happened
 *   PasswordProof   shows that we know the password
 *   GitHubFiles     downloads new versions
 */
public final class MainActivity extends Activity implements LinkListener {

    // The page needs an address. It has to start with https, because a WebView only allows the camera on secure
    // pages. Nothing is loaded from the internet: we answer every request with a file from the app.
    private static final String PAGE_HOST = "appassets.androidplatform.net";

    // When we ask Android something, we add a number. The answer has the same number.
    private static final int ASK_BLUETOOTH_PERMISSION = 1;
    private static final int ASK_BLUETOOTH_ON = 2;
    private static final int ASK_CAMERA_PERMISSION = 3;
    private static final int ASK_FOR_FILE = 4;
    private static final int ASK_WHERE_TO_SAVE = 5;

    private WebView page;
    private boolean pageLoaded = false;
    private BluetoothLink bluetooth;
    private WifiLink wifi;
    private boolean usingWifi = false;                    // which of the two are we connected with?


    // ---------- Starting and stopping ----------

    @SuppressLint("SetJavaScriptEnabled")                 // it is our own page, so it may run programs
    @Override protected void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        bluetooth = new BluetoothLink(getApplicationContext(), this);
        wifi = new WifiLink(getApplicationContext(), this);

        page = new WebView(this);
        page.setBackgroundColor(0xFF15171B);              // the same dark gray as the page, so it does not flash
        page.getSettings().setJavaScriptEnabled(true);
        page.getSettings().setDomStorageEnabled(true);    // lets the page remember things
        page.getSettings().setTextZoom(100);
        page.addJavascriptInterface(new FunctionsForPage(), "Native");
        page.setWebViewClient(new PageLoader());
        page.setWebChromeClient(new PageHelper());
        setContentView(page);
        page.loadUrl("https://" + PAGE_HOST + "/index.html");
    }

    @Override protected void onStart() {
        super.onStart();
        callPage("appOpened");
    }

    // The app is no longer visible. Disconnect, so that another phone can connect.
    @Override protected void onStop() {
        super.onStop();
        if (choosingFile) return;                      // you will be right back
        stopEverything();
        callPage("appClosed");
    }

    @Override protected void onDestroy() {
        stopEverything();
        page.destroy();
        super.onDestroy();
    }

    private void stopEverything() {
        stopSearch();
        disconnect();
    }

    private void disconnect() {
        if (hasBluetoothPermission()) bluetooth.close();
        wifi.close();
    }

    // The page decides what "back" means. If there is nothing left to close, it answers false.
    @Override public void onBackPressed() {
        page.evaluateJavascript("backPressed()", new ValueCallback<String>() {
            @Override public void onReceiveValue(String answer) {
                if (!"true".equals(answer)) finish();
            }
        });
    }


    // ---------- Loading the page from the app's own files ----------

    private final class PageLoader extends WebViewClient {

        @Override public void onPageFinished(WebView view, String address) {
            if (pageLoaded) return;
            pageLoaded = true;
            callPage("appOpened");
        }

        // The page may not go to another address
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }

        // The page asks for a file. We answer it ourselves, so nothing ever comes from the internet.
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri address = request.getUrl();
            boolean madeByPage = "blob".equals(address.getScheme()) || "data".equals(address.getScheme());
            if (madeByPage) return null;                  // null means: handle it as usual

            String fileName = address.getLastPathSegment();
            if (PAGE_HOST.equals(address.getHost()) && fileName != null) {
                try {
                    return new WebResourceResponse(typeOf(fileName), "utf-8", getAssets().open(fileName));
                } catch (IOException error) {
                    // There is no such file, so continue below
                }
            }
            ByteArrayInputStream nothing = new ByteArrayInputStream(new byte[0]);
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, nothing);
        }

        private String typeOf(String fileName) {
            if (fileName.endsWith(".html")) return "text/html";
            if (fileName.endsWith(".css")) return "text/css";
            if (fileName.endsWith(".js")) return "text/javascript";
            return "text/plain";
        }
    }


    // ---------- The camera, and choosing a file ----------

    private PermissionRequest cameraRequest = null;       // the page waits for our answer
    private ValueCallback<Uri[]> fileRequest = null;   // the page waits for a file
    private boolean choosingFile = false;

    private final class PageHelper extends WebChromeClient {

        // The page wants to use something. We only allow the camera.
        @Override public void onPermissionRequest(PermissionRequest request) {
            String[] wanted = request.getResources();
            boolean onlyCamera = (wanted.length == 1 && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(wanted[0]));
            if (!onlyCamera || !PAGE_HOST.equals(request.getOrigin().getHost())) {
                request.deny();
            } else if (hasPermission(Manifest.permission.CAMERA)) {
                request.grant(wanted);
            } else {
                cameraRequest = request;                  // first ask you, and answer the page later
                requestPermissions(new String[] { Manifest.permission.CAMERA }, ASK_CAMERA_PERMISSION);
            }
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            cameraRequest = null;
        }

        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            answerFileRequest(null);                   // in case an older request is still open
            fileRequest = callback;
            Intent chooseFile = new Intent(Intent.ACTION_GET_CONTENT);
            chooseFile.addCategory(Intent.CATEGORY_OPENABLE);
            // The page says what it wants: a picture or a backup. Many phones do not recognize a backup,
            // so for that we show all files.
            String[] types = params.getAcceptTypes();
            boolean wantsPicture = (types.length > 0 && types[0].startsWith("image/"));
            chooseFile.setType(wantsPicture ? "image/*" : "*/*");
            try {
                choosingFile = true;
                startActivityForResult(chooseFile, ASK_FOR_FILE);
                return true;
            } catch (RuntimeException error) {            // this phone has no app to choose files
                choosingFile = false;
                fileRequest = null;
                return false;
            }
        }
    }

    private void answerFileRequest(Uri file) {
        if (fileRequest == null) return;
        Uri[] answer = (file == null) ? null : new Uri[] { file };
        fileRequest.onReceiveValue(answer);
        fileRequest = null;
    }

    private void answerCameraRequest() {
        if (cameraRequest == null) return;
        if (hasPermission(Manifest.permission.CAMERA)) cameraRequest.grant(cameraRequest.getResources());
        else cameraRequest.deny();
        cameraRequest = null;
    }


    // ---------- Saving a file ----------
    // Android asks you where to save it. Until you have chosen, we keep the text here.

    private String textToSave = "";

    private void askWhereToSave(String name, String text) {
        textToSave = text;
        Intent chooseFolder = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        chooseFolder.addCategory(Intent.CATEGORY_OPENABLE);
        chooseFolder.setType("application/json");
        chooseFolder.putExtra(Intent.EXTRA_TITLE, name);
        try {
            choosingFile = true;
            startActivityForResult(chooseFolder, ASK_WHERE_TO_SAVE);
        } catch (RuntimeException error) {
            choosingFile = false;
            callPage("showToast", "This device has no app to save files.");
        }
    }

    private void writeFile(Uri destination) {
        try {
            OutputStream output = getContentResolver().openOutputStream(destination);
            output.write(textToSave.getBytes(StandardCharsets.UTF_8));
            output.close();
            callPage("showToast", "Saved.");
        } catch (IOException error) {
            callPage("showToast", "The file couldn't be saved.");
        }
        textToSave = "";
    }


    // ---------- Permission to use Bluetooth ----------

    private boolean hasPermission(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    // Before Android 12 (number 31), you needed the location permission to search for Bluetooth devices
    private static String[] bluetoothPermissions() {
        if (Build.VERSION.SDK_INT >= 31) {
            return new String[] { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT };
        }
        return new String[] { Manifest.permission.ACCESS_FINE_LOCATION };
    }

    private boolean hasBluetoothPermission() {
        for (String permission : bluetoothPermissions()) {
            if (!hasPermission(permission)) return false;
        }
        return true;
    }


    // ---------- Searching for controllers ----------

    private boolean searching = false;
    private boolean askedToTurnOn = false;                // only ask this once, or it gets annoying

    private void startSearch() {
        searching = true;
        wifi.startSearch();
        if (hasBluetoothPermission()) searchWithBluetooth();
        else requestPermissions(bluetoothPermissions(), ASK_BLUETOOTH_PERMISSION);
    }

    private void searchWithBluetooth() {
        if (!hasBluetoothPermission()) {
            callPage("bluetoothProblem", "Allow Nearby devices (Location on older phones) for this app in Android settings to use Bluetooth.");
            return;
        }
        if (!bluetooth.isSwitchedOn()) {
            callPage("bluetoothProblem", "Bluetooth is off. Turn it on to find controllers that are not on Wi-Fi yet.");
            askToTurnOnBluetooth();
            return;
        }
        callPage("bluetoothProblem", "");
        bluetooth.startSearch();
    }

    private void askToTurnOnBluetooth() {
        if (askedToTurnOn) return;
        askedToTurnOn = true;
        try {
            startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), ASK_BLUETOOTH_ON);
        } catch (RuntimeException error) {
            // this device has no Bluetooth
        }
    }

    private void stopSearch() {
        searching = false;
        if (hasBluetoothPermission()) bluetooth.stopSearch();
        wifi.stopSearch();
    }


    // ---------- Android's answers ----------

    @Override public void onRequestPermissionsResult(int question, String[] permissions, int[] results) {
        if (question == ASK_CAMERA_PERMISSION) answerCameraRequest();
        if (question == ASK_BLUETOOTH_PERMISSION && searching) searchWithBluetooth();
    }

    @Override protected void onActivityResult(int question, int result, Intent data) {
        boolean ok = (result == RESULT_OK);
        if (question == ASK_BLUETOOTH_ON && ok && searching) searchWithBluetooth();
        if (question == ASK_FOR_FILE) {
            choosingFile = false;
            answerFileRequest(ok && data != null ? data.getData() : null);
        }
        if (question == ASK_WHERE_TO_SAVE) {
            choosingFile = false;
            if (ok && data != null) writeFile(data.getData());
        }
    }


    // ---------- From the phone to the page ----------

    /**
     * Calls a JavaScript function in the page.
     * For example, callPage("linkChanged", "up", "") runs: linkChanged("up", "")
     */
    private void callPage(final String function, final Object... values) {
        runOnUiThread(new Runnable() {                    // a WebView may only be used on the main thread
            @Override public void run() {
                if (!pageLoaded) return;
                StringBuilder code = new StringBuilder(function + "(");
                for (int i = 0; i < values.length; i++) {
                    if (i > 0) code.append(", ");
                    // Texts need quotes around them. JSONObject.quote also takes care of quotes INSIDE the text.
                    // Without that, a controller with a strange name could run its own code in our page.
                    if (values[i] instanceof String) code.append(JSONObject.quote((String) values[i]));
                    else code.append(values[i]);
                }
                code.append(")");
                page.evaluateJavascript(code.toString(), null);
            }
        });
    }

    @Override public void onControllerFound(String kind, String id, String name, int signal) {
        callPage("controllerFound", kind, id, name, signal);
    }

    @Override public void onLinkChanged(String state, String message) {
        callPage("linkChanged", state, message);
    }

    @Override public void onTextArrived(String what, String text) {
        callPage("textArrived", what, text);
    }

    @Override public void onMessageSent(boolean ok) {
        callPage("messageSent", ok);
    }


    // ---------- From the page to the phone ----------

    /**
     * The page can call these functions, for example Native.send("play=2").
     *
     * It calls them on a thread of its own. That is why almost every one of them does its work inside
     * runOnUiThread: this passes the work on to the main thread.
     */
    private final class FunctionsForPage {

        @JavascriptInterface public int appBuild() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            } catch (PackageManager.NameNotFoundException error) {
                return 0;
            }
        }

        @JavascriptInterface public void startScan() {
            runOnUiThread(new Runnable() {
                @Override public void run() { startSearch(); }
            });
        }

        @JavascriptInterface public void stopScan() {
            runOnUiThread(new Runnable() {
                @Override public void run() { stopSearch(); }
            });
        }

        @JavascriptInterface public void connect(final String kind, final String id) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    stopEverything();
                    usingWifi = "wifi".equals(kind);
                    if (usingWifi) wifi.connect(id);
                    else if (hasBluetoothPermission()) bluetooth.connect(id);
                    else onLinkChanged("down", "Bluetooth permission is missing.");
                }
            });
        }

        @JavascriptInterface public void login(final String key) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (usingWifi) wifi.login(key);
                    else bluetooth.login(key);
                }
            });
        }

        @JavascriptInterface public void disconnect() {
            runOnUiThread(new Runnable() {
                @Override public void run() { MainActivity.this.disconnect(); }
            });
        }

        @JavascriptInterface public void send(final String command) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (usingWifi) wifi.send(command);
                    else bluetooth.send(command);
                }
            });
        }

        @JavascriptInterface public void sendData(final String base64) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (usingWifi) wifi.sendData(base64);
                    else bluetooth.sendData(Base64.decode(base64, Base64.DEFAULT));
                }
            });
        }

        @JavascriptInterface public void readPage() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (usingWifi) wifi.readPage();
                    else bluetooth.readPage();
                }
            });
        }

        // Only needed over Bluetooth: if you are connected over Wi-Fi, you already have a network
        @JavascriptInterface public void readNets() {
            runOnUiThread(new Runnable() {
                @Override public void run() { bluetooth.readNetworks(); }
            });
        }

        // While mapping, the screen must stay on
        @JavascriptInterface public void keepAwake(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        // Downloads a file. That takes a while, so it gets its own thread. "number" tells the page which file it is.
        @JavascriptInterface public void fetch(final int number, final String path) {
            new Thread(new Runnable() {
                @Override public void run() {
                    String base64 = GitHubFiles.download(path);
                    callPage("downloadFinished", number, base64);
                }
            }).start();
        }

        // Saves a text as a file, in a place that you choose
        @JavascriptInterface public void saveFile(final String name, final String text) {
            runOnUiThread(new Runnable() {
                @Override public void run() { askWhereToSave(name, text); }
            });
        }

        // Opens a download in the web browser, which then offers to install it
        @JavascriptInterface public void openRelease(final String path) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (!GitHubFiles.isAllowed(path)) return;
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(GitHubFiles.RELEASES + path)));
                    } catch (RuntimeException error) {
                        callPage("showToast", "No browser was found to open the download.");
                    }
                }
            });
        }
    }
}
