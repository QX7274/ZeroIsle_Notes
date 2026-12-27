package com.zeroisle_notes;

import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import com.facebook.react.ReactActivity;
import com.facebook.react.ReactActivityDelegate;
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint;
import com.facebook.react.defaults.DefaultReactActivityDelegate;

public class MainActivity extends ReactActivity {
    private static final String TAG = "ZeroIsleMainActivity";

    @Override
    protected String getMainComponentName() {
        Log.i(TAG, "getMainComponentName -> ZeroIsle_Notes");
        return "ZeroIsle_Notes";
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        Log.i(TAG, "onCreate: savedInstanceState=" + (savedInstanceState != null));
        super.onCreate(null);
        // NA-EXT-07：JS 恢复设置前先按本地开关恢复 FLAG_SECURE，避免冷启动截屏窗口。
        ScreenSecurityModule.applyScreenshotProtection(this);
        // 系统分享文本（ACTION_SEND text/plain）：缓存后由 JS 读取/事件唤醒速记。
        ShareCaptureModule.captureIntent(getIntent());
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        ShareCaptureModule.captureIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        ScreenSecurityModule.applyScreenshotProtection(this);
    }

    @Override
    protected ReactActivityDelegate createReactActivityDelegate() {
        Log.i(
            TAG,
            "createReactActivityDelegate: fabricEnabled=" +
                DefaultNewArchitectureEntryPoint.getFabricEnabled()
        );
        return new DefaultReactActivityDelegate(
            this,
            getMainComponentName(),
            // If you opted-in for the New Architecture, we enable the Fabric Renderer.
            DefaultNewArchitectureEntryPoint.getFabricEnabled());
    }
}
