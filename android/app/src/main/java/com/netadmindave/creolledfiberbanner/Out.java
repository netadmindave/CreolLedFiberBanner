package com.netadmindave.creolledfiberbanner;

/** Where a link reports what happened. Always called on the main thread. */
interface Out {
    /** Raw text from the controller: "info", "state" or "nets". */
    void text(String what, String value);
    void link(String state, String message);
    void sent(boolean ok);
    void found(String kind, String id, String name, int rssi);
}
