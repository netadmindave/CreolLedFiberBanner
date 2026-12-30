package com.netadmindave.creolledfiberbanner;

import java.security.GeneralSecurityException;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** HMAC-SHA256, which shows the controller we know the password without sending it. */
final class Proof {
    static String of(String keyHex, byte[] message) {
        try {
            byte[] key = new byte[keyHex.length() / 2];
            for (int i = 0; i < key.length; i++) key[i] = (byte) Integer.parseInt(keyHex.substring(i * 2, i * 2 + 2), 16);
            Mac m = Mac.getInstance("HmacSHA256");
            m.init(new SecretKeySpec(key, "HmacSHA256"));
            StringBuilder s = new StringBuilder();
            for (byte b : m.doFinal(message)) { s.append(Character.forDigit((b >> 4) & 15, 16)); s.append(Character.forDigit(b & 15, 16)); }
            return s.toString();
        } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
    }
}
