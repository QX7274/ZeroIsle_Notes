/**
 * 截图/剪贴板内容保护（NA-EXT-07）。
 *
 * iOS 没有公开 API 能阻止系统截屏或录屏，这里如实返回 `mode: detect`：
 * - 监听截屏通知，通过事件让 JS 提示用户；
 * - 监听屏幕录制状态变化，供 JS 展示提醒；
 * - 剪贴板保护按设置清空系统剪贴板。
 *
 * 应用切到后台时隐藏内容预览由 JS 层的隐私遮罩完成，本模块不重复实现。
 */
#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <UIKit/UIKit.h>

@interface ScreenSecurity : RCTEventEmitter <RCTBridgeModule>
@end

@implementation ScreenSecurity {
  BOOL _hasListeners;
  BOOL _observing;
}

RCT_EXPORT_MODULE(ScreenSecurity)

+ (BOOL)requiresMainQueueSetup
{
  return YES;
}

- (NSArray<NSString *> *)supportedEvents
{
  return @[ @"ScreenSecurityScreenshot", @"ScreenSecurityCaptureChanged" ];
}

- (void)startObserving
{
  _hasListeners = YES;
  [self registerObservers];
}

- (void)stopObserving
{
  _hasListeners = NO;
  [self unregisterObservers];
}

- (void)registerObservers
{
  if (_observing) {
    return;
  }
  _observing = YES;
  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
  [center addObserver:self
             selector:@selector(handleScreenshot)
                 name:UIApplicationUserDidTakeScreenshotNotification
               object:nil];
  if (@available(iOS 11.0, *)) {
    [center addObserver:self
               selector:@selector(handleCaptureChanged)
                   name:UIScreenCapturedDidChangeNotification
                 object:nil];
  }
}

- (void)unregisterObservers
{
  if (!_observing) {
    return;
  }
  _observing = NO;
  [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (BOOL)isScreenCaptured
{
  if (@available(iOS 11.0, *)) {
    return UIScreen.mainScreen.isCaptured;
  }
  return NO;
}

- (void)handleScreenshot
{
  if (!_hasListeners) {
    return;
  }
  [self sendEventWithName:@"ScreenSecurityScreenshot"
                     body:@{@"at" : @([[NSDate date] timeIntervalSince1970] * 1000)}];
}

- (void)handleCaptureChanged
{
  if (!_hasListeners) {
    return;
  }
  [self sendEventWithName:@"ScreenSecurityCaptureChanged"
                     body:@{@"captured" : @([self isScreenCaptured])}];
}

- (void)dealloc
{
  [self unregisterObservers];
}

RCT_REMAP_METHOD(setScreenshotProtection,
                 setScreenshotProtection:(BOOL)enabled
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  @try {
    [[NSUserDefaults standardUserDefaults]
        setBool:enabled
         forKey:@"zeroisle_screenshot_protection"];
    if (enabled) {
      [self registerObservers];
    }
    resolve(@{
      @"applied" : @NO,
      @"mode" : @"detect",
      @"reason" : enabled ? @"iOS 无法阻止系统截屏，已开启截屏检测与后台内容隐藏" : @""
    });
  } @catch (NSException *exception) {
    reject(@"E_SCREEN_SECURITY", @"切换截屏检测失败", nil);
  }
}

RCT_REMAP_METHOD(clearClipboard,
                 clearClipboardWithResolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    @try {
      UIPasteboard *pasteboard = [UIPasteboard generalPasteboard];
      pasteboard.string = @"";
      resolve(@YES);
    } @catch (NSException *exception) {
      reject(@"E_CLEAR_CLIPBOARD", @"清空剪贴板失败", nil);
    }
  });
}

- (void)invalidate
{
  [self unregisterObservers];
  [super invalidate];
}

@end
