package com.mizan.freelance;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Local-only Android NotificationListenerService for Mizan.
 * Strictly whitelists SMS apps + Egyptian Bank/InstaPay/CIB Pay/NFC apps only
 * (ignoring news, browsers, social media, and chat apps) and requires real
 * financial transaction verbs so headlines like "ارتفع الدولار ١١ قرش" are never captured.
 */
public class BankNotificationListener extends NotificationListenerService {

    public static final String PREFS_NAME = "mizan_bank_alerts_prefs";
    public static final String KEY_QUEUE = "pending_alerts_json";
    public static final String KEY_CONFIRMED = "confirmed_alerts_json";
    public static final String KEY_SMS_ONLY = "sms_only_mode";
    public static final String CHANNEL_ID = "mizan_bank_alerts_channel";
    private static final int MAX_QUEUE = 40;

    // 1. Strict SMS app whitelist (Google Messages, Samsung Messages, MIUI, OnePlus, Oppo/Realme, Huawei, etc.)
    private static final Pattern SMS_PKG_CUE = Pattern.compile(
        "(?i)(?:com\\.google\\.android\\.apps\\.messaging|com\\.samsung\\.android\\.messaging|com\\.android\\.mms|com\\.miui\\.mms|com\\.oneplus\\.mms|com\\.coloros\\.mms|com\\.oplus\\.mms|com\\.huawei\\.message|com\\.motorola\\.messaging|com\\.sonyericsson\\.conversations|com\\.transsion\\.mms|com\\.asus\\.message|\\.mms$|\\.messaging$|\\.sms$)"
    );

    // 2. Strict Egyptian Bank / CIB Pay / NFC / InstaPay app whitelist
    private static final Pattern BANK_PKG_CUE = Pattern.compile(
        "(?i)(?:cibeg|cibpay|cib\\.eg|instapay|walletnfcrel|samsungpay|spay|nbe\\.com\\.eg|alahly|banquemisr|qnb|aaib|hsbc|fabmisr|valu|fawry|souhoola)"
    );

    // 3. Must contain a genuine financial transaction verb/cue (NEVER bare "جنيه" or "بنك" alone!)
    private static final Pattern TX_ACTION_CUE = Pattern.compile(
        "(?i)(?:\\b(?:debited|credited|was\\s*charged|has\\s*been\\s*charged|purchase\\s*(?:of|at)|spent\\s+egp|payment\\s+(?:of|received|successful|approved|completed)|paid\\s+(?:egp|le)?\\s*\\d|atm\\s*(?:cash\\s*)?withdrawal|cash\\s*withdrawal|transferred|received\\s+(?:egp|le|\\d)|cib\\s*pay|cibpay|instapay|ipn\\b|nfc\\s*pay|contactless|credit\\s*card|debit\\s*card|pos\\s*purchase)\\b" +
        "|تم\\s*(?:استخدام|خصم|سحب|تحويل|إيداع|ايداع|سداد|تسديد|شراء|دفع|الدفع|استلام|استرداد|إضاف[ةه]|اضاف[ةه])" +
        "|تحويل\\s*(?:ناجح|لحظي|وارد|صادر|إنستاباي|انستاباي)" +
        "|بطاق(?:[ةه]|تكم|تك)\\s*(?:خصم|الخصم|ائتمان|الائتمان|ائتماني[ةه]|الائتماني[ةه]|كريديت)" +
        "|حساب(?:كم|ك)?\\s*المنته[يى]|إنستاباي|انستاباي|فودافون\\s*كاش|عملي[ةه]\\s*(?:شراء|سحب|دفع))"
    );

    // 4. Strong ignore filter: OTPs, declined alerts, breaking news, FX/gold prices, and marketing promos
    private static final Pattern IGNORE_CUE = Pattern.compile(
        "(?i)(?:\\b(?:otp|verification\\s*code|passcode|pin\\s*code|one[- ]time|declined|insufficient\\s*funds|failed|rejected|breaking|news|promo|offer|cashback\\s*up\\s*to)\\b" +
        "|كود\\s*(?:التحقق|التأكيد|التفعيل)|الرقم\\s*السري\\s*المتغير|رمز\\s*(?:التحقق|التأكيد|الأمان)" +
        "|تم\\s*رفض|رصيد\\s*غير\\s*كاف|عملية\\s*مرفوضة|معاملة\\s*مرفوضة" +
        "|ارتفع|انخفض|تراجع|صعد|هبوط|قفز|عاجل|أخبار|اخبار|قرش|قروش|سعر\\s*(?:الدولار|الذهب|الصرف|العملات)|البورص[ةه]|البنك\\s*المركز[يى]|عرض\\s*خاص|خصم\\s*\\d+\\s*%|كاش\\s*باك\\s*حت[يى])"
    );

    private static final Pattern AMOUNT_CUE = Pattern.compile(
        "(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s*(?:EGP|LE|ج\\.م|جم|جنيه)|(?:EGP|LE|بمبلغ|مبلغ|paid|amount)\\s*[:\\-]?\\s*(\\d[\\d,]*(?:\\.\\d{1,2})?)",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern ANY_NUM = Pattern.compile("\\d[\\d,]*(?:\\.\\d{1,2})?");

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName())) return;

        SharedPreferences prefs = getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        boolean smsOnly = prefs.getBoolean(KEY_SMS_ONLY, false);

        boolean isSmsPkg = SMS_PKG_CUE.matcher(pkg).find();
        boolean isBankPkg = !smsOnly && BANK_PKG_CUE.matcher(pkg).find();

        // STRICT WHITELIST: ignore every app outside SMS (+ optional Bank/CIB Pay/InstaPay apps)
        if (!isSmsPkg && !isBankPkg) return;

        Notification notif = sbn.getNotification();
        if (notif == null || notif.extras == null) return;
        if ((notif.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;

        Bundle extras = notif.extras;
        CharSequence titleCs = extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence bigTextCs = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        CharSequence textCs = extras.getCharSequence(Notification.EXTRA_TEXT);

        String title = titleCs != null ? titleCs.toString().trim() : "";
        String body = bigTextCs != null && bigTextCs.length() > 0
            ? bigTextCs.toString().trim()
            : (textCs != null ? textCs.toString().trim() : "");

        String combined = (title.isEmpty() ? body : (title + " — " + body)).trim();
        if (combined.length() < 8) return;

        String normalized = toWesternDigits(combined);
        if (IGNORE_CUE.matcher(normalized).find()) return;
        if (!ANY_NUM.matcher(normalized).find()) return;

        // SMS must explicitly contain a real transaction verb/cue (so personal SMS like "هات 20 جنيه" is ignored)
        if (isSmsPkg && !TX_ACTION_CUE.matcher(normalized).find()) return;
        // Bank/NFC app notifications must at least have an amount with currency OR a transaction cue
        if (isBankPkg && !TX_ACTION_CUE.matcher(normalized).find() && !AMOUNT_CUE.matcher(normalized).find()) return;

        String enrichedBody = body.isEmpty() ? combined : body;
        if (isBankPkg && pkg.toLowerCase(Locale.ROOT).contains("cib") && !enrichedBody.toLowerCase(Locale.ROOT).contains("cib")) {
            enrichedBody = "CIB Pay: " + enrichedBody;
        } else if (isBankPkg && (pkg.toLowerCase(Locale.ROOT).contains("wallet") || pkg.toLowerCase(Locale.ROOT).contains("spay") || pkg.toLowerCase(Locale.ROOT).contains("samsungpay")) && !enrichedBody.toLowerCase(Locale.ROOT).contains("nfc")) {
            enrichedBody = "NFC Pay: " + enrichedBody;
        }

        String alertId = enqueueAlert(getApplicationContext(), pkg, title, enrichedBody, combined, sbn.getPostTime());
        if (alertId != null) {
            postInteractiveNotification(getApplicationContext(), alertId, title, enrichedBody);
        }
    }

    private static String toWesternDigits(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= '\u0660' && c <= '\u0669') sb.append((char) ('0' + (c - '\u0660')));
            else if (c >= '\u06F0' && c <= '\u06F9') sb.append((char) ('0' + (c - '\u06F0')));
            else sb.append(c);
        }
        return sb.toString();
    }

    private static String extractAmountKey(String text) {
        if (text == null) return "";
        String norm = toWesternDigits(text);
        Matcher m = AMOUNT_CUE.matcher(norm);
        if (m.find()) {
            String g = m.group(1) != null ? m.group(1) : m.group(2);
            if (g != null) return g.replace(",", "").replaceFirst("\\.00$", "");
        }
        return "";
    }

    private static boolean hasRecentMatch(JSONArray arr, String normKey, String amtKey, long postTime) {
        for (int i = 0; i < arr.length(); i++) {
            JSONObject item = arr.optJSONObject(i);
            if (item == null) continue;
            String prevNorm = item.optString("normKey", "");
            String prevAmt = item.optString("amtKey", "");
            long prevTs = item.optLong("timestamp", 0);
            if (normKey.equals(prevNorm) && Math.abs(postTime - prevTs) < 300_000L) {
                return true;
            }
            if (!amtKey.isEmpty() && amtKey.equals(prevAmt) && Math.abs(postTime - prevTs) < 180_000L) {
                return true;
            }
        }
        return false;
    }

    public static synchronized String enqueueAlert(Context ctx, String pkg, String title, String body, String combined, long postTime) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            JSONArray arr = new JSONArray(prefs.getString(KEY_QUEUE, "[]"));
            JSONArray confirmed = new JSONArray(prefs.getString(KEY_CONFIRMED, "[]"));

            String normKey = toWesternDigits(combined).toLowerCase(Locale.ROOT).replaceAll("\\s+", " ").trim();
            String amtKey = extractAmountKey(body);
            if (hasRecentMatch(arr, normKey, amtKey, postTime) || hasRecentMatch(confirmed, normKey, amtKey, postTime)) {
                return null;
            }

            String alertId = "ba_" + postTime + "_" + Math.abs(normKey.hashCode() % 10000);
            JSONObject obj = new JSONObject();
            obj.put("id", alertId);
            obj.put("pkg", pkg);
            obj.put("title", title);
            obj.put("text", body.isEmpty() ? combined : body);
            obj.put("combined", combined);
            obj.put("normKey", normKey);
            obj.put("amtKey", amtKey);
            obj.put("timestamp", postTime);
            arr.put(obj);

            while (arr.length() > MAX_QUEUE) {
                arr.remove(0);
            }

            prefs.edit().putString(KEY_QUEUE, arr.toString()).apply();
            return alertId;
        } catch (Exception ignored) {
            return null;
        }
    }

    public static void postInteractiveNotification(Context ctx, String alertId, String srcTitle, String body) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "تأكيد معاملات ميزان",
                    NotificationManager.IMPORTANCE_HIGH
                );
                ch.setDescription("إشعارات تأكيد سريعة لمعاملات البنك وإنستاباي بدون فتح التطبيق");
                nm.createNotificationChannel(ch);
            }

            int notifId = Math.abs(alertId.hashCode() % 100000) + 2000;
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

            Intent confirmIntent = new Intent(ctx, BankAlertActionReceiver.class);
            confirmIntent.setAction(BankAlertActionReceiver.ACTION_CONFIRM);
            confirmIntent.putExtra(BankAlertActionReceiver.EXTRA_ALERT_ID, alertId);
            confirmIntent.putExtra(BankAlertActionReceiver.EXTRA_NOTIF_ID, notifId);
            PendingIntent confirmPi = PendingIntent.getBroadcast(ctx, notifId * 2, confirmIntent, flags);

            Intent dismissIntent = new Intent(ctx, BankAlertActionReceiver.class);
            dismissIntent.setAction(BankAlertActionReceiver.ACTION_DISMISS);
            dismissIntent.putExtra(BankAlertActionReceiver.EXTRA_ALERT_ID, alertId);
            dismissIntent.putExtra(BankAlertActionReceiver.EXTRA_NOTIF_ID, notifId);
            PendingIntent dismissPi = PendingIntent.getBroadcast(ctx, notifId * 2 + 1, dismissIntent, flags);

            Intent openIntent = new Intent(ctx, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent openPi = PendingIntent.getActivity(ctx, notifId, openIntent, flags);

            String amtPreview = "";
            Matcher m = AMOUNT_CUE.matcher(toWesternDigits(body));
            if (m.find()) {
                String g = m.group(1) != null ? m.group(1) : m.group(2);
                if (g != null && !g.isEmpty()) amtPreview = " • " + g + " ج.م";
            }

            String header = "ميزان — تسجيل معاملة" + amtPreview;
            String preview = body.length() > 140 ? body.substring(0, 137) + "..." : body;

            NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(ctx.getApplicationInfo().icon)
                .setContentTitle(header)
                .setContentText(preview)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(openPi)
                .addAction(0, "✓ تأكيد وتسجيل", confirmPi)
                .addAction(0, "✕ تجاهل", dismissPi);

            nm.notify(notifId, builder.build());
        } catch (Exception ignored) { }
    }
}
