//
//  NativePDFView.h
//  ZeroIsle_Notes
//
//  原生 PDF 视图
//  基于 PDFKit 实现高性能 PDF 渲染与手写注释
//

#import <UIKit/UIKit.h>
#import <PDFKit/PDFKit.h>
#import <React/RCTComponent.h>

@interface NativePDFView : UIView

// 当前工具
@property (nonatomic, strong) NSString *currentTool;

// 事件回调
@property (nonatomic, copy) RCTBubblingEventBlock onReady;
@property (nonatomic, copy) RCTBubblingEventBlock onError;
@property (nonatomic, copy) RCTBubblingEventBlock onPageChange;
@property (nonatomic, copy) RCTBubblingEventBlock onZoomChange;
@property (nonatomic, copy) RCTBubblingEventBlock onStrokeCommitted;
@property (nonatomic, copy) RCTDirectEventBlock onHistoryStateChange;
@property (nonatomic, copy) RCTBubblingEventBlock onMetrics;
@property (nonatomic, copy) RCTBubblingEventBlock onExportComplete;
@property (nonatomic, copy) RCTBubblingEventBlock onHandwritingRecognized;
// 套索选中结果。此前 PDF 完全不上报：endSelectionAtPoint:onPage: 算出 selectedAnnotations
// 后只在本机高亮 3 秒，JS 永远不知道用户选中了什么，工具栏的删除/复制只能是死按钮。
@property (nonatomic, copy) RCTBubblingEventBlock onStrokesSelected;


// PDF 操作
- (void)loadPDFFromPath:(NSString *)path;
- (void)loadPDFFromURI:(NSString *)uri;
- (void)setCurrentPage:(NSInteger)page;
- (void)goToPage:(NSInteger)page;
- (void)setDrawingTool:(NSString *)tool;
- (void)setDrawingColor:(NSString *)color;
- (void)setDrawingWidth:(CGFloat)width;
- (void)setScale:(CGFloat)scale focalPoint:(CGPoint)focalPoint;
- (void)setToolConfig:(NSString *)configJson;

// 手写注释
- (NSString *)addStrokeWithPoints:(NSArray *)points color:(NSString *)color width:(CGFloat)width;
- (BOOL)exportPDFToPath:(NSString *)outputPath;

// ✅ 导入注释数据
- (void)recognizeHandwriting:(NSString *)strokeId;

- (void)importAnnotations:(NSString *)annotationsJson;

// ✅ 导出注释并发送事件
- (void)emitExportCompleteWithOutputPath:(NSString *)outputPath;

// 协议形态的导出（工具栏 exportAnnotations 走的就是这条）。
//
// 参数是 JS 侧序列化好的 **JSON 载荷**（useNativeToolbarBridge.js:674-679 写的是
// JSON.stringify(optionsPayload || {})），**不是文件路径**。此前 Manager 的 case 7
// 把它直接转给 exportPDFToPath:，那里会 [NSURL fileURLWithPath:<一整串 JSON>] 再
// writeToURL: —— 必然失败，于是一个 onExportComplete 都不发：
// iOS 的 PDF 页上点「导出」就是彻底没反应（Android 侧不受影响）。
- (void)exportAnnotations:(NSString *)payloadJson;

// MARK: - 命令接口
//
// 这些方法此前只在 .m 里实现（clearCurrentPage/addTextAnnotation:/lassoSelect:/
// lassoComplete:/addImage: 甚至完全没实现），.h 里没有声明，于是
// NativePDFViewManager 调用它们时编译器直接报
// "no visible @interface for 'NativePDFView' declares the selector"。
// 补上声明只是让既有命令通道能编译；真正的行为在 .m 里。
- (void)undo;
- (void)redo;
- (void)clear:(NSString *)clearType;
- (void)clearCurrentPage;
- (void)addTextAnnotation:(NSString *)text;
// 带样式的版本：JS 协议 addText(text, styleJson) 落到这里。
- (void)addTextAnnotation:(NSString *)text textJson:(NSString *)textJson;
- (void)lassoSelect:(NSString *)selectionData;
- (void)lassoComplete:(NSString *)completionData;
- (void)addImage:(NSString *)imageUri;
// 带元数据的版本：meta 的 width/height 决定落图宽高比。
// 管理器按 JS 协议 addImage(uri, metaJson) 两参下发，必须在这里声明，
// 否则 dispatch 到的是一个「看不见的选择子」，且参数个数与导出签名对不上。
- (void)addImage:(NSString *)imageUri metaJson:(NSString *)metaJson;

// 选中墨迹注释的操作（与分页/无限画布同款协议）。
// strokeIdsJson 是 JSON 数组字符串（JS 的 bridge 统一序列化后下发）。
- (void)deleteSelectedStrokes:(NSString *)strokeIdsJson;
- (void)duplicateSelectedStrokes:(NSString *)strokeIdsJson dx:(CGFloat)dx dy:(CGFloat)dy;
- (void)moveSelectedStrokes:(NSString *)strokeIdsJson dx:(CGFloat)dx dy:(CGFloat)dy;
- (void)clearStrokeSelection;

// OCR（实现在 NativePDFView.m 的 OCR category 里；
// Manager 的 recognizeTextInRegion Promise 接口要调用它）
- (void)recognizeTextInRect:(CGRect)rect completion:(void (^)(NSString *text, NSError *error))completion;

@end

