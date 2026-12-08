package com.abdocash.app;

import android.content.Context;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Atomic JSON storage in the app's private files dir, with one rolling backup copy. */
public class Store {
    private final File main;
    private final File bak;

    public Store(Context c) {
        main = new File(c.getFilesDir(), "abdocash.json");
        bak = new File(c.getFilesDir(), "abdocash.bak.json");
    }

    public synchronized String read() {
        String s = readFile(main);
        if (s == null) s = readFile(bak);
        return s;
    }

    public synchronized boolean write(String json) {
        try {
            String old = readFile(main);
            if (old != null && old.length() > 2) writeFile(bak, old);
            writeFile(main, json);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static String readFile(File f) {
        if (!f.exists()) return null;
        try (InputStream in = new FileInputStream(f)) {
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    private static void writeFile(File f, String s) throws Exception {
        File tmp = new File(f.getParentFile(), f.getName() + ".tmp");
        try (OutputStream out = new FileOutputStream(tmp)) {
            out.write(s.getBytes(StandardCharsets.UTF_8));
            out.flush();
            if (out instanceof FileOutputStream) ((FileOutputStream) out).getFD().sync();
        }
        if (f.exists() && !f.delete()) { /* fall through, rename may still work */ }
        if (!tmp.renameTo(f)) {
            try (OutputStream out = new FileOutputStream(f)) {
                out.write(s.getBytes(StandardCharsets.UTF_8));
            }
            tmp.delete();
        }
    }
}
