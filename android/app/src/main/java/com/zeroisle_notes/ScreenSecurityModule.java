package com.zeroisle_notes;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import android.view.WindowManager;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.bridge.Arguments;

/**
 * 截图/剪贴板内容保护（NA-EXT-07）。
 *
 * Android 侧用 FLAG_SECURE 真正阻止截屏、录屏以及任务切换器预览；开关同时写入
 * SharedPreferences，MainActivity 在 onCreate/onResume 里同步恢复，避免冷启动
 * 到 JS 恢复设置之间出现一个可截屏窗口。
 *
 * 剪贴板保护按设置只清空系统剪贴板，不读取、不记录原内容。
 */
public class ScreenSecurityModule extends ReactContextBaseJavaModule {
    private static final String TAG = "ScreenSecurityModule";
    private static final String PREFS_NAME = "zeroisle_security";
    private static final String KEY_SCREENSHOT_PROTECTION = "screenshot_protection";

    public ScreenSecurityModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @Override
    public String getName() {
        return "ScreenSecurity";
    }

    private static SharedPreferences getPreferences(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    /** 读取持久化的截屏保护开关，供 MainActivity 在 JS 启动前恢复。 */
    public static boolean isScreenshotProtectionEnabled(Context context) {
        if (context == null) {
            return false;
        }
        try {
            return getPreferences(context).getBoolean(KEY_SCREENSHOT_PROTECTION, false);
        } catch (Throwable error) {
            Log.w(TAG, "读取截屏保护开关失败", error);
            return false;
        }
    }

    /** 把持久化开关应用到当前窗口；MainActivity 在创建/回前台时调用。 */
    public static void applyScreenshotProtection(Activity activity) {
        if (activity == null) {
            return;
        }
        boolean enabled = isScreenshotProtectionEnabled(activity);
        try {
            if (enabled) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            }
        } catch (Throwable error) {
            Log.w(TAG, "应用 FLAG_SECURE 失败", error);
        }
    }

    @ReactMethod
    public void setScreenshotProtection(boolean enabled, Promise promise) {
        ReactApplicationContext context = getReactApplicationContext();
        try {
            getPreferences(context)
                .edit()
                .putBoolean(KEY_SCREENSHOT_PROTECTION, enabled)
                .apply();
        } catch (Throwable error) {
            promise.reject("E_SCREEN_SECURITY_PREF", "保存截屏保护开关失败", error);
            return;
        }

        Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject("E_NO_ACTIVITY", "当前页面不可用，请稍后重试");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                if (enabled) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
                WritableMap result = Arguments.createMap();
                result.putBoolean("applied", true);
                result.putString("mode", "prevent");
                promise.resolve(result);
            } catch (Throwable error) {
                promise.reject("E_FLAG_SECURE", "切换截屏保护失败", error);
            }
        });
    }

    @ReactMethod
    public void clearClipboard(Promise promise) {
        UiThreadUtil.runOnUiThread(() -> {
            try {
                ClipboardManager clipboard =
                    (ClipboardManager) getReactApplicationContext()
                        .getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard == null) {
                    promise.reject("E_NO_CLIPBOARD", "系统剪贴板不可用");
                    return;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    clipboard.clearPrimaryClip();
                } else {
                    clipboard.setPrimaryClip(ClipData.newPlainText("", ""));
                }
                promise.resolve(true);
            } catch (Throwable error) {
                promise.reject("E_CLEAR_CLIPBOARD", "清空剪贴板失败", error);
            }
        });
    }
}
