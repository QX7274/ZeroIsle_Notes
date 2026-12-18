//
//  FolderImportModule.m
//  ZeroIsle_Notes
//
//  选择文件夹并递归列出 Markdown/TXT（NA-DATA-12），与 Android 的
//  FolderImportModule.java 同名同参。
//
//  react-native-document-picker 的 pickDirectory 在 iOS 直接 reject，
//  因此这里用 UIDocumentPickerViewController 的 UTTypeFolder 选目录，
//  在安全作用域授权内递归枚举，把文本文件复制到应用 Documents 目录后
//  返回本地路径，JS 侧即可与普通多选导入共用同一套 RNFS 读取流程。
//
//  限制：最多 300 个文件、单个 10MB、隐藏文件跳过；复制完成后立即释放
//  安全作用域授权，不长期持有外部目录访问权限。
//

#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

@interface FolderImportModule : NSObject <RCTBridgeModule, UIDocumentPickerDelegate>
@property(nonatomic, copy) RCTPromiseResolveBlock pendingResolve;
@property(nonatomic, copy) RCTPromiseRejectBlock pendingReject;
@property(nonatomic, strong) UIDocumentPickerViewController *picker;
@end

@implementation FolderImportModule

RCT_EXPORT_MODULE(FolderImport);

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

RCT_REMAP_METHOD(pickFolder,
                 pickFolder:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject)
{
  if (self.pendingResolve) {
    reject(@"BUSY", @"已有一个文件夹选择请求正在进行", nil);
    return;
  }

  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *presenter = [self topViewController];
    if (!presenter || !presenter.view) {
      reject(@"NO_ACTIVITY", @"无法获取当前页面", nil);
      return;
    }
    UIDocumentPickerViewController *picker =
        [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:@[ UTTypeFolder ]
                                                                    asCopy:NO];
    picker.delegate = self;
    picker.allowsMultipleSelection = NO;
    self.picker = picker;
    self.pendingResolve = resolve;
    self.pendingReject = reject;
    [presenter presentViewController:picker animated:YES completion:nil];
  });
}

- (void)documentPicker:(UIDocumentPickerViewController *)controller
    didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls
{
  self.picker = nil;
  if (urls.count == 0) {
    [self finishWithError:@"NO_FOLDER" message:@"未选择文件夹"];
    return;
  }
  NSURL *folderURL = urls.firstObject;
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    [self copyFolder:folderURL];
  });
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller
{
  self.picker = nil;
  [self finishWithError:@"CANCELED" message:@"用户取消了文件夹选择"];
}

- (void)copyFolder:(NSURL *)folderURL
{
  static const NSUInteger maxFiles = 300;
  static const unsigned long long maxFileBytes = 10ULL * 1024 * 1024;

  NSFileManager *fileManager = [NSFileManager defaultManager];
  NSString *documents = NSSearchPathForDirectoriesInDomains(
      NSDocumentDirectory, NSUserDomainMask, YES).firstObject;
  NSString *outputRoot = [documents
      stringByAppendingPathComponent:[NSString stringWithFormat:@"folder-import/%lld",
                                     (long long)([[NSDate date] timeIntervalSince1970] * 1000)]];
  NSError *directoryError = nil;
  [fileManager createDirectoryAtPath:outputRoot
         withIntermediateDirectories:YES
                          attributes:nil
                               error:&directoryError];
  if (directoryError) {
    [self finishWithError:@"CACHE_UNAVAILABLE"
                  message:@"无法创建导入目录"];
    return;
  }

  BOOL scoped = [folderURL startAccessingSecurityScopedResource];
  NSMutableArray<NSDictionary *> *files = [NSMutableArray array];
  NSUInteger skipped = 0;
  @try {
    NSArray<NSURLResourceKey> *keys =
        @[ NSURLIsDirectoryKey, NSURLFileSizeKey, NSURLNameKey ];
    NSDirectoryEnumerator *enumerator =
        [fileManager enumeratorAtURL:folderURL
         includingPropertiesForKeys:keys
                            options:NSDirectoryEnumerationSkipsHiddenFiles
                        errorHandler:^BOOL(NSURL *url, NSError *error) {
                          return YES;
                        }];

    for (NSURL *fileURL in enumerator) {
      if (files.count + skipped >= maxFiles) {
        skipped += 1;
        break;
      }
      NSNumber *isDirectory = nil;
      [fileURL getResourceValue:&isDirectory forKey:NSURLIsDirectoryKey error:nil];
      if (isDirectory.boolValue) {
        continue;
      }
      NSString *extension = fileURL.pathExtension.lowercaseString;
      if (!([extension isEqualToString:@"md"] ||
            [extension isEqualToString:@"markdown"] ||
            [extension isEqualToString:@"txt"])) {
        continue;
      }
      NSNumber *size = nil;
      [fileURL getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
      if (size.unsignedLongLongValue > maxFileBytes) {
        skipped += 1;
        continue;
      }

      NSString *path = fileURL.path;
      NSString *folderPath = folderURL.path;
      NSString *relativePath =
          [path hasPrefix:folderPath] ? [path substringFromIndex:folderPath.length] : path;
      while ([relativePath hasPrefix:@"/"]) {
        relativePath = [relativePath substringFromIndex:1];
      }
      if (relativePath.length == 0) {
        skipped += 1;
        continue;
      }
      NSString *destination = [outputRoot stringByAppendingPathComponent:relativePath];
      NSString *parent = [destination stringByDeletingLastPathComponent];
      [fileManager createDirectoryAtPath:parent
             withIntermediateDirectories:YES
                              attributes:nil
                                   error:nil];
      NSError *copyError = nil;
      if (![fileManager copyItemAtURL:fileURL
                               toURL:[NSURL fileURLWithPath:destination]
                               error:&copyError]) {
        skipped += 1;
        continue;
      }
      [files addObject:@{
        @"uri" : destination,
        @"name" : fileURL.lastPathComponent ?: relativePath.lastPathComponent,
        @"size" : size ?: @0,
        @"relativePath" : relativePath,
      }];
    }
  } @finally {
    if (scoped) {
      [folderURL stopAccessingSecurityScopedResource];
    }
  }

  NSString *folderName = folderURL.lastPathComponent.length > 0
                             ? folderURL.lastPathComponent
                             : @"文件夹";
  if (self.pendingResolve) {
    RCTPromiseResolveBlock resolve = self.pendingResolve;
    self.pendingResolve = nil;
    self.pendingReject = nil;
    resolve(@{
      @"folderName" : folderName,
      @"files" : files,
      @"skipped" : @(skipped),
    });
  }
}

- (void)finishWithError:(NSString *)code message:(NSString *)message
{
  if (self.pendingReject) {
    RCTPromiseRejectBlock reject = self.pendingReject;
    self.pendingResolve = nil;
    self.pendingReject = nil;
    reject(code, message, nil);
  }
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

@end
