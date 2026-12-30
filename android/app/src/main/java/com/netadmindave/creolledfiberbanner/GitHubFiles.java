package com.netadmindave.creolledfiberbanner;

import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Downloads new versions from this project's page on GitHub, and from nowhere else. */
final class GitHubFiles {

    static final String RELEASES = "https://github.com/netadmindave/CreolLedFiberBanner/releases/";
    private static final int LARGEST_FILE = 8 * 1024 * 1024;         // 8 MB. The firmware is about 2 MB.

    /** Only plain file names. ".." could be used to leave our own page, so that is not allowed. */
    static boolean isAllowed(String path) {
        return path.matches("[A-Za-z0-9_-][A-Za-z0-9._/-]*") && !path.contains("..");
    }

    /**
     * Returns the file as base64, which is a way to write any file as plain text.
     * Returns an empty text if it did not work. This takes a while, so never call it on the main thread.
     */
    static String download(String path) {
        if (!isAllowed(path)) return "";
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(RELEASES + path).openConnection();
            connection.setConnectTimeout(10000);                     // milliseconds
            connection.setReadTimeout(20000);
            connection.setUseCaches(false);
            if (connection.getResponseCode() != 200) return "";      // 200 means OK

            // Read it piece by piece until there is nothing left
            InputStream input = connection.getInputStream();
            ByteArrayOutputStream file = new ByteArrayOutputStream();
            byte[] piece = new byte[16384];
            int length = input.read(piece);
            while (length > 0) {
                file.write(piece, 0, length);
                if (file.size() > LARGEST_FILE) return "";
                length = input.read(piece);
            }
            return Base64.encodeToString(file.toByteArray(), Base64.NO_WRAP);
        } catch (IOException error) {
            return "";
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
