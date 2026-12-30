package com.netadmindave.creolledfiberbanner;

import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Downloads files from this project's GitHub releases, and nowhere else. */
final class Releases {
    static final String BASE = "https://github.com/netadmindave/CreolLedFiberBanner/releases/";
    private static final int MAX = 8 * 1024 * 1024;

    static boolean allowed(String path) { return path.matches("[A-Za-z0-9_-][A-Za-z0-9._/-]*") && !path.contains(".."); }

    /** The file as base64, or an empty string if it could not be fetched. */
    static String fetch(String path) {
        if (!allowed(path)) return "";
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(BASE + path).openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(20000);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            InputStream in = c.getInputStream();
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) { o.write(buf, 0, n); if (o.size() > MAX) throw new IOException("too big"); }
            return Base64.encodeToString(o.toByteArray(), Base64.NO_WRAP);
        } catch (IOException e) { return ""; }
        finally { if (c != null) c.disconnect(); }
    }
}
