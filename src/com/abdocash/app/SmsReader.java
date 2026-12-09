package com.abdocash.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.provider.Telephony;
import org.json.JSONArray;
import org.json.JSONObject;

/** Reads the phone's SMS inbox on demand. Only messages that look like wallet traffic are returned. */
public class SmsReader {

    public static JSONArray read(Context c, long sinceMs, int limit) {
        JSONArray out = new JSONArray();
        if (c.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) return out;
        Cursor cur = null;
        try {
            String sel = sinceMs > 0 ? "date > ?" : null;
            String[] args = sinceMs > 0 ? new String[]{String.valueOf(sinceMs)} : null;
            cur = c.getContentResolver().query(Telephony.Sms.Inbox.CONTENT_URI,
                    new String[]{"_id", "address", "body", "date"}, sel, args, "date DESC");
            if (cur == null) return out;
            int n = 0;
            while (cur.moveToNext() && n < limit) {
                long id = cur.getLong(0);
                String address = cur.getString(1);
                String body = cur.getString(2);
                long date = cur.getLong(3);
                JSONObject p = SmsParser.parse(address, body);
                if (!p.optBoolean("wallet", false)) continue;
                String conf = p.optString("confidence", "low");
                if ("low".equals(conf)) continue;
                JSONObject item = new JSONObject();
                item.put("id", "sms-" + id);
                item.put("address", address == null ? "" : address);
                item.put("body", body == null ? "" : body);
                item.put("date", date);
                item.put("key", SmsParser.key(address, body, date));
                item.put("parsed", p);
                out.put(item);
                n++;
            }
        } catch (Exception e) {
            // permission revoked or provider unavailable: return what we have
        } finally {
            if (cur != null) cur.close();
        }
        return out;
    }
}
