//
//  TextPrintModule.m
//  ZeroIsle_Notes
//
//  文本笔记系统打印（NA-DATA-11）。
//
//  为什么自建模块而不是引入 react-native-print：该库停更于 2023 年，
//  Android 侧固定 compileSdk/buildTools 31 且依赖旧坐标 com.facebook.react:react-native:+，
//  与本项目 compileSdk 35 / RN 0.75 不兼容。这里只做一件事——把已转义的 HTML
//  交给系统打印面板，实现约百行，两端同名同参，便于长期维护。
//
//  iOS 走 UIPrintInteractionController（AirPrint / 系统分享 / 打印到 PDF）；
//  真正的分页与纸张由系统决定，模块不生成文件、不申请额外权限。
//

#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

@interface TextPrintModule : NSObject <RCTBridgeModule>
@end

@implementation TextPrintModule

RCT_EXPORT_MODULE(TextPrint);

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

RCT_REMAP_METHOD(printHtml,
                 printHtml:(NSString *)html
                 jobName:(NSString *)jobName
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (html.length == 0) {
    reject(@"EMPTY_HTML", @"打印内容为空", nil);
    return;
  }

  NSString *resolvedJobName =
      [jobName stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (resolvedJobName.length == 0) {
    resolvedJobName = @"零屿笔记";
  }

  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *presenter = [self topViewController];
    if (!presenter || !presenter.view) {
      reject(@"NO_ROOT_VC", @"无法获取当前页面", nil);
      return;
    }

    UIPrintInteractionController *controller =
        [UIPrintInteractionController sharedPrintController];
    if (!controller || ![UIPrintInteractionController isPrintingAvailable]) {
      reject(@"PRINT_UNAVAILABLE", @"当前设备不支持系统打印", nil);
      return;
    }

    UIPrintInfo *printInfo = [UIPrintInfo printInfo];
    printInfo.outputType = UIPrintInfoOutputGeneral;
    printInfo.jobName = resolvedJobName;
    controller.printInfo = printInfo;
    controller.printFormatter =
        [[UIMarkupTextPrintFormatter alloc] initWithMarkupText:html];

    UIPrintInteractionCompletionHandler completion =
        ^(UIPrintInteractionController *printController, BOOL completed, NSError *error) {
          if (error) {
            reject(@"PRINT_FAILED", error.localizedDescription ?: @"系统打印失败", error);
            return;
          }
          // completed = NO 表示用户在系统面板取消，属于正常路径，不作为异常。
          resolve(@(completed));
        };

    CGRect sourceRect = presenter.view.bounds;
    sourceRect.origin.x = CGRectGetMidX(presenter.view.bounds);
    sourceRect.origin.y = CGRectGetMidY(presenter.view.bounds);
    sourceRect.size = CGSizeMake(1, 1);

    BOOL presented = NO;
    @try {
      if (presenter.traitCollection.userInterfaceIdiom == UIUserInterfaceIdiomPad) {
        presented = [controller presentFromRect:sourceRect
                                        inView:presenter.view
                                      animated:YES
                             completionHandler:completion];
      } else {
        presented = [controller presentAnimated:YES completionHandler:completion];
      }
    } @catch (NSException *exception) {
      reject(@"PRINT_FAILED", exception.reason ?: @"系统打印面板打开失败", nil);
      return;
    }
    if (!presented) {
      reject(@"PRINT_BUSY", @"系统打印面板正忙，请稍后重试", nil);
    }
  });
}

#pragma mark - 私有方法

/// 取当前最上层页面：长按菜单关闭动画期间可能仍有 Modal 在呈现，直接拿 rootVC 会呈现失败。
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

@end
