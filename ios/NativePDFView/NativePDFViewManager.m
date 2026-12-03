//
//  NativePDFViewManager.m
//  ZeroIsle_Notes
//
//  原生 PDF 视图管理器实现
//

#import "NativePDFViewManager.h"
#import "NativePDFView.h"
#import <React/RCTUIManager.h>
#import <React/RCTConvert.h>

@implementation NativePDFViewManager

RCT_EXPORT_MODULE(NativePDFView)

- (UIView *)view
{
  return [[NativePDFView alloc] init];
}

// MARK: - Props

// 加载 PDF 文件路径
RCT_CUSTOM_VIEW_PROPERTY(source, NSDictionary, NativePDFView)
{
  NSDictionary *source = [RCTConvert NSDictionary:json];
  NSString *path = source[@"path"];
  NSString *uri = source[@"uri"];

  if (path) {
    [view loadPDFFromPath:path];
  } else if (uri) {
    [view loadPDFFromURI:uri];
  }
}

// 初始页面
RCT_CUSTOM_VIEW_PROPERTY(initialPage, NSNumber, NativePDFView)
{
  NSInteger page = [RCTConvert NSInteger:json];
  [view setCurrentPage:page];
}

// 当前工具
RCT_CUSTOM_VIEW_PROPERTY(currentTool, NSString, NativePDFView)
{
  NSString *tool = [RCTConvert NSString:json];
  [view setDrawingTool:tool];
}

// 当前颜色
RCT_CUSTOM_VIEW_PROPERTY(currentColor, NSString, NativePDFView)
{
  NSString *color = [RCTConvert NSString:json];
  [view setDrawingColor:color];
}

// 当前笔触粗细
RCT_CUSTOM_VIEW_PROPERTY(currentStrokeWidth, NSNumber, NativePDFView)
{
  CGFloat width = [RCTConvert CGFloat:json];
  [view setDrawingWidth:width];
}

// 事件回调导出
// P0 修复：此前只导出了 onZoomChange / onHistoryStateChange 两条，其余 7 个事件属性
// 在 RN 侧根本不认（扫描不到 propConfig_onXxx 就不会把它当事件属性，
// 见 node_modules/react-native/React/Views/RCTComponentData.m:446-527），
// 于是 PDF 的 onReady 永不触发、isLoading 永远为 true、数据导入不执行。
RCT_EXPORT_VIEW_PROPERTY(onReady, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onError, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onPageChange, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onZoomChange, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onStrokeCommitted, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onHistoryStateChange, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onMetrics, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onExportComplete, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onHandwritingRecognized, RCTDirectEventBlock)
// 套索选中结果：不导出这条，RN 就不会把 block 传给原生 view，
// 套索选中操作条在 PDF 模式上永远是 disabled 的降级态。
RCT_EXPORT_VIEW_PROPERTY(onStrokesSelected, RCTDirectEventBlock)


// MARK: - Methods
// 本地OCR：识别选区文本（Promise）
RCT_EXPORT_METHOD(recognizeTextInRegion:(nonnull NSNumber *)reactTag
                  x:(CGFloat)x
                  y:(CGFloat)y
                  width:(CGFloat)width
                  height:(CGFloat)height
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      reject(@"E_VIEW_NOT_FOUND", @"Cannot find NativePDFView", nil);
      return;
    }

    if (width <= 0 || height <= 0) {
      reject(@"E_INVALID_PARAMS", @"width and height must be greater than 0", nil);
      return;
    }

    [view recognizeTextInRect:CGRectMake(x, y, width, height) completion:^(NSString *text, NSError *error) {
      if (error) {
        reject(@"E_OCR_FAILED", error.localizedDescription, error);
      } else {
        resolve(text ?: @"");
      }
    }];
  }];
}

// 设置当前页面
RCT_EXPORT_METHOD(setPage:(nonnull NSNumber *)reactTag
                  page:(NSInteger)page)
{
  [self.bridge.uiManager addUIBlock:^(RCTUIManager *uiManager, NSDictionary<NSNumber *,UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if ([view isKindOfClass:[NativePDFView class]]) {
      [view setCurrentPage:page];
    }
  }];
}

// 设置缩放
RCT_EXPORT_METHOD(setScale:(nonnull NSNumber *)reactTag
                  scale:(CGFloat)scale
                  focalX:(CGFloat)focalX
                  focalY:(CGFloat)focalY)
{
  [self.bridge.uiManager addUIBlock:^(RCTUIManager *uiManager, NSDictionary<NSNumber *,UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if ([view isKindOfClass:[NativePDFView class]]) {
      [view setScale:scale focalPoint:CGPointMake(focalX, focalY)];
    }
  }];
}

// 添加笔迹
RCT_EXPORT_METHOD(addStroke:(nonnull NSNumber *)reactTag
                  points:(NSArray *)points
                  color:(NSString *)color
                  width:(CGFloat)width
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [self.bridge.uiManager addUIBlock:^(RCTUIManager *uiManager, NSDictionary<NSNumber *,UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if ([view isKindOfClass:[NativePDFView class]]) {
      NSString *strokeId = [view addStrokeWithPoints:points color:color width:width];
      resolve(strokeId);
    } else {
      reject(@"VIEW_NOT_FOUND", @"NativePDFView not found", nil);
    }
  }];
}

// 导出 PDF（Promise 形态，供 JS 侧需要拿到结果时 await）
//
// 注意：这条**不是**工具栏走的那条路。工具栏由 useNativeToolbarBridge 统一
// dispatchCommand('exportAnnotations', [payload]) 下发一个字符串参数，
// 而这条方法有 4 个 selector（reactTag/outputPath/resolve/reject），
// 参数个数对不上时 RCTModuleMethod 会直接抛
// 「NativePDFView.exportPDF was called with 0 arguments but expects 2 arguments」
// 并整条丢弃 —— 这正是 PDF 导出此前在 iOS 上静默失效的原因。
// 下面另外补了一条协议形态的 exportAnnotations（1 个参数），与分页/无限画布一致。
RCT_EXPORT_METHOD(exportPDF:(nonnull NSNumber *)reactTag
                  outputPath:(NSString *)outputPath
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)
{
  [self.bridge.uiManager addUIBlock:^(RCTUIManager *uiManager, NSDictionary<NSNumber *,UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if ([view isKindOfClass:[NativePDFView class]]) {
      BOOL success = [view exportPDFToPath:outputPath];
      if (success) {
        resolve(outputPath);
      } else {
        reject(@"EXPORT_FAILED", @"Failed to export PDF", nil);
      }
    } else {
      reject(@"VIEW_NOT_FOUND", @"NativePDFView not found", nil);
    }
  }];
}

// 协议形态的导出：与分页/无限画布同款签名（reactTag + 一个 JSON 字符串），
// 这样 useNativeToolbarBridge 的 exportAnnotations 在三个表面上走同一条路。
// RCT_EXPORT_METHOD 生成 Commands 表；没有它，JS 按名下发会得到
// 「No command found with name "exportAnnotations"」。
RCT_EXPORT_METHOD(exportAnnotations:(nonnull NSNumber *)reactTag arg0:(NSString *)arg0)
{
  [self handleCommand:reactTag commandID:@"7" commandArgs:[NSArray arrayWithObjects:arg0, nil]];
}

// MARK: - Events

- (NSArray<NSString *> *)customDirectEventTypes
{
  return @[
    @"onReady",
    @"onError",
    @"onPageChange",
    @"onZoomChange",
    @"onStrokeCommitted",
    @"onHistoryStateChange",
    @"onMetrics",
    @"onExportComplete",
    @"onHandwritingRecognized"
  ];
}

// MARK: - Commands（与 Android 和 JS 的命令映射保持一致）
- (NSDictionary *)constantsToExport
{
  return @{
    @"Commands": @{
      @"goToPage": @1,
      @"setDrawingTool": @2,
      @"setDrawingColor": @3,
      @"setDrawingWidth": @4,
      @"recognizeHandwriting": @5,
      @"addTextAnnotation": @6,
      @"exportPDF": @7,
      @"importAnnotations": @8,
      @"undo": @9,
      @"redo": @10,
      @"setZoom": @11,
      @"setToolConfig": @12,
      @"clear": @13,
      @"lassoSelect": @14,
      @"lassoComplete": @15,
      @"addImage": @16
    }
  };
}

// WS-IOS-CMD-BRIDGE
// iOS 上没有 receiveCommand: 这一协议（那是 Android 的）。命令统一经下面自动生成的
// RCT_EXPORT_METHOD 转发到这里，再按 id 分发，保持单一实现。
- (void)handleCommand:(nonnull NSNumber *)reactTag commandID:(NSString *)commandID commandArgs:(NSArray *)commandArgs
{
  NSInteger cmd = [commandID integerValue];
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }

    switch (cmd) {
      case 1: // goToPage
        if (commandArgs.count > 0) {
          [view goToPage:[commandArgs[0] integerValue]];
        }
        break;
      case 2: // setDrawingTool
        if (commandArgs.count > 0) {
          [view setDrawingTool:commandArgs[0]];
        }
        break;
      case 3: // setDrawingColor
        if (commandArgs.count > 0) {
          [view setDrawingColor:commandArgs[0]];
        }
        break;
      case 4: // setDrawingWidth
        if (commandArgs.count > 0) {
          [view setDrawingWidth:[commandArgs[0] floatValue]];
        }
        break;
      case 5: // recognizeHandwriting（PDF中的手写识别，按单条笔迹ID触发）
        if (commandArgs.count > 0 && [view respondsToSelector:@selector(recognizeHandwriting:)]) {
          [view recognizeHandwriting:commandArgs[0]];
        }
        break;
      case 6: // addTextAnnotation
        if (commandArgs.count > 0) {
          [view addTextAnnotation:commandArgs[0]];
        }
        break;
      case 7: // exportAnnotations（协议形态）
        // 注意：commandArgs[0] 是 JS 序列化好的 **JSON 载荷**，不是文件路径。
        // 走 exportPDFToPath: 会把 JSON 当路径去写文件，writeToURL: 必然失败，
        // 于是一个 onExportComplete 都不发 —— 这正是「iOS PDF 点导出没反应」的根因。
        [view exportAnnotations:(commandArgs.count > 0 ? commandArgs[0] : nil)];
        break;
      case 8: // importAnnotations
        if (commandArgs.count > 0) {
          [view importAnnotations:commandArgs[0]];
        }
        break;
      case 9: // undo
        [view undo];
        break;
      case 10: // redo
        [view redo];
        break;
      case 11: // setZoom → 使用 setScale 实现
        if (commandArgs.count > 0) {
          CGFloat scale = [commandArgs[0] floatValue];
          [view setScale:scale focalPoint:CGPointMake(0, 0)];
        }
        break;
      case 12: // setToolConfig
        if (commandArgs.count > 0) {
          [view setToolConfig:commandArgs[0]];
        }
        break;
      case 13: // clear（按当前页面清除）
        [view clearCurrentPage];
        break;
      case 14: // lassoSelect
        if (commandArgs.count > 0) {
          [view lassoSelect:commandArgs[0]];
        }
        break;
      case 15: // lassoComplete
        if (commandArgs.count > 0) {
          [view lassoComplete:commandArgs[0]];
        }
        break;
      case 16: // addImage
        if (commandArgs.count > 0) {
          [view addImage:commandArgs[0]];
        }
        break;
      // 以下四条不是死代码，但也走不到这里：它们各自有独立的 RCT_EXPORT_METHOD
      // （deleteSelectedStrokes:strokeIdsJson: 等），JS 按**命令名**下发时命中的是那些方法。
      // 保留在 switch 里只是为了让「命令号 ↔ 实现」的映射表保持完整，任何按号分发的
      // 旧调用路径也不会掉进 default 静默失败。
      case 17: // deleteSelectedStrokes
        if (commandArgs.count > 0) {
          [view deleteSelectedStrokes:commandArgs[0]];
        }
        break;
      case 18: // duplicateSelectedStrokes
        if (commandArgs.count > 0) {
          CGFloat dx = commandArgs.count > 1 ? [commandArgs[1] floatValue] : 0;
          CGFloat dy = commandArgs.count > 2 ? [commandArgs[2] floatValue] : 0;
          [view duplicateSelectedStrokes:commandArgs[0] dx:dx dy:dy];
        }
        break;
      case 19: // moveSelectedStrokes
        if (commandArgs.count > 0) {
          CGFloat dx = commandArgs.count > 1 ? [commandArgs[1] floatValue] : 0;
          CGFloat dy = commandArgs.count > 2 ? [commandArgs[2] floatValue] : 0;
          [view moveSelectedStrokes:commandArgs[0] dx:dx dy:dy];
        }
        break;
      case 20: // clearStrokeSelection
        [view clearStrokeSelection];
        break;
      default:
        RCTLogWarn(@"[NativePDFViewManager] 未处理的命令号: %@", commandID);
        break;
    }
  }];
}

// 下面这批「名字型」命令是专门为**按命令名分发**补的。
//
// 起因（本轮探针取证）：RN 的 RCTComponentData.commandsForViewMangerClass 只扫描
// RCT_EXPORT_METHOD 生成 Commands 表，而 PDF 侧一直缺 setDrawingTool/setDrawingColor/
// setDrawingWidth/goToPage/addTextAnnotation/recognizeHandwriting/setZoom/setToolConfig
// 这些**名字**（它们只存在于 handleCommand 的 switch 与 constantsToExport 里，
// 后者被 RN 完全忽略）。JS 侧 useNativeToolbarBridge 是按名字下发的
// （别名表 PDF 段：setTool→setDrawingTool …），于是工具栏的选工具/选色/调粗细/
// 翻页这几条在 iOS 的 PDF 上全部静默无效 —— 命令表里根本没有这些方法名。
//
// 现在补成真实导出方法，参数个数严格对齐 JS 调用点（RN 会校验实参个数）。
RCT_EXPORT_METHOD(goToPage:(nonnull NSNumber *)reactTag page:(nonnull NSNumber *)page)
{
  [self handleCommand:reactTag commandID:@"1" commandArgs:@[ page ]];
}

RCT_EXPORT_METHOD(setDrawingTool:(nonnull NSNumber *)reactTag tool:(NSString *)tool)
{
  [self handleCommand:reactTag commandID:@"2" commandArgs:@[ tool ?: @"" ]];
}

RCT_EXPORT_METHOD(setDrawingColor:(nonnull NSNumber *)reactTag color:(NSString *)color)
{
  [self handleCommand:reactTag commandID:@"3" commandArgs:@[ color ?: @"" ]];
}

RCT_EXPORT_METHOD(setDrawingWidth:(nonnull NSNumber *)reactTag width:(nonnull NSNumber *)width)
{
  [self handleCommand:reactTag commandID:@"4" commandArgs:@[ width ]];
}

RCT_EXPORT_METHOD(recognizeHandwriting:(nonnull NSNumber *)reactTag strokeId:(NSString *)strokeId)
{
  [self handleCommand:reactTag commandID:@"5" commandArgs:@[ strokeId ?: @"" ]];
}

/**
 * JS 协议名是 addText，原生实现叫 addTextAnnotation。
 *
 * RN 的 dispatchViewManagerCommand 是按「导出方法名」在 moduleData.methodsByName
 * 里查表的（iOS 上 constantsToExport 里的 Commands 字典会被 RN 覆盖，完全不生效），
 * 因此只导出 addTextAnnotation 时，JS 发 addText 根本查不到，命令直接落空。
 * 这里以 addText 的名义把两个参数一起转发进去。
 */
RCT_EXPORT_METHOD(addText:(nonnull NSNumber *)reactTag arg0:(NSString *)text arg1:(NSString *)styleJson)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view addTextAnnotation:text textJson:styleJson];
  }];
}

RCT_EXPORT_METHOD(addTextAnnotation:(nonnull NSNumber *)reactTag textJson:(NSString *)textJson)
{
  [self handleCommand:reactTag commandID:@"6" commandArgs:@[ textJson ?: @"" ]];
}

RCT_EXPORT_METHOD(setZoom:(nonnull NSNumber *)reactTag scale:(nonnull NSNumber *)scale)
{
  [self handleCommand:reactTag commandID:@"11" commandArgs:@[ scale ]];
}

// 继续保留原有的 importAnnotations RCT_EXPORT_METHOD 以兼容旧调用路径
RCT_EXPORT_METHOD(importAnnotations:(nonnull NSNumber *)reactTag annotationsJson:(NSString *)annotationsJson)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view importAnnotations:annotationsJson];
  }];
}

// 命令号 ↔ 方法名的完整映射表（与 handleCommand 的 switch、Android getCommandsMap 对齐）。
// 目的：命令名与命令号两条路径都能命中；任何一条漏登记都会被
// scripts/check_native_command_reachability.mjs 立刻报出来。
static NSDictionary<NSString *, NSNumber *> *NativePDFCommandIds(void)
{
  static NSDictionary<NSString *, NSNumber *> *map;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    map = @{
      @"goToPage": @1,
      @"setDrawingTool": @2,
      @"setDrawingColor": @3,
      @"setDrawingWidth": @4,
      @"recognizeHandwriting": @5,
      @"addTextAnnotation": @6,
      @"exportPDF": @7,
      @"exportAnnotations": @7,
      @"importAnnotations": @8,
      @"undo": @9,
      @"redo": @10,
      @"setZoom": @11,
      @"setToolConfig": @12,
      @"clear": @13,
      @"lassoSelect": @14,
      @"lassoComplete": @15,
      @"addImage": @16,
      @"deleteSelectedStrokes": @17,
      @"duplicateSelectedStrokes": @18,
      @"moveSelectedStrokes": @19,
      @"clearStrokeSelection": @20,
      // addText 是 JS 协议名，原生侧对应 addTextAnnotation
      @"addText": @6,
      // setPage 是 JS 协议名，原生侧对应 goToPage
      @"setPage": @1,
    };
  });
  return map;
}

// 撤销（命令ID: 9）
RCT_EXPORT_METHOD(undo:(nonnull NSNumber *)reactTag)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view undo];
  }];
}

// 重做（命令ID: 10）
RCT_EXPORT_METHOD(redo:(nonnull NSNumber *)reactTag)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view redo];
  }];
}

// 清除（命令ID: 13）
RCT_EXPORT_METHOD(clear:(nonnull NSNumber *)reactTag clearType:(NSString *)clearType)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view clear:clearType];
  }];
}

// 套索选择（命令ID: 14）
RCT_EXPORT_METHOD(lassoSelect:(nonnull NSNumber *)reactTag selectionData:(NSString *)selectionData)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view lassoSelect:selectionData];
  }];
}

// 套索完成（命令ID: 15）
RCT_EXPORT_METHOD(lassoComplete:(nonnull NSNumber *)reactTag completionData:(NSString *)completionData)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view lassoComplete:completionData];
  }];
}

// 添加图片（命令ID: 16）
RCT_EXPORT_METHOD(addImage:(nonnull NSNumber *)reactTag arg0:(NSString *)imageUri arg1:(NSString *)metaJson)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view addImage:imageUri metaJson:metaJson];
  }];
}

// MARK: - 选中墨迹注释的操作（命令ID: 17-20）
//
// PDF 是「套索选中操作」这条回路里最后一个没收口的一端：方案文档
// docs/toolbar-feature-completion-plan.md 「F. 套索选中笔迹的操作」，
// 分页/无限画布早已补齐，PDF 只有本机高亮、没有操作通道。
// 与其它两个 ViewManager 保持一致：命令号接着已有的 16 往下排。

// 删除选中（命令ID: 17）
RCT_EXPORT_METHOD(deleteSelectedStrokes:(nonnull NSNumber *)reactTag strokeIdsJson:(NSString *)strokeIdsJson)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view deleteSelectedStrokes:strokeIdsJson];
  }];
}

// 复制选中（命令ID: 18）
RCT_EXPORT_METHOD(duplicateSelectedStrokes:(nonnull NSNumber *)reactTag
                  strokeIdsJson:(NSString *)strokeIdsJson
                  dx:(CGFloat)dx
                  dy:(CGFloat)dy)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view duplicateSelectedStrokes:strokeIdsJson dx:dx dy:dy];
  }];
}

// 平移选中（命令ID: 19）
RCT_EXPORT_METHOD(moveSelectedStrokes:(nonnull NSNumber *)reactTag
                  strokeIdsJson:(NSString *)strokeIdsJson
                  dx:(CGFloat)dx
                  dy:(CGFloat)dy)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view moveSelectedStrokes:strokeIdsJson dx:dx dy:dy];
  }];
}

// 清除选中态（命令ID: 20）
RCT_EXPORT_METHOD(clearStrokeSelection:(nonnull NSNumber *)reactTag)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    [view clearStrokeSelection];
  }];
}

// 下面是三条「协议名在 JS 侧存在、PDF 原生此前完全没有」的命令。
// 它们不是本轮套索工作的一部分，但既在 JS 协议表里登记着，就必须有真实命中路径，
// 否则就是又一组「按钮点下去什么都不会发生」的静默失效。缺能力时明确拒绝，
// 不假装成功（不做降级处理：要么真做，要么报错说清）。
RCT_EXPORT_METHOD(setInteractionMode:(nonnull NSNumber *)reactTag mode:(NSString *)mode)
{
  RCTLogWarn(@"[NativePDFViewManager] PDF 不支持交互模式切换（setInteractionMode: %@）", mode ?: @"");
}

RCT_EXPORT_METHOD(resetViewport:(nonnull NSNumber *)reactTag)
{
  [self.bridge.uiManager addUIBlock:^(__unused RCTUIManager *uiManager, NSDictionary<NSNumber *, UIView *> *viewRegistry) {
    NativePDFView *view = (NativePDFView *)viewRegistry[reactTag];
    if (!view || ![view isKindOfClass:[NativePDFView class]]) {
      RCTLogError(@"Cannot find NativePDFView with tag #%@", reactTag);
      return;
    }
    // PDF 没有「无限画布式视口」，重置视口就是回到第 1 页并恢复 1.0 缩放
    [view setScale:1.0 focalPoint:CGPointMake(0, 0)];
    [view goToPage:1];
  }];
}

RCT_EXPORT_METHOD(addPage:(nonnull NSNumber *)reactTag)
{
  RCTLogWarn(@"[NativePDFViewManager] PDF 页数由文档决定，不支持新增页面（addPage 被忽略）");
}


#pragma mark - 命令入口（自动生成，勿手改）
//
// 为什么必须逐个写成 RCT_EXPORT_METHOD：
// RN 的 RCTComponentData.commandsForViewMangerClass 是扫描 **RCT_EXPORT_METHOD** 来生成
// UIManager 的 Commands 表的（React/Views/RCTComponentData.m:396-421,526）。
// constantsToExport 里手写的 Commands 会被放进 Constants 并被忽略，
// 于是「命令表看起来齐全、实际只有导出的那几个方法可达」。
// JS 侧因此改为下发**命令名**（getCommandName），由 RN 用 methodsByName 命中这些方法。
RCT_EXPORT_METHOD(setToolConfig:(nonnull NSNumber *)reactTag arg0:(NSString *)arg0)
{
  [self handleCommand:reactTag commandID:@"12" commandArgs:[NSArray arrayWithObjects:arg0, nil]];
}

@end

