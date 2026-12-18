package com.mizan.freelance;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;
import android.text.TextUtils;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

@CapacitorPlugin(
    name = "BankAlerts",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class BankAlertsPlugin extends Plugin {

    @PluginMethod
    public void isEnabled(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", isNotificationServiceEnabled(getContext()));
        boolean postGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || getPermissionState("notifications") == PermissionState.GRANTED;
        ret.put("postNotificationsGranted", postGranted);
        SharedPreferences prefs = getContext().getSharedPreferences(
            BankNotificationListener.PREFS_NAME, Context.MODE_PRIVATE
        );
        ret.put("smsOnly", prefs.getBoolean(BankNotificationListener.KEY_SMS_ONLY, false));
        call.resolve(ret);
    }

    @PluginMethod
    public void setSmsOnly(PluginCall call) {
        boolean smsOnly = Boolean.TRUE.equals(call.getBoolean("smsOnly", false));
        SharedPreferences prefs = getContext().getSharedPreferences(
            BankNotificationListener.PREFS_NAME, Context.MODE_PRIVATE
        );
        prefs.edit().putBoolean(BankNotificationListener.KEY_SMS_ONLY, smsOnly).apply();
        JSObject ret = new JSObject();
        ret.put("smsOnly", smsOnly);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPostNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
            || getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "notifPermCallback");
    }

    @PermissionCallback
    private void notifPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("CANNOT_OPEN_SETTINGS");
        }
    }

    @PluginMethod
    public void sendTestNotification(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "testNotifPermCallback");
            return;
        }
        dispatchTestNotification(call);
    }

    @PermissionCallback
    private void testNotifPermCallback(PluginCall call) {
        dispatchTestNotification(call);
    }

    private void dispatchTestNotification(PluginCall call) {
        try {
            String today = new SimpleDateFormat("yy-MM-dd", Locale.US).format(new Date());
            String sample = "تم استخدام بطاقتكم الائتمانية المنتهية ب 9842 بمبلغ 450.00 جم لدى CHILLOUT بتاريخ " + today;
            long now = System.currentTimeMillis();
            String id = BankNotificationListener.enqueueAlert(
                getContext(), "com.mizan.test", "CIB Bank (تجربة)", sample, sample, now
            );
            if (id != null) {
                BankNotificationListener.postInteractiveNotification(getContext(), id, "CIB Bank (تجربة)", sample);
            }
            JSObject ret = new JSObject();
            ret.put("sent", id != null);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("TEST_NOTIF_FAILED");
        }
    }

    @PluginMethod
    public void getPendingAlerts(PluginCall call) {
        resolveQueue(call, BankNotificationListener.KEY_QUEUE, "alerts");
    }

    @PluginMethod
    public void getConfirmedAlerts(PluginCall call) {
        resolveQueue(call, BankNotificationListener.KEY_CONFIRMED, "alerts");
    }

    @PluginMethod
    public void takeConfirmedAlerts(PluginCall call) {
        synchronized (BankNotificationListener.class) {
            try {
                SharedPreferences prefs = getContext().getSharedPreferences(
                    BankNotificationListener.PREFS_NAME, Context.MODE_PRIVATE
                );
                JSONArray arr = new JSONArray(prefs.getString(BankNotificationListener.KEY_CONFIRMED, "[]"));
                prefs.edit().putString(BankNotificationListener.KEY_CONFIRMED, "[]").apply();
                JSArray out = new JSArray();
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    JSObject item = new JSObject();
                    item.put("id", o.optString("id", ""));
                    item.put("pkg", o.optString("pkg", ""));
                    item.put("title", o.optString("title", ""));
                    item.put("text", o.optString("text", ""));
                    item.put("combined", o.optString("combined", ""));
                    item.put("timestamp", o.optLong("timestamp", 0));
                    out.put(item);
                }
                JSObject ret = new JSObject();
                ret.put("alerts", out);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("alerts", new JSArray());
                call.resolve(ret);
            }
        }
    }

    @PluginMethod
    public void clearPendingAlerts(PluginCall call) {
        clearQueue(call, BankNotificationListener.KEY_QUEUE);
    }

    @PluginMethod
    public void clearConfirmedAlerts(PluginCall call) {
        clearQueue(call, BankNotificationListener.KEY_CONFIRMED);
    }

    private void resolveQueue(PluginCall call, String key, String field) {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(
                BankNotificationListener.PREFS_NAME, Context.MODE_PRIVATE
            );
            JSONArray arr = new JSONArray(prefs.getString(key, "[]"));
            JSArray out = new JSArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                JSObject item = new JSObject();
                item.put("id", o.optString("id", ""));
                item.put("pkg", o.optString("pkg", ""));
                item.put("title", o.optString("title", ""));
                item.put("text", o.optString("text", ""));
                item.put("combined", o.optString("combined", ""));
                item.put("timestamp", o.optLong("timestamp", 0));
                out.put(item);
            }
            JSObject ret = new JSObject();
            ret.put(field, out);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put(field, new JSArray());
            call.resolve(ret);
        }
    }

    private void clearQueue(PluginCall call, String key) {
        try {
            JSArray idsArr = call.getArray("ids");
            SharedPreferences prefs = getContext().getSharedPreferences(
                BankNotificationListener.PREFS_NAME, Context.MODE_PRIVATE
            );
            if (idsArr == null || idsArr.length() == 0) {
                prefs.edit().putString(key, "[]").apply();
            } else {
                Set<String> removeIds = new HashSet<>();
                for (int i = 0; i < idsArr.length(); i++) {
                    String s = idsArr.optString(i, "");
                    if (!s.isEmpty()) removeIds.add(s);
                }
                JSONArray arr = new JSONArray(prefs.getString(key, "[]"));
                JSONArray kept = new JSONArray();
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o != null && !removeIds.contains(o.optString("id", ""))) {
                        kept.put(o);
                    }
                }
                prefs.edit().putString(key, kept.toString()).apply();
            }
            call.resolve();
        } catch (Exception e) {
            call.resolve();
        }
    }

    private static boolean isNotificationServiceEnabled(Context ctx) {
        String pkgName = ctx.getPackageName();
        String flat = Settings.Secure.getString(ctx.getContentResolver(), "enabled_notification_listeners");
        if (!TextUtils.isEmpty(flat)) {
            String[] names = flat.split(":");
            for (String name : names) {
                ComponentName cn = ComponentName.unflattenFromString(name);
                if (cn != null && TextUtils.equals(pkgName, cn.getPackageName())) {
                    return true;
                }
            }
        }
        return false;
    }
}
