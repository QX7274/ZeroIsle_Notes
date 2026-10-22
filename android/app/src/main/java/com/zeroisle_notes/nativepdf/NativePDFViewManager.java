package com.zeroisle_notes.nativepdf;

import android.graphics.Color;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.common.MapBuilder;
import com.facebook.react.uimanager.SimpleViewManager;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.annotations.ReactProp;
import com.facebook.react.uimanager.annotations.ReactPropGroup;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.uimanager.UIManagerModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.WritableNativeMap;
import android.graphics.Bitmap;
import android.view.View;
import android.os.Handler;
import android.os.Looper;
import android.graphics.Rect;
import android.graphics.Canvas;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 原生 PDF 视图管理器
 * 负责桥接 RN 与原生 PDF 视图
 */
public class NativePDFViewManager extends SimpleViewManager<NativePDFView> {

    public static final String REACT_CLASS = "NativePDFView";

    @NonNull
    @Override
    public String getName() {
        return REACT_CLASS;
    }



    @NonNull
    @Override
    protected NativePDFView createViewInstance(@NonNull ThemedReactContext reactContext) {
        android.util.Log.d("NativePDFViewManager", "创建 NativePDFView 实例");
        return new NativePDFView(reactContext);
    }

    // MARK: - Props

    @ReactProp(name = "source")
    public void setSource(NativePDFView view, @Nullable ReadableMap source) {
        android.util.Log.d("NativePDFViewManager", "setSource 被调用");
        if (source != null) {
            android.util.Log.d("NativePDFViewManager", "source keys: " + source.toHashMap().keySet());
            if (source.hasKey("path")) {
                String path = source.getString("path");
                android.util.Log.d("NativePDFViewManager", "从path加载PDF: " + path);
                view.setPendingPath(path);
            } else if (source.hasKey("uri")) {
                String uri = source.getString("uri");
                android.util.Log.d("NativePDFViewManager", "从uri加载PDF: " + uri);
                if (uri.startsWith("file://")) {
                    view.setPendingPath(uri.substring(7));
                } else {
                    view.loadPDFFromURI(uri);
                }
            } else {
                android.util.Log.w("NativePDFViewManager", "source对象没有path或uri键");
            }
        } else {
            android.util.Log.w("NativePDFViewManager", "source为null");
        }
    }

    @ReactProp(name = "initialPage", defaultInt = 0)
    public void setInitialPage(NativePDFView view, int page) {
        view.setCurrentPage(page);
    }

    @ReactProp(name = "currentTool")
    public void setCurrentTool(NativePDFView view, String tool) {
        android.util.Log.d("NativePDFViewManager", "设置当前工具: " + tool);
        view.setDrawingTool(tool);
    }

    @ReactProp(name = "currentColor")
    public void setCurrentColor(NativePDFView view, String color) {
        android.util.Log.d("NativePDFViewManager", "设置当前颜色: " + color);
        view.setDrawingColor(color);
    }

    @ReactProp(name = "currentStrokeWidth")
    public void setCurrentStrokeWidth(NativePDFView view, float width) {
        android.util.Log.d("NativePDFViewManager", "设置当前笔触粗细: " + width);
        view.setDrawingWidth(width);
    }

    // MARK: - Commands

    @Nullable
    @Override
    public Map<String, Integer> getCommandsMap() {
        return MapBuilder.<String, Integer>builder()
            .put("goToPage", 1)
            .put("setDrawingTool", 2)
            .put("setDrawingColor", 3)
            .put("setDrawingWidth", 4)
            .put("recognizeHandwriting", 5)
            .put("addTextAnnotation", 6)
            .put("exportPDF", 7)
            .put("importAnnotations", 8)  // ✅ 添加导入注释命令
            .put("undo", 9)              // 新增
            .put("redo", 10)             // 新增
            .put("setZoom", 11)
            .put("setToolConfig", 12)    // 从10改为12
            .put("clear", 13)            // 新增
            .put("lassoSelect", 14)      // 从11改为14
            .put("lassoComplete", 15)    // 从12改为15
            .put("addImage", 16)         // 新增图片上传
            // 选中笔迹操作（与分页/无限画布同款协议，PDF 是最后收口的一端）
            .put("deleteSelectedStrokes", 17)
            .put("duplicateSelectedStrokes", 18)
            .put("moveSelectedStrokes", 19)
            .put("clearStrokeSelection", 20)
            // 下面三条是 JS 协议里有、PDF 原生此前一条都没有的命令。
            // 不做降级：resetViewport 有真实语义（回第 1 页 + 恢复 1.0 缩放）；
            // setInteractionMode / addPage 在 PDF 上无对应能力，只记 WARN，
            // 不假装成功（否则就是又一个点下去毫无反应的静默失效）。
            .put("resetViewport", 21)
            .put("setInteractionMode", 22)
            .put("addPage", 23)
            .build();
    }

    /**
     * 按命令名接收命令（同分页/无限画布：本项目 ViewManager 无 delegate，
     * 字符串命令默认会被丢弃，必须显式映射回命令号）。
     */
    @Override
    public void receiveCommand(@NonNull NativePDFView root, @Nullable String commandName, @Nullable ReadableArray args) {
        if (commandName == null) {
            return;
        }
        Map<String, Integer> commands = getCommandsMap();
        if (commands != null && commands.containsKey(commandName)) {
            receiveCommand(root, commands.get(commandName), args);
        } else {
            android.util.Log.w("NativePDFViewManager",
                "未知命令名: " + commandName + "（JS 与原生命令表不一致）");
        }
    }

    @Override
    public void receiveCommand(@NonNull NativePDFView root, int commandId, @Nullable ReadableArray args) {
        android.util.Log.d("NativePDFViewManager", "收到命令: " + commandId + ", 参数数量: " + (args != null ? args.size() : 0));
        switch (commandId) {
            case 1: // goToPage
                if (args != null && args.size() > 0) {
                    root.setCurrentPage(args.getInt(0));
                }
                break;
            case 2: // setDrawingTool
                if (args != null && args.size() > 0) {
                    root.setDrawingTool(args.getString(0));
                }
                break;
            case 3: // setDrawingColor
                if (args != null && args.size() > 0) {
                    root.setDrawingColor(args.getString(0));
                }
                break;
            case 4: // setDrawingWidth
                if (args != null && args.size() > 0) {
                    root.setDrawingWidth((float) args.getDouble(0));
                }
                break;
            case 5: // recognizeHandwriting
                if (args != null && args.size() > 0) {
                    root.recognizeHandwriting(args.getString(0));
                }
                break;
            case 6: // addTextAnnotation
                if (args != null && args.size() > 0) {
                    // 第二个参数是可选的样式 JSON（fontSize/color/bold/italic/underline/alignment）。
                    // 此前只转第一段文本，样式在桥这一层就被丢掉了。旧调用只传文本时保持兼容。
                    String textStyleJson = (args.size() > 1 && args.getType(1) == ReadableType.String)
                        ? args.getString(1) : null;
                    root.addTextAnnotation(args.getString(0), textStyleJson);
                }
                break;
            case 7: // exportPDF
                if (args != null && args.size() > 0) {
                    root.exportPDF(args.getString(0));
                }
                break;
            case 8: // importAnnotations
                android.util.Log.d("NativePDFViewManager", "收到importAnnotations命令，参数数量: " + (args != null ? args.size() : 0));
                if (args != null && args.size() > 0) {
                    String annotationsJson = args.getString(0);
                    android.util.Log.d("NativePDFViewManager", "注释数据长度: " + (annotationsJson != null ? annotationsJson.length() : 0));
                    root.importAnnotations(annotationsJson);
                } else {
                    android.util.Log.e("NativePDFViewManager", "importAnnotations命令缺少参数！");
                }
                break;
            case 9: // undo
                root.undo();
                break;
            case 10: // redo
                root.redo();
                break;
            case 11: // setZoom
                if (args != null && args.size() > 0) {
                    root.setZoom((float) args.getDouble(0));
                }
                break;
            case 12: // setToolConfig
                if (args != null && args.size() > 0) {
                    root.setToolConfig(args.getString(0));
                }
                break;
            case 13: // clear
                if (args != null && args.size() > 0) {
                    root.clear(args.getString(0));
                }
                break;
            case 14: // lassoSelect
                if (args != null && args.size() > 0) {
                    root.lassoSelect(args.getString(0));
                }
                break;
            case 15: // lassoComplete
                if (args != null && args.size() > 0) {
                    root.lassoComplete(args.getString(0));
                }
                break;
            case 16: // addImage
                if (args != null && args.size() > 0) {
                    // 第二个参数是图片元数据 JSON（width/height/fileName/fileSize）。
                    // 此前只转 uri，元数据在桥这一层被静默丢掉，原生只能按解码出的位图猜尺寸。
                    String imageMetaJson = (args.size() > 1 && args.getType(1) == ReadableType.String)
                        ? args.getString(1) : null;
                    root.addImage(args.getString(0), imageMetaJson);
                }
                break;
            case 17: // deleteSelectedStrokes
                if (args != null && args.size() > 0) {
                    root.deleteSelectedStrokes(args.getString(0));
                }
                break;
            case 18: // duplicateSelectedStrokes
                // dx/dy 可选：JS 只传 ids 时用默认偏移（16,16），否则副本会与原件完全重合
                if (args != null && args.size() > 0) {
                    float dx = args.size() > 1 ? (float) args.getDouble(1) : 16f;
                    float dy = args.size() > 2 ? (float) args.getDouble(2) : 16f;
                    root.duplicateSelectedStrokes(args.getString(0), dx, dy);
                }
                break;
            case 19: // moveSelectedStrokes
                if (args != null && args.size() > 0) {
                    float dx = args.size() > 1 ? (float) args.getDouble(1) : 0f;
                    float dy = args.size() > 2 ? (float) args.getDouble(2) : 0f;
                    root.moveSelectedStrokes(args.getString(0), dx, dy);
                }
                break;
            case 20: // clearStrokeSelection
                root.clearStrokeSelection();
                break;
            case 21: // resetViewport（PDF 无无限视口，语义为回到第 1 页并恢复 1.0 缩放）
                root.resetViewport();
                break;
            case 22: // setInteractionMode（PDF 不支持交互模式切换）
                android.util.Log.w("NativePDFViewManager",
                    "PDF 不支持交互模式切换: " + (args != null && args.size() > 0 ? args.getString(0) : ""));
                break;
            case 23: // addPage（PDF 页数由文档决定）
                android.util.Log.w("NativePDFViewManager", "PDF 页数由文档决定，不支持新增页面");
                break;
            default:
                android.util.Log.w("NativePDFViewManager", "未处理的命令号: " + commandId);
        }
    }

    // MARK: - Events

    @Nullable
    @Override
    public Map<String, Object> getExportedCustomDirectEventTypeConstants() {
        return MapBuilder.<String, Object>builder()
            .put("onReady", MapBuilder.of("registrationName", "onReady"))
            .put("onError", MapBuilder.of("registrationName", "onError"))
            .put("onPageChange", MapBuilder.of("registrationName", "onPageChange"))
            .put("onZoomChange", MapBuilder.of("registrationName", "onZoomChange"))
            .put("onStrokeCommitted", MapBuilder.of("registrationName", "onStrokeCommitted"))
            .put("onHistoryStateChange", MapBuilder.of("registrationName", "onHistoryStateChange"))
            .put("onHandwritingRecognized", MapBuilder.of("registrationName", "onHandwritingRecognized"))
            .put("onExportComplete", MapBuilder.of("registrationName", "onExportComplete"))
            .put("onMetrics", MapBuilder.of("registrationName", "onMetrics"))
            .put("onStrokesSelected", MapBuilder.of("registrationName", "onStrokesSelected"))
            .build();
    }

    // Promise API: 识别选区文本（ML Kit 本地 OCR）
    @ReactMethod
    public void recognizeTextInRegion(final int viewTag, double x, double y, double width, double height, final Promise promise) {
        try {
            final ReactApplicationContext reactContext = this.getReactApplicationContext();
            if (reactContext == null) {
                promise.reject("E_NO_CONTEXT", "React context is null");
                return;
            }

            new Handler(Looper.getMainLooper()).post(new Runnable() {
                @Override
                public void run() {
                    try {
                        View view = reactContext.getCurrentActivity().findViewById(viewTag);
                        if (view instanceof NativePDFView) {
                            ((NativePDFView) view).recognizeTextInRect((float)x, (float)y, (float)width, (float)height, promise);
                        } else {
                            promise.reject("E_VIEW_NOT_FOUND", "View not found or is not a NativePDFView");
                        }
                    } catch (Exception e) {
                        promise.reject("E_OCR_FAILED", e.getMessage(), e);
                    }
                }
            });
        } catch (Exception e) {
            promise.reject("E_OCR_FAILED", e.getMessage(), e);
        }
    }
}

