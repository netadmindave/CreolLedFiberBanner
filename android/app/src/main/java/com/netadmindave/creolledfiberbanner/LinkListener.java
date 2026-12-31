package com.netadmindave.creolledfiberbanner;

/**
 * What BluetoothLink and WifiLink report.
 *
 * An "interface" is a list of promises: MainActivity promises to have these four methods.
 * The links can then call them without knowing anything else about MainActivity.
 */
interface LinkListener {

    /** We noticed a controller nearby. kind is "ble" (Bluetooth) or "wifi". id is its address. */
    void onControllerFound(String kind, String id, String name, int signal);

    /**
     * The connection changed. state is one of:
     *   "hello"   connected, now the password is needed
     *   "denied"  the password was wrong
     *   "up"      logged in and ready
     *   "down"    no connection. The message says why.
     */
    void onLinkChanged(String state, String message);

    /** The controller sent a text. what is "info", "state", "nets" or "page". */
    void onTextArrived(String what, String text);

    /** The last message reached the controller, or it did not. */
    void onMessageSent(boolean ok);
}
