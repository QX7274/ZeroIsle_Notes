//
//  NotePDFExportModule.m
//  ZeroIsle_Notes
//
//  视图图片转 PDF（NA-PAGED-07 / NA-CANVAS-05），与 Android 的
//  NotePDFExportModule.java 同名同参。
//
//  JS 只能拿到 react-native-view-shot 的 PNG 截图，项目里没有能生成 PDF
//  的依赖；系统打印模块 TextPrint 走 UIPrintInteractionController，不会
//  落文件。这里用 UIGraphicsPDFRenderer 把一张或多张图片按 A4（595×842pt）
//  等比居中写入 PDF，文件放 NSTemporaryDirectory()/pdf-export/ 下，再由 JS
//  交给系统分享面板。
//
//  渲染在全局队列执行，不阻塞主线程；图片全部解码失败时明确 reject，
//  不能返回空 PDF。
//

#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

@interface NotePDFExportModule : NSObject <RCTBridgeModule>
@end

@implementation NotePDFExportModule

RCT_EXPORT_MODULE(NotePDFExport);

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

RCT_REMAP_METHOD(createPdfFromImages,
                 createPdfFromImages:(NSArray *)imagePaths
                 fileName:(NSString *)fileName
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (![imagePaths isKindOfClass:[NSArray class]] || imagePaths.count == 0) {
    reject(@"EMPTY_IMAGES", @"没有可写入 PDF 的图片", nil);
    return;
  }

  NSArray *paths = [imagePaths copy];
  NSString *safeName = [self sanitizedFileName:fileName];

  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSMutableArray<UIImage *> *images = [NSMutableArray array];
    for (id rawPath in paths) {
      if (![rawPath isKindOfClass:[NSString class]]) {
        continue;
      }
      UIImage *image = [self imageFromPath:(NSString *)rawPath];
      if (image) {
        [images addObject:image];
      }
    }
    if (images.count == 0) {
      reject(@"IMAGE_DECODE_FAILED", @"没有可读取的图片，未生成 PDF", nil);
      return;
    }

    NSString *directory =
        [NSTemporaryDirectory() stringByAppendingPathComponent:@"pdf-export"];
    NSError *directoryError = nil;
    [[NSFileManager defaultManager] createDirectoryAtPath:directory
                              withIntermediateDirectories:YES
                                               attributes:nil
                                                    error:&directoryError];
    if (directoryError) {
      reject(@"CACHE_UNAVAILABLE", @"无法创建 PDF 临时目录", directoryError);
      return;
    }

    NSString *outputPath = [directory stringByAppendingPathComponent:safeName];
    NSURL *outputURL = [NSURL fileURLWithPath:outputPath];

    CGRect pageBounds = CGRectMake(0, 0, 595, 842); // A4 @72dpi，与 Android 一致
    UIGraphicsPDFRenderer *renderer =
        [[UIGraphicsPDFRenderer alloc] initWithBounds:pageBounds
                                               format:[[UIGraphicsPDFRendererFormat alloc] init]];

    NSError *writeError = nil;
    BOOL written = [renderer writePDFToURL:outputURL
                              withActions:^(UIGraphicsPDFRendererContext *context) {
                                for (UIImage *image in images) {
                                  [context beginPage];
                                  [[UIColor whiteColor] setFill];
                                  UIRectFill(pageBounds);
                                  [self drawImageCentered:image inBounds:pageBounds];
                                }
                              }
                                    error:&writeError];
    if (!written || writeError) {
      reject(@"PDF_EXPORT_FAILED", @"PDF 生成失败，请稍后重试", writeError);
      return;
    }
    resolve(outputPath);
  });
}

- (void)drawImageCentered:(UIImage *)image inBounds:(CGRect)bounds
{
  CGFloat margin = 28;
  CGSize available =
      CGSizeMake(bounds.size.width - margin * 2, bounds.size.height - margin * 2);
  if (image.size.width <= 0 || image.size.height <= 0) {
    return;
  }
  CGFloat scale = MIN(available.width / image.size.width,
                      available.height / image.size.height);
  CGSize drawSize =
      CGSizeMake(image.size.width * scale, image.size.height * scale);
  CGRect drawRect = CGRectMake((bounds.size.width - drawSize.width) / 2,
                               (bounds.size.height - drawSize.height) / 2,
                               drawSize.width, drawSize.height);
  [image drawInRect:drawRect];
}

- (UIImage *)imageFromPath:(NSString *)rawPath
{
  NSString *path = [rawPath stringByTrimmingCharactersInSet:
                                 [NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (path.length == 0) {
    return nil;
  }
  if ([path hasPrefix:@"file://"]) {
    path = [path substringFromIndex:@"file://".length];
  }
  UIImage *image = [UIImage imageWithContentsOfFile:path];
  if (!image) {
    image = [UIImage imageWithContentsOfFile:[path stringByRemovingPercentEncoding]];
  }
  return image;
}

/** 与 JS 的 buildSharePdfFileName 保持同一规则，兜底防止空名/路径字符。 */
- (NSString *)sanitizedFileName:(NSString *)fileName
{
  NSMutableString *safe = [NSMutableString string];
  NSString *trimmed = fileName ?: @"";
  NSCharacterSet *illegal =
      [NSCharacterSet characterSetWithCharactersInString:@"\\/:*?\"<>|"];
  for (NSUInteger i = 0; i < trimmed.length; i++) {
    unichar c = [trimmed characterAtIndex:i];
    if ([illegal characterIsMember:c]) {
      [safe appendString:@"_"];
    } else {
      [safe appendFormat:@"%C", c];
    }
  }
  NSString *result = [safe stringByTrimmingCharactersInSet:
                               [NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (result.length == 0) {
    result = @"note";
  }
  if (![result.lowercaseString hasSuffix:@".pdf"]) {
    result = [result stringByAppendingString:@".pdf"];
  }
  return result;
}

@end
