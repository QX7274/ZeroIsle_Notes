package com.zeroisle_notes;

import android.content.Intent;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.modules.core.DeviceEventManagerModule;

/**
 * Android 系统分享（ACTION_SEND text/plain）文本捕获。
 *
 * 其他应用分享文本到零屿笔记时，MainActivity 在 onCreate/onNewIntent 调用
 * captureIntent 缓存文本；JS 侧可：
 * 1. App 冷启动/恢复时通过 getPendingText() 拉取（读取后清空）；
 * 2. App 已运行时通过 NativeEventEmitter 的 ShareCaptureReceived 事件接收。
 * iOS 的分享扩展需要独立 Extension Target 与 App Groups，暂未实现，
 * JS 侧探测模块不存在时会安全降级。
 */
public class ShareCaptureModule extends ReactContextBaseJavaModule {
    public static final String MODULE_NAME = "ShareCaptureModule";
    private static final String EVENT_NAME = "ShareCaptureReceived";
    private static final int MAX_TEXT_LENGTH = 10000;

    private static volatile String pendingText = null;
    private static volatile ShareCaptureModule instance = null;

    public ShareCaptureModule(ReactApplicationContext reactContext) {
        super(reactContext);
        instance = this;
    }

    @Override
    public String getName() {
        return MODULE_NAME;
    }

    /** MainActivity 在 onCreate/onNewIntent 调用，提取并缓存分享文本。 */
    public static void captureIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        if (!Intent.ACTION_SEND.equals(intent.getAction())) {
            return;
        }
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) {
            return;
        }
        CharSequence extra = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (extra == null) {
            extra = intent.getStringExtra(Intent.EXTRA_TEXT);
        }
        if (extra == null) {
            return;
        }
        String text = extra.toString().trim();
        if (text.isEmpty()) {
            return;
        }
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        String payload = text;
        if (subject != null && !subject.trim().isEmpty()) {
            payload = subject.trim() + "\n" + text;
        }
        if (payload.length() > MAX_TEXT_LENGTH) {
            payload = payload.substring(0, MAX_TEXT_LENGTH);
        }
        pendingText = payload;
        ShareCaptureModule module = instance;
        if (module != null) {
            module.emitPending(payload);
        }
    }

    private void emitPending(String payload) {
        try {
            ReactApplicationContext context = getReactApplicationContext();
            if (context == null || !context.hasActiveCatalystInstance()) {
                return;
            }
            context
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                .emit(EVENT_NAME, payload);
        } catch (Exception ignored) {
            // JS 尚未挂载监听时忽略，页面恢复后仍可通过 getPendingText 拉取。
        }
    }

    @ReactMethod
    public void getPendingText(Promise promise) {
        String value = pendingText;
        pendingText = null;
        promise.resolve(value);
    }

    @ReactMethod
    public void clearPendingText(Promise promise) {
        pendingText = null;
        promise.resolve(true);
    }

    @ReactMethod
    public void addListener(String eventName) {
        // NativeEventEmitter 协议要求；事件由原生主动 emit。
    }

    @ReactMethod
    public void removeListeners(Integer count) {
        // 同上，无需维护计数器。
    }
}
