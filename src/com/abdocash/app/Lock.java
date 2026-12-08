package com.abdocash.app;

import android.content.Context;
import android.content.SharedPreferences;
import java.security.SecureRandom;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/** PIN storage: PBKDF2-HMAC-SHA256, random salt, never the PIN itself. */
public class Lock {
    private static final int ITER = 60000;
    private final SharedPreferences prefs;

    public Lock(Context c) {
        prefs = c.getSharedPreferences("abdocash_lock", Context.MODE_PRIVATE);
    }

    public boolean hasPin() {
        return prefs.getString("pin", null) != null;
    }

    public boolean setPin(String pin) {
        try {
            byte[] salt = new byte[16];
            new SecureRandom().nextBytes(salt);
            String h = hash(pin, salt);
            prefs.edit().putString("pin", ITER + ":" + b64(salt) + ":" + h).apply();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public boolean checkPin(String pin) {
        String rec = prefs.getString("pin", null);
        if (rec == null) return true;
        try {
            String[] p = rec.split(":");
            int iter = Integer.parseInt(p[0]);
            byte[] salt = unb64(p[1]);
            String h = hash(pin, salt, iter);
            return h.equals(p[2]);
        } catch (Exception e) {
            return false;
        }
    }

    public void clearPin() {
        prefs.edit().remove("pin").apply();
    }

    public boolean biometricEnabled() {
        return prefs.getBoolean("biometric", false);
    }

    public void setBiometric(boolean on) {
        prefs.edit().putBoolean("biometric", on).apply();
    }

    private static String hash(String pin, byte[] salt) throws Exception {
        return hash(pin, salt, ITER);
    }

    private static String hash(String pin, byte[] salt, int iter) throws Exception {
        SecretKeyFactory f = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
        byte[] d = f.generateSecret(new PBEKeySpec(pin.toCharArray(), salt, iter, 256)).getEncoded();
        return b64(d);
    }

    static String b64(byte[] b) {
        return android.util.Base64.encodeToString(b, android.util.Base64.NO_WRAP);
    }

    static byte[] unb64(String s) {
        return android.util.Base64.decode(s, android.util.Base64.NO_WRAP);
    }
}
