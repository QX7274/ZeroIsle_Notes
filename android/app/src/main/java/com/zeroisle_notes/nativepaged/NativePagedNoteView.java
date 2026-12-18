package com.zeroisle_notes.nativepaged;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.util.Log;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.content.ContentResolver;
import java.io.InputStream;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.widget.ScrollView;
import android.widget.LinearLayout;
import android.view.ViewGroup;
import android.animation.ValueAnimator;

import com.zeroisle_notes.TouchTypeDetectionModule;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactContext;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.events.RCTEventEmitter;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;


import com.facebook.react.bridge.Promise;
import android.graphics.RectF;

// ML Kit
import com.zeroisle_notes.services.AIProcessingService;
import com.zeroisle_notes.ink.InkCore;
import com.google.mlkit.vision.common.InputImage;

/**
 * 分页笔记视图 - 支持可滚动浏览和自动新增页
 */
public class NativePagedNoteView extends ScrollView {

    private static final String TAG = "NativePagedNoteView";
    private static final int PAGE_SPACING = 60;
    private static final int AUTO_ADD_PAGE_THRESHOLD = 300;

    // 页面尺寸相关（动态计算）
    private int pageWidth;
    private int pageHeight;
    private int horizontalMargin;
    private static final float A4_RATIO = 1.414f; // A4纸比例（高/宽）

    private ScalableLinearLayout pagesContainer;
    private List<PageView> pageViews;
    private List<PageData> pages;

    private String noteId;
    private Map<String, Object> styleConfig;
    private String currentTool;
    private int currentColor;
    private float currentStrokeWidth;

    // ===== 手写手感配置（由 JS 通过 setToolConfig 下发）=====
    // 这些字段此前只被打印日志、从未真正影响绘制；现在逐项落到笔迹渲染上。
    private String penProfile = "fountain";
    private float pressureSensitivity = 0.9f;
    private float velocitySensitivity = 0.45f;
    private float taperIn = 0.28f;
    private float taperOut = 0.22f;
    private float smoothing = 0.72f;
    private float strokeOpacity = 1.0f;
    private String blendMode = "normal";
    // 防误触 / 手指模式 / 交互模式
    private boolean palmRejectionEnabled = true;
    // 形状填充开关：由工具栏「填充」下发的 toolConfig.fill 驱动
    private boolean shapeFillEnabled = false;
    // 当前形状：页面级绘制状态，由 setToolConfig 统一下发给每个 PageView
    private String pendingShape = "line";
    private String fingerMode = "gesture_only";
    private String interactionMode = "mixed";
    // 覆盖层：标尺 / 网格（工具栏下发；此前只改 JS 本地 state，原生完全不知情）
    private boolean showRuler = false;
    private boolean showGrid = false;

    // ===== 契约 4.2 新增键（全部可选，缺失即契约默认值）=====
    // 本轮生效：pressureEnabled / tiltEnabled（eraserMode 只保存，pixel 分支下一轮做）。
    // 其余键先读入并保存，避免下一轮再回来改一次 setToolConfig 的解析分支。
    private boolean pressureEnabled = true;
    private boolean tiltEnabled = true;
    private boolean predictionEnabled = true;
    private String eraserMode = "stroke";
    private boolean shapeSnapEnabled = false;
    private long shapeSnapDelayMs = 600L;
    private boolean magnifierEnabled = false;
    private float magnifierZoom = 2.0f;

    private int currentPage = 0;
    private boolean isAutoAddingPage = false;

    // 缩放相关
    private ScaleGestureDetector scaleDetector;
    private float scaleFactor = 1.0f;
    private static final float MIN_SCALE = 0.5f;
    private static final float MAX_SCALE = 3.0f;

    public NativePagedNoteView(Context context) {
        super(context);
        initialize();
    }

    private void initialize() {
        pages = new ArrayList<>();
        pageViews = new ArrayList<>();

        currentTool = "pen";
        currentColor = Color.BLACK;
        currentStrokeWidth = 2.0f;
        styleConfig = new HashMap<>();
        styleConfig.put("background", "blank");

        // 计算页面尺寸
        calculatePageDimensions();

        // 允许过度滚动
        setOverScrollMode(View.OVER_SCROLL_ALWAYS);
        setFillViewport(false);

        // 创建可缩放的线性容器，垂直堆叠页面
        pagesContainer = new ScalableLinearLayout(getContext());
        pagesContainer.setOrientation(LinearLayout.VERTICAL);
        pagesContainer.setBackgroundColor(Color.WHITE); // 白色背景

        // 第一页顶部间距20dp
        int topPadding = dpToPx(20);
        int bottomPadding = 400; // 增加底部padding以便触发自动添加
        pagesContainer.setPadding(0, topPadding, 0, bottomPadding);

        // ✅ 添加到 ScrollView，高度 WRAP_CONTENT，由容器自行测量
        addView(pagesContainer, new LayoutParams(
            LayoutParams.MATCH_PARENT,
            LayoutParams.WRAP_CONTENT
        ));

        // 添加第一页
        addNewPage();

        // 设置滚动监听
        setOnScrollChangeListener(new OnScrollChangeListener() {
            @Override
            public void onScrollChange(View v, int scrollX, int scrollY, int oldScrollX, int oldScrollY) {
                handleScroll(scrollY);
            }
        });

        // 初始化缩放手势检测器
        scaleDetector = new ScaleGestureDetector(getContext(), new ScaleListener());

        Log.d(TAG, "初始化完成");

        post(new Runnable() {
            @Override
            public void run() {
                sendReadyEvent();
                logLayoutState("初始化后");
            }
        });
    }

    private void calculatePageDimensions() {
        // 获取屏幕尺寸
        int screenWidth = getResources().getDisplayMetrics().widthPixels;
        int screenHeight = getResources().getDisplayMetrics().heightPixels;

        // 计算水平边距（屏幕宽度的5%，确保居中且有合适边距）
        horizontalMargin = (int)(screenWidth * 0.05f);

        // 可用宽度
        int availableWidth = screenWidth - (horizontalMargin * 2);

        // 根据A4比例计算页面尺寸
        pageWidth = availableWidth;
        pageHeight = (int)(pageWidth * A4_RATIO);

        // 确保页面高度不超过屏幕高度的80%
        int maxPageHeight = (int)(screenHeight * 0.8f);
        if (pageHeight > maxPageHeight) {
            pageHeight = maxPageHeight;
            pageWidth = (int)(pageHeight / A4_RATIO);
            // 重新计算边距以保持居中
            horizontalMargin = (screenWidth - pageWidth) / 2;
        }

        Log.d(TAG, String.format("页面尺寸计算完成 - 宽: %d, 高: %d, 边距: %d, 比例: %.2f",
            pageWidth, pageHeight, horizontalMargin, (float)pageHeight / pageWidth));
    }

    private int dpToPx(int dp) {
        float density = getResources().getDisplayMetrics().density;
        return Math.round(dp * density);
    }

    private void handleScroll(int scrollY) {
        // 由于容器已经缩放，子View的位置也是缩放后的，需要转换到未缩放坐标系
        int viewportCenterY = scrollY + getHeight() / 2;

        // 需要在未缩放坐标系中查找页面
        int scaledViewportCenter = (int)(viewportCenterY / scaleFactor);

        int newPage = currentPage;
        int pageIndex = 0;
        for (int i = 0; i < pagesContainer.getChildCount(); i++) {
            View child = pagesContainer.getChildAt(i);
            // 只处理 PageView，跳过分隔器
            if (!(child instanceof PageView)) {
                continue;
            }
            // child.getTop/Bottom 返回的是未缩放的原始位置
            int top = child.getTop();
            int bottom = child.getBottom();
            if (scaledViewportCenter >= top && scaledViewportCenter < bottom) {
                newPage = pageIndex;
                break;
            }
            pageIndex++;
        }

        if (newPage != currentPage) {
            currentPage = newPage;
            Log.d(TAG, "页面切换到: " + (currentPage + 1) + "/" + pages.size());
            sendPageChangeEvent(currentPage);
        }

        // 检查是否需要添加新页面（现在contentHeight是缩放后的）
        int contentHeight = pagesContainer.getMeasuredHeight();
        int visibleBottom = scrollY + getHeight();
        int distanceToBottom = contentHeight - visibleBottom;

        boolean isOnLastPage = (currentPage == pages.size() - 1);

        // 调试日志：每隔一段时间输出滚动信息
        if (scrollY % 500 < 50) {
            Log.d(TAG, String.format("滚动状态 - Y: %d, 容器高度: %d, 可见底部: %d, 距底部: %d, 当前页: %d/%d",
                scrollY, contentHeight, visibleBottom, distanceToBottom, currentPage + 1, pages.size()));
        }

        if (isOnLastPage
            && distanceToBottom < AUTO_ADD_PAGE_THRESHOLD
            && !isAutoAddingPage) {
            isAutoAddingPage = true;
            Log.d(TAG, String.format("触发添加新页面 - 距离底部: %d (缩放: %.2f)", distanceToBottom, scaleFactor));
            post(new Runnable() {
                @Override
                public void run() {
                    addNewPage();
                    isAutoAddingPage = false;
                }
            });
        }
    }

    public void addNewPage() {
        int newPageIndex = pages.size();

        Log.d(TAG, "========== 开始添加页面 #" + (newPageIndex + 1) + " ==========");

        // 创建页面数据
        PageData newPageData = new PageData();
        pages.add(newPageData);

        // 创建页面视图
        PageView newPageView = new PageView(getContext(), newPageIndex, newPageData);
        // 设置当前缩放因子
        newPageView.setParentScaleFactor(scaleFactor);
        // 新页必须继承当前的形状/填充配置：否则用户切到形状工具后再加页，
        // 新页会用默认形状，表现为「加的页里形状开关失灵」。
        newPageView.setShapeConfig(pendingShape, shapeFillEnabled);
        pageViews.add(newPageView);

        // 设置页面边距（使用动态计算的边距）
        int horizontalMargin = this.horizontalMargin;

        // 如果不是第一页，先添加分隔器
        if (newPageIndex > 0) {
            View separator = createSeparator();
            LinearLayout.LayoutParams sepParams = new LinearLayout.LayoutParams(
                pageWidth,  // 使用页面宽度，而非整个容器宽度
                PAGE_SPACING
            );
            sepParams.setMargins(horizontalMargin, 0, horizontalMargin, 0);
            pagesContainer.addView(separator, sepParams);
        }

        // 使用动态计算的页面尺寸
        LinearLayout.LayoutParams pageParams = new LinearLayout.LayoutParams(
            pageWidth,  // 使用动态宽度
            pageHeight  // 使用动态高度
        );

        // 设置居中边距
        pageParams.setMargins(horizontalMargin, 0, horizontalMargin, 0);
        pageParams.gravity = android.view.Gravity.CENTER_HORIZONTAL;

        // 添加到容器
        pagesContainer.addView(newPageView, pageParams);

        // 设置页面样式
        newPageView.setElevation(8);
        android.graphics.drawable.GradientDrawable background = new android.graphics.drawable.GradientDrawable();
        background.setColor(Color.WHITE);
        background.setCornerRadius(8);
        newPageView.setBackground(background);

        Log.d(TAG, String.format("页面 #%d 已添加 - 总页数: %d, 容器子View数: %d",
            newPageIndex + 1, pages.size(), pagesContainer.getChildCount()));

        // 强制触发完整的测量和布局流程
        post(new Runnable() {
            @Override
            public void run() {
                // 强制容器重新测量所有子View
                int widthSpec = MeasureSpec.makeMeasureSpec(
                    pagesContainer.getWidth(),
                    MeasureSpec.EXACTLY
                );
                int heightSpec = MeasureSpec.makeMeasureSpec(
                    0,
                    MeasureSpec.UNSPECIFIED
                );
                pagesContainer.measure(widthSpec, heightSpec);

                // 强制重新布局
                pagesContainer.layout(
                    pagesContainer.getLeft(),
                    pagesContainer.getTop(),
                    pagesContainer.getRight(),
                    pagesContainer.getTop() + pagesContainer.getMeasuredHeight()
                );

                // 请求ScrollView重新布局
                requestLayout();

                Log.d(TAG, "强制布局完成 - 容器新高度: " + pagesContainer.getMeasuredHeight());

                // 延迟输出布局信息
                postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        logLayoutState("添加页面 #" + (newPageIndex + 1) + " 后");
                    }
                }, 100);
            }
        });

        // 发送页面数量变化事件
        WritableMap event = Arguments.createMap();
        event.putInt("totalPages", pages.size());
        event.putInt("newPageIndex", newPageIndex);
        sendEvent("onPageAdded", event);
    }

    private View createSeparator() {
        LinearLayout separator = new LinearLayout(getContext());
        separator.setOrientation(LinearLayout.HORIZONTAL);
        separator.setGravity(android.view.Gravity.CENTER);

        // 左侧横线
        View leftLine = new View(getContext());
        leftLine.setBackgroundColor(Color.parseColor("#E0E0E0"));
        leftLine.setAlpha(0.3f);
        LinearLayout.LayoutParams lineParams = new LinearLayout.LayoutParams(0, 1);
        lineParams.weight = 1;
        separator.addView(leftLine, lineParams);

        // 中间三个圆点
        LinearLayout dotsContainer = new LinearLayout(getContext());
        dotsContainer.setOrientation(LinearLayout.HORIZONTAL);
        dotsContainer.setPadding(12, 0, 12, 0);
        for (int i = 0; i < 3; i++) {
            View dot = new View(getContext());
            android.graphics.drawable.GradientDrawable circle = new android.graphics.drawable.GradientDrawable();
            circle.setShape(android.graphics.drawable.GradientDrawable.OVAL);
            circle.setColor(Color.parseColor("#666666"));
            dot.setBackground(circle);
            dot.setAlpha(0.6f);
            LinearLayout.LayoutParams dotParams = new LinearLayout.LayoutParams(8, 8);
            dotParams.setMargins(6, 0, 6, 0);
            dotsContainer.addView(dot, dotParams);
        }
        separator.addView(dotsContainer);

        // 右侧横线
        View rightLine = new View(getContext());
        rightLine.setBackgroundColor(Color.parseColor("#E0E0E0"));
        rightLine.setAlpha(0.3f);
        LinearLayout.LayoutParams rightLineParams = new LinearLayout.LayoutParams(0, 1);
        rightLineParams.weight = 1;
        separator.addView(rightLine, rightLineParams);

        return separator;
    }

    private void logLayoutState(String context) {
        Log.d(TAG, "========== 布局状态: " + context + " ==========");
        Log.d(TAG, String.format("ScrollView - 高度: %d, 滚动Y: %d",
            getHeight(), getScrollY()));
        Log.d(TAG, String.format("容器 - 高度: %d, 宽度: %d, 子View数: %d (页面: %d), 缩放: %.2f",
            pagesContainer.getHeight(), pagesContainer.getWidth(),
            pagesContainer.getChildCount(), pages.size(), scaleFactor));

        int pageIndex = 0;
        for (int i = 0; i < pagesContainer.getChildCount(); i++) {
            View child = pagesContainer.getChildAt(i);
            ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) child.getLayoutParams();

            if (child instanceof PageView) {
                pageIndex++;
                Log.d(TAG, String.format("  页面 #%d - 高度: %d (期望: %d), Top: %d, Bottom: %d, Margins: [%d,%d,%d,%d]",
                    pageIndex,
                    child.getHeight(), params.height,
                    child.getTop(), child.getBottom(),
                    params.leftMargin, params.topMargin, params.rightMargin, params.bottomMargin));
            } else {
                Log.d(TAG, String.format("  分隔器 - 高度: %d (期望: %d), Top: %d, Bottom: %d",
                    child.getHeight(), params.height,
                    child.getTop(), child.getBottom()));
            }
        }

        // 计算期望的总高度
        int expectedHeight = pagesContainer.getPaddingTop() + pagesContainer.getPaddingBottom();
        for (int i = 0; i < pages.size(); i++) {
            if (i > 0) expectedHeight += PAGE_SPACING;
            expectedHeight += pageHeight; // 使用动态高度
        }

        Log.d(TAG, String.format("高度对比 - 实际: %d, 期望: %d, 差值: %d",
            pagesContainer.getHeight(), expectedHeight, pagesContainer.getHeight() - expectedHeight));
        Log.d(TAG, "===========================================");
    }

    // 使用标准 LinearLayout 作为容器

    private void sendReadyEvent() {
        WritableMap event = Arguments.createMap();
        event.putInt("totalPages", pages.size());
        event.putInt("currentPage", currentPage);
        sendEvent("onReady", event);
        Log.d(TAG, "分页笔记已就绪");
    }

    private void sendPageChangeEvent(int page) {
        WritableMap event = Arguments.createMap();
        event.putInt("page", page);
        event.putInt("totalPages", pages.size());
        sendEvent("onPageChange", event);
    }

    private void sendErrorEvent(String code, String message) {
        WritableMap event = Arguments.createMap();
        event.putString("code", code);
        event.putString("message", message);
        sendEvent("onError", event);
        Log.e(TAG, "错误: " + code + " - " + message);
    }

    private void sendEvent(String eventName, WritableMap params) {
        ReactContext reactContext = (ReactContext) getContext();
        reactContext.getJSModule(RCTEventEmitter.class).receiveEvent(getId(), eventName, params);
    }

    // 页面视图类
    private class PageView extends View {
        private int pageIndex;
        private PageData pageData;
        private Path currentPath;
        private Paint currentPaint;
        private List<StrokePoint> currentStrokePoints;

        // ===== 变宽笔迹的实时状态（契约 6.4 / 6.5）=====
        // currentWidths 与 currentStrokePoints 严格等长：每收一个采样点就配一个宽度。
        private final List<Float> currentWidths = new ArrayList<>();
        // 逐段 Path 缓存：Canvas 一段只能用一条 Paint 的线宽，变宽只能把曲线切段分别描边。
        private final List<Path> currentSegments = new ArrayList<>();
        private float[] currentSegmentValues = new float[0];
        private int currentSegmentCount = 0;
        // 低通后的速度：直接拿相邻两点算速度会因为抖动让宽度来回跳。
        private float filteredVelocity = 0.0f;
        private long lastSampleTimeMs = 0L;
        // 一次落笔内参数固定：工具栏随时可能改配置，但不该让画到一半的笔画中途变口径。
        private InkCore.InkParams strokeParams;

        private String currentTouchType = TouchTypeDetectionModule.TOUCH_TYPE_UNKNOWN;
        private boolean isStylusMode = false;

        // 父容器的缩放因子，用于触摸坐标转换（从缩放坐标系转回未缩放坐标系）
        private float parentScaleFactor = 1.0f;

        // 套索选择相关
        private Path lassoPath;
        private Paint lassoPaint;
        // 当前选中的笔迹 id 列表：供工具栏的「删除/复制/移动」使用。
        private List<String> currentSelection;

        // 形状绘制相关
        private String currentShape = "line";
        private boolean shapeFillEnabled = false;
        private float shapeStartX;
        private float shapeStartY;
        private int currentStrokeColor = Color.BLACK;

        // 激光笔相关
        private Path laserPath;
        private Paint laserPaint;

        public PageView(Context context, int pageIndex, PageData pageData) {
            super(context);
            this.pageIndex = pageIndex;
            this.pageData = pageData;
            this.currentStrokePoints = new ArrayList<>();

            setWillNotDraw(false);
        }

        /**
         * 由外层下发的形状与填充配置。
         * 为什么要这一层转发：currentShape / 形状填充都属于「页面级绘制状态」，
         * 真正的落笔发生在 PageView 的触摸回调里，外层直接改自己的字段是改不到这里的。
         */
        public void setShapeConfig(String shape, boolean fillEnabled) {
            if (shape != null && !shape.isEmpty()) {
                this.currentShape = shape;
            }
            this.shapeFillEnabled = fillEnabled;
            invalidate();
        }

        public void setParentScaleFactor(float scale) {
            if (this.parentScaleFactor != scale) {
                this.parentScaleFactor = scale;
                // 缩放因子改变，无需重绘（绘制由父容器缩放处理）
                // 此值仅用于触摸坐标转换
            }
        }

        @Override
        protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            setMeasuredDimension(pageWidth, pageHeight);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);

            // 绘制背景
            drawBackground(canvas);

            // 绘制历史笔迹
            for (StrokeData stroke : pageData.strokes) {
                if (stroke instanceof ImageStrokeData) {
                    ImageStrokeData img = (ImageStrokeData) stroke;
                    if (img.bitmap != null) {
                        android.graphics.RectF dst = new android.graphics.RectF(
                            img.x, img.y, img.x + img.w, img.y + img.h
                        );
                        canvas.drawBitmap(img.bitmap, null, dst, null);
                    }
                } else if (stroke instanceof TextStrokeData) {
                    // 文本笔迹：此前只被塞进 strokes 列表却从不绘制（insertText 仅打日志），
                    // 用户点了「添加文本」什么也看不到。这里按保存的样式真正画出来。
                    drawTextStroke(canvas, (TextStrokeData) stroke);
                } else {
                    // 确保历史笔迹在不同缩放级别下颜色深度一致
                    Paint renderPaint = new Paint(stroke.paint);
                    renderPaint.setDither(true);
                    renderPaint.setFilterBitmap(true);
                    if (stroke.widthSegments != null && stroke.widthSegmentValues != null) {
                        drawSegments(canvas, stroke.widthSegments, stroke.widthSegmentValues,
                            stroke.widthSegmentValues.length, renderPaint);
                    } else {
                        // 没有 widths 的旧记录：仍按 strokeWidth 定宽折线绘制（契约 5.3 硬性回归）
                        canvas.drawPath(stroke.path, renderPaint);
                    }
                }
            }

            // 绘制当前笔迹
            if (currentPath != null && currentPaint != null) {
                if (currentSegmentCount > 0) {
                    drawSegments(canvas, currentSegments, currentSegmentValues, currentSegmentCount, currentPaint);
                } else {
                    canvas.drawPath(currentPath, currentPaint);
                }
            }

            // 标尺覆盖层：工具栏「标尺」按钮下发（showRuler），画在最上层
            if (showRuler) {
                drawRulerOverlay(canvas);
            }
        }

        /**
         * 绘制一条文本笔迹。
         *
         * 为什么要单独处理对齐：工具栏的文本面板支持 左/中/右 对齐，
         * 而 Canvas.drawText 的 x 是「文字基线起点」。若直接用 x，
         * 选「居中」的文字会以起点为基准向右铺开，视觉上与用户预期（以落点为中心）不符。
         * 因此这里按 alignment 把起点左移相应宽度，并同样处理下划线。
         */
        private void drawTextStroke(Canvas canvas, TextStrokeData t) {
            if (t.text == null || t.text.isEmpty()) return;

            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setColor(parseColorSafely(t.colorHex, Color.BLACK));
            paint.setTextSize(t.fontSize);
            paint.setFakeBoldText(t.bold);
            paint.setTextSkewX(t.italic ? -0.25f : 0f);
            paint.setStyle(Paint.Style.FILL);
            paint.setDither(true);

            // 多行文本按换行拆分，行距取字号的 1.2 倍（与工具栏输入框的观感一致）
            String[] lines = t.text.split("\n", -1);
            float lineHeight = t.fontSize * 1.2f;
            for (int i = 0; i < lines.length; i++) {
                String line = lines[i];
                float lineWidth = paint.measureText(line);
                float drawX = t.x;
                if ("center".equals(t.alignment)) {
                    drawX = t.x - lineWidth / 2f;
                } else if ("right".equals(t.alignment)) {
                    drawX = t.x - lineWidth;
                }
                float drawY = t.y + i * lineHeight;
                canvas.drawText(line, drawX, drawY, paint);

                if (t.underline) {
                    Paint underlinePaint = new Paint(paint);
                    underlinePaint.setStrokeWidth(Math.max(1f, t.fontSize / 16f));
                    canvas.drawLine(drawX, drawY + t.fontSize * 0.16f,
                                    drawX + lineWidth, drawY + t.fontSize * 0.16f,
                                    underlinePaint);
                }
            }
        }

        /** 颜色解析失败时回落到默认值，绝不因为一个脏字段让整页渲染崩掉。 */
        private int parseColorSafely(String colorHex, int fallback) {
            if (colorHex == null || colorHex.isEmpty()) return fallback;
            try {
                return Color.parseColor(colorHex);
            } catch (IllegalArgumentException e) {
                return fallback;
            }
        }

        private void drawBackground(Canvas canvas) {
            String bg = (String) styleConfig.getOrDefault("background", "blank");

            switch (bg) {
                case "lined":
                    drawLines(canvas);
                    break;
                case "grid":
                    drawGrid(canvas);
                    break;
                case "dotted":
                    drawDots(canvas);
                    break;
                case "cornell":
                    drawCornell(canvas);
                    break;
            }

            // 网格覆盖层：工具栏「网格」按钮下发（showGrid），独立于纸张背景
            if (showGrid) {
                drawGridOverlay(canvas);
            }
        }

        /** 工具栏网格覆盖层：20px 细网格，透明度低于纸张背景线。 */
        private void drawGridOverlay(Canvas canvas) {
            Paint paint = new Paint();
            paint.setColor(Color.parseColor("#B0BEC5"));
            paint.setStrokeWidth(1);
            paint.setAlpha(90);

            float width = getWidth();
            float height = pageHeight;
            float size = 20;

            for (float x = 0; x <= width; x += size) {
                canvas.drawLine(x, 0, x, height, paint);
            }
            for (float y = 0; y <= height; y += size) {
                canvas.drawLine(0, y, width, y, paint);
            }
        }

        /** 工具栏标尺覆盖层：顶部/左侧刻度尺，主刻度每 50px 带数字。 */
        private void drawRulerOverlay(Canvas canvas) {
            Paint tickPaint = new Paint();
            tickPaint.setColor(Color.parseColor("#607D8B"));
            tickPaint.setStrokeWidth(1);
            tickPaint.setAlpha(160);

            Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            textPaint.setColor(Color.parseColor("#455A64"));
            textPaint.setTextSize(9);
            textPaint.setAlpha(180);

            float width = getWidth();
            float height = pageHeight;
            float minor = 10;
            float major = 50;

            // 顶部标尺：短刻度 + 每 50px 主刻度与数值
            for (float x = 0; x <= width; x += minor) {
                boolean isMajor = (Math.round(x) % (int) major) == 0;
                float len = isMajor ? 12 : 6;
                canvas.drawLine(x, 0, x, len, tickPaint);
                if (isMajor) {
                    canvas.drawText(String.valueOf((int) x), x + 2, len + 9, textPaint);
                }
            }

            // 左侧标尺：短刻度 + 每 50px 主刻度与数值
            for (float y = 0; y <= height; y += minor) {
                boolean isMajor = (Math.round(y) % (int) major) == 0;
                float len = isMajor ? 12 : 6;
                canvas.drawLine(0, y, len, y, tickPaint);
                if (isMajor) {
                    canvas.drawText(String.valueOf((int) y), len + 2, y + 9, textPaint);
                }
            }
        }

        private void drawLines(Canvas canvas) {
            Paint paint = new Paint();
            paint.setColor(Color.LTGRAY);
            paint.setStrokeWidth(1);

            float width = getWidth();
            float height = pageHeight;

            float spacing = 30;
            for (float y = spacing; y < height; y += spacing) {
                canvas.drawLine(20, y, width - 20, y, paint);
            }
        }

        private void drawGrid(Canvas canvas) {
            Paint paint = new Paint();
            paint.setColor(Color.LTGRAY);
            paint.setStrokeWidth(1);

            float width = getWidth();
            float height = pageHeight;

            float size = 20;
            for (float x = 0; x < width; x += size) {
                canvas.drawLine(x, 0, x, height, paint);
            }
            for (float y = 0; y < height; y += size) {
                canvas.drawLine(0, y, width, y, paint);
            }
        }

        private void drawDots(Canvas canvas) {
            Paint paint = new Paint();
            paint.setColor(Color.LTGRAY);

            float width = getWidth();
            float height = pageHeight;

            float spacing = 20;
            for (float x = spacing; x < width; x += spacing) {
                for (float y = spacing; y < height; y += spacing) {
                    canvas.drawCircle(x, y, 2, paint);
                }
            }
        }

        private void drawCornell(Canvas canvas) {
            Paint paint = new Paint();
            paint.setColor(Color.LTGRAY);
            paint.setStrokeWidth(1);

            float width = getWidth();
            float height = pageHeight;

            float leftMargin = width * 0.25f;
            float bottomMargin = height * 0.75f;

            canvas.drawLine(leftMargin, 0, leftMargin, height, paint);
            canvas.drawLine(0, bottomMargin, width, bottomMargin, paint);
        }

        /** 把 MotionEvent 原始坐标映射到当前页的局部坐标（考虑父容器缩放）。 */
        private float[] mapToPageCoordinates(float rawX, float rawY) {
            float pivotX = NativePagedNoteView.this.pagesContainer.getMeasuredWidth() / 2.0f;
            float pivotY = 0;
            float containerX = getLeft() + rawX;
            float containerY = getTop() + rawY;
            float unscaledContainerX = pivotX + (containerX - pivotX) / parentScaleFactor;
            float unscaledContainerY = pivotY + (containerY - pivotY) / parentScaleFactor;
            return new float[]{unscaledContainerX - getLeft(), unscaledContainerY - getTop()};
        }

        @Override
        public boolean onTouchEvent(MotionEvent event) {
            float rawX = event.getX();
            float rawY = event.getY();
            float pressure = event.getPressure();
            // AXIS_TILT 弧度：0=笔杆垂直屏幕，PI/2=完全侧躺（契约 4.2 tiltEnabled）
            float tilt = event.getAxisValue(MotionEvent.AXIS_TILT);
            float pivotX = NativePagedNoteView.this.pagesContainer.getMeasuredWidth() / 2.0f;
            float pivotY = 0;
            float[] mapped = mapToPageCoordinates(rawX, rawY);
            float x = mapped[0];
            float y = mapped[1];

            if (event.getAction() == MotionEvent.ACTION_DOWN) {
                currentTouchType = TouchTypeDetectionModule.detectTouchTypeFromMotionEvent(event, 0);
                isStylusMode = TouchTypeDetectionModule.TOUCH_TYPE_STYLUS.equals(currentTouchType);

                Log.d(TAG, String.format("PageView触摸检测 - 类型: %s, 是否手写笔: %s, 原始坐标: (%.1f, %.1f), 修正坐标: (%.1f, %.1f), 缩放: %.2f, 中心点: (%.1f, %.1f)",
                    currentTouchType, isStylusMode ? "是" : "否", rawX, rawY, x, y, parentScaleFactor, pivotX, pivotY));

                if (isStylusMode) {
                    getParent().requestDisallowInterceptTouchEvent(true);
                }
            }

            // 双指操作交给父视图处理（缩放）
            if (shouldDrawWithTouch(isStylusMode, event.getPointerCount())) {
                // 使用修正后的坐标进行绘制
                // 由于父容器 Canvas 会缩放绘制，这里使用除以缩放因子后的坐标
                // 确保笔迹准确落在触摸点上

                switch (event.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        // 手势模式下不落笔，只允许手势（滚动/缩放）
                        if ("gesture".equals(interactionMode)) {
                            return false;
                        }
                        startStroke(x, y, pressure, event.getEventTime(), tilt);
                        return true;
                    case MotionEvent.ACTION_MOVE: {
                        // 与 iOS coalescedTouches 对齐：把一帧内的历史采样点全部喂给笔迹，
                        // 避免 240Hz 手写笔在 Android 上被降采样成折线。
                        int historySize = event.getHistorySize();
                        for (int h = 0; h < historySize; h++) {
                            float[] historical = mapToPageCoordinates(
                                    event.getHistoricalX(0, h),
                                    event.getHistoricalY(0, h));
                            continueStroke(
                                    historical[0],
                                    historical[1],
                                    event.getHistoricalPressure(0, h),
                                    event.getHistoricalEventTime(h),
                                    event.getHistoricalAxisValue(MotionEvent.AXIS_TILT, 0, h));
                        }
                        continueStroke(x, y, pressure, event.getEventTime(), tilt);
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                        endStroke();
                        getParent().requestDisallowInterceptTouchEvent(false);
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        // 系统/父容器取消（如手势接管、系统栏弹出）时必须收尾当前笔迹，
                        // 否则 currentPath 会悬空到下一次落笔。
                        endStroke();
                        getParent().requestDisallowInterceptTouchEvent(false);
                        return true;
                }
            } else {
                // 非绘制触摸（手指 + 防误触开启，或双指），让父视图处理滚动/缩放
                return false;
            }

            return false;
        }

        private void startStroke(float x, float y, float pressure, long eventTime, float tilt) {
            // 请求父View不拦截触摸事件
            getParent().requestDisallowInterceptTouchEvent(true);

            Log.d(TAG, String.format("开始工具操作: %s", currentTool));

            // 根据工具类型处理
            if ("eraser".equals(currentTool)) {
                startErasing(x, y);
            } else if ("lasso".equals(currentTool) || "select".equals(currentTool)) {
                startLassoSelection(x, y);
            } else if ("shape".equals(currentTool)) {
                startShape(x, y);
            } else if ("laser".equals(currentTool)) {
                startLaser(x, y);
            } else {
                // 默认绘图工具
                startDefaultDrawing(x, y, pressure, eventTime, tilt);
            }
        }

        private void startDefaultDrawing(float x, float y, float pressure, long eventTime, float tilt) {
            currentPath = new Path();
            currentPath.moveTo(x, y);

            currentPaint = new Paint();
            currentPaint.setColor(currentColor);
            currentPaint.setStyle(Paint.Style.STROKE);
            currentPaint.setStrokeCap(Paint.Cap.ROUND);
            currentPaint.setStrokeJoin(Paint.Join.ROUND);
            currentPaint.setAntiAlias(true);
            currentPaint.setDither(true);
            currentPaint.setFilterBitmap(true);
            currentPaint.setAlpha(alphaForTool());
            applyBlendMode(currentPaint);

            // 落笔时锁定参数：整条笔画共用一个口径，中途改配置不会造成宽窄断层
            strokeParams = buildInkParams();

            currentStrokePoints.clear();
            currentWidths.clear();
            currentSegments.clear();
            currentSegmentValues = new float[0];
            currentSegmentCount = 0;
            filteredVelocity = 0.0f;
            lastSampleTimeMs = eventTime;

            currentStrokePoints.add(new StrokePoint(x, y, pressure));
            // 起点没有历史速度，按 0 处理：起笔本来就应该是最粗的一端
            currentWidths.add(computeWidth(pressure, 0.0f, tilt));
            currentPaint.setStrokeWidth(currentWidths.get(0));

            invalidate();
        }

        /**
         * 工具/笔型决定基础线宽。此前「钢笔/圆珠笔/毛笔」选了没区别，
         * 现在基础线宽 + 压感 + 速度共同决定落笔粗细。
         */
        private float baseWidthForTool() {
            float width = currentStrokeWidth;
            if ("highlighter".equals(currentTool)) {
                return width * 2f;
            }
            if ("pencil".equals(currentTool)) {
                return width * 0.8f;
            }
            if ("brush".equals(currentTool)) {
                return width * 1.5f;
            }
            if ("ballpoint".equals(penProfile)) {
                return width * 0.85f;
            }
            return width;
        }

        /**
         * 把 JS 下发的手感配置翻译成 InkCore 参数。
         *
         * 工具带来的宽度缩放（highlighter×2 / pencil×0.8 / brush×1.5）已经折进
         * baseWidthForTool()，所以这里 widthScale 固定为 1，否则会乘两次。
         */
        private InkCore.InkParams buildInkParams() {
            InkCore.InkParams params = InkCore.paramsForProfile(InkCore.profileForTool(currentTool));
            params.pressureSensitivity = pressureSensitivity;
            params.velocitySensitivity = velocitySensitivity;
            params.taperIn = taperIn;
            params.taperOut = taperOut;
            params.smoothing = smoothing;
            params.pressureEnabled = pressureEnabled;
            params.tiltEnabled = tiltEnabled;
            params.widthScale = 1.0f;
            return params;
        }

        /**
         * 单点线宽。口径全部交给 InkCore：压感/速度/倾斜相乘后夹在 [0.35*base, 2.2*base]
         * （契约 6.4），与无限画布算出同一结果；marker 由 InkCore 的 fixedWidth 短路成定宽。
         */
        private float computeWidth(float pressure, float velocity, float tilt) {
            InkCore.InkParams params = strokeParams != null ? strokeParams : buildInkParams();
            return InkCore.sampleWidth(baseWidthForTool(), pressure, velocity, tilt, params);
        }

        private void ensureSegmentCapacity(int count) {
            while (currentSegments.size() < count) {
                currentSegments.add(new Path());
            }
            if (currentSegmentValues.length < count) {
                currentSegmentValues = new float[count];
            }
        }

        /**
         * 重建当前笔迹的几何：整条 Path（兜底绘制）+ 逐段 Path（变宽带渲染）。
         *
         * 每收一个点就整条重建，而不是只追加最后一段：Catmull-Rom 的控制点依赖后一个点，
         * 只追加会让最后一段停在「用镜像点推算」的临时形状上，抬手瞬间跳一下。
         * 单笔采样点量级是几百，且 Path 对象全部复用（reset 而非新建），没有额外分配。
         */
        private void rebuildCurrentGeometry() {
            int count = currentStrokePoints.size();
            if (currentPath == null) {
                currentPath = new Path();
            }
            currentPath.reset();
            currentSegmentCount = 0;
            if (count == 0) {
                return;
            }

            // 防御：points 与 widths 必须等长，极端情况用末位宽度补齐，避免下标越界
            while (currentWidths.size() < count) {
                currentWidths.add(currentWidths.isEmpty()
                    ? currentStrokeWidth : currentWidths.get(currentWidths.size() - 1));
            }

            float[] xs = new float[count];
            float[] ys = new float[count];
            for (int i = 0; i < count; i++) {
                StrokePoint point = currentStrokePoints.get(i);
                xs[i] = point.x;
                ys[i] = point.y;
            }
            currentPath.moveTo(xs[0], ys[0]);

            int segmentCount = count - 1;
            if (segmentCount <= 0) {
                return;
            }
            ensureSegmentCapacity(segmentCount);
            float[] controls = new float[4];
            for (int i = 0; i < segmentCount; i++) {
                InkCore.catmullRomControls(xs, ys, i, smoothing, controls);
                currentPath.cubicTo(controls[0], controls[1], controls[2], controls[3], xs[i + 1], ys[i + 1]);

                Path segment = currentSegments.get(i);
                segment.reset();
                segment.moveTo(xs[i], ys[i]);
                segment.cubicTo(controls[0], controls[1], controls[2], controls[3], xs[i + 1], ys[i + 1]);
                currentSegmentValues[i] = (currentWidths.get(i) + currentWidths.get(i + 1)) * 0.5f;
            }
            currentSegmentCount = segmentCount;
        }

        /** 变宽描边：逐段换线宽单独 drawPath，Round cap 让相邻段接缝自然衔接。 */
        private void drawSegments(Canvas canvas, List<Path> segments, float[] values, int segmentCount, Paint basePaint) {
            if (segmentCount <= 0 || values == null) {
                return;
            }
            Paint paint = new Paint(basePaint);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            int limit = Math.min(segmentCount, Math.min(segments.size(), values.length));
            for (int i = 0; i < limit; i++) {
                paint.setStrokeWidth(Math.max(0.1f, values[i]));
                canvas.drawPath(segments.get(i), paint);
            }
        }

        private int alphaForTool() {
            int opacityAlpha = Math.round(Math.max(0f, Math.min(1f, strokeOpacity)) * 255f);
            if ("highlighter".equals(currentTool)) {
                return Math.round(opacityAlpha * 0.5f);
            }
            if ("pencil".equals(currentTool)) {
                return Math.round(opacityAlpha * 0.7f);
            }
            return opacityAlpha;
        }

        private void applyBlendMode(Paint paint) {
            if ("multiply".equals(blendMode)) {
                paint.setXfermode(new android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.MULTIPLY));
            } else if ("screen".equals(blendMode)) {
                paint.setXfermode(new android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.SCREEN));
            } else {
                paint.setXfermode(null);
            }
        }

        private void startErasing(float x, float y) {
            Log.d(TAG, "开始橡皮擦");
            eraseAt(x, y);
        }

        private void eraseAt(float x, float y) {
            if (pageData.strokes.isEmpty()) return;

            // 橡皮擦半径
            float eraserRadius = currentStrokeWidth * 3;

            // 从后往前检查笔迹，删除与橡皮擦相交的笔迹
            for (int i = pageData.strokes.size() - 1; i >= 0; i--) {
                StrokeData stroke = pageData.strokes.get(i);

                // 检查笔迹是否与橡皮擦点相交
                boolean shouldErase = false;

                // 方法1: 检查橡皮擦点是否在笔迹附近
                android.graphics.Path path = stroke.path;
                android.graphics.RectF bounds = new android.graphics.RectF();
                path.computeBounds(bounds, true);

                if (bounds.contains(x, y)) {
                    // 计算点到路径的最短距离
                    float minDistance = Float.MAX_VALUE;
                    android.graphics.PathMeasure pathMeasure = new android.graphics.PathMeasure(path, false);
                    float[] pos = new float[2];
                    float[] tan = new float[2];

                    for (float distance = 0; distance < pathMeasure.getLength(); distance += 5) {
                        pathMeasure.getPosTan(distance, pos, tan);
                        float dist = (float) Math.sqrt(
                            Math.pow(x - pos[0], 2) + Math.pow(y - pos[1], 2)
                        );
                        minDistance = Math.min(minDistance, dist);
                    }

                    if (minDistance <= eraserRadius) {
                        shouldErase = true;
                    }
                }

                // 方法2: 检查笔迹边界是否与橡皮擦区域相交
                if (!shouldErase) {
                    android.graphics.RectF eraserRect = new android.graphics.RectF(
                        x - eraserRadius, y - eraserRadius,
                        x + eraserRadius, y + eraserRadius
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
                    StrokeData erased = pageData.strokes.get(i);
                    pageData.strokes.remove(i);
                    pushHistoryAction(pageData, new HistoryAction(
                        HistoryAction.Type.REMOVE_STROKE, erased, i));
                    invalidate();
                    Log.d(TAG, "擦除笔迹 " + i);
                    break; // 每次只擦除一个笔迹
                }
            }
        }

        private void startLassoSelection(float x, float y) {
            Log.d(TAG, "开始套索选择");
            lassoPath = new Path();
            lassoPath.moveTo(x, y);
            lassoPaint = new Paint();
            lassoPaint.setColor(Color.BLUE);
            lassoPaint.setStyle(Paint.Style.STROKE);
            lassoPaint.setStrokeWidth(2);
            lassoPaint.setAntiAlias(true);
        }

        private void startShape(float x, float y) {
            Log.d(TAG, "开始绘制形状: " + currentShape);
            shapeStartX = x;
            shapeStartY = y;
            currentPath = new Path();
            currentPaint = new Paint();
            currentPaint.setColor(currentStrokeColor);
            // 填充开关真正生效：此前无论开关如何都固定 STROKE，
            // 用户拨「填充」看不到任何变化（开关是假的）。
            currentPaint.setStyle(shapeFillEnabled ? Paint.Style.FILL : Paint.Style.STROKE);
            currentPaint.setStrokeWidth(currentStrokeWidth);
            currentPaint.setAntiAlias(true);
            currentPaint.setStrokeCap(Paint.Cap.ROUND);
            currentPaint.setStrokeJoin(Paint.Join.ROUND);
        }

        private void startLaser(float x, float y) {
            Log.d(TAG, "开始激光笔");
            laserPath = new Path();
            laserPath.moveTo(x, y);
            laserPaint = new Paint();
            laserPaint.setColor(Color.RED);
            laserPaint.setStyle(Paint.Style.STROKE);
            laserPaint.setStrokeWidth(currentStrokeWidth * 2);
            laserPaint.setAntiAlias(true);
            laserPaint.setAlpha(204); // 80% alpha
        }

        private void continueLassoSelection(float x, float y) {
            if (lassoPath != null) {
                lassoPath.lineTo(x, y);
                invalidate();
            }
        }

        private void endLassoSelection() {
            if (lassoPath == null) return;

            lassoPath.close();
            Log.d(TAG, "套索选择结束");

            // 查找套索内的笔迹
            List<String> selectedStrokeIds = new ArrayList<>();

            for (StrokeData stroke : pageData.strokes) {
                if (isStrokeSelectedByLasso(stroke, lassoPath)) {
                    selectedStrokeIds.add(stroke.id);
                    Log.d(TAG, "选中笔迹: " + stroke.id);
                }
            }

            Log.d(TAG, "选中 " + selectedStrokeIds.size() + " 个笔迹");

            // 高亮显示选中的笔迹
            if (selectedStrokeIds.size() > 0) {
                lassoPaint.setColor(Color.GREEN);
                lassoPaint.setAlpha(51); // 20% alpha

                // 记住选中集合：工具栏的「删除/复制/完成」需要据此操作。
                // 此前只在事件里报给 JS、本地不留状态，于是 JS 即使想操作也无从下手，
                // 工具栏只能被迫降级成「暂不支持」。
                currentSelection = new ArrayList<>(selectedStrokeIds);

                // 把选中的笔迹 id 上报给 JS（工具栏的套索回调此前是断的）
                WritableMap event = Arguments.createMap();
                com.facebook.react.bridge.WritableArray ids = Arguments.createArray();
                for (String id : selectedStrokeIds) {
                    ids.pushString(id);
                }
                event.putArray("strokeIds", ids);
                event.putInt("count", selectedStrokeIds.size());
                NativePagedNoteView.this.sendEvent("onStrokesSelected", event);

                // 3 秒后自动清除选中态。
                // 但用户如果在这期间点了「删除/复制」，操作会先把它清掉（见 clearSelection），
                // 不会出现「操作完高亮还挂着」的错觉。
                postDelayed(() -> {
                    if (currentSelection != null && !currentSelection.isEmpty()) {
                        currentSelection = null;
                        lassoPath = null;
                        lassoPaint = null;
                        invalidate();
                    }
                }, 3000);
            } else {
                // 没有选中任何内容，立即清除
                currentSelection = null;
                lassoPath = null;
                lassoPaint = null;
                invalidate();
            }
        }

        /** 清掉选中态与套索高亮（操作完成或用户取消后调用）。 */
        private void clearSelection() {
            currentSelection = null;
            lassoPath = null;
            lassoPaint = null;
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

        private void continueLaser(float x, float y) {
            if (laserPath != null) {
                laserPath.lineTo(x, y);
                invalidate();
            }
        }

        private void endLaser() {
            if (laserPath == null) return;

            Log.d(TAG, "激光笔结束，开始淡出");

            // 创建淡出动画
            ValueAnimator fadeAnimator = ValueAnimator.ofFloat(0.8f, 0.0f);
            fadeAnimator.setDuration(3000);
            fadeAnimator.setInterpolator(new android.view.animation.DecelerateInterpolator());

            fadeAnimator.addUpdateListener(animation -> {
                float alpha = (float) animation.getAnimatedValue();
                if (laserPaint != null) {
                    laserPaint.setAlpha((int) (alpha * 255));
                    invalidate();
                }
            });

            fadeAnimator.addListener(new android.animation.AnimatorListenerAdapter() {
                @Override
                public void onAnimationEnd(android.animation.Animator animation) {
                    laserPath = null;
                    laserPaint = null;
                    invalidate();
                }
            });

            fadeAnimator.start();
        }

        private void updateShapePath(float x, float y) {
            if (currentPath == null) return;

            currentPath.reset();

            if ("line".equals(currentShape)) {
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo(x, y);
            } else if ("rectangle".equals(currentShape)) {
                currentPath.addRect(
                    Math.min(shapeStartX, x),
                    Math.min(shapeStartY, y),
                    Math.max(shapeStartX, x),
                    Math.max(shapeStartY, y),
                    Path.Direction.CW
                );
            } else if ("circle".equals(currentShape)) {
                float radius = (float) Math.sqrt(
                    Math.pow(x - shapeStartX, 2) + Math.pow(y - shapeStartY, 2)
                );
                currentPath.addCircle(shapeStartX, shapeStartY, radius, Path.Direction.CW);
            } else if ("arrow".equals(currentShape)) {
                // 箭头
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo(x, y);

                double angle = Math.atan2(y - shapeStartY, x - shapeStartX);
                float arrowLength = 15;
                float arrowAngle = (float) (Math.PI / 6);

                currentPath.moveTo(x, y);
                currentPath.lineTo(
                    (float) (x - arrowLength * Math.cos(angle - arrowAngle)),
                    (float) (y - arrowLength * Math.sin(angle - arrowAngle))
                );
                currentPath.moveTo(x, y);
                currentPath.lineTo(
                    (float) (x - arrowLength * Math.cos(angle + arrowAngle)),
                    (float) (y - arrowLength * Math.sin(angle + arrowAngle))
                );
            } else if ("triangle".equals(currentShape)) {
                // 三角形
                float midX = (shapeStartX + x) / 2;
                currentPath.moveTo(midX, shapeStartY);
                currentPath.lineTo(shapeStartX, y);
                currentPath.lineTo(x, y);
                currentPath.close();
            } else if ("diamond".equals(currentShape)) {
                // 菱形
                float midX = (shapeStartX + x) / 2;
                float midY = (shapeStartY + y) / 2;
                currentPath.moveTo(midX, shapeStartY);
                currentPath.lineTo(x, midY);
                currentPath.lineTo(midX, y);
                currentPath.lineTo(shapeStartX, midY);
                currentPath.close();
            } else if ("star".equals(currentShape)) {
                // 五角星
                float centerX = (shapeStartX + x) / 2;
                float centerY = (shapeStartY + y) / 2;
                float radius = Math.min(Math.abs(x - shapeStartX), Math.abs(y - shapeStartY)) / 2;

                for (int i = 0; i < 5; i++) {
                    double angle = i * 2 * Math.PI / 5 - Math.PI / 2; // 从顶部开始
                    float pointX = centerX + radius * (float) Math.cos(angle);
                    float pointY = centerY + radius * (float) Math.sin(angle);

                    if (i == 0) {
                        currentPath.moveTo(pointX, pointY);
                    } else {
                        currentPath.lineTo(pointX, pointY);
                    }
                }
                currentPath.close();
            } else if ("ellipse".equals(currentShape)) {
                // 椭圆：以起止点为包围盒，与「从左上拖到右下」的直觉一致
                android.graphics.RectF rect = new android.graphics.RectF(
                    Math.min(shapeStartX, x), Math.min(shapeStartY, y),
                    Math.max(shapeStartX, x), Math.max(shapeStartY, y));
                currentPath.addOval(rect, Path.Direction.CW);
            } else if ("parallelogram".equals(currentShape)) {
                // 平行四边形：以上下边错位偏移构成
                float left = Math.min(shapeStartX, x);
                float right = Math.max(shapeStartX, x);
                float top = Math.min(shapeStartY, y);
                float bottom = Math.max(shapeStartY, y);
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
                float cx = (shapeStartX + x) / 2f;
                float cy = (shapeStartY + y) / 2f;
                float rx = Math.abs(x - shapeStartX) / 2f;
                float ry = Math.abs(y - shapeStartY) / 2f;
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
                // 弧形：半椭圆弧（从左上到右下），保持开放不闭合
                android.graphics.RectF rect = new android.graphics.RectF(
                    Math.min(shapeStartX, x), Math.min(shapeStartY, y),
                    Math.max(shapeStartX, x), Math.max(shapeStartY, y));
                currentPath.addArc(rect, 180f, 180f);
            } else if ("curve".equals(currentShape)) {
                // 曲线：用三次贝塞尔把起止点连成一条平滑弧
                float midX = (shapeStartX + x) / 2f;
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.cubicTo(midX, shapeStartY - Math.abs(y - shapeStartY) * 0.6f,
                                    midX, y + Math.abs(y - shapeStartY) * 0.6f,
                                    x, y);
            } else if ("rounded_rect".equals(currentShape)) {
                android.graphics.RectF rect = new android.graphics.RectF(
                    Math.min(shapeStartX, x), Math.min(shapeStartY, y),
                    Math.max(shapeStartX, x), Math.max(shapeStartY, y));
                currentPath.addRoundRect(rect, 16f, 16f, Path.Direction.CW);
            } else if ("double_arrow".equals(currentShape)) {
                // 双向箭头：一条线 + 两端箭头
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo(x, y);
                float arrowLength = 15;
                float arrowAngle = (float) (Math.PI / 6);
                double angle = Math.atan2(y - shapeStartY, x - shapeStartX);
                currentPath.moveTo(x, y);
                currentPath.lineTo((float) (x - arrowLength * Math.cos(angle - arrowAngle)),
                                   (float) (y - arrowLength * Math.sin(angle - arrowAngle)));
                currentPath.moveTo(x, y);
                currentPath.lineTo((float) (x - arrowLength * Math.cos(angle + arrowAngle)),
                                   (float) (y - arrowLength * Math.sin(angle + arrowAngle)));
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo((float) (shapeStartX + arrowLength * Math.cos(angle - arrowAngle)),
                                   (float) (shapeStartY + arrowLength * Math.sin(angle - arrowAngle)));
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo((float) (shapeStartX + arrowLength * Math.cos(angle + arrowAngle)),
                                   (float) (shapeStartY + arrowLength * Math.sin(angle + arrowAngle)));
            } else if ("heart".equals(currentShape)) {
                float left = Math.min(shapeStartX, x);
                float right = Math.max(shapeStartX, x);
                float top = Math.min(shapeStartY, y);
                float bottom = Math.max(shapeStartY, y);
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
                // 云朵：五段三次贝塞尔围成的闭合轮廓，填充与描边都成立。
                // 全部用归一化坐标（相对起止点包围盒）描述，任意拖动尺寸下都不变形。
                float left = Math.min(shapeStartX, x);
                float right = Math.max(shapeStartX, x);
                float top = Math.min(shapeStartY, y);
                float bottom = Math.max(shapeStartY, y);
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
                // 对话框：圆角气泡 + 左下拖出的尖角（两条独立闭合轮廓，填充时叠成一个气球）。
                float left = Math.min(shapeStartX, x);
                float right = Math.max(shapeStartX, x);
                float top = Math.min(shapeStartY, y);
                float bottom = Math.max(shapeStartY, y);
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
                // 标注：直角框 + 右下引线尖角，与对话框（圆角、左侧尖角）形态可区分。
                float left = Math.min(shapeStartX, x);
                float right = Math.max(shapeStartX, x);
                float top = Math.min(shapeStartY, y);
                float bottom = Math.max(shapeStartY, y);
                float w = right - left;
                float h = bottom - top;
                android.graphics.RectF body = new android.graphics.RectF(left, top, right, top + h * 0.72f);
                currentPath.addRect(body, Path.Direction.CW);
                currentPath.moveTo(right - w * 0.38f, body.bottom - 1f);
                currentPath.lineTo(right, bottom);
                currentPath.lineTo(right - w * 0.12f, body.bottom - 1f);
                currentPath.close();
            } else {
                // 未知形状：明确告警后再回落成直线。
                // 此前是**静默**画直线 —— 用户选「云朵」画出来是条线，且没有任何提示，
                // 属于最难排查的一类「功能看起来有、实际不对」。现在至少留可诊断日志。
                Log.w(TAG, "未实现的形状 " + currentShape + "，已回落到直线；"
                        + "请检查 JS 侧形状清单与本方法的分支是否同步");
                currentPath.moveTo(shapeStartX, shapeStartY);
                currentPath.lineTo(x, y);
            }

            invalidate();
        }

        private void endShape() {
            if (currentPath != null && currentPaint != null) {
                // 落笔时再对齐一次填充状态：用户可能在下拉预览期间拨了填充开关，
                // 以「抬手那一刻」的开关为准，与所见即所得一致。
                currentPaint.setStyle(shapeFillEnabled ? Paint.Style.FILL : Paint.Style.STROKE);
                // 保存形状
                String strokeId = UUID.randomUUID().toString();
                StrokeData newStroke = new StrokeData(strokeId, currentPath, currentPaint, new ArrayList<>());
                pageData.strokes.add(newStroke);
                pushHistoryAction(pageData, new HistoryAction(
                    HistoryAction.Type.ADD_STROKE, newStroke, pageData.strokes.size() - 1));

                // 发送笔迹提交事件
                WritableMap event = Arguments.createMap();
                event.putString("strokeId", strokeId);
                event.putString("tool", "shape");
                event.putString("shape", currentShape);
                sendEvent("onStrokeCommitted", event);

                Log.d(TAG, "形状绘制完成: " + currentShape);
            }

            // 清理
            currentPath = null;
            currentPaint = null;
            invalidate();
        }

        private void continueStroke(float x, float y, float pressure, long eventTime, float tilt) {
            if ("eraser".equals(currentTool)) {
                eraseAt(x, y);
            } else if ("lasso".equals(currentTool) || "select".equals(currentTool)) {
                continueLassoSelection(x, y);
            } else if ("shape".equals(currentTool)) {
                updateShapePath(x, y);
            } else if ("laser".equals(currentTool)) {
                continueLaser(x, y);
            } else {
                // 默认绘图
                if (currentPath != null && !currentStrokePoints.isEmpty()) {
                    StrokePoint last = currentStrokePoints.get(currentStrokePoints.size() - 1);
                    // 距离过近的采样点丢弃：否则速度会被算成 0，宽度按「静止」放大，笔迹发胖起疙瘩
                    if (!InkCore.shouldDropSample(last.x, last.y, x, y)) {
                        long deltaMs = Math.max(1L, eventTime - lastSampleTimeMs);
                        float measured = InkCore.velocityOf(x - last.x, y - last.y, deltaMs);
                        filteredVelocity = InkCore.smoothVelocity(filteredVelocity, measured);
                        lastSampleTimeMs = eventTime;

                        currentStrokePoints.add(new StrokePoint(x, y, pressure));
                        currentWidths.add(computeWidth(pressure, filteredVelocity, tilt));
                        currentPaint.setStrokeWidth(currentWidths.get(currentWidths.size() - 1));
                        // 折线改 Catmull-Rom 曲线：张力由 smoothing 控制，急转角另由 InkCore 保锐
                        rebuildCurrentGeometry();
                        invalidate();
                    }
                }
            }
        }

        private void endStroke() {
            if ("eraser".equals(currentTool)) {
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

            // 恢复父View的触摸事件拦截
            getParent().requestDisallowInterceptTouchEvent(false);
        }

        private void endDefaultDrawing() {
            if (currentPath != null && currentPaint != null && currentStrokePoints.size() > 1) {
                StrokeData newStroke = new StrokeData(currentPath, currentPaint, new ArrayList<>(currentStrokePoints));
                bakeStrokeWidths(newStroke);
                pageData.strokes.add(newStroke);
                pushHistoryAction(pageData, new HistoryAction(
                    HistoryAction.Type.ADD_STROKE, newStroke, pageData.strokes.size() - 1));

                WritableMap event = Arguments.createMap();
                event.putString("strokeId", UUID.randomUUID().toString());
                event.putString("tool", currentTool);
                ReactContext reactContext = (ReactContext) getContext();
                reactContext.getJSModule(RCTEventEmitter.class).receiveEvent(
                    NativePagedNoteView.this.getId(), "onStrokeCommitted", event);
                NativePagedNoteView.this.sendHistoryStateChangeEvent();

                currentPath = null;
                currentPaint = null;
                currentStrokePoints.clear();
                currentWidths.clear();
                currentSegments.clear();
                currentSegmentValues = new float[0];
                currentSegmentCount = 0;
                strokeParams = null;
                invalidate();
            }
        }

        /**
         * 抬笔时按弧长烘焙起收笔收窄，并把逐点宽度固化进笔迹记录。
         *
         * 收锋只能在抬手时做：实时阶段还不知道总弧长，边画边收会在笔画中段
         * 出现一段莫名变细的位置。固化后的 widths 是屏幕点单位的最终宽度，
         * 渲染直接取用，不再依赖当时的配置（契约 5.1 / 6.5）。
         */
        private void bakeStrokeWidths(StrokeData stroke) {
            int count = Math.min(stroke.points.size(), currentWidths.size());
            if (count < 2) {
                return;
            }
            float[] widths = new float[count];
            List<Float> pressures = new ArrayList<>(count);
            for (int i = 0; i < count; i++) {
                widths[i] = currentWidths.get(i);
                pressures.add(stroke.points.get(i).pressure);
            }
            InkCore.InkParams params = strokeParams != null ? strokeParams : buildInkParams();
            InkCore.taperWidths(widths, NativePagedNoteView.arcLengthsOf(stroke.points), baseWidthForTool(), params);

            List<Float> widthList = new ArrayList<>(count);
            for (int i = 0; i < count; i++) {
                widthList.add(widths[i]);
            }
            stroke.widths = widthList;
            stroke.pressures = pressures;
            NativePagedNoteView.buildWidthSegments(stroke, smoothing);
        }
    }

    // Setters
    public void setNoteId(String noteId) { this.noteId = noteId; }

    public void setStyleConfig(ReadableMap config) {
        this.styleConfig = new HashMap<>();
        if (config.hasKey("background")) this.styleConfig.put("background", config.getString("background"));
        for (PageView pageView : pageViews) {
            pageView.invalidate();
        }
    }

    public void setCurrentTool(String tool) { this.currentTool = tool; }
    public void setCurrentColor(String color) {
        if (color == null) {
            this.currentColor = Color.BLACK;
            return;
        }
        String trimmed = color.trim();
        if (trimmed.isEmpty()) {
            this.currentColor = Color.BLACK;
            return;
        }
        try {
            this.currentColor = Color.parseColor(trimmed);
        } catch (IllegalArgumentException ex) {
            Log.w(TAG, "Invalid currentColor received: " + color + ", fallback to BLACK", ex);
            this.currentColor = Color.BLACK;
        }
    }
    public void setCurrentStrokeWidth(float width) { this.currentStrokeWidth = width; }

    public void setToolConfig(String configJson) {
        Log.d("NativePagedNoteView", "Tool config received: " + configJson);
        if (configJson == null || configJson.isEmpty()) {
            return;
        }
        try {
            org.json.JSONObject config = new org.json.JSONObject(configJson);
            if (config.has("penProfile")) {
                this.penProfile = config.optString("penProfile", this.penProfile);
            }
            if (config.has("pressureSensitivity")) {
                this.pressureSensitivity = (float) clamp01(config.optDouble("pressureSensitivity", this.pressureSensitivity));
            }
            if (config.has("velocitySensitivity")) {
                this.velocitySensitivity = (float) clamp01(config.optDouble("velocitySensitivity", this.velocitySensitivity));
            }
            if (config.has("taperIn")) {
                this.taperIn = (float) clamp01(config.optDouble("taperIn", this.taperIn));
            }
            if (config.has("taperOut")) {
                this.taperOut = (float) clamp01(config.optDouble("taperOut", this.taperOut));
            }
            if (config.has("smoothing")) {
                this.smoothing = (float) clamp01(config.optDouble("smoothing", this.smoothing));
            }
            if (config.has("opacity")) {
                this.strokeOpacity = (float) clamp01(config.optDouble("opacity", this.strokeOpacity));
            }
            if (config.has("blendMode")) {
                this.blendMode = config.optString("blendMode", this.blendMode);
            }
            // 形状与填充此前从未被解析：JS 一直在发 shape/fill，原生只当没看见，
            // 于是用户选「椭圆」画出来是直线（未知形状静默 fallback），填充开关更是完全无效。
            // 注意 currentShape 由每个 PageView 自己持有（页面级绘制状态），
            // 所以这里要先存到外层，再逐页下发，不能只改外层字段。
            boolean shapeOrFillChanged = false;
            if (config.has("shape")) {
                this.pendingShape = config.optString("shape", this.pendingShape);
                shapeOrFillChanged = true;
            }
            if (config.has("fill")) {
                this.shapeFillEnabled = config.optBoolean("fill", this.shapeFillEnabled);
                shapeOrFillChanged = true;
            }
            if (shapeOrFillChanged) {
                for (PageView pageView : pageViews) {
                    pageView.setShapeConfig(this.pendingShape, this.shapeFillEnabled);
                }
            }
            if (config.has("palmRejectionEnabled")) {
                this.palmRejectionEnabled = config.optBoolean("palmRejectionEnabled", this.palmRejectionEnabled);
            }
            if (config.has("fingerMode")) {
                this.fingerMode = config.optString("fingerMode", this.fingerMode);
            }
            if (config.has("interactionMode")) {
                this.interactionMode = config.optString("interactionMode", this.interactionMode);
            }
            if (config.has("showRuler")) {
                this.showRuler = config.optBoolean("showRuler", this.showRuler);
            }
            if (config.has("showGrid")) {
                this.showGrid = config.optBoolean("showGrid", this.showGrid);
            }

            // ===== 契约 4.2 新增键 =====
            // 逐键独立判断：opt() 在键缺失时返回 null，由 InkCore 回落默认值，
            // 因此缺键与非法值都不会影响其余键（历史坑是整份字典替换把未传键清空）。
            this.pressureEnabled = InkCore.boolOr(config.opt("pressureEnabled"), this.pressureEnabled);
            this.tiltEnabled = InkCore.boolOr(config.opt("tiltEnabled"), this.tiltEnabled);
            this.predictionEnabled = InkCore.boolOr(config.opt("predictionEnabled"), this.predictionEnabled);
            this.shapeSnapEnabled = InkCore.boolOr(config.opt("shapeSnapEnabled"), this.shapeSnapEnabled);
            this.magnifierEnabled = InkCore.boolOr(config.opt("magnifierEnabled"), this.magnifierEnabled);
            this.eraserMode = "pixel".equals(config.optString("eraserMode", this.eraserMode)) ? "pixel" : "stroke";
            this.shapeSnapDelayMs = Math.round(InkCore.clamp(
                InkCore.numberOr(config.opt("shapeSnapDelayMs"), (float) this.shapeSnapDelayMs), 0.0f, 5000.0f));
            this.magnifierZoom = InkCore.clamp(
                InkCore.numberOr(config.opt("magnifierZoom"), this.magnifierZoom), 1.2f, 4.0f);
            // 配置变更后立即重绘：透明度/混合模式会影响已有笔迹的观感
            for (PageView pageView : pageViews) {
                pageView.invalidate();
            }
        } catch (org.json.JSONException ex) {
            Log.w(TAG, "setToolConfig 解析失败: " + ex.getMessage());
        }
    }

    // ==================== 选中笔迹的操作（由工具栏按钮触发） ====================
    //
    // 背景：原生一直会上报 onStrokesSelected，但工具栏侧没有任何可用的操作通道，
    // 于是「选中后能做什么」长期是空白（工具栏只能显示「暂不支持」）。
    // 这里补齐三个最基本也是最常用的操作，并让它们进入撤销栈。

    /** 在指定页里按 id 找到笔迹；找不到返回 null。 */
    private StrokeData findStrokeById(PageData pageData, String strokeId) {
        if (pageData == null || strokeId == null) return null;
        for (StrokeData s : pageData.strokes) {
            if (strokeId.equals(s.id)) return s;
        }
        return null;
    }

    /**
     * 删除选中的笔迹。
     * 只删传进来的 id（而不是「当前选中集合」），这样即便 3 秒自动清除先触发，
     * 用户刚才点的那次删除仍然作用在他看到的那批笔迹上。
     */
    public void deleteSelectedStrokes(String strokeIdsJson) {
        List<String> ids = parseStrokeIds(strokeIdsJson);
        if (ids.isEmpty()) return;
        if (currentPage < 0 || currentPage >= pages.size()) return;

        PageData pageData = pages.get(currentPage);
        List<StrokeData> removed = new ArrayList<>();
        for (String id : ids) {
            StrokeData s = findStrokeById(pageData, id);
            if (s != null) {
                removed.add(s);
            }
        }
        if (removed.isEmpty()) return;

        // 删除必须记成 REMOVE_STROKE 动作并带上原下标：旧实现只把笔迹压进 redoStack，
        // 而 undo() 是无条件弹 strokes 末尾——删除后按撤销会撤掉末尾那条无辜笔迹，
        // 真正被删的反而回不来。
        // 先取原下标（此刻 strokes 完整），再统一移除，整批记成一条复合动作。
        List<Integer> removedAt = new ArrayList<>();
        for (StrokeData s : removed) {
            removedAt.add(pageData.strokes.indexOf(s));
        }
        for (StrokeData s : removed) {
            pageData.strokes.remove(s);
        }
        pushHistoryAction(pageData, new HistoryAction(
            HistoryAction.Type.REMOVE_BATCH, new ArrayList<>(removed), removedAt));

        clearSelectionOnAllPages();
        pageViews.get(currentPage).invalidate();
        sendHistoryStateChangeEvent();
        Log.d(TAG, "删除选中笔迹 " + removed.size() + " 条");
    }

    /**
     * 复制选中的笔迹。
     * 副本相对原件偏移 (dx, dy)，避免与原笔迹完全重叠导致「点了没反应」的错觉。
     */
    public void duplicateSelectedStrokes(String strokeIdsJson, float dx, float dy) {
        List<String> ids = parseStrokeIds(strokeIdsJson);
        if (ids.isEmpty()) return;
        if (currentPage < 0 || currentPage >= pages.size()) return;

        PageData pageData = pages.get(currentPage);
        List<StrokeData> copies = new ArrayList<>();
        for (String id : ids) {
            StrokeData src = findStrokeById(pageData, id);
            if (src == null) continue;
            Path moved = new Path(src.path);
            moved.offset(dx, dy);
            // 逐点坐标是变宽几何的源头：副本不带平移后的点，复制出来会退化成定宽折线
            List<StrokePoint> movedPoints = new ArrayList<>(src.points.size());
            for (StrokePoint point : src.points) {
                movedPoints.add(new StrokePoint(point.x + dx, point.y + dy, point.pressure));
            }
            StrokeData copy = new StrokeData(moved, src.paint, movedPoints);
            if (src.widths != null) {
                copy.widths = new ArrayList<>(src.widths);
            }
            if (src.pressures != null) {
                copy.pressures = new ArrayList<>(src.pressures);
            }
            buildWidthSegments(copy, smoothing);
            copies.add(copy);
        }
        if (copies.isEmpty()) return;

        // 复制后「选中态」应转移到副本上，符合「刚复制出来的就是要继续操作的对象」的直觉
        List<String> newIds = new ArrayList<>();
        List<Integer> copyIndices = new ArrayList<>();
        for (StrokeData c : copies) {
            pageData.strokes.add(c);
            copyIndices.add(pageData.strokes.size() - 1);
            newIds.add(c.id);
        }
        // 整批复制记成一条复合动作，一次撤销整批移除副本。
        pushHistoryAction(pageData, new HistoryAction(
            HistoryAction.Type.ADD_BATCH, new ArrayList<>(copies), copyIndices));

        pageViews.get(currentPage).invalidate();
        sendHistoryStateChangeEvent();

        // 选中态属于「页面级绘制状态」，存在 PageView 上（与外层字段同名但不同层）
        PageView pageView = pageViews.get(currentPage);
        pageView.currentSelection = newIds;

        WritableMap event = Arguments.createMap();
        com.facebook.react.bridge.WritableArray arr = Arguments.createArray();
        for (String id : newIds) arr.pushString(id);
        event.putArray("strokeIds", arr);
        event.putInt("count", newIds.size());
        sendEvent("onStrokesSelected", event);

        Log.d(TAG, "复制选中笔迹 " + copies.size() + " 条");
    }

    /** 平移选中的笔迹（增量位移，供「拖动选中内容」使用）。 */
    public void moveSelectedStrokes(String strokeIdsJson, float dx, float dy) {
        List<String> ids = parseStrokeIds(strokeIdsJson);
        if (ids.isEmpty()) return;
        if (currentPage < 0 || currentPage >= pages.size()) return;

        PageData pageData = pages.get(currentPage);
        int moved = 0;
        for (String id : ids) {
            StrokeData s = findStrokeById(pageData, id);
            if (s == null) continue;
            Path movedPath = new Path(s.path);
            movedPath.offset(dx, dy);
            s.path = movedPath;
            // 点集是变宽几何的源头：不同步平移会出现「path 走了、绘制的段没走」
            if (s.points != null) {
                for (StrokePoint point : s.points) {
                    point.x += dx;
                    point.y += dy;
                }
            }
            if (s.widthSegments != null) {
                buildWidthSegments(s, smoothing);
            }
            // 文本笔迹的位置是独立字段，必须一并平移，否则文字会留在原地
            if (s instanceof TextStrokeData) {
                TextStrokeData t = (TextStrokeData) s;
                t.x += dx;
                t.y += dy;
            }
            if (s instanceof ImageStrokeData) {
                ImageStrokeData img = (ImageStrokeData) s;
                img.x += dx;
                img.y += dy;
            }
            moved++;
        }
        if (moved == 0) return;

        pageViews.get(currentPage).invalidate();
        Log.d(TAG, "平移选中笔迹 " + moved + " 条 dx=" + dx + " dy=" + dy);
    }

    // ==================== 视口与套索命令（JS 已在派发，此前 Android 侧完全没接） ====================
    //
    // 上一轮补 iOS 的守护脚本只查了 iOS 命令表，于是这 5 条在 Android 上长期是死接线：
    // dispatchCommand 找不到命令号就静默 return false，表现为「JS 编排视口无效」「套索套一圈没反应」。

    /**
     * 由 JS 设置视口。
     *
     * 注意载荷形态：JS 侧是 `dispatchCommand(..., [JSON.stringify(viewport)])`，
     * 即**一个 JSON 字符串**（{\"x\":..,\"y\":..,\"scale\":..}），不是三个数字参数。
     * 必须按字符串解析，否则这里永远收不到有效值（协议一致性的经典坑）。
     */
    public void setViewport(String viewportJson) {
        float scale = 1.0f;
        try {
            if (viewportJson != null && !viewportJson.isEmpty()) {
                org.json.JSONObject obj = new org.json.JSONObject(viewportJson);
                scale = (float) obj.optDouble("scale", 1d);
            }
        } catch (org.json.JSONException e) {
            Log.w(TAG, "setViewport 载荷解析失败: " + e.getMessage());
            return;
        }
        if (!Float.isFinite(scale) || scale <= 0f) {
            return;
        }
        this.scaleFactor = Math.max(MIN_SCALE, Math.min(scale, MAX_SCALE));
        if (pagesContainer != null) {
            pagesContainer.setScaleFactor(this.scaleFactor);
        }
        for (PageView pageView : pageViews) {
            pageView.setParentScaleFactor(this.scaleFactor);
        }
        requestLayout();
        invalidate();
        Log.d(TAG, "setViewport scale=" + this.scaleFactor);
    }

    /** 恢复默认视口（缩放回 1.0）。 */
    public void resetViewport() {
        setViewport("{\"x\":0,\"y\":0,\"scale\":1}");
        scrollTo(0, 0);
        Log.d(TAG, "resetViewport");
    }

    /** 套索起点：开始一次新的套索选择。 */
    public void lassoStart(String payloadJson) {
        float[] pt = parseFirstPoint(payloadJson);
        if (pt == null) {
            return;
        }
        if (currentPage < 0 || currentPage >= pageViews.size()) {
            return;
        }
        PageView pageView = pageViews.get(currentPage);
        pageView.lassoPath = new Path();
        pageView.lassoPath.moveTo(pt[0], pt[1]);
        pageView.lassoPaint = new Paint();
        pageView.lassoPaint.setColor(Color.BLUE);
        pageView.lassoPaint.setAlpha(51);
        pageView.lassoPaint.setStyle(Paint.Style.STROKE);
        pageView.lassoPaint.setStrokeWidth(2);
        pageView.invalidate();
    }

    /** 套索路径更新：追加一个点。 */
    public void lassoUpdate(String payloadJson) {
        float[] pt = parseFirstPoint(payloadJson);
        if (pt == null) {
            return;
        }
        if (currentPage < 0 || currentPage >= pageViews.size()) {
            return;
        }
        PageView pageView = pageViews.get(currentPage);
        if (pageView.lassoPath == null) {
            lassoStart(payloadJson);
            return;
        }
        pageView.lassoPath.lineTo(pt[0], pt[1]);
        pageView.invalidate();
    }

    /** 套索结束：命中判定与上报。 */
    public void lassoComplete(String payloadJson) {
        if (currentPage < 0 || currentPage >= pageViews.size()) {
            return;
        }
        pageViews.get(currentPage).endLassoSelection();
    }

    /**
     * 从 JS 的套索载荷里取第一个点。
     * 兼容三种形态：{"points":[{x,y},...]} / [{x,y},...] / {x,y}，
     * 因为工具栏与不同屏幕传入的形状历史上并不统一。
     */
    private float[] parseFirstPoint(String payloadJson) {
        if (payloadJson == null || payloadJson.isEmpty()) {
            return null;
        }
        try {
            String trimmed = payloadJson.trim();
            if (trimmed.startsWith("{")) {
                org.json.JSONObject obj = new org.json.JSONObject(trimmed);
                if (obj.has("points")) {
                    org.json.JSONArray arr = obj.optJSONArray("points");
                    if (arr != null && arr.length() > 0) {
                        org.json.JSONObject p = arr.optJSONObject(0);
                        if (p != null) {
                            return new float[]{(float) p.optDouble("x", 0d), (float) p.optDouble("y", 0d)};
                        }
                    }
                }
                return new float[]{(float) obj.optDouble("x", 0d), (float) obj.optDouble("y", 0d)};
            }
            if (trimmed.startsWith("[")) {
                org.json.JSONArray arr = new org.json.JSONArray(trimmed);
                // 可能是 [[x,y],...] 或 [{x,y},...]
                if (arr.length() > 0) {
                    Object first = arr.opt(0);
                    if (first instanceof org.json.JSONObject) {
                        org.json.JSONObject p = (org.json.JSONObject) first;
                        return new float[]{(float) p.optDouble("x", 0d), (float) p.optDouble("y", 0d)};
                    }
                    if (first instanceof org.json.JSONArray) {
                        org.json.JSONArray pair = (org.json.JSONArray) first;
                        if (pair.length() >= 2) {
                            return new float[]{(float) pair.optDouble(0, 0d), (float) pair.optDouble(1, 0d)};
                        }
                    }
                }
            }
        } catch (org.json.JSONException e) {
            Log.w(TAG, "套索载荷解析失败: " + e.getMessage());
        }
        return null;
    }

    /** 结束选择：清掉高亮与选中集合。 */
    public void clearStrokeSelection() {
        clearSelectionOnAllPages();
        for (PageView pv : pageViews) {
            pv.invalidate();
        }
    }

    /** 把 JS 传来的 id 数组（JSON 字符串或逗号分隔）解析成列表，脏数据一律忽略。 */
    private List<String> parseStrokeIds(String raw) {
        List<String> ids = new ArrayList<>();
        if (raw == null || raw.isEmpty()) return ids;
        try {
            org.json.JSONArray arr = new org.json.JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String id = arr.optString(i, null);
                if (id != null && !id.isEmpty()) ids.add(id);
            }
        } catch (org.json.JSONException e) {
            // 兼容逗号分隔写法
            for (String part : raw.split(",")) {
                String id = part.trim();
                if (!id.isEmpty()) ids.add(id);
            }
        }
        return ids;
    }

    private void clearSelectionOnAllPages() {
        for (PageView pv : pageViews) {
            pv.currentSelection = null;
            pv.lassoPath = null;
            pv.lassoPaint = null;
        }
    }

    /**
     * 交互模式：ink 只画、gesture 只手势、mixed 二者并存。
     * 之前 JS 每步都发这个命令，但原生没有对应命令，属于静默丢弃。
     */
    public void setInteractionMode(String mode) {
        if (mode == null || mode.isEmpty()) {
            return;
        }
        this.interactionMode = mode;
        Log.d(TAG, "交互模式更新: " + mode);
    }

    private static double clamp01(double value) {
        if (Double.isNaN(value)) {
            return 0.0;
        }
        return Math.max(0.0, Math.min(1.0, value));
    }

    /**
     * 是否应该用当前触点绘制：
     *  - palmRejectionEnabled=false 时，手指也可以画（自由书写）；
     *  - 开启防误触时只有手写笔能画，手指留给滚动手势。
     */
    private boolean shouldDrawWithTouch(boolean isStylus, int pointerCount) {
        if (pointerCount == 2) {
            return false; // 双指始终交给父容器缩放
        }
        if (isStylus) {
            return true;
        }
        if (!palmRejectionEnabled) {
            return "draw".equals(fingerMode) || "draw_with_finger".equals(fingerMode) || "any".equals(fingerMode);
        }
        return false;
    }

    /**
     * 验证坐标转换的准确性（调试用）
     */
    public void validateCoordinateTransformation() {
        Log.d(TAG, "========== 坐标转换验证 ==========");
        Log.d(TAG, String.format("当前缩放: %.2f, 容器宽度: %d, 缩放中心: (%.1f, 0)",
            scaleFactor, pagesContainer.getMeasuredWidth(), pagesContainer.getMeasuredWidth() / 2.0f));

        // 测试几个关键点的坐标转换
        float[] testPoints = {0, 100, 200, 400, 600}; // 测试不同的X坐标
        for (float testX : testPoints) {
            float pivotX = pagesContainer.getMeasuredWidth() / 2.0f;
            float scaledX = pivotX + (testX - pivotX) * scaleFactor;
            float backX = pivotX + (scaledX - pivotX) / scaleFactor;

            Log.d(TAG, String.format("测试点 X=%.1f -> 缩放后=%.1f -> 逆变换=%.1f (误差: %.3f)",
                testX, scaledX, backX, Math.abs(testX - backX)));
        }
        Log.d(TAG, "=====================================");
    }

    public void setCurrentPage(int page) {
        if (page >= 0 && page < pageViews.size()) {
            currentPage = page;
            // 找到对应的 PageView（跳过分隔器）
            int pageIndex = 0;
            for (int i = 0; i < pagesContainer.getChildCount(); i++) {
                View child = pagesContainer.getChildAt(i);
                if (child instanceof PageView) {
                    if (pageIndex == page) {
                        // 考虑缩放因子计算滚动位置
                        int targetY = (int)(child.getTop() * scaleFactor);
                        smoothScrollTo(0, targetY);
                        break;
                    }
                    pageIndex++;
                }
            }
        }
    }

    public void addPageFromPageControl() {
        // 直接添加新页面，不检查滚动位置（供页码器调用）
        if (!isAutoAddingPage) {
            isAutoAddingPage = true;
            post(new Runnable() {
                @Override
                public void run() {
                    addNewPage();
                    isAutoAddingPage = false;

                    // 自动滚动到新页面
                    postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            smoothScrollTo(0, pagesContainer.getHeight() - getHeight());
                        }
                    }, 100);
                }
            });
        }
    }

    /**
     * 记录一条历史动作。
     * 任何新的用户操作都会让「重做」失效（redoStack 清空），这是标准撤销语义。
     */
    private void pushHistoryAction(PageData pageData, HistoryAction action) {
        if (pageData == null || action == null) return;
        if (pageData.undoStack == null) pageData.undoStack = new ArrayList<>();
        if (pageData.redoStack == null) pageData.redoStack = new ArrayList<>();
        pageData.undoStack.add(action);
        pageData.redoStack.clear();
    }

    /**
     * 撤销：取出最后一个动作并执行其逆操作，然后压入 redoStack。
     * 三种动作都要处理——旧实现只做「弹 strokes 末尾」，删除/清空一律撤不回来。
     */
    public void undo() {
        if (currentPage >= 0 && currentPage < pageViews.size()) {
            PageView pageView = pageViews.get(currentPage);
            PageData pageData = pages.get(currentPage);
            if (pageData.undoStack == null || pageData.undoStack.isEmpty()) {
                sendHistoryStateChangeEvent();
                return;
            }
            HistoryAction action = pageData.undoStack.remove(pageData.undoStack.size() - 1);
            applyUndo(pageData, action);
            if (pageData.redoStack == null) pageData.redoStack = new ArrayList<>();
            pageData.redoStack.add(action);
            pageView.invalidate();
        }
        sendHistoryStateChangeEvent();
    }

    /** 重做：与 undo 对称，执行一次原动作后压回 undoStack。 */
    public void redo() {
        if (currentPage >= 0 && currentPage < pageViews.size()) {
            PageView pageView = pageViews.get(currentPage);
            PageData pageData = pages.get(currentPage);
            if (pageData.redoStack == null || pageData.redoStack.isEmpty()) {
                sendHistoryStateChangeEvent();
                return;
            }
            HistoryAction action = pageData.redoStack.remove(pageData.redoStack.size() - 1);
            applyRedo(pageData, action);
            if (pageData.undoStack == null) pageData.undoStack = new ArrayList<>();
            pageData.undoStack.add(action);
            pageView.invalidate();
        }
        sendHistoryStateChangeEvent();
    }

    private void applyUndo(PageData pageData, HistoryAction action) {
        switch (action.type) {
            case ADD_STROKE:
                // 撤销新增：精确移除这条（而不是列表末尾）
                if (action.strokeData != null) {
                    pageData.strokes.remove(action.strokeData);
                }
                break;
            case REMOVE_STROKE:
                // 撤销删除/擦除：按原下标插回原位
                if (action.strokeData != null && !pageData.strokes.contains(action.strokeData)) {
                    int at = action.index;
                    if (at < 0 || at > pageData.strokes.size()) at = pageData.strokes.size();
                    pageData.strokes.add(at, action.strokeData);
                }
                break;
            case CLEAR:
                // 撤销清空：整段还原（记录时已按原顺序保存）
                if (action.clearedStrokes != null) {
                    pageData.strokes.clear();
                    pageData.strokes.addAll(action.clearedStrokes);
                }
                break;
            case REMOVE_BATCH:
                // 撤销「批量删除」：整批按原下标插回。
                restoreBatch(pageData, action);
                break;
            case ADD_BATCH:
                // 撤销「批量复制」：整批移除副本。
                removeBatch(pageData, action);
                break;
            default:
                break;
        }
    }

    private void applyRedo(PageData pageData, HistoryAction action) {
        switch (action.type) {
            case ADD_STROKE:
                if (action.strokeData != null && !pageData.strokes.contains(action.strokeData)) {
                    int at = action.index;
                    if (at < 0 || at > pageData.strokes.size()) at = pageData.strokes.size();
                    pageData.strokes.add(at, action.strokeData);
                }
                break;
            case REMOVE_STROKE:
                if (action.strokeData != null) {
                    pageData.strokes.remove(action.strokeData);
                }
                break;
            case CLEAR:
                pageData.strokes.clear();
                break;
            case REMOVE_BATCH:
                // 重做「批量删除」：整批再次移除。
                removeBatch(pageData, action);
                break;
            case ADD_BATCH:
                // 重做「批量复制」：整批按原下标插回。
                restoreBatch(pageData, action);
                break;
            default:
                break;
        }
    }

    /** 把一批笔迹按各自原下标插回（升序插入即可还原原层次）。 */
    private void restoreBatch(PageData pageData, HistoryAction action) {
        if (pageData == null || action.batchStrokes == null || action.batchIndices == null) return;
        int n = Math.min(action.batchStrokes.size(), action.batchIndices.size());
        Integer[] order = new Integer[n];
        for (int i = 0; i < n; i++) order[i] = i;
        java.util.Arrays.sort(order, (a, b) -> action.batchIndices.get(a) - action.batchIndices.get(b));
        for (int k = 0; k < n; k++) {
            int i = order[k];
            StrokeData s = action.batchStrokes.get(i);
            if (s == null || pageData.strokes.contains(s)) continue;
            int at = action.batchIndices.get(i);
            if (at < 0 || at > pageData.strokes.size()) at = pageData.strokes.size();
            pageData.strokes.add(at, s);
        }
    }

    /** 把一批笔迹从该页移除。 */
    private void removeBatch(PageData pageData, HistoryAction action) {
        if (pageData == null || action.batchStrokes == null) return;
        for (StrokeData s : action.batchStrokes) {
            if (s != null) pageData.strokes.remove(s);
        }
    }

    /**
     * 清除内容。scope 来自 JS（current_page / entire_document / all / selected）。
     * 此前无论传什么范围都只清当前页，属于「范围被忽略」。
     */
    public void clear() {
        clear("current_page");
    }

    public void clear(String scope) {
        String normalized = (scope == null || scope.isEmpty()) ? "current_page" : scope;
        if ("entire_document".equals(normalized) || "all".equals(normalized) || "document".equals(normalized)) {
            // 整档清空：逐页各记一条 CLEAR，撤销时按页还原（不能只记当前页，否则别的页永远回不来）
            for (int i = 0; i < pages.size(); i++) {
                PageData pageData = pages.get(i);
                if (!pageData.strokes.isEmpty()) {
                    pushHistoryAction(pageData, new HistoryAction(
                        new ArrayList<>(pageData.strokes)));
                    pageData.strokes.clear();
                }
                if (i < pageViews.size()) {
                    pageViews.get(i).invalidate();
                }
            }
        } else {
            if (currentPage >= 0 && currentPage < pageViews.size()) {
                PageData pageData = pages.get(currentPage);
                if (!pageData.strokes.isEmpty()) {
                    pushHistoryAction(pageData, new HistoryAction(
                        new ArrayList<>(pageData.strokes)));
                    pageData.strokes.clear();
                }
                pageViews.get(currentPage).invalidate();
            }
        }
        sendHistoryStateChangeEvent();
    }

    /** 通知 JS 撤销/重做是否可用（此前只有 PDF 会发这个事件）。 */
    private void sendHistoryStateChangeEvent() {
        boolean canUndo = false;
        boolean canRedo = false;
        if (currentPage >= 0 && currentPage < pages.size()) {
            PageData pageData = pages.get(currentPage);
            canUndo = pageData.undoStack != null && !pageData.undoStack.isEmpty();
            canRedo = pageData.redoStack != null && !pageData.redoStack.isEmpty();
        }
        WritableMap event = Arguments.createMap();
        event.putBoolean("canUndo", canUndo);
        event.putBoolean("canRedo", canRedo);
        event.putInt("page", currentPage);
        sendEvent("onHistoryStateChange", event);
    }

    public void recognizeHandwriting(String strokeId) {
        if (strokeId == null || strokeId.isEmpty()) return;

        try {
            if (currentPage < 0 || currentPage >= pages.size()) return;
            PageData pageData = pages.get(currentPage);

            StrokeData targetStroke = null;
            for (StrokeData stroke : pageData.strokes) {
                if (strokeId.equals(stroke.id)) {
                    targetStroke = stroke;
                    break;
                }
            }

            if (targetStroke == null || targetStroke.points == null || targetStroke.points.isEmpty()) {
                Log.w(TAG, "Handwriting recognition: Stroke not found or has no points for ID: " + strokeId);
                return;
            }

            // Convert points to Ink.Stroke for ML Kit
            AIProcessingService.recognizeSingleStroke(targetStroke.points, new AIProcessingService.RecognitionCallback() {
                @Override
                public void onResult(String text, float confidence) {
                    WritableMap event = Arguments.createMap();
                    event.putString("strokeId", strokeId);
                    event.putString("recognizedText", text);
                    event.putDouble("confidence", confidence);
                    sendEvent("onHandwritingRecognized", event);
                }

                @Override
                public void onError(Exception e) {
                    Log.e(TAG, "Handwriting recognition failed for stroke: " + strokeId, e);
                }
            });

        } catch (Exception e) {
            Log.e(TAG, "Error in recognizeHandwriting", e);
        }
    }

    /**
     * 插入文本。
     *
     * 此前这里只有一行 Log.d —— 用户点「添加文本」并确认后**什么都不会发生**，
     * 是工具栏里最典型的「界面在、功能没有」。
     * 现在按 styleJson 里的样式建一条 TextStrokeData，加入当前页并进入撤销栈，
     * 与其它笔迹一样参与撤销/重做、导出与导入。
     *
     * @param text      文本内容（支持 \n 多行）
     * @param styleJson 样式 JSON：fontSize/color/bold/italic/underline/alignment，
     *                  以及可选的 x/y（页面坐标；不传则落在当前页中心）
     */
    public void insertText(String text, String styleJson) {
        if (text == null || text.isEmpty()) {
            Log.w(TAG, "insertText: 文本为空，忽略");
            return;
        }
        if (currentPage < 0 || currentPage >= pageViews.size()) {
            Log.w(TAG, "insertText: 当前页无效 page=" + currentPage);
            return;
        }

        try {
            org.json.JSONObject style = new org.json.JSONObject(
                (styleJson == null || styleJson.isEmpty()) ? "{}" : styleJson);

            PageData pageData = pages.get(currentPage);
            PageView pageView = pageViews.get(currentPage);

            float fontSize = (float) style.optDouble("fontSize", 16d);
            String colorHex = style.optString("color", null);
            boolean bold = style.optBoolean("bold", false);
            boolean italic = style.optBoolean("italic", false);
            boolean underline = style.optBoolean("underline", false);
            String alignment = style.optString("alignment", "left");

            // 默认落点：页面中心。与「文本工具栏」不给坐标时的直觉一致。
            float pageW = pageView.getWidth() / Math.max(0.0001f, scaleFactor);
            float pageH = pageView.getHeight() / Math.max(0.0001f, scaleFactor);
            float x = (float) style.optDouble("x", pageW / 2f);
            float y = (float) style.optDouble("y", pageH / 2f);

            TextStrokeData stroke = new TextStrokeData(
                text, x, y, fontSize, colorHex, bold, italic, underline, alignment);
            pageData.strokes.add(stroke);
            pushHistoryAction(pageData, new HistoryAction(
                HistoryAction.Type.ADD_STROKE, stroke, pageData.strokes.size() - 1));

            pageView.invalidate();
            sendHistoryStateChangeEvent();

            // 与形状/图片一致地上报笔迹提交，便于 JS 侧统计与后续识别
            WritableMap event = Arguments.createMap();
            event.putString("strokeId", stroke.id);
            event.putString("tool", "text");
            event.putString("text", text);
            event.putInt("page", currentPage);
            sendEvent("onStrokeCommitted", event);

            Log.d(TAG, "insertText 完成: " + text + " @(" + x + "," + y + ")");
        } catch (Exception e) {
            Log.e(TAG, "insertText 失败", e);
        }
    }

    /** 兼容旧签名：不带样式时按默认样式插入。 */
    public void insertText(String text) {
        insertText(text, null);
    }

    public void addImage(String imageUri) {
        addImage(imageUri, null);
    }

    /**
     * 带元数据的版本。JS 下发的是 addImage(uri, metaJson)，meta = {width, height, ...}；
     * 此前管理器只转 uri，宽高比只能靠解码出的位图去猜。见 NativePagedNoteViewManager case 18。
     */
    public void addImage(String imageUri, String metaJson) {
        Log.d(TAG, "添加图片: " + imageUri);
        try {
            if (currentPage < 0 || currentPage >= pageViews.size()) return;
            PageData pageData = pages.get(currentPage);
            PageView pageView = pageViews.get(currentPage);
            Bitmap bitmap = null;
            if (imageUri != null && imageUri.startsWith("file://")) {
                String path = imageUri.substring(7);
                bitmap = BitmapFactory.decodeFile(path);
            } else {
                Uri uri = Uri.parse(imageUri);
                ContentResolver resolver = getContext().getContentResolver();
                try (InputStream is = resolver.openInputStream(uri)) {
                    if (is != null) bitmap = BitmapFactory.decodeStream(is);
                }
            }
            if (bitmap == null) return;
            // 以页面宽度60%添加至中心
            float pageW = pageView.getWidth() / scaleFactor;
            float pageH = pageView.getHeight() / scaleFactor;
            // 元数据优先：有 width/height 就按它算比例，否则退回位图自身尺寸。
            float metaW = 0f, metaH = 0f;
            if (metaJson != null && !metaJson.isEmpty()) {
                try {
                    org.json.JSONObject meta = new org.json.JSONObject(metaJson);
                    metaW = (float) meta.optDouble("width", 0d);
                    metaH = (float) meta.optDouble("height", 0d);
                } catch (Exception e) {
                    Log.w(TAG, "addImage: meta 解析失败，退回位图尺寸: " + e.getMessage());
                }
            }
            if (!(metaW > 0f) || !(metaH > 0f)) {
                metaW = bitmap.getWidth();
                metaH = bitmap.getHeight();
            }
            float targetW = pageW * 0.6f;
            float ratio = metaH / Math.max(1f, metaW);
            float targetH = targetW * ratio;
            // 超高图片按页高 90% 收口，避免一张竖图把整页顶穿。
            float maxH = pageH * 0.9f;
            if (targetH > maxH) {
                targetH = maxH;
                targetW = targetH / Math.max(0.0001f, ratio);
            }
            float x = (pageW - targetW) / 2f;
            float y = (pageH - targetH) / 2f;
            StrokeData imageStroke = Stroke.image(bitmap, x, y, targetW, targetH);
            pageData.strokes.add(imageStroke);
            pushHistoryAction(pageData, new HistoryAction(
                HistoryAction.Type.ADD_STROKE, imageStroke, pageData.strokes.size() - 1));
            pageView.invalidate();
        } catch (Exception e) {
            Log.e(TAG, "addImage 失败", e);
        }
    }

    /**
     * 从JSON数据导入笔记（恢复保存的笔迹）
     */
    public void importNote(String jsonData) {
        try {
            org.json.JSONObject noteData = new org.json.JSONObject(jsonData);

            // 清除现有数据
            pages.clear();
            pageViews.clear();
            pagesContainer.removeAllViews();

            // 恢复缩放等级
            if (noteData.has("scale")) {
                scaleFactor = (float) noteData.getDouble("scale");
                pagesContainer.setScaleFactor(scaleFactor);
            }

            // 恢复所有页面
            org.json.JSONArray pagesArray = noteData.getJSONArray("pages");
            for (int i = 0; i < pagesArray.length(); i++) {
                org.json.JSONObject pageObj = pagesArray.getJSONObject(i);

                // 创建新页面
                PageData pageData = new PageData();

                // 恢复笔迹数据
                org.json.JSONArray strokesArray = pageObj.getJSONArray("strokes");
                for (int j = 0; j < strokesArray.length(); j++) {
                    org.json.JSONObject strokeObj = strokesArray.getJSONObject(j);
                    String type = strokeObj.optString("type", "stroke");

                    // 文本：按保存的原始内容与样式还原，保持可编辑语义
                    if ("text".equals(type)) {
                        pageData.strokes.add(new TextStrokeData(
                            strokeObj.optString("text", ""),
                            (float) strokeObj.optDouble("x", 0d),
                            (float) strokeObj.optDouble("y", 0d),
                            (float) strokeObj.optDouble("fontSize", 16d),
                            strokeObj.optString("color", null),
                            strokeObj.optBoolean("bold", false),
                            strokeObj.optBoolean("italic", false),
                            strokeObj.optBoolean("underline", false),
                            strokeObj.optString("alignment", "left")));
                        continue;
                    }

                    // 图片：从内嵌 base64 还原位图；解码失败则跳过该条而不是让整篇导入失败
                    if ("image".equals(type)) {
                        String b64 = strokeObj.optString("bitmapBase64", "");
                        if (!b64.isEmpty()) {
                            try {
                                byte[] bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
                                Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                                if (bmp != null) {
                                    pageData.strokes.add(new ImageStrokeData(
                                        bmp,
                                        (float) strokeObj.optDouble("x", 0d),
                                        (float) strokeObj.optDouble("y", 0d),
                                        (float) strokeObj.optDouble("w", 0d),
                                        (float) strokeObj.optDouble("h", 0d)));
                                }
                            } catch (Exception imgErr) {
                                Log.w(TAG, "导入图片笔迹失败，已跳过", imgErr);
                            }
                        }
                        continue;
                    }

                    // 创建画笔
                    Paint paint = new Paint();
                    paint.setAntiAlias(true);
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeCap(Paint.Cap.ROUND);
                    paint.setStrokeJoin(Paint.Join.ROUND);

                    // 恢复颜色和宽度
                    paint.setColor(Color.parseColor(strokeObj.getString("color")));
                    paint.setStrokeWidth((float) strokeObj.getDouble("strokeWidth"));
                    if (strokeObj.has("alpha")) {
                        paint.setAlpha(strokeObj.getInt("alpha"));
                    }

                    // 恢复笔迹点
                    List<StrokePoint> points = new ArrayList<>();
                    org.json.JSONArray pointsArray = strokeObj.getJSONArray("points");
                    Path path = new Path();

                    for (int k = 0; k < pointsArray.length(); k++) {
                        org.json.JSONObject pointObj = pointsArray.getJSONObject(k);
                        float x = (float) pointObj.getDouble("x");
                        float y = (float) pointObj.getDouble("y");
                        float pressure = (float) pointObj.getDouble("pressure");

                        points.add(new StrokePoint(x, y, pressure));

                        if (k == 0) {
                            path.moveTo(x, y);
                        } else {
                            path.lineTo(x, y);
                        }
                    }

                    // 添加笔迹到页面
                    // 契约 5.2：widths 可选，且必须与 points 等长；长度对不上就整体忽略，
                    // 回落定宽渲染——绝不能拿半截数组去逐点描边。
                    List<Float> importedWidths = null;
                    org.json.JSONArray widthsArray = strokeObj.optJSONArray("widths");
                    if (widthsArray != null && widthsArray.length() == points.size()) {
                        importedWidths = new ArrayList<>();
                        for (int k = 0; k < widthsArray.length(); k++) {
                            importedWidths.add((float) widthsArray.optDouble(k, points.get(k).pressure));
                        }
                    }
                    // pressures 若单独下发则以它为准（points[].pressure 是旧契约里的位置）
                    List<Float> importedPressures = null;
                    org.json.JSONArray pressuresArray = strokeObj.optJSONArray("pressures");
                    if (pressuresArray != null && pressuresArray.length() == points.size()) {
                        importedPressures = new ArrayList<>();
                        for (int k = 0; k < pressuresArray.length(); k++) {
                            float value = (float) pressuresArray.optDouble(k, points.get(k).pressure);
                            points.get(k).pressure = value;
                            importedPressures.add(value);
                        }
                    }

                    StrokeData imported = new StrokeData(path, paint, points);
                    imported.widths = importedWidths;
                    imported.pressures = importedPressures;
                    if (importedWidths != null) {
                        buildWidthSegments(imported, smoothing);
                    }
                    pageData.strokes.add(imported);
                }

                // 添加页面视图
                PageView pageView = new PageView(getContext(), i, pageData);
                // 导入的页同样继承当前形状/填充，保持与新建页一致的行为
                pageView.setShapeConfig(pendingShape, shapeFillEnabled);

                pages.add(pageData);
                pageViews.add(pageView);

                LinearLayout.LayoutParams pageParams = new LinearLayout.LayoutParams(
                    pageWidth, pageHeight);
                pageParams.setMargins(horizontalMargin, 0, horizontalMargin, 0);
                pagesContainer.addView(pageView, pageParams);

                // 添加分隔符（除了最后一页）
                if (i < pagesArray.length() - 1) {
                    View separator = createSeparator();
                    LinearLayout.LayoutParams sepParams = new LinearLayout.LayoutParams(
                        pageWidth, PAGE_SPACING
                    );
                    sepParams.setMargins(horizontalMargin, 0, horizontalMargin, 0);
                    pagesContainer.addView(separator, sepParams);
                }
            }

            // 恢复当前页
            if (noteData.has("currentPage")) {
                currentPage = noteData.getInt("currentPage");
            }

            // 发送就绪事件
            sendReadyEvent();

            Log.d(TAG, "笔记数据导入成功，总页数: " + pages.size() +
                  ", 当前页: " + currentPage);

        } catch (Exception e) {
            Log.e(TAG, "导入笔记失败", e);
            sendErrorEvent("IMPORT_FAILED", "导入笔记失败: " + e.getMessage());
        }
    }

    public void exportNote(String noteId) {
        try {
            org.json.JSONObject noteData = new org.json.JSONObject();
            noteData.put("noteId", noteId);
            noteData.put("totalPages", pages.size());
            noteData.put("currentPage", currentPage);
            noteData.put("scale", scaleFactor);

            // 导出所有页面的笔迹数据
            org.json.JSONArray pagesArray = new org.json.JSONArray();
            for (int pageIndex = 0; pageIndex < pages.size(); pageIndex++) {
                PageData pageData = pages.get(pageIndex);
                org.json.JSONObject pageObj = new org.json.JSONObject();
                pageObj.put("pageNumber", pageIndex + 1);

                // 导出当前页的所有笔迹
                org.json.JSONArray strokesArray = new org.json.JSONArray();
                for (StrokeData stroke : pageData.strokes) {
                    org.json.JSONObject strokeObj = new org.json.JSONObject();

                    // 文本与图片必须单独序列化：它们不靠 points 表达内容，
                    // 若沿用「只存 points」的旧逻辑，保存再打开就会**静默丢失**，
                    // 用户会以为笔记内容自己消失了。
                    if (stroke instanceof TextStrokeData) {
                        TextStrokeData t = (TextStrokeData) stroke;
                        strokeObj.put("type", "text");
                        strokeObj.put("text", t.text);
                        strokeObj.put("x", t.x);
                        strokeObj.put("y", t.y);
                        strokeObj.put("fontSize", t.fontSize);
                        strokeObj.put("color", t.colorHex != null
                            ? t.colorHex : String.format("#%06X", (0xFFFFFF & t.paint.getColor())));
                        strokeObj.put("bold", t.bold);
                        strokeObj.put("italic", t.italic);
                        strokeObj.put("underline", t.underline);
                        strokeObj.put("alignment", t.alignment);
                        strokesArray.put(strokeObj);
                        continue;
                    }
                    if (stroke instanceof ImageStrokeData) {
                        ImageStrokeData img = (ImageStrokeData) stroke;
                        strokeObj.put("type", "image");
                        strokeObj.put("x", img.x);
                        strokeObj.put("y", img.y);
                        strokeObj.put("w", img.w);
                        strokeObj.put("h", img.h);
                        // 位图以 PNG base64 内嵌：这是唯一能跨设备还原的方式
                        // （本地文件路径在别的设备上无效）。图在导出时才压缩，平时不占额外内存。
                        if (img.bitmap != null) {
                            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                            img.bitmap.compress(Bitmap.CompressFormat.PNG, 100, bos);
                            strokeObj.put("bitmapBase64", android.util.Base64.encodeToString(
                                bos.toByteArray(), android.util.Base64.NO_WRAP));
                        }
                        strokesArray.put(strokeObj);
                        continue;
                    }

                    strokeObj.put("type", "stroke");
                    // 保存笔迹颜色和宽度
                    strokeObj.put("color", String.format("#%06X", (0xFFFFFF & stroke.paint.getColor())));
                    strokeObj.put("strokeWidth", stroke.paint.getStrokeWidth());
                    strokeObj.put("alpha", stroke.paint.getAlpha());

                    // 保存笔迹点数据
                    org.json.JSONArray pointsArray = new org.json.JSONArray();
                    for (StrokePoint point : stroke.points) {
                        org.json.JSONObject pointObj = new org.json.JSONObject();
                        pointObj.put("x", point.x);
                        pointObj.put("y", point.y);
                        pointObj.put("pressure", point.pressure);
                        pointsArray.put(pointObj);
                    }
                    strokeObj.put("points", pointsArray);
                    strokeObj.put("pointCount", stroke.points.size());

                    // 契约 5.2 / 5.3：widths 与 pressures 必须与 points 等长才写；
                    // 缺失即「旧数据」，对端按 strokeWidth 定宽渲染，所以绝不能写空数组。
                    if (stroke.widths != null && stroke.widths.size() == stroke.points.size() && !stroke.widths.isEmpty()) {
                        org.json.JSONArray widthsArray = new org.json.JSONArray();
                        for (Float width : stroke.widths) {
                            widthsArray.put(width.doubleValue());
                        }
                        strokeObj.put("widths", widthsArray);
                    }
                    if (stroke.pressures != null && stroke.pressures.size() == stroke.points.size() && !stroke.pressures.isEmpty()) {
                        org.json.JSONArray pressuresArray = new org.json.JSONArray();
                        for (Float pressure : stroke.pressures) {
                            pressuresArray.put(pressure.doubleValue());
                        }
                        strokeObj.put("pressures", pressuresArray);
                    }

                    strokesArray.put(strokeObj);
                }
                pageObj.put("strokes", strokesArray);
                pageObj.put("strokeCount", strokesArray.length());

                pagesArray.put(pageObj);
            }
            noteData.put("pages", pagesArray);

            String jsonString = noteData.toString();
            Log.d(TAG, "笔记数据已导出，总页数: " + pages.size() +
                  ", JSON长度: " + jsonString.length());

            WritableMap event = Arguments.createMap();
            event.putString("noteId", noteId);
            event.putString("data", jsonString);
            event.putBoolean("success", true);
            sendEvent("onExportComplete", event);

        } catch (Exception e) {
            Log.e(TAG, "导出笔记失败", e);
            sendErrorEvent("EXPORT_FAILED", "导出笔记失败: " + e.getMessage());
        }
    }

    // 缩放手势监听器
    private class ScaleListener extends ScaleGestureDetector.SimpleOnScaleGestureListener {
        @Override
        public boolean onScale(ScaleGestureDetector detector) {
            float oldScale = scaleFactor;
            scaleFactor *= detector.getScaleFactor();
            scaleFactor = Math.max(MIN_SCALE, Math.min(scaleFactor, MAX_SCALE));

            // 计算缩放比例变化
            float scaleChange = scaleFactor / oldScale;

            // 保存当前滚动位置
            final int oldScrollY = getScrollY();

            // 设置容器的缩放因子（这会触发重新测量）
            pagesContainer.setScaleFactor(scaleFactor);

            // 更新所有PageView的缩放因子，以修正触摸坐标
            for (PageView pageView : pageViews) {
                pageView.setParentScaleFactor(scaleFactor);
            }

            // 调整滚动位置以保持视口内容
            post(new Runnable() {
                @Override
                public void run() {
                    int newScrollY = (int)(oldScrollY * scaleChange);
                    scrollTo(0, newScrollY);
                }
            });

            // 不在每次变化时发送事件，只在缩放结束时发送
            return true;
        }

        @Override
        public boolean onScaleBegin(ScaleGestureDetector detector) {
            WritableMap event = Arguments.createMap();
            event.putDouble("scale", scaleFactor);
            event.putBoolean("isScaling", true);
            sendEvent("onZoomChange", event);
            return true;
        }

        @Override
        public void onScaleEnd(ScaleGestureDetector detector) {
            WritableMap event = Arguments.createMap();
            event.putDouble("scale", scaleFactor);
            event.putBoolean("isScaling", false);
            sendEvent("onZoomChange", event);

            // 重新触发布局和滚动范围计算
            post(new Runnable() {
                @Override
                public void run() {
                    // 请求重新布局
                    pagesContainer.requestLayout();
                    requestLayout();

                    // 强制ScrollView重新计算滚动范围
                    computeScroll();
                    awakenScrollBars();
                    invalidate();

                    int scrollRange = computeVerticalScrollRange();
                    int scrollExtent = computeVerticalScrollExtent();
                    int maxScroll = scrollRange - scrollExtent;
                    int currentScrollY = getScrollY();

                    Log.d(TAG, String.format("缩放结束 - 缩放: %.2f, 容器高度: %d, 滚动范围: %d, 视口: %d, 最大滚动: %d, 当前滚动: %d",
                        scaleFactor, pagesContainer.getMeasuredHeight(), scrollRange, scrollExtent, maxScroll, currentScrollY));

                    // 验证坐标转换的准确性
                    validateCoordinateTransformation();

                    // 验证子View位置
                    if (pagesContainer.getChildCount() > 0) {
                        View firstChild = pagesContainer.getChildAt(0);
                        View lastChild = pagesContainer.getChildAt(pagesContainer.getChildCount() - 1);
                        Log.d(TAG, String.format("子View位置 - 第一个Top: %d, 最后一个Bottom: %d",
                            firstChild.getTop(), lastChild.getBottom()));
                    }
                }
            });
        }
    }

    @Override
    protected int computeVerticalScrollRange() {
        // 返回缩放后的实际内容高度
        return pagesContainer.getMeasuredHeight();
    }

    @Override
    protected int computeVerticalScrollOffset() {
        // 返回当前滚动位置
        return getScrollY();
    }

    @Override
    protected int computeVerticalScrollExtent() {
        // 返回可见视口高度
        return getHeight();
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        // 首先处理缩放手势
        boolean handled = scaleDetector.onTouchEvent(event);

        // 检测触摸类型
        if (event.getAction() == MotionEvent.ACTION_DOWN) {
            String touchType = TouchTypeDetectionModule.detectTouchTypeFromMotionEvent(event, 0);
            boolean isStylusTouch = TouchTypeDetectionModule.TOUCH_TYPE_STYLUS.equals(touchType);

            if (isStylusTouch) {
                // 手写笔触摸，不处理，让子View处理
                Log.d(TAG, "ScrollView检测到手写笔触摸，不处理");
                return false;
            }
        }

        // 多指操作（缩放）
        if (event.getPointerCount() > 1) {
            return true;
        }

        // 单指手指操作（滚动）
        return super.onTouchEvent(event);
    }

    @Override
    public boolean onInterceptTouchEvent(MotionEvent event) {
        // 检测触摸类型
        if (event.getAction() == MotionEvent.ACTION_DOWN) {
            String touchType = TouchTypeDetectionModule.detectTouchTypeFromMotionEvent(event, 0);
            boolean isStylusTouch = TouchTypeDetectionModule.TOUCH_TYPE_STYLUS.equals(touchType);

            // 如果是手写笔，不拦截事件，让子View处理绘制
            if (isStylusTouch) {
                Log.d(TAG, "检测到手写笔触摸，不拦截事件");
                return false;
            }
        }

        // 双指缩放手势，拦截事件由ScrollView处理
        if (event.getPointerCount() > 1) {
            Log.d(TAG, "检测到多指触摸，拦截事件进行缩放");
            return true;
        }

        // 单指手指触摸，允许滚动
        return super.onInterceptTouchEvent(event);
    }

    @Override
    protected void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);

        Log.d(TAG, "屏幕方向改变: " +
            (newConfig.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE ?
            "横屏" : "竖屏"));

        // 重新计算页面尺寸
        calculatePageDimensions();

        // 更新所有页面的布局参数
        for (int i = 0; i < pagesContainer.getChildCount(); i++) {
            View child = pagesContainer.getChildAt(i);
            if (child instanceof PageView) {
                LinearLayout.LayoutParams params = (LinearLayout.LayoutParams) child.getLayoutParams();
                params.width = pageWidth;
                params.height = pageHeight;
                params.setMargins(horizontalMargin, 0, horizontalMargin, 0);
                child.setLayoutParams(params);
            }
        }

        // 请求重新布局
        pagesContainer.requestLayout();
        requestLayout();
    }

    // 数据类
    static class PageData {
        List<StrokeData> strokes = new ArrayList<>();
        // 历史改为「动作栈」：undoStack 记录用户做过的动作，redoStack 记录被撤销的动作。
        // 旧实现只有 redoStack（strokes↔redoStack 末尾进出），无法表达「删除」——
        // 删除后按撤销会把列表末尾那条无辜笔迹弹掉，而真正被删的永远回不来。
        List<HistoryAction> undoStack = new ArrayList<>();
        List<HistoryAction> redoStack = new ArrayList<>();
    }

    /** 一条可撤销的历史动作。REMOVE/CLEAR 均保留被移除的笔迹与原始下标，以支持精确还原。 */
    static class HistoryAction {
        enum Type {
            ADD_STROKE, REMOVE_STROKE, CLEAR,
            /**
             * 一次删除多条的复合动作：逐条记动作会让「点一次删除、一次撤销」
             * 只还原一条，必须连点 N 次才回到删除前，与直觉不符。
             */
            REMOVE_BATCH,
            /** 一次复制多条的复合动作。 */
            ADD_BATCH
        }

        final Type type;
        final StrokeData strokeData;
        final int index;
        final List<StrokeData> clearedStrokes;
        /** 复合动作涉及的笔迹与各自的原下标（一一对应）。 */
        final List<StrokeData> batchStrokes;
        final List<Integer> batchIndices;

        HistoryAction(Type type, List<StrokeData> batchStrokes, List<Integer> batchIndices) {
            this.type = type;
            this.strokeData = null;
            this.index = -1;
            this.clearedStrokes = null;
            this.batchStrokes = batchStrokes;
            this.batchIndices = batchIndices;
        }

        HistoryAction(Type type, StrokeData strokeData, int index) {
            this.type = type;
            this.strokeData = strokeData;
            this.index = index;
            this.clearedStrokes = null;
            this.batchStrokes = null;
            this.batchIndices = null;
        }

        HistoryAction(List<StrokeData> clearedStrokes) {
            this.type = Type.CLEAR;
            this.strokeData = null;
            this.index = -1;
            this.clearedStrokes = clearedStrokes;
            this.batchStrokes = null;
            this.batchIndices = null;
        }
    }

    /** 逐点累计弧长：末项即整条笔迹总长，供收锋按比例定位。 */
    static float[] arcLengthsOf(List<StrokePoint> points) {
        int count = points == null ? 0 : points.size();
        float[] arc = new float[count];
        for (int i = 1; i < count; i++) {
            StrokePoint prev = points.get(i - 1);
            StrokePoint cur = points.get(i);
            arc[i] = arc[i - 1] + InkCore.distance(prev.x, prev.y, cur.x, cur.y);
        }
        return arc;
    }

    /**
     * 由 points + widths 生成逐段 Path（变宽带渲染用）。
     *
     * 只在笔迹生成/平移时构建一次，onDraw 不再重算，避免渲染路径上的重复计算。
     * 没有 widths 的旧记录直接返回，widthSegments 保持 null，渲染回落到定宽折线。
     */
    static void buildWidthSegments(StrokeData stroke, float smoothing) {
        if (stroke == null) {
            return;
        }
        stroke.widthSegments = null;
        stroke.widthSegmentValues = null;
        if (stroke.points == null || stroke.widths == null) {
            return;
        }
        int count = Math.min(stroke.points.size(), stroke.widths.size());
        if (count < 2) {
            return;
        }
        float[] xs = new float[count];
        float[] ys = new float[count];
        for (int i = 0; i < count; i++) {
            StrokePoint point = stroke.points.get(i);
            xs[i] = point.x;
            ys[i] = point.y;
        }
        List<Path> segments = new ArrayList<>(count - 1);
        float[] values = new float[count - 1];
        float[] controls = new float[4];
        for (int i = 0; i + 1 < count; i++) {
            InkCore.catmullRomControls(xs, ys, i, smoothing, controls);
            Path segment = new Path();
            segment.moveTo(xs[i], ys[i]);
            segment.cubicTo(controls[0], controls[1], controls[2], controls[3], xs[i + 1], ys[i + 1]);
            segments.add(segment);
            // 一段只能一个线宽，取两端均值，接缝两侧都不跳变
            values[i] = (stroke.widths.get(i) + stroke.widths.get(i + 1)) * 0.5f;
        }
        stroke.widthSegments = segments;
        stroke.widthSegmentValues = values;
    }

    static class StrokeData {
        String id;
        Path path;
        Paint paint;
        List<StrokePoint> points;
        // 契约 5.1：可选，与 points 等长；null = 旧数据，按 paint 的定宽渲染
        List<Float> pressures;
        List<Float> widths;
        // 逐段几何缓存（buildWidthSegments 填充），null = 定宽笔迹
        List<Path> widthSegments;
        float[] widthSegmentValues;

        StrokeData(Path path, Paint paint, List<StrokePoint> points) {
            this.id = UUID.randomUUID().toString();
            this.path = new Path(path);
            this.paint = new Paint(paint);
            this.points = points;
        }

        StrokeData(String id, Path path, Paint paint, List<StrokePoint> points) {
            this.id = id;
            this.path = new Path(path);
            this.paint = new Paint(paint);
            this.points = points;
        }
    }

    // 简化的图像笔迹结构
    static class ImageStrokeData extends StrokeData {
        Bitmap bitmap;
        float x, y, w, h;
        ImageStrokeData(Bitmap bitmap, float x, float y, float w, float h) {
            super(new Path(), new Paint(Paint.ANTI_ALIAS_FLAG), new java.util.ArrayList<StrokePoint>());
            this.bitmap = bitmap;
            this.x = x; this.y = y; this.w = w; this.h = h;
        }
    }

    /**
     * 文本笔迹。
     *
     * 为什么单独建一个类型而不是继续往 Path 里塞：
     * 文本的绘制需要「可编辑的内容 + 排版属性」，
     * 而 Path 只保留最终轮廓，导出后再导入就丢失了字号/颜色/粗体等语义，
     * 用户在其它设备上拿到的只是不可再编辑的矢量轮廓。
     * 保存原始文本与样式，才能让导出/导入/跨端还原保持可编辑。
     */
    static class TextStrokeData extends StrokeData {
        String text;
        float x, y;
        float fontSize;
        String colorHex;
        boolean bold;
        boolean italic;
        boolean underline;
        String alignment;

        TextStrokeData(String text, float x, float y, float fontSize, String colorHex,
                       boolean bold, boolean italic, boolean underline, String alignment) {
            super(new Path(), new Paint(Paint.ANTI_ALIAS_FLAG), new java.util.ArrayList<StrokePoint>());
            this.text = text;
            this.x = x;
            this.y = y;
            this.fontSize = fontSize;
            this.colorHex = colorHex;
            this.bold = bold;
            this.italic = italic;
            this.underline = underline;
            this.alignment = alignment;
        }
    }

    // 简化的统一 Stroke 工厂
    static class Stroke {
        static StrokeData image(Bitmap bitmap, float x, float y, float w, float h) {
            return new ImageStrokeData(bitmap, x, y, w, h);
        }
    }


    /**
     * 可缩放的 LinearLayout - 通过修改测量尺寸来实现真正的缩放
     * 这样 ScrollView 就能正确识别缩放后的内容高度
     */
    private class ScalableLinearLayout extends LinearLayout {
        private float scaleFactor = 1.0f;

        public ScalableLinearLayout(Context context) {
            super(context);
        }

        public void setScaleFactor(float scale) {
            if (this.scaleFactor != scale) {
                this.scaleFactor = scale;
                // 触发重新测量和布局
                requestLayout();
                invalidate();
            }
        }

        public float getScaleFactor() {
            return scaleFactor;
        }

        @Override
        protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
            // 先按正常方式测量
            super.onMeasure(widthMeasureSpec, heightMeasureSpec);

            // 获取测量后的尺寸
            int measuredWidth = getMeasuredWidth();
            int measuredHeight = getMeasuredHeight();

            // 只缩放高度，宽度保持不变（避免水平偏移）
            int scaledHeight = (int)(measuredHeight * scaleFactor);

            // 设置缩放后的测量尺寸
            setMeasuredDimension(measuredWidth, scaledHeight);
        }

        @Override
        public void draw(Canvas canvas) {
            // 保存 Canvas 状态
            canvas.save();

            // 计算缩放中心点（水平居中，垂直从顶部）
            // 由于宽度未缩放，直接使用宽度的一半作为水平中心
            float pivotX = getMeasuredWidth() / 2.0f;
            float pivotY = 0;

            // 应用缩放变换，从中心点缩放
            canvas.scale(scaleFactor, scaleFactor, pivotX, pivotY);

            // 设置抗锯齿和高质量渲染，确保缩放后颜色深度一致
            canvas.setDensity(getResources().getDisplayMetrics().densityDpi);

            // 绘制背景和内容
            super.draw(canvas);

            // 恢复 Canvas 状态
            canvas.restore();
        }
    }

    // ==================== ML Kit 文本识别和手写识别 ====================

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
            int bitmapWidth = (int) width;
            int bitmapHeight = (int) height;

            if (bitmapWidth <= 0 || bitmapHeight <= 0) {
                promise.reject("E_INVALID_RECT", "Invalid region size");
                return;
            }

            Bitmap bitmap = Bitmap.createBitmap(bitmapWidth, bitmapHeight, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            canvas.drawColor(Color.WHITE);

            canvas.save();
            canvas.translate(-x, -y);

            if (currentPage >= 0 && currentPage < pageViews.size()) {
                PageView pageView = pageViews.get(currentPage);
                pageView.draw(canvas);
            }

            canvas.restore();

            AIProcessingService.recognizeTextInBitmap(bitmap, x, y, promise);

        } catch (Exception e) {
            Log.e(TAG, "Region OCR failed", e);
            promise.reject("E_OCR_ERROR", "Error during region OCR: " + e.getMessage());
        }
    }

    /**
     * 手写识别：识别当前页最近的N笔笔迹
     * @param count 要识别的笔迹数量
     * @param promise Promise回调
     */
    public void recognizeHandwriting(int count, Promise promise) {
        try {
            if (count <= 0 || currentPage < 0 || currentPage >= pages.size()) {
                promise.resolve("");
                return;
            }

            PageData pageData = pages.get(currentPage);
            List<StrokeData> allStrokes = pageData.strokes;

            if (allStrokes.isEmpty()) {
                promise.resolve("");
                return;
            }

            List<Path> paths = new ArrayList<>();
            List<Paint> paints = new ArrayList<>();
            int startIndex = Math.max(0, allStrokes.size() - count);

            for (int i = startIndex; i < allStrokes.size(); i++) {
                StrokeData stroke = allStrokes.get(i);
                if (stroke.path != null && stroke.paint != null) {
                    paths.add(stroke.path);
                    paints.add(stroke.paint);
                }
            }

            if (paths.isEmpty()) {
                promise.resolve("");
                return;
            }

            AIProcessingService.recognizeHandwriting(paths, paints, promise);

        } catch (Exception e) {
            Log.e(TAG, "Handwriting recognition error", e);
            promise.reject("E_HANDWRITING_ERROR", "Error during handwriting recognition: " + e.getMessage());
        }
    }
}
