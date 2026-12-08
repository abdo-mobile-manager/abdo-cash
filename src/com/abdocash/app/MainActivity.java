package com.abdocash.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.provider.Settings;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {

    private static final int REQ_SMS = 11;
    private static final int REQ_NOTIF = 12;
    private static final int REQ_EXPORT = 21;
    private static final int REQ_IMPORT = 22;

    private WebView web;
    private Store store;
    private Lock lock;
    private String pendingExportJson;
    private String pendingExportName;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        store = new Store(this);
        lock = new Lock(this);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                android.util.Log.i("AbdoCashWeb", m.message() + " @" + m.lineNumber());
                return true;
            }
        });
        web.setBackgroundColor(0xFF0A1512);
        web.addJavascriptInterface(new Bridge(), "ABDO");
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");
    }

    private void cb(String name, Object payload) {
        final String js;
        String json = payload instanceof String ? (String) payload : String.valueOf(payload);
        if ("biometric".equals(name) || "export".equals(name) || "import".equals(name) || "smsperm".equals(name)) {
            js = "window.ABDO_CB && ABDO_CB('" + name + "', " + json + ");";
        } else {
            js = "window.ABDO_CB && ABDO_CB('" + name + "', " + json + ");";
        }
        runOnUiThread(() -> {
            if (web != null) web.evaluateJavascript(js, null);
        });
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.onHardwareBack ? window.onHardwareBack() : 'exit')", value -> {
            if (value == null || value.contains("exit")) {
                if (Build.VERSION.SDK_INT >= 21) finishAndRemoveTask();
                else finish();
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code == REQ_SMS) {
            boolean ok = true;
            for (int r : res) if (r != PackageManager.PERMISSION_GRANTED) ok = false;
            cb("smsperm", "{\"granted\":" + ok + "}");
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_EXPORT) {
            if (res == RESULT_OK && data != null && data.getData() != null && pendingExportJson != null) {
                try (OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                    out.write(pendingExportJson.getBytes(StandardCharsets.UTF_8));
                    out.flush();
                    cb("export", "{\"ok\":true,\"name\":" + JSONObject.quote(pendingExportName == null ? "" : pendingExportName) + "}");
                } catch (Exception e) {
                    cb("export", "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
                }
            } else {
                cb("export", "{\"ok\":false,\"cancelled\":true}");
            }
            pendingExportJson = null;
            pendingExportName = null;
        } else if (req == REQ_IMPORT) {
            if (res == RESULT_OK && data != null && data.getData() != null) {
                try (InputStream in = getContentResolver().openInputStream(data.getData())) {
                    java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                    String content = new String(bos.toByteArray(), StandardCharsets.UTF_8);
                    JSONObject o = new JSONObject();
                    o.put("ok", true);
                    o.put("content", content);
                    cb("import", o.toString());
                } catch (Exception e) {
                    cb("import", "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
                }
            } else {
                cb("import", "{\"ok\":false,\"cancelled\":true}");
            }
        }
    }

    public class Bridge {

        @JavascriptInterface
        public String load() {
            String s = store.read();
            return s == null ? "" : s;
        }

        @JavascriptInterface
        public boolean save(String json) {
            if (json == null || json.length() < 2) return false;
            return store.write(json);
        }

        @JavascriptInterface
        public String readSms(long sinceMs, int limit) {
            JSONArray arr = SmsReader.read(MainActivity.this, sinceMs, limit <= 0 ? 400 : limit);
            return arr.toString();
        }

        @JavascriptInterface
        public String pendingSms() {
            return SmsReceiver.readPending(MainActivity.this).toString();
        }

        @JavascriptInterface
        public boolean setPending(String json) {
            try {
                SmsReceiver.writePending(MainActivity.this, new JSONArray(json == null || json.length() < 2 ? "[]" : json));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean clearPending() {
            SmsReceiver.writePending(MainActivity.this, new JSONArray());
            return true;
        }

        @JavascriptInterface
        public boolean hasSmsPermission() {
            return checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
                    && checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public void requestSmsPermission() {
            runOnUiThread(() -> requestPermissions(new String[]{
                    Manifest.permission.READ_SMS, Manifest.permission.RECEIVE_SMS}, REQ_SMS));
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            if (Build.VERSION.SDK_INT >= 33) {
                runOnUiThread(() -> requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIF));
            }
        }

        @JavascriptInterface
        public boolean hasPin() {
            return lock.hasPin();
        }

        @JavascriptInterface
        public boolean setPin(String pin) {
            return lock.setPin(pin);
        }

        @JavascriptInterface
        public boolean checkPin(String pin) {
            return lock.checkPin(pin);
        }

        @JavascriptInterface
        public void clearPin() {
            lock.clearPin();
            lock.setBiometric(false);
        }

        @JavascriptInterface
        public boolean biometricAvailable() {
            if (Build.VERSION.SDK_INT < 28) return false;
            try {
                android.hardware.biometrics.BiometricManager bm = getSystemService(android.hardware.biometrics.BiometricManager.class);
                return bm != null && bm.canAuthenticate() == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean biometricEnabled() {
            return lock.biometricEnabled();
        }

        @JavascriptInterface
        public void setBiometric(boolean on) {
            lock.setBiometric(on);
        }

        @JavascriptInterface
        public void promptBiometric() {
            if (Build.VERSION.SDK_INT < 28) {
                cb("biometric", "{\"ok\":false,\"unavailable\":true}");
                return;
            }
            runOnUiThread(() -> {
                try {
                    BiometricPrompt bp = new BiometricPrompt.Builder(MainActivity.this)
                            .setTitle("فتح Abdo Cash")
                            .setSubtitle("استخدم البصمة")
                            .setNegativeButton("الرقم السري", getMainExecutor(), (d, w) -> cb("biometric", "{\"ok\":false}"))
                            .build();
                    bp.authenticate(new CancellationSignal(), getMainExecutor(),
                            new BiometricPrompt.AuthenticationCallback() {
                                @Override
                                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) {
                                    cb("biometric", "{\"ok\":true}");
                                }

                                @Override
                                public void onAuthenticationError(int code, CharSequence msg) {
                                    cb("biometric", "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(msg)) + "}");
                                }
                            });
                } catch (Exception e) {
                    cb("biometric", "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
                }
            });
        }

        @JavascriptInterface
        public void exportBackup(String json, String filename) {
            pendingExportJson = json;
            pendingExportName = filename;
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("application/json");
                i.putExtra(Intent.EXTRA_TITLE, filename);
                try {
                    startActivityForResult(i, REQ_EXPORT);
                } catch (ActivityNotFoundException e) {
                    cb("export", "{\"ok\":false,\"error\":\"no file picker\"}");
                }
            });
        }

        @JavascriptInterface
        public void importBackup() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    startActivityForResult(i, REQ_IMPORT);
                } catch (ActivityNotFoundException e) {
                    cb("import", "{\"ok\":false,\"error\":\"no file picker\"}");
                }
            });
        }

        @JavascriptInterface
        public void share(String text) {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_TEXT, text);
                startActivity(Intent.createChooser(i, "مشاركة"));
            });
        }

        @JavascriptInterface
        public void toast(String msg) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public void openAppSettings() {
            runOnUiThread(() -> {
                Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                i.setData(Uri.parse("package:" + getPackageName()));
                startActivity(i);
            });
        }

        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName
                        + " (" + getPackageManager().getPackageInfo(getPackageName(), 0).versionCode + ")";
            } catch (Exception e) {
                return "?";
            }
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 21) finishAndRemoveTask();
                else finish();
            });
        }
    }
}
