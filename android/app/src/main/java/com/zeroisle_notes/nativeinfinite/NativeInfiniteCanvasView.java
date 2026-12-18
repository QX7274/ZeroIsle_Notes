package com.zeroisle_notes.nativeinfinite;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PointF;
import android.util.Log;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.content.ContentResolver;
import java.io.InputStream;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.GestureDetector;
import android.animation.ValueAnimator;

import com.zeroisle_notes.TouchTypeDetectionModule;
import com.zeroisle_notes.ink.InkCore;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactContext;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.uimanager.events.RCTEventEmitter;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;


import com.facebook.react.bridge.Promise;
import android.graphics.RectF;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

// ML Kit
import com.zeroisle_notes.services.AIProcessingService;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.digitalink.DigitalInkRecognition;
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModel;
import com.google.mlkit.vision.digitalink.DigitalInkRecognitionModelIdentifier;
import com.google.mlkit.vision.digitalink.DigitalInkRecognizer;
import com.google.mlkit.vision.digitalink.DigitalInkRecognizerOptions;
import com.google.mlkit.vision.digitalink.Ink;

/**
 * 无限画布视图 - 支持任意方向平移和缩放
 */
public class NativeInfiniteCanvasView extends View {

    private static final float WORLD_SIZE = 100000f;
    private static final float MIN_SCALE = 0.1f;
    private static final float MAX_SCALE = 10f;

    private String canvasId;
    private float viewportX = 0;
    private float viewportY = 0;
    private float viewportScale = 1.0f;
    private boolean isInitialViewportSet = false;

    private List<StrokeData> strokes;
    // 当前套索选中的笔迹 id：供工具栏的「删除/复制/移动/完成」使用
    private List<String> currentSelection;
    private Path currentPath;
    private Paint currentPaint;
    private List<PointF> currentStrokePoints;
    private PointF lastStrokePoint;

    // ===== 变宽笔迹的实时状态（契约 6.4 / 6.5）=====
    // 此前无限画布是「一条 path 一个线宽」，压感只能整体生效，做不出笔锋；
    // 必须补出与采样点一一对应的压力/宽度，才能在段级别描边。
    private final List<Float> currentPressures = new ArrayList<>();
    private final List<Float> currentWidths = new ArrayList<>();
    // 逐段 Path 缓存：Canvas 一段只能用一条 Paint 的线宽，变宽只能切段分别描边。
    private final List<Path> currentSegments = new ArrayList<>();
    private float[] currentSegmentValues = new float[0];
    private int currentSegmentCount = 0;
    private long lastSampleTimeMs = 0L;
    // 倾斜与事件时间只能在 onTouchEvent 里取到，先落到字段再给绘制用
    private float lastTilt = 0.0f;
    private long lastEventTimeMs = 0L;
    // 一次落笔内参数固定：中途改配置不该让画到一半的笔画变口径
    private InkCore.InkParams strokeParams;

    // 撤销/重做历史栈
    private List<HistoryAction> undoStack;
    private List<HistoryAction> redoStack;
    private static final int MAX_HISTORY_SIZE = 100;

    // 画布样式配置
    private String backgroundStyle = "white";
    private int backgroundColor = Color.WHITE;
    private boolean hasPattern = false;
    private String patternType = null;

    private Matrix transformMatrix;
    private ScaleGestureDetector scaleDetector;
    private GestureDetector gestureDetector;

    // 平移手势状态
    private boolean isPanning = false;
    private float lastPanX = 0;
    private float lastPanY = 0;

    // viewport事件节流
    private long lastViewportEventTime = 0;
    private static final long VIEWPORT_EVENT_THROTTLE_MS = 50; // 50ms节流

    public NativeInfiniteCanvasView(Context context) {
        super(context);
        initialize();
    }

    private void initialize() {
        strokes = new ArrayList<>();
        currentStrokePoints = new ArrayList<>();
        transformMatrix = new Matrix();

        // 初始化历史栈
        undoStack = new ArrayList<>();
        redoStack = new ArrayList<>();

        // 缩放手势检测器
        scaleDetector = new ScaleGestureDetector(getContext(), new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScale(ScaleGestureDetector detector) {
                float scaleFactor = detector.getScaleFactor();
                float focusX = detector.getFocusX();
                float focusY = detector.getFocusY();

                // 保存当前变换
                float[] values = new float[9];
                transformMatrix.getValues(values);
                float currentScale = values[0];

                // 计算新的缩放比例
                float newScale = currentScale * scaleFactor;
                newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, newScale));
                scaleFactor = newScale / currentScale;

                // 以焦点为中心缩放
                transformMatrix.postScale(scaleFactor, scaleFactor, focusX, focusY);

                invalidate();

                // 发送视口变化事件
                sendViewportChangeEvent();

                return true;
            }
        });

        // 手势检测器（用于双击等）
        gestureDetector = new GestureDetector(getContext(), new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDoubleTap(MotionEvent e) {
                // 双击重置视图
                resetViewport();
                return true;
            }
        });

        setWillNotDraw(false);
        applyBackgroundStyle();

        // 确保视图可以接收触摸事件
        setClickable(true);
        setFocusable(true);
        setFocusableInTouchMode(true);

        Log.d("NativeInfiniteCanvasView", "初始化完成，触摸事件设置: clickable=true, focusable=true");

        // 延迟初始化变换矩阵，等待视图尺寸确定
        post(new Runnable() {
            @Override
            public void run() {
                // 初始化变换：将原点放在屏幕中心
                transformMatrix.reset();
                transformMatrix.postTranslate(getWidth() / 2f, getHeight() / 2f);
                invalidate();
                sendReadyEvent();
            }
        });
    }

    private void resetViewport() {
        transformMatrix.reset();
        transformMatrix.postTranslate(getWidth() / 2f, getHeight() / 2f);
        invalidate();
        sendViewportChangeEvent();
    }

    private void sendViewportChangeEvent() {
        long now = System.currentTimeMillis();
        if (now - lastViewportEventTime < VIEWPORT_EVENT_THROTTLE_MS) {
            return; // 跳过太频繁的事件
        }
        lastViewportEventTime = now;

        float[] values = new float[9];
        transformMatrix.getValues(values);

        WritableMap event = Arguments.createMap();
        event.putDouble("translateX", values[Matrix.MTRANS_X]);
        event.putDouble("translateY", values[Matrix.MTRANS_Y]);
        event.putDouble("scale", values[Matrix.MSCALE_X]);

        sendEvent("onViewportChange", event);
    }

    private void sendReadyEvent() {
        WritableMap event = Arguments.createMap();
        event.putBoolean("ready", true);
        sendEvent("onReady", event);
        Log.d("NativeInfiniteCanvasView", "无限画布已就绪");
    }

    private void sendErrorEvent(String code, String message) {
        WritableMap event = Arguments.createMap();
        event.putString("code", code);
        event.putString("message", message);
        sendEvent("onError", event);
        Log.e("NativeInfiniteCanvasView", "错误: " + code + " - " + message);
    }

    private void updateTransform() {
        if (getWidth() == 0 || getHeight() == 0) {
            return; // 视图尺寸还未确定
        }

        transformMatrix.reset();
        transformMatrix.postScale(viewportScale, viewportScale);
        transformMatrix.postTranslate(
            getWidth() / 2f - viewportX * viewportScale,
            getHeight() / 2f - viewportY * viewportScale
        );
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);

        canvas.save();

        // 应用变换矩阵
        canvas.setMatrix(transformMatrix);

        // 在变换后的坐标系中绘制背景（世界坐标系）
        drawGridBackground(canvas);

        // 绘制所有笔迹
        for (StrokeData stroke : strokes) {
            if (stroke.bitmap != null) {
                android.graphics.RectF dst = new android.graphics.RectF(
                    stroke.x, stroke.y, stroke.x + stroke.w, stroke.y + stroke.h
                );
                canvas.drawBitmap(stroke.bitmap, null, dst, null);
            } else if (stroke.widthSegments != null && stroke.widthSegmentValues != null) {
                drawSegments(canvas, stroke.widthSegments, stroke.widthSegmentValues,
                    stroke.widthSegmentValues.length, stroke.paint);
            } else {
                // 没有 widths 的旧记录：仍按 width 定宽绘制，渲染路径与改造前完全一致（契约 5.3）
                canvas.drawPath(stroke.path, stroke.paint);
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

        canvas.restore();

        // 工具栏覆盖层（屏幕坐标，不随视口平移/缩放移动）
        if (showGrid) {
            drawToolbarGridOverlay(canvas);
        }
        if (showRuler) {
            drawToolbarRulerOverlay(canvas);
        }
    }

    /** 工具栏「网格」覆盖层：固定屏幕 40px 网格。 */
    private void drawToolbarGridOverlay(Canvas canvas) {
        Paint paint = new Paint();
        paint.setColor(Color.parseColor("#B0BEC5"));
        paint.setStrokeWidth(1);
        paint.setAlpha(70);

        float width = getWidth();
        float height = getHeight();
        float size = 40;

        for (float x = 0; x <= width; x += size) {
            canvas.drawLine(x, 0, x, height, paint);
        }
        for (float y = 0; y <= height; y += size) {
            canvas.drawLine(0, y, width, y, paint);
        }
    }

    /** 工具栏「标尺」覆盖层：顶部/左侧刻度尺。 */
    private void drawToolbarRulerOverlay(Canvas canvas) {
        Paint tickPaint = new Paint();
        tickPaint.setColor(Color.parseColor("#607D8B"));
        tickPaint.setStrokeWidth(1);
        tickPaint.setAlpha(160);

        Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        textPaint.setColor(Color.parseColor("#455A64"));
        textPaint.setTextSize(9);
        textPaint.setAlpha(180);

        float width = getWidth();
        float height = getHeight();
        float minor = 10;
        float major = 50;

        for (float x = 0; x <= width; x += minor) {
            boolean isMajor = (Math.round(x) % (int) major) == 0;
            float len = isMajor ? 12 : 6;
            canvas.drawLine(x, 0, x, len, tickPaint);
            if (isMajor) {
                canvas.drawText(String.valueOf((int) x), x + 2, len + 9, textPaint);
            }
        }

        for (float y = 0; y <= height; y += minor) {
            boolean isMajor = (Math.round(y) % (int) major) == 0;
            float len = isMajor ? 12 : 6;
            canvas.drawLine(0, y, len, y, tickPaint);
            if (isMajor) {
                canvas.drawText(String.valueOf((int) y), len + 2, y + 9, textPaint);
            }
        }
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        // 先让手势检测器处理
        gestureDetector.onTouchEvent(event);
        scaleDetector.onTouchEvent(event);

        float x = event.getX();
        float y = event.getY();

        // 检测触摸类型
        if (event.getAction() == MotionEvent.ACTION_DOWN) {
            currentTouchType = TouchTypeDetectionModule.detectTouchTypeFromMotionEvent(event, 0);
            isStylusMode = TouchTypeDetectionModule.TOUCH_TYPE_STYLUS.equals(currentTouchType);
            Log.d("NativeInfiniteCanvas", String.format("触摸类型: %s, 手写笔模式: %s, 工具: %s",
                currentTouchType, isStylusMode, currentTool));
        }

        // 多指手势：缩放
        if (event.getPointerCount() >= 2) {
            isPanning = false;
            Log.d("NativeInfiniteCanvas", "双指缩放手势");
            return true;
        }

        // 单指操作
        if (shouldDrawWithTouch(isStylusMode) && !"gesture".equals(interactionMode)) {
            if (event.getPointerCount() > 0) {
                lastPressure = event.getPressure(0);
            }
            // 事件时间必须取 MotionEvent 的：用 System.currentTimeMillis 会把事件派发延迟
            // 也算进速度里，快划时速度被低估，笔迹该细的地方细不下来。
            lastEventTimeMs = event.getEventTime();
            lastTilt = event.getAxisValue(MotionEvent.AXIS_TILT);
            // 手写笔（或允许的手指书写）：绘制
            PointF worldPoint = screenToWorld(x, y);
            switch (event.getAction()) {
                case MotionEvent.ACTION_DOWN:
                    Log.d("NativeInfiniteCanvas", "手写笔绘制开始");
                    startStroke(worldPoint);
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    // 与 iOS coalescedTouches 对齐：把一帧内的历史采样点按各自时间/压感喂给笔迹，
                    // 避免快速书写时退化成低采样折线。
                    int historySize = event.getHistorySize();
                    for (int h = 0; h < historySize; h++) {
                        lastPressure = event.getHistoricalPressure(0, h);
                        lastEventTimeMs = event.getHistoricalEventTime(h);
                        lastTilt = event.getHistoricalAxisValue(MotionEvent.AXIS_TILT, 0, h);
                        PointF historicalPoint = screenToWorld(
                                event.getHistoricalX(0, h),
                                event.getHistoricalY(0, h));
                        continueStroke(historicalPoint);
                    }
                    lastPressure = event.getPressure();
                    lastEventTimeMs = event.getEventTime();
                    lastTilt = event.getAxisValue(MotionEvent.AXIS_TILT);
                    continueStroke(worldPoint);
                    return true;
                }
                case MotionEvent.ACTION_UP:
                    Log.d("NativeInfiniteCanvas", "手写笔绘制结束");
                    endStroke();
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    Log.d("NativeInfiniteCanvas", "手写笔绘制取消，收尾当前笔迹");
                    endStroke();
                    return true;
            }
        } else {
            // 手指：平移
            switch (event.getAction()) {
                case MotionEvent.ACTION_DOWN:
                    isPanning = true;
                    lastPanX = x;
                    lastPanY = y;
                    Log.d("NativeInfiniteCanvas", "手指平移开始");
                    return true;

                case MotionEvent.ACTION_MOVE:
                    if (isPanning) {
                        float dx = x - lastPanX;
                        float dy = y - lastPanY;

                        transformMatrix.postTranslate(dx, dy);
                        invalidate();

                        lastPanX = x;
                        lastPanY = y;

                        sendViewportChangeEvent();
                    }
                    return true;

                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    Log.d("NativeInfiniteCanvas", "手指平移结束");
                    isPanning = false;
                    return true;
            }
        }

        return super.onTouchEvent(event);
    }


    // 确保视口在合理范围内
    private void ensureViewportBounds() {
        float[] values = new float[9];
        transformMatrix.getValues(values);

        // 限制缩放范围
        float scale = values[Matrix.MSCALE_X];
        if (scale < MIN_SCALE) {
            float factor = MIN_SCALE / scale;
            transformMatrix.postScale(factor, factor, getWidth() / 2f, getHeight() / 2f);
        } else if (scale > MAX_SCALE) {
            float factor = MAX_SCALE / scale;
            transformMatrix.postScale(factor, factor, getWidth() / 2f, getHeight() / 2f);
        }
    }

    // 发送事件到React Native
    private void sendEvent(String eventName, WritableMap params) {
        ReactContext reactContext = (ReactContext) getContext();
        reactContext.getJSModule(RCTEventEmitter.class).receiveEvent(getId(), eventName, params);
    }

    private PointF screenToWorld(float screenX, float screenY) {
        float[] pts = {screenX, screenY};
        Matrix inverse = new Matrix();
        if (transformMatrix.invert(inverse)) {
            inverse.mapPoints(pts);
        }
        return new PointF(pts[0], pts[1]);
    }

    private void startStroke(PointF worldPoint) {
        Log.d("NativeInfiniteCanvas", String.format("开始工具操作: %s", currentTool));

        // 根据工具类型处理
        if ("eraser".equals(currentTool)) {
            startErasing(worldPoint);
        } else if ("lasso".equals(currentTool) || "select".equals(currentTool)) {
            startLassoSelection(worldPoint);
        } else if ("shape".equals(currentTool)) {
            startShape(worldPoint);
        } else if ("laser".equals(currentTool)) {
            startLaser(worldPoint);
        } else {
            // 默认绘图工具
            startDefaultDrawing(worldPoint);
        }
    }

    private void startDefaultDrawing(PointF worldPoint) {
        currentPath = new Path();
        currentPath.moveTo(worldPoint.x, worldPoint.y);

        currentPaint = new Paint();
        currentPaint.setColor(currentColor);
        currentPaint.setStrokeWidth(resolveToolBaseStrokeWidth());
        currentPaint.setStyle(Paint.Style.STROKE);
        currentPaint.setStrokeCap(Paint.Cap.ROUND);
        currentPaint.setStrokeJoin(Paint.Join.ROUND);
        currentPaint.setAntiAlias(true);

        // 透明度由 setToolConfig 下发的 opacity 驱动，工具只决定相对衰减
        int opacityAlpha = Math.round(Math.max(0f, Math.min(1f, currentOpacity)) * 255f);
        if ("highlighter".equals(currentTool)) {
            currentPaint.setAlpha(Math.round(opacityAlpha * 0.5f));
        } else if ("pencil".equals(currentTool)) {
            currentPaint.setAlpha(Math.round(opacityAlpha * 0.7f));
        } else {
            currentPaint.setAlpha(opacityAlpha);
        }

        strokeParams = buildInkParams();

        currentStrokePoints.clear();
        currentPressures.clear();
        currentWidths.clear();
        currentSegments.clear();
        currentSegmentValues = new float[0];
        currentSegmentCount = 0;
        filteredStrokeVelocity = 0.0f;
        lastSampleTimeMs = lastEventTimeMs;

        currentStrokePoints.add(worldPoint);
        float pressure = pressureOf(lastPressure);
        currentPressures.add(pressure);
        // 起点没有历史速度，按 0 处理：起笔本来就应该是最粗的一端
        currentWidths.add(computeWidth(pressure, 0.0f, lastTilt));
        currentPaint.setStrokeWidth(currentWidths.get(0));

        lastStrokePoint = new PointF(worldPoint.x, worldPoint.y);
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

    private void startErasing(PointF worldPoint) {
        Log.d("NativeInfiniteCanvas", "开始橡皮擦");
        eraseAt(worldPoint);
    }

    private void eraseAt(PointF worldPoint) {
        if (strokes.isEmpty()) return;

        // 橡皮擦半径
        float eraserRadius = currentStrokeWidth * 3;

        // 从后往前检查笔迹，删除与橡皮擦相交的笔迹
        for (int i = strokes.size() - 1; i >= 0; i--) {
            StrokeData stroke = strokes.get(i);

            // 检查笔迹是否与橡皮擦点相交
            boolean shouldErase = false;

            // 方法1: 检查橡皮擦点是否在笔迹附近
            android.graphics.Path path = stroke.path;
            android.graphics.RectF bounds = new android.graphics.RectF();
            path.computeBounds(bounds, true);

            if (bounds.contains(worldPoint.x, worldPoint.y)) {
                // 计算点到路径的最短距离
                float minDistance = Float.MAX_VALUE;
                android.graphics.PathMeasure pathMeasure = new android.graphics.PathMeasure(path, false);
                float[] pos = new float[2];
                float[] tan = new float[2];

                for (float distance = 0; distance < pathMeasure.getLength(); distance += 5) {
                    pathMeasure.getPosTan(distance, pos, tan);
                    float dist = (float) Math.sqrt(
                        Math.pow(worldPoint.x - pos[0], 2) + Math.pow(worldPoint.y - pos[1], 2)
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
                    worldPoint.x - eraserRadius, worldPoint.y - eraserRadius,
                    worldPoint.x + eraserRadius, worldPoint.y + eraserRadius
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
                StrokeData removedStroke = strokes.remove(i);
                // 记下原下标，撤销时要放回原层次位置（否则恢复成最上层，盖住别的笔迹）
                addToUndoStack(new HistoryAction(HistoryAction.Type.REMOVE_STROKE, removedStroke, i));
                invalidate();
                Log.d("NativeInfiniteCanvas", "擦除笔迹 " + i);
                break; // 每次只擦除一个笔迹
            }
        }
    }

    private void startLassoSelection(PointF worldPoint) {
        Log.d("NativeInfiniteCanvas", "开始套索选择");
        lassoPath = new Path();
        lassoPath.moveTo(worldPoint.x, worldPoint.y);
        lassoPaint = new Paint();
        lassoPaint.setColor(Color.BLUE);
        lassoPaint.setStyle(Paint.Style.STROKE);
        lassoPaint.setStrokeWidth(2);
        lassoPaint.setAntiAlias(true);
    }

    private void startShape(PointF worldPoint) {
        Log.d("NativeInfiniteCanvas", "开始绘制形状: " + currentShape);
        shapeStartPoint = new PointF(worldPoint.x, worldPoint.y);
        currentPath = new Path();
        currentPaint = new Paint();
        currentPaint.setColor(currentStrokeColor);
        // 填充开关真正生效：此前无论开关如何都固定 STROKE，用户拨「填充」看不到任何变化。
        currentPaint.setStyle(shapeFillEnabled ? Paint.Style.FILL : Paint.Style.STROKE);
        currentPaint.setStrokeWidth(currentStrokeWidth);
        currentPaint.setAntiAlias(true);
        currentPaint.setStrokeCap(Paint.Cap.ROUND);
        currentPaint.setStrokeJoin(Paint.Join.ROUND);
    }

    private void startLaser(PointF worldPoint) {
        Log.d("NativeInfiniteCanvas", "开始激光笔");
        laserPath = new Path();
        laserPath.moveTo(worldPoint.x, worldPoint.y);
        laserPaint = new Paint();
        laserPaint.setColor(Color.RED);
        laserPaint.setStyle(Paint.Style.STROKE);
        laserPaint.setStrokeWidth(currentStrokeWidth * 2);
        laserPaint.setAntiAlias(true);
        laserPaint.setAlpha(204); // 80% alpha
    }

    private void continueLassoSelection(PointF worldPoint) {
        if (lassoPath != null) {
            lassoPath.lineTo(worldPoint.x, worldPoint.y);
            invalidate();
        }
    }

    // ==================== 视口与套索命令（JS 已在派发，此前 Android 侧完全没接） ====================
    //
    // 这 5 条 + setPage/addPage 在本轮扩展守护脚本（同时查 Android）后被抓出来：
    // 只查 iOS 的旧版脚本让这些死接线长期存在，dispatchCommand 找不到命令号就静默 return false。

    /**
     * 由 JS 设置视口。载荷是 **JSON 字符串**（{\"x\":..,\"y\":..,\"scale\":..}），
     * 与 JS 侧 dispatchCommand(..., [JSON.stringify(viewport)]) 一致。
     */
    public void applyViewportFromJS(String viewportJson) {
        try {
            if (viewportJson == null || viewportJson.isEmpty()) {
                return;
            }
            org.json.JSONObject obj = new org.json.JSONObject(viewportJson);
            float x = (float) obj.optDouble("x", viewportX);
            float y = (float) obj.optDouble("y", viewportY);
            float scale = (float) obj.optDouble("scale", viewportScale);
            if (!Float.isFinite(scale) || scale <= 0f) {
                return;
            }
            viewportX = x;
            viewportY = y;
            viewportScale = scale;
            isInitialViewportSet = true;
            updateTransform();
            invalidate();
            Log.d("NativeInfiniteCanvasView", "setViewport x=" + x + " y=" + y + " scale=" + scale);
        } catch (org.json.JSONException e) {
            Log.w("NativeInfiniteCanvasView", "setViewport 载荷解析失败: " + e.getMessage());
        }
    }

    /** 由 JS 触发的视口复位（与内部 resetViewport 同名会冲突，故用不同方法名）。 */
    public void resetViewportFromJS() {
        isInitialViewportSet = true;
        resetViewport();
        Log.d("NativeInfiniteCanvasView", "resetViewport (from JS)");
    }

    /** 套索起点。 */
    public void lassoStartFromJS(String payloadJson) {
        float[] pt = extractFirstPoint(payloadJson);
        if (pt == null) return;
        lassoPath = new Path();
        lassoPath.moveTo(pt[0], pt[1]);
        lassoPaint = new Paint();
        lassoPaint.setColor(Color.BLUE);
        lassoPaint.setAlpha(51);
        lassoPaint.setStyle(Paint.Style.STROKE);
        lassoPaint.setStrokeWidth(2);
        invalidate();
    }

    /** 套索路径更新。 */
    public void lassoUpdateFromJS(String payloadJson) {
        float[] pt = extractFirstPoint(payloadJson);
        if (pt == null) return;
        if (lassoPath == null) {
            lassoStartFromJS(payloadJson);
            return;
        }
        lassoPath.lineTo(pt[0], pt[1]);
        invalidate();
    }

    /** 套索结束：命中判定 + 上报。 */
    public void lassoCompleteFromJS(String payloadJson) {
        endLassoSelection();
    }

    /** 从套索载荷里取第一个点，兼容 {points:[...]} / [{x,y}] / [[x,y]] 三种形态。 */
    private float[] extractFirstPoint(String payloadJson) {
        if (payloadJson == null || payloadJson.isEmpty()) return null;
        try {
            String trimmed = payloadJson.trim();
            if (trimmed.startsWith("{")) {
                org.json.JSONObject obj = new org.json.JSONObject(trimmed);
                org.json.JSONArray arr = obj.optJSONArray("points");
                if (arr != null && arr.length() > 0) {
                    org.json.JSONObject p = arr.optJSONObject(0);
                    if (p != null) {
                        return new float[]{(float) p.optDouble("x", 0d), (float) p.optDouble("y", 0d)};
                    }
                }
                return new float[]{(float) obj.optDouble("x", 0d), (float) obj.optDouble("y", 0d)};
            }
            if (trimmed.startsWith("[")) {
                org.json.JSONArray arr = new org.json.JSONArray(trimmed);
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
            Log.w("NativeInfiniteCanvasView", "套索载荷解析失败: " + e.getMessage());
        }
        return null;
    }

    /**
     * 无限画布没有「页」的概念，但 JS 的书签跳转路径会发 setPage。
     * 显式登记为 no-op 并打日志，而不是继续让它「解析不到」：
     * 这样排查时能区分「无限画布不适用」与「命令根本没发出去」。
     */
    public void setPageNoop(int page) {
        Log.d("NativeInfiniteCanvasView", "setPage(" + page + ") 在无限画布上不适用，已忽略");
    }

    /** 同上：无限画布没有「加页」。 */
    public void addPageNoop() {
        Log.d("NativeInfiniteCanvasView", "addPage 在无限画布上不适用，已忽略");
    }

    private void endLassoSelection() {
        if (lassoPath == null) return;

        lassoPath.close();
        Log.d("NativeInfiniteCanvas", "套索选择结束");

        // 查找套索内的笔迹
        List<String> selectedStrokeIds = new ArrayList<>();

        for (StrokeData stroke : strokes) {
            if (isStrokeSelectedByLasso(stroke, lassoPath)) {
                selectedStrokeIds.add(stroke.id);
                Log.d("NativeInfiniteCanvas", "选中笔迹: " + stroke.id);
            }
        }

        Log.d("NativeInfiniteCanvas", "选中 " + selectedStrokeIds.size() + " 个笔迹");

        // 高亮显示选中的笔迹
        if (selectedStrokeIds.size() > 0) {
            lassoPaint.setColor(Color.GREEN);
            lassoPaint.setAlpha(51); // 20% alpha

            // 记住选中集合：工具栏的「删除/复制/移动/完成」需要据此操作。
            // 此前只在事件里报给 JS、本地不留状态，于是 JS 即使想操作也无从下手
            // （分页画布已修，无限画布此前一直缺这条回路）。
            currentSelection = new ArrayList<>(selectedStrokeIds);

            // 把选中的笔迹 id 上报给 JS
            WritableMap event = Arguments.createMap();
            com.facebook.react.bridge.WritableArray ids = Arguments.createArray();
            for (String id : selectedStrokeIds) {
                ids.pushString(id);
            }
            event.putArray("strokeIds", ids);
            event.putInt("count", selectedStrokeIds.size());
            sendEvent("onStrokesSelected", event);

            // 3秒后清除选择（若期间已被「删除/复制」消费，则不再重复清理）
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

    private void continueLaser(PointF worldPoint) {
        if (laserPath != null) {
            laserPath.lineTo(worldPoint.x, worldPoint.y);
            invalidate();
        }
    }

    private void endLaser() {
        if (laserPath == null) return;

        Log.d("NativeInfiniteCanvas", "激光笔结束，开始淡出");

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

    private void updateShapePath(PointF worldPoint) {
        if (currentPath == null || shapeStartPoint == null) return;

        currentPath.reset();

        if ("line".equals(currentShape)) {
            currentPath.moveTo(shapeStartPoint.x, shapeStartPoint.y);
            currentPath.lineTo(worldPoint.x, worldPoint.y);
        } else if ("rectangle".equals(currentShape)) {
            currentPath.addRect(
                Math.min(shapeStartPoint.x, worldPoint.x),
                Math.min(shapeStartPoint.y, worldPoint.y),
                Math.max(shapeStartPoint.x, worldPoint.x),
                Math.max(shapeStartPoint.y, worldPoint.y),
                Path.Direction.CW
            );
        } else if ("circle".equals(currentShape)) {
            float radius = (float) Math.sqrt(
                Math.pow(worldPoint.x - shapeStartPoint.x, 2) + Math.pow(worldPoint.y - shapeStartPoint.y, 2)
            );
            currentPath.addCircle(shapeStartPoint.x, shapeStartPoint.y, radius, Path.Direction.CW);
        } else if ("arrow".equals(currentShape)) {
            // 箭头
            currentPath.moveTo(shapeStartPoint.x, shapeStartPoint.y);
            currentPath.lineTo(worldPoint.x, worldPoint.y);

            double angle = Math.atan2(worldPoint.y - shapeStartPoint.y, worldPoint.x - shapeStartPoint.x);
            float arrowLength = 15;
            float arrowAngle = (float) (Math.PI / 6);

            currentPath.moveTo(worldPoint.x, worldPoint.y);
            currentPath.lineTo(
                (float) (worldPoint.x - arrowLength * Math.cos(angle - arrowAngle)),
                (float) (worldPoint.y - arrowLength * Math.sin(angle - arrowAngle))
            );
            currentPath.moveTo(worldPoint.x, worldPoint.y);
            currentPath.lineTo(
                (float) (worldPoint.x - arrowLength * Math.cos(angle + arrowAngle)),
                (float) (worldPoint.y - arrowLength * Math.sin(angle + arrowAngle))
            );
        } else if ("triangle".equals(currentShape)) {
            // 三角形
            float midX = (shapeStartPoint.x + worldPoint.x) / 2;
            currentPath.moveTo(midX, shapeStartPoint.y);
            currentPath.lineTo(shapeStartPoint.x, worldPoint.y);
            currentPath.lineTo(worldPoint.x, worldPoint.y);
            currentPath.close();
        } else if ("diamond".equals(currentShape)) {
            // 菱形
            float midX = (shapeStartPoint.x + worldPoint.x) / 2;
            float midY = (shapeStartPoint.y + worldPoint.y) / 2;
            currentPath.moveTo(midX, shapeStartPoint.y);
            currentPath.lineTo(worldPoint.x, midY);
            currentPath.lineTo(midX, worldPoint.y);
            currentPath.lineTo(shapeStartPoint.x, midY);
            currentPath.close();
        } else if ("star".equals(currentShape)) {
            // 五角星
            float centerX = (shapeStartPoint.x + worldPoint.x) / 2;
            float centerY = (shapeStartPoint.y + worldPoint.y) / 2;
            float radius = Math.min(Math.abs(worldPoint.x - shapeStartPoint.x), Math.abs(worldPoint.y - shapeStartPoint.y)) / 2;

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
            android.graphics.RectF rect = new android.graphics.RectF(
                Math.min(shapeStartPoint.x, worldPoint.x), Math.min(shapeStartPoint.y, worldPoint.y),
                Math.max(shapeStartPoint.x, worldPoint.x), Math.max(shapeStartPoint.y, worldPoint.y));
            currentPath.addOval(rect, Path.Direction.CW);
        } else if ("parallelogram".equals(currentShape)) {
            float left = Math.min(shapeStartPoint.x, worldPoint.x);
            float right = Math.max(shapeStartPoint.x, worldPoint.x);
            float top = Math.min(shapeStartPoint.y, worldPoint.y);
            float bottom = Math.max(shapeStartPoint.y, worldPoint.y);
            float skew = (right - left) * 0.25f;
            currentPath.moveTo(left + skew, top);
            currentPath.lineTo(right, top);
            currentPath.lineTo(right - skew, bottom);
            currentPath.lineTo(left, bottom);
            currentPath.close();
        } else if ("polygon".equals(currentShape) || "pentagon".equals(currentShape)
                   || "hexagon".equals(currentShape)) {
            int sides = "pentagon".equals(currentShape) ? 5
                      : "hexagon".equals(currentShape) ? 6 : 6;
            float cx = (shapeStartPoint.x + worldPoint.x) / 2f;
            float cy = (shapeStartPoint.y + worldPoint.y) / 2f;
            float rx = Math.abs(worldPoint.x - shapeStartPoint.x) / 2f;
            float ry = Math.abs(worldPoint.y - shapeStartPoint.y) / 2f;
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
            android.graphics.RectF rect = new android.graphics.RectF(
                Math.min(shapeStartPoint.x, worldPoint.x), Math.min(shapeStartPoint.y, worldPoint.y),
                Math.max(shapeStartPoint.x, worldPoint.x), Math.max(shapeStartPoint.y, worldPoint.y));
            currentPath.addArc(rect, 180f, 180f);
        } else if ("curve".equals(currentShape)) {
            float midX = (shapeStartPoint.x + worldPoint.x) / 2f;
            currentPath.moveTo(shapeStartPoint.x, shapeStartPoint.y);
            currentPath.cubicTo(midX, shapeStartPoint.y - Math.abs(worldPoint.y - shapeStartPoint.y) * 0.6f,
                                midX, worldPoint.y + Math.abs(worldPoint.y - shapeStartPoint.y) * 0.6f,
                                worldPoint.x, worldPoint.y);
        } else if ("rounded_rect".equals(currentShape)) {
            android.graphics.RectF rect = new android.graphics.RectF(
                Math.min(shapeStartPoint.x, worldPoint.x), Math.min(shapeStartPoint.y, worldPoint.y),
                Math.max(shapeStartPoint.x, worldPoint.x), Math.max(shapeStartPoint.y, worldPoint.y));
            currentPath.addRoundRect(rect, 16f, 16f, Path.Direction.CW);
        } else if ("double_arrow".equals(currentShape)) {
            currentPath.moveTo(shapeStartPoint.x, shapeStartPoint.y);
            currentPath.lineTo(worldPoint.x, worldPoint.y);
            float arrowLength = 15;
            float arrowAngle = (float) (Math.PI / 6);
            double angle = Math.atan2(worldPoint.y - shapeStartPoint.y, worldPoint.x - shapeStartPoint.x);
            currentPath.moveTo(worldPoint.x, worldPoint.y);
            currentPath.lineTo((float) (worldPoint.x - arrowLength * Math.cos(angle - arrowAngle)),
                               (float) (worldPoint.y - arrowLength * Math.sin(angle - arrowAngle)));
            currentPath.moveTo(worldPoint.x, worldPoint.y);
            currentPath.lineTo((float) (worldPoint.x - arrowLength * Math.cos(angle + arrowAngle)),
                               (float) (worldPoint.y - arrowLength * Math.sin(angle + arrowAngle)));
            currentPath.moveTo(shapeStartPoint.x, shapeStartPoint.y);
            currentPath.lineTo((float) (shapeStartPoint.x + arrowLength * Math.cos(angle - arrowAngle)),
                               (float) (shapeStartPoint.y + arrowLength * Math.sin(angle - arrowAngle)));
            currentPath.moveTo(shapeStartPoint.x, shapeStartPoint.y);
            currentPath.lineTo((float) (shapeStartPoint.x + arrowLength * Math.cos(angle + arrowAngle)),
                               (float) (shapeStartPoint.y + arrowLength * Math.sin(angle + arrowAngle)));
        } else if ("heart".equals(currentShape)) {
            float left = Math.min(shapeStartPoint.x, worldPoint.x);
            float right = Math.max(shapeStartPoint.x, worldPoint.x);
            float top = Math.min(shapeStartPoint.y, worldPoint.y);
            float bottom = Math.max(shapeStartPoint.y, worldPoint.y);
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
            // 云朵：五段三次贝塞尔围成的闭合轮廓（几何与 paged 的 cloud 分支一致）
            float left = Math.min(shapeStartPoint.x, worldPoint.x);
            float right = Math.max(shapeStartPoint.x, worldPoint.x);
            float top = Math.min(shapeStartPoint.y, worldPoint.y);
            float bottom = Math.max(shapeStartPoint.y, worldPoint.y);
            float w = right - left;
            float h = bottom - top;
            currentPath.moveTo(left + w * 0.20f, bottom);
            currentPath.cubicTo(left + w * 0.02f, bottom, left, top + h * 0.55f, left + w * 0.18f, top + h * 0.48f);
            currentPath.cubicTo(left + w * 0.08f, top + h * 0.22f, left + w * 0.34f, top + h * 0.10f, left + w * 0.46f, top + h * 0.28f);
            currentPath.cubicTo(left + w * 0.56f, top + h * 0.02f, left + w * 0.86f, top + h * 0.06f, left + w * 0.84f, top + h * 0.34f);
            currentPath.cubicTo(right, top + h * 0.40f, right, top + h * 0.78f, left + w * 0.80f, bottom);
            currentPath.close();
        } else if ("speech_bubble".equals(currentShape)) {
            // 对话气泡：圆角矩形身体（上 72%）+ 左下角小尾巴
            float left = Math.min(shapeStartPoint.x, worldPoint.x);
            float right = Math.max(shapeStartPoint.x, worldPoint.x);
            float top = Math.min(shapeStartPoint.y, worldPoint.y);
            float bottom = Math.max(shapeStartPoint.y, worldPoint.y);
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
            // 标注框：直角矩形身体（上 72%）+ 右下角尖角
            float left = Math.min(shapeStartPoint.x, worldPoint.x);
            float right = Math.max(shapeStartPoint.x, worldPoint.x);
            float top = Math.min(shapeStartPoint.y, worldPoint.y);
            float bottom = Math.max(shapeStartPoint.y, worldPoint.y);
            float w = right - left;
            float h = bottom - top;
            android.graphics.RectF body = new android.graphics.RectF(left, top, right, top + h * 0.72f);
            currentPath.addRect(body, Path.Direction.CW);
            currentPath.moveTo(right - w * 0.38f, body.bottom - 1f);
            currentPath.lineTo(right, bottom);
            currentPath.lineTo(right - w * 0.12f, body.bottom - 1f);
            currentPath.close();
        } else {
            // 未知形状：明确告警后再回落成直线（此前是静默回落，用户选了画不出来还查不到原因）
            android.util.Log.w("NativeInfiniteCanvasView",
                "未实现的形状 " + currentShape + "，已回落到直线；请检查 JS 侧形状清单与本方法的分支是否同步");
            currentPath.moveTo(shapeStartPoint.x, shapeStartPoint.y);
            currentPath.lineTo(worldPoint.x, worldPoint.y);
        }

        invalidate();
    }

    private void endShape() {
        if (currentPath != null && currentPaint != null) {
            // 保存形状
            StrokeData newStroke = new StrokeData(currentPath, currentPaint);
            strokes.add(newStroke);
            addToUndoStack(new HistoryAction(HistoryAction.Type.ADD_STROKE, newStroke));

            // 发送笔迹提交事件
            WritableMap event = Arguments.createMap();
            event.putString("strokeId", newStroke.id);
            event.putString("tool", "shape");
            event.putString("shape", currentShape);
            sendEvent("onStrokeCommitted", event);

            Log.d("NativeInfiniteCanvas", "形状绘制完成: " + currentShape);
        }

        // 清理
        currentPath = null;
        currentPaint = null;
        shapeStartPoint = null;
        invalidate();
    }

    private void continueStroke(PointF worldPoint) {
        if ("eraser".equals(currentTool)) {
            eraseAt(worldPoint);
        } else if ("lasso".equals(currentTool) || "select".equals(currentTool)) {
            continueLassoSelection(worldPoint);
        } else if ("shape".equals(currentTool)) {
            updateShapePath(worldPoint);
        } else if ("laser".equals(currentTool)) {
            continueLaser(worldPoint);
        } else {
            // 默认绘图
            if (currentPath != null && !currentStrokePoints.isEmpty()) {
                PointF last = currentStrokePoints.get(currentStrokePoints.size() - 1);
                // 距离过近的采样点丢弃：否则速度被算成 0，宽度按「静止」放大，笔迹发胖起疙瘩
                if (!InkCore.shouldDropSample(last.x, last.y, worldPoint.x, worldPoint.y)) {
                    long deltaMs = Math.max(1L, lastEventTimeMs - lastSampleTimeMs);
                    float measured = InkCore.velocityOf(worldPoint.x - last.x, worldPoint.y - last.y, deltaMs);
                    filteredStrokeVelocity = InkCore.smoothVelocity(filteredStrokeVelocity, measured);
                    lastSampleTimeMs = lastEventTimeMs;

                    float pressure = pressureOf(lastPressure);
                    currentStrokePoints.add(worldPoint);
                    currentPressures.add(pressure);
                    currentWidths.add(computeWidth(pressure, filteredStrokeVelocity, lastTilt));
                    currentPaint.setStrokeWidth(currentWidths.get(currentWidths.size() - 1));

                    // 中点 quad 折线换成 Catmull-Rom 曲线：张力由 smoothing 决定，
                    // 急转角另由 InkCore 的角度法保锐（契约 6.11 第 1 条）
                    rebuildCurrentGeometry();
                    lastStrokePoint = new PointF(worldPoint.x, worldPoint.y);
                    invalidate();
                }
            }
        }
    }

    private void endStroke() {
        if ("eraser".equals(currentTool)) {
            Log.d("NativeInfiniteCanvas", "橡皮擦结束");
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
        if (currentPath != null && currentStrokePoints.size() > 1) {
            StrokeData newStroke = new StrokeData(currentPath, currentPaint);
            bakeStrokeWidths(newStroke);
            strokes.add(newStroke);

            // 添加到撤销栈
            addToUndoStack(new HistoryAction(HistoryAction.Type.ADD_STROKE, newStroke));

            WritableMap event = Arguments.createMap();
            event.putString("strokeId", UUID.randomUUID().toString());
            event.putString("tool", currentTool);
            sendEvent("onStrokeCommitted", event);
            sendHistoryStateChangeEvent();

            currentPath = null;
            currentPaint = null;
            currentStrokePoints.clear();
            currentPressures.clear();
            currentWidths.clear();
            currentSegments.clear();
            currentSegmentValues = new float[0];
            currentSegmentCount = 0;
            strokeParams = null;
            lastStrokePoint = null;
            lastPressure = 1.0f;
            invalidate();
        }
    }

    /**
     * 抬笔时按弧长烘焙起收笔收窄，并把逐点宽度固化进笔迹记录。
     *
     * 收锋只能在抬手时做：实时阶段还不知道总弧长，边画边收会在笔画中段
     * 出现一段莫名变细的位置。固化后的 widths 是最终宽度，渲染直接取用（契约 5.1 / 6.5）。
     */
    private void bakeStrokeWidths(StrokeData stroke) {
        int count = Math.min(currentStrokePoints.size(), currentWidths.size());
        if (count < 2) {
            return;
        }
        float[] widths = new float[count];
        float[] arc = new float[count];
        List<Float> pressures = new ArrayList<>(count);
        List<PointF> points = new ArrayList<>(count);
        for (int i = 0; i < count; i++) {
            PointF point = currentStrokePoints.get(i);
            points.add(new PointF(point.x, point.y));
            widths[i] = currentWidths.get(i);
            pressures.add(i < currentPressures.size() ? currentPressures.get(i) : 1.0f);
            if (i > 0) {
                PointF prev = points.get(i - 1);
                arc[i] = arc[i - 1] + InkCore.distance(prev.x, prev.y, point.x, point.y);
            }
        }
        InkCore.InkParams params = strokeParams != null ? strokeParams : buildInkParams();
        InkCore.taperWidths(widths, arc, resolveToolBaseStrokeWidth(), params);

        List<Float> widthList = new ArrayList<>(count);
        for (int i = 0; i < count; i++) {
            widthList.add(widths[i]);
        }
        stroke.points = points;
        stroke.pressures = pressures;
        stroke.widths = widthList;
        buildWidthSegments(stroke, smoothing);
    }

    public void setCanvasId(String canvasId) { this.canvasId = canvasId; }
    public void setViewport(ReadableMap viewport) {
        if (viewport.hasKey("x")) viewportX = (float) viewport.getDouble("x");
        if (viewport.hasKey("y")) viewportY = (float) viewport.getDouble("y");
        if (viewport.hasKey("scale")) viewportScale = (float) viewport.getDouble("scale");

        // 只在首次设置时应用变换，避免覆盖用户手势操作
        if (!isInitialViewportSet && getWidth() > 0 && getHeight() > 0) {
            updateTransform();
            invalidate();
            isInitialViewportSet = true;
            Log.d("NativeInfiniteCanvasView", "初始viewport已应用: x=" + viewportX + ", y=" + viewportY + ", scale=" + viewportScale);
        }
    }

    public void setStyleConfig(ReadableMap config) {
        if (config != null && config.hasKey("background")) {
            backgroundStyle = config.getString("background");
            applyBackgroundStyle();
            Log.d("NativeInfiniteCanvasView", "画布样式已设置: " + backgroundStyle);
        }
    }

    private void applyBackgroundStyle() {
        switch (backgroundStyle) {
            case "white":
                backgroundColor = Color.WHITE;
                hasPattern = false;
                patternType = null;
                break;
            case "yellow":
                backgroundColor = Color.parseColor("#FFF8DC");
                hasPattern = false;
                patternType = null;
                break;
            case "grid":
                backgroundColor = Color.WHITE;
                hasPattern = true;
                patternType = "grid";
                break;
            case "lines":
                backgroundColor = Color.WHITE;
                hasPattern = true;
                patternType = "lines";
                break;
            default:
                backgroundColor = Color.WHITE;
                hasPattern = false;
                patternType = null;
        }
        setBackgroundColor(backgroundColor);
        invalidate();
    }

    // 工具相关字段
    private String currentTool = "pen";
    private int currentColor = Color.BLACK;
    private float currentStrokeWidth = 2.0f;
    private float currentOpacity = 1.0f;
    private String currentPenProfile = "fountain";
    private float pressureSensitivity = 0.9f;
    private float velocitySensitivity = 0.45f;
    private float taperIn = 0.28f;
    private float taperOut = 0.22f;
    private float smoothing = 0.72f;
    private boolean recognitionEnabled = true;
    private int recognitionDebounceMs = 180;
    private boolean palmRejectionEnabled = true;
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
    private long lastStrokeTimestampMs = 0L;
    private float filteredStrokeVelocity = 0.0f;

    // 触摸类型检测
    private String currentTouchType = TouchTypeDetectionModule.TOUCH_TYPE_UNKNOWN;
    private boolean isStylusMode = false;
    private float lastPressure = 1.0f;

    // 套索选择相关
    private Path lassoPath;
    private Paint lassoPaint;

    // 形状绘制相关
    private String currentShape = "line";
    /** 形状填充开关：由 setToolConfig 的 fill 下发，语义与 paged 的 shapeFillEnabled 一致。 */
    private boolean shapeFillEnabled = false;
    private PointF shapeStartPoint;
    private int currentStrokeColor = Color.BLACK;

    // 激光笔相关
    private Path laserPath;
    private Paint laserPaint;

    private float clamp(float value, float min, float max) {
        return Math.max(min, Math.min(max, value));
    }

    private int parseColorValue(String colorValue, int fallbackColor) {
        if (colorValue == null) {
            return fallbackColor;
        }

        try {
            String normalized = colorValue.trim();
            if (normalized.startsWith("rgba")) {
                String body = normalized.substring(normalized.indexOf('(') + 1, normalized.lastIndexOf(')'));
                String[] parts = body.split(",");
                if (parts.length == 4) {
                    int red = Math.round(Float.parseFloat(parts[0].trim()));
                    int green = Math.round(Float.parseFloat(parts[1].trim()));
                    int blue = Math.round(Float.parseFloat(parts[2].trim()));
                    float alpha = clamp(Float.parseFloat(parts[3].trim()), 0.0f, 1.0f);
                    return Color.argb(Math.round(alpha * 255f), red, green, blue);
                }
            } else if (normalized.startsWith("rgb")) {
                String body = normalized.substring(normalized.indexOf('(') + 1, normalized.lastIndexOf(')'));
                String[] parts = body.split(",");
                if (parts.length == 3) {
                    int red = Math.round(Float.parseFloat(parts[0].trim()));
                    int green = Math.round(Float.parseFloat(parts[1].trim()));
                    int blue = Math.round(Float.parseFloat(parts[2].trim()));
                    return Color.rgb(red, green, blue);
                }
            }

            return Color.parseColor(normalized);
        } catch (Exception error) {
            Log.w("NativeInfiniteCanvas", "颜色解析失败，使用回退值: " + colorValue, error);
            return fallbackColor;
        }
    }

    private float resolveToolOpacity() {
        if ("highlighter".equals(currentTool) || "marker".equals(currentPenProfile)) {
            return currentOpacity <= 0 ? 0.4f : currentOpacity;
        }
        if ("pencil".equals(currentTool) && currentOpacity >= 1.0f) {
            return 0.7f;
        }
        return currentOpacity;
    }

    private void applyPaintStyle(Paint paint) {
        if (paint == null) {
            return;
        }

        paint.setColor(currentColor);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setAntiAlias(true);
        paint.setDither(true);
        paint.setFilterBitmap(true);
        paint.setAlpha(Math.round(clamp(resolveToolOpacity(), 0.0f, 1.0f) * 255f));
    }

    /**
     * 把 JS 下发的手感配置翻译成 InkCore 参数（契约 6.4 / 6.11）。
     *
     * resolveToolBaseStrokeWidth() 已经含工具缩放（highlighter×2 / pencil×0.8 / brush×1.5），
     * 所以这里 widthScale 必须固定为 1，否则会乘两次变成 ×4（契约 6.11 第 2 条）。
     */
    private InkCore.InkParams buildInkParams() {
        InkCore.InkParams params = InkCore.paramsForProfile(resolveActiveProfile());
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

    /** 工具优先决定笔刷；工具是普通笔时，显式下发的 penProfile 才算数。 */
    private String resolveActiveProfile() {
        String byTool = InkCore.profileForTool(currentTool);
        if (!"fountain".equals(byTool)) {
            return byTool;
        }
        if ("pencil".equals(currentPenProfile) || "brush".equals(currentPenProfile)
                || "marker".equals(currentPenProfile)) {
            return currentPenProfile;
        }
        return "fountain";
    }

    /**
     * 压力归一化。压感因子本身交给 InkCore.pressureFactor（契约 6.4 口径
     * 1 - sens + sens*p）；这里只负责把「没有压感信息」的输入识别成满压，
     * 否则无压感设备恒定返回的 0 会被当成最轻一档，整条线被压到最细。
     */
    private float pressureOf(float rawPressure) {
        if (!isStylusMode) {
            return 1.0f;
        }
        return InkCore.isFinite(rawPressure) && rawPressure > 0f ? rawPressure : 1.0f;
    }

    /** 单点线宽：口径全部交给 InkCore，与分页侧算出同一结果。 */
    private float computeWidth(float pressure, float velocity, float tilt) {
        InkCore.InkParams params = strokeParams != null ? strokeParams : buildInkParams();
        return InkCore.sampleWidth(resolveToolBaseStrokeWidth(), pressure, velocity, tilt, params);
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
     * 重建当前笔迹的几何：整条 Path（导出/兜底）+ 逐段 Path（变宽带渲染）。
     *
     * 每收一个点就整条重建：Catmull-Rom 的控制点依赖后一个点，只追加会让最后一段
     * 停在「用镜像点推算」的临时形状上，抬手瞬间会跳一下。Path 对象全部 reset 复用，
     * 单笔采样点量级是几百，不构成渲染负担。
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
            PointF point = currentStrokePoints.get(i);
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
            // 一段只能一个线宽，取两端均值，接缝两侧都不跳变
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

    private WritableArray createWritableStringArray(List<String> values) {
        WritableArray array = Arguments.createArray();
        for (String value : values) {
            array.pushString(value);
        }
        return array;
    }

    private void sendRecognitionResultEvent(String scope, List<String> sourceStrokeIds, String text, float confidence) {
        WritableMap event = Arguments.createMap();
        if (sourceStrokeIds != null && !sourceStrokeIds.isEmpty()) {
            event.putString("strokeId", sourceStrokeIds.get(0));
            event.putArray("sourceStrokeIds", createWritableStringArray(sourceStrokeIds));
        }
        event.putString("scope", scope != null ? scope : "latest");
        event.putString("text", text != null ? text : "");
        event.putString("recognizedText", text != null ? text : "");
        event.putDouble("confidence", confidence);
        sendEvent("onHandwritingRecognized", event);
    }

    private void drawGridBackground(Canvas canvas) {
        // 先填充整个画布背景色
        canvas.drawColor(backgroundColor);

        // 只在有图案时绘制网格或线条
        if (hasPattern && patternType != null) {
            Paint paint = new Paint();
            paint.setColor(Color.LTGRAY);
            paint.setStrokeWidth(1);
            paint.setAlpha(80);

            // 固定网格大小（世界坐标）
            float gridSize = 50f;

            // 计算当前可见的世界坐标范围（添加扩展边距确保覆盖）
            float[] corners = {
                0, 0,
                getWidth(), getHeight(),
                getWidth(), 0,
                0, getHeight()
            };
            Matrix inverse = new Matrix();
            if (transformMatrix.invert(inverse)) {
                inverse.mapPoints(corners);
            }

            float visibleLeft = Math.min(Math.min(corners[0], corners[2]), Math.min(corners[4], corners[6]));
            float visibleRight = Math.max(Math.max(corners[0], corners[2]), Math.max(corners[4], corners[6]));
            float visibleTop = Math.min(Math.min(corners[1], corners[3]), Math.min(corners[5], corners[7]));
            float visibleBottom = Math.max(Math.max(corners[1], corners[3]), Math.max(corners[5], corners[7]));

            // 添加大量边距确保完全覆盖
            float margin = gridSize * 10;
            float startX = (float) (Math.floor((visibleLeft - margin) / gridSize) * gridSize);
            float endX = (float) (Math.ceil((visibleRight + margin) / gridSize) * gridSize);
            float startY = (float) (Math.floor((visibleTop - margin) / gridSize) * gridSize);
            float endY = (float) (Math.ceil((visibleBottom + margin) / gridSize) * gridSize);

            // 根据图案类型绘制
            if ("grid".equals(patternType)) {
                // 绘制垂直线
                for (float x = startX; x <= endX; x += gridSize) {
                    canvas.drawLine(x, startY, x, endY, paint);
                }

                // 绘制水平线
                for (float y = startY; y <= endY; y += gridSize) {
                    canvas.drawLine(startX, y, endX, y, paint);
                }
            } else if ("lines".equals(patternType)) {
                // 只绘制水平线
                for (float y = startY; y <= endY; y += gridSize) {
                    canvas.drawLine(startX, y, endX, y, paint);
                }
            }
        }

        // 绘制原点标记
        Paint centerPaint = new Paint();
        centerPaint.setColor(Color.RED);
        centerPaint.setStrokeWidth(3);
        centerPaint.setAlpha(150);
        canvas.drawLine(-20, 0, 20, 0, centerPaint);
        canvas.drawLine(0, -20, 0, 20, centerPaint);
    }

    // 工具设置方法
    public void setDrawingTool(String tool) {
        this.currentTool = tool;
        // 更新绘制模式
        if ("pen".equals(tool)) {
            setEnabled(true);
        } else if ("highlighter".equals(tool)) {
            setEnabled(true);
        } else if ("eraser".equals(tool)) {
            setEnabled(true);
        }
    }

    public void setDrawingColor(String color) {
        this.currentColor = parseColorValue(color, this.currentColor);
    }

    public void setDrawingWidth(float width) {
        this.currentStrokeWidth = width;
    }

    // Manager 调用的方法别名
    public void setCurrentTool(String tool) {
        this.currentTool = tool;
    }

    public void setCurrentColor(String color) {
        this.currentColor = parseColorValue(color, this.currentColor);
    }

    public void setCurrentStrokeWidth(float width) {
        this.currentStrokeWidth = width;
    }

    public void setToolConfig(String configJson) {
        Log.d("NativeInfiniteCanvas", "Tool config received: " + configJson);
        if (configJson == null || configJson.isEmpty()) {
            return;
        }
        try {
            org.json.JSONObject config = new org.json.JSONObject(configJson);
            if (config.has("penProfile")) {
                this.currentPenProfile = config.optString("penProfile", this.currentPenProfile);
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
                this.currentOpacity = (float) clamp01(config.optDouble("opacity", this.currentOpacity));
            }
            if (config.has("recognitionEnabled")) {
                this.recognitionEnabled = config.optBoolean("recognitionEnabled", this.recognitionEnabled);
            }
            if (config.has("recognitionDebounceMs")) {
                this.recognitionDebounceMs = Math.max(0, config.optInt("recognitionDebounceMs", this.recognitionDebounceMs));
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
            // 形状与填充此前完全没被解析：JS 一直在发 shape/fill，原生只当没看见。
            // 于是 currentShape 永远停在默认 "line"，updateShapePath 里那 20 个分支全部不可达，
            // 用户选任何形状都画成一条直线；填充开关同样是假的。
            if (config.has("shape")) {
                this.currentShape = config.optString("shape", this.currentShape);
            }
            if (config.has("fill")) {
                this.shapeFillEnabled = config.optBoolean("fill", this.shapeFillEnabled);
            }
            invalidate();
        } catch (org.json.JSONException ex) {
            Log.w("NativeInfiniteCanvas", "setToolConfig 解析失败: " + ex.getMessage());
        }
    }

    /** 交互模式：ink 只画、gesture 只手势、mixed 二者并存。 */
    public void setInteractionMode(String mode) {
        if (mode == null || mode.isEmpty()) {
            return;
        }
        this.interactionMode = mode;
        Log.d("NativeInfiniteCanvas", "交互模式更新: " + mode);
    }

    private static double clamp01(double value) {
        if (Double.isNaN(value)) {
            return 0.0;
        }
        return Math.max(0.0, Math.min(1.0, value));
    }

    /**
     * 是否用当前触点绘制：
     *  - 防误触关闭且手指模式允许时，手指也能书写；
     *  - 防误触开启时只有手写笔能画，手指保留给平移/缩放。
     */
    private boolean shouldDrawWithTouch(boolean isStylus) {
        if (isStylus) {
            return true;
        }
        if (!palmRejectionEnabled) {
            return "draw".equals(fingerMode) || "draw_with_finger".equals(fingerMode) || "any".equals(fingerMode);
        }
        return false;
    }

    public void setViewport(float x, float y, float scale) {
        this.viewportX = x;
        this.viewportY = y;
        this.viewportScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
        invalidate();
    }

    public void undo() {
        if (!undoStack.isEmpty()) {
            HistoryAction action = undoStack.remove(undoStack.size() - 1);

            switch (action.type) {
                case ADD_STROKE:
                    // 撤销「新增」：必须移除**这一条**笔迹，而不是列表末尾那条。
                    // 旧实现无脑 pop 末尾，只要之后又画了新笔迹，撤销删掉的就是别人的笔迹。
                    if (action.strokeData != null) {
                        strokes.remove(action.strokeData);
                    }
                    break;
                case REMOVE_STROKE:
                    // 撤销「删除/擦除」：放回原位置。
                    // 这条分支以前**完全不存在**，于是删除后按撤销什么都不会发生，
                    // 但 canUndo 仍报 true —— 按钮亮着却无反应。
                    if (action.strokeData != null && !strokes.contains(action.strokeData)) {
                        int at = action.index;
                        if (at < 0 || at > strokes.size()) {
                            at = strokes.size();
                        }
                        strokes.add(at, action.strokeData);
                    }
                    break;
                case CLEAR:
                    // 撤销清除：恢复所有笔迹
                    strokes.addAll(action.clearedStrokes);
                    break;
                case REMOVE_BATCH:
                    // 撤销「批量删除」：整批按原下标插回，一次撤销回到删除前。
                    restoreBatch(action);
                    break;
                case ADD_BATCH:
                    // 撤销「批量复制」：整批移除副本。
                    removeBatch(action);
                    break;
            }

            // 添加到重做栈
            redoStack.add(action);
            invalidate();
            Log.d("NativeInfiniteCanvasView", "撤销操作完成");
        } else {
            Log.d("NativeInfiniteCanvasView", "没有可撤销的操作");
        }
        sendHistoryStateChangeEvent();
    }

    public void redo() {
        if (!redoStack.isEmpty()) {
            HistoryAction action = redoStack.remove(redoStack.size() - 1);

            switch (action.type) {
                case ADD_STROKE:
                    // 重做「新增」：放回原来的层次位置（不只是追加到末尾）
                    if (action.strokeData != null && !strokes.contains(action.strokeData)) {
                        int at = action.index;
                        if (at < 0 || at > strokes.size()) {
                            at = strokes.size();
                        }
                        strokes.add(at, action.strokeData);
                    }
                    break;
                case REMOVE_STROKE:
                    // 重做「删除/擦除」：再次移除这一条
                    if (action.strokeData != null) {
                        strokes.remove(action.strokeData);
                    }
                    break;
                case CLEAR:
                    // 重做清除
                    strokes.clear();
                    break;
                case REMOVE_BATCH:
                    // 重做「批量删除」：整批再次移除。
                    removeBatch(action);
                    break;
                case ADD_BATCH:
                    // 重做「批量复制」：整批按原下标插回。
                    restoreBatch(action);
                    break;
            }

            // 添加回撤销栈
            undoStack.add(action);
            invalidate();
            Log.d("NativeInfiniteCanvasView", "重做操作完成");
        } else {
            Log.d("NativeInfiniteCanvasView", "没有可重做的操作");
        }
        sendHistoryStateChangeEvent();
    }

    // ==================== 选中笔迹的操作（由工具栏按钮触发） ====================
    //
    // 与分页画布对齐：原生一直会上报 onStrokesSelected，但没有任何可操作通道，
    // 工具栏只能把「删除/复制」显示成「暂不支持」。这里补齐四个基本操作并进入撤销栈。

    /** 按 id 查找笔迹；找不到返回 null。 */
    private StrokeData findStrokeById(String strokeId) {
        if (strokeId == null) return null;
        for (StrokeData s : strokes) {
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

        List<StrokeData> removed = new ArrayList<>();
        for (String id : ids) {
            StrokeData s = findStrokeById(id);
            if (s != null) removed.add(s);
        }
        if (removed.isEmpty()) return;

        // 先取各自的原下标（此刻 strokes 还是完整的），再统一移除。
        List<Integer> removedAt = new ArrayList<>();
        for (StrokeData s : removed) {
            removedAt.add(strokes.indexOf(s));
        }
        for (StrokeData s : removed) {
            strokes.remove(s);
        }
        // 整批记成**一条**复合动作：用户点一次「删除」、点一次「撤销」应当整批回来。
        // 逐条记动作会导致一次 undo 只还原一条，必须连点 N 次，与直觉不符。
        addToUndoStack(new HistoryAction(
            HistoryAction.Type.REMOVE_BATCH, new ArrayList<>(removed), removedAt));
        clearSelection();
        invalidate();
        sendHistoryStateChangeEvent();
        Log.d("NativeInfiniteCanvas", "删除选中笔迹 " + removed.size() + " 条");
    }

    /**
     * 复制选中的笔迹，副本整体偏移 (dx, dy)。
     * 偏移是为了避免与原笔迹完全重叠，否则用户会以为「复制没反应」。
     */
    public void duplicateSelectedStrokes(String strokeIdsJson, float dx, float dy) {
        List<String> ids = parseStrokeIds(strokeIdsJson);
        if (ids.isEmpty()) return;

        List<StrokeData> copies = new ArrayList<>();
        for (String id : ids) {
            StrokeData src = findStrokeById(id);
            if (src == null) continue;
            Path moved = new Path(src.path);
            moved.offset(dx, dy);
            StrokeData copy = new StrokeData(moved, src.paint);
            // 逐点坐标是变宽几何的源头：副本不带平移后的点，复制出来的笔迹会丢掉笔锋。
            // 这不是新功能，而是本次引入变宽后必须补的一致性——否则复制就是一次静默降级。
            if (src.points != null) {
                List<PointF> movedPoints = new ArrayList<>(src.points.size());
                for (PointF point : src.points) {
                    movedPoints.add(new PointF(point.x + dx, point.y + dy));
                }
                copy.points = movedPoints;
                if (src.pressures != null) {
                    copy.pressures = new ArrayList<>(src.pressures);
                }
                if (src.widths != null) {
                    copy.widths = new ArrayList<>(src.widths);
                }
                buildWidthSegments(copy, smoothing);
            }
            // 图片元素的位置是独立字段，必须一并平移，否则副本会与原图重叠
            if (src.bitmap != null) {
                copy.bitmap = src.bitmap;
                copy.x = src.x + dx;
                copy.y = src.y + dy;
                copy.w = src.w;
                copy.h = src.h;
            }
            copies.add(copy);
        }
        if (copies.isEmpty()) return;

        List<String> newIds = new ArrayList<>();
        List<Integer> copyIndices = new ArrayList<>();
        for (StrokeData c : copies) {
            strokes.add(c);
            copyIndices.add(strokes.size() - 1);
            newIds.add(c.id);
        }
        // 同删除：整批复制成一条复合动作，一次撤销整批移除副本。
        addToUndoStack(new HistoryAction(
            HistoryAction.Type.ADD_BATCH, new ArrayList<>(copies), copyIndices));
        invalidate();
        sendHistoryStateChangeEvent();

        // 选中态转移到副本：符合「刚复制出来的就是接下来要操作的对象」
        currentSelection = newIds;
        WritableMap event = Arguments.createMap();
        com.facebook.react.bridge.WritableArray arr = Arguments.createArray();
        for (String id : newIds) arr.pushString(id);
        event.putArray("strokeIds", arr);
        event.putInt("count", newIds.size());
        sendEvent("onStrokesSelected", event);

        Log.d("NativeInfiniteCanvas", "复制选中笔迹 " + copies.size() + " 条");
    }

    /** 平移选中的笔迹（增量位移）。 */
    public void moveSelectedStrokes(String strokeIdsJson, float dx, float dy) {
        List<String> ids = parseStrokeIds(strokeIdsJson);
        if (ids.isEmpty()) return;

        int moved = 0;
        for (String id : ids) {
            StrokeData s = findStrokeById(id);
            if (s == null) continue;
            Path movedPath = new Path(s.path);
            movedPath.offset(dx, dy);
            s.path = movedPath;
            if (s.bitmap != null) {
                s.x += dx;
                s.y += dy;
            }
            moved++;
        }
        if (moved == 0) return;
        invalidate();
        Log.d("NativeInfiniteCanvas", "平移选中笔迹 " + moved + " 条 dx=" + dx + " dy=" + dy);
    }

    /** 结束选择：清掉高亮与选中集合。 */
    public void clearStrokeSelection() {
        clearSelection();
        invalidate();
    }

    private void clearSelection() {
        currentSelection = null;
        lassoPath = null;
        lassoPaint = null;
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
            for (String part : raw.split(",")) {
                String id = part.trim();
                if (!id.isEmpty()) ids.add(id);
            }
        }
        return ids;
    }

    public void clear() {
        clear("current_view");
    }

    public void clear(String scope) {
        String normalized = (scope == null || scope.isEmpty()) ? "current_view" : scope;
        // 保存当前笔迹以便撤销
        List<StrokeData> clearedStrokes = new ArrayList<>(strokes);
        strokes.clear();

        // 添加到撤销栈
        addToUndoStack(new HistoryAction(HistoryAction.Type.CLEAR, clearedStrokes));

        invalidate();
        Log.d("NativeInfiniteCanvasView", "已清除笔迹, scope=" + normalized);
        sendHistoryStateChangeEvent();
    }

    /** 通知 JS 撤销/重做是否可用（此前无限画布从不发这个事件）。 */
    private void sendHistoryStateChangeEvent() {
        WritableMap event = Arguments.createMap();
        event.putBoolean("canUndo", !undoStack.isEmpty());
        event.putBoolean("canRedo", !redoStack.isEmpty());
        sendEvent("onHistoryStateChange", event);
    }

    private void addToUndoStack(HistoryAction action) {
        // 新增类动作补记下标：撤销「新增」后重做要放回原位置，
        // 只做 append 会让重做出来的笔迹跳到最上层，层次与原状不同。
        if (action.type == HistoryAction.Type.ADD_STROKE
                && action.strokeData != null && action.index < 0) {
            action.index = strokes.indexOf(action.strokeData);
        }
        undoStack.add(action);

        // 清空重做栈（新操作会使重做栈失效）
        redoStack.clear();

        // 限制历史栈大小
        if (undoStack.size() > MAX_HISTORY_SIZE) {
            undoStack.remove(0);
        }
    }

    /**
     * 把一批笔迹按各自的原下标插回 strokes（升序插入即可还原原层次）。
     * 批量删除撤销、批量复制重做都走这里。
     */
    private void restoreBatch(HistoryAction action) {
        if (action.batchStrokes == null || action.batchIndices == null) return;
        int n = Math.min(action.batchStrokes.size(), action.batchIndices.size());
        // 按原下标升序插回：先插小的，后面大的下标仍然指向正确位置。
        Integer[] order = new Integer[n];
        for (int i = 0; i < n; i++) order[i] = i;
        java.util.Arrays.sort(order, (a, b) -> action.batchIndices.get(a) - action.batchIndices.get(b));
        for (int k = 0; k < n; k++) {
            int i = order[k];
            StrokeData s = action.batchStrokes.get(i);
            if (s == null || strokes.contains(s)) continue;
            int at = action.batchIndices.get(i);
            if (at < 0 || at > strokes.size()) at = strokes.size();
            strokes.add(at, s);
        }
    }

    /** 把一批笔迹从 strokes 里移除（批量删除重做、批量复制撤销）。 */
    private void removeBatch(HistoryAction action) {
        if (action.batchStrokes == null) return;
        for (StrokeData s : action.batchStrokes) {
            if (s != null) strokes.remove(s);
        }
    }

    public void recognizeHandwriting(String strokeId) {
        // TODO: 实现手写识别
        Log.d("NativeInfiniteCanvasView", "recognizeHandwriting 尚未实现: " + strokeId);
    }

    public void addImage(String imageUri) {
        addImage(imageUri, null);
    }

    /**
     * 带元数据的版本。JS 下发的是 addImage(uri, metaJson)，
     * meta = {width, height, fileName, fileSize}；此前管理器只转 uri，
     * 元数据在这里被静默丢掉，落图比例只能靠解码出来的位图去猜。
     */
    public void addImage(String imageUri, String metaJson) {
        Log.d("NativeInfiniteCanvasView", "添加图片: " + imageUri);
        try {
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
            if (bitmap == null) {
                Log.e("NativeInfiniteCanvasView", "addImage: 加载位图失败");
                return;
            }
            // 在视口中心加入图片，尺寸为屏宽的40%（在世界坐标中考虑缩放）
            PointF worldCenter = screenToWorld(getWidth() / 2f, getHeight() / 2f);
            // 元数据优先：有 width/height 就按它算比例，否则退回位图自身尺寸。
            float metaW = 0f, metaH = 0f;
            if (metaJson != null && !metaJson.isEmpty()) {
                try {
                    org.json.JSONObject meta = new org.json.JSONObject(metaJson);
                    metaW = (float) meta.optDouble("width", 0d);
                    metaH = (float) meta.optDouble("height", 0d);
                } catch (Exception e) {
                    Log.w("NativeInfiniteCanvasView", "addImage: meta 解析失败，退回位图尺寸: " + e.getMessage());
                }
            }
            if (!(metaW > 0f) || !(metaH > 0f)) {
                metaW = bitmap.getWidth();
                metaH = bitmap.getHeight();
            }
            float targetW = (getWidth() * 0.4f) / viewportScale;
            float ratio = metaH / Math.max(1f, metaW);
            float targetH = targetW * ratio;
            float left = worldCenter.x - targetW / 2f;
            float top = worldCenter.y - targetH / 2f;
            // 使用图片笔迹封装
            StrokeData imageStroke = StrokeData.image(bitmap, left, top, targetW, targetH);
            strokes.add(imageStroke);
            addToUndoStack(new HistoryAction(HistoryAction.Type.ADD_STROKE, imageStroke));
            invalidate();
        } catch (Exception e) {
            Log.e("NativeInfiniteCanvasView", "addImage 失败", e);
            sendErrorEvent("ADD_IMAGE_FAILED", "添加图片失败: " + e.getMessage());
        }
    }

    public void addTextElement(String text) {
        addTextElement(text, null);
    }

    /**
     * 带样式的版本。JS 下发的是 addTextElement(text, styleJson)，
     * style = {fontSize, color, bold, italic, underline, alignment}。
     * 此前管理器只转第一段文本，字号/颜色/粗斜体/下划线/对齐全部不生效。
     */
    public void addTextElement(String text, String styleJson) {
        if (text == null || text.isEmpty()) {
            Log.w("NativeInfiniteCanvasView", "添加的文本为空");
            return;
        }
        org.json.JSONObject style = null;
        if (styleJson != null && !styleJson.isEmpty()) {
            try {
                style = new org.json.JSONObject(styleJson);
            } catch (Exception e) {
                Log.w("NativeInfiniteCanvasView", "addTextElement: 样式解析失败，使用默认样式: " + e.getMessage());
            }
        }

        try {
            // NA-CANVAS-09：显式 x/y 是世界坐标（与 iOS addText 一致），
            // 缺省才落到当前视口中心。此前无论模板下发什么坐标都固定居中，
            // 导致模板的所有文本叠在同一位置。
            float worldX = viewportX;
            float worldY = viewportY;
            if (style != null) {
                if (style.has("x")) {
                    worldX = (float) style.optDouble("x", viewportX);
                }
                if (style.has("y")) {
                    worldY = (float) style.optDouble("y", viewportY);
                }
            }
            PointF worldCenter = new PointF(worldX, worldY);
            float baseSize = style != null ? (float) style.optDouble("fontSize", 40d) : 40f;
            if (!(baseSize > 0f)) baseSize = 40f;
            float textSize = baseSize / viewportScale; // 根据缩放调整文本大小

            int textColor = currentColor;
            if (style != null && style.has("color")) {
                String colorHex = style.optString("color", null);
                if (colorHex != null && !colorHex.isEmpty()) {
                    try {
                        textColor = android.graphics.Color.parseColor(colorHex);
                    } catch (Exception e) {
                        Log.w("NativeInfiniteCanvasView", "addTextElement: 颜色无法解析 " + colorHex);
                    }
                }
            }
            boolean bold = style != null && style.optBoolean("bold", false);
            boolean italic = style != null && style.optBoolean("italic", false);
            boolean underline = style != null && style.optBoolean("underline", false);
            String alignment = style != null ? style.optString("alignment", "center") : "center";

            Paint textPaint = new Paint();
            textPaint.setColor(textColor);
            textPaint.setTextSize(textSize);
            textPaint.setAntiAlias(true);
            textPaint.setStyle(Paint.Style.FILL);
            textPaint.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT,
                bold && italic ? android.graphics.Typeface.BOLD_ITALIC
                    : bold ? android.graphics.Typeface.BOLD
                    : italic ? android.graphics.Typeface.ITALIC
                    : android.graphics.Typeface.NORMAL));

            // 多行 + 对齐：以「最宽那一行」作为文本块宽度，块整体居中于视口中心。
            String[] lines = text.split("\n", -1);
            float blockWidth = 0f;
            for (String line : lines) {
                blockWidth = Math.max(blockWidth, textPaint.measureText(line));
            }
            float lineHeight = textSize * 1.25f;
            Paint.FontMetrics fm = textPaint.getFontMetrics();
            float blockLeft = worldCenter.x - blockWidth / 2f;
            float firstBaseline = worldCenter.y - ((lines.length - 1) * lineHeight) / 2f;

            Path textPath = new Path();
            for (int i = 0; i < lines.length; i++) {
                String line = lines[i];
                if (line.isEmpty()) continue;
                float lineWidth = textPaint.measureText(line);
                float drawX;
                if ("left".equalsIgnoreCase(alignment)) {
                    drawX = blockLeft;
                } else if ("right".equalsIgnoreCase(alignment)) {
                    drawX = blockLeft + blockWidth - lineWidth;
                } else {
                    drawX = worldCenter.x - lineWidth / 2f;
                }
                float baseline = firstBaseline + i * lineHeight;
                textPaint.getTextPath(line, 0, line.length(), drawX, baseline, textPath);
                if (underline) {
                    Path underlinePath = new Path();
                    float underlineY = baseline + Math.max(1f, textSize * 0.12f);
                    underlinePath.addRect(drawX, underlineY, drawX + lineWidth,
                        underlineY + Math.max(1f, textSize * 0.06f), Path.Direction.CW);
                    textPath.addPath(underlinePath);
                }
            }
            if (textPath.isEmpty()) {
                Log.w("NativeInfiniteCanvasView", "addTextElement: 生成的文本路径为空");
                return;
            }

            StrokeData textStroke = new StrokeData(textPath, textPaint);
            strokes.add(textStroke);

            // 添加到撤销栈
            addToUndoStack(new HistoryAction(HistoryAction.Type.ADD_STROKE, textStroke));

            invalidate();
            Log.d("NativeInfiniteCanvasView", "已添加文本元素: " + text + " at (" + worldCenter.x + ", " + worldCenter.y + ")");

        } catch (Exception e) {
            Log.e("NativeInfiniteCanvasView", "添加文本元素失败", e);
            sendErrorEvent("TEXT_ELEMENT_FAILED", "添加文本元素失败: " + e.getMessage());
        }
    }

    public void exportCanvas(String canvasId) {
        try {
            Log.d("NativeInfiniteCanvasView", "开始导出画布数据...");

            // ✅ 将笔迹数据导出为JSON格式
            org.json.JSONObject canvasData = new org.json.JSONObject();
            canvasData.put("version", "1.0");
            canvasData.put("canvasId", canvasId);
            canvasData.put("viewport", new org.json.JSONObject()
                .put("x", viewportX)
                .put("y", viewportY)
                .put("scale", viewportScale));

            // ✅ 导出所有笔迹数据，包括Path路径信息
            org.json.JSONArray strokesArray = new org.json.JSONArray();
            for (StrokeData stroke : strokes) {
                org.json.JSONObject strokeObj = new org.json.JSONObject();
                strokeObj.put("color", stroke.paint.getColor());
                strokeObj.put("width", stroke.paint.getStrokeWidth());
                strokeObj.put("alpha", stroke.paint.getAlpha());

                // ✅ 序列化Path数据（使用PathMeasure采样点）
                String pathData = serializePathToString(stroke.path);
                strokeObj.put("pathData", pathData);
                strokeObj.put("note", "Path data in world coordinates");

                // 契约 5.2 / 5.3：points 逐点写真压力值。保留 pathData 是为了旧版本仍能读懂；
                // 新旧字段同时存在时，导入端以 points 为准。
                if (stroke.points != null && !stroke.points.isEmpty()) {
                    int pointCount = stroke.points.size();
                    boolean pressuresAligned = stroke.pressures != null && stroke.pressures.size() == pointCount;
                    org.json.JSONArray pointsArray = new org.json.JSONArray();
                    for (int i = 0; i < pointCount; i++) {
                        PointF point = stroke.points.get(i);
                        org.json.JSONObject pointObj = new org.json.JSONObject();
                        pointObj.put("x", point.x);
                        pointObj.put("y", point.y);
                        pointObj.put("pressure", pressuresAligned ? stroke.pressures.get(i) : 1.0f);
                        pointsArray.put(pointObj);
                    }
                    strokeObj.put("points", pointsArray);

                    // widths/pressures 必须与 points 三者全等才写；任何一个长度对不上就两个都不写，
                    // 让对端整体回落定宽渲染（契约 5.3：绝不写半截数组）。
                    boolean widthsAligned = stroke.widths != null && stroke.widths.size() == pointCount;
                    if (widthsAligned && pressuresAligned) {
                        org.json.JSONArray widthsArray = new org.json.JSONArray();
                        for (Float width : stroke.widths) {
                            widthsArray.put(width.doubleValue());
                        }
                        strokeObj.put("widths", widthsArray);

                        org.json.JSONArray pressuresArray = new org.json.JSONArray();
                        for (Float pressure : stroke.pressures) {
                            pressuresArray.put(pressure.doubleValue());
                        }
                        strokeObj.put("pressures", pressuresArray);
                    }
                }

                strokesArray.put(strokeObj);
            }
            canvasData.put("strokes", strokesArray);
            canvasData.put("strokeCount", strokes.size());

            String jsonString = canvasData.toString(2); // 美化输出
            Log.d("NativeInfiniteCanvasView", String.format("画布已导出: %d 个笔迹, JSON大小: %d bytes",
                strokes.size(), jsonString.length()));

            // 发送导出完成事件
            WritableMap event = Arguments.createMap();
            event.putString("canvasId", canvasId);
            event.putString("data", jsonString);
            event.putBoolean("success", true);
            sendEvent("onExportComplete", event);

        } catch (Exception e) {
            Log.e("NativeInfiniteCanvasView", "导出画布失败", e);
            sendErrorEvent("EXPORT_FAILED", "导出画布失败: " + e.getMessage());

            // 发送导出失败事件
            WritableMap event = Arguments.createMap();
            event.putString("canvasId", canvasId);
            event.putBoolean("success", false);
            event.putString("error", e.getMessage());
            sendEvent("onExportComplete", event);
        }
    }

    /**
     * 将Path序列化为字符串（使用点坐标数组）
     * 与PDF版本相同的实现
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
            Log.e("NativeInfiniteCanvasView", "序列化Path失败", e);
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
            Log.e("NativeInfiniteCanvasView", "反序列化Path失败", e);
        }

        return path;
    }

    /**
     * 导入保存的画布数据
     */
    public void importCanvas(String canvasDataJson) {
        try {
            Log.d("NativeInfiniteCanvasView", "开始导入画布数据...");

            // ✅ 检查输入是否为空
            if (canvasDataJson == null || canvasDataJson.trim().isEmpty()) {
                Log.w("NativeInfiniteCanvasView", "画布数据为空，跳过导入");
                return;
            }

            // ✅ 检查是否为空数组
            String trimmed = canvasDataJson.trim();
            if (trimmed.equals("[]") || trimmed.equals("{}")) {
                Log.d("NativeInfiniteCanvasView", "画布数据为空数组/对象，跳过导入");
                return;
            }

            org.json.JSONObject canvasData = null;
            org.json.JSONArray directArray = null;

            // ✅ 尝试解析为对象或数组
            try {
                if (trimmed.startsWith("{")) {
                    canvasData = new org.json.JSONObject(canvasDataJson);
                } else if (trimmed.startsWith("[")) {
                    directArray = new org.json.JSONArray(canvasDataJson);
                } else {
                    Log.w("NativeInfiniteCanvasView", "无法识别的数据格式，跳过导入");
                    return;
                }
            } catch (org.json.JSONException parseError) {
                Log.e("NativeInfiniteCanvasView", "JSON解析失败: " + parseError.getMessage());
                sendErrorEvent("IMPORT_PARSE_ERROR", "JSON解析失败: " + parseError.getMessage());
                return;
            }

            // 清空现有笔迹
            strokes.clear();
            undoStack.clear();
            redoStack.clear();

            // 恢复viewport（如果是对象格式）
            if (canvasData != null && canvasData.has("viewport")) {
                org.json.JSONObject viewport = canvasData.getJSONObject("viewport");
                viewportX = (float) viewport.getDouble("x");
                viewportY = (float) viewport.getDouble("y");
                viewportScale = (float) viewport.getDouble("scale");
                Log.d("NativeInfiniteCanvasView", String.format("恢复viewport: x=%.2f, y=%.2f, scale=%.2f", viewportX, viewportY, viewportScale));
            }

            // 导入所有笔迹
            org.json.JSONArray strokesArray = null;
            if (canvasData != null && canvasData.has("strokes")) {
                strokesArray = canvasData.getJSONArray("strokes");
            } else if (directArray != null) {
                strokesArray = directArray;
            }

            if (strokesArray != null && strokesArray.length() > 0) {
                Log.d("NativeInfiniteCanvasView", "准备导入 " + strokesArray.length() + " 个笔迹");

                for (int i = 0; i < strokesArray.length(); i++) {
                    try {
                        org.json.JSONObject strokeObj = strokesArray.getJSONObject(i);

                        // 重建Paint对象
                        Paint paint = new Paint();
                        paint.setColor(strokeObj.optInt("color", Color.BLACK));
                        paint.setStrokeWidth((float) strokeObj.optDouble("width", 2.0));
                        paint.setAlpha(strokeObj.optInt("alpha", 255));
                        paint.setStyle(Paint.Style.STROKE);
                        paint.setStrokeCap(Paint.Cap.ROUND);
                        paint.setStrokeJoin(Paint.Join.ROUND);
                        paint.setAntiAlias(true);

                        // 重建Path对象
                        String pathData = strokeObj.optString("pathData", "");
                        if (pathData.isEmpty()) {
                            Log.w("NativeInfiniteCanvasView", "笔迹 " + i + " 的pathData为空，跳过");
                            continue;
                        }

                        Path path = deserializePathFromString(pathData);

                        // 添加到笔迹列表
                        StrokeData stroke = new StrokeData(path, paint);

                        // 契约 5.2：points 可选。有 points 时优先用它们重建几何与逐点宽度；
                        // 没有时保持旧行为（只有 pathData → 定宽渲染），旧数据零迁移。
                        org.json.JSONArray pointsArray = strokeObj.optJSONArray("points");
                        if (pointsArray != null && pointsArray.length() >= 2) {
                            List<PointF> points = new ArrayList<>();
                            List<Float> pressures = new ArrayList<>();
                            for (int k = 0; k < pointsArray.length(); k++) {
                                org.json.JSONObject pointObj = pointsArray.optJSONObject(k);
                                if (pointObj == null) {
                                    continue;
                                }
                                points.add(new PointF(
                                    (float) pointObj.optDouble("x", 0d),
                                    (float) pointObj.optDouble("y", 0d)));
                                pressures.add((float) pointObj.optDouble("pressure", 1d));
                            }
                            if (points.size() >= 2) {
                                // 顶层 pressures 若单独下发且等长，以它为准（points[].pressure 是旧位置）
                                org.json.JSONArray pressuresArray = strokeObj.optJSONArray("pressures");
                                if (pressuresArray != null && pressuresArray.length() == points.size()) {
                                    for (int k = 0; k < pressuresArray.length(); k++) {
                                        pressures.set(k, (float) pressuresArray.optDouble(k, pressures.get(k)));
                                    }
                                }
                                stroke.points = points;
                                stroke.pressures = pressures;

                                // 契约 5.3：widths 长度对不上就整体忽略，回落定宽渲染，绝不半截描边
                                org.json.JSONArray widthsArray = strokeObj.optJSONArray("widths");
                                if (widthsArray != null && widthsArray.length() == points.size()) {
                                    List<Float> widths = new ArrayList<>();
                                    float fallbackWidth = paint.getStrokeWidth();
                                    for (int k = 0; k < widthsArray.length(); k++) {
                                        widths.add((float) widthsArray.optDouble(k, fallbackWidth));
                                    }
                                    stroke.widths = widths;
                                    buildWidthSegments(stroke, smoothing);
                                }
                            }
                        }
                        strokes.add(stroke);
                    } catch (Exception strokeError) {
                        Log.e("NativeInfiniteCanvasView", "导入笔迹 " + i + " 失败: " + strokeError.getMessage());
                        // 继续处理下一个笔迹
                    }
                }

                Log.d("NativeInfiniteCanvasView", String.format("画布数据导入成功: %d 个笔迹", strokes.size()));
            } else {
                Log.d("NativeInfiniteCanvasView", "没有笔迹数据需要导入");
            }

            // 刷新绘制
            invalidate();

        } catch (Exception e) {
            Log.e("NativeInfiniteCanvasView", "导入画布失败", e);
            Log.e("NativeInfiniteCanvasView", "错误堆栈: ", e);
            sendErrorEvent("IMPORT_FAILED", "导入画布失败: " + e.getMessage());
        }
    }

    /**
     * 由 points + widths 生成逐段 Path（变宽带渲染用）。
     *
     * 只在笔迹生成/平移时构建一次，onDraw 不再重算，避免渲染路径上的重复计算。
     * 没有 widths 的旧记录直接返回，widthSegments 保持 null，渲染回落到定宽绘制。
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
            PointF point = stroke.points.get(i);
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
        // 契约 5.1：可选字段，与 points 等长；null = 旧记录，按 paint 的定宽渲染
        List<PointF> points;
        List<Float> pressures;
        List<Float> widths;
        // 逐段几何缓存（buildWidthSegments 填充），null = 定宽笔迹
        List<Path> widthSegments;
        float[] widthSegmentValues;
        StrokeData(Path path, Paint paint) {
            this.id = UUID.randomUUID().toString();
            this.path = new Path(path);
            this.paint = new Paint(paint);
        }
        // 简易图片支持
        Bitmap bitmap;
        float x, y, w, h;
        static StrokeData image(Bitmap bitmap, float x, float y, float w, float h) {
            StrokeData s = new StrokeData(new Path(), new Paint(Paint.ANTI_ALIAS_FLAG));
            s.bitmap = bitmap; s.x = x; s.y = y; s.w = w; s.h = h;
            return s;
        }
    }

    static class HistoryAction {
        enum Type {
            ADD_STROKE,
            REMOVE_STROKE,
            CLEAR,
            /**
             * 一次删除多条的复合动作。
             * 逐条记 REMOVE_STROKE 会让「点一次删除、点一次撤销」只还原一条，
             * 用户必须连点 N 次才回到删除前 —— 与直觉不符，故整批记成一条。
             */
            REMOVE_BATCH,
            /** 一次复制多条的复合动作（撤销整批移除、重做整批插回）。 */
            ADD_BATCH
        }

        Type type;
        StrokeData strokeData;

        /**
         * 笔迹被移除前在 strokes 里的位置。
         * 撤销删除时必须放回原位置，否则重绘层次（后画者在上）会乱：
         * 把一条底层笔迹恢复成最上层，观感就是「撤销后图形盖住了别的东西」。
         * -1 表示未记录（回退为追加到末尾）。
         */
        int index = -1;
        List<StrokeData> clearedStrokes;

        /** 复合动作涉及的笔迹（与 batchIndices 一一对应）。 */
        List<StrokeData> batchStrokes;
        /** 每条笔迹被移除（或加入）那一刻在 strokes 里的下标；按下标倒序插回即可还原层次。 */
        List<Integer> batchIndices;

        HistoryAction(Type type, List<StrokeData> batchStrokes, List<Integer> batchIndices) {
            this.type = type;
            this.batchStrokes = batchStrokes;
            this.batchIndices = batchIndices;
        }

        HistoryAction(Type type, StrokeData strokeData) {
            this.type = type;
            this.strokeData = strokeData;
        }

        HistoryAction(Type type, StrokeData strokeData, int index) {
            this.type = type;
            this.strokeData = strokeData;
            this.index = index;
        }

        HistoryAction(Type type, List<StrokeData> clearedStrokes) {
            this.type = type;
            this.clearedStrokes = clearedStrokes;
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

            // Draw the background
            canvas.drawColor(backgroundColor);

            // Apply transformations to draw the strokes as they appear on screen,
            // but shifted so the target region is at the top-left of the bitmap.
            canvas.save();
            canvas.translate(-x, -y);
            canvas.concat(transformMatrix);

            // Draw all strokes onto the new canvas
            for (StrokeData stroke : strokes) {
                if (stroke.bitmap != null) {
                    android.graphics.RectF dst = new android.graphics.RectF(
                        stroke.x, stroke.y, stroke.x + stroke.w, stroke.y + stroke.h
                    );
                    canvas.drawBitmap(stroke.bitmap, null, dst, null);
                } else {
                    canvas.drawPath(stroke.path, stroke.paint);
                }
            }
            canvas.restore();

            // Delegate the ML Kit processing to the centralized service.
            // The service will handle the bitmap recycling.
            AIProcessingService.recognizeTextInBitmap(bitmap, x, y, promise);

        } catch (Exception e) {
            Log.e("NativeInfiniteCanvasView", "Region OCR failed", e);
            promise.reject("E_OCR_ERROR", "Error during region OCR: " + e.getMessage());
        }
    }

    /**
     * 手写识别：识别最近的N笔笔迹
     * @param count 要识别的笔迹数量
     * @param promise Promise回调
     */
    public void recognizeHandwriting(int count, Promise promise) {
        try {
            if (count <= 0) {
                promise.resolve("");
                return;
            }

            List<Path> paths = new ArrayList<>();
            List<Paint> paints = new ArrayList<>();
            int startIndex = Math.max(0, strokes.size() - count);

            for (int i = startIndex; i < strokes.size(); i++) {
                StrokeData stroke = strokes.get(i);
                if (stroke.bitmap == null && stroke.path != null && stroke.paint != null) {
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
            Log.e("NativeInfiniteCanvasView", "Handwriting recognition error", e);
            promise.reject("E_HANDWRITING_ERROR", "Error during handwriting recognition: " + e.getMessage());
        }
    }
}
