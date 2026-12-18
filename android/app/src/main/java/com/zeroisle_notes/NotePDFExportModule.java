package com.zeroisle_notes;

import android.content.ContentResolver;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.pdf.PdfDocument;
import android.net.Uri;
import android.util.Log;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableArray;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Locale;

/**
 * 视图图片转 PDF（NA-PAGED-07 / NA-CANVAS-05），与 iOS 的
 * ios/NotePDFExportModule.m 同名同参。
 *
 * 为什么自建模块：JS 侧只能拿到 react-native-view-shot 的 PNG 截图，
 * 没有能生成 PDF 的既有依赖（打印模块 TextPrint 走系统面板，不落文件）。
 * 这里把一张或多张图片按 A4（595×842pt）等比居中写入 PDF，文件放
 * cacheDir/pdf-export/ 下，由 JS 交给系统分享面板。
 *
 * 全程在工作线程执行；PdfDocument 必须在 finally 关闭，否则文件句柄泄漏。
 * 图片解码失败或全部为空时明确 reject，不能返回一个空 PDF。
 */
public class NotePDFExportModule extends ReactContextBaseJavaModule {

    private static final String MODULE_NAME = "NotePDFExport";
    private static final String TAG = "NotePDFExportModule";

    /** A4 @72dpi，与 iOS UIGraphicsPDFRenderer 的 bounds 一致。 */
    private static final int PAGE_WIDTH = 595;
    private static final int PAGE_HEIGHT = 842;
    private static final int PAGE_MARGIN = 28;

    public NotePDFExportModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @Override
    public String getName() {
        return MODULE_NAME;
    }

    @ReactMethod
    public void createPdfFromImages(ReadableArray imagePaths, String fileName, Promise promise) {
        if (imagePaths == null || imagePaths.size() == 0) {
            promise.reject("EMPTY_IMAGES", "没有可写入 PDF 的图片");
            return;
        }
        final String resolvedFileName = sanitizeFileName(fileName);
        // ReactMethod 在原生模块队列执行，图片解码和文件写入放到工作线程。
        new Thread(() -> writePdf(imagePaths, resolvedFileName, promise), "NotePDFExport").start();
    }

    private void writePdf(ReadableArray imagePaths, String fileName, Promise promise) {
        File outputDir = new File(getReactApplicationContext().getCacheDir(), "pdf-export");
        if (!outputDir.exists() && !outputDir.mkdirs()) {
            promise.reject("CACHE_UNAVAILABLE", "无法创建 PDF 临时目录");
            return;
        }
        File outputFile = new File(outputDir, fileName);

        PdfDocument document = new PdfDocument();
        try {
            int pageNumber = 1;
            for (int i = 0; i < imagePaths.size(); i++) {
                String rawPath = imagePaths.getString(i);
                Bitmap bitmap = decodeBitmap(rawPath);
                if (bitmap == null) {
                    promise.reject(
                            "IMAGE_DECODE_FAILED",
                            "第 " + (i + 1) + " 张图片无法读取，未生成 PDF");
                    return;
                }
                try {
                    PdfDocument.PageInfo pageInfo = new PdfDocument.PageInfo.Builder(
                            PAGE_WIDTH, PAGE_HEIGHT, pageNumber).create();
                    PdfDocument.Page page = document.startPage(pageInfo);
                    drawBitmapCentered(page.getCanvas(), bitmap);
                    document.finishPage(page);
                    pageNumber++;
                } finally {
                    bitmap.recycle();
                }
            }

            try (FileOutputStream output = new FileOutputStream(outputFile)) {
                document.writeTo(output);
            }
            promise.resolve(outputFile.getAbsolutePath());
        } catch (IOException | RuntimeException error) {
            Log.e(TAG, "writePdf failed", error);
            promise.reject("PDF_EXPORT_FAILED", "PDF 生成失败，请稍后重试", error);
        } finally {
            document.close();
        }
    }

    private void drawBitmapCentered(Canvas canvas, Bitmap bitmap) {
        canvas.drawColor(Color.WHITE);
        int availableWidth = PAGE_WIDTH - PAGE_MARGIN * 2;
        int availableHeight = PAGE_HEIGHT - PAGE_MARGIN * 2;
        float scale = Math.min(
                (float) availableWidth / bitmap.getWidth(),
                (float) availableHeight / bitmap.getHeight());
        float drawWidth = bitmap.getWidth() * scale;
        float drawHeight = bitmap.getHeight() * scale;
        float left = (PAGE_WIDTH - drawWidth) / 2f;
        float top = (PAGE_HEIGHT - drawHeight) / 2f;
        RectF destination = new RectF(left, top, left + drawWidth, top + drawHeight);
        canvas.drawBitmap(
                bitmap, null, destination, new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG));
    }

    private Bitmap decodeBitmap(String rawPath) {
        if (rawPath == null || rawPath.trim().isEmpty()) {
            return null;
        }
        String path = rawPath.trim();
        try {
            if (path.startsWith("content://")) {
                ContentResolver resolver = getReactApplicationContext().getContentResolver();
                try (InputStream input = resolver.openInputStream(Uri.parse(path))) {
                    return input == null ? null : BitmapFactory.decodeStream(input);
                }
            }
            if (path.startsWith("file://")) {
                path = path.substring("file://".length());
            }
            return BitmapFactory.decodeFile(path);
        } catch (IOException | RuntimeException error) {
            Log.w(TAG, "decodeBitmap failed: " + path, error);
            return null;
        }
    }

    /** 与 JS 的 buildSharePdfFileName 保持同一规则，兜底防止空名/路径字符。 */
    private static String sanitizeFileName(String fileName) {
        String safe = fileName == null ? "" : fileName.trim();
        safe = safe.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (safe.isEmpty()) {
            safe = "note";
        }
        if (!safe.toLowerCase(Locale.US).endsWith(".pdf")) {
            safe = safe + ".pdf";
        }
        return safe;
    }
}
