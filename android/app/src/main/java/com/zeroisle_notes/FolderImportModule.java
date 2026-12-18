package com.zeroisle_notes;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.util.Log;

import com.facebook.react.bridge.ActivityEventListener;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Locale;

/**
 * 选择文件夹并递归列出 Markdown/TXT（NA-DATA-12），与 iOS 的
 * ios/FolderImportModule.m 同名同参。
 *
 * `react-native-document-picker` 的 `pickDirectory` 在 iOS 直接 reject，
 * Android 也只返回一个 tree URI、不能列子项。这里用系统的
 * ACTION_OPEN_DOCUMENT_TREE 选目录，再用 DocumentsContract 递归查询，
 * 把文本文件复制到应用目录后返回本地路径，JS 侧即可与普通多选导入共用
 * 同一套 RNFS 读取/建笔记流程。
 *
 * 限制：最多 300 个文件、单个 10MB、递归 8 层；隐藏文件跳过。文件夹
 * 授权只在本次复制期间使用，复制完成后不保留持久权限。
 */
public class FolderImportModule extends ReactContextBaseJavaModule implements ActivityEventListener {

    public static final String MODULE_NAME = "FolderImport";
    private static final String TAG = "FolderImportModule";
    private static final int REQUEST_PICK_FOLDER = 0x464F;
    private static final int MAX_FILES = 300;
    private static final int MAX_DEPTH = 8;
    private static final long MAX_FILE_BYTES = 10L * 1024 * 1024;

    private Promise pendingPromise;
    private int copiedCount;

    public FolderImportModule(ReactApplicationContext reactContext) {
        super(reactContext);
        reactContext.addActivityEventListener(this);
    }

    @Override
    public String getName() {
        return MODULE_NAME;
    }

    @ReactMethod
    public void pickFolder(Promise promise) {
        if (pendingPromise != null) {
            promise.reject("BUSY", "已有一个文件夹选择请求正在进行");
            return;
        }
        Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "当前页面不可用");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        pendingPromise = promise;
        try {
            activity.startActivityForResult(intent, REQUEST_PICK_FOLDER);
        } catch (RuntimeException error) {
            pendingPromise = null;
            Log.e(TAG, "无法打开文件夹选择器", error);
            promise.reject("PICKER_UNAVAILABLE", "当前设备不支持文件夹选择", error);
        }
    }

    @Override
    public void onActivityResult(Activity activity, int requestCode, int resultCode, Intent data) {
        if (requestCode != REQUEST_PICK_FOLDER || pendingPromise == null) {
            return;
        }
        Promise promise = pendingPromise;
        pendingPromise = null;
        if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
            promise.reject("CANCELED", "用户取消了文件夹选择");
            return;
        }
        final Uri treeUri = data.getData();
        new Thread(() -> copyFolder(treeUri, promise), "FolderImport").start();
    }

    @Override
    public void onNewIntent(Intent intent) {
        // ACTION_OPEN_DOCUMENT_TREE 通过 startActivityForResult 返回，不会走这里。
    }

    private void copyFolder(Uri treeUri, Promise promise) {
        copiedCount = 0;
        File outputRoot = new File(
                getReactApplicationContext().getFilesDir(),
                "folder-import/" + System.currentTimeMillis());
        if (!outputRoot.exists() && !outputRoot.mkdirs()) {
            promise.reject("CACHE_UNAVAILABLE", "无法创建导入目录");
            return;
        }

        String folderName = null;
        WritableArray files = Arguments.createArray();
        int[] skipped = new int[]{0};
        try {
            String treeDocumentId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri rootDocumentUri =
                    DocumentsContract.buildDocumentUriUsingTree(treeUri, treeDocumentId);
            folderName = queryDisplayName(rootDocumentUri);
            copyChildren(treeUri, treeDocumentId, outputRoot, "", files, skipped, 0);
            WritableMap result = Arguments.createMap();
            result.putString("folderName", folderName == null ? "文件夹" : folderName);
            result.putArray("files", files);
            result.putInt("skipped", skipped[0]);
            promise.resolve(result);
        } catch (Exception error) {
            Log.e(TAG, "copyFolder failed", error);
            promise.reject("FOLDER_IMPORT_FAILED", "读取文件夹失败，请重试", error);
        }
    }

    private void copyChildren(
            Uri treeUri,
            String parentDocumentId,
            File outputDir,
            String relativeDir,
            WritableArray files,
            int[] skipped,
            int depth) {
        if (depth > MAX_DEPTH || copiedCount + skipped[0] >= MAX_FILES) {
            return;
        }
        Uri childrenUri =
                DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocumentId);
        String[] projection = new String[]{
                Document.COLUMN_DOCUMENT_ID,
                Document.COLUMN_DISPLAY_NAME,
                Document.COLUMN_MIME_TYPE,
                Document.COLUMN_SIZE,
        };
        try (Cursor cursor = getReactApplicationContext()
                .getContentResolver()
                .query(childrenUri, projection, null, null, null)) {
            if (cursor == null) {
                return;
            }
            int idIndex = cursor.getColumnIndex(Document.COLUMN_DOCUMENT_ID);
            int nameIndex = cursor.getColumnIndex(Document.COLUMN_DISPLAY_NAME);
            int mimeIndex = cursor.getColumnIndex(Document.COLUMN_MIME_TYPE);
            int sizeIndex = cursor.getColumnIndex(Document.COLUMN_SIZE);
            while (cursor.moveToNext()) {
                if (copiedCount + skipped[0] >= MAX_FILES) {
                    skipped[0] += 1;
                    break;
                }
                String documentId = idIndex >= 0 ? cursor.getString(idIndex) : null;
                String displayName = nameIndex >= 0 ? cursor.getString(nameIndex) : null;
                String mimeType = mimeIndex >= 0 ? cursor.getString(mimeIndex) : null;
                long size = sizeIndex >= 0 && !cursor.isNull(sizeIndex)
                        ? cursor.getLong(sizeIndex) : 0L;
                if (documentId == null || displayName == null) {
                    continue;
                }
                if (Document.MIME_TYPE_DIR.equals(mimeType)) {
                    File nested = new File(outputDir, sanitize(displayName));
                    if (!nested.exists() && !nested.mkdirs()) {
                        skipped[0] += 1;
                        continue;
                    }
                    copyChildren(
                            treeUri,
                            documentId,
                            nested,
                            relativeDir + sanitize(displayName) + "/",
                            files,
                            skipped,
                            depth + 1);
                    continue;
                }
                if (!isTextFile(displayName)) {
                    continue;
                }
                if (size > MAX_FILE_BYTES) {
                    skipped[0] += 1;
                    continue;
                }
                Uri fileUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId);
                File destination = new File(outputDir, sanitize(displayName));
                try (InputStream input = getReactApplicationContext()
                        .getContentResolver()
                        .openInputStream(fileUri);
                     FileOutputStream output = new FileOutputStream(destination)) {
                    if (input == null) {
                        skipped[0] += 1;
                        continue;
                    }
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        output.write(buffer, 0, read);
                    }
                } catch (Exception error) {
                    Log.w(TAG, "复制文件失败: " + displayName, error);
                    skipped[0] += 1;
                    continue;
                }
                copiedCount += 1;
                WritableMap file = Arguments.createMap();
                file.putString("uri", destination.getAbsolutePath());
                file.putString("name", displayName);
                file.putInt("size", (int) Math.min(size, Integer.MAX_VALUE));
                file.putString("relativePath", relativeDir + displayName);
                files.pushMap(file);
            }
        } catch (Exception error) {
            Log.w(TAG, "查询文件夹失败: " + relativeDir, error);
            skipped[0] += 1;
        }
    }

    private String queryDisplayName(Uri documentUri) {
        try (Cursor cursor = getReactApplicationContext()
                .getContentResolver()
                .query(documentUri, new String[]{Document.COLUMN_DISPLAY_NAME},
                        null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                return cursor.getString(0);
            }
        } catch (Exception ignored) {
            // 显示名只用于提示，查询失败时用默认值。
        }
        return null;
    }

    private static boolean isTextFile(String name) {
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt");
    }

    private static String sanitize(String name) {
        String safe = name == null ? "" : name.trim();
        safe = safe.replaceAll("[\\\\/:*?\"<>|]", "_");
        return safe.isEmpty() ? "file" : safe;
    }
}
