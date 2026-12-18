package com.zeroisle_notes.nativepdf;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.util.Base64;
import android.util.Log;

import com.facebook.react.bridge.ActivityEventListener;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.BaseActivityEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/**
 * PDF 目录、页面缩略图、正文提取与文件操作，与 iOS 的 ios/PDFToolsModule.m 同名同参。
 *
 * 目录：Android 的 PdfRenderer 不提供 outline 解析，getOutline 明确返回
 * supported=false，由 JS 显示「当前平台不支持读取 PDF 目录」，不伪装成空目录。
 *
 * 缩略图：PdfRenderer 逐页渲染到白底 Bitmap，再压成 JPEG base64 返回；不写临时
 * 文件、不申请权限，最多一次 50 页，避免大文档一次撑爆桥内存。
 *
 * 正文提取（NA-SEARCH-12）：Android 没有内置 PDF 文本层读取 API，这里把页面
 * 渲染成 Bitmap 后走 ML Kit 中文文本识别，返回逐页 OCR 文本；扫描件与印刷体都
 * 能覆盖，但不是 PDF 内嵌文本的逐字精确结果，最多 80 页。
 *
 * 打印/另存为（NA-FILE-11）：printPdf 交给系统 PrintManager；savePdfAs 用
 * ACTION_CREATE_DOCUMENT 让用户选择保存位置，再复制当前 PDF。
 *
 * 线程：ReactMethod 在原生模块队列执行；耗时的渲染/OCR/复制放到独立线程，
 * 不阻塞主线程与 JS 桥。
 */
public class PDFToolsModule extends ReactContextBaseJavaModule {

    private static final String MODULE_NAME = "PDFTools";
    private static final String TAG = "PDFToolsModule";
    private static final int REQUEST_SAVE_PDF = 0x50444631;
    private static final int MAX_TEXT_PAGES = 80;

    private final ActivityEventListener activityEventListener;
    private Promise pendingSavePromise;
    private String pendingSaveSourceUri;

    public PDFToolsModule(ReactApplicationContext reactContext) {
        super(reactContext);

        activityEventListener = new BaseActivityEventListener() {
            @Override
            public void onActivityResult(
                    Activity activity,
                    int requestCode,
                    int resultCode,
                    Intent data) {
                if (requestCode != REQUEST_SAVE_PDF) {
                    return;
                }
                Promise promise = pendingSavePromise;
                String sourceUri = pendingSaveSourceUri;
                pendingSavePromise = null;
                pendingSaveSourceUri = null;
                if (promise == null) {
                    return;
                }
                if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
                    promise.reject("CANCELED", "用户取消了另存为");
                    return;
                }
                final Uri destination = data.getData();
                new Thread(() -> {
                    try {
                        copyPdfToUri(sourceUri, destination);
                        WritableMap result = Arguments.createMap();
                        result.putString("uri", destination.toString());
                        promise.resolve(result);
                    } catch (Exception error) {
                        Log.e(TAG, "另存 PDF 失败", error);
                        promise.reject("PDF_SAVE_FAILED", "保存 PDF 失败，请重试", error);
                    }
                }, "PDFTools-saveAs").start();
            }
        };
        reactContext.addActivityEventListener(activityEventListener);
    }

    @Override
    public String getName() {
        return MODULE_NAME;
    }

    @Override
    public void invalidate() {
        getReactApplicationContext().removeActivityEventListener(activityEventListener);
        super.invalidate();
    }

    @ReactMethod
    public void getOutline(String uri, Promise promise) {
        WritableMap result = Arguments.createMap();
        result.putBoolean("supported", false);
        result.putArray("items", Arguments.createArray());
        promise.resolve(result);
    }

    @ReactMethod
    public void getThumbnails(
            String uri,
            int startPage,
            int pageCount,
            int targetWidth,
            Promise promise) {
        if (uri == null || uri.trim().isEmpty()) {
            promise.reject("PDF_URI_EMPTY", "PDF 文件地址为空");
            return;
        }

        int startIndex = Math.max(0, startPage - 1);
        int limit = Math.min(Math.max(1, pageCount), 50);
        int width = Math.min(Math.max(80, targetWidth), 480);

        ParcelFileDescriptor descriptor = null;
        PdfRenderer renderer = null;
        try {
            descriptor = openDescriptor(uri);
            if (descriptor == null) {
                promise.reject("PDF_OPEN_FAILED", "无法读取 PDF 文件");
                return;
            }
            renderer = new PdfRenderer(descriptor);
            int totalPages = renderer.getPageCount();
            if (totalPages <= 0) {
                promise.reject("PDF_EMPTY", "PDF 没有可显示的页面");
                return;
            }
            if (startIndex >= totalPages) {
                promise.resolve(Arguments.createArray());
                return;
            }

            int endIndex = Math.min(totalPages, startIndex + limit);
            WritableArray items = Arguments.createArray();
            for (int index = startIndex; index < endIndex; index++) {
                WritableMap item = renderThumbnail(renderer, index, width);
                if (item != null) {
                    items.pushMap(item);
                }
            }
            promise.resolve(items);
        } catch (SecurityException error) {
            Log.w(TAG, "PDF 受密码保护，无法渲染缩略图", error);
            promise.reject("PDF_ENCRYPTED", "PDF 已加密，暂不支持读取缩略图");
        } catch (Exception error) {
            Log.e(TAG, "生成 PDF 缩略图失败", error);
            promise.reject("PDF_THUMBNAIL_FAILED", "生成 PDF 缩略图失败，请重试", error);
        } finally {
            if (renderer != null) {
                try {
                    renderer.close();
                } catch (Exception ignore) {
                    // 关闭失败不覆盖原始结果。
                }
            }
            if (descriptor != null) {
                try {
                    descriptor.close();
                } catch (IOException ignore) {
                    // 同上。
                }
            }
        }
    }

    /**
     * 逐页提取正文。Android 走 OCR，返回 [{page, text}]（page 为 1 基）。
     * 最多 80 页；加密/损坏文件 reject，空文档返回空数组。
     */
    @ReactMethod
    public void extractText(String uri, Promise promise) {
        if (uri == null || uri.trim().isEmpty()) {
            promise.reject("PDF_URI_EMPTY", "PDF 文件地址为空");
            return;
        }

        new Thread(() -> {
            ParcelFileDescriptor descriptor = null;
            PdfRenderer renderer = null;
            TextRecognizer recognizer = null;
            try {
                descriptor = openDescriptor(uri);
                if (descriptor == null) {
                    promise.reject("PDF_OPEN_FAILED", "无法读取 PDF 文件");
                    return;
                }
                renderer = new PdfRenderer(descriptor);
                int totalPages = renderer.getPageCount();
                if (totalPages <= 0) {
                    promise.resolve(Arguments.createArray());
                    return;
                }

                recognizer = TextRecognition.getClient(
                        new ChineseTextRecognizerOptions.Builder().build());
                int limit = Math.min(totalPages, MAX_TEXT_PAGES);
                WritableArray pages = Arguments.createArray();
                for (int index = 0; index < limit; index++) {
                    String text = recognizePage(renderer, recognizer, index);
                    WritableMap item = Arguments.createMap();
                    item.putInt("page", index + 1);
                    item.putString("text", text == null ? "" : text);
                    pages.pushMap(item);
                }
                promise.resolve(pages);
            } catch (SecurityException error) {
                Log.w(TAG, "PDF 受密码保护，无法提取正文", error);
                promise.reject("PDF_ENCRYPTED", "PDF 已加密，暂不支持提取正文");
            } catch (Exception error) {
                Log.e(TAG, "提取 PDF 正文失败", error);
                promise.reject("PDF_TEXT_FAILED", "提取 PDF 正文失败，请重试", error);
            } finally {
                if (recognizer != null) {
                    try {
                        recognizer.close();
                    } catch (Exception ignore) {
                        // 不覆盖原始结果。
                    }
                }
                if (renderer != null) {
                    try {
                        renderer.close();
                    } catch (Exception ignore) {
                        // 同上。
                    }
                }
                if (descriptor != null) {
                    try {
                        descriptor.close();
                    } catch (IOException ignore) {
                        // 同上。
                    }
                }
            }
        }, "PDFTools-extractText").start();
    }

    /**
     * 调用系统打印面板。打印框架会重新请求页面数据，这里直接把原 PDF
     * 字节写入打印目标，不重新 rasterize。
     */
    @ReactMethod
    public void printPdf(String uri, String jobName, Promise promise) {
        if (uri == null || uri.trim().isEmpty()) {
            promise.reject("PDF_URI_EMPTY", "PDF 文件地址为空");
            return;
        }
        Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "无法获取当前页面");
            return;
        }
        PrintManager printManager =
                (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
        if (printManager == null) {
            promise.reject("PRINT_UNAVAILABLE", "当前设备不支持打印");
            return;
        }

        // 只探测一次可读性；打印框架可能多次请求页面数据，onWrite 每次重新打开源文件，
        // 不能把同一个 ParcelFileDescriptor 跨多次写入复用。
        try {
            ParcelFileDescriptor probe = openDescriptor(uri);
            if (probe == null) {
                promise.reject("PDF_OPEN_FAILED", "无法读取 PDF 文件");
                return;
            }
            closeQuietly(probe);
        } catch (Exception error) {
            promise.reject("PDF_OPEN_FAILED", "无法读取 PDF 文件", error);
            return;
        }

        String name = jobName == null || jobName.trim().isEmpty()
                ? "ZeroIsle 笔记"
                : jobName.trim();
        try {
            PrintDocumentAdapter adapter = new PrintDocumentAdapter() {
                @Override
                public void onLayout(
                        PrintAttributes oldAttributes,
                        PrintAttributes newAttributes,
                        CancellationSignal cancellationSignal,
                        LayoutResultCallback callback,
                        Bundle extras) {
                    if (cancellationSignal != null && cancellationSignal.isCanceled()) {
                        callback.onLayoutCancelled();
                        return;
                    }
                    PrintDocumentInfo info = new PrintDocumentInfo
                            .Builder("zeroisle-note.pdf")
                            .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                            .setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN)
                            .build();
                    callback.onLayoutFinished(info, true);
                }

                @Override
                public void onWrite(
                        PageRange[] pages,
                        ParcelFileDescriptor destination,
                        CancellationSignal cancellationSignal,
                        WriteResultCallback callback) {
                    try (InputStream input = openInputStream(uri);
                         FileOutputStream output =
                                 new FileOutputStream(destination.getFileDescriptor())) {
                        copyStream(input, output);
                        callback.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
                    } catch (Exception error) {
                        Log.e(TAG, "写入打印任务失败", error);
                        callback.onWriteFailed(error.getMessage());
                    }
                }
            };
            printManager.print(name, adapter, null);
            WritableMap result = Arguments.createMap();
            result.putBoolean("completed", true);
            promise.resolve(result);
        } catch (Exception error) {
            Log.e(TAG, "打开系统打印失败", error);
            promise.reject("PRINT_FAILED", "打开系统打印失败，请重试", error);
        }
    }

    /**
     * 另存为：ACTION_CREATE_DOCUMENT 让用户选择保存位置，再复制文件。
     * 用户取消 reject code=CANCELED，JS 侧静默忽略。
     */
    @ReactMethod
    public void savePdfAs(String uri, String fileName, Promise promise) {
        if (uri == null || uri.trim().isEmpty()) {
            promise.reject("PDF_URI_EMPTY", "PDF 文件地址为空");
            return;
        }
        Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "无法获取当前页面");
            return;
        }
        if (pendingSavePromise != null) {
            promise.reject("BUSY", "已有一个另存为请求正在进行");
            return;
        }

        String name = fileName == null || fileName.trim().isEmpty()
                ? "note.pdf"
                : fileName.trim();
        if (!name.toLowerCase(Locale.US).endsWith(".pdf")) {
            name = name + ".pdf";
        }

        try {
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("application/pdf");
            intent.putExtra(Intent.EXTRA_TITLE, name);
            pendingSavePromise = promise;
            pendingSaveSourceUri = uri;
            activity.startActivityForResult(intent, REQUEST_SAVE_PDF);
        } catch (Exception error) {
            pendingSavePromise = null;
            pendingSaveSourceUri = null;
            Log.e(TAG, "打开另存为选择器失败", error);
            promise.reject("PDF_SAVE_FAILED", "打开保存位置选择器失败", error);
        }
    }

    private String recognizePage(
            PdfRenderer renderer,
            TextRecognizer recognizer,
            int pageIndex) {
        PdfRenderer.Page page = null;
        Bitmap bitmap = null;
        try {
            page = renderer.openPage(pageIndex);
            int pageWidth = Math.max(1, page.getWidth());
            int pageHeight = Math.max(1, page.getHeight());
            int width = 1280;
            int height = Math.max(1, Math.round(width * (pageHeight / (float) pageWidth)));
            height = Math.min(height, 2400);

            bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            canvas.drawColor(Color.WHITE);
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);

            InputImage image = InputImage.fromBitmap(bitmap, 0);
            Text result = Tasks.await(
                    recognizer.process(image),
                    30,
                    TimeUnit.SECONDS);
            return result == null ? "" : result.getText();
        } catch (Exception error) {
            Log.w(TAG, "跳过无法识别的 PDF 页面: " + (pageIndex + 1), error);
            return "";
        } finally {
            if (page != null) {
                page.close();
            }
            if (bitmap != null) {
                bitmap.recycle();
            }
        }
    }

    private WritableMap renderThumbnail(PdfRenderer renderer, int pageIndex, int targetWidth) {
        PdfRenderer.Page page = null;
        Bitmap bitmap = null;
        try {
            page = renderer.openPage(pageIndex);
            int pageWidth = Math.max(1, page.getWidth());
            int pageHeight = Math.max(1, page.getHeight());
            int height = Math.max(1, Math.round(targetWidth * (pageHeight / (float) pageWidth)));

            bitmap = Bitmap.createBitmap(targetWidth, height, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            canvas.drawColor(Color.WHITE);
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);

            ByteArrayOutputStream output = new ByteArrayOutputStream();
            boolean compressed = bitmap.compress(Bitmap.CompressFormat.JPEG, 80, output);
            if (!compressed) {
                return null;
            }
            WritableMap item = Arguments.createMap();
            item.putInt("page", pageIndex + 1);
            item.putString("data", Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP));
            item.putString("mime", "image/jpeg");
            item.putInt("width", targetWidth);
            item.putInt("height", height);
            return item;
        } catch (Exception error) {
            Log.w(TAG, "跳过无法渲染的 PDF 页面: " + (pageIndex + 1), error);
            return null;
        } finally {
            if (page != null) {
                page.close();
            }
            if (bitmap != null) {
                bitmap.recycle();
            }
        }
    }

    private void copyPdfToUri(String sourceUri, Uri destination) throws IOException {
        try (InputStream input = openInputStream(sourceUri);
             OutputStream output = getReactApplicationContext()
                     .getContentResolver()
                     .openOutputStream(destination)) {
            if (output == null) {
                throw new IOException("无法写入目标位置");
            }
            copyStream(input, output);
        }
    }

    private InputStream openInputStream(String uri) throws IOException {
        Uri parsed = Uri.parse(uri);
        String scheme = parsed.getScheme();
        if (ContentResolver.SCHEME_CONTENT.equalsIgnoreCase(scheme)) {
            InputStream input = getReactApplicationContext()
                    .getContentResolver()
                    .openInputStream(parsed);
            if (input == null) {
                throw new IOException("无法读取 PDF 文件");
            }
            return input;
        }
        File file = ContentResolver.SCHEME_FILE.equalsIgnoreCase(scheme)
                ? new File(parsed.getPath())
                : new File(uri);
        return new FileInputStream(file);
    }

    private static void copyStream(InputStream input, OutputStream output) throws IOException {
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) {
            output.write(buffer, 0, read);
        }
        output.flush();
    }

    private static void closeQuietly(ParcelFileDescriptor descriptor) {
        if (descriptor == null) {
            return;
        }
        try {
            descriptor.close();
        } catch (IOException ignore) {
            // 已关闭或打印框架提前释放，忽略。
        }
    }

    private ParcelFileDescriptor openDescriptor(String uri) throws IOException {
        Uri parsed = Uri.parse(uri);
        String scheme = parsed.getScheme();
        if (ContentResolver.SCHEME_CONTENT.equalsIgnoreCase(scheme)) {
            return getReactApplicationContext()
                    .getContentResolver()
                    .openFileDescriptor(parsed, "r");
        }
        File file = ContentResolver.SCHEME_FILE.equalsIgnoreCase(scheme)
                ? new File(parsed.getPath())
                : new File(uri);
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }
}
