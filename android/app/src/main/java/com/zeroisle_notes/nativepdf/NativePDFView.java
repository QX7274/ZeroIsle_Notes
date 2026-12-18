package com.zeroisle_notes.nativepdf;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.content.ContentResolver;
import java.io.InputStream;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.util.Log;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.View.OnScrollChangeListener;
import android.widget.FrameLayout;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactContext;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.events.RCTEventEmitter;

import com.github.barteksc.pdfviewer.PDFView;
import com.github.barteksc.pdfviewer.listener.OnDrawListener;
import com.github.barteksc.pdfviewer.listener.OnErrorListener;
import com.github.barteksc.pdfviewer.listener.OnLoadCompleteListener;
import com.github.barteksc.pdfviewer.listener.OnPageChangeListener;
import com.github.barteksc.pdfviewer.listener.OnPageScrollListener;
import com.github.barteksc.pdfviewer.listener.OnTapListener;
import com.github.barteksc.pdfviewer.util.FitPolicy;

import com.zeroisle_notes.TouchTypeDetectionModule;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.facebook.react.bridge.Promise;
import android.graphics.RectF;

// ML Kit
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;


/**
 * 原生 PDF 视图 - 使用 AndroidPdfViewer + 智能手写层架构
 *
 * 核心特性：
 * 1. AndroidPdfViewer - 整体PDF渲染，支持硬件加速
 * 2. DrawingOverlay - 透明手写层，与PDF完美同步
 * 3. 智能触摸识别 - 复用现有的 TouchTypeDetectionModule
 * 4. 流畅缩放体验 - 整体一致的缩放效果
 */
public class NativePDFView extends FrameLayout {

    private static final String TAG = "NativePDFView";

    // 核心组件
    private PDFView pdfView;              // AndroidPdfViewer 主视图
    private DrawingOverlay drawingOverlay; // 智能手写层

    // PDF 状态
    private int currentPage = 0;
    private int totalPages = 0;
    private float currentZoom = 1.0f;

    // 缩放限制
    private static final float MIN_ZOOM = 0.5f;  // 最小缩放50%
    private static final float MAX_ZOOM = 4.0f;  // 最大缩放400%

    // PDF 页面之间的间距（dp），与 fromFile().spacing(10) 保持一致；
    // 覆盖层与手写层计算文档偏移时都要用到，避免两处魔数各写一个值。
    private static final float PDF_PAGE_SPACING = 10f;

    // 缩放事件优化 - 更频繁的报告以提高响应性
    private float lastReportedZoom = 1.0f;
    private static final float ZOOM_REPORT_THRESHOLD = 0.02f; // 2%变化就报告，提高响应性

    // 缩放检查与限制
    private Runnable zoomCheckRunnable = null;
    private boolean isAdjustingZoom = false;

    // 缩放状态跟踪
    private boolean isScaling = false;
    private long lastZoomTime = 0;
    private static final long ZOOM_END_DELAY = 150; // 150ms后认为缩放结束

    // 绘图工具配置
    private String currentTool = "pen";
    private int currentColor = Color.BLACK;
    private float currentStrokeWidth = 2.0f;
    // 手写面板透明度（toolConfig.opacity）：PDF 端此前只把它当未知键丢弃。
    private float currentStrokeOpacity = 1.0f;
    private JSONObject currentToolConfig = new JSONObject();

    // 工具栏覆盖层开关（标尺 / 网格）：由 setToolConfig 的 showRuler / showGrid 下发。
    // 存在外层而不是手写层里，是为了让 PDF 重新加载、手写层重建后仍保留用户的选择；
    // 默认 false —— 老版本 JS 不发这两个键时必须表现为「不画」，而不是凭空多出网格。
    private boolean showRuler = false;
    private boolean showGrid = false;

    // 页面几何缓存（未缩放坐标）：下标 = 页号，pageTops[i] = 第 i 页顶端的文档内 Y 偏移。
    // 加载完成时量一次，供手写层与覆盖层共用；数组为空表示尚未量好，走实时查询兜底。
    private float[] pageWidths = new float[0];
    private float[] pageHeights = new float[0];
    private float[] pageTops = new float[0];

    // 笔迹数据存储（按页面索引）
    private List<List<StrokeData>> pageStrokes = new ArrayList<>();

    public NativePDFView(@NonNull Context context) {
        super(context);
        Log.d(TAG, "初始化 NativePDFView (重构版本)");
        initialize();
    }

    private void initialize() {
        // 1. 创建 AndroidPdfViewer
        pdfView = new PDFView(getContext(), null);
        pdfView.setBackgroundColor(Color.WHITE);

        // 启用硬件加速
        pdfView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        // 配置 PDF 显示参数
        // 注意：android-pdf-viewer 3.2.0-beta.1 的API配置在fromFile()时设置
        // 这里只进行基础配置
        pdfView.setBackgroundColor(Color.WHITE);

        // 添加到容器
        addView(pdfView, new FrameLayout.LayoutParams(
            LayoutParams.MATCH_PARENT,
            LayoutParams.MATCH_PARENT
        ));

        // 2. 创建智能手写层
        drawingOverlay = new DrawingOverlay(getContext());
        // 套索选中集合回传给 JS：此前这条回路完全不存在，
        // 于是 PDF 上的套索只能「高亮 3 秒」，工具栏的选中操作条拿不到任何 id。
        drawingOverlay.setStrokesSelectedListener(new DrawingOverlay.StrokesSelectedListener() {
            @Override
            public void onStrokesSelected(List<String> strokeIds) {
                sendStrokesSelectedEvent(strokeIds);
            }
        });
        addView(drawingOverlay, new FrameLayout.LayoutParams(
            LayoutParams.MATCH_PARENT,
            LayoutParams.MATCH_PARENT
        ));

        // 3. 添加PDFView滚动监听器，确保笔迹实时跟随
        pdfView.setOnScrollChangeListener(new OnScrollChangeListener() {
            @Override
            public void onScrollChange(View v, int scrollX, int scrollY, int oldScrollX, int oldScrollY) {
                // PDF滚动时强制刷新手写层
                if (drawingOverlay != null) {
                    drawingOverlay.forceRefresh();
                }
            }
        });

        Log.d(TAG, "NativePDFView 初始化完成 - 已启用硬件加速和滚动同步");
    }

    /**
     * 从文件路径加载 PDF
     */
    public void loadPDFFromPath(String path) {
        Log.d(TAG, "========================================");
        Log.d(TAG, "开始加载PDF: " + path);
        long startTime = System.currentTimeMillis();

        try {
            File file = new File(path);
            if (!file.exists()) {
                Log.e(TAG, "PDF文件不存在: " + path);
                sendErrorEvent("FILE_NOT_FOUND", "PDF文件不存在: " + path);
                return;
            }

            long fileSize = file.length();
            Log.d(TAG, String.format("文件存在，大小: %d bytes (%.2f MB)",
                fileSize, fileSize / 1024.0 / 1024.0));

            // 使用 AndroidPdfViewer 加载 PDF
            pdfView.fromFile(file)
                .defaultPage(currentPage)
                .enableSwipe(true)              // 启用滑动
                .swipeHorizontal(false)         // 垂直滑动
                .enableDoubletap(true)          // 启用双击缩放
                .spacing(10)                    // 页面间距
                .enableAnnotationRendering(false) // 禁用注释渲染
                .password(null)                 // 无密码
                .scrollHandle(null)             // 无滚动条
                .enableAntialiasing(true)       // 启用抗锯齿
                .pageFitPolicy(FitPolicy.WIDTH) // 适应宽度
                // Note: minZoom/maxZoom not available in this version
                // Zoom limiting is handled in onDraw callback instead
                .onLoad(new OnLoadCompleteListener() {
                    @Override
                    public void loadComplete(int nbPages) {
            long loadTime = System.currentTimeMillis() - startTime;
                        totalPages = nbPages;
                        Log.d(TAG, String.format("PDF加载完成，总页数: %d，耗时: %dms", totalPages, loadTime));

            // 初始化笔迹列表
            pageStrokes.clear();
            for (int i = 0; i < totalPages; i++) {
                pageStrokes.add(new ArrayList<StrokeData>());
            }

                        // 页面尺寸/偏移只在这里量一次：覆盖层按每页绘制，
                        // 若放到 onDraw 里实时查询会变成每帧上百次 JNI。
                        measurePageGeometry(totalPages);

                        // 通知手写层PDF已加载
                        drawingOverlay.onPDFLoaded(totalPages);

                        // 设置初始缩放100%（居中显示）
            post(new Runnable() {
                @Override
                public void run() {
                                pdfView.zoomTo(1.0f);
                                currentZoom = 1.0f;
                                Log.d(TAG, "PDF已设置为100%缩放（居中显示）");
                            }
                        });

                        // 发送就绪事件
                        sendReadyEvent(totalPages);
                        sendHistoryStateChangeEvent(false, false);
                    }
                })
                .onPageChange(new OnPageChangeListener() {
                    @Override
                    public void onPageChanged(int page, int pageCount) {
                        currentPage = page;
                        Log.d(TAG, String.format("页面切换: %d/%d", page, pageCount));

                        // ✅ 确保页面索引同步到DrawingOverlay
                        drawingOverlay.onPageChanged(page);

                        sendPageChangeEvent(page);
                        emitHistoryStateChangeFromOverlay();
                    }
                })
                .onPageScroll(new OnPageScrollListener() {
                    @Override
                    public void onPageScrolled(int page, float positionOffset) {
                        // PDF滚动时同步手写层
                        // ✅ 更新当前页面索引并同步到DrawingOverlay
                        // 当positionOffset > 0.5时，认为用户已经切换到下一页
                        int displayPage = positionOffset > 0.5f ? page + 1 : page;
                        if (displayPage != currentPage && displayPage >= 0 && displayPage < totalPages) {
                            currentPage = displayPage;
                            drawingOverlay.onPageChanged(displayPage);
                            Log.d(TAG, String.format("页面切换确认: %d -> %d (偏移=%.2f)", page, displayPage, positionOffset));
                        }
                        // 强制重绘以跟随滚动
                        drawingOverlay.invalidate();
                        Log.d(TAG, String.format("PDF滚动: 页面=%d, 偏移=%.2f, 当前页=%d", page, positionOffset, currentPage));
                    }
                })
                .onError(new OnErrorListener() {
                    @Override
                    public void onError(Throwable t) {
                        Log.e(TAG, "加载PDF失败", t);
                        sendErrorEvent("LOAD_FAILED", "加载PDF失败: " + t.getMessage());
                    }
                })
                .onDraw(new OnDrawListener() {
                    @Override
                    public void onLayerDrawn(Canvas canvas, float pageWidth, float pageHeight, int displayedPage) {
                        // PDF绘制时同步缩放信息
                        float zoom = pdfView.getZoom();

                        // 检查是否需要限制缩放（但不在绘制过程中调整）
                        if (!isAdjustingZoom && (zoom < MIN_ZOOM || zoom > MAX_ZOOM)) {
                            // 延迟调整缩放，避免在绘制过程中修改状态
                            final float currentZoomValue = zoom;
                            if (zoomCheckRunnable != null) {
                                removeCallbacks(zoomCheckRunnable);
                            }
                            zoomCheckRunnable = new Runnable() {
                                @Override
                                public void run() {
                                    float clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, currentZoomValue));
                                    isAdjustingZoom = true;
                                    pdfView.zoomTo(clampedZoom);
                                    currentZoom = clampedZoom;
                                    drawingOverlay.onZoomChanged(clampedZoom);
                                    drawingOverlay.forceRefresh(); // ✅ 强制刷新笔迹
                                    isAdjustingZoom = false;
                                    Log.d(TAG, String.format("缩放已限制: %.0f%% -> %.0f%%",
                                        currentZoomValue * 100, clampedZoom * 100));
                                }
                            };
                            postDelayed(zoomCheckRunnable, 50); // 50ms延迟
                        }

                        // 始终更新内部缩放值，确保笔迹实时跟随
                        boolean zoomChanged = Math.abs(currentZoom - zoom) > 0.001f;
                        currentZoom = zoom;
                        drawingOverlay.onZoomChanged(zoom);

                        // ✅ 如果缩放真的发生了变化，强制刷新笔迹层
                        if (zoomChanged) {
                            drawingOverlay.forceRefresh();
                            Log.d(TAG, String.format("缩放实时更新: %.0f%% -> 笔迹已同步", zoom * 100));
                        }

                        // 检查缩放变化并更新状态
                        boolean zoomReportChanged = Math.abs(zoom - lastReportedZoom) > ZOOM_REPORT_THRESHOLD;
                        if (zoomReportChanged) {
                            lastReportedZoom = zoom;
                            lastZoomTime = System.currentTimeMillis();

                            // 如果之前没有在缩放，现在开始缩放
                            if (!isScaling) {
                                isScaling = true;
                                sendZoomChangeEvent(zoom, true); // 发送缩放开始事件
                                Log.d(TAG, String.format("缩放开始: %.0f%%", zoom * 100));
                            } else {
                                // 正在缩放中，发送缩放进行中事件
                                sendZoomChangeEvent(zoom, true);
                                Log.d(TAG, String.format("缩放进行中: %.0f%%", zoom * 100));
                            }
                        }

                        // 检查缩放是否结束（延迟检查）
                        if (isScaling && (System.currentTimeMillis() - lastZoomTime) > ZOOM_END_DELAY) {
                            isScaling = false;
                            sendZoomChangeEvent(zoom, false); // 发送缩放结束事件
                            Log.d(TAG, String.format("缩放结束: %.0f%%", zoom * 100));
                        }
                    }
                })
                .load();

            Log.d(TAG, "========================================");

            } catch (Exception e) {
            Log.e(TAG, "加载PDF时发生错误", e);
            sendErrorEvent("UNKNOWN_ERROR", "未知错误: " + e.getMessage());
        }
    }

    /**
     * 从 URI 加载 PDF
     */
    public void loadPDFFromURI(String uri) {
        if (uri.startsWith("file://")) {
            loadPDFFromPath(uri.substring(7));
        } else {
            sendErrorEvent("UNSUPPORTED_URI", "只支持 file:// URIs");
        }
    }

    /**
     * 跳转到指定页面
     */
    public void setCurrentPage(int page) {
        if (page >= 0 && page < totalPages) {
            currentPage = page;
            pdfView.jumpTo(page, false);
            Log.d(TAG, String.format("跳转到页面: %d", page));
        }
    }

    /**
     * 设置缩放级别（带限制）
     */
    public void setZoom(float zoom) {
        float clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
        if (Math.abs(zoom - clampedZoom) > 0.01f) {
            Log.d(TAG, String.format("缩放请求被限制: %.0f%% -> %.0f%%",
                zoom * 100, clampedZoom * 100));
        }
        pdfView.zoomTo(clampedZoom);
        currentZoom = clampedZoom;
        Log.d(TAG, String.format("设置缩放: %.0f%%", clampedZoom * 100));
    }

    /**
     * 获取当前缩放级别
     */
    public float getZoom() {
        return currentZoom;
    }

    /**
     * 获取最小缩放级别
     */
    public float getMinZoom() {
        return MIN_ZOOM;
    }

    /**
     * 获取最大缩放级别
     */
    public float getMaxZoom() {
        return MAX_ZOOM;
    }

    // ==================== 绘图工具设置 ====================

    public void setDrawingTool(String tool) {
        this.currentTool = tool;
        drawingOverlay.setCurrentTool(tool);
        Log.d(TAG, "设置绘图工具: " + tool);
    }

    public void setDrawingColor(String color) {
        this.currentColor = Color.parseColor(color);
        drawingOverlay.setCurrentColor(currentColor);
        Log.d(TAG, "设置绘图颜色: " + color);
    }

    public void setDrawingWidth(float width) {
        this.currentStrokeWidth = width;
        drawingOverlay.setCurrentStrokeWidth(width);
        Log.d(TAG, "设置绘图宽度: " + width);
    }

    public void setToolConfig(String configJson) {
        try {
            JSONObject config = new JSONObject(configJson);
            this.currentToolConfig = config;
            drawingOverlay.setToolConfig(config);

            // 标尺/网格是手写层上的覆盖层，必须让手写层知道开关并重绘：
            // 关闭时 onDraw 会直接 return，因此不会留下上一次绘制的残影。
            boolean nextShowRuler = config.optBoolean("showRuler", false);
            boolean nextShowGrid = config.optBoolean("showGrid", false);
            boolean overlayChanged = nextShowRuler != this.showRuler || nextShowGrid != this.showGrid;
            this.showRuler = nextShowRuler;
            this.showGrid = nextShowGrid;
            if (overlayChanged) {
                drawingOverlay.setOverlayVisibility(nextShowRuler, nextShowGrid);
            }

            Log.d(TAG, "设置工具配置: " + configJson);
        } catch (JSONException e) {
            Log.e(TAG, "解析工具配置失败", e);
        }
    }

    /**
     * 当前页面顶端在整个 PDF 文档中的未缩放 Y 偏移（前面所有页面高度 + 页间距）。
     *
     * 手写层、标尺与网格都必须用同一个偏移量，否则覆盖层会和页面错位；
     * 单独抽出来的目的就是让三处共用一份计算，不再各自抄一遍循环。
     * 计算过程放在 try/catch 里：PDF 尚未 load 完成时 getPageSize 会抛异常，
     * 此时返回 0（覆盖层退化为相对文档顶部绘制）比整帧崩掉更安全。
     */
    private float computePageOffsetY(int pageIndex) {
        if (pageIndex <= 0) {
            return 0;
        }
        // 缓存命中直接返回，避免 onDraw 每帧都对每页做一次 JNI 查询
        if (pageIndex < pageTops.length) {
            return pageTops[pageIndex];
        }

        float offsetY = 0;
        try {
            for (int i = 0; i < pageIndex; i++) {
                offsetY += pdfView.getPageSize(i).getHeight();
                offsetY += PDF_PAGE_SPACING; // 与 fromFile().spacing(...) 保持一致
            }
        } catch (Exception e) {
            Log.w(TAG, "计算页面偏移失败，覆盖层退化为文档顶部对齐", e);
            return 0;
        }
        return offsetY;
    }

    /**
     * 一次性量好每页的未缩放尺寸与文档内偏移。
     *
     * 覆盖层要按「每一页」而不是「当前页」绘制：PDF 是连续滚动的，只画当前页会在
     * 页间距与相邻页留出空白带，滚动时肉眼可见覆盖层断掉。而逐页绘制若每帧调用
     * getPageSize() 会退化成成百上千次 JNI，所以在加载完成时量一次、之后只做算术。
     * 任何一页量不出来（pdfium 尚未就绪）就整体放弃缓存，由 computePageOffsetY
     * 的实时分支兜底，宁可慢也不画错。
     */
    private void measurePageGeometry(int pages) {
        if (pages <= 0) {
            pageWidths = new float[0];
            pageHeights = new float[0];
            pageTops = new float[0];
            return;
        }

        float[] widths = new float[pages];
        float[] heights = new float[pages];
        float[] tops = new float[pages];
        float top = 0;

        try {
            for (int i = 0; i < pages; i++) {
                widths[i] = pdfView.getPageSize(i).getWidth();
                heights[i] = pdfView.getPageSize(i).getHeight();
                // 量到 0 说明 pdfium 还没把这一页的尺寸准备好（loadComplete 回调
                // 早于页面布局完成时会出现）。此时必须整体放弃缓存：缓存数组一旦
                // 填满，pageWidthOf/computePageOffsetY 就会一直命中这些 0，
                // 覆盖层会被静默跳过，而且再也不会自愈。
                if (widths[i] <= 0 || heights[i] <= 0) {
                    Log.w(TAG, String.format("第 %d 页尺寸尚未就绪(%.1f x %.1f)，覆盖层退回实时计算",
                        i, widths[i], heights[i]));
                    pageWidths = new float[0];
                    pageHeights = new float[0];
                    pageTops = new float[0];
                    return;
                }
                tops[i] = top;
                top += heights[i] + PDF_PAGE_SPACING;
            }
        } catch (Exception e) {
            Log.w(TAG, "页面尺寸测量失败，覆盖层退回实时计算", e);
            pageWidths = new float[0];
            pageHeights = new float[0];
            pageTops = new float[0];
            return;
        }

        pageWidths = widths;
        pageHeights = heights;
        pageTops = tops;
    }

    private float pageWidthOf(int index) {
        if (index >= 0 && index < pageWidths.length) {
            return pageWidths[index];
        }
        try {
            return pdfView.getPageSize(index).getWidth();
        } catch (Exception e) {
            return 0;
        }
    }

    private float pageHeightOf(int index) {
        if (index >= 0 && index < pageHeights.length) {
            return pageHeights[index];
        }
        try {
            return pdfView.getPageSize(index).getHeight();
        } catch (Exception e) {
            return 0;
        }
    }

    // ==================== 其他功能 ====================

    public void recognizeHandwriting(String strokeId) {
        Log.d(TAG, "recognizeHandwriting 尚未实现: " + strokeId);
    }

    /**
     * 插入文本注释。
     *
     * 此前这里只有一行 Log.d —— 用户在 PDF 上点「添加文本」并确认后**什么都不会发生**，
     * 是工具栏里最典型的「界面在、功能没有」。现在把文本按样式转成一条真实笔迹
     * （路径化后与其它笔迹同一条绘制/撤销/导出链路），用户可见、可撤销。
     *
     * @param styleJson 样式 JSON：fontSize/color/bold/italic/underline/alignment，
     *                  以及可选的 x/y（页面坐标；不传则落在页面中心）
     */
    public void addTextAnnotation(String text, String styleJson) {
        if (drawingOverlay != null) {
            drawingOverlay.addTextAnnotation(text, styleJson);
            emitHistoryStateChangeFromOverlay();
        }
    }

    /** 兼容旧签名：不带样式时按默认样式插入。 */
    public void addTextAnnotation(String text) {
        addTextAnnotation(text, null);
    }

    /**
     * 导入保存的注释数据
     */
    public void importAnnotations(String annotationsJson) {
        try {
            Log.d(TAG, "开始导入PDF笔迹数据...");
            Log.d(TAG, "接收到的JSON数据长度: " + annotationsJson.length());
            Log.d(TAG, "接收到的JSON数据预览: " + annotationsJson.substring(0, Math.min(200, annotationsJson.length())) + "...");

            JSONObject annotationsData = new JSONObject(annotationsJson);
            int savedTotalPages = annotationsData.getInt("totalPages");
            Log.d(TAG, "解析的totalPages: " + savedTotalPages + ", 当前PDF总页数: " + totalPages);

            if (savedTotalPages != totalPages) {
                Log.w(TAG, String.format("警告: 保存的页数(%d)与当前PDF页数(%d)不匹配",
                    savedTotalPages, totalPages));
            }

            org.json.JSONArray pagesArray = annotationsData.getJSONArray("pages");
            int importedStrokes = 0;

            for (int i = 0; i < pagesArray.length(); i++) {
                org.json.JSONObject pageData = pagesArray.getJSONObject(i);
                int pageIndex = pageData.getInt("page");

                if (pageIndex >= 0 && pageIndex < totalPages) {
                    org.json.JSONArray strokesArray = pageData.getJSONArray("strokes");
                    List<StrokeData> pageStrokesList = pageStrokes.get(pageIndex);

                    for (int j = 0; j < strokesArray.length(); j++) {
                        org.json.JSONObject strokeObj = strokesArray.getJSONObject(j);

                        // 重建Paint对象
                        Paint paint = new Paint();
                        paint.setColor(strokeObj.getInt("color"));
                        paint.setStrokeWidth((float) strokeObj.getDouble("strokeWidth"));
                        paint.setAlpha(strokeObj.getInt("alpha"));
                        // 形状填充必须一起持久化：旧文件没有 fill 键，按描边还原，
                        // 不能把已填充的形状静默变成空心轮廓。
                        paint.setStyle(strokeObj.optBoolean("fill", false)
                            ? Paint.Style.FILL
                            : Paint.Style.STROKE);
                        paint.setStrokeCap(Paint.Cap.ROUND);
                        paint.setStrokeJoin(Paint.Join.ROUND);
                        paint.setAntiAlias(true);

                        // 重建Path对象
                        String pathData = strokeObj.getString("pathData");
                        Path path = deserializePathFromString(pathData);

                        // 创建StrokeData并添加到列表
                        StrokeData stroke = new StrokeData(
                            path,
                            paint,
                            strokeObj.getString("id"),
                            strokeObj.getString("toolType")
                        );

                        pageStrokesList.add(stroke);
                        importedStrokes++;
                    }

                    Log.d(TAG, String.format("页面 %d: 导入 %d 个笔迹",
                        pageIndex, strokesArray.length()));
                }
            }

            // 刷新绘制
            if (drawingOverlay != null) {
                drawingOverlay.invalidate();
            }

            Log.d(TAG, String.format("PDF笔迹数据导入成功，总计导入 %d 个笔迹", importedStrokes));

        } catch (Exception e) {
            Log.e(TAG, "导入PDF注释失败", e);
            sendErrorEvent("IMPORT_FAILED", "导入PDF注释失败: " + e.getMessage());
        }
    }

    public void exportPDF(String outputPath) {
        try {
            Log.d(TAG, "开始导出PDF笔迹数据...");

            // ✅ 序列化所有页面的笔迹数据
            JSONObject annotationsData = new JSONObject();
            annotationsData.put("version", "1.0");
            annotationsData.put("totalPages", totalPages);

            org.json.JSONArray pagesArray = new org.json.JSONArray();
            for (int pageIndex = 0; pageIndex < totalPages; pageIndex++) {
                org.json.JSONObject pageData = new org.json.JSONObject();
                pageData.put("page", pageIndex);

                List<StrokeData> strokes = pageStrokes.get(pageIndex);
                org.json.JSONArray strokesArray = new org.json.JSONArray();

                for (StrokeData stroke : strokes) {
                    org.json.JSONObject strokeObj = new org.json.JSONObject();
                    strokeObj.put("id", stroke.id);
                    strokeObj.put("toolType", stroke.toolType);
                    strokeObj.put("color", stroke.paint.getColor());
                    strokeObj.put("strokeWidth", stroke.paint.getStrokeWidth());
                    strokeObj.put("alpha", stroke.paint.getAlpha());
                    // 形状的填充状态是用户可见属性，必须随笔迹一起导出，
                    // 否则保存/重新打开后填充形状会退回空心轮廓。
                    strokeObj.put("fill", stroke.paint.getStyle() == Paint.Style.FILL);

                    // 序列化Path数据（简化版 - 只保存关键点）
                    strokeObj.put("pathData", serializePathToString(stroke.path));

                    strokesArray.put(strokeObj);
                }

                pageData.put("strokes", strokesArray);
                pageData.put("strokeCount", strokes.size());
                pagesArray.put(pageData);

                Log.d(TAG, String.format("页面 %d: %d 个笔迹", pageIndex, strokes.size()));
            }

            annotationsData.put("pages", pagesArray);

            // 发送导出完成事件，包含序列化的笔迹数据
            WritableMap event = Arguments.createMap();
            event.putString("outputPath", outputPath);
            event.putString("annotationsData", annotationsData.toString());
            event.putBoolean("success", true);
            sendEvent("onExportComplete", event);

            Log.d(TAG, "PDF笔迹数据导出成功，总计 " + annotationsData.getJSONArray("pages").length() + " 页");

        } catch (Exception e) {
            Log.e(TAG, "导出PDF失败", e);
            sendErrorEvent("EXPORT_FAILED", "导出PDF失败: " + e.getMessage());
        }
    }

    /**
     * 将Path序列化为字符串（使用点坐标数组）
     */
    private String serializePathToString(Path path) {
        try {
            android.graphics.PathMeasure pathMeasure = new android.graphics.PathMeasure(path, false);
            float length = pathMeasure.getLength();

            if (length == 0) {
                return "";
            }

            // 采样路径点（每5个像素采样一个点）
            int numPoints = Math.max(2, (int) (length / 5.0f));
            StringBuilder pathData = new StringBuilder();
            float[] pos = new float[2];

            for (int i = 0; i < numPoints; i++) {
                float distance = (length * i) / (numPoints - 1);
                if (pathMeasure.getPosTan(distance, pos, null)) {
                    if (i > 0) {
                        pathData.append(",");
                    }
                    pathData.append(String.format("%.2f,%.2f", pos[0], pos[1]));
                }
            }

            return pathData.toString();
        } catch (Exception e) {
            Log.e(TAG, "序列化Path失败", e);
            return "";
        }
    }

    /**
     * 从字符串反序列化Path
     */
    private Path deserializePathFromString(String pathData) {
        Path path = new Path();

        if (pathData == null || pathData.isEmpty()) {
            return path;
        }

        try {
            String[] points = pathData.split(",");
            if (points.length >= 2) {
                // 第一个点使用moveTo
                float x = Float.parseFloat(points[0]);
                float y = Float.parseFloat(points[1]);
                path.moveTo(x, y);

                // 后续点使用lineTo
                for (int i = 2; i < points.length; i += 2) {
                    if (i + 1 < points.length) {
                        x = Float.parseFloat(points[i]);
                        y = Float.parseFloat(points[i + 1]);
                        path.lineTo(x, y);
                    }
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "反序列化Path失败", e);
        }

        return path;
    }

    public void setPendingPath(String path) {
        Log.d(TAG, "设置待加载路径: " + path);
        post(() -> {
            loadPDFFromPath(path);
        });
    }

    // ==================== 撤销/重做/清除功能 ====================

    public void undo() {
        if (drawingOverlay != null) {
            drawingOverlay.undo();
            emitHistoryStateChangeFromOverlay();
        }
    }

    public void redo() {
        if (drawingOverlay != null) {
            drawingOverlay.redo();
            emitHistoryStateChangeFromOverlay();
        }
    }

    public void clear(String clearType) {
        if (drawingOverlay != null) {
            drawingOverlay.clear(clearType);
            emitHistoryStateChangeFromOverlay();
        }
    }

    public void lassoSelect(String selectionData) {
        if (drawingOverlay != null) {
            drawingOverlay.lassoSelect(selectionData);
        }
    }

    public void lassoComplete(String completionData) {
        if (drawingOverlay != null) {
            drawingOverlay.lassoComplete(completionData);
        }
    }

    public void addImage(String imageUri) {
        addImage(imageUri, null);
    }

    /**
     * 插入图片，并应用 {@code metaJson} 里的元数据。
     *
     * 此前 Manager 只转 uri，JS 下发的元数据在桥这一层就被丢掉，
     * 原生只能按解码出的位图像素猜宽高比、也无法感知超大原图。
     *
     * @param metaJson JS 实际下发的字段：width / height / fileName / fileSize
     */
    public void addImage(String imageUri, String metaJson) {
        if (drawingOverlay != null) {
            drawingOverlay.addImage(imageUri, metaJson);
        }
    }

    // ==================== 选中笔迹操作（与分页/无限画布同款协议） ====================

    public void deleteSelectedStrokes(String strokeIdsJson) {
        if (drawingOverlay != null) {
            drawingOverlay.deleteSelectedStrokes(strokeIdsJson);
            emitHistoryStateChangeFromOverlay();
        }
    }

    public void duplicateSelectedStrokes(String strokeIdsJson, float dx, float dy) {
        if (drawingOverlay != null) {
            drawingOverlay.duplicateSelectedStrokes(strokeIdsJson, dx, dy);
            emitHistoryStateChangeFromOverlay();
        }
    }

    public void moveSelectedStrokes(String strokeIdsJson, float dx, float dy) {
        if (drawingOverlay != null) {
            drawingOverlay.moveSelectedStrokes(strokeIdsJson, dx, dy);
            emitHistoryStateChangeFromOverlay();
        }
    }

    public void clearStrokeSelection() {
        if (drawingOverlay != null) {
            drawingOverlay.clearStrokeSelection();
        }
    }

    /**
     * 重置视口：PDF 没有「无限画布式视口」，重置就是回到第 1 页并恢复 1.0 缩放。
     * 此前 JS 协议里的 resetViewport 在 PDF 上没有对应命令，
     * 是一条「协议里写着、原生完全没实现」的死接线。
     */
    public void resetViewport() {
        setZoom(1.0f);
        // 回到第 1 页：setCurrentPage 的入参是 0 基页码
        setCurrentPage(0);
    }

    public void cleanup() {
        if (pdfView != null) {
            pdfView.recycle();
        }
        if (drawingOverlay != null) {
            drawingOverlay.cleanup();
        }
    }

    // ==================== 事件发送 ====================

    private void sendReadyEvent(int totalPages) {
        WritableMap event = Arguments.createMap();
        event.putInt("totalPages", totalPages);
        sendEvent("onReady", event);
    }

    /** 套索选中集合事件（载荷与分页/无限画布一致：strokeIds + count）。 */
    private void sendStrokesSelectedEvent(List<String> strokeIds) {
        WritableMap event = Arguments.createMap();
        WritableArray ids = Arguments.createArray();
        if (strokeIds != null) {
            for (String id : strokeIds) {
                ids.pushString(id);
            }
        }
        event.putArray("strokeIds", ids);
        event.putInt("count", strokeIds == null ? 0 : strokeIds.size());
        sendEvent("onStrokesSelected", event);
    }

    private void sendErrorEvent(String code, String message) {
        WritableMap event = Arguments.createMap();
        event.putString("code", code);
        event.putString("message", message);
        sendEvent("onError", event);
    }

    private void sendPageChangeEvent(int page) {
        WritableMap event = Arguments.createMap();
        event.putInt("page", page);
        sendEvent("onPageChange", event);
    }

    private void sendZoomChangeEvent(float zoom, boolean isScaling) {
        WritableMap event = Arguments.createMap();
        event.putDouble("zoom", zoom);
        event.putBoolean("isScaling", isScaling);
        sendEvent("onZoomChange", event);
    }

    private void sendHistoryStateChangeEvent(boolean canUndo, boolean canRedo) {
        WritableMap event = Arguments.createMap();
        event.putBoolean("canUndo", canUndo);
        event.putBoolean("canRedo", canRedo);
        sendEvent("onHistoryStateChange", event);
    }

    private void emitHistoryStateChangeFromOverlay() {
        if (drawingOverlay != null) {
            sendHistoryStateChangeEvent(drawingOverlay.canUndo(), drawingOverlay.canRedo());
        }
    }

    private void sendStrokeCommittedEvent(String strokeId) {
        WritableMap event = Arguments.createMap();
        event.putString("strokeId", strokeId);

        // ✅ 添加完整的笔迹数据，以便 JavaScript 端可以保存
        try {
            // 从当前页面的笔迹列表中找到对应的笔迹
            if (currentPage >= 0 && currentPage < pageStrokes.size()) {
                List<StrokeData> strokes = pageStrokes.get(currentPage);
                for (StrokeData stroke : strokes) {
                    if (stroke.id.equals(strokeId)) {
                        // 序列化笔迹数据
                        event.putString("pathData", serializePathToString(stroke.path));
                        event.putInt("color", stroke.paint.getColor());
                        event.putDouble("strokeWidth", stroke.paint.getStrokeWidth());
                        event.putInt("alpha", stroke.paint.getAlpha());
                        event.putString("toolType", stroke.toolType);
                        break;
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "添加笔迹数据到事件失败", e);
        }

        sendEvent("onStrokeCommitted", event);
    }

    private void sendEvent(String eventName, WritableMap params) {
        try {
            ReactContext reactContext = (ReactContext) getContext();
            if (reactContext != null) {
                reactContext.getJSModule(RCTEventEmitter.class)
                    .receiveEvent(getId(), eventName, params);
            }
        } catch (Exception e) {
            Log.e(TAG, "发送事件失败: " + eventName, e);
        }
    }

    // ==================== 智能手写层 ====================

    /**
     * 智能手写层 - 透明Canvas，叠加在PDF上方
     *
     * 核心特性：
     * 1. 透明背景，不影响PDF显示
     * 2. 智能触摸识别（复用 TouchTypeDetectionModule）
     * 3. 与PDF缩放完美同步
     * 4. 硬件加速绘制
     */
    private class DrawingOverlay extends View {

        // 当前绘制状态
        private Path currentPath;
        private Paint currentPaint;
        private String currentStrokeId;
        private float lastPressure = 1.0f;
        private float lastPdfX = Float.NaN;
        private float lastPdfY = Float.NaN;

        // 触摸类型检测
        private String currentTouchType = TouchTypeDetectionModule.TOUCH_TYPE_UNKNOWN;
        private boolean isStylusMode = false;

        // PDF 同步状态
        private int pdfTotalPages = 0;
        private int pdfCurrentPage = 0;
        private float pdfZoom = 1.0f;
        // 每页重做栈
        private List<List<StrokeData>> redoStacks = new ArrayList<>();

        // 撤销栈（按页持有）。此前只有 redoStacks，undo 硬编码成「移除当前页最后一条」，
        // 于是「批量删除选中笔迹」这类操作根本回不去（删 3 条要点 3 次撤销，
        // 而且删掉的中间那条还会被重做栈顺序搞乱）。
        // 与分页/无限画布统一成同一套历史动作模型：每条动作记下被改动的笔迹与原下标。
        private List<List<HistoryAction>> undoStacks = new ArrayList<>();

        /**
         * 历史动作。ADD/REMOVE 记单条，ADD_BATCH/REMOVE_BATCH 记一次批量（删除/复制选中笔迹），
         * CLEAR 记一次清空（带整页快照）。下标一律是「动作发生前」的位置，撤销时按升序插回，
         * 笔迹层次才和操作前一致。
         */
        private static class HistoryAction {
            enum Type { ADD, REMOVE, ADD_BATCH, REMOVE_BATCH, CLEAR }

            final Type type;
            final StrokeData stroke;
            final int index;
            final List<StrokeData> batchStrokes;
            final List<Integer> batchIndices;
            final List<StrokeData> clearedStrokes;

            HistoryAction(Type type, StrokeData stroke, int index) {
                this.type = type;
                this.stroke = stroke;
                this.index = index;
                this.batchStrokes = null;
                this.batchIndices = null;
                this.clearedStrokes = null;
            }

            HistoryAction(Type type, List<StrokeData> batchStrokes, List<Integer> batchIndices) {
                this.type = type;
                this.stroke = null;
                this.index = -1;
                this.batchStrokes = batchStrokes;
                this.batchIndices = batchIndices;
                this.clearedStrokes = null;
            }

            HistoryAction(List<StrokeData> clearedStrokes) {
                this.type = Type.CLEAR;
                this.stroke = null;
                this.index = -1;
                this.batchStrokes = null;
                this.batchIndices = null;
                this.clearedStrokes = clearedStrokes;
            }
        }

        // ✅ 缩放手势检测器
        private ScaleGestureDetector scaleDetector;

        // 覆盖层开关与画笔：由外层 NativePDFView.setToolConfig 同步进来。
        // 画笔做成成员，避免 onDraw 里每帧 new Paint（标尺每帧要画上百根刻度线）。
        private boolean overlayShowRuler = false;
        private boolean overlayShowGrid = false;
        private final Paint gridPaint = new Paint();
        private final Paint rulerTickPaint = new Paint();
        private final Paint rulerTextPaint = new Paint(Paint.ANTI_ALIAS_FLAG);

        // 橡皮擦相关
        private List<String> erasedStrokeIds = new ArrayList<>();

        // 套索选择相关
        private Path lassoPath;
        private Paint lassoPaint;
        private List<String> selectedStrokeIds = new ArrayList<>();

        // 形状工具相关
        private float shapeStartX, shapeStartY;
        private String currentShape = "line";
        /** 形状填充开关：由 setToolConfig 的 fill 下发，语义与 paged 的 shapeFillEnabled 一致。 */
        private boolean shapeFillEnabled = false;

        // 激光笔相关
        private Path laserPath;
        private Paint laserPaint;
        private android.os.Handler laserHandler = new android.os.Handler();

        public DrawingOverlay(Context context) {
            super(context);
            setWillNotDraw(false);
            setBackgroundColor(Color.TRANSPARENT);

            // 启用硬件加速
            setLayerType(View.LAYER_TYPE_HARDWARE, null);

            // ✅ 初始化缩放手势检测器
            scaleDetector = new ScaleGestureDetector(context, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                @Override
                public boolean onScale(ScaleGestureDetector detector) {
                    // 缩放时强制刷新绘制
                    invalidate();
                    Log.d(TAG, String.format("DrawingOverlay检测到缩放手势: 缩放因子=%.2f", detector.getScaleFactor()));
                    return true;
                }

                @Override
                public boolean onScaleBegin(ScaleGestureDetector detector) {
                    Log.d(TAG, "DrawingOverlay缩放手势开始");
                    return true;
                }

                @Override
                public void onScaleEnd(ScaleGestureDetector detector) {
                    Log.d(TAG, "DrawingOverlay缩放手势结束");
                    // 缩放结束时强制刷新，确保笔迹完全同步
                    invalidate();
                }
            });

            Log.d(TAG, "DrawingOverlay 初始化完成 - 已启用硬件加速和缩放检测");
        }

        public void onPDFLoaded(int totalPages) {
            this.pdfTotalPages = totalPages;
            Log.d(TAG, "DrawingOverlay: PDF已加载，总页数: " + totalPages);
            // 初始化重做栈与撤销栈
            redoStacks.clear();
            undoStacks.clear();
            for (int i = 0; i < totalPages; i++) {
                redoStacks.add(new ArrayList<StrokeData>());
                undoStacks.add(new ArrayList<HistoryAction>());
            }
        }

        public void onPageChanged(int page) {
            this.pdfCurrentPage = page;

            // ✅ 页面切换时清理当前绘制状态，避免跨页面绘制问题
            if (currentPath != null) {
                Log.d(TAG, "页面切换时清理当前绘制状态");
                currentPath = null;
                currentPaint = null;
                currentStrokeId = null;
            }

            // ✅ 确保页面索引有效且与主视图同步
            if (page >= 0 && page < pageStrokes.size()) {
                Log.d(TAG, String.format("DrawingOverlay页面切换: %d/%d, 该页面笔迹数: %d",
                    page, pdfTotalPages, pageStrokes.get(page).size()));
            } else {
                Log.w(TAG, String.format("DrawingOverlay页面切换异常 - 页面: %d, 总页面: %d, 笔迹列表大小: %d",
                    page, pdfTotalPages, pageStrokes.size()));
            }

            // ✅ 强制刷新以确保笔迹正确显示
            invalidate();
        }

        public void onZoomChanged(float zoom) {
            // ✅ 只在缩放真正变化时才刷新和记录日志
            if (Math.abs(this.pdfZoom - zoom) > 0.001f) {
                float oldZoom = this.pdfZoom;
                this.pdfZoom = zoom;
                invalidate(); // 刷新以同步缩放

                // 详细日志：每10%缩放变化打印一次，避免日志过多
                if (Math.abs(oldZoom - zoom) > 0.1f) {
                    Log.d(TAG, String.format("DrawingOverlay缩放已更新: %.0f%% -> %.0f%%",
                        oldZoom * 100, zoom * 100));
                }
            }
        }

        /**
         * 强制刷新绘制 - 用于滚动和缩放时的实时同步
         */
        public void forceRefresh() {
                invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);

            // ✅ 确保页面索引有效且笔迹列表已初始化
            if (pdfCurrentPage >= 0 && pdfCurrentPage < pageStrokes.size() && pageStrokes.size() > 0) {
                List<StrokeData> strokes = pageStrokes.get(pdfCurrentPage);

                // 覆盖层：独立于笔迹绘制，且在任何分支下都跟随同一次变换，
                // 因此即使笔迹绘制抛异常走进降级分支，标尺/网格也不会错位或消失。
                if (overlayShowRuler || overlayShowGrid) {
                    drawPageOverlays(canvas);
                }

                canvas.save();

                try {
                    // ✅ 获取实时缩放值，确保与PDF完全同步
                    float realTimeZoom = pdfView.getZoom();

                    // 获取PDF在视图中的偏移量（PDFView已经包含了所有位置信息）
                    float currentXOffset = pdfView.getCurrentXOffset();
                    float currentYOffset = pdfView.getCurrentYOffset();

                    // ✅ 计算当前页面在整个PDF文档中的偏移量
                    // 考虑前面所有页面的高度和页面间距
                    float pageOffsetY = computePageOffsetY(pdfCurrentPage) * realTimeZoom;

                    // ✅ 应用变换：全局偏移 + 页面偏移 + 缩放
                    canvas.translate(currentXOffset, currentYOffset + pageOffsetY);
                    canvas.scale(realTimeZoom, realTimeZoom);

                    // 绘制所有已保存的笔迹（这些笔迹存储在PDF坐标空间）
                    for (StrokeData stroke : strokes) {
                        if ("image".equals(stroke.toolType) && stroke.bitmap != null) {
                            android.graphics.RectF dst = new android.graphics.RectF(
                                stroke.imageX, stroke.imageY,
                                stroke.imageX + stroke.imageW, stroke.imageY + stroke.imageH
                            );
                            canvas.drawBitmap(stroke.bitmap, null, dst, null);
                        } else if (stroke.path != null && stroke.paint != null) {
                            canvas.drawPath(stroke.path, stroke.paint);
                        }
                    }

                    // 绘制当前正在绘制的笔迹
                    if (currentPath != null && currentPaint != null) {
                        canvas.drawPath(currentPath, currentPaint);
                    }

                    // 绘制套索选择路径
                    if (lassoPath != null && lassoPaint != null) {
                        canvas.drawPath(lassoPath, lassoPaint);
                    }

                    // 绘制激光笔路径
                    if (laserPath != null && laserPaint != null) {
                        canvas.drawPath(laserPath, laserPaint);
                    }

                    // ✅ 增强调试日志，帮助诊断页面切换问题
                    if (strokes.size() > 0 && Math.random() < 0.02) { // 2%概率打印
                        Log.d(TAG, String.format("绘制笔迹 - 页面:%d/%d, 笔迹数:%d, 缩放:%.2f, 全局偏移:(%.1f,%.1f), 页面偏移:%.1f, 总页面数:%d",
                            pdfCurrentPage, pdfTotalPages, strokes.size(), realTimeZoom, currentXOffset, currentYOffset, pageOffsetY, pageStrokes.size()));
                    }

                } catch (Exception e) {
                    Log.e(TAG, "绘制笔迹时发生错误", e);
                    // 降级到简化绘制
                    float fallbackZoom = pdfView.getZoom();
                    float fallbackXOffset = pdfView.getCurrentXOffset();
                    float fallbackYOffset = pdfView.getCurrentYOffset();

                    // 计算页面偏移
                    float pageOffsetY = computePageOffsetY(pdfCurrentPage) * fallbackZoom;

                    canvas.translate(fallbackXOffset, fallbackYOffset + pageOffsetY);
                    canvas.scale(fallbackZoom, fallbackZoom);
                    for (StrokeData stroke : strokes) {
                        canvas.drawPath(stroke.path, stroke.paint);
                    }
                    if (currentPath != null && currentPaint != null) {
                        canvas.drawPath(currentPath, currentPaint);
                    }
                }

                canvas.restore();
            } else {
                // ✅ 添加调试信息，帮助诊断页面索引问题
                if (Math.random() < 0.01) { // 1%概率打印
                    Log.w(TAG, String.format("无法绘制笔迹 - 页面:%d, 总页面:%d, 笔迹列表大小:%d",
                        pdfCurrentPage, pdfTotalPages, pageStrokes.size()));
                }
            }
        }

        /**
         * 同步工具栏下发的覆盖层开关。
         *
         * 旗标没变就直接返回：setToolConfig 在调色、调粗细时也会被调用，
         * 每次都 invalidate 会让手写层在笔迹结束时多刷一帧，顿挫感很明显。
         * 关闭时（两个都是 false）onDraw 的覆盖层分支整体跳过并重绘，
         * 上一帧的网格/标尺随之被透明背景清掉，不会留残影。
         */
        public void setOverlayVisibility(boolean ruler, boolean grid) {
            if (overlayShowRuler == ruler && overlayShowGrid == grid) {
                return;
            }
            overlayShowRuler = ruler;
            overlayShowGrid = grid;
            Log.d(TAG, String.format("覆盖层开关: 标尺=%b, 网格=%b", ruler, grid));
            invalidate();
        }

        /**
         * 逐页绘制标尺/网格。
         *
         * 为什么按页而不是整屏：PDF 是连续滚动文档，视图上同时可见多页，
         * 只画当前页会让相邻页与页间距出现没有覆盖层的空白带。
         * 每页各自 save/translate/scale，刻度原点回到该页左上角，
         * 与分页笔记「每页独立标尺」的观感一致。
         */
        private void drawPageOverlays(Canvas canvas) {
            float zoom = pdfView.getZoom();
            // 缩放钳制在 onDraw 回调里是延迟执行的，中间可能短暂出现 0 或负值；
            // 这里直接放弃这一帧，避免 scale(0) 把画布压成不可逆的退化矩阵
            if (zoom <= 0.01f) {
                return;
            }

            float currentXOffset = pdfView.getCurrentXOffset();
            float currentYOffset = pdfView.getCurrentYOffset();
            float viewHeight = getHeight();

            int pageCount = Math.max(pdfTotalPages, pageStrokes.size());
            for (int i = 0; i < pageCount; i++) {
                float pageWidth = pageWidthOf(i);
                float pageHeight = pageHeightOf(i);
                if (pageWidth <= 0 || pageHeight <= 0) {
                    continue;
                }

                // 与手写层 onDraw / screenToPDFCoords 完全相同的换算：
                // （文档坐标 × zoom + 全局偏移）才是屏幕坐标
                float documentTop = computePageOffsetY(i);
                float screenTop = documentTop * zoom + currentYOffset;
                float screenBottom = screenTop + pageHeight * zoom;

                // 屏幕外的页直接跳过：放大后一屏能滚过很多页，
                // 不裁剪会让每帧白画几十页的刻度线
                if (screenBottom < 0 || screenTop > viewHeight) {
                    continue;
                }

                canvas.save();
                canvas.translate(currentXOffset, screenTop);
                canvas.scale(zoom, zoom);
                drawOverlayForPage(canvas, pageWidth, pageHeight, zoom);
                canvas.restore();
            }
        }

        /** 在「页面坐标」画布上绘制单页的网格与标尺。 */
        private void drawOverlayForPage(Canvas canvas, float pageWidth, float pageHeight, float zoom) {
            if (overlayShowGrid) {
                drawGridOverlay(canvas, pageWidth, pageHeight);
            }
            if (overlayShowRuler) {
                drawRulerOverlay(canvas, pageWidth, pageHeight, zoom);
            }
        }

        /**
         * 网格覆盖层：与分页笔记同口径（20px 细网格、低透明度），
         * 但坐标落在页面坐标系里，所以会随 PDF 缩放/滚动一起走。
         */
        private void drawGridOverlay(Canvas canvas, float pageWidth, float pageHeight) {
            gridPaint.setColor(Color.parseColor("#B0BEC5"));
            gridPaint.setStrokeWidth(1);
            gridPaint.setAlpha(90);
            gridPaint.setStyle(Paint.Style.STROKE);

            float size = 20;
            for (float x = 0; x <= pageWidth; x += size) {
                canvas.drawLine(x, 0, x, pageHeight, gridPaint);
            }
            for (float y = 0; y <= pageHeight; y += size) {
                canvas.drawLine(0, y, pageWidth, y, gridPaint);
            }
        }

        /**
         * 标尺覆盖层：页面顶部/左侧刻度，主刻度每 50px 带数字。
         *
         * 画布已经被 scale(zoom) 放大，刻度线的 1px 描边会随之变粗，
         * 因此把描边与字号都按 1/zoom 反算，让标尺在任意缩放级别下
         * 都保持「屏幕上的固定粗细」，不会放大成一堆粗黑块。
         */
        private void drawRulerOverlay(Canvas canvas, float pageWidth, float pageHeight, float zoom) {
            float inverseZoom = 1f / Math.max(zoom, 0.01f);

            rulerTickPaint.setColor(Color.parseColor("#607D8B"));
            rulerTickPaint.setStrokeWidth(inverseZoom);
            rulerTickPaint.setAlpha(160);
            rulerTickPaint.setStyle(Paint.Style.STROKE);

            rulerTextPaint.setColor(Color.parseColor("#455A64"));
            rulerTextPaint.setTextSize(9 * inverseZoom);
            rulerTextPaint.setAlpha(180);

            float minor = 10;
            float major = 50;
            float minorLen = 6 * inverseZoom;
            float majorLen = 12 * inverseZoom;

            // 顶部标尺：短刻度 + 每 50px 主刻度与数值
            for (float x = 0; x <= pageWidth; x += minor) {
                boolean isMajor = (Math.round(x) % (int) major) == 0;
                float len = isMajor ? majorLen : minorLen;
                canvas.drawLine(x, 0, x, len, rulerTickPaint);
                if (isMajor) {
                    canvas.drawText(String.valueOf((int) x), x + 2 * inverseZoom, len + 9 * inverseZoom, rulerTextPaint);
                }
            }

            // 左侧标尺：短刻度 + 每 50px 主刻度与数值
            for (float y = 0; y <= pageHeight; y += minor) {
                boolean isMajor = (Math.round(y) % (int) major) == 0;
                float len = isMajor ? majorLen : minorLen;
                canvas.drawLine(0, y, len, y, rulerTickPaint);
                if (isMajor) {
                    canvas.drawText(String.valueOf((int) y), len + 2 * inverseZoom, y + 9 * inverseZoom, rulerTextPaint);
                }
            }
        }

        @Override
        public boolean onTouchEvent(MotionEvent event) {
            // ✅ 先让缩放检测器处理事件（用于检测双指缩放）
            boolean scaleHandled = scaleDetector.onTouchEvent(event);

            int pointerCount = event.getPointerCount();

            // 多指手势 - 交给PDFView处理缩放
            if (pointerCount >= 2) {
                Log.d(TAG, "多指手势 -> PDF缩放");
                return scaleHandled || false; // 让PDFView和scaleDetector协同处理
            }

            // 单指手势 - 检测触摸类型
            int action = event.getActionMasked();

            if (action == MotionEvent.ACTION_DOWN) {
                // 智能触摸识别（复用现有模块）
                currentTouchType = TouchTypeDetectionModule.detectTouchTypeFromMotionEvent(event, 0);
                isStylusMode = TouchTypeDetectionModule.TOUCH_TYPE_STYLUS.equals(currentTouchType);
                if (event.getPointerCount() > 0) {
                    lastPressure = event.getPressure(0);
                }

                Log.d(TAG, String.format("触摸开始 - 类型: %s, 手写笔: %s, 工具: %s",
                    currentTouchType, isStylusMode, currentTool));

                // 只有手写笔才能绘制
                if (isStylusMode) {
                    startDrawing(event.getX(), event.getY());
                    getParent().requestDisallowInterceptTouchEvent(true);
                    return true;
                } else {
                    // 手指操作交给PDFView处理滚动
                    return false;
                }
            } else if (isStylusMode) {
                if (event.getPointerCount() > 0) {
                    lastPressure = event.getPressure(0);
                }
                // 手写笔继续绘制
                switch (action) {
                case MotionEvent.ACTION_MOVE: {
                    // 与 iOS coalescedTouches 对齐：把一帧内的历史采样点按各自时间/压感喂给笔迹。
                    int historySize = event.getHistorySize();
                    for (int h = 0; h < historySize; h++) {
                        lastPressure = event.getHistoricalPressure(0, h);
                        continueDrawing(
                                event.getHistoricalX(0, h),
                                event.getHistoricalY(0, h));
                    }
                    lastPressure = event.getPressure();
                    continueDrawing(event.getX(), event.getY());
                    return true;
                }

                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    endDrawing();
                    getParent().requestDisallowInterceptTouchEvent(false);
                    return true;
                }
            }

            return super.onTouchEvent(event);
        }

        private void startDrawing(float x, float y) {
            // 转换为PDF坐标空间
            float[] pdfCoords = screenToPDFCoords(x, y);

            Log.d(TAG, String.format("开始绘制 - 工具:%s, PDF坐标: (%.1f, %.1f)", currentTool, pdfCoords[0], pdfCoords[1]));

            // 根据工具类型处理
            if ("eraser".equals(currentTool)) {
                startErasing(pdfCoords[0], pdfCoords[1]);
            } else if ("lasso".equals(currentTool) || "select".equals(currentTool)) {
                startLassoSelection(pdfCoords[0], pdfCoords[1]);
            } else if ("shape".equals(currentTool)) {
                startShape(pdfCoords[0], pdfCoords[1]);
            } else if ("laser".equals(currentTool)) {
                startLaser(pdfCoords[0], pdfCoords[1]);
            } else {
                // 默认绘图工具：pen, pencil, brush, highlighter等
                startDefaultDrawing(pdfCoords[0], pdfCoords[1]);
            }
        }

        private void startDefaultDrawing(float pdfX, float pdfY) {
            currentStrokeId = UUID.randomUUID().toString();
            currentPath = new Path();
            currentPath.moveTo(pdfX, pdfY);

            currentPaint = new Paint();
            currentPaint.setColor(currentColor);
            currentPaint.setStrokeWidth(resolveToolBaseStrokeWidth());
            currentPaint.setStyle(Paint.Style.STROKE);
            currentPaint.setStrokeCap(Paint.Cap.ROUND);
            currentPaint.setStrokeJoin(Paint.Join.ROUND);
            currentPaint.setAntiAlias(true);

            // 应用工具特定配置
            if ("highlighter".equals(currentTool)) {
                currentPaint.setAlpha(128);
            } else if ("pencil".equals(currentTool)) {
                currentPaint.setAlpha(179); // 70% opacity
            }
            // 手写面板透明度叠加在工具默认 alpha 上；1.0 时保持原行为。
            currentPaint.setAlpha(Math.round(currentPaint.getAlpha() * currentStrokeOpacity));

            lastPdfX = pdfX;
            lastPdfY = pdfY;
            applyDynamicStrokeWidth(Math.max(0.2f, Math.min(1.8f, lastPressure)));
            invalidate();
        }

        private float resolveToolBaseStrokeWidth() {
            if ("highlighter".equals(currentTool)) {
                return currentStrokeWidth * 2f;
            } else if ("pencil".equals(currentTool)) {
                return currentStrokeWidth * 0.8f;
            } else if ("brush".equals(currentTool)) {
                return currentStrokeWidth * 1.5f;
            }
            return currentStrokeWidth;
        }

        private void applyDynamicStrokeWidth(float pressure) {
            if (currentPaint == null) {
                return;
            }
            float baseWidth = resolveToolBaseStrokeWidth();
            float safePressure = Math.max(0.2f, Math.min(1.8f, pressure));
            currentPaint.setStrokeWidth(baseWidth * safePressure);
        }

        private void startErasing(float pdfX, float pdfY) {
            erasedStrokeIds.clear();
            eraseAt(pdfX, pdfY);
        }

        private void eraseAt(float pdfX, float pdfY) {
            float eraserRadius = currentStrokeWidth * 3;
            List<StrokeData> strokes = pageStrokes.get(pdfCurrentPage);

            for (int i = strokes.size() - 1; i >= 0; i--) {
                StrokeData stroke = strokes.get(i);

                // 避免重复删除
                if (erasedStrokeIds.contains(stroke.id)) {
                    continue;
                }

                // 检查笔迹是否与橡皮擦点相交
                boolean shouldErase = false;

                // 方法1: 检查橡皮擦点是否在笔迹附近
                android.graphics.Path path = stroke.path;
                android.graphics.RectF bounds = new android.graphics.RectF();
                path.computeBounds(bounds, true);

                if (bounds.contains(pdfX, pdfY)) {
                    // 计算点到路径的最短距离
                    float minDistance = Float.MAX_VALUE;
                    android.graphics.PathMeasure pathMeasure = new android.graphics.PathMeasure(path, false);
                    float[] pos = new float[2];
                    float[] tan = new float[2];

                    for (float distance = 0; distance < pathMeasure.getLength(); distance += 5) {
                        pathMeasure.getPosTan(distance, pos, tan);
                        float dist = (float) Math.sqrt(
                            Math.pow(pdfX - pos[0], 2) + Math.pow(pdfY - pos[1], 2)
                        );
                        minDistance = Math.min(minDistance, dist);
                    }

                    if (minDistance <= eraserRadius) {
                        shouldErase = true;
                    }
                }

                // 方法2: 如果笔迹边界与橡皮擦区域相交，也考虑删除
                if (!shouldErase) {
                    android.graphics.RectF eraserRect = new android.graphics.RectF(
                        pdfX - eraserRadius, pdfY - eraserRadius,
                        pdfX + eraserRadius, pdfY + eraserRadius
                    );

                    if (android.graphics.RectF.intersects(bounds, eraserRect)) {
                        // 检查重叠面积
                        android.graphics.RectF intersection = new android.graphics.RectF();
                        intersection.setIntersect(bounds, eraserRect);
                        float intersectionArea = intersection.width() * intersection.height();
                        float strokeArea = bounds.width() * bounds.height();

                        if (intersectionArea > strokeArea * 0.3) { // 30%重叠就删除
                            shouldErase = true;
                        }
                    }
                }

                if (shouldErase) {
                    erasedStrokeIds.add(stroke.id);
                    strokes.remove(i);
                    Log.d(TAG, "擦除笔迹: " + stroke.id);
                    break; // 每次只擦除一个笔迹
                }
            }
            invalidate();
        }

        private void startLassoSelection(float pdfX, float pdfY) {
            lassoPath = new Path();
            lassoPath.moveTo(pdfX, pdfY);

            lassoPaint = new Paint();
            lassoPaint.setColor(Color.BLUE);
            lassoPaint.setStrokeWidth(2);
            lassoPaint.setStyle(Paint.Style.STROKE);
            lassoPaint.setPathEffect(new android.graphics.DashPathEffect(new float[]{10, 5}, 0));
            lassoPaint.setAntiAlias(true);

            selectedStrokeIds.clear();
            invalidate();
        }

        private void startShape(float pdfX, float pdfY) {
            shapeStartX = pdfX;
            shapeStartY = pdfY;

            currentPath = new Path();
            currentPaint = new Paint();
            currentPaint.setColor(currentColor);
            currentPaint.setStrokeWidth(currentStrokeWidth);
            // 填充开关真正生效：此前无论开关如何都固定 STROKE，用户拨「填充」看不到任何变化。
            currentPaint.setStyle(shapeFillEnabled ? Paint.Style.FILL : Paint.Style.STROKE);
            currentPaint.setStrokeCap(Paint.Cap.ROUND);
            currentPaint.setAntiAlias(true);

            // 从toolConfig获取形状类型
            try {
                if (currentToolConfig.has("shape")) {
                    currentShape = currentToolConfig.getString("shape");
                }
            } catch (JSONException e) {
                currentShape = "line";
            }

            invalidate();
        }

        private void startLaser(float pdfX, float pdfY) {
            laserPath = new Path();
            laserPath.moveTo(pdfX, pdfY);

            laserPaint = new Paint();
            laserPaint.setColor(Color.RED);
            laserPaint.setStrokeWidth(currentStrokeWidth * 2);
            laserPaint.setStyle(Paint.Style.STROKE);
            laserPaint.setStrokeCap(Paint.Cap.ROUND);
            laserPaint.setStrokeJoin(Paint.Join.ROUND);
            laserPaint.setAlpha(204); // 80% opacity
            laserPaint.setAntiAlias(true);

            invalidate();
        }

        private void continueDrawing(float x, float y) {
            float[] pdfCoords = screenToPDFCoords(x, y);

            if ("eraser".equals(currentTool)) {
                eraseAt(pdfCoords[0], pdfCoords[1]);
            } else if ("lasso".equals(currentTool) || "select".equals(currentTool)) {
                if (lassoPath != null) {
                    lassoPath.lineTo(pdfCoords[0], pdfCoords[1]);
                    invalidate();
                }
            } else if ("shape".equals(currentTool)) {
                // 更新形状预览
                updateShapePath(pdfCoords[0], pdfCoords[1]);
                invalidate();
            } else if ("laser".equals(currentTool)) {
                if (laserPath != null) {
                    laserPath.lineTo(pdfCoords[0], pdfCoords[1]);
                    invalidate();
                }
            } else {
                // 默认绘图
                if (currentPath != null) {
                    applyDynamicStrokeWidth(Math.max(0.2f, Math.min(1.8f, lastPressure)));
                    if (!Float.isNaN(lastPdfX) && !Float.isNaN(lastPdfY)) {
                        float midX = (lastPdfX + pdfCoords[0]) / 2f;
                        float midY = (lastPdfY + pdfCoords[1]) / 2f;
                        currentPath.quadTo(lastPdfX, lastPdfY, midX, midY);
                    } else {
                        currentPath.lineTo(pdfCoords[0], pdfCoords[1]);
                    }
                    lastPdfX = pdfCoords[0];
                    lastPdfY = pdfCoords[1];
                    invalidate();
                }
            }
        }

        private void endDrawing() {
            if ("eraser".equals(currentTool)) {
                erasedStrokeIds.clear();
                Log.d(TAG, "橡皮擦结束");
            } else if ("lasso".equals(currentTool) || "select".equals(currentTool)) {
                endLassoSelection();
            } else if ("shape".equals(currentTool)) {
                endShape();
            } else if ("laser".equals(currentTool)) {
                endLaser();
            } else {
                // 默认绘图结束
                endDefaultDrawing();
            }
        }

        private void endDefaultDrawing() {
            if (currentPath != null && currentPaint != null) {
                // ✅ 确保页面索引有效且笔迹列表已初始化
                if (pdfCurrentPage >= 0 && pdfCurrentPage < pageStrokes.size()) {
                    // 保存笔迹
                    StrokeData stroke = new StrokeData(
                        currentPath,
                        currentPaint,
                        currentStrokeId,
                        currentTool
                    );

                    pageStrokes.get(pdfCurrentPage).add(stroke);
                    // 新操作清空当前页重做栈
                    if (pdfCurrentPage < redoStacks.size()) {
                        redoStacks.get(pdfCurrentPage).clear();
                    }

                    Log.d(TAG, String.format("笔迹已保存 - 页面: %d/%d, ID: %s, 工具: %s, 该页面笔迹总数: %d",
                        pdfCurrentPage, pdfTotalPages, currentStrokeId, currentTool, pageStrokes.get(pdfCurrentPage).size()));

                    // 发送事件
                    sendStrokeCommittedEvent(currentStrokeId);
                    emitHistoryStateChangeFromOverlay();
                } else {
                    Log.e(TAG, String.format("无法保存笔迹 - 页面索引无效: %d, 总页面: %d, 笔迹列表大小: %d",
                        pdfCurrentPage, pdfTotalPages, pageStrokes.size()));
                }

                currentPath = null;
                currentPaint = null;
                currentStrokeId = null;
                lastPdfX = Float.NaN;
                lastPdfY = Float.NaN;
                lastPressure = 1.0f;

                invalidate();
            }
        }

        private void endLassoSelection() {
            if (lassoPath == null) return;

            lassoPath.close();
            Log.d(TAG, "套索选择结束");

            // 查找套索内的笔迹
            List<StrokeData> strokes = pageStrokes.get(pdfCurrentPage);
            // 注意：这里以前声明了一个同名的**局部变量**，把成员 selectedStrokeIds 遮蔽掉，
            // 结果是「选中结果只在 3 秒高亮里活着」——既不上报 JS 也没有任何操作通道。
            // 现在写入成员，套索结束即上报。
            selectedStrokeIds.clear();

            for (StrokeData stroke : strokes) {
                if (isStrokeSelectedByLasso(stroke, lassoPath)) {
                    selectedStrokeIds.add(stroke.id);
                    Log.d(TAG, "选中笔迹: " + stroke.id);
                }
            }

            Log.d(TAG, "选中 " + selectedStrokeIds.size() + " 个笔迹");
            notifyStrokesSelected();

            // 高亮显示选中的笔迹
            if (selectedStrokeIds.size() > 0) {
                lassoPaint.setColor(Color.GREEN);
                lassoPaint.setAlpha(51); // 20% alpha

                // 保留套索高亮，但不再自动清空选中态：
                // 选中态要留给操作条（删除/复制/完成），自动清空会让「选中后点删除」落空。
                laserHandler.postDelayed(() -> {
                    lassoPath = null;
                    lassoPaint = null;
                    invalidate();
                }, 3000);
            } else {
                // 没有选中任何内容，立即清除
                lassoPath = null;
                lassoPaint = null;
                invalidate();
            }
        }

        /** 上报当前选中集合给 JS（与分页/无限画布同款载荷）。 */
        private void notifyStrokesSelected() {
            if (strokesSelectedListener != null) {
                strokesSelectedListener.onStrokesSelected(new ArrayList<>(selectedStrokeIds));
            }
        }

        /**
         * 按 id 删除笔迹。整批记成**一条** REMOVE_BATCH，
         * 这样「点一次删除、点一次撤销」就整批回来（逐条记会让用户点 N 次撤销）。
         */
        private void deleteStrokesByIds(List<String> ids) {
            if (ids == null || ids.isEmpty()) return;
            if (pdfCurrentPage < 0 || pdfCurrentPage >= pageStrokes.size()) return;
            List<StrokeData> strokes = pageStrokes.get(pdfCurrentPage);

            List<StrokeData> removed = new ArrayList<>();
            List<Integer> removedAt = new ArrayList<>();
            for (int i = 0; i < strokes.size(); i++) {
                StrokeData s = strokes.get(i);
                if (s != null && s.id != null && ids.contains(s.id)) {
                    removed.add(s);
                    removedAt.add(i);
                }
            }
            if (removed.isEmpty()) {
                Log.d(TAG, "按 id 删除: 没有匹配的笔迹");
                return;
            }
            for (StrokeData s : removed) strokes.remove(s);
            pushHistoryAction(new HistoryAction(HistoryAction.Type.REMOVE_BATCH, removed, removedAt));
            selectedStrokeIds.clear();
            notifyStrokesSelected();
            invalidate();
            Log.d(TAG, "删除选中笔迹 " + removed.size() + " 条，剩余 " + strokes.size());
        }

        /** 复制选中笔迹并在原位置偏移。整批记成一条 ADD_BATCH。 */
        private void duplicateStrokesByIds(List<String> ids, float dx, float dy) {
            if (ids == null || ids.isEmpty()) return;
            if (pdfCurrentPage < 0 || pdfCurrentPage >= pageStrokes.size()) return;
            List<StrokeData> strokes = pageStrokes.get(pdfCurrentPage);

            List<StrokeData> copies = new ArrayList<>();
            List<Integer> copyIndices = new ArrayList<>();
            for (StrokeData s : new ArrayList<>(strokes)) {
                if (s == null || s.id == null || !ids.contains(s.id)) continue;
                StrokeData copy = copyStrokeData(s);
                if (copy == null) continue;
                translateStrokeData(copy, dx, dy);
                copy.id = java.util.UUID.randomUUID().toString();
                strokes.add(copy);
                copies.add(copy);
                copyIndices.add(strokes.size() - 1);
            }
            if (copies.isEmpty()) return;
            pushHistoryAction(new HistoryAction(HistoryAction.Type.ADD_BATCH, copies, copyIndices));
            // 选中态转移到副本（与分页/无限画布一致）
            selectedStrokeIds.clear();
            for (StrokeData c : copies) selectedStrokeIds.add(c.id);
            notifyStrokesSelected();
            invalidate();
            Log.d(TAG, "复制选中笔迹 " + copies.size() + " 条，当前 " + strokes.size());
        }

        /** 平移选中笔迹。每次拖动不记历史（否则一次拖动就塞满撤销栈），只清重做。 */
        private void moveStrokesByIds(List<String> ids, float dx, float dy) {
            if (ids == null || ids.isEmpty()) return;
            if (pdfCurrentPage < 0 || pdfCurrentPage >= pageStrokes.size()) return;
            List<StrokeData> strokes = pageStrokes.get(pdfCurrentPage);
            boolean moved = false;
            for (StrokeData s : strokes) {
                if (s == null || s.id == null || !ids.contains(s.id)) continue;
                translateStrokeData(s, dx, dy);
                moved = true;
            }
            if (!moved) return;
            if (pdfCurrentPage < redoStacks.size()) redoStacks.get(pdfCurrentPage).clear();
            if (pdfCurrentPage < undoRedoStacks.size()) undoRedoStacks.get(pdfCurrentPage).clear();
            invalidate();
            Log.d(TAG, "平移选中笔迹完成");
        }

        /** 深拷贝一条笔迹（Path 必须重新构造，直接引用会让副本跟着原笔迹一起动）。 */
        private StrokeData copyStrokeData(StrokeData source) {
            if (source == null) return null;
            if (source.bitmap != null) {
                StrokeData copy = new StrokeData(source.bitmap, source.imageX, source.imageY,
                    source.imageW, source.imageH, source.id);
                return copy;
            }
            if (source.path == null || source.paint == null) return null;
            return new StrokeData(source.path, source.paint, source.id, source.toolType);
        }

        /** 平移一条笔迹（路径用 Matrix 变换，图片改坐标）。 */
        private void translateStrokeData(StrokeData s, float dx, float dy) {
            if (s == null) return;
            if (s.bitmap != null) {
                s.imageX += dx;
                s.imageY += dy;
                return;
            }
            if (s.path == null) return;
            android.graphics.Matrix matrix = new android.graphics.Matrix();
            matrix.postTranslate(dx, dy);
            s.path.transform(matrix);
        }

        /** 清除选中态（不删笔迹）。 */
        public void clearSelection() {
            selectedStrokeIds.clear();
            notifyStrokesSelected();
            invalidate();
        }

        private boolean isStrokeSelectedByLasso(StrokeData stroke, Path lassoPath) {
            android.graphics.RectF bounds = new android.graphics.RectF();
            stroke.path.computeBounds(bounds, true);

            // 检查笔迹边界是否与套索路径相交
            android.graphics.RectF lassoBounds = new android.graphics.RectF();
            lassoPath.computeBounds(lassoBounds, true);

            if (!android.graphics.RectF.intersects(bounds, lassoBounds)) {
                return false;
            }

            // 检查笔迹中心点是否在套索内
            float centerX = bounds.centerX();
            float centerY = bounds.centerY();

            // 使用Region来检查点是否在路径内
            android.graphics.Region region = new android.graphics.Region();
            android.graphics.Region clip = new android.graphics.Region(
                (int) lassoBounds.left - 1, (int) lassoBounds.top - 1,
                (int) lassoBounds.right + 1, (int) lassoBounds.bottom + 1
            );
            region.setPath(lassoPath, clip);

            return region.contains((int) centerX, (int) centerY);
        }

        private void updateShapePath(float pdfX, float pdfY) {
            if (currentPath == null) return;

            currentPath.reset();

            if ("line".equals(currentShape)) {
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo(pdfX, pdfY);
            } else if ("rectangle".equals(currentShape)) {
                currentPath.addRect(
                    Math.min(shapeStartX, pdfX),
                    Math.min(shapeStartY, pdfY),
                    Math.max(shapeStartX, pdfX),
                    Math.max(shapeStartY, pdfY),
                    Path.Direction.CW
                );
            } else if ("circle".equals(currentShape)) {
                float radius = (float) Math.sqrt(
                    Math.pow(pdfX - shapeStartX, 2) + Math.pow(pdfY - shapeStartY, 2)
                );
                currentPath.addCircle(shapeStartX, shapeStartY, radius, Path.Direction.CW);
            } else if ("arrow".equals(currentShape)) {
                // 箭头
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo(pdfX, pdfY);

                double angle = Math.atan2(pdfY - shapeStartY, pdfX - shapeStartX);
                float arrowLength = 15;
                float arrowAngle = (float) (Math.PI / 6);

                currentPath.moveTo(pdfX, pdfY);
                currentPath.lineTo(
                    (float) (pdfX - arrowLength * Math.cos(angle - arrowAngle)),
                    (float) (pdfY - arrowLength * Math.sin(angle - arrowAngle))
                );
                currentPath.moveTo(pdfX, pdfY);
                currentPath.lineTo(
                    (float) (pdfX - arrowLength * Math.cos(angle + arrowAngle)),
                    (float) (pdfY - arrowLength * Math.sin(angle + arrowAngle))
                );
            } else if ("triangle".equals(currentShape)) {
                // 三角形
                float midX = (shapeStartX + pdfX) / 2;
                currentPath.moveTo(midX, shapeStartY);
                currentPath.lineTo(shapeStartX, pdfY);
                currentPath.lineTo(pdfX, pdfY);
                currentPath.close();
            } else if ("diamond".equals(currentShape)) {
                // 菱形
                float midX = (shapeStartX + pdfX) / 2;
                float midY = (shapeStartY + pdfY) / 2;
                currentPath.moveTo(midX, shapeStartY);
                currentPath.lineTo(pdfX, midY);
                currentPath.lineTo(midX, pdfY);
                currentPath.lineTo(shapeStartX, midY);
                currentPath.close();
            } else if ("star".equals(currentShape)) {
                // 五角星
                float centerX = (shapeStartX + pdfX) / 2;
                float centerY = (shapeStartY + pdfY) / 2;
                float radius = Math.min(Math.abs(pdfX - shapeStartX), Math.abs(pdfY - shapeStartY)) / 2;

                for (int i = 0; i < 5; i++) {
                    double angle = i * 2 * Math.PI / 5 - Math.PI / 2; // 从顶部开始
                    float x = centerX + radius * (float) Math.cos(angle);
                    float y = centerY + radius * (float) Math.sin(angle);

                    if (i == 0) {
                        currentPath.moveTo(x, y);
                    } else {
                        currentPath.lineTo(x, y);
                    }
                }
                currentPath.close();
            } else if ("ellipse".equals(currentShape)) {
                // 椭圆：以起止点为包围盒（与 paged 口径一致）
                android.graphics.RectF rect = new android.graphics.RectF(
                    Math.min(shapeStartX, pdfX), Math.min(shapeStartY, pdfY),
                    Math.max(shapeStartX, pdfX), Math.max(shapeStartY, pdfY));
                currentPath.addOval(rect, Path.Direction.CW);
            } else if ("parallelogram".equals(currentShape)) {
                float left = Math.min(shapeStartX, pdfX);
                float right = Math.max(shapeStartX, pdfX);
                float top = Math.min(shapeStartY, pdfY);
                float bottom = Math.max(shapeStartY, pdfY);
                float skew = (right - left) * 0.25f;
                currentPath.moveTo(left + skew, top);
                currentPath.lineTo(right, top);
                currentPath.lineTo(right - skew, bottom);
                currentPath.lineTo(left, bottom);
                currentPath.close();
            } else if ("polygon".equals(currentShape) || "pentagon".equals(currentShape)
                       || "hexagon".equals(currentShape)) {
                // 正多边形：按名称决定边数，以起止点为包围盒内切
                int sides = "pentagon".equals(currentShape) ? 5
                          : "hexagon".equals(currentShape) ? 6 : 6;
                float cx = (shapeStartX + pdfX) / 2f;
                float cy = (shapeStartY + pdfY) / 2f;
                float rx = Math.abs(pdfX - shapeStartX) / 2f;
                float ry = Math.abs(pdfY - shapeStartY) / 2f;
                for (int i = 0; i < sides; i++) {
                    double a = i * 2 * Math.PI / sides - Math.PI / 2;
                    float px = cx + rx * (float) Math.cos(a);
                    float py = cy + ry * (float) Math.sin(a);
                    if (i == 0) {
                        currentPath.moveTo(px, py);
                    } else {
                        currentPath.lineTo(px, py);
                    }
                }
                currentPath.close();
            } else if ("arc".equals(currentShape)) {
                // 弧形：半椭圆弧，保持开放不闭合
                android.graphics.RectF rect = new android.graphics.RectF(
                    Math.min(shapeStartX, pdfX), Math.min(shapeStartY, pdfY),
                    Math.max(shapeStartX, pdfX), Math.max(shapeStartY, pdfY));
                currentPath.addArc(rect, 180f, 180f);
            } else if ("curve".equals(currentShape)) {
                // 曲线：三次贝塞尔把起止点连成一条平滑弧
                float midX = (shapeStartX + pdfX) / 2f;
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.cubicTo(midX, shapeStartY - Math.abs(pdfY - shapeStartY) * 0.6f,
                                    midX, pdfY + Math.abs(pdfY - shapeStartY) * 0.6f,
                                    pdfX, pdfY);
            } else if ("rounded_rect".equals(currentShape)) {
                android.graphics.RectF rect = new android.graphics.RectF(
                    Math.min(shapeStartX, pdfX), Math.min(shapeStartY, pdfY),
                    Math.max(shapeStartX, pdfX), Math.max(shapeStartY, pdfY));
                currentPath.addRoundRect(rect, 16f, 16f, Path.Direction.CW);
            } else if ("double_arrow".equals(currentShape)) {
                // 双向箭头：一条线 + 两端箭头
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo(pdfX, pdfY);
                float arrowLength = 15;
                float arrowAngle = (float) (Math.PI / 6);
                double angle = Math.atan2(pdfY - shapeStartY, pdfX - shapeStartX);
                currentPath.moveTo(pdfX, pdfY);
                currentPath.lineTo((float) (pdfX - arrowLength * Math.cos(angle - arrowAngle)),
                                   (float) (pdfY - arrowLength * Math.sin(angle - arrowAngle)));
                currentPath.moveTo(pdfX, pdfY);
                currentPath.lineTo((float) (pdfX - arrowLength * Math.cos(angle + arrowAngle)),
                                   (float) (pdfY - arrowLength * Math.sin(angle + arrowAngle)));
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo((float) (shapeStartX + arrowLength * Math.cos(angle - arrowAngle)),
                                   (float) (shapeStartY + arrowLength * Math.sin(angle - arrowAngle)));
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo((float) (shapeStartX + arrowLength * Math.cos(angle + arrowAngle)),
                                   (float) (shapeStartY + arrowLength * Math.sin(angle + arrowAngle)));
            } else if ("heart".equals(currentShape)) {
                float left = Math.min(shapeStartX, pdfX);
                float right = Math.max(shapeStartX, pdfX);
                float top = Math.min(shapeStartY, pdfY);
                float bottom = Math.max(shapeStartY, pdfY);
                float w = right - left;
                float h = bottom - top;
                currentPath.moveTo(left + w / 2f, bottom);
                currentPath.cubicTo(left - w * 0.1f, top + h * 0.55f,
                                    left + w * 0.22f, top - h * 0.12f,
                                    left + w / 2f, top + h * 0.28f);
                currentPath.cubicTo(right - w * 0.22f, top - h * 0.12f,
                                    right + w * 0.1f, top + h * 0.55f,
                                    left + w / 2f, bottom);
                currentPath.close();
            } else if ("cloud".equals(currentShape)) {
                // 云朵：五段三次贝塞尔围成的闭合轮廓（与 paged 同一条曲线）
                float left = Math.min(shapeStartX, pdfX);
                float right = Math.max(shapeStartX, pdfX);
                float top = Math.min(shapeStartY, pdfY);
                float bottom = Math.max(shapeStartY, pdfY);
                float w = right - left;
                float h = bottom - top;
                currentPath.moveTo(left + w * 0.20f, bottom);
                currentPath.cubicTo(left + w * 0.02f, bottom, left, top + h * 0.55f,
                                    left + w * 0.18f, top + h * 0.48f);
                currentPath.cubicTo(left + w * 0.08f, top + h * 0.22f, left + w * 0.34f, top + h * 0.10f,
                                    left + w * 0.46f, top + h * 0.28f);
                currentPath.cubicTo(left + w * 0.56f, top + h * 0.02f, left + w * 0.86f, top + h * 0.06f,
                                    left + w * 0.84f, top + h * 0.34f);
                currentPath.cubicTo(right, top + h * 0.40f, right, top + h * 0.78f,
                                    left + w * 0.80f, bottom);
                currentPath.close();
            } else if ("speech_bubble".equals(currentShape)) {
                // 对话框：圆角气泡 + 左下尖角
                float left = Math.min(shapeStartX, pdfX);
                float right = Math.max(shapeStartX, pdfX);
                float top = Math.min(shapeStartY, pdfY);
                float bottom = Math.max(shapeStartY, pdfY);
                float w = right - left;
                float h = bottom - top;
                android.graphics.RectF body = new android.graphics.RectF(left, top, right, top + h * 0.72f);
                float radius = Math.min(w, body.height()) * 0.18f;
                currentPath.addRoundRect(body, radius, radius, Path.Direction.CW);
                currentPath.moveTo(left + w * 0.28f, body.bottom - 1f);
                currentPath.lineTo(left + w * 0.20f, bottom);
                currentPath.lineTo(left + w * 0.48f, body.bottom - 1f);
                currentPath.close();
            } else if ("callout".equals(currentShape)) {
                // 标注：直角框 + 右下引线尖角
                float left = Math.min(shapeStartX, pdfX);
                float right = Math.max(shapeStartX, pdfX);
                float top = Math.min(shapeStartY, pdfY);
                float bottom = Math.max(shapeStartY, pdfY);
                float w = right - left;
                float h = bottom - top;
                android.graphics.RectF body = new android.graphics.RectF(left, top, right, top + h * 0.72f);
                currentPath.addRect(body, Path.Direction.CW);
                currentPath.moveTo(right - w * 0.38f, body.bottom - 1f);
                currentPath.lineTo(right, bottom);
                currentPath.lineTo(right - w * 0.12f, body.bottom - 1f);
                currentPath.close();
            } else {
                // 兜底：形状名集已与 paged 对齐，走到这里说明 JS 又加了新形状而原生没跟上。
                Log.w(TAG, "未实现的形状 " + currentShape + "，已回落到直线；"
                        + "请检查 JS 形状清单与 NativePDFView.updateShapePath 的分支是否同步");
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo(pdfX, pdfY);
            }
        }

        private void endShape() {
            if (currentPath != null && currentPaint != null) {
                // 落笔时再对齐一次填充状态：用户可能在下拉预览期间拨了填充开关，
                // 以「抬手那一刻」的开关为准，与所见即所得一致（与 paged endShape 同语义）。
                currentPaint.setStyle(shapeFillEnabled ? Paint.Style.FILL : Paint.Style.STROKE);
                // 保存形状
                currentStrokeId = UUID.randomUUID().toString();
                StrokeData stroke = new StrokeData(
                    currentPath,
                    currentPaint,
                    currentStrokeId,
                    "shape"
                );

                pageStrokes.get(pdfCurrentPage).add(stroke);
                Log.d(TAG, String.format("形状已保存 - 类型: %s, ID: %s", currentShape, currentStrokeId));

                sendStrokeCommittedEvent(currentStrokeId);
                emitHistoryStateChangeFromOverlay();

                currentPath = null;
                currentPaint = null;

                invalidate();
            }
        }

        private void endLaser() {
            if (laserPath != null && laserPaint != null) {
                Log.d(TAG, "激光笔结束，开始淡出动画");

                // 创建淡出动画
                final Path fadingPath = new Path(laserPath);
                final Paint fadingPaint = new Paint(laserPaint);

                laserPath = null;
                laserPaint = null;

                // 3秒淡出
                final int fadeDuration = 3000;
                final int fadeSteps = 30;
                final int stepDuration = fadeDuration / fadeSteps;

                for (int i = 0; i < fadeSteps; i++) {
                    final int alpha = 204 * (fadeSteps - i) / fadeSteps;
                    laserHandler.postDelayed(() -> {
                        fadingPaint.setAlpha(alpha);
                        invalidate();
                    }, i * stepDuration);
                }

                // 最后清除
                laserHandler.postDelayed(() -> {
                    invalidate();
                }, fadeDuration);
            }
        }

        /**
         * 将屏幕坐标转换为PDF坐标空间
         * 使用与onDraw完全相同的变换逻辑，确保坐标转换的一致性
         */
        private float[] screenToPDFCoords(float screenX, float screenY) {
            try {
                // ✅ 获取实时缩放值和偏移量，确保与PDF完全同步
                float realTimeZoom = pdfView.getZoom();
                float currentXOffset = pdfView.getCurrentXOffset();
                float currentYOffset = pdfView.getCurrentYOffset();

                // 获取当前页面的实际尺寸（用于边界检查）
                float pageWidth = pdfView.getPageSize(pdfCurrentPage).getWidth();
                float pageHeight = pdfView.getPageSize(pdfCurrentPage).getHeight();

                // ✅ 计算当前页面在整个PDF文档中的偏移量
                // 与 onDraw / 覆盖层共用同一份缓存，避免三处各算一遍还算出不同结果
                float pageOffsetY = computePageOffsetY(pdfCurrentPage) * realTimeZoom;

                // ✅ 逆向应用变换（与onDraw中的 translate + scale 对应）
                // 先减去全局偏移量，再减去页面偏移，最后除以缩放
                float pdfX = (screenX - currentXOffset) / realTimeZoom;
                float pdfY = (screenY - currentYOffset - pageOffsetY) / realTimeZoom;

                // 边界检查，确保坐标在页面范围内
                pdfX = Math.max(0, Math.min(pdfX, pageWidth));
                pdfY = Math.max(0, Math.min(pdfY, pageHeight));

                // 调试日志（详细模式）
                if (Math.random() < 0.05) { // 5%概率打印，避免日志过多
                    Log.d(TAG, String.format("坐标转换: 屏幕(%.1f,%.1f) -> PDF(%.1f,%.1f), 页面:%d, 缩放:%.2f, 全局偏移:(%.1f,%.1f), 页面偏移:%.1f",
                        screenX, screenY, pdfX, pdfY, pdfCurrentPage, realTimeZoom, currentXOffset, currentYOffset, pageOffsetY));
                }

                return new float[]{pdfX, pdfY};

            } catch (Exception e) {
                Log.e(TAG, "坐标转换失败，使用简化方法", e);
                // 降级到简化方法
                float fallbackZoom = pdfView.getZoom();
                float fallbackXOffset = pdfView.getCurrentXOffset();
                float fallbackYOffset = pdfView.getCurrentYOffset();

                // 计算页面偏移
                float pageOffsetY = 0;
                try {
                    for (int i = 0; i < pdfCurrentPage; i++) {
                        pageOffsetY += pdfView.getPageSize(i).getHeight() * fallbackZoom;
                        pageOffsetY += 10 * fallbackZoom;
                    }
                } catch (Exception ex) {
                    Log.e(TAG, "计算页面偏移失败", ex);
                }

                float pdfX = (screenX - fallbackXOffset) / fallbackZoom;
                float pdfY = (screenY - fallbackYOffset - pageOffsetY) / fallbackZoom;
                return new float[]{pdfX, pdfY};
            }
        }

        public void setCurrentTool(String tool) {
            Log.d(TAG, "DrawingOverlay: 工具切换到 " + tool);
            // 工具切换时清理之前的状态
            cleanup();
        }

        public void setCurrentColor(int color) {
            Log.d(TAG, "DrawingOverlay: 颜色更新");
        }

        public void setCurrentStrokeWidth(float width) {
            Log.d(TAG, "DrawingOverlay: 线宽更新");
        }

        public void setToolConfig(JSONObject config) {
            Log.d(TAG, "DrawingOverlay: 配置更新 - " + config.toString());
            // 更新形状类型与填充开关。
            // fill 此前完全没有被解析：JS 一直在发 fill，原生只当没看见，填充开关是假的。
            try {
                if (config.has("shape")) {
                    currentShape = config.getString("shape");
                }
                if (config.has("fill")) {
                    shapeFillEnabled = config.optBoolean("fill", shapeFillEnabled);
                }
                if (config.has("opacity")) {
                    currentStrokeOpacity = (float) Math.max(0.0, Math.min(1.0, config.optDouble("opacity", currentStrokeOpacity)));
                }
            } catch (JSONException e) {
                Log.e(TAG, "解析工具配置失败", e);
            }
        }

        // ==================== 撤销/重做/清除功能（在 DrawingOverlay 内实现） ====================
        /** 把一条动作压进当前页的撤销栈；新操作让重做失效。 */
        private void pushHistoryAction(HistoryAction action) {
            if (pdfCurrentPage < 0 || pdfCurrentPage >= undoStacks.size()) {
                return;
            }
            undoStacks.get(pdfCurrentPage).add(action);
            List<List<StrokeData>> legacyRedo = redoStacks;
            if (pdfCurrentPage < legacyRedo.size()) {
                legacyRedo.get(pdfCurrentPage).clear();
            }
        }

        /** 按下标升序把一批笔迹插回：顺序不对笔迹层次就会和操作前不一致。 */
        private void restoreBatch(List<StrokeData> strokes, List<StrokeData> batch, List<Integer> indices) {
            if (batch == null || batch.isEmpty()) return;
            Integer[] order = new Integer[batch.size()];
            for (int i = 0; i < order.length; i++) order[i] = i;
            java.util.Arrays.sort(order, (a, b) -> {
                int ia = (indices != null && a < indices.size() && indices.get(a) != null) ? indices.get(a) : Integer.MAX_VALUE;
                int ib = (indices != null && b < indices.size() && indices.get(b) != null) ? indices.get(b) : Integer.MAX_VALUE;
                return Integer.compare(ia, ib);
            });
            for (int k : order) {
                StrokeData s = batch.get(k);
                if (s == null || strokes.contains(s)) continue;
                int at = (indices != null && k < indices.size() && indices.get(k) != null) ? indices.get(k) : strokes.size();
                if (at < 0) at = 0;
                if (at > strokes.size()) at = strokes.size();
                strokes.add(at, s);
            }
        }

        private void removeBatch(List<StrokeData> strokes, List<StrokeData> batch) {
            if (batch == null) return;
            for (StrokeData s : batch) strokes.remove(s);
        }

        private void applyUndo(List<StrokeData> strokes, HistoryAction action) {
            switch (action.type) {
                case ADD:
                    strokes.remove(action.stroke);
                    break;
                case REMOVE: {
                    if (action.stroke != null && !strokes.contains(action.stroke)) {
                        int at = action.index;
                        if (at < 0 || at > strokes.size()) at = strokes.size();
                        strokes.add(at, action.stroke);
                    }
                    break;
                }
                case ADD_BATCH:
                    removeBatch(strokes, action.batchStrokes);
                    break;
                case REMOVE_BATCH:
                    restoreBatch(strokes, action.batchStrokes, action.batchIndices);
                    break;
                case CLEAR:
                    if (action.clearedStrokes != null) {
                        strokes.clear();
                        strokes.addAll(action.clearedStrokes);
                    }
                    break;
                default:
                    break;
            }
        }

        private void applyRedo(List<StrokeData> strokes, HistoryAction action) {
            switch (action.type) {
                case ADD: {
                    if (action.stroke != null && !strokes.contains(action.stroke)) {
                        int at = action.index;
                        if (at < 0 || at > strokes.size()) at = strokes.size();
                        strokes.add(at, action.stroke);
                    }
                    break;
                }
                case REMOVE:
                    strokes.remove(action.stroke);
                    break;
                case ADD_BATCH:
                    restoreBatch(strokes, action.batchStrokes, action.batchIndices);
                    break;
                case REMOVE_BATCH:
                    removeBatch(strokes, action.batchStrokes);
                    break;
                case CLEAR:
                    strokes.clear();
                    break;
                default:
                    break;
            }
        }

        public void undo() {
            if (pdfCurrentPage < 0 || pdfCurrentPage >= pageStrokes.size()
                || pdfCurrentPage >= undoStacks.size()) {
                return;
            }
            List<HistoryAction> stack = undoStacks.get(pdfCurrentPage);
            if (stack.isEmpty()) {
                Log.d(TAG, "当前页面没有可撤销的操作");
                return;
            }
            HistoryAction action = stack.remove(stack.size() - 1);
            applyUndo(pageStrokes.get(pdfCurrentPage), action);
            historyRedoStack().add(action);
            invalidate();
            Log.d(TAG, "撤销操作完成，当前页面笔迹数: " + pageStrokes.get(pdfCurrentPage).size());
        }

        /**
         * 重做栈改成「被撤销动作栈」：只有一次撤销之后才有内容可重做。
         * 这里保持每页一个 ArrayList<HistoryAction>，与 undoStacks 对称。
         */
        private List<HistoryAction> historyRedoStack() {
            while (undoRedoStacks.size() <= pdfCurrentPage) {
                undoRedoStacks.add(new ArrayList<HistoryAction>());
            }
            return undoRedoStacks.get(pdfCurrentPage);
        }

        private List<List<HistoryAction>> undoRedoStacks = new ArrayList<>();

        public void redo() {
            if (pdfCurrentPage < 0 || pdfCurrentPage >= pageStrokes.size()
                || pdfCurrentPage >= undoRedoStacks.size()) {
                return;
            }
            List<HistoryAction> redo = undoRedoStacks.get(pdfCurrentPage);
            if (redo.isEmpty()) {
                Log.d(TAG, "当前页面没有可重做的操作");
                return;
            }
            HistoryAction action = redo.remove(redo.size() - 1);
            List<StrokeData> strokes = pageStrokes.get(pdfCurrentPage);
            applyRedo(strokes, action);
            undoStacks.get(pdfCurrentPage).add(action);
            invalidate();
            Log.d(TAG, "重做操作完成，当前页面笔迹数: " + strokes.size());
        }

        public void clear(String clearType) {
            if (pdfCurrentPage < 0 || pdfCurrentPage >= pageStrokes.size()) {
                return;
            }

            switch (clearType) {
                case "current_page":
                case "selected": {
                    // "selected" 原来是空实现（只打日志），工具栏点「清除选中」什么都不会发生；
                    // 现在按选中集合删除，并记成一条可撤销的批量动作。
                    List<StrokeData> strokes = pageStrokes.get(pdfCurrentPage);
                    if ("selected".equals(clearType)) {
                        if (selectedStrokeIds.isEmpty()) {
                            Log.d(TAG, "清除选中笔迹: 当前没有选中项");
                            return;
                        }
                        deleteStrokesByIds(new ArrayList<>(selectedStrokeIds));
                        return;
                    }
                    if (!strokes.isEmpty()) {
                        pushHistoryAction(new HistoryAction(new ArrayList<>(strokes)));
                    }
                    strokes.clear();
                    invalidate();
                    Log.d(TAG, "清除当前页面笔迹");
                    break;
                }
                case "entire_document":
                    for (int i = 0; i < pageStrokes.size(); i++) {
                        List<StrokeData> pageList = pageStrokes.get(i);
                        if (pageList.isEmpty()) continue;
                        // 逐页各记一条，撤销时按原页还原
                        while (undoStacks.size() <= i) undoStacks.add(new ArrayList<HistoryAction>());
                        while (redoStacks.size() <= i) redoStacks.add(new ArrayList<StrokeData>());
                        redoStacks.get(i).clear();
                        undoStacks.get(i).add(new HistoryAction(new ArrayList<>(pageList)));
                        pageList.clear();
                    }
                    invalidate();
                    Log.d(TAG, "清除整个文档笔迹");
                    break;
                default:
                    Log.w(TAG, "未知的清除类型: " + clearType);
            }
        }

        public boolean canUndo() {
            if (pdfCurrentPage < 0 || pdfCurrentPage >= undoStacks.size()) {
                return false;
            }
            return !undoStacks.get(pdfCurrentPage).isEmpty();
        }

        public boolean canRedo() {
            if (pdfCurrentPage < 0 || pdfCurrentPage >= undoRedoStacks.size()) {
                return false;
            }
            return !undoRedoStacks.get(pdfCurrentPage).isEmpty();
        }

        /** 选中集合变化的回调（由外层 NativePDFView 转成 RN 事件）。 */
        public interface StrokesSelectedListener {
            void onStrokesSelected(List<String> strokeIds);
        }

        private StrokesSelectedListener strokesSelectedListener;

        public void setStrokesSelectedListener(StrokesSelectedListener listener) {
            this.strokesSelectedListener = listener;
        }

        public void deleteSelectedStrokes(String strokeIdsJson) {
            deleteStrokesByIds(parseStrokeIds(strokeIdsJson));
        }

        public void duplicateSelectedStrokes(String strokeIdsJson, float dx, float dy) {
            duplicateStrokesByIds(parseStrokeIds(strokeIdsJson), dx, dy);
        }

        public void moveSelectedStrokes(String strokeIdsJson, float dx, float dy) {
            moveStrokesByIds(parseStrokeIds(strokeIdsJson), dx, dy);
        }

        public void clearStrokeSelection() {
            clearSelection();
        }

        /**
         * 解析 JS 下发的 strokeIds。优先按 JSON 数组解析，失败回退逗号分隔
         * （分页/无限画布用的就是这两种形态）。
         */
        private List<String> parseStrokeIds(String strokeIdsJson) {
            List<String> ids = new ArrayList<>();
            if (strokeIdsJson == null || strokeIdsJson.trim().isEmpty()) {
                return ids;
            }
            try {
                org.json.JSONArray array = new org.json.JSONArray(strokeIdsJson);
                for (int i = 0; i < array.length(); i++) {
                    String id = array.optString(i, "");
                    if (!id.isEmpty()) ids.add(id);
                }
                return ids;
            } catch (Exception ignored) {
                // 回退逗号分隔
            }
            for (String piece : strokeIdsJson.split(",")) {
                String id = piece.trim();
                if (!id.isEmpty()) ids.add(id);
            }
            return ids;
        }

        public void lassoSelect(String selectionData) {
            Log.d(TAG, "套索选择: " + selectionData);
            // 可在此解析 selectionData 并更新 lassoPath
        }

        public void lassoComplete(String completionData) {
            Log.d(TAG, "套索完成: " + completionData);
            // 可在此处理套索完成逻辑
        }

        public void addImage(String imageUri) {
            addImage(imageUri, null);
        }

        /**
         * 插入图片并使用 JS 下发的元数据。
         *
         * meta 字段以 JS 实际下发为准（useNativeToolbarBridge.handleImageUpload）：
         * width / height / fileName / fileSize。
         * width/height 决定落图宽高比与页内尺寸上限 —— 不依赖解码位图的像素数，
         * 这样超大原图与解码尺寸异常都不会把图撑出页面。
         */
        public void addImage(String imageUri, String metaJson) {
            Log.d(TAG, "添加图片: " + imageUri);
            try {
                if (pdfCurrentPage < 0 || pdfCurrentPage >= pageStrokes.size()) {
                    Log.w(TAG, "addImage: 页面索引无效");
                    return;
                }
                Bitmap bitmap = null;
                if (imageUri != null && imageUri.startsWith("file://")) {
                    String path = imageUri.substring(7);
                    bitmap = BitmapFactory.decodeFile(path);
                } else {
                    Uri uri = Uri.parse(imageUri);
                    ContentResolver resolver = getContext().getContentResolver();
                    try (InputStream is = resolver.openInputStream(uri)) {
                        if (is != null) {
                            bitmap = BitmapFactory.decodeStream(is);
                        }
                    }
                }
                if (bitmap == null) {
                    Log.e(TAG, "addImage: 加载位图失败");
                    return;
                }
                float pageW = pdfView.getPageSize(pdfCurrentPage).getWidth();
                float pageH = pdfView.getPageSize(pdfCurrentPage).getHeight();

                // 宽高比优先取 meta（JS 选图时已拿到真实尺寸），缺失或非法才退回解码位图。
                float srcW = 0f, srcH = 0f;
                if (metaJson != null && !metaJson.isEmpty()) {
                    try {
                        org.json.JSONObject meta = new org.json.JSONObject(metaJson);
                        srcW = (float) meta.optDouble("width", 0d);
                        srcH = (float) meta.optDouble("height", 0d);
                    } catch (Exception e) {
                        Log.w(TAG, "addImage: meta 解析失败，退回位图尺寸: " + e.getMessage());
                    }
                }
                if (!(srcW > 0f) || !(srcH > 0f)) {
                    srcW = bitmap.getWidth();
                    srcH = bitmap.getHeight();
                }
                float ratio = srcH / Math.max(1f, srcW);

                // 先在页宽的 60% 内定宽，再把整体压进页高 90%：竖长图不会被裁掉。
                float targetW = pageW * 0.6f;
                float targetH = targetW * ratio;
                float maxH = pageH * 0.9f;
                if (targetH > maxH) {
                    targetH = maxH;
                    targetW = targetH / Math.max(0.0001f, ratio);
                }
                float x = (pageW - targetW) / 2f;
                float y = (pageH - targetH) / 2f;
                StrokeData imageStroke = new StrokeData(bitmap, x, y, targetW, targetH, UUID.randomUUID().toString());
                List<StrokeData> imgStrokes = pageStrokes.get(pdfCurrentPage);
                imgStrokes.add(imageStroke);
                // 记历史：插图也要能撤销（此前只清了重做栈，撤销按不到它）
                pushHistoryAction(new HistoryAction(HistoryAction.Type.ADD, imageStroke, imgStrokes.size() - 1));
                invalidate();
                emitHistoryStateChangeFromOverlay();
                Log.d(TAG, "addImage: 已添加图像");
            } catch (Exception e) {
                Log.e(TAG, "addImage 失败", e);
            }
        }

        /**
         * 在 PDF 页面上写入文本注释（真实绘制，且进入撤销栈）。
         *
         * 实现方式：把每一行文本用 Paint.getTextPath 转成路径，聚合成一条 Path 后
         * 存成 toolType="text" 的笔迹。这样文本与其它笔迹走同一条绘制/撤销/导出链路，
         * 不需要在 onDraw 里再加一套文本渲染分支。样式语义与 paged 的 insertText 对齐：
         * 支持字号、颜色、粗体、斜体、下划线与左/中/右对齐，支持 
 多行。
         */
        public void addTextAnnotation(String text, String styleJson) {
            if (text == null || text.isEmpty()) {
                Log.w(TAG, "addTextAnnotation: 文本为空，忽略");
                return;
            }
            if (pdfCurrentPage < 0 || pdfCurrentPage >= pageStrokes.size()) {
                Log.w(TAG, "addTextAnnotation: 页面索引无效");
                return;
            }

            org.json.JSONObject style;
            try {
                style = new org.json.JSONObject((styleJson == null || styleJson.isEmpty()) ? "{}" : styleJson);
            } catch (Exception e) {
                Log.w(TAG, "addTextAnnotation: 样式解析失败，按默认样式插入: " + e.getMessage());
                style = new org.json.JSONObject();
            }

            float fontSize = (float) style.optDouble("fontSize", 16d);
            if (!Float.isFinite(fontSize) || fontSize <= 0f) {
                fontSize = 16f;
            }
            String colorHex = style.optString("color", null);
            boolean bold = style.optBoolean("bold", false);
            boolean italic = style.optBoolean("italic", false);
            boolean underline = style.optBoolean("underline", false);
            String alignment = style.optString("alignment", "left");

            float pageW = pdfView.getPageSize(pdfCurrentPage).getWidth();
            float pageH = pdfView.getPageSize(pdfCurrentPage).getHeight();
            float x = (float) style.optDouble("x", pageW / 2f);
            float y = (float) style.optDouble("y", pageH / 2f);

            Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            textPaint.setColor(parseColorSafely(colorHex, currentColor));
            textPaint.setTextSize(fontSize);
            textPaint.setFakeBoldText(bold);
            textPaint.setTextSkewX(italic ? -0.25f : 0f);
            textPaint.setStyle(Paint.Style.FILL);

            Path textPath = new Path();
            String[] lines = text.split("\n", -1);
            float lineHeight = fontSize * 1.2f;
            for (int i = 0; i < lines.length; i++) {
                String line = lines[i];
                float lineWidth = textPaint.measureText(line);
                float drawX = x;
                if ("center".equals(alignment)) {
                    drawX = x - lineWidth / 2f;
                } else if ("right".equals(alignment)) {
                    drawX = x - lineWidth;
                }
                float baseline = y + i * lineHeight;
                if (!line.isEmpty()) {
                    textPaint.getTextPath(line, 0, line.length(), drawX, baseline, textPath);
                }
                if (underline) {
                    float thickness = Math.max(1f, fontSize / 16f);
                    textPath.addRect(drawX, baseline + fontSize * 0.16f,
                                     drawX + lineWidth, baseline + fontSize * 0.16f + thickness,
                                     Path.Direction.CW);
                }
            }

            List<StrokeData> strokes = pageStrokes.get(pdfCurrentPage);
            currentStrokeId = UUID.randomUUID().toString();
            StrokeData textStroke = new StrokeData(textPath, textPaint, currentStrokeId, "text");
            strokes.add(textStroke);
            pushHistoryAction(new HistoryAction(HistoryAction.Type.ADD, textStroke, strokes.size() - 1));

            invalidate();
            sendStrokeCommittedEvent(currentStrokeId);
            emitHistoryStateChangeFromOverlay();
            Log.d(TAG, String.format("addTextAnnotation: 已写入文本，页=%d, 字号=%.1f", pdfCurrentPage, fontSize));
        }

        /** 颜色解析失败时退回给定默认色，避免一个坏 hex 让整次插入失败。 */
        private int parseColorSafely(String colorHex, int fallback) {
            if (colorHex == null || colorHex.isEmpty()) {
                return fallback;
            }
            try {
                return Color.parseColor(colorHex);
            } catch (Exception e) {
                Log.w(TAG, "颜色解析失败，使用当前色: " + colorHex);
                return fallback;
            }
        }

        public void cleanup() {
            currentPath = null;
            currentPaint = null;
        }
    }

    // ==================== ML Kit 文本识别 ====================

    /**
     * 区域OCR：识别指定矩形区域内的文本
     * @param x 区域左上角X坐标（视图坐标）
     * @param y 区域左上角Y坐标（视图坐标）
     * @param width 区域宽度
     * @param height 区域高度
     * @param promise Promise回调
     */
    public void recognizeTextInRect(float x, float y, float width, float height, Promise promise) {
        try {
            // 1. 创建指定区域的位图
            int bitmapWidth = (int) width;
            int bitmapHeight = (int) height;

            if (bitmapWidth <= 0 || bitmapHeight <= 0) {
                promise.reject("E_INVALID_RECT", "无效的区域尺寸");
                return;
            }

            // 2. 创建一个与视图大小相同的位图来绘制完整内容
            Bitmap viewBitmap = Bitmap.createBitmap(getWidth(), getHeight(), Bitmap.Config.ARGB_8888);
            Canvas viewCanvas = new Canvas(viewBitmap);
            draw(viewCanvas); // 绘制整个 NativePDFView (包括 pdfView 和 drawingOverlay)

            // 3. 从完整视图位图中裁剪出所需区域
            int cropX = Math.max(0, (int) x);
            int cropY = Math.max(0, (int) y);

            if (cropX + bitmapWidth > viewBitmap.getWidth()) {
                bitmapWidth = viewBitmap.getWidth() - cropX;
            }
            if (cropY + bitmapHeight > viewBitmap.getHeight()) {
                bitmapHeight = viewBitmap.getHeight() - cropY;
            }

            if (bitmapWidth <= 0 || bitmapHeight <= 0) {
                promise.resolve("");
                viewBitmap.recycle();
                return;
            }

            Bitmap croppedBitmap = Bitmap.createBitmap(viewBitmap, cropX, cropY, bitmapWidth, bitmapHeight);
            viewBitmap.recycle(); // 释放大位图

            // 4. 使用ML Kit识别文本
            InputImage image = InputImage.fromBitmap(croppedBitmap, 0);
            TextRecognizer recognizer = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build());

            recognizer.process(image)
                .addOnSuccessListener(visionText -> {
                    String recognizedText = visionText.getText();
                    Log.d(TAG, "PDF OCR识别成功: " + recognizedText);
                    promise.resolve(recognizedText);
                    croppedBitmap.recycle();
                })
                .addOnFailureListener(e -> {
                    Log.e(TAG, "PDF OCR识别失败", e);
                    promise.reject("E_OCR_FAILED", "文本识别失败: " + e.getMessage());
                    croppedBitmap.recycle();
                });

        } catch (Exception e) {
            Log.e(TAG, "PDF OCR处理异常", e);
            promise.reject("E_OCR_ERROR", "OCR处理异常: " + e.getMessage());
        }
    }

    // ==================== 数据结构 ====================

    /**
     * 笔迹数据
     */
    private static class StrokeData {
        Path path;
        Paint paint;
        String id;
        String toolType;
        // 图像支持
        Bitmap bitmap;
        float imageX;
        float imageY;
        float imageW;
        float imageH;

        StrokeData(Path path, Paint paint, String id, String toolType) {
            this.path = new Path(path);
            this.paint = new Paint(paint);
            this.id = id;
            this.toolType = toolType;
        }

        StrokeData(Bitmap bitmap, float x, float y, float w, float h, String id) {
            this.bitmap = bitmap;
            this.imageX = x;
            this.imageY = y;
            this.imageW = w;
            this.imageH = h;
            this.id = id;
            this.toolType = "image";
            // 为了统一接口，提供一个透明画笔
            this.paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        }
    }
}
