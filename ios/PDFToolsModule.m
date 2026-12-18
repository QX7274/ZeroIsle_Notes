//
//  PDFToolsModule.m
//  ZeroIsle_Notes
//
//  PDF 目录、页面缩略图、正文提取与文件操作（NA-FILE-04 / NA-FILE-11 / NA-SEARCH-12）。
//  与 Android 的 nativepdf/PDFToolsModule.java 同名同参。
//
//  为什么单独成模块而不是塞进 NativePDFView：
//  1. 目录/缩略图/正文/打印只需要文件 URI，不依赖某个已挂载的视图；分享页、
//     文件历史等没有 NativePDFView 的场景也能复用。
//  2. 现有 NativePDFView.m 已超过 4000 行，再并入读取逻辑会继续放大耦合。
//  3. 两端方法同名同参（getOutline/getThumbnails/extractText/printPdf/savePdfAs），
//     Android 的目录明确返回 supported=false（PdfRenderer 不提供 outline 解析），
//     JS 可显示平台限制而不是伪装成「无目录」。
//
//  只读：缩略图以 JPEG base64 返回，不落临时文件；正文直接读 PDF 文本层。
//  Android 没有文本层 API，那边用 ML Kit OCR，因此两侧结果精度不同。
//

#import <React/RCTBridgeModule.h>
#import <PDFKit/PDFKit.h>
#import <UIKit/UIKit.h>

@interface PDFToolsModule : NSObject <RCTBridgeModule, UIDocumentPickerDelegate>
@property(nonatomic, copy) RCTPromiseResolveBlock pendingSaveResolve;
@property(nonatomic, copy) RCTPromiseRejectBlock pendingSaveReject;
@property(nonatomic, strong) UIDocumentPickerViewController *savePicker;
@property(nonatomic, assign) BOOL printPending;
@end

@implementation PDFToolsModule

RCT_EXPORT_MODULE(PDFTools);

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

/// 目录树。返回 {supported: YES, items: [{title, page, children}]}，page 为 1 基。
/// 没有 outline 时 items 为空数组，仍算 supported，UI 显示「该 PDF 没有目录」。
RCT_REMAP_METHOD(getOutline,
                 getOutline:(NSString *)uri
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  PDFDocument *document = [self documentFromURI:uri];
  if (!document) {
    reject(@"PDF_OPEN_FAILED", @"无法打开 PDF 文件（可能已损坏或受密码保护）", nil);
    return;
  }

  NSInteger total = 0;
  NSArray *items = [self itemsFromOutline:document.outlineRoot
                                document:document
                                   depth:0
                                   total:&total];
  resolve(@{@"supported": @YES, @"items": items ?: @[]});
}

/// 页面缩略图。startPage 为 1 基；pageCount 最多 50，targetWidth 收敛到 80..480。
/// 返回 [{page, data, mime, width, height}]，data 为无换行 base64。
RCT_REMAP_METHOD(getThumbnails,
                 getThumbnails:(NSString *)uri
                 startPage:(NSInteger)startPage
                 pageCount:(NSInteger)pageCount
                 targetWidth:(NSInteger)targetWidth
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  PDFDocument *document = [self documentFromURI:uri];
  if (!document) {
    reject(@"PDF_OPEN_FAILED", @"无法打开 PDF 文件（可能已损坏或受密码保护）", nil);
    return;
  }

  NSInteger totalPages = document.pageCount;
  if (totalPages <= 0) {
    reject(@"PDF_EMPTY", @"PDF 没有可显示的页面", nil);
    return;
  }

  NSInteger startIndex = MAX(0, startPage - 1);
  if (startIndex >= totalPages) {
    resolve(@[]);
    return;
  }
  NSInteger limit = MIN(MAX(1, pageCount), 50);
  NSInteger endIndex = MIN(totalPages, startIndex + limit);
  NSInteger width = MIN(MAX(80, targetWidth), 480);

  NSMutableArray *items = [NSMutableArray array];
  for (NSInteger index = startIndex; index < endIndex; index++) {
    PDFPage *page = [document pageAtIndex:index];
    if (!page) {
      continue;
    }
    CGRect bounds = [page boundsForBox:kPDFDisplayBoxCropBox];
    if (bounds.size.width <= 0 || bounds.size.height <= 0) {
      continue;
    }
    CGFloat height = round(width * (bounds.size.height / bounds.size.width));
    CGSize size = CGSizeMake(width, MAX(1, height));
    UIImage *thumbnail = [page thumbnailOfSize:size forBox:kPDFDisplayBoxCropBox];
    if (!thumbnail) {
      continue;
    }
    NSData *jpeg = UIImageJPEGRepresentation(thumbnail, 0.8);
    if (!jpeg) {
      continue;
    }
    [items addObject:@{
      @"page": @(index + 1),
      @"data": [jpeg base64EncodedStringWithOptions:0],
      @"mime": @"image/jpeg",
      @"width": @(size.width),
      @"height": @(size.height),
    }];
  }
  resolve(items);
}

/// 逐页提取 PDF 文本层。返回 [{page, text}]（page 为 1 基）。
/// 扫描件没有文本层时每页 text 为空字符串；JS 侧统一裁剪/索引。
RCT_REMAP_METHOD(extractText,
                 extractText:(NSString *)uri
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  PDFDocument *document = [self documentFromURI:uri];
  if (!document) {
    reject(@"PDF_OPEN_FAILED", @"无法打开 PDF 文件（可能已损坏或受密码保护）", nil);
    return;
  }

  NSMutableArray *pages = [NSMutableArray array];
  for (NSUInteger index = 0; index < document.pageCount; index++) {
    PDFPage *page = [document pageAtIndex:index];
    NSString *text = page.string;
    [pages addObject:@{
      @"page": @(index + 1),
      @"text": text.length > 0 ? text : @"",
    }];
  }
  resolve(pages);
}

/// 打开系统打印面板。打印的是原 PDF 文件，不重新栅格化。
/// 用户在面板取消时 resolve {completed: NO}，不是错误。
RCT_REMAP_METHOD(printPdf,
                 printPdf:(NSString *)uri
                 jobName:(NSString *)jobName
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [self fileURLFromURI:uri];
  if (!url) {
    reject(@"PDF_OPEN_FAILED", @"无法读取 PDF 文件", nil);
    return;
  }
  if (self.printPending) {
    reject(@"BUSY", @"已有一个打印请求正在进行", nil);
    return;
  }
  if (![UIPrintInteractionController canPrintURL:url]) {
    reject(@"PRINT_UNAVAILABLE", @"当前设备不支持打印该 PDF", nil);
    return;
  }

  self.printPending = YES;
  dispatch_async(dispatch_get_main_queue(), ^{
    UIPrintInteractionController *controller =
        [UIPrintInteractionController sharedPrintController];
    UIPrintInfo *info = [UIPrintInfo printInfo];
    info.jobName = jobName.length > 0 ? jobName : @"ZeroIsle 笔记";
    info.outputType = UIPrintInfoOutputGeneral;
    controller.printInfo = info;
    controller.printingItem = url;

    [controller presentAnimated:YES
             completionHandler:^(UIPrintInteractionController *printController,
                                 BOOL completed,
                                 NSError *error) {
      self.printPending = NO;
      if (error) {
        reject(@"PRINT_FAILED", error.localizedDescription ?: @"打印失败", error);
        return;
      }
      resolve(@{@"completed": @(completed)});
    }];
  });
}

/// 另存为：系统导出选择器把 PDF 复制到用户选择的位置。
/// 用户取消 reject code=CANCELED，JS 侧重载静默忽略。
RCT_REMAP_METHOD(savePdfAs,
                 savePdfAs:(NSString *)uri
                 fileName:(NSString *)fileName
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [self fileURLFromURI:uri];
  if (!url) {
    reject(@"PDF_OPEN_FAILED", @"无法读取 PDF 文件", nil);
    return;
  }
  if (self.pendingSaveResolve) {
    reject(@"BUSY", @"已有一个另存为请求正在进行", nil);
    return;
  }

  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *presenter = [self topViewController];
    if (!presenter || !presenter.view) {
      reject(@"NO_ACTIVITY", @"无法获取当前页面", nil);
      return;
    }
    UIDocumentPickerViewController *picker =
        [[UIDocumentPickerViewController alloc] initForExportingURLs:@[ url ]
                                                              asCopy:YES];
    picker.delegate = self;
    self.savePicker = picker;
    self.pendingSaveResolve = resolve;
    self.pendingSaveReject = reject;
    [presenter presentViewController:picker animated:YES completion:nil];
  });
}

#pragma mark - UIDocumentPickerDelegate

- (void)documentPicker:(UIDocumentPickerViewController *)controller
    didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls
{
  self.savePicker = nil;
  NSURL *savedURL = urls.firstObject;
  RCTPromiseResolveBlock resolve = self.pendingSaveResolve;
  self.pendingSaveResolve = nil;
  self.pendingSaveReject = nil;
  if (!resolve) {
    return;
  }
  if (!savedURL) {
    resolve(@{@"canceled": @YES});
    return;
  }
  resolve(@{
    @"uri": savedURL.path ?: savedURL.absoluteString ?: @"",
    @"canceled": @NO,
  });
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller
{
  self.savePicker = nil;
  RCTPromiseRejectBlock reject = self.pendingSaveReject;
  self.pendingSaveResolve = nil;
  self.pendingSaveReject = nil;
  if (reject) {
    reject(@"CANCELED", @"用户取消了另存为", nil);
  }
}

#pragma mark - 私有方法

- (nullable PDFDocument *)documentFromURI:(NSString *)uri
{
  NSURL *url = [self fileURLFromURI:uri];
  if (!url) {
    return nil;
  }
  return [[PDFDocument alloc] initWithURL:url];
}

- (nullable NSURL *)fileURLFromURI:(NSString *)uri
{
  if (uri.length == 0) {
    return nil;
  }
  NSURL *url = [uri hasPrefix:@"file://"]
      ? [NSURL URLWithString:uri]
      : [NSURL fileURLWithPath:uri];
  if (!url || ![[NSFileManager defaultManager] fileExistsAtPath:url.path]) {
    return nil;
  }
  return url;
}

- (UIViewController *)topViewController
{
  UIWindow *keyWindow = nil;
  if (@available(iOS 13.0, *)) {
    for (UIWindowScene *scene in [UIApplication sharedApplication].connectedScenes) {
      if (scene.activationState != UISceneActivationStateForegroundActive) {
        continue;
      }
      for (UIWindow *window in scene.windows) {
        if (window.isKeyWindow) {
          keyWindow = window;
          break;
        }
      }
      if (keyWindow) {
        break;
      }
    }
  } else {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    keyWindow = [UIApplication sharedApplication].keyWindow;
#pragma clang diagnostic pop
  }

  UIViewController *controller = keyWindow.rootViewController;
  while (controller.presentedViewController &&
         !controller.presentedViewController.isBeingDismissed) {
    controller = controller.presentedViewController;
  }
  return controller;
}

- (NSArray<NSDictionary *> *)itemsFromOutline:(PDFOutline *)parent
                                     document:(PDFDocument *)document
                                        depth:(NSInteger)depth
                                        total:(NSInteger *)total
{
  if (!parent || depth > 4 || *total >= 200) {
    return @[];
  }
  NSMutableArray *items = [NSMutableArray array];
  NSUInteger childCount = parent.numberOfChildren;
  for (NSUInteger childIndex = 0; childIndex < childCount; childIndex++) {
    PDFOutline *child = [parent childAtIndex:childIndex];
    if (*total >= 200) {
      break;
    }
    if (![child isKindOfClass:[PDFOutline class]]) {
      continue;
    }
    *total += 1;
    NSString *title = child.label.length > 0 ? child.label : @"未命名章节";
    NSMutableDictionary *item = [NSMutableDictionary dictionary];
    item[@"title"] = title;
    item[@"page"] = @([self pageNumberForOutline:child document:document]);
    NSArray *children = [self itemsFromOutline:child
                                     document:document
                                        depth:depth + 1
                                        total:total];
    if (children.count > 0) {
      item[@"children"] = children;
    }
    [items addObject:item];
  }
  return items;
}

/// PDFOutline.destination 可能为空，真实链接常常放在 PDFActionGoTo 里。
- (NSInteger)pageNumberForOutline:(PDFOutline *)outline document:(PDFDocument *)document
{
  PDFDestination *destination = outline.destination;
  if (!destination && [outline.action isKindOfClass:[PDFActionGoTo class]]) {
    destination = ((PDFActionGoTo *)outline.action).destination;
  }
  PDFPage *page = destination.page;
  if (!page) {
    return 0;
  }
  NSUInteger index = [document indexForPage:page];
  return index == NSNotFound ? 0 : (NSInteger)index + 1;
}

@end
