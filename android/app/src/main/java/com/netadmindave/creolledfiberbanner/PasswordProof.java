package com.netadmindave.creolledfiberbanner;

import java.security.GeneralSecurityException;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Shows the controller that we know the password, without ever sending the password.
 *
 * We mix a message with a secret key. The result is called an HMAC: a fingerprint that only someone with the
 * same key can make. The controller makes it too and compares. See Password.h in the firmware for the whole idea.
 */
final class PasswordProof {

    /** key is written as hex text, for example "0fa3...". The answer is hex text too. */
    static String make(String keyAsHex, byte[] message) {
        try {
            Mac mixer = Mac.getInstance("HmacSHA256");
            mixer.init(new SecretKeySpec(hexToBytes(keyAsHex), "HmacSHA256"));
            return bytesToHex(mixer.doFinal(message));
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException(error);       // cannot happen: every Android phone has HmacSHA256
        }
    }

    // In hex, two characters make one byte: "ff" is 255
    private static byte[] hexToBytes(String hex) {
        byte[] bytes = new byte[hex.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            String twoCharacters = hex.substring(i * 2, i * 2 + 2);
            bytes[i] = (byte) Integer.parseInt(twoCharacters, 16);
        }
        return bytes;
    }

    private static String bytesToHex(byte[] bytes) {
        StringBuilder hex = new StringBuilder();
        for (byte value : bytes) {
            hex.append(String.format("%02x", value));
        }
        return hex.toString();
    }
}
