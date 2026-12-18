package com.mizan.freelance;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Handles 1-tap "Confirm & Log" or "Dismiss" actions directly from Android notifications
 * WITHOUT opening the Mizan app.
 */
public class BankAlertActionReceiver extends BroadcastReceiver {

    public static final String ACTION_CONFIRM = "com.mizan.freelance.ACTION_CONFIRM_BANK_ALERT";
    public static final String ACTION_DISMISS = "com.mizan.freelance.ACTION_DISMISS_BANK_ALERT";
    public static final String EXTRA_ALERT_ID = "alert_id";
    public static final String EXTRA_NOTIF_ID = "notif_id";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        String alertId = intent.getStringExtra(EXTRA_ALERT_ID);
        int notifId = intent.getIntExtra(EXTRA_NOTIF_ID, -1);

        if (alertId != null && !alertId.isEmpty()) {
            if (ACTION_CONFIRM.equals(action)) {
                moveAlertToConfirmed(context, alertId);
            } else if (ACTION_DISMISS.equals(action)) {
                removePendingAlert(context, alertId);
            }
        }

        if (notifId != -1) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(notifId);
            } catch (Exception ignored) { }
        }
    }

    private static synchronized void moveAlertToConfirmed(Context ctx, String alertId) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(
                BankNotificationListener.PREFS_NAME, Context.MODE_PRIVATE
            );
            JSONArray pending = new JSONArray(prefs.getString(BankNotificationListener.KEY_QUEUE, "[]"));
            JSONArray confirmed = new JSONArray(prefs.getString(BankNotificationListener.KEY_CONFIRMED, "[]"));
            JSONArray remaining = new JSONArray();

            for (int i = 0; i < pending.length(); i++) {
                JSONObject o = pending.optJSONObject(i);
                if (o == null) continue;
                if (alertId.equals(o.optString("id", ""))) {
                    o.put("confirmedAt", System.currentTimeMillis());
                    confirmed.put(o);
                } else {
                    remaining.put(o);
                }
            }

            while (confirmed.length() > 100) {
                confirmed.remove(0);
            }

            prefs.edit()
                .putString(BankNotificationListener.KEY_QUEUE, remaining.toString())
                .putString(BankNotificationListener.KEY_CONFIRMED, confirmed.toString())
                .apply();
        } catch (Exception ignored) { }
    }

    private static synchronized void removePendingAlert(Context ctx, String alertId) {
        try {
            SharedPreferences prefs = ctx.getSharedPreferences(
                BankNotificationListener.PREFS_NAME, Context.MODE_PRIVATE
            );
            JSONArray pending = new JSONArray(prefs.getString(BankNotificationListener.KEY_QUEUE, "[]"));
            JSONArray remaining = new JSONArray();
            for (int i = 0; i < pending.length(); i++) {
                JSONObject o = pending.optJSONObject(i);
                if (o != null && !alertId.equals(o.optString("id", ""))) {
                    remaining.put(o);
                }
            }
            prefs.edit().putString(BankNotificationListener.KEY_QUEUE, remaining.toString()).apply();
        } catch (Exception ignored) { }
    }
}
