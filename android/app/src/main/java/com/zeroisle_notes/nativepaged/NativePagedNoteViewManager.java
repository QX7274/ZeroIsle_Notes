package com.zeroisle_notes.nativepaged;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableType;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.common.MapBuilder;
import com.facebook.react.uimanager.SimpleViewManager;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.annotations.ReactProp;
import com.facebook.react.bridge.ReactApplicationContext;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import java.util.Map;

public class NativePagedNoteViewManager extends SimpleViewManager<NativePagedNoteView> {

    public static final String REACT_CLASS = "NativePagedNoteView";

    @Override
    public String getName() {
        return REACT_CLASS;
    }

    @Override
    protected NativePagedNoteView createViewInstance(ThemedReactContext reactContext) {
        return new NativePagedNoteView(reactContext);
    }

    @ReactProp(name = "noteId")
    public void setNoteId(NativePagedNoteView view, String noteId) {
        view.setNoteId(noteId);
    }

    @ReactProp(name = "styleConfig")
    public void setStyleConfig(NativePagedNoteView view, ReadableMap config) {
        view.setStyleConfig(config);
    }

    @ReactProp(name = "currentTool")
    public void setCurrentTool(NativePagedNoteView view, String tool) {
        view.setCurrentTool(tool);
    }

    @ReactProp(name = "currentColor")
    public void setCurrentColor(NativePagedNoteView view, String color) {
        view.setCurrentColor(color);
    }

    @ReactProp(name = "currentStrokeWidth")
    public void setCurrentStrokeWidth(NativePagedNoteView view, float width) {
        view.setCurrentStrokeWidth(width);
    }

    // MARK: - Commands

    @Nullable
    @Override
    public Map<String, Integer> getCommandsMap() {
        return MapBuilder.<String, Integer>builder()
            .put("recognizeHandwriting", 1)
            .put("insertText", 2)
            .put("exportNote", 3)
            .put("undo", 4)
            .put("redo", 5)
            .put("clear", 6)
            .put("setCurrentPage", 7)
            .put("setCurrentTool", 8)
            .put("setCurrentColor", 9)
            .put("setCurrentStrokeWidth", 10)
            .put("addNewPage", 11)
            .put("importNote", 12) // 导入笔记数据
            .put("setToolConfig", 15)
            .put("addImage", 18)    // 新增图片上传
            .put("setInteractionMode", 19) // 交互模式 ink/gesture/mixed
            // 选中笔迹的操作：工具栏「删除/复制/完成」按钮下发。
            // 此前原生会上报选中结果却没有可操作通道，工具栏只能降级成「暂不支持」。
            .put("deleteSelectedStrokes", 20)
            .put("duplicateSelectedStrokes", 21)
            .put("moveSelectedStrokes", 22)
            .put("clearStrokeSelection", 23)
            // 视口与套索：JS 一直在派发，但 Android 命令表里从来没有这几条，
            // dispatchCommand 找不到命令号就静默 return false（「编排视口无效」「套索没反应」）。
            .put("setViewport", 24)
            .put("resetViewport", 25)
            .put("lassoStart", 26)
            .put("lassoUpdate", 27)
            .put("lassoComplete", 28)
            .build();
    }

    /**
     * 按**命令名**接收命令。
     *
     * 为什么必须有这个重写：JS 侧现在下发的是命令名（getCommandName），
     * 而 RN 的 ViewManager.receiveCommand(View, String, ReadableArray) 默认只把命令转给 delegate；
     * 本项目的 ViewManager 没有 delegate，于是字符串命令会被**静默丢弃**。
     * 这里把名字映射回命令号，再复用同一套 switch，保证只有一份实现。
     */
    @Override
    public void receiveCommand(@NonNull NativePagedNoteView root, @Nullable String commandName, @Nullable ReadableArray args) {
        if (commandName == null) {
            return;
        }
        Map<String, Integer> commands = getCommandsMap();
        if (commands != null && commands.containsKey(commandName)) {
            receiveCommand(root, commands.get(commandName), args);
        } else {
            android.util.Log.w("NativePagedNoteViewManager",
                "未知命令名: " + commandName + "（JS 与原生命令表不一致）");
        }
    }

    @Override
    public void receiveCommand(@NonNull NativePagedNoteView root, int commandId, @Nullable ReadableArray args) {
        switch (commandId) {
            case 1: // recognizeHandwriting
                if (args != null && args.size() > 0) {
                    String strokeId = args.getString(0);
                    root.recognizeHandwriting(strokeId);
                }
                break;
            case 2: // insertText
                if (args != null && args.size() > 0) {
                    // 第二个参数是可选的样式 JSON（fontSize/color/bold/italic/underline/alignment）。
                    // 旧调用只传文本，这里保持向后兼容。
                    String styleJson = (args.size() > 1 && args.getType(1) == ReadableType.String)
                        ? args.getString(1) : null;
                    root.insertText(args.getString(0), styleJson);
                }
                break;
            case 3: // exportNote
                if (args != null && args.size() > 0) {
                    root.exportNote(args.getString(0));
                }
                break;
            case 4: // undo
                root.undo();
                break;
            case 5: // redo
                root.redo();
                break;
            case 6: // clear
                if (args != null && args.size() > 0 && args.getType(0) == ReadableType.String) {
                    root.clear(args.getString(0));
                } else {
                    root.clear();
                }
                break;
            case 7: // setCurrentPage
                if (args != null && args.size() > 0) {
                    root.setCurrentPage(args.getInt(0));
                }
                break;
            case 8: // setCurrentTool
                if (args != null && args.size() > 0) {
                    root.setCurrentTool(args.getString(0));
                }
                break;
            case 9: // setCurrentColor
                if (args != null && args.size() > 0) {
                    root.setCurrentColor(args.getString(0));
                }
                break;
            case 10: // setCurrentStrokeWidth
                if (args != null && args.size() > 0) {
                    root.setCurrentStrokeWidth((float) args.getDouble(0));
                }
                break;
            case 11: // addNewPage
                root.addNewPage();
                break;
            case 12: // importNote
                if (args != null && args.size() > 0) {
                    root.importNote(args.getString(0));
                }
                break;
            case 15: // setToolConfig
                if (args != null && args.size() > 0) {
                    root.setToolConfig(args.getString(0));
                }
                break;
            case 18: // addImage
                if (args != null && args.size() > 0) {
                    // 第二个参数是图片元数据 JSON（width/height/fileName/fileSize）。
                    // 此前只转 uri，元数据在管理器这一层就被丢掉，落图比例只能靠位图去猜。
                    String imageMetaJson = (args.size() > 1
                            && args.getType(1) == com.facebook.react.bridge.ReadableType.String)
                            ? args.getString(1) : null;
                    root.addImage(args.getString(0), imageMetaJson);
                }
                break;
            case 19: // setInteractionMode
                if (args != null && args.size() > 0) {
                    root.setInteractionMode(args.getString(0));
                }
                break;
            // 以下四个是「选中笔迹」的操作通道。
            // 参数一律传 strokeIds 的 JSON 字符串：这样即使 3 秒自动清除选中态先触发，
            // 用户刚才那次操作仍然作用在他当时看到的那批笔迹上。
            case 20: // deleteSelectedStrokes
                if (args != null && args.size() > 0) {
                    root.deleteSelectedStrokes(args.getString(0));
                }
                break;
            case 21: // duplicateSelectedStrokes(strokeIdsJson, dx, dy)
                if (args != null && args.size() > 0) {
                    float dupDx = (args.size() > 1) ? (float) args.getDouble(1) : 16f;
                    float dupDy = (args.size() > 2) ? (float) args.getDouble(2) : 16f;
                    root.duplicateSelectedStrokes(args.getString(0), dupDx, dupDy);
                }
                break;
            case 22: // moveSelectedStrokes(strokeIdsJson, dx, dy)
                if (args != null && args.size() > 0) {
                    float mvDx = (args.size() > 1) ? (float) args.getDouble(1) : 0f;
                    float mvDy = (args.size() > 2) ? (float) args.getDouble(2) : 0f;
                    root.moveSelectedStrokes(args.getString(0), mvDx, mvDy);
                }
                break;
            case 23: // clearStrokeSelection
                root.clearStrokeSelection();
                break;
            case 24: // setViewport(viewportJson) —— JS 传的是 JSON 字符串，不是数字
                if (args != null && args.size() > 0) {
                    root.setViewport(args.getString(0));
                }
                break;
            case 25: // resetViewport
                root.resetViewport();
                break;
            case 26: // lassoStart(payloadJson)
                if (args != null && args.size() > 0) {
                    root.lassoStart(args.getString(0));
                }
                break;
            case 27: // lassoUpdate(payloadJson)
                if (args != null && args.size() > 0) {
                    root.lassoUpdate(args.getString(0));
                }
                break;
            case 28: // lassoComplete(payloadJson)
                if (args != null && args.size() > 0) {
                    root.lassoComplete(args.getString(0));
                }
                break;
        }
    }

    @Override
    public Map<String, Object> getExportedCustomDirectEventTypeConstants() {
        return MapBuilder.<String, Object>builder()
            .put("onReady", MapBuilder.of("registrationName", "onReady"))
            .put("onError", MapBuilder.of("registrationName", "onError"))
            .put("onStrokeCommitted", MapBuilder.of("registrationName", "onStrokeCommitted"))
            .put("onPageChange", MapBuilder.of("registrationName", "onPageChange"))
            .put("onPageAdded", MapBuilder.of("registrationName", "onPageAdded"))
            .put("onZoomChange", MapBuilder.of("registrationName", "onZoomChange"))
            .put("onHandwritingRecognized", MapBuilder.of("registrationName", "onHandwritingRecognized"))
            .put("onExportComplete", MapBuilder.of("registrationName", "onExportComplete"))
            .put("onHistoryStateChange", MapBuilder.of("registrationName", "onHistoryStateChange"))
            .put("onStrokesSelected", MapBuilder.of("registrationName", "onStrokesSelected"))
            .put("onMetrics", MapBuilder.of("registrationName", "onMetrics"))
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

            final Rect region = new Rect((int)x, (int)y, (int)(x + width), (int)(y + height));

            new Handler(Looper.getMainLooper()).post(new Runnable() {
                @Override
                public void run() {
                    try {
                        View view = reactContext.getCurrentActivity().findViewById(viewTag);
                        if (view == null) {
                            promise.reject("E_VIEW_NOT_FOUND", "View not found");
                            return;
                        }

                        // 渲染视图为位图
                        Bitmap fullBitmap = Bitmap.createBitmap(view.getWidth(), view.getHeight(), Bitmap.Config.ARGB_8888);
                        Canvas canvas = new Canvas(fullBitmap);
                        view.draw(canvas);

                        // 裁剪选区
                        int cropX = Math.max(0, region.left);
                        int cropY = Math.max(0, region.top);
                        int cropW = Math.min(region.width(), fullBitmap.getWidth() - cropX);
                        int cropH = Math.min(region.height(), fullBitmap.getHeight() - cropY);

                        if (cropW <= 0 || cropH <= 0) {
                            promise.resolve("");
                            return;
                        }

                        Bitmap croppedBitmap = Bitmap.createBitmap(fullBitmap, cropX, cropY, cropW, cropH);
                        fullBitmap.recycle();

                        // 使用 ML Kit 中文识别
                        TextRecognizer recognizer = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build());
                        InputImage image = InputImage.fromBitmap(croppedBitmap, 0);

                        recognizer.process(image)
                            .addOnSuccessListener(visionText -> {
                                String text = visionText.getText();
                                promise.resolve(text != null ? text : "");
                                croppedBitmap.recycle();
                            })
                            .addOnFailureListener(e -> {
                                promise.reject("E_OCR_FAILED", e.getMessage(), e);
                                croppedBitmap.recycle();
                            });

                    } catch (Exception e) {
                        promise.reject("E_OCR_FAILED", e.getMessage(), e);
                    }
                }
            });
        } catch (Exception e) {
            promise.reject("E_OCR_FAILED", e.getMessage(), e);
        }
    }

    @ReactMethod
    public void recognizeHandwriting(final int viewTag, final int count, final Promise promise) {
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
                        if (view instanceof NativePagedNoteView) {
                            ((NativePagedNoteView) view).recognizeHandwriting(count, promise);
                        } else {
                            promise.reject("E_VIEW_NOT_FOUND", "View not found or is not a NativePagedNoteView");
                        }
                    } catch (Exception e) {
                        promise.reject("E_HANDWRITING_FAILED", e.getMessage(), e);
                    }
                }
            });
        } catch (Exception e) {
            promise.reject("E_HANDWRITING_FAILED", e.getMessage(), e);
        }
    }
}
