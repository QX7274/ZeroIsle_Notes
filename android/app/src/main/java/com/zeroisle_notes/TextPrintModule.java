package com.zeroisle_notes;

import android.app.Activity;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.util.Log;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 文本笔记系统打印（NA-DATA-11），与 iOS 的 ios/TextPrintModule.m 同名同参。
 *
 * 为什么自建模块：react-native-print 停更，Android 侧固定 compileSdk/buildTools 31，
 * 且依赖旧坐标 com.facebook.react:react-native:+，与 compileSdk 35 / RN 0.75 不兼容。
 *
 * 实现方式：把 JS 已转义的 HTML 装进一个不挂载的 WebView，页面加载完成后交给
 * Android 打印框架。系统打印面板自带「另存为 PDF」，应用不自行生成文件。
 * JS 保持关闭，HTML 也只含纯文本，避免笔记内容执行脚本。
 *
 * 注意：同一时刻只保留一个待打印 WebView。新的打印请求会先拒绝上一个未完成的
 * Promise，再销毁旧 WebView，避免复用旧页面或泄漏 Activity。
 */
public class TextPrintModule extends ReactContextBaseJavaModule {

    private static final String MODULE_NAME = "TextPrint";
    private static final String TAG = "TextPrintModule";
    private static final long LOAD_TIMEOUT_MS = 15000L;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private WebView activeWebView;
    private Promise pendingPromise;
    private Runnable loadTimeout;
    private int loadGeneration = 0;

    public TextPrintModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @Override
    public String getName() {
        return MODULE_NAME;
    }

    @ReactMethod
    public void printHtml(String html, String jobName, Promise promise) {
        if (html == null || html.trim().isEmpty()) {
            promise.reject("EMPTY_HTML", "打印内容为空");
            return;
        }
        String trimmedJobName = jobName == null ? "" : jobName.trim();
        final String resolvedJobName = trimmedJobName.isEmpty() ? "零屿笔记" : trimmedJobName;

        // ReactMethod 运行在原生模块队列，WebView/PrintManager 必须在主线程使用。
        mainHandler.post(() -> startPrint(html, resolvedJobName, promise));
    }

    private void startPrint(String html, String resolvedJobName, Promise promise) {
        Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "当前页面不可用");
            return;
        }

        PrintManager printManager =
                (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
        if (printManager == null) {
            promise.reject("PRINT_UNAVAILABLE", "当前设备不支持系统打印");
            return;
        }

        // 上一个请求若还停在页面加载阶段，先明确拒绝，避免 Promise 永远悬挂。
        if (pendingPromise != null) {
            pendingPromise.reject("PRINT_SUPERSEDED", "已发起新的打印请求");
            pendingPromise = null;
        }
        clearLoadTimeout();
        destroyActiveWebView();

        final int requestId = ++loadGeneration;
        final AtomicBoolean settled = new AtomicBoolean(false);
        final WebView webView = new WebView(activity);
        activeWebView = webView;
        pendingPromise = promise;

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                if (requestId != loadGeneration || !settled.compareAndSet(false, true)) {
                    return;
                }
                clearLoadTimeout();
                if (pendingPromise == promise) {
                    pendingPromise = null;
                }
                try {
                    PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(resolvedJobName);
                    PrintAttributes attributes = new PrintAttributes.Builder()
                            .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                            .build();
                    printManager.print(resolvedJobName, adapter, attributes);
                    promise.resolve(resolvedJobName);
                } catch (Exception error) {
                    Log.e(TAG, "启动系统打印失败", error);
                    promise.reject("PRINT_FAILED", "系统打印启动失败，请重试", error);
                }
            }

            @Override
            public void onReceivedError(
                    WebView view,
                    WebResourceRequest request,
                    WebResourceError error) {
                if (requestId != loadGeneration
                        || request == null
                        || !request.isForMainFrame()
                        || !settled.compareAndSet(false, true)) {
                    return;
                }
                clearLoadTimeout();
                if (pendingPromise == promise) {
                    pendingPromise = null;
                }
                String detail = error == null
                        ? "打印内容加载失败"
                        : String.valueOf(error.getDescription());
                promise.reject("PRINT_LOAD_FAILED", detail);
            }
        });

        loadTimeout = () -> {
            if (requestId != loadGeneration || !settled.compareAndSet(false, true)) {
                return;
            }
            if (pendingPromise == promise) {
                pendingPromise = null;
            }
            webView.stopLoading();
            promise.reject("PRINT_TIMEOUT", "打印页面加载超时，请重试");
        };
        mainHandler.postDelayed(loadTimeout, LOAD_TIMEOUT_MS);

        webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
    }

    private void clearLoadTimeout() {
        if (loadTimeout != null) {
            mainHandler.removeCallbacks(loadTimeout);
            loadTimeout = null;
        }
    }

    private void destroyActiveWebView() {
        if (activeWebView == null) {
            return;
        }
        try {
            activeWebView.stopLoading();
            activeWebView.destroy();
        } catch (Exception error) {
            Log.w(TAG, "销毁打印 WebView 失败", error);
        }
        activeWebView = null;
    }

    @Override
    public void invalidate() {
        mainHandler.post(() -> {
            clearLoadTimeout();
            if (pendingPromise != null) {
                pendingPromise.reject("PRINT_CANCELLED", "打印已取消");
                pendingPromise = null;
            }
            destroyActiveWebView();
        });
        super.invalidate();
    }
}
