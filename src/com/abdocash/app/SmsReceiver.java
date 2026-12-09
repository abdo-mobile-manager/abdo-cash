package com.abdocash.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Telephony;
import android.telephony.SmsMessage;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Catches incoming wallet SMS and queues the parsed result for the app to show. */
public class SmsReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context ctx, Intent intent) {
        try {
            if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
            SmsMessage[] msgs = Telephony.Sms.Intents.getMessagesFromIntent(intent);
            if (msgs == null || msgs.length == 0) return;
            StringBuilder sb = new StringBuilder();
            String address = null;
            long date = System.currentTimeMillis();
            for (SmsMessage m : msgs) {
                if (m == null) continue;
                if (address == null) address = m.getOriginatingAddress();
                sb.append(m.getMessageBody() == null ? "" : m.getMessageBody());
                date = m.getTimestampMillis();
            }
            String body = sb.toString();
            JSONObject p = SmsParser.parse(address, body);
            if (!p.optBoolean("wallet", false)) return;
            String conf = p.optString("confidence", "low");
            if ("low".equals(conf)) return;

            JSONObject item = new JSONObject();
            item.put("id", "sms-rx-" + date + "-" + Math.abs(body.hashCode()));
            item.put("address", address == null ? "" : address);
            item.put("body", body);
            item.put("date", date);
            item.put("key", SmsParser.key(address, body, date));
            item.put("parsed", p);
            appendPending(ctx, item);
            notify(ctx, p);
        } catch (Exception e) {
            // never crash on an SMS
        }
    }

    static File pendingFile(Context c) {
        return new File(c.getFilesDir(), "sms_pending.json");
    }

    static synchronized void appendPending(Context c, JSONObject item) {
        try {
            JSONArray arr = readPending(c);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject old = arr.optJSONObject(i);
                if (old == null) continue;
                if (item.optString("id").equals(old.optString("id"))) return;
                if (item.optString("key").length() > 0 && item.optString("key").equals(old.optString("key"))) return;
            }
            arr.put(item);
            while (arr.length() > 300) arr.remove(0);
            File f = pendingFile(c);
            try (OutputStream out = new FileOutputStream(f)) {
                out.write(arr.toString().getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) { }
    }

    static JSONArray readPending(Context c) {
        JSONArray arr = new JSONArray();
        File f = pendingFile(c);
        if (!f.exists()) return arr;
        try (InputStream in = new FileInputStream(f)) {
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            String s = new String(bos.toByteArray(), StandardCharsets.UTF_8);
            if (s.trim().length() > 1) arr = new JSONArray(s);
        } catch (Exception ignored) { }
        return arr;
    }

    static void writePending(Context c, JSONArray arr) {
        try (OutputStream out = new FileOutputStream(pendingFile(c))) {
            out.write(arr.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) { }
    }

    private void notify(Context ctx, JSONObject p) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel ch = new NotificationChannel("wallet_sms", "رسايل المحافظ", NotificationManager.IMPORTANCE_DEFAULT);
                nm.createNotificationChannel(ch);
            }
            Intent open = new Intent(ctx, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, flags);
            String amt = p.isNull("amount") ? "" : String.valueOf(p.optDouble("amount"));
            String title = "رسالة محفظة جديدة";
            String text = ("in".equals(p.optString("direction")) ? "داخل: " : "خارج: ") + amt + " جنيه";
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(ctx, "wallet_sms") : new Notification.Builder(ctx);
            b.setSmallIcon(android.R.drawable.stat_notify_chat)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setContentIntent(pi)
                    .setAutoCancel(true);
            nm.notify((int) (System.currentTimeMillis() % 100000), b.build());
        } catch (Exception ignored) { }
    }
}
