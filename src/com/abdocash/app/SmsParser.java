package com.abdocash.app;

import org.json.JSONObject;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reads Egyptian mobile-wallet SMS text into structured fields.
 * Nothing here sends anything anywhere: parsing is local and the result is only
 * ever a suggestion the user confirms.
 */
public class SmsParser {

    private static final Pattern AMOUNT = Pattern.compile(
            "([0-9][0-9.,]*)\\s*(?:جنيه|ج\\.م|ج\\.م\\.|جم|EGP|L\\.E|LE)",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern BALANCE = Pattern.compile(
            "(?:رصيد|الرصيد|رصيدك|balance)[^0-9]{0,30}([0-9][0-9.,]*)",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern FEE = Pattern.compile(
            "(?:رسوم|عمولة|مصاريف|fee)[^0-9]{0,20}([0-9][0-9.,]*)",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern TO_YOUR_WALLET = Pattern.compile(
            "(?:إلى|الى|الي|إلي|ل)\\s*محفظت|to your wallet", Pattern.CASE_INSENSITIVE);
    private static final Pattern FROM_YOUR_WALLET = Pattern.compile(
            "من\\s*محفظتك|from your wallet", Pattern.CASE_INSENSITIVE);
    private static final Pattern IN_WORDS = Pattern.compile(
            "استلمت|استلام|تم استلام|إيداع|ايداع|تم إضافة|تم اضافة|أضيف|اضيف|تم تحويل مبلغ[^.]{0,60}من\\s|received|deposit|credited",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern OUT_WORDS = Pattern.compile(
            "سحب|تم سحب|خصم|تم خصم|دفع|تم دفع|تحويل|sent|transfer|withdraw|debited|deducted",
            Pattern.CASE_INSENSITIVE);

    public static String normalise(String s) {
        if (s == null) return "";
        StringBuilder b = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= 0x0660 && c <= 0x0669) b.append((char) ('0' + (c - 0x0660)));
            else if (c >= 0x06F0 && c <= 0x06F9) b.append((char) ('0' + (c - 0x06F0)));
            else if (c == '،') b.append(' ');
            else b.append(c);
        }
        return b.toString();
    }

    public static String provider(String address, String body) {
        String a = (address == null ? "" : address).toLowerCase();
        String t = normalise(body).toLowerCase();
        String both = a + " " + t;
        if (both.contains("vodafone") || both.contains("فودافون")) return "vodafone";
        if (both.contains("etisalat") || both.contains("اتصالات")) return "etisalat";
        if (both.contains("orange") || both.contains("اورنج") || both.contains("أورنج")) return "orange";
        if (both.contains("we pay") || both.contains("وي باي") || both.contains("wepay")) return "we";
        return "other";
    }

    /** One key per physical message, so the receiver and an inbox scan cannot both queue it. */
    public static String key(String address, String body, long date) {
        String b = normalise(body).replaceAll("\\s+", " ").trim();
        long bucket = date / 120000L;
        return (address == null ? "" : address.trim()) + "|" + b + "|" + bucket;
    }

    public static JSONObject parse(String address, String body) {
        JSONObject o = new JSONObject();
        try {
            String text = normalise(body);
            String prov = provider(address, body);
            boolean wallet = text.contains("محفظ") || text.toLowerCase().contains("wallet")
                    || text.contains("رصيد") || !"other".equals(prov);

            Double amount = null;
            Matcher m = AMOUNT.matcher(text);
            if (m.find()) amount = num(m.group(1));

            Double balance = null;
            m = BALANCE.matcher(text);
            if (m.find()) balance = num(m.group(1));

            Double fee = null;
            m = FEE.matcher(text);
            if (m.find()) fee = num(m.group(1));

            String dir = "unknown";
            if (TO_YOUR_WALLET.matcher(text).find()) dir = "in";
            else if (FROM_YOUR_WALLET.matcher(text).find()) dir = "out";
            else if (IN_WORDS.matcher(text).find()) dir = "in";
            else if (OUT_WORDS.matcher(text).find()) dir = "out";

            String conf = "low";
            if (wallet && amount != null && balance != null && !"unknown".equals(dir)) conf = "high";
            else if (wallet && amount != null && !"unknown".equals(dir)) conf = "medium";

            o.put("provider", prov);
            o.put("wallet", wallet);
            o.put("direction", dir);
            o.put("amount", amount == null ? JSONObject.NULL : amount);
            o.put("balance", balance == null ? JSONObject.NULL : balance);
            o.put("fee", fee == null ? JSONObject.NULL : fee);
            o.put("confidence", conf);
        } catch (Exception e) {
            try {
                o.put("confidence", "low");
                o.put("wallet", false);
                o.put("direction", "unknown");
            } catch (Exception ignored) { }
        }
        return o;
    }

    private static Double num(String raw) {
        try {
            String s = raw == null ? "" : raw.trim().replaceAll("[.,]+$", "");
            if (s.isEmpty()) return null;
            if (s.indexOf(',') >= 0 && s.indexOf('.') >= 0) {
                s = s.replace(",", "");
            } else if (s.indexOf(',') >= 0) {
                String[] parts = s.split(",");
                boolean thousands = parts.length > 1;
                for (int i = 1; i < parts.length; i++) if (parts[i].length() != 3) thousands = false;
                s = thousands ? s.replace(",", "") : s.replace(',', '.');
            }
            return Double.parseDouble(s);
        } catch (Exception e) {
            return null;
        }
    }
}
