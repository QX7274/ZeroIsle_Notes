package com.zeroisle_notes;

import android.util.Log;

import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.uimanager.ViewManager;
import com.zeroisle_notes.crypto.NoteCryptoModule;
import com.zeroisle_notes.nativepdf.NativePDFViewManager;
import com.zeroisle_notes.nativepaged.NativePagedNoteViewManager;
import com.zeroisle_notes.nativeinfinite.NativeInfiniteCanvasViewManager;
import com.zeroisle_notes.nativepdf.NativePDFModule;
import com.zeroisle_notes.nativepdf.PDFToolsModule;
import com.zeroisle_notes.nativepaged.NativePagedNoteModule;
import com.zeroisle_notes.nativeinfinite.NativeInfiniteCanvasModule;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 零屿笔记原生模块包
 * 用于注册所有原生模块和视图管理器
 */
public class ZeroIsleNotesPackage implements ReactPackage {
    private static final String TAG = "ZeroIsleNotesPackage";

    @Override
    public List<ViewManager> createViewManagers(ReactApplicationContext reactContext) {
        List<ViewManager> viewManagers = new ArrayList<>();
        // 添加自定义视图管理器
        viewManagers.add(new NativePDFViewManager()); // 原生 PDF 视图
        viewManagers.add(new NativePagedNoteViewManager()); // 原生分页笔记视图
        viewManagers.add(new NativeInfiniteCanvasViewManager()); // 原生无限画布视图
        viewManagers.add(new CodeEditorModule(reactContext)); // 代码编辑器视图
        return viewManagers;
    }

    @Override
    public List<NativeModule> createNativeModules(ReactApplicationContext reactContext) {
        List<NativeModule> modules = new ArrayList<>();
        try {
            Log.i(TAG, "createNativeModules: start");
            // 添加原生模块
            modules.add(new ZeroIsleUtilsModule(reactContext));
            modules.add(new FileSystemModule(reactContext));
            modules.add(new NotificationModule(reactContext));
            modules.add(new NotificationChannelModule(reactContext)); // 添加通知渠道模块
            modules.add(new DebugLogModule(reactContext)); // 开发态原生日志桥
            // 屏幕取色器：模块名必须叫 ScreenUtils，才能与 iOS 侧同名模块对齐，
            // 让 JS 的 isPickColorAvailable() 探测在 Android 上自动变为可用。
            modules.add(new ScreenUtilsModule(reactContext));
            modules.add(new AIAssistantModule(reactContext));
            modules.add(new BaiduAIAssistantModule(reactContext));
            modules.add(new XunfeiAIAssistantModule(reactContext));
            modules.add(new ZhipuAIAssistantModule(reactContext));
            modules.add(new VoiceRecognitionModule(reactContext)); // 语音识别模块
            modules.add(new TranslationModule(reactContext)); // 翻译模块
            modules.add(new ReminderModule(reactContext)); // 提醒模块
            modules.add(new CameraModule(reactContext)); // 相机模块
            modules.add(new TextPrintModule(reactContext)); // 文本笔记系统打印（NA-DATA-11）
            modules.add(new NotePDFExportModule(reactContext)); // 视图截图转 PDF（NA-PAGED-07 / NA-CANVAS-05）
            modules.add(new FolderImportModule(reactContext)); // 文件夹递归导入 Markdown/TXT（NA-DATA-12）
            modules.add(new ShareCaptureModule(reactContext)); // 系统分享文本捕获（Android ACTION_SEND）
            modules.add(new ScreenSecurityModule(reactContext)); // 截屏/剪贴板保护（NA-EXT-07）
            modules.add(new NoteCryptoModule(reactContext)); // 笔记 AES-256-GCM 原语（NA-EXT-06）
            // 永久存储模块（用于原生侧实际落盘）
            modules.add(new PermanentStorageModule(reactContext));
            // 添加原生视图模块
            modules.add(new NativePDFModule(reactContext));
            modules.add(new PDFToolsModule(reactContext)); // PDF 目录/缩略图（NA-FILE-04）
            modules.add(new NativePagedNoteModule(reactContext));
            modules.add(new NativeInfiniteCanvasModule(reactContext));
            Log.i(TAG, "createNativeModules: success, total=" + modules.size());
        } catch (Exception e) {
            Log.e(TAG, "Error creating native modules", e);
        }
        return modules;
    }
}
