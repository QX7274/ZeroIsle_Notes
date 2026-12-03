//
//  NativePDFView.m
//  ZeroIsle_Notes
//
//  原生 PDF 视图实现
//  核心功能：瓦片化渲染、手写注释、压感支持
//

#import "NativePDFView.h"
#import "../InkKit/InkCore.h"
#import <mach/mach.h>
#import <Vision/Vision.h>

@interface NativePDFView () <PDFViewDelegate, UIGestureRecognizerDelegate, UITextViewDelegate>

@property (nonatomic, strong) PDFView *pdfView;
@property (nonatomic, strong) PDFDocument *pdfDocument;
// 当前已加载的 PDF 绝对路径。用途：避免同一条路径被重复加载 ——
// 注释是**内存里的未保存状态**，重新 init 一份 PDFDocument 会把用户刚画的笔迹
// 全丢掉。JSX 里 source={{path, uri}} 是内联对象，父组件每渲染一次就会下发一次
// 同名属性（工具栏改颜色/改工具/翻页都会触发重渲染），没有这道守卫就会出现
// 「画几笔 → 点一下颜色 → 笔迹全没了」。
@property (nonatomic, copy) NSString *loadedPDFPath;
@property (nonatomic, strong) NSMutableArray<PDFAnnotation *> *inkAnnotations;
@property (nonatomic, strong) UIBezierPath *currentStrokePath;
@property (nonatomic, strong) CAShapeLayer *currentStrokeLayer;
@property (nonatomic, strong) UIColor *currentStrokeColor;
@property (nonatomic, assign) CGFloat currentStrokeWidth;
@property (nonatomic, strong) NSMutableArray<NSNumber *> *currentStrokeWidths;
// 手写面板的透明度（setToolConfig 的 opacity）：PDF 墨迹没有逐点笔锋，
// 但颜色 alpha 是最接近且 iOS PDFKit 支持的表达方式。
@property (nonatomic, assign) CGFloat currentStrokeOpacity;
@property (nonatomic, strong) NSMutableArray *currentStrokePoints;
@property (nonatomic, assign) CGPoint lastStrokePoint;
@property (nonatomic, assign) CGFloat lastStrokeIntensity;
@property (nonatomic, assign) CGFloat activeStrokeWidth;

// 橡皮擦
@property (nonatomic, strong) PDFPage *currentEraserPage;
@property (nonatomic, strong) NSMutableSet *annotationsToRemove;

// 文本输入
@property (nonatomic, strong) UITextView *textInputView;
@property (nonatomic, strong) PDFPage *textInputPage;
@property (nonatomic, assign) CGPoint textInputPoint;

// 套索选择
@property (nonatomic, strong) UIBezierPath *lassoPath;
@property (nonatomic, strong) CAShapeLayer *lassoLayer;
@property (nonatomic, strong) NSMutableArray *selectedAnnotations;
@property (nonatomic, strong) PDFPage *lassoPage;

// 撤销/重做
// 存的是 inkAnnotations 的整份快照（NSArray<PDFAnnotation *>），因此任何一次
// 改动墨迹集合的操作（落笔/橡皮擦/文本/图片/批量删除/复制/平移/清除）只要推一张
// 快照就能被一次撤销整批还原——这正是「点一次删除、点一次撤销」应有的语义。
@property (nonatomic, strong) NSMutableArray *undoStack;
@property (nonatomic, strong) NSMutableArray *redoStack;

// 选中墨迹注释的操作（删除/复制/平移/清除选中）
- (NSArray<PDFAnnotation *> *)annotationsMatchingIds:(NSArray<NSString *> *)strokeIds;
- (NSArray *)decodeStrokeIdsJson:(NSString *)strokeIdsJson;
- (NSString *)strokeIdentifierForAnnotation:(PDFAnnotation *)annotation;
- (void)applyDelta:(CGPoint)delta toAnnotation:(PDFAnnotation *)annotation;
- (void)emitStrokesSelected;

// 形状工具
@property (nonatomic, assign) CGPoint shapeStartPoint;
@property (nonatomic, strong) CAShapeLayer *shapePreviewLayer;
@property (nonatomic, strong) NSString *currentShape;
@property (nonatomic, assign) BOOL shapeFillEnabled;

// 激光笔
@property (nonatomic, strong) CAShapeLayer *laserLayer;
@property (nonatomic, strong) NSTimer *laserFadeTimer;

// 工具配置
// 注意：这个属性必须叫 toolConfigDictionary，不能叫 toolConfig。
// 类里已有 -setToolConfig:(NSString *)（RN 命令入口，收 JSON 字符串），
// 若属性同名会生成一个类型不兼容的 setter，编译器会报
// "type of property 'toolConfig' does not match type of accessor 'setToolConfig:'"。
@property (nonatomic, strong) NSDictionary *toolConfigDictionary;

// 工具栏覆盖层：标尺 / 网格（由 setToolConfig 的 showRuler/showGrid 驱动）。
// 挂在 PDFView 之上、与它同尺寸，因此只需要跟着 pdfView 的 scaleFactor 和
// 滚动偏移重画内容即可，覆盖层不会与页面错位。
@property (nonatomic, strong) UIView *overlayView;
// 自绘图层，CALayer 不参与布局，缩放/滚动时只改它的 contents 与 transform
@property (nonatomic, strong) CALayer *overlayLayer;
// 屏幕外重绘合并：滚动会每帧发通知，逐个重建位图会明显掉帧
@property (nonatomic, assign) BOOL overlayRedrawScheduled;
@property (nonatomic, assign) BOOL isObservingPDFScroll;
// 当前被监听的滚动容器。PDFKit 换文档时可能整体替换 documentView 层级，
// 记住实例才能在下次注册时判断「还是不是同一个」，避免监听到一个已被丢弃的视图。
@property (nonatomic, weak) UIScrollView *observedPDFScrollView;

// 性能监控
@property (nonatomic, assign) CFTimeInterval lastFrameTime;
@property (nonatomic, assign) NSInteger frameCount;
@property (nonatomic, assign) CGFloat currentFPS;

// 手势状态
@property (nonatomic, strong) UIPanGestureRecognizer *drawPanGesture;
@property (nonatomic, assign) CGPoint drawingPanStart;
@property (nonatomic, assign) BOOL drawingPanLocked;

// 缩放监听状态
@property (nonatomic, assign) BOOL isObservingScaleFactor;

@end

/**
 * 承载位图的注释子类。
 *
 * PDFKit 没有「把 UIImage 塞进 PDFAnnotation」的公开 API（/AP 外观流的写入
 * 只有子类覆写 drawWithBox:inContext: 这一条公开路径）。addImage 要真正显示、
 * 且导出 PDF 后图片仍在，就必须走子类绘制，而不是建一个空注释自欺欺人。
 */
@interface ZIImageAnnotation : PDFAnnotation
@property (nonatomic, strong) UIImage *image;
@end

@implementation ZIImageAnnotation

/**
 * 在页面坐标里把位图画出来。
 *
 * 传进来的 context 已经把「页面坐标」映射好了（PDFKit 的约定是 relative to box 原点），
 * 所以这里直接用 self.bounds 画即可，不需要自己翻转 Y——
 * 额外翻转反而会让图片上下颠倒。
 */
- (void)drawWithBox:(PDFDisplayBox)box inContext:(CGContextRef)context
{
  [super drawWithBox:box inContext:context];

  if (!self.image) {
    return;
  }

  CGContextSaveGState(context);
  // PDF 页面坐标原点在左下、Y 轴向上；UIKit 的 CGImage 是左上、Y 轴向下。
  // 这里翻转一次，否则图片会相对页面上下颠倒。
  CGContextTranslateCTM(context, 0, CGRectGetMaxY(self.bounds));
  CGContextScaleCTM(context, 1.0, -1.0);
  CGContextDrawImage(context, self.bounds, self.image.CGImage);
  CGContextRestoreGState(context);
}

@end

/**
 * 可填充的墨迹注释。
 *
 * PDFKit 的 Ink 注释只会描边，`shapeFillEnabled` 在 iOS PDF 上因此一直无效。
 * 公开 API 里唯一能自定义绘制的是覆写 drawWithBox:inContext:；这里在 super
 * 描边之前按 /Inklist 重建路径填充，于是「填充 + 描边」都能随注释移动/删除/撤销，
 * 不需要额外维护一层与 PDFKit 同步的覆盖视图。
 */
@interface ZIVariableInkAnnotation : PDFAnnotation
@end

@implementation ZIVariableInkAnnotation

/**
 * PDFKit 的 Ink 注释只有一条 border.lineWidth，无法表达逐点压感。
 * 这里从 contents 里取回落笔时保存的 widths，自行构造变宽轮廓并填充；
 * 不再调用 super，否则系统会再叠一层定宽描边，把笔锋盖掉。
 */
- (void)drawWithBox:(PDFDisplayBox)box inContext:(CGContextRef)context
{
  NSArray *inkList = [self valueForAnnotationKey:PDFAnnotationKeyInklist];
  if (![inkList isKindOfClass:[NSArray class]] || inkList.count == 0) return;

  NSDictionary *meta = nil;
  if ([self.contents isKindOfClass:[NSString class]] && self.contents.length > 0) {
    meta = [NSJSONSerialization JSONObjectWithData:[self.contents dataUsingEncoding:NSUTF8StringEncoding]
                                           options:0 error:NULL];
  }
  NSArray *widths = meta[@"widths"];
  if (![widths isKindOfClass:[NSArray class]]) { [super drawWithBox:box inContext:context]; return; }
  CGFloat smoothing = [meta[@"smoothing"] doubleValue];

  NSArray *subpath = inkList.firstObject;
  if (![subpath isKindOfClass:[NSArray class]] || subpath.count < 2 || subpath.count != widths.count) {
    [super drawWithBox:box inContext:context];
    return;
  }

  NSUInteger count = subpath.count;
  CGPoint *points = calloc(count, sizeof(CGPoint));
  CGFloat *widthValues = calloc(count, sizeof(CGFloat));
  if (!points || !widthValues) {
    free(points); free(widthValues);
    [super drawWithBox:box inContext:context];
    return;
  }
  for (NSUInteger i = 0; i < count; i++) {
    id point = subpath[i];
    points[i] = [point isKindOfClass:[NSValue class]] ? [point CGPointValue] : CGPointZero;
    widthValues[i] = [widths[i] doubleValue];
  }

  UIBezierPath *outline = ZIInkVariableWidthPath(points, widthValues, (NSInteger)count, (float)smoothing);
  free(points);
  free(widthValues);

  if (outline && !outline.isEmpty) {
    CGContextSaveGState(context);
    CGContextSetFillColorWithColor(context, (self.color ?: [UIColor blackColor]).CGColor);
    CGContextAddPath(context, outline.CGPath);
    CGContextFillPath(context);
    CGContextRestoreGState(context);
  }
}

@end

@interface ZIFilledInkAnnotation : PDFAnnotation
@end

@implementation ZIFilledInkAnnotation

- (void)drawWithBox:(PDFDisplayBox)box inContext:(CGContextRef)context
{
  NSArray *inkList = [self valueForAnnotationKey:PDFAnnotationKeyInklist];
  if ([inkList isKindOfClass:[NSArray class]] && inkList.count > 0) {
    UIBezierPath *fillPath = [UIBezierPath bezierPath];
    for (id subpath in (NSArray *)inkList) {
      if (![subpath isKindOfClass:[NSArray class]] || [(NSArray *)subpath count] == 0) continue;
      BOOL first = YES;
      for (id point in (NSArray *)subpath) {
        CGPoint p;
        if ([point isKindOfClass:[NSValue class]]) {
          p = [(NSValue *)point CGPointValue];
        } else if ([point isKindOfClass:[NSArray class]] && [(NSArray *)point count] >= 2) {
          p = CGPointMake([[(NSArray *)point objectAtIndex:0] doubleValue],
                          [[(NSArray *)point objectAtIndex:1] doubleValue]);
        } else {
          continue;
        }
        if (first) { [fillPath moveToPoint:p]; first = NO; }
        else { [fillPath addLineToPoint:p]; }
      }
      [fillPath closePath];
    }
    if (!fillPath.isEmpty) {
      CGContextSaveGState(context);
      CGContextSetFillColorWithColor(context, (self.color ?: [UIColor blackColor]).CGColor);
      CGContextAddPath(context, fillPath.CGPath);
      CGContextFillPath(context);
      CGContextRestoreGState(context);
    }
  }
  // 描边交给 PDFKit，保证与未填充形状的线宽/端点完全一致。
  [super drawWithBox:box inContext:context];
}

@end

@implementation NativePDFView

static const CGFloat kUnifiedPanMinDelta = 0.35;
static const CGFloat kUnifiedMinScale = 0.5;
static const CGFloat kUnifiedMaxScale = 4.0;
static const CGFloat kPdfDrawingLockThreshold = 8.0;

- (instancetype)initWithFrame:(CGRect)frame
{
  self = [super initWithFrame:frame];
  if (self) {
    [self setupPDFView];
    [self setupGestures];
    [self setupPerformanceMonitor];

    _inkAnnotations = [NSMutableArray array];
    _currentStrokeColor = [UIColor blackColor];
    _currentStrokeWidth = 2.0;
    _currentStrokeOpacity = 1.0;
    _currentStrokePoints = [NSMutableArray array];
    _currentTool = @"pen"; // 默认工具

    // 初始化橡皮擦相关
    _annotationsToRemove = [NSMutableSet set];

    // 初始化套索选择相关
    _selectedAnnotations = [NSMutableArray array];

    // 初始化撤销/重做栈
    _undoStack = [NSMutableArray array];
    _redoStack = [NSMutableArray array];

    // 默认形状
    _currentShape = @"line";
  }
  return self;
}

// MARK: - Setup

- (void)setupPDFView
{
  self.pdfView = [[PDFView alloc] initWithFrame:self.bounds];
  self.pdfView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  self.pdfView.displayMode = kPDFDisplaySinglePageContinuous;
  self.pdfView.autoScales = YES;
  self.pdfView.displayDirection = kPDFDisplayDirectionVertical;
  self.pdfView.delegate = self;

  // 启用缩放
  self.pdfView.minScaleFactor = kUnifiedMinScale;
  self.pdfView.maxScaleFactor = kUnifiedMaxScale;

  [self addSubview:self.pdfView];

  if (!self.isObservingScaleFactor) {
    [self.pdfView addObserver:self
                   forKeyPath:@"scaleFactor"
                      options:(NSKeyValueObservingOptionNew | NSKeyValueObservingOptionInitial)
                      context:NULL];
    self.isObservingScaleFactor = YES;
  }

  // 监听页面变化
  [[NSNotificationCenter defaultCenter] addObserver:self
                                           selector:@selector(handlePageChanged:)
                                               name:PDFViewPageChangedNotification
                                             object:self.pdfView];

  [self setupOverlayView];
  [self startObservingPDFScroll];
}

/**
 * 监听 PDF 的滚动容器。
 *
 * KVO 的 scaleFactor 只在缩放时触发，滚动不会；而覆盖层必须逐帧跟随
 * contentOffset，否则一滚动就会整体偏移。这里监听 UIScrollView 的
 * contentOffset，用 KVO 而不是把 pdfView 的 delegate 抢过来——
 * PDFViewDelegate 上还有别的用途，抢过来会破坏既有行为。
 * 滚动通知里只改矩阵（O(1)），不重建位图，所以不会拖慢滚动。
 */
- (void)startObservingPDFScroll
{
  UIScrollView *scrollView = [self enclosingScrollViewOfPDFView];
  if (!scrollView) {
    return;
  }

  // 已经是同一个容器就什么都不做；否则先摘掉旧的再挂新的
  if (self.isObservingPDFScroll && self.observedPDFScrollView == scrollView) {
    return;
  }
  if (self.isObservingPDFScroll) {
    @try {
      [self.observedPDFScrollView removeObserver:self forKeyPath:@"contentOffset"];
    } @catch (NSException *exception) {
      NSLog(@"[NativePDFView] removeObserver(contentOffset) ignored: %@", exception.reason);
    }
    self.isObservingPDFScroll = NO;
    self.observedPDFScrollView = nil;
  }

  [scrollView addObserver:self
               forKeyPath:@"contentOffset"
                  options:(NSKeyValueObservingOptionNew | NSKeyValueObservingOptionInitial)
                  context:NULL];
  self.observedPDFScrollView = scrollView;
  self.isObservingPDFScroll = YES;
}

/**
 * 找出承载页面的滚动视图。
 *
 * 注意 iOS 与 macOS 的 API 不同：iOS 上 PDFView 不是 NSScrollView 的子类，
 * documentView 的类型是 UIView，也没有 enclosingScrollView 这个属性
 * （那是 AppKit 才有的）。所以这里沿子视图树找第一个 UIScrollView，
 * 这是 iOS 上拿到 PDFKit 内部滚动容器的唯一公开途径。
 * 只读不写：不替换 PDFKit 的视图层级，避免破坏它自己的布局。
 */
- (UIScrollView *)enclosingScrollViewOfPDFView
{
  UIView *documentView = self.pdfView.documentView;
  if ([documentView isKindOfClass:[UIScrollView class]]) {
    return (UIScrollView *)documentView;
  }

  return [self firstScrollViewIn:self.pdfView];
}

/** 深度优先找第一个 UIScrollView；PDFKit 内部不会嵌套很深的滚动视图。 */
- (UIScrollView *)firstScrollViewIn:(UIView *)root
{
  if (!root) {
    return nil;
  }
  for (UIView *subview in root.subviews) {
    if ([subview isKindOfClass:[UIScrollView class]]) {
      return (UIScrollView *)subview;
    }
    UIScrollView *found = [self firstScrollViewIn:subview];
    if (found) {
      return found;
    }
  }
  return nil;
}

// MARK: - Overlay (Ruler / Grid)

static const CGFloat kPDFOverlayMinorStep = 10.0;
static const CGFloat kPDFOverlayMajorStep = 50.0;
static const CGFloat kPDFOverlayGridStep = 20.0;

/**
 * 建立覆盖层视图。
 *
 * 为什么不直接往 pdfView.documentView 上贴子视图：
 * documentView 的坐标系会随 PDFKit 内部布局变化，而且那层属于 PDFKit 私有实现，
 * 往里加视图在滚动时容易和 PDFKit 自己的 tile 刷新抢绘制。
 * 这里用「兄弟视图」贴在 pdfView 上方，只读取 pdfView 的当前变换来定位，
 * 不改动 PDFKit 的任何内部结构，也不会拦截触摸。
 */
- (void)setupOverlayView
{
  // 用 self.bounds 而不是 pdfView.frame：此刻 pdfView 还没走完 autoresizing 布局，
  // 直接取它的 frame 会拿到中间态尺寸，覆盖层就会从第一帧起就偏一块
  self.overlayView = [[UIView alloc] initWithFrame:self.bounds];
  self.overlayView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  // 覆盖层只负责显示：拦截触摸会让滚动/缩放手势失效
  self.overlayView.userInteractionEnabled = NO;
  self.overlayView.backgroundColor = [UIColor clearColor];
  self.overlayView.clipsToBounds = YES;
  [self addSubview:self.overlayView];

  self.overlayLayer = [CALayer layer];
  self.overlayLayer.anchorPoint = CGPointZero;
  self.overlayLayer.position = CGPointZero;
  self.overlayLayer.contentsGravity = kCAGravityResize;
  // 放大时用最近邻会让刻度线出现锯齿，这里保持默认线性过滤
  self.overlayLayer.contentsScale = [UIScreen mainScreen].scale;
  self.overlayLayer.hidden = YES;
  [self.overlayView.layer addSublayer:self.overlayLayer];
}

- (void)layoutSubviews
{
  [super layoutSubviews];

  // 覆盖层与 pdfView 始终同尺寸同位置；旋转/分屏改变尺寸后，
  // 页面在视图里的原点会变，必须重算矩阵，否则覆盖层会偏出去。
  self.overlayView.frame = self.bounds;
  [self updateOverlayTransform];
}

/** 当前配置是否需要显示覆盖层。 */
- (BOOL)isOverlayEnabled
{
  return [self.toolConfigDictionary[@"showGrid"] boolValue] || [self.toolConfigDictionary[@"showRuler"] boolValue];
}

/**
 * 重建覆盖层内容位图。
 *
 * 做法与分页笔记一致：用 Core Graphics 一次性画成一张图，刻度与数字天然对齐。
 * 位图按「页面坐标系」绘制，再靠 overlayLayer 的 transform 去匹配 PDF 的缩放与滚动，
 * 这样滚动的每一步都只是改一个矩阵，不需要重新走 CG 绘制。
 */
- (void)rebuildOverlayContents
{
  self.overlayRedrawScheduled = NO;

  if (![self isOverlayEnabled]) {
    // 关闭时必须同时清掉 contents 并隐藏：只清 contents 在部分机型上会残留上一帧
    self.overlayLayer.contents = nil;
    self.overlayLayer.hidden = YES;
    return;
  }

  CGSize pageSize = [self pageBoundsInPDFPoints:self.pdfView.currentPage].size;
  if (pageSize.width <= 0 || pageSize.height <= 0) {
    // 文档还没布局出来，等下一次页面通知再画，避免画出一张 0 尺寸的图
    self.overlayLayer.contents = nil;
    self.overlayLayer.hidden = YES;
    return;
  }

  BOOL showGrid = [self.toolConfigDictionary[@"showGrid"] boolValue];
  BOOL showRuler = [self.toolConfigDictionary[@"showRuler"] boolValue];
  CGFloat scale = [UIScreen mainScreen].scale;

  UIGraphicsBeginImageContextWithOptions(pageSize, NO, scale);
  CGContextRef context = UIGraphicsGetCurrentContext();

  if (showGrid) {
    CGContextSetStrokeColorWithColor(context, [[UIColor colorWithRed:0.69 green:0.75 blue:0.77 alpha:0.35] CGColor]);
    CGContextSetLineWidth(context, 1.0 / scale);
    for (CGFloat x = 0; x <= pageSize.width; x += kPDFOverlayGridStep) {
      CGContextMoveToPoint(context, x, 0);
      CGContextAddLineToPoint(context, x, pageSize.height);
    }
    for (CGFloat y = 0; y <= pageSize.height; y += kPDFOverlayGridStep) {
      CGContextMoveToPoint(context, 0, y);
      CGContextAddLineToPoint(context, pageSize.width, y);
    }
    CGContextStrokePath(context);
  }

  if (showRuler) {
    CGContextSetStrokeColorWithColor(context, [[UIColor colorWithRed:0.38 green:0.49 blue:0.55 alpha:0.6] CGColor]);
    CGContextSetLineWidth(context, 1.0 / scale);
    NSDictionary *textAttrs = @{
      NSFontAttributeName: [UIFont systemFontOfSize:9.0],
      NSForegroundColorAttributeName: [UIColor colorWithRed:0.27 green:0.35 blue:0.39 alpha:0.75]
    };

    for (CGFloat x = 0; x <= pageSize.width; x += kPDFOverlayMinorStep) {
      BOOL isMajor = ((NSInteger)lround(x) % (NSInteger)kPDFOverlayMajorStep) == 0;
      CGFloat len = isMajor ? 12.0 : 6.0;
      CGContextMoveToPoint(context, x, 0);
      CGContextAddLineToPoint(context, x, len);
      if (isMajor) {
        [[NSString stringWithFormat:@"%d", (int)x] drawAtPoint:CGPointMake(x + 2, len + 1) withAttributes:textAttrs];
      }
    }
    CGContextStrokePath(context);

    for (CGFloat y = 0; y <= pageSize.height; y += kPDFOverlayMinorStep) {
      BOOL isMajor = ((NSInteger)lround(y) % (NSInteger)kPDFOverlayMajorStep) == 0;
      CGFloat len = isMajor ? 12.0 : 6.0;
      CGContextMoveToPoint(context, 0, y);
      CGContextAddLineToPoint(context, len, y);
      if (isMajor) {
        [[NSString stringWithFormat:@"%d", (int)y] drawAtPoint:CGPointMake(len + 2, y + 1) withAttributes:textAttrs];
      }
    }
    CGContextStrokePath(context);
  }

  UIImage *overlayImage = UIGraphicsGetImageFromCurrentImageContext();
  UIGraphicsEndImageContext();

  // bounds 必须是「页面点数」尺寸：contentsScale 已经把像素比算进去了，
  // 若在这里乘上屏幕 scale，覆盖层会被再放大一倍。
  self.overlayLayer.bounds = CGRectMake(0, 0, pageSize.width, pageSize.height);
  self.overlayLayer.contents = (id)overlayImage.CGImage;
  self.overlayLayer.hidden = NO;
  [self updateOverlayTransform];
}

/**
 * 让覆盖层跟随 PDF 的缩放与滚动。
 *
 * PDFKit 的坐标链路是：页面坐标 --(scaleFactor)--> documentView 坐标
 * --(contentOffset)--> pdfView 坐标。不用自己拼 contentOffset / scaleFactor，
 * 而是问 PDFKit 要「页面矩形的四个角在 pdfView 里的位置」：
 * 从结果反推出仿射矩阵，于是缩放、滚动、页间距、居中留白、页面旋转
 * 全部被同一条链路覆盖，覆盖层贴着页面走，任何一级缩放都不会错位。
 *
 * 四个角都查而不是只查原点 + 乘 scaleFactor：PDF 页面可以有 /Rotate，
 * 旋转页上「原点 + 各向同性缩放」推不出正确的轴方向，会整块转错 90 度。
 */
- (void)updateOverlayTransform
{
  if (!self.overlayLayer || self.overlayLayer.hidden) {
    return;
  }

  PDFPage *page = self.pdfView.currentPage;
  if (!page) {
    return;
  }

  CGRect pageBounds = [self pageBoundsInPDFPoints:page];
  if (CGRectIsEmpty(pageBounds) || pageBounds.size.width <= 0 || pageBounds.size.height <= 0) {
    return;
  }

  CGPoint origin = pageBounds.origin;
  CGPoint xEdge = CGPointMake(CGRectGetMaxX(pageBounds), pageBounds.origin.y);
  CGPoint yEdge = CGPointMake(pageBounds.origin.x, CGRectGetMaxY(pageBounds));

  CGPoint originInView = [self.pdfView convertPoint:origin fromPage:page];
  CGPoint xEdgeInView = [self.pdfView convertPoint:xEdge fromPage:page];
  CGPoint yEdgeInView = [self.pdfView convertPoint:yEdge fromPage:page];

  // 页面坐标下的两条基向量 → 视图坐标下的两条基向量，即为该页的仿射矩阵
  CGFloat a = (xEdgeInView.x - originInView.x) / pageBounds.size.width;
  CGFloat b = (xEdgeInView.y - originInView.y) / pageBounds.size.width;
  CGFloat c = (yEdgeInView.x - originInView.x) / pageBounds.size.height;
  CGFloat d = (yEdgeInView.y - originInView.y) / pageBounds.size.height;

  // 滚动/缩放期间每帧都要改矩阵，必须关掉隐式动画，
  // 否则覆盖层会「追」着页面飘一下，看起来就是错位。
  [CATransaction begin];
  [CATransaction setDisableActions:YES];

  self.overlayLayer.anchorPoint = CGPointZero;
  self.overlayLayer.transform = CATransform3DMakeAffineTransform(CGAffineTransformMake(a, b, c, d, 0, 0));
  self.overlayLayer.position = originInView;

  [CATransaction commit];
}

/**
 * 页面在 PDF 自身坐标下的矩形。
 *
 * 用 boundsForBox:displayBox 而不是 bounds：displayBox 由 PDFKit 决定
 * （CropBox/MediaBox 不一致的文档会不同），拿错盒子会让覆盖层整体偏移一圈。
 * 结果可能是非零原点，所以不能只取 size——原点要参与矩阵推导。
 */
- (CGRect)pageBoundsInPDFPoints:(PDFPage *)page
{
  if (!page) {
    return CGRectZero;
  }

  CGRect box = [page boundsForBox:self.pdfView.displayBox];
  if (CGRectIsEmpty(box)) {
    box = [page boundsForBox:kPDFDisplayBoxMediaBox];
  }
  return box;
}

/** 合并多次重绘请求：滚动通知每帧都会来，直接重建会拖慢滚动。 */
- (void)scheduleOverlayRedraw
{
  if (self.overlayRedrawScheduled) {
    return;
  }
  self.overlayRedrawScheduled = YES;
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    __strong typeof(weakSelf) strongSelf = weakSelf;
    if (!strongSelf) {
      return;
    }
    [strongSelf rebuildOverlayContents];
  });
}

- (BOOL)isDrawingToolActive
{
  NSSet *drawTools = [NSSet setWithArray:@[@"pen", @"highlighter", @"marker", @"pencil", @"brush", @"eraser", @"shape", @"laser", @"select", @"lasso", @"text"]];
  return [drawTools containsObject:(self.currentTool ?: @"pen")];
}

- (void)emitZoomChange
{
  if (!self.onZoomChange) {
    return;
  }
  // iOS 的 documentView 是 UIView，没有 enclosingScrollView（那是 AppKit 的），
  // 统一走我们自己的查找逻辑，保证与覆盖层的滚动坐标系完全一致。
  UIScrollView *scrollView = [self enclosingScrollViewOfPDFView];
  CGPoint offset = scrollView ? scrollView.contentOffset : CGPointZero;
  self.onZoomChange(@{
    @"scale": @(self.pdfView.scaleFactor),
    @"minScale": @(self.pdfView.minScaleFactor),
    @"maxScale": @(self.pdfView.maxScaleFactor),
    @"x": @(offset.x),
    @"y": @(offset.y)
  });
}

- (void)setupGestures
{
  UIPanGestureRecognizer *drawPan = [[UIPanGestureRecognizer alloc] initWithTarget:self action:@selector(handleDrawingPan:)];
  drawPan.minimumNumberOfTouches = 1;
  drawPan.maximumNumberOfTouches = 1;
  drawPan.delegate = self;
  drawPan.cancelsTouchesInView = NO;
  self.drawPanGesture = drawPan;
  [self.pdfView addGestureRecognizer:drawPan];
}

- (void)setupPerformanceMonitor
{
  self.lastFrameTime = CACurrentMediaTime();
  self.frameCount = 0;
  self.currentFPS = 60.0;

  // 定时发送性能指标
  [NSTimer scheduledTimerWithTimeInterval:1.0 repeats:YES block:^(NSTimer * _Nonnull timer) {
    if (self.onMetrics) {
      self.onMetrics(@{
        @"fps": @(self.currentFPS),
        @"latencyMs": @(0), // TODO: 实现延迟测量
        @"memMB": @([self getMemoryUsageMB])
      });
    }
  }];
}

- (BOOL)gestureRecognizerShouldBegin:(UIGestureRecognizer *)gestureRecognizer
{
  if (gestureRecognizer == self.drawPanGesture) {
    return [self isDrawingToolActive];
  }
  return YES;
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer
    shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)otherGestureRecognizer
{
  if (gestureRecognizer == self.drawPanGesture || otherGestureRecognizer == self.drawPanGesture) {
    return NO;
  }
  return YES;
}

- (void)handleDrawingPan:(UIPanGestureRecognizer *)gesture
{
  if (![self isDrawingToolActive]) {
    return;
  }

  CGPoint location = [gesture locationInView:self.pdfView];
  CGPoint translation = [gesture translationInView:self.pdfView];
  PDFPage *page = [self.pdfView pageForPoint:location nearest:YES];

  if (gesture.state == UIGestureRecognizerStateBegan) {
    self.drawingPanStart = location;
    self.drawingPanLocked = NO;
  }

  if (!page) {
    return;
  }

  if (gesture.state == UIGestureRecognizerStateChanged && !self.drawingPanLocked) {
    CGFloat distance = hypot(translation.x, translation.y);
    if (distance < kPdfDrawingLockThreshold) {
      return;
    }
    self.drawingPanLocked = YES;
  }

  if (!self.drawingPanLocked && gesture.state != UIGestureRecognizerStateBegan) {
    return;
  }

  CGPoint pagePoint = [self.pdfView convertPoint:location toPage:page];

  switch (gesture.state) {
    case UIGestureRecognizerStateBegan:
      [self handleTouchDownAtPoint:pagePoint onPage:page];
      break;

    case UIGestureRecognizerStateChanged:
      if (fabs(translation.x) + fabs(translation.y) < kUnifiedPanMinDelta) {
        return;
      }
      [self handleTouchMoveToPoint:pagePoint];
      [self updateFPS];
      break;

    case UIGestureRecognizerStateEnded:
    case UIGestureRecognizerStateCancelled:
      [self handleTouchUpAtPoint:pagePoint onPage:page];
      self.drawingPanLocked = NO;
      break;

    default:
      break;
  }
}

// MARK: - PDF Loading

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey,id> *)change
                       context:(void *)context
{
  if (object == self.pdfView && [keyPath isEqualToString:@"scaleFactor"]) {
    [self emitZoomChange];
    // 覆盖层只改矩阵、不重画位图：位图是按页面坐标系生成的，
    // 放大缩小恰好等价于对整张图做同一个线性变换，刻度仍与页面严格对齐。
    [self updateOverlayTransform];
    return;
  }
  if ([keyPath isEqualToString:@"contentOffset"] && [object isKindOfClass:[UIScrollView class]]) {
    [self updateOverlayTransform];
    return;
  }
  [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
}


- (void)loadPDFFromPath:(NSString *)path
{
  NSURL *fileURL = [NSURL fileURLWithPath:path];
  [self loadPDFFromURL:fileURL];
}

- (void)loadPDFFromURI:(NSString *)uri
{
  NSURL *url = [NSURL URLWithString:uri];
  if ([url.scheme isEqualToString:@"file"]) {
    [self loadPDFFromURL:url];
  } else {
    // TODO: 支持网络 URL
    [self sendError:@"UNSUPPORTED_URI" message:@"Network URIs not supported yet"];
  }
}

- (void)loadPDFFromURL:(NSURL *)url
{
  // 同一个文件重复下发直接忽略（理由见 loadedPDFPath 的注释）：
  // 重新加载 = 丢掉全部未保存注释，是用户能直接看到的「笔迹凭空消失」。
  NSString *incomingPath = url.path;
  if (self.pdfDocument && incomingPath.length > 0
      && [incomingPath isEqualToString:self.loadedPDFPath]) {
    return;
  }

  dispatch_async(dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_HIGH, 0), ^{
    PDFDocument *document = [[PDFDocument alloc] initWithURL:url];

    dispatch_async(dispatch_get_main_queue(), ^{
      if (document) {
        self.pdfDocument = document;
        self.loadedPDFPath = url.path;
        self.pdfView.document = document;

        // documentView 只有在设置 document 之后才存在，因此滚动监听的
        // 注册时机放在这里（初始化的那次会因为拿不到 scrollView 而空跑）。
        [self startObservingPDFScroll];
        [self scheduleOverlayRedraw];

        if (self.onReady) {
          self.onReady(@{
            @"totalPages": @(document.pageCount)
          });
        }
        [self sendHistoryStateChangeEvent];
      } else {
        [self sendError:@"LOAD_FAILED" message:@"Failed to load PDF document"];
      }
    });
  });
}

// MARK: - Page Navigation

- (void)setCurrentPage:(NSInteger)page
{
  if (self.pdfDocument && page >= 0 && page < self.pdfDocument.pageCount) {
    PDFPage *pdfPage = [self.pdfDocument pageAtIndex:page];
    [self.pdfView goToPage:pdfPage];
  }
}

- (void)goToPage:(NSInteger)page
{
  [self setCurrentPage:page];
}

- (void)setDrawingTool:(NSString *)tool
{
  self.currentTool = tool;
  NSLog(@"[NativePDFView] Setting drawing tool to: %@", tool);

  // 清理之前工具的状态
  [self cleanupCurrentTool];

  // 所有工具都启用用户交互
    self.pdfView.userInteractionEnabled = YES;
}

- (void)setDrawingColor:(NSString *)color
{
  self.currentStrokeColor = [self colorFromHexString:color];
  NSLog(@"[NativePDFView] Setting color to: %@", color);
}

- (void)setDrawingWidth:(CGFloat)width
{
  self.currentStrokeWidth = width;
  NSLog(@"[NativePDFView] Setting stroke width to: %.2f", width);
}

- (void)setToolConfig:(NSString *)configJson
{
  NSError *error = nil;
  NSDictionary *config = [NSJSONSerialization JSONObjectWithData:[configJson dataUsingEncoding:NSUTF8StringEncoding]
                                                        options:0
                                                          error:&error];
  if (error) {
    NSLog(@"[NativePDFView] Failed to parse tool config: %@", error);
    return;
  }

  self.toolConfigDictionary = config;
  NSLog(@"[NativePDFView] Tool config updated: %@", config);

  // 根据配置更新工具设置
  if (config[@"shape"]) {
    self.currentShape = config[@"shape"];
  }
  if (config[@"fill"] != nil) {
    self.shapeFillEnabled = [config[@"fill"] boolValue];
    self.shapePreviewLayer.fillColor = self.shapeFillEnabled ? self.currentStrokeColor.CGColor : nil;
  }
  // 手感面板的宽度/透明度此前在 PDF 端被完全忽略；这里至少让二者对
  // 后续笔画生效（PDFKit 墨迹不支持逐点笔锋，压感/收锋仍由分页画布承担）。
  NSNumber *widthValue = config[@"strokeWidth"] ?: config[@"size"];
  if ([widthValue isKindOfClass:[NSNumber class]] && widthValue.doubleValue > 0) {
    self.currentStrokeWidth = widthValue.doubleValue;
  }
  NSNumber *opacityValue = config[@"opacity"];
  if ([opacityValue isKindOfClass:[NSNumber class]]) {
    self.currentStrokeOpacity = MAX(0.0, MIN(1.0, opacityValue.doubleValue));
  }

  // 标尺/网格每次配置更新都要重画：关闭时 rebuild 会把 contents 清空并隐藏图层，
  // 因此不会留下上一帧的残影；打开或尺寸变化时立即生效，不需要等下一次滚动。
  [self scheduleOverlayRedraw];
}

- (void)cleanupCurrentTool
{
  // 清理文本输入
  if (self.textInputView) {
    [self.textInputView removeFromSuperview];
    self.textInputView = nil;
  }

  // 清理套索选择
  if (self.lassoLayer) {
    [self.lassoLayer removeFromSuperlayer];
    self.lassoLayer = nil;
  }
  self.lassoPath = nil;
  [self.selectedAnnotations removeAllObjects];

  // 清理形状预览
  if (self.shapePreviewLayer) {
    [self.shapePreviewLayer removeFromSuperlayer];
    self.shapePreviewLayer = nil;
  }

  // 清理激光笔
  if (self.laserLayer) {
    [self.laserLayer removeFromSuperlayer];
    self.laserLayer = nil;
  }
  if (self.laserFadeTimer) {
    [self.laserFadeTimer invalidate];
    self.laserFadeTimer = nil;
  }
}

- (void)setScale:(CGFloat)scale focalPoint:(CGPoint)focalPoint
{
  // 保持焦点不动的缩放
  CGFloat oldScale = self.pdfView.scaleFactor;
  CGPoint convertedPoint = [self.pdfView convertPoint:focalPoint toPage:self.pdfView.currentPage];

  CGFloat clampedScale = MAX(kUnifiedMinScale, MIN(kUnifiedMaxScale, scale));
  self.pdfView.scaleFactor = clampedScale;

  // 调整滚动位置使焦点保持不变。
  // 必须作用于真正的 UIScrollView：iOS 上 documentView 是 UIView，
  // 既没有 contentOffset 也没有 setContentOffset:animated:。
  UIScrollView *scrollView = [self enclosingScrollViewOfPDFView];
  CGPoint newPoint = [self.pdfView convertPoint:convertedPoint fromPage:self.pdfView.currentPage];
  if (scrollView) {
    CGPoint offset = scrollView.contentOffset;
    offset.x += (newPoint.x - focalPoint.x);
    offset.y += (newPoint.y - focalPoint.y);
    [scrollView setContentOffset:offset animated:NO];
  }
  if (fabs(oldScale - clampedScale) > 0.0001) {
    [self emitZoomChange];
  }
}

// MARK: - Handwriting (Ink Annotations)

- (void)handleLongPress:(UILongPressGestureRecognizer *)gesture
{
  CGPoint location = [gesture locationInView:self.pdfView];
  PDFPage *page = [self.pdfView pageForPoint:location nearest:YES];
  CGPoint pagePoint = [self.pdfView convertPoint:location toPage:page];

  // ✅ 确保页面有效
  if (!page) {
    NSLog(@"[NativePDFView] 警告: 无法获取有效页面，跳过触摸事件");
    return;
  }

  // 获取当前页面索引用于调试
  NSInteger pageIndex = [self.pdfDocument indexForPage:page];

  // 调试日志
  NSLog(@"[NativePDFView] 触摸事件: 状态=%ld, 工具=%@, 页面=%ld, 坐标=(%.2f, %.2f)",
        (long)gesture.state, self.currentTool, (long)pageIndex, pagePoint.x, pagePoint.y);

  switch (gesture.state) {
    case UIGestureRecognizerStateBegan:
      [self handleTouchDownAtPoint:pagePoint onPage:page];
      break;

    case UIGestureRecognizerStateChanged:
      [self handleTouchMoveToPoint:pagePoint];
      break;

    case UIGestureRecognizerStateEnded:
    case UIGestureRecognizerStateCancelled:
      [self handleTouchUpAtPoint:pagePoint onPage:page];
      break;

    default:
      break;
  }
}

// 根据工具类型处理触摸事件
- (CGFloat)resolvedBaseWidthForCurrentTool
{
  if ([self.currentTool isEqualToString:@"highlighter"] || [self.currentTool isEqualToString:@"marker"]) {
    return self.currentStrokeWidth * 2.0;
  }
  if ([self.currentTool isEqualToString:@"pencil"]) {
    return self.currentStrokeWidth * 0.8;
  }
  if ([self.currentTool isEqualToString:@"brush"]) {
    return self.currentStrokeWidth * 1.5;
  }
  return self.currentStrokeWidth;
}

- (CGFloat)clampedStrokeIntensity:(CGFloat)intensity
{
  return MAX(0.6, MIN(1.8, intensity));
}

- (CGFloat)dynamicStrokeWidthWithIntensity:(CGFloat)intensity
{
  CGFloat baseWidth = [self resolvedBaseWidthForCurrentTool];
  return MAX(0.5, baseWidth * [self clampedStrokeIntensity:intensity]);
}

- (void)handleTouchDownAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  // 在开始新操作前，清除之前的套索选择
  if (self.lassoLayer) {
    [self clearSelection];
  }

  NSLog(@"[NativePDFView] Touch down: tool=%@, x=%.2f, y=%.2f", self.currentTool, point.x, point.y);

  if ([self.currentTool isEqualToString:@"pen"] ||
      [self.currentTool isEqualToString:@"highlighter"] ||
      [self.currentTool isEqualToString:@"marker"] ||
      [self.currentTool isEqualToString:@"pencil"] ||
      [self.currentTool isEqualToString:@"brush"]) {
    [self startDrawingAtPoint:point onPage:page];
  } else if ([self.currentTool isEqualToString:@"eraser"]) {
    [self startErasingAtPoint:point onPage:page];
  } else if ([self.currentTool isEqualToString:@"text"]) {
    [self startTextInputAtPoint:point onPage:page];
  } else if ([self.currentTool isEqualToString:@"select"] || [self.currentTool isEqualToString:@"lasso"]) {
    [self startSelectionAtPoint:point onPage:page];
  } else if ([self.currentTool isEqualToString:@"shape"]) {
    [self startShapeAtPoint:point onPage:page];
  } else if ([self.currentTool isEqualToString:@"laser"]) {
    [self startLaserAtPoint:point onPage:page];
  } else {
    NSLog(@"[NativePDFView] Unknown tool type: %@, defaulting to drawing", self.currentTool);
    [self startDrawingAtPoint:point onPage:page];
  }
}

- (void)handleTouchMoveToPoint:(CGPoint)point
{
  if ([self.currentTool isEqualToString:@"pen"] ||
      [self.currentTool isEqualToString:@"highlighter"] ||
      [self.currentTool isEqualToString:@"marker"] ||
      [self.currentTool isEqualToString:@"pencil"] ||
      [self.currentTool isEqualToString:@"brush"]) {
    [self continueDrawingToPoint:point];
  } else if ([self.currentTool isEqualToString:@"eraser"]) {
    [self continueErasingToPoint:point];
  } else if ([self.currentTool isEqualToString:@"text"]) {
    // 文本工具不需要移动处理
  } else if ([self.currentTool isEqualToString:@"select"] || [self.currentTool isEqualToString:@"lasso"]) {
    [self continueSelectionToPoint:point];
  } else if ([self.currentTool isEqualToString:@"shape"]) {
    [self continueShapeToPoint:point];
  } else if ([self.currentTool isEqualToString:@"laser"]) {
    [self continueLaserToPoint:point];
  } else {
    [self continueDrawingToPoint:point];
  }
}

- (void)handleTouchUpAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  NSLog(@"[NativePDFView] Touch up: tool=%@, x=%.2f, y=%.2f", self.currentTool, point.x, point.y);

  if ([self.currentTool isEqualToString:@"pen"] ||
      [self.currentTool isEqualToString:@"highlighter"] ||
      [self.currentTool isEqualToString:@"marker"] ||
      [self.currentTool isEqualToString:@"pencil"] ||
      [self.currentTool isEqualToString:@"brush"]) {
    [self endDrawingOnPage:page];
  } else if ([self.currentTool isEqualToString:@"eraser"]) {
    [self endErasingOnPage:page];
  } else if ([self.currentTool isEqualToString:@"text"]) {
    [self endTextInputAtPoint:point onPage:page];
  } else if ([self.currentTool isEqualToString:@"select"] || [self.currentTool isEqualToString:@"lasso"]) {
    [self endSelectionAtPoint:point onPage:page];
  } else if ([self.currentTool isEqualToString:@"shape"]) {
    [self endShapeAtPoint:point onPage:page];
  } else if ([self.currentTool isEqualToString:@"laser"]) {
    [self endLaserOnPage:page];
  } else {
    [self endDrawingOnPage:page];
  }
}

// 绘制操作
- (void)startDrawingAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  self.currentStrokePath = [UIBezierPath bezierPath];
  self.currentStrokePath.lineCapStyle = kCGLineCapRound;
  self.currentStrokePath.lineJoinStyle = kCGLineJoinRound;
  [self.currentStrokePath moveToPoint:point];

  [self.currentStrokePoints removeAllObjects];
  [self.currentStrokePoints addObject:[NSValue valueWithCGPoint:point]];
  if (!self.currentStrokeWidths) self.currentStrokeWidths = [NSMutableArray array];
  [self.currentStrokeWidths removeAllObjects];

  self.lastStrokePoint = point;
  self.lastStrokeIntensity = 1.0;
  self.activeStrokeWidth = [self dynamicStrokeWidthWithIntensity:self.lastStrokeIntensity];
  self.currentStrokePath.lineWidth = self.activeStrokeWidth;
  [self.currentStrokeWidths addObject:@(self.activeStrokeWidth)];

  // 创建实时绘制层
  self.currentStrokeLayer = [CAShapeLayer layer];
  self.currentStrokeLayer.strokeColor = [self.currentStrokeColor colorWithAlphaComponent:self.currentStrokeOpacity].CGColor;
  self.currentStrokeLayer.fillColor = nil;
  self.currentStrokeLayer.lineWidth = self.activeStrokeWidth;
  self.currentStrokeLayer.lineCap = kCALineCapRound;
  self.currentStrokeLayer.lineJoin = kCALineJoinRound;
  self.currentStrokeLayer.opacity = 1.0;

  if ([self.currentTool isEqualToString:@"highlighter"] || [self.currentTool isEqualToString:@"marker"]) {
    self.currentStrokeLayer.opacity = 0.5;
  } else if ([self.currentTool isEqualToString:@"pencil"]) {
    self.currentStrokeLayer.opacity = 0.7;
  }

  NSLog(@"[NativePDFView] Started drawing with %@: color=%@, width=%.2f, alpha=%.2f",
        self.currentTool, self.currentStrokeColor, self.currentStrokeLayer.lineWidth, self.currentStrokeLayer.opacity);

  [self.pdfView.layer addSublayer:self.currentStrokeLayer];
}

- (void)continueDrawingToPoint:(CGPoint)point
{
  if (!self.currentStrokePath) return;

  CGFloat dx = point.x - self.lastStrokePoint.x;
  CGFloat dy = point.y - self.lastStrokePoint.y;
  CGFloat distance = sqrt(dx * dx + dy * dy);
  CGFloat speedFactor = MIN(distance / 6.0, 1.2);
  CGFloat intensity = [self clampedStrokeIntensity:(1.0 + speedFactor * 0.35)];

  self.activeStrokeWidth = [self dynamicStrokeWidthWithIntensity:intensity];
  self.currentStrokeLayer.lineWidth = self.activeStrokeWidth;

  CGPoint midPoint = CGPointMake((self.lastStrokePoint.x + point.x) * 0.5,
                                 (self.lastStrokePoint.y + point.y) * 0.5);
  [self.currentStrokePath addQuadCurveToPoint:midPoint controlPoint:self.lastStrokePoint];
  [self.currentStrokePoints addObject:[NSValue valueWithCGPoint:point]];
  [self.currentStrokeWidths addObject:@(self.activeStrokeWidth)];

  // 实时预览也走变宽轮廓：否则松手瞬间会从「定宽线」跳成「有笔锋的块」。
  [self updateVariableStrokePreview];
  self.lastStrokePoint = point;
  self.lastStrokeIntensity = intensity;
}

- (void)updateVariableStrokePreview
{
  NSUInteger count = self.currentStrokePoints.count;
  if (count < 2 || self.currentStrokeWidths.count != count || !self.currentStrokeLayer) return;

  CGPoint *points = calloc(count, sizeof(CGPoint));
  CGFloat *widths = calloc(count, sizeof(CGFloat));
  if (!points || !widths) { free(points); free(widths); return; }
  for (NSUInteger i = 0; i < count; i++) {
    points[i] = [self.currentStrokePoints[i] CGPointValue];
    widths[i] = [self.currentStrokeWidths[i] doubleValue];
  }
  float smoothing = (float)ZIInkParamsFromToolConfig(self.toolConfigDictionary,
                                                    self.currentStrokeWidth).smoothing;
  UIBezierPath *outline = ZIInkVariableWidthPath(points, widths, (NSInteger)count, smoothing);
  free(points);
  free(widths);
  if (!outline || outline.isEmpty) return;

  self.currentStrokeLayer.path = outline.CGPath;
  self.currentStrokeLayer.fillColor = [self.currentStrokeColor colorWithAlphaComponent:self.currentStrokeOpacity].CGColor;
  self.currentStrokeLayer.strokeColor = [UIColor clearColor].CGColor;
  self.currentStrokeLayer.lineWidth = 0;
}

- (void)endDrawingOnPage:(PDFPage *)page
{
  if (!self.currentStrokePath || !page) return;

  // ✅ 确保页面有效且笔迹点不为空
  if (self.currentStrokePoints.count == 0) {
    NSLog(@"[NativePDFView] 警告: 笔迹点为空，跳过保存");
    return;
  }

  // 创建PDF注释。
  // iOS 的 designated initializer 是三参数版本；boundsForBox: 是方法不是属性，
  // 必须用 [page boundsForBox:...] 调用。
  CGRect mediaBox = [page boundsForBox:kPDFDisplayBoxMediaBox];
  BOOL hasPerPointWidths = self.currentStrokeWidths.count == self.currentStrokePoints.count
      && self.currentStrokeWidths.count >= 2;
  Class annotationClass = hasPerPointWidths ? [ZIVariableInkAnnotation class] : [PDFAnnotation class];
  PDFAnnotation *annotation = [[annotationClass alloc] initWithBounds:mediaBox
                                                              forType:PDFAnnotationSubtypeInk
                                                      withProperties:nil];
  annotation.color = [self.currentStrokeColor colorWithAlphaComponent:self.currentStrokeOpacity];

  PDFBorder *border = [[PDFBorder alloc] init];
  border.lineWidth = self.activeStrokeWidth > 0 ? self.activeStrokeWidth : self.currentStrokeWidth;
  annotation.border = border;
  annotation.bounds = mediaBox;

  if (hasPerPointWidths) {
    // Inklist 用原始落笔点（非曲线采样点），这样 widths 与点一一对应；
    // 变宽由 ZIVariableInkAnnotation 在绘制时重建轮廓。
    NSMutableArray *pointValues = [NSMutableArray arrayWithCapacity:self.currentStrokePoints.count];
    CGFloat maxWidth = 0;
    for (NSUInteger i = 0; i < self.currentStrokePoints.count; i++) {
      [pointValues addObject:self.currentStrokePoints[i]];
      maxWidth = MAX(maxWidth, [self.currentStrokeWidths[i] doubleValue]);
    }
    [annotation setValue:@[pointValues] forAnnotationKey:PDFAnnotationKeyInklist];
    border.lineWidth = MAX(0.5, maxWidth);
    annotation.bounds = CGRectInset(mediaBox, 0, 0);
  } else {
    // 笔迹路径必须用 PDFKit 官方的 addBezierPath: 写入（路径点位于注释空间）。
    // 早期写法是把「点数组的数组」直接 setValue:forAnnotationKey:PDFAnnotationKeyInklist，
    // 那样 PDFKit 内部 +[PDFAnnotationDrawing createCGPathArrayWithBezierPaths:] 拿到的是
    // NSValue 数组而不是 UIBezierPath，会抛
    // 「-[__NSArrayM CGPath]: unrecognized selector sent to instance」把整个 App 打崩。
    UIBezierPath *inkPath = [UIBezierPath bezierPath];
    inkPath.lineWidth = border.lineWidth;
    inkPath.lineCapStyle = kCGLineCapRound;
    inkPath.lineJoinStyle = kCGLineJoinRound;
    for (NSUInteger i = 0; i < self.currentStrokePoints.count; i++) {
      CGPoint point = [self.currentStrokePoints[i] CGPointValue];
      if (i == 0) {
        [inkPath moveToPoint:point];
      } else {
        [inkPath addLineToPoint:point];
      }
    }
    if (inkPath.isEmpty == NO) {
      [annotation addBezierPath:inkPath];
    }
  }

  [page addAnnotation:annotation];
  [self.inkAnnotations addObject:annotation];

  // 获取当前页面索引用于调试
  NSInteger pageIndex = [self.pdfDocument indexForPage:page];
  NSLog(@"[NativePDFView] 笔迹已保存到页面 %ld: 笔迹点数=%lu, 工具=%@",
        (long)pageIndex, (unsigned long)self.currentStrokePoints.count, self.currentTool);

  // 发送笔迹提交事件
  NSString *strokeId = [[NSUUID UUID] UUIDString];
  CGFloat cr, cg, cb, ca;
  [self.currentStrokeColor getRed:&cr green:&cg blue:&cb alpha:&ca];
  NSInteger argb = ((NSInteger)(ca * 255) << 24) | ((NSInteger)(cr * 255) << 16)
      | ((NSInteger)(cg * 255) << 8) | (NSInteger)(cb * 255);
  NSMutableDictionary *strokeMeta = [@{
    @"id": strokeId,
    @"color": @(argb),
    @"width": @(self.activeStrokeWidth > 0 ? self.activeStrokeWidth : self.currentStrokeWidth),
  } mutableCopy];
  if (hasPerPointWidths) {
    strokeMeta[@"widths"] = [self.currentStrokeWidths copy];
    strokeMeta[@"smoothing"] = @(ZIInkParamsFromToolConfig(self.toolConfigDictionary,
                                                           self.currentStrokeWidth).smoothing);
  }
  NSData *metaData = [NSJSONSerialization dataWithJSONObject:strokeMeta options:0 error:NULL];
  if (metaData) {
    annotation.contents = [[NSString alloc] initWithData:metaData encoding:NSUTF8StringEncoding];
  }
  [self sendStrokeCommittedEvent:strokeId];
  [self sendHistoryStateChangeEvent];
  annotation.userName = strokeId; // Use userName (/T key) to store a unique ID


  // 清理
  [self.currentStrokeLayer removeFromSuperlayer];
  self.currentStrokeLayer = nil;
  self.currentStrokePath = nil;
  self.lastStrokeIntensity = 1.0;
  self.activeStrokeWidth = 0;
  self.lastStrokePoint = CGPointZero;
  [self.currentStrokePoints removeAllObjects];
  [self.currentStrokeWidths removeAllObjects];
}

// 橡皮擦操作
- (void)startErasingAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  NSLog(@"[NativePDFView] Started erasing at (%.2f, %.2f)", point.x, point.y);
  self.currentEraserPage = page;
  [self.annotationsToRemove removeAllObjects];
  [self eraseNearPoint:point onPage:page];
}

- (void)continueErasingToPoint:(CGPoint)point
{
  if (self.currentEraserPage) {
    [self eraseNearPoint:point onPage:self.currentEraserPage];
  }
}

- (void)endErasingOnPage:(PDFPage *)page
{
  NSLog(@"[NativePDFView] Ended erasing, removed %lu annotations", (unsigned long)self.annotationsToRemove.count);
  [self.annotationsToRemove removeAllObjects];
  self.currentEraserPage = nil;
}

- (void)eraseNearPoint:(CGPoint)point onPage:(PDFPage *)page
{
  if (!page) return;

  // 橡皮擦半径
  CGFloat eraserRadius = self.currentStrokeWidth * 3;

  // 检查所有墨迹注释
  NSArray *annotations = [page.annotations copy];
  for (PDFAnnotation *annotation in annotations) {
    if ([annotation.type isEqualToString:PDFAnnotationSubtypeInk]) {
      // 避免重复删除
      if ([self.annotationsToRemove containsObject:annotation]) {
        continue;
      }

      // 获取注释的路径点：/Inklist 是「数组的数组」（每条笔画一个点数组）
      NSArray *inkLists = [annotation valueForAnnotationKey:PDFAnnotationKeyInklist];
      NSArray *inkPoints = nil;
      if ([inkLists isKindOfClass:[NSArray class]] && inkLists.count > 0) {
        id first = inkLists.firstObject;
        inkPoints = [first isKindOfClass:[NSArray class]] ? first : inkLists;
      }
      if (!inkPoints || inkPoints.count == 0) {
        continue;
      }

      // 检查橡皮擦点是否与注释路径相交
      BOOL shouldErase = NO;

      // 方法1: 检查点是否在注释边界内且距离路径足够近
      CGRect annotationBounds = annotation.bounds;
      if (CGRectContainsPoint(annotationBounds, point)) {
        // 计算点到路径的最短距离
        CGFloat minDistance = CGFLOAT_MAX;

        for (NSInteger i = 0; i < inkPoints.count - 1; i++) {
          CGPoint p1 = [inkPoints[i] CGPointValue];
          CGPoint p2 = [inkPoints[i + 1] CGPointValue];

          CGFloat distance = [self distanceFromPoint:point toLineSegmentFrom:p1 to:p2];
          minDistance = MIN(minDistance, distance);
        }

        if (minDistance <= eraserRadius) {
          shouldErase = YES;
        }
      }

      // 方法2: 如果注释边界与橡皮擦区域相交，也考虑删除
      if (!shouldErase) {
        CGRect eraserRect = CGRectMake(point.x - eraserRadius, point.y - eraserRadius,
                                     eraserRadius * 2, eraserRadius * 2);
        if (CGRectIntersectsRect(annotationBounds, eraserRect)) {
          // 对于相交的注释，检查是否有足够的重叠
          CGRect intersection = CGRectIntersection(annotationBounds, eraserRect);
          CGFloat intersectionArea = intersection.size.width * intersection.size.height;
          CGFloat annotationArea = annotationBounds.size.width * annotationBounds.size.height;

          if (intersectionArea > annotationArea * 0.3) { // 30%重叠就删除
            shouldErase = YES;
          }
        }
      }

      if (shouldErase) {
        // PDFKit 没有“局部擦除”API：命中中段时把一条墨迹拆成左右两段，
        // 只有整条都在橡皮范围内才整条删除。形状（填充/直线）仍整条删除。
        if ([self splitInkAnnotation:annotation atPoint:point radius:eraserRadius page:page]) {
          [self.annotationsToRemove addObject:annotation];
        } else {
          [page removeAnnotation:annotation];
          [self.annotationsToRemove addObject:annotation];
        }
        NSLog(@"[NativePDFView] Erased annotation at (%.2f, %.2f)", point.x, point.y);
      }
    }
  }
}

/**
 * 局部擦除：按橡皮圆把一条墨迹的点序列切成若干连续段，每段 >=2 点就重建为
 * 一条新注释。返回 YES 表示已处理（源注释已被移除/替换）。
 *
 * widths 与点一一对应；旧记录没有 widths 时用源注释的 border 宽度补齐，
 * 保证拆出来的两段外观与原来一致。
 */
- (BOOL)splitInkAnnotation:(PDFAnnotation *)annotation
                   atPoint:(CGPoint)point
                    radius:(CGFloat)radius
                      page:(PDFPage *)page
{
  if (!annotation || !page) return NO;

  NSArray *inkLists = [annotation valueForAnnotationKey:PDFAnnotationKeyInklist];
  if (![inkLists isKindOfClass:[NSArray class]] || inkLists.count == 0) return NO;
  NSArray *inkPoints = inkLists.firstObject;
  if (![inkPoints isKindOfClass:[NSArray class]] || inkPoints.count < 4) return NO;

  NSDictionary *meta = nil;
  if ([annotation.contents isKindOfClass:[NSString class]] && annotation.contents.length > 0) {
    meta = [NSJSONSerialization JSONObjectWithData:[annotation.contents dataUsingEncoding:NSUTF8StringEncoding]
                                           options:0 error:NULL];
  }
  if (meta[@"fill"] || meta[@"shape"]) return NO; // 形状不做拆分

  NSArray *savedWidths = [meta[@"widths"] isKindOfClass:[NSArray class]] ? meta[@"widths"] : nil;
  if (savedWidths.count > 0 && savedWidths.count != inkPoints.count) savedWidths = nil;
  CGFloat fallbackWidth = annotation.border ? MAX(0.5, annotation.border.lineWidth) : self.currentStrokeWidth;

  // 标记每个点是否落在橡皮圆内；同时记录最近点，避免“圆刚好在两段之间”漏擦。
  NSUInteger count = inkPoints.count;
  BOOL *erased = calloc(count, sizeof(BOOL));
  if (!erased) return NO;
  NSInteger nearest = -1;
  CGFloat nearestDistance = CGFLOAT_MAX;
  for (NSUInteger i = 0; i < count; i++) {
    CGPoint p = [inkPoints[i] CGPointValue];
    CGFloat halfWidth = (savedWidths ? [savedWidths[i] doubleValue] : fallbackWidth) * 0.5;
    CGFloat d = hypot(p.x - point.x, p.y - point.y);
    if (d < nearestDistance) { nearestDistance = d; nearest = (NSInteger)i; }
    if (d <= radius + halfWidth) erased[i] = YES;
  }
  if (nearest >= 0 && nearestDistance <= radius) erased[nearest] = YES;

  // 生成连续未命中段。
  NSMutableArray<NSArray<NSNumber *> *> *runs = [NSMutableArray array];
  NSMutableArray<NSNumber *> *current = [NSMutableArray array];
  for (NSUInteger i = 0; i < count; i++) {
    if (erased[i]) {
      if (current.count > 0) { [runs addObject:[current copy]]; [current removeAllObjects]; }
    } else {
      [current addObject:@(i)];
    }
  }
  if (current.count > 0) [runs addObject:[current copy]];
  free(erased);

  BOOL removedAnything = NO;
  for (NSArray<NSNumber *> *run in runs) {
    if (removedAnything) break;
    if (run.count != count) removedAnything = YES;
  }
  if (!removedAnything) return NO;

  [page removeAnnotation:annotation];

  for (NSArray<NSNumber *> *run in runs) {
    if (run.count < 2) continue;

    NSMutableArray<NSValue *> *points = [NSMutableArray arrayWithCapacity:run.count];
    NSMutableArray<NSNumber *> *widths = [NSMutableArray arrayWithCapacity:run.count];
    CGFloat maxWidth = 0;
    CGRect bounds = CGRectNull;
    for (NSNumber *indexNumber in run) {
      NSUInteger index = indexNumber.unsignedIntegerValue;
      CGPoint p = [inkPoints[index] CGPointValue];
      [points addObject:[NSValue valueWithCGPoint:p]];
      CGFloat w = savedWidths ? [savedWidths[index] doubleValue] : fallbackWidth;
      [widths addObject:@(w)];
      maxWidth = MAX(maxWidth, w);
      bounds = CGRectIsNull(bounds) ? CGRectMake(p.x, p.y, 0, 0) : CGRectUnion(bounds, CGRectMake(p.x, p.y, 0, 0));
    }

    Class annotationClass = [ZIVariableInkAnnotation class];
    PDFAnnotation *replacement = [[annotationClass alloc] initWithBounds:CGRectInset(bounds, -maxWidth, -maxWidth)
                                                                forType:PDFAnnotationSubtypeInk
                                                        withProperties:nil];
    replacement.color = annotation.color;
    PDFBorder *border = [[PDFBorder alloc] init];
    border.lineWidth = maxWidth;
    replacement.border = border;
    [replacement setValue:@[points] forAnnotationKey:PDFAnnotationKeyInklist];

    NSMutableDictionary *replacementMeta = [@{
      @"id": [[NSUUID UUID] UUIDString],
      @"color": @0,
      @"width": @(maxWidth),
      @"widths": widths,
    } mutableCopy];
    if (meta[@"smoothing"] != nil) replacementMeta[@"smoothing"] = meta[@"smoothing"];
    NSData *data = [NSJSONSerialization dataWithJSONObject:replacementMeta options:0 error:NULL];
    if (data) replacement.contents = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    replacement.userName = replacementMeta[@"id"];

    [page addAnnotation:replacement];
    [self.inkAnnotations addObject:replacement];
  }
  [self.inkAnnotations removeObject:annotation];
  return YES;
}

// 计算点到线段的最短距离
- (CGFloat)distanceFromPoint:(CGPoint)point toLineSegmentFrom:(CGPoint)start to:(CGPoint)end
{
  CGPoint line = CGPointMake(end.x - start.x, end.y - start.y);
  CGPoint pointToStart = CGPointMake(point.x - start.x, point.y - start.y);

  CGFloat lineLengthSquared = line.x * line.x + line.y * line.y;

  if (lineLengthSquared == 0) {
    // 线段退化为点
    return sqrt(pointToStart.x * pointToStart.x + pointToStart.y * pointToStart.y);
  }

  CGFloat t = MAX(0, MIN(1, (pointToStart.x * line.x + pointToStart.y * line.y) / lineLengthSquared));

  CGPoint projection = CGPointMake(start.x + t * line.x, start.y + t * line.y);
  CGPoint diff = CGPointMake(point.x - projection.x, point.y - projection.y);

  return sqrt(diff.x * diff.x + diff.y * diff.y);
}

// 文本输入操作
- (void)startTextInputAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  NSLog(@"[NativePDFView] Started text input at (%.2f, %.2f)", point.x, point.y);

  self.textInputPage = page;
  self.textInputPoint = point;

  // 创建文本输入框
  CGFloat width = 200;
  CGFloat height = 100;
  CGRect textFrame = CGRectMake(point.x, point.y, width, height);

  self.textInputView = [[UITextView alloc] initWithFrame:textFrame];
  self.textInputView.delegate = self;
  self.textInputView.font = [UIFont systemFontOfSize:16];
  self.textInputView.textColor = self.currentStrokeColor;
  self.textInputView.backgroundColor = [[UIColor whiteColor] colorWithAlphaComponent:0.9];
  self.textInputView.layer.borderColor = self.currentStrokeColor.CGColor;
  self.textInputView.layer.borderWidth = 2.0;
  self.textInputView.layer.cornerRadius = 4.0;
  self.textInputView.returnKeyType = UIReturnKeyDone;

  [self.pdfView addSubview:self.textInputView];
  [self.textInputView becomeFirstResponder];
}

- (void)endTextInputAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  if (!self.textInputView || !self.textInputPage) {
    return;
  }

  NSString *text = self.textInputView.text;
  NSLog(@"[NativePDFView] Ended text input: %@", text);

  if (text.length > 0) {
    // 将屏幕坐标转换为PDF页面坐标
    CGPoint pagePoint = [self.pdfView convertPoint:self.textInputPoint toPage:self.textInputPage];

    // 创建文本注释
    CGRect textBounds = CGRectMake(pagePoint.x, pagePoint.y, 200, 100);
    PDFAnnotation *annotation = [[PDFAnnotation alloc] initWithBounds:textBounds
                                                            forType:PDFAnnotationSubtypeFreeText
                                                    withProperties:nil];

    // 设置文本属性
    annotation.fontColor = self.currentStrokeColor;
    annotation.color = [UIColor clearColor]; // 背景透明

    // 设置文本内容
    if ([annotation respondsToSelector:@selector(setContents:)]) {
      annotation.contents = text;
    }

    // 设置字体
    if ([annotation respondsToSelector:@selector(setFont:)]) {
      UIFont *font = [UIFont systemFontOfSize:16];
      [annotation performSelector:@selector(setFont:) withObject:font];
    }

    // 设置文本对齐
    if ([annotation respondsToSelector:@selector(setAlignment:)]) {
      [annotation performSelector:@selector(setAlignment:) withObject:@(NSTextAlignmentLeft)];
    }

    [self.textInputPage addAnnotation:annotation];
    NSLog(@"[NativePDFView] Added text annotation: %@ at (%.2f, %.2f)", text, pagePoint.x, pagePoint.y);

    // 发送笔迹提交事件
    NSString *strokeId = [[NSUUID UUID] UUIDString];
    [self sendStrokeCommittedEvent:strokeId];
    [self sendHistoryStateChangeEvent];
  }

  // 清理文本输入框
  [self.textInputView removeFromSuperview];
  self.textInputView = nil;
  self.textInputPage = nil;
}

// UITextViewDelegate
- (BOOL)textView:(UITextView *)textView shouldChangeTextInRange:(NSRange)range replacementText:(NSString *)text
{
  if ([text isEqualToString:@"\n"]) {
    [textView resignFirstResponder];
    [self endTextInputAtPoint:self.textInputPoint onPage:self.textInputPage];
    return NO;
  }
  return YES;
}

// 选择操作（套索）
- (void)startSelectionAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  NSLog(@"[NativePDFView] Started lasso selection at (%.2f, %.2f)", point.x, point.y);

  self.lassoPage = page;
  self.lassoPath = [UIBezierPath bezierPath];
  [self.lassoPath moveToPoint:point];

  // 创建套索可视化层
  self.lassoLayer = [CAShapeLayer layer];
  self.lassoLayer.strokeColor = [UIColor blueColor].CGColor;
  self.lassoLayer.fillColor = [[UIColor blueColor] colorWithAlphaComponent:0.1].CGColor;
  self.lassoLayer.lineWidth = 2.0;
  self.lassoLayer.lineDashPattern = @[@5, @3]; // 虚线

  [self.pdfView.layer addSublayer:self.lassoLayer];
}

- (void)continueSelectionToPoint:(CGPoint)point
{
  if (!self.lassoPath) return;

  [self.lassoPath addLineToPoint:point];
  self.lassoLayer.path = self.lassoPath.CGPath;
}

- (void)endSelectionAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  if (!self.lassoPath || !self.lassoPage) return;

  // 闭合套索路径
  [self.lassoPath closePath];
  self.lassoLayer.path = self.lassoPath.CGPath;

  NSLog(@"[NativePDFView] Ended lasso selection");

  // 查找套索内的注释
  [self.selectedAnnotations removeAllObjects];
  NSArray *annotations = [self.lassoPage.annotations copy];

  for (PDFAnnotation *annotation in annotations) {
    if ([annotation.type isEqualToString:PDFAnnotationSubtypeInk]) {
      // 检查注释是否与套索路径相交
      BOOL isSelected = [self isAnnotationSelected:annotation byLassoPath:self.lassoPath];

      if (isSelected) {
        [self.selectedAnnotations addObject:annotation];
        NSLog(@"[NativePDFView] Selected annotation");
      }
    }
  }

  NSLog(@"[NativePDFView] Selected %lu annotations", (unsigned long)self.selectedAnnotations.count);

  // 高亮显示选中的注释
  if (self.selectedAnnotations.count > 0) {
    self.lassoLayer.strokeColor = [UIColor greenColor].CGColor;
    self.lassoLayer.fillColor = [[UIColor greenColor] colorWithAlphaComponent:0.2].CGColor;

    // 为选中的注释添加高亮效果
    for (PDFAnnotation *annotation in self.selectedAnnotations) {
      [self highlightAnnotation:annotation];
    }
    // 保持选中状态，直到用户执行下一步操作
    // 上报给 JS：工具栏的选中操作条（删除/复制/完成）依赖这条回路，
    // 此前只在本机高亮 3 秒，JS 完全不知道用户选中了什么。
    [self emitStrokesSelected];
  } else {
    // 没有选中任何内容，立即清除套索
    [self clearSelection];
    [self emitStrokesSelected];
  }
}

// 检查注释是否被套索选中
- (BOOL)isAnnotationSelected:(PDFAnnotation *)annotation byLassoPath:(UIBezierPath *)lassoPath
{
  CGRect bounds = annotation.bounds;

  // 方法1: 检查注释中心点是否在套索内
  CGPoint center = CGPointMake(CGRectGetMidX(bounds), CGRectGetMidY(bounds));
  if ([lassoPath containsPoint:center]) {
    return YES;
  }

  // 方法2: 检查注释的四个角点
  CGPoint topLeft = CGPointMake(bounds.origin.x, bounds.origin.y);
  CGPoint topRight = CGPointMake(bounds.origin.x + bounds.size.width, bounds.origin.y);
  CGPoint bottomLeft = CGPointMake(bounds.origin.x, bounds.origin.y + bounds.size.height);
  CGPoint bottomRight = CGPointMake(bounds.origin.x + bounds.size.width, bounds.origin.y + bounds.size.height);

  int pointsInside = 0;
  if ([lassoPath containsPoint:topLeft]) pointsInside++;
  if ([lassoPath containsPoint:topRight]) pointsInside++;
  if ([lassoPath containsPoint:bottomLeft]) pointsInside++;
  if ([lassoPath containsPoint:bottomRight]) pointsInside++;

  // 如果超过一半的角点在套索内，则认为被选中
  return pointsInside >= 2;
}

// 高亮显示选中的注释
- (void)highlightAnnotation:(PDFAnnotation *)annotation
{
  // 创建高亮层
  CAShapeLayer *highlightLayer = [CAShapeLayer layer];
  highlightLayer.strokeColor = [UIColor yellowColor].CGColor;
  highlightLayer.fillColor = [[UIColor yellowColor] colorWithAlphaComponent:0.2].CGColor;
  highlightLayer.lineWidth = 2.0;
  highlightLayer.lineDashPattern = @[@3, @3];

  // 使用注释的边界作为高亮路径
  UIBezierPath *highlightPath = [UIBezierPath bezierPathWithRect:annotation.bounds];
  highlightLayer.path = highlightPath.CGPath;

  [self.pdfView.layer addSublayer:highlightLayer];

  // 3秒后移除高亮
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    [highlightLayer removeFromSuperlayer];
  });
}

// 清除选择
- (void)clearSelection
{
  [self.lassoLayer removeFromSuperlayer];
  self.lassoLayer = nil;
  self.lassoPath = nil;
  [self.selectedAnnotations removeAllObjects];
}

// 形状工具
- (void)startShapeAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  NSLog(@"[NativePDFView] Started drawing shape: %@", self.currentShape);

  self.shapeStartPoint = point;

  // 创建形状预览层
  self.shapePreviewLayer = [CAShapeLayer layer];
  self.shapePreviewLayer.strokeColor = self.currentStrokeColor.CGColor;
  self.shapePreviewLayer.fillColor = self.shapeFillEnabled ? self.currentStrokeColor.CGColor : nil;
  self.shapePreviewLayer.lineWidth = self.currentStrokeWidth;
  self.shapePreviewLayer.lineCap = kCALineCapRound;

  [self.pdfView.layer addSublayer:self.shapePreviewLayer];
}

- (void)continueShapeToPoint:(CGPoint)point
{
  if (!self.shapePreviewLayer) return;

  UIBezierPath *shapePath = [self createShapePathFrom:self.shapeStartPoint to:point];
  self.shapePreviewLayer.path = shapePath.CGPath;
}

- (void)endShapeAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  if (!self.shapePreviewLayer || !page) return;

  NSLog(@"[NativePDFView] Ended drawing shape: %@", self.currentShape);

  // 创建最终形状路径
  UIBezierPath *shapePath = [self createShapePathFrom:self.shapeStartPoint to:point];

  // 创建PDF墨迹注释（iOS 三参 init；boundsForBox: 用消息语法取）
  CGRect mediaBox = [page boundsForBox:kPDFDisplayBoxMediaBox];
  // 填充形状用子类绘制；空心形状仍用系统 Ink 注释，避免改变既有外观。
  Class annotationClass = self.shapeFillEnabled ? [ZIFilledInkAnnotation class] : [PDFAnnotation class];
  PDFAnnotation *annotation = [[annotationClass alloc] initWithBounds:mediaBox
                                                              forType:PDFAnnotationSubtypeInk
                                                      withProperties:nil];
  annotation.color = [self.currentStrokeColor colorWithAlphaComponent:self.currentStrokeOpacity];

  // iOS 上没有 setPaths:，必须走 /Inklist 才能让形状真正显示出来
  NSArray *inkList = [self inkListFromBezierPath:shapePath];
  if (inkList.count > 0) {
    [annotation setValue:inkList forAnnotationKey:PDFAnnotationKeyInklist];
    annotation.bounds = CGRectInset(shapePath.bounds, -self.currentStrokeWidth, -self.currentStrokeWidth);
  }

  [page addAnnotation:annotation];
  [self.inkAnnotations addObject:annotation];

  // 清理预览层
  [self.shapePreviewLayer removeFromSuperlayer];
  self.shapePreviewLayer = nil;

  // 把 id/颜色/线宽/填充标志落到 contents：导出再导入后仍知道这条是填充形状。
  NSString *strokeId = [[NSUUID UUID] UUIDString];
  UIColor *color = self.currentStrokeColor;
  CGFloat r, g, b, a;
  [color getRed:&r green:&g blue:&b alpha:&a];
  NSData *meta = [NSJSONSerialization dataWithJSONObject:@{
    @"id": strokeId,
    @"color": @((int)(((int)(a * 255) << 24) | ((int)(r * 255) << 16) | ((int)(g * 255) << 8) | (int)(b * 255))),
    @"width": @(self.currentStrokeWidth),
    @"fill": @(self.shapeFillEnabled),
    @"shape": self.currentShape ?: @"line"
  } options:0 error:NULL];
  if (meta) {
    annotation.contents = [[NSString alloc] initWithData:meta encoding:NSUTF8StringEncoding];
  }
  annotation.userName = strokeId;

  // 通知RN层
  [self sendStrokeCommittedEvent:strokeId];
  [self sendHistoryStateChangeEvent];
}

- (UIBezierPath *)createShapePathFrom:(CGPoint)start to:(CGPoint)end
{
  // 保留原有两参入口，形状名从当前工具配置取，调用点无需改动。
  return [self createShapePathFrom:start to:end shapeName:self.currentShape];
}

- (UIBezierPath *)createShapePathFrom:(CGPoint)start to:(CGPoint)end shapeName:(NSString *)shapeName
{
  NSString *shape = shapeName.length > 0 ? shapeName : @"line";
  UIBezierPath *path = [UIBezierPath bezierPath];
  path.lineWidth = self.currentStrokeWidth;
  path.lineCapStyle = kCGLineCapRound;
  path.lineJoinStyle = kCGLineJoinRound;

  // 全部按「起止点包围盒」归一化描述，与 Android NativePagedNoteView.updateShapePath
  // 的几何逐支对齐：同一形状在两端必须落在同一位置，否则跨端注记会错位。
  CGFloat left = MIN(start.x, end.x);
  CGFloat right = MAX(start.x, end.x);
  CGFloat top = MIN(start.y, end.y);
  CGFloat bottom = MAX(start.y, end.y);
  CGFloat w = right - left;
  CGFloat h = bottom - top;
  CGFloat midX = (start.x + end.x) / 2.0;
  CGFloat midY = (start.y + end.y) / 2.0;

  if ([shape isEqualToString:@"line"]) {
    [path moveToPoint:start];
    [path addLineToPoint:end];
  } else if ([shape isEqualToString:@"rectangle"]) {
    [path appendPath:[UIBezierPath bezierPathWithRect:CGRectMake(left, top, w, h)]];
  } else if ([shape isEqualToString:@"rounded_rect"]) {
    [path appendPath:[UIBezierPath bezierPathWithRoundedRect:CGRectMake(left, top, w, h) cornerRadius:16.0]];
  } else if ([shape isEqualToString:@"circle"]) {
    // 圆心＝起点、半径＝起止点距离（与 Android 同一口径）。
    CGFloat radius = (CGFloat)hypot(end.x - start.x, end.y - start.y);
    [path appendPath:[UIBezierPath bezierPathWithArcCenter:start
                                                    radius:radius
                                                startAngle:0
                                                  endAngle:(CGFloat)(M_PI * 2.0)
                                                 clockwise:YES]];
  } else if ([shape isEqualToString:@"ellipse"]) {
    [path appendPath:[UIBezierPath bezierPathWithOvalInRect:CGRectMake(left, top, w, h)]];
  } else if ([shape isEqualToString:@"triangle"]) {
    [path moveToPoint:CGPointMake(midX, top)];
    [path addLineToPoint:CGPointMake(left, bottom)];
    [path addLineToPoint:CGPointMake(right, bottom)];
    [path closePath];
  } else if ([shape isEqualToString:@"diamond"]) {
    [path moveToPoint:CGPointMake(midX, top)];
    [path addLineToPoint:CGPointMake(right, midY)];
    [path addLineToPoint:CGPointMake(midX, bottom)];
    [path addLineToPoint:CGPointMake(left, midY)];
    [path closePath];
  } else if ([shape isEqualToString:@"star"]) {
    CGFloat radius = MIN(w, h) / 2.0;
    for (NSInteger i = 0; i < 5; i++) {
      CGFloat angle = (CGFloat)(i * 2.0 * M_PI / 5.0 - M_PI / 2.0);
      CGPoint p = CGPointMake(midX + radius * (CGFloat)cos(angle),
                              midY + radius * (CGFloat)sin(angle));
      if (i == 0) { [path moveToPoint:p]; } else { [path addLineToPoint:p]; }
    }
    [path closePath];
  } else if ([shape isEqualToString:@"pentagon"] ||
             [shape isEqualToString:@"hexagon"] ||
             [shape isEqualToString:@"polygon"]) {
    NSInteger sides = [shape isEqualToString:@"pentagon"] ? 5 : 6;
    CGFloat rx = w / 2.0;
    CGFloat ry = h / 2.0;
    for (NSInteger i = 0; i < sides; i++) {
      CGFloat angle = (CGFloat)(i * 2.0 * M_PI / (CGFloat)sides - M_PI / 2.0);
      CGPoint p = CGPointMake(midX + rx * (CGFloat)cos(angle),
                              midY + ry * (CGFloat)sin(angle));
      if (i == 0) { [path moveToPoint:p]; } else { [path addLineToPoint:p]; }
    }
    [path closePath];
  } else if ([shape isEqualToString:@"parallelogram"]) {
    CGFloat skew = w * 0.25;
    [path moveToPoint:CGPointMake(left + skew, top)];
    [path addLineToPoint:CGPointMake(right, top)];
    [path addLineToPoint:CGPointMake(right - skew, bottom)];
    [path addLineToPoint:CGPointMake(left, bottom)];
    [path closePath];
  } else if ([shape isEqualToString:@"arrow"] || [shape isEqualToString:@"double_arrow"]) {
    [path moveToPoint:start];
    [path addLineToPoint:end];

    CGFloat angle = (CGFloat)atan2(end.y - start.y, end.x - start.x);
    CGFloat arrowLength = 15.0;
    CGFloat arrowAngle = (CGFloat)(M_PI / 6.0);
    CGPoint head1 = CGPointMake(end.x - arrowLength * (CGFloat)cos(angle - arrowAngle),
                                end.y - arrowLength * (CGFloat)sin(angle - arrowAngle));
    CGPoint head2 = CGPointMake(end.x - arrowLength * (CGFloat)cos(angle + arrowAngle),
                                end.y - arrowLength * (CGFloat)sin(angle + arrowAngle));
    [path moveToPoint:end];
    [path addLineToPoint:head1];
    [path moveToPoint:end];
    [path addLineToPoint:head2];

    if ([shape isEqualToString:@"double_arrow"]) {
      // 双向箭头：起点一端反向再画一组，两端对称。
      CGPoint tail1 = CGPointMake(start.x + arrowLength * (CGFloat)cos(angle - arrowAngle),
                                  start.y + arrowLength * (CGFloat)sin(angle - arrowAngle));
      CGPoint tail2 = CGPointMake(start.x + arrowLength * (CGFloat)cos(angle + arrowAngle),
                                  start.y + arrowLength * (CGFloat)sin(angle + arrowAngle));
      [path moveToPoint:start];
      [path addLineToPoint:tail1];
      [path moveToPoint:start];
      [path addLineToPoint:tail2];
    }
  } else if ([shape isEqualToString:@"arc"]) {
    // 半椭圆弧：与 Android addArc(rect, 180, 180) 同形，开口向下、不闭合。
    [path addArcWithCenter:CGPointMake(midX, midY)
                    radius:MAX(w / 2.0, 1.0)
                startAngle:(CGFloat)M_PI
                  endAngle:0
                 clockwise:NO];
  } else if ([shape isEqualToString:@"curve"]) {
    CGFloat curveOffset = (CGFloat)fabs(end.y - start.y) * 0.6;
    [path moveToPoint:start];
    [path addCurveToPoint:end
              controlPoint1:CGPointMake(midX, start.y - curveOffset)
              controlPoint2:CGPointMake(midX, end.y + curveOffset)];
  } else if ([shape isEqualToString:@"heart"]) {
    [path moveToPoint:CGPointMake(left + w / 2.0, bottom)];
    [path addCurveToPoint:CGPointMake(left + w / 2.0, top + h * 0.28)
              controlPoint1:CGPointMake(left - w * 0.1, top + h * 0.55)
              controlPoint2:CGPointMake(left + w * 0.22, top - h * 0.12)];
    [path addCurveToPoint:CGPointMake(left + w / 2.0, bottom)
              controlPoint1:CGPointMake(right - w * 0.22, top - h * 0.12)
              controlPoint2:CGPointMake(right + w * 0.1, top + h * 0.55)];
    [path closePath];
  } else if ([shape isEqualToString:@"cloud"]) {
    // 云朵：五段三次贝塞尔围成的闭合轮廓（填充与描边都成立）。
    [path moveToPoint:CGPointMake(left + w * 0.20, bottom)];
    [path addCurveToPoint:CGPointMake(left + w * 0.18, top + h * 0.48)
              controlPoint1:CGPointMake(left + w * 0.02, bottom)
              controlPoint2:CGPointMake(left, top + h * 0.55)];
    [path addCurveToPoint:CGPointMake(left + w * 0.46, top + h * 0.28)
              controlPoint1:CGPointMake(left + w * 0.08, top + h * 0.22)
              controlPoint2:CGPointMake(left + w * 0.34, top + h * 0.10)];
    [path addCurveToPoint:CGPointMake(left + w * 0.84, top + h * 0.34)
              controlPoint1:CGPointMake(left + w * 0.56, top + h * 0.02)
              controlPoint2:CGPointMake(left + w * 0.86, top + h * 0.06)];
    [path addCurveToPoint:CGPointMake(left + w * 0.80, bottom)
              controlPoint1:CGPointMake(right, top + h * 0.40)
              controlPoint2:CGPointMake(right, top + h * 0.78)];
    [path closePath];
  } else if ([shape isEqualToString:@"speech_bubble"]) {
    // 对话框：圆角气泡 + 左下拖出的尖角（两条闭合轮廓，填充时叠成一个气球）。
    CGFloat bodyBottom = top + h * 0.72;
    CGFloat cornerRadius = MIN(w, h * 0.72) * 0.18;
    [path appendPath:[UIBezierPath bezierPathWithRoundedRect:CGRectMake(left, top, w, h * 0.72)
                                               cornerRadius:cornerRadius]];
    [path moveToPoint:CGPointMake(left + w * 0.28, bodyBottom - 1.0)];
    [path addLineToPoint:CGPointMake(left + w * 0.20, bottom)];
    [path addLineToPoint:CGPointMake(left + w * 0.48, bodyBottom - 1.0)];
    [path closePath];
  } else if ([shape isEqualToString:@"callout"]) {
    // 标注：直角框 + 右下引线尖角，与对话框（圆角、左侧尖角）形态可区分。
    CGFloat bodyBottom = top + h * 0.72;
    [path appendPath:[UIBezierPath bezierPathWithRect:CGRectMake(left, top, w, h * 0.72)]];
    [path moveToPoint:CGPointMake(right - w * 0.38, bodyBottom - 1.0)];
    [path addLineToPoint:CGPointMake(right, bottom)];
    [path addLineToPoint:CGPointMake(right - w * 0.12, bodyBottom - 1.0)];
    [path closePath];
  } else {
    // 未知形状：明确告警后回落成直线（与 Android Log.w 一致），不再静默。
    NSLog(@"[NativePagedNoteView] 未实现的形状 %@，已回落到直线；请检查 JS 形状清单与本方法分支是否同步", shape);
    [path moveToPoint:start];
    [path addLineToPoint:end];
  }

  return path;
}

// 激光笔工具
- (void)startLaserAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  NSLog(@"[NativePDFView] Started laser pointer");

  // 创建激光笔路径
  self.currentStrokePath = [UIBezierPath bezierPath];
  [self.currentStrokePath moveToPoint:point];

  // 创建激光笔可视化层（红色，半透明）
  self.laserLayer = [CAShapeLayer layer];
  self.laserLayer.strokeColor = [UIColor redColor].CGColor;
  self.laserLayer.fillColor = nil;
  self.laserLayer.lineWidth = self.currentStrokeWidth * 2;
  self.laserLayer.lineCap = kCALineCapRound;
  self.laserLayer.lineJoin = kCALineJoinRound;
  self.laserLayer.opacity = 0.8;

  [self.pdfView.layer addSublayer:self.laserLayer];
}

- (void)continueLaserToPoint:(CGPoint)point
{
  if (!self.currentStrokePath || !self.laserLayer) return;

  [self.currentStrokePath addLineToPoint:point];
  self.laserLayer.path = self.currentStrokePath.CGPath;
}

- (void)endLaserOnPage:(PDFPage *)page
{
  if (!self.laserLayer) return;

  NSLog(@"[NativePDFView] Ended laser pointer, fading out...");

  // 创建激光笔淡出动画
  CABasicAnimation *fadeAnimation = [CABasicAnimation animationWithKeyPath:@"opacity"];
  fadeAnimation.fromValue = @(0.8);
  fadeAnimation.toValue = @(0.0);
  fadeAnimation.duration = 3.0;
  fadeAnimation.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];

  // 添加发光效果
  CABasicAnimation *glowAnimation = [CABasicAnimation animationWithKeyPath:@"shadowOpacity"];
  glowAnimation.fromValue = @(0.5);
  glowAnimation.toValue = @(0.0);
  glowAnimation.duration = 3.0;

  // 添加路径动画（激光笔路径逐渐变细）
  CABasicAnimation *lineWidthAnimation = [CABasicAnimation animationWithKeyPath:@"lineWidth"];
  lineWidthAnimation.fromValue = @(self.currentStrokeWidth * 2);
  lineWidthAnimation.toValue = @(1.0);
  lineWidthAnimation.duration = 3.0;

  // 应用动画
  [self.laserLayer addAnimation:fadeAnimation forKey:@"fadeOut"];
  [self.laserLayer addAnimation:glowAnimation forKey:@"glowOut"];
  [self.laserLayer addAnimation:lineWidthAnimation forKey:@"lineWidthOut"];

  // 动画完成后清理
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    [self.laserLayer removeFromSuperlayer];
    self.laserLayer = nil;
    self.currentStrokePath = nil;
  });
}

// 保持原有的方法名以兼容现有代码
- (void)startStrokeAtPoint:(CGPoint)point onPage:(PDFPage *)page
{
  [self startDrawingAtPoint:point onPage:page];
}

- (void)continueStrokeToPoint:(CGPoint)point
{
  [self continueDrawingToPoint:point];
  [self updateFPS];
}

- (void)endStrokeOnPage:(PDFPage *)page
{
  [self endDrawingOnPage:page];
}

// MARK: - Public Methods (从 RN 调用)

- (NSString *)addStrokeWithPoints:(NSArray *)points color:(NSString *)color width:(CGFloat)width
{
  // 解析颜色
  self.currentStrokeColor = [self colorFromHexString:color];
  self.currentStrokeWidth = width;

  // 获取当前页面
  PDFPage *page = self.pdfView.currentPage;
  if (!page || points.count < 2) return nil;

  // 创建路径
  UIBezierPath *path = [UIBezierPath bezierPath];
  path.lineWidth = width;
  path.lineCapStyle = kCGLineCapRound;
  path.lineJoinStyle = kCGLineJoinRound;

  for (NSInteger i = 0; i < points.count; i++) {
    NSDictionary *pointDict = points[i];
    CGFloat x = [pointDict[@"x"] doubleValue];
    CGFloat y = [pointDict[@"y"] doubleValue];
    CGPoint point = CGPointMake(x, y);

    if (i == 0) {
      [path moveToPoint:point];
    } else {
      [path addLineToPoint:point];
    }
  }

  // 创建 PDF 注释（iOS 三参 init；boundsForBox: 用消息语法取）
  CGRect mediaBox = [page boundsForBox:kPDFDisplayBoxMediaBox];
  PDFAnnotation *annotation = [[PDFAnnotation alloc] initWithBounds:mediaBox
                                                            forType:PDFAnnotationSubtypeInk
                                                    withProperties:nil];
  annotation.color = [self.currentStrokeColor colorWithAlphaComponent:self.currentStrokeOpacity];

  // 同上：iOS 用 /Inklist；没有这一步笔迹不会出现在页面上
  NSArray *inkList = [self inkListFromBezierPath:path];
  if (inkList.count > 0) {
    [annotation setValue:inkList forAnnotationKey:PDFAnnotationKeyInklist];
    annotation.bounds = CGRectInset(path.bounds, -self.currentStrokeWidth, -self.currentStrokeWidth);
  }

  [page addAnnotation:annotation];
  [self.inkAnnotations addObject:annotation];

  NSString *strokeId = [[NSUUID UUID] UUIDString];

  // 标识落在 contents 上，并且写成 JSON 字符串。
  // 必须与 importAnnotations 的读法一致：importAnnotations 会拿 contents 去
  // NSJSONSerialization 解析出 strokeId/color/width，若这里塞裸 UUID，
  // 那一侧就会解析失败并把笔迹整条丢掉 —— 也就是「画完 → 保存 → 再打开，
  // 墨迹没了」。套索选中操作按 id 匹配注释，也依赖这个字段。
  NSMutableDictionary *strokeMeta = [@{
    @"id": strokeId,
    @"color": color ?: @"#000000",
    @"width": @(width),
  } mutableCopy];
  NSData *metaData = [NSJSONSerialization dataWithJSONObject:strokeMeta options:0 error:NULL];
  if (metaData) {
    annotation.contents = [[NSString alloc] initWithData:metaData encoding:NSUTF8StringEncoding];
  }

  // 落笔也要进撤销栈，否则「画一笔 → 橡皮擦/删除 → 撤销」会退到更早的快照，
  // 连刚画的那一笔一起被吃掉（分页/无限画布都是每笔入栈）。
  if (self.inkAnnotations.count > 0) {
    [self.undoStack addObject:[self.inkAnnotations copy]];
    [self.redoStack removeAllObjects];
  }

  return strokeId;
}

- (BOOL)exportPDFToPath:(NSString *)outputPath
{
  if (!self.pdfDocument) return NO;

  NSURL *url = [NSURL fileURLWithPath:outputPath];
  BOOL ok = [self.pdfDocument writeToURL:url];
  if (ok) {
    [self emitExportCompleteWithOutputPath:outputPath];
  }
  return ok;
}

/**
 * 协议形态的导出（工具栏 exportAnnotations）。
 *
 * payloadJson 是 JS 侧的 JSON 载荷，**不是路径**。这里自己挑一个临时文件把当前
 * PDF 落盘，然后无条件发 onExportComplete（成功时带上真实 outputPath，失败时
 * 带空串 + success:NO），不再让「写文件失败」把整条回调吞掉。
 *
 * 与分页/无限画布的口径一致：**导出首先是「把注释数据交给 JS」，写文件是附带产物**。
 */
- (void)exportAnnotations:(NSString *)payloadJson
{
  if (!self.pdfDocument) {
    if (self.onExportComplete) {
      self.onExportComplete(@{
        @"outputPath": @"",
        @"annotationsData": @"",
        @"success": @NO,
        @"error": @"PDF 尚未加载",
      });
    }
    return;
  }

  NSString *outputPath = [NSTemporaryDirectory()
      stringByAppendingPathComponent:[NSString stringWithFormat:@"zeroisle-pdf-export-%@.pdf",
                                                                [[NSUUID UUID] UUIDString]]];
  BOOL ok = [self.pdfDocument writeToURL:[NSURL fileURLWithPath:outputPath]];

  // payload 里可能带 outputPath 之类的提示，但协议上不强制；保留日志便于排查。
  NSLog(@"[NativePDFView] exportAnnotations 落盘%@: %@",
        ok ? @"成功" : @"失败", ok ? outputPath : @"(无)");

  [self emitExportCompleteWithOutputPath:(ok ? outputPath : @"")];
}

// 导出完成事件：序列化所有墨迹注释为 JSON 并发送
- (void)emitExportCompleteWithOutputPath:(NSString *)outputPath
{
  if (!self.onExportComplete || !self.pdfDocument) return;

  @try {
    // 构建 { totalPages, pages: [{ page, strokes: [...] }] }
    NSMutableDictionary *annotationsData = [NSMutableDictionary dictionary];
    annotationsData[@"version"] = @"1.0";
    annotationsData[@"totalPages"] = @(self.pdfDocument.pageCount);

    NSMutableArray *pagesArray = [NSMutableArray array];
    NSMutableArray *pageAnnCounts = [NSMutableArray array];
    NSMutableArray *pageTypes = [NSMutableArray array];
    for (NSInteger pageIndex = 0; pageIndex < self.pdfDocument.pageCount; pageIndex++) {
      PDFPage *page = [self.pdfDocument pageAtIndex:pageIndex];
      NSArray<PDFAnnotation *> *anns = page.annotations;
      NSMutableArray *strokesArray = [NSMutableArray array];
      [pageAnnCounts addObject:@(anns.count)];
      NSMutableArray *types = [NSMutableArray array];
      for (PDFAnnotation *dbgAnn in anns) {
        [types addObject:(dbgAnn.type.length > 0 ? dbgAnn.type : @"<nil>")];
      }
      [pageTypes addObject:types];

      for (PDFAnnotation *ann in anns) {
        if (![ann.type isEqualToString:PDFAnnotationSubtypeInk]) continue;

        // 颜色（ARGB转int，与Android一致）
        UIColor *color = ann.color ?: [UIColor blackColor];
        CGFloat r, g, b, a; [color getRed:&r green:&g blue:&b alpha:&a];
        int argb = ((int)(a*255) << 24) | ((int)(r*255) << 16) | ((int)(g*255) << 8) | (int)(b*255);

        // 线宽
        CGFloat width = ann.border ? ann.border.lineWidth : self.currentStrokeWidth;

        // 从 InkList 读取点，序列化为 "x1,y1,x2,y2,..."
        NSArray *inkList = [ann valueForAnnotationKey:@"/InkList"]; // 数组(数组点)
        NSMutableString *pathData = [NSMutableString string];
        if ([inkList isKindOfClass:[NSArray class]] && inkList.count > 0) {
          // 取第一条路径
          NSArray *pts = inkList.firstObject;
          BOOL first = YES;
          for (NSValue *v in pts) {
            CGPoint pt = [v CGPointValue];
            if (!first) [pathData appendString:@","];
            [pathData appendFormat:@"%.2f,%.2f", pt.x, pt.y];
            first = NO;
          }
        }

        NSMutableDictionary *strokeObj = [NSMutableDictionary dictionary];
        // 导出必须复用这条注释自己的 id（存在 contents 上），不能现生成一个：
        // 现生成会让「导出 → 再导入」之后 id 全变，套索选中的回调与随后的
        // 删除/复制/移动按 id 匹配就全部落空（选中态与笔迹对不上）。
        NSString *exportId = [self strokeIdentifierForAnnotation:ann];
        strokeObj[@"id"] = exportId.length > 0 ? exportId : [[NSUUID UUID] UUIDString];
        strokeObj[@"toolType"] = self.currentTool ?: @"pen";
        strokeObj[@"color"] = @(argb);
        strokeObj[@"strokeWidth"] = @(width);
        strokeObj[@"alpha"] = @((int)(a*255));
        strokeObj[@"pathData"] = pathData;

        // 填充标志随 JSON 一起走；PDF 文件本身只存描边，应用内重开靠这份数据还原。
        id rawContents = ann.contents;
        if ([rawContents isKindOfClass:[NSString class]] && [(NSString *)rawContents length] > 0) {
          NSData *metaData = [(NSString *)rawContents dataUsingEncoding:NSUTF8StringEncoding];
          NSDictionary *meta = [NSJSONSerialization JSONObjectWithData:metaData options:0 error:NULL];
          if ([meta isKindOfClass:[NSDictionary class]]) {
            if (meta[@"fill"] != nil) strokeObj[@"fill"] = @([meta[@"fill"] boolValue]);
            if (meta[@"shape"] != nil) strokeObj[@"shape"] = meta[@"shape"];
            if ([meta[@"widths"] isKindOfClass:[NSArray class]]) {
              strokeObj[@"widths"] = meta[@"widths"];
              if (meta[@"smoothing"] != nil) strokeObj[@"smoothing"] = meta[@"smoothing"];
            }
          }
        }

        [strokesArray addObject:strokeObj];
      }

      [pagesArray addObject:@{ @"page": @(pageIndex), @"strokes": strokesArray }];
    }

    annotationsData[@"pages"] = pagesArray;
    // 临时诊断（定位「导出 0 条」用，定位后必须去掉）
    annotationsData[@"debug"] = @{
      @"inkAnnotations": @(self.inkAnnotations.count),
      @"pageAnnCounts": pageAnnCounts,
      @"pageTypes": pageTypes,
    };

    NSError *err = nil;
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:annotationsData options:0 error:&err];
    NSString *jsonStr = err ? @"" : [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];

    self.onExportComplete(@{
      @"outputPath": outputPath ?: @"",
      @"annotationsData": jsonStr ?: @"",
      @"success": @YES
    });
  } @catch (NSException *exception) {
    if (self.onExportComplete) {
      self.onExportComplete(@{ @"outputPath": outputPath ?: @"", @"success": @NO, @"error": exception.reason ?: @"error" });
    }
  }
}

// MARK: - PDFViewDelegate

- (void)handlePageChanged:(NSNotification *)notification
{
  if (self.onPageChange && self.pdfView.currentPage) {
    NSInteger pageIndex = [self.pdfDocument indexForPage:self.pdfView.currentPage];

    // ✅ 添加页面切换调试信息
    NSLog(@"[NativePDFView] 页面切换: %ld/%lu", (long)pageIndex, (unsigned long)self.pdfDocument.pageCount);

    // ✅ 清理当前绘制状态，避免跨页面绘制问题
    if (self.currentStrokeLayer) {
      [self.currentStrokeLayer removeFromSuperlayer];
      self.currentStrokeLayer = nil;
    }
    if (self.currentStrokePath) {
      self.currentStrokePath = nil;
    }
    if (self.currentStrokePoints) {
      [self.currentStrokePoints removeAllObjects];
    }

    self.onPageChange(@{
      @"page": @(pageIndex)
    });
  }

  // 翻页后覆盖层要重画：位图尺寸跟着新页面走（横竖混排的 PDF 尤其明显），
  // 位置也要重新锚到新页面原点。
  [self scheduleOverlayRedraw];
}

// MARK: - Utility Methods

- (UIColor *)colorFromHexString:(NSString *)hexString
{
  unsigned rgbValue = 0;
  NSScanner *scanner = [NSScanner scannerWithString:hexString];
  if ([hexString hasPrefix:@"#"]) {
    [scanner setScanLocation:1];
  }
  [scanner scanHexInt:&rgbValue];

  return [UIColor colorWithRed:((rgbValue & 0xFF0000) >> 16)/255.0
                         green:((rgbValue & 0x00FF00) >> 8)/255.0
                          blue:(rgbValue & 0x0000FF)/255.0
                         alpha:1.0];
}

- (void)updateFPS
{
  self.frameCount++;
  CFTimeInterval currentTime = CACurrentMediaTime();
  CFTimeInterval elapsed = currentTime - self.lastFrameTime;

  if (elapsed >= 1.0) {
    self.currentFPS = self.frameCount / elapsed;
    self.frameCount = 0;
    self.lastFrameTime = currentTime;
  }
}

- (CGFloat)getMemoryUsageMB
{
  struct task_basic_info info;
  mach_msg_type_number_t size = sizeof(info);
  kern_return_t kerr = task_info(mach_task_self(), TASK_BASIC_INFO, (task_info_t)&info, &size);

  if (kerr == KERN_SUCCESS) {
    return info.resident_size / 1024.0 / 1024.0;
  }
  return 0;
}

- (void)sendError:(NSString *)code message:(NSString *)message
{
  if (self.onError) {
    self.onError(@{
      @"code": code,
      @"message": message
    });
  }
}

- (void)sendStrokeCommittedEvent:(NSString *)strokeId
{
  if (self.onStrokeCommitted) {
    self.onStrokeCommitted(@{
      @"strokeId": strokeId,
      @"tool": self.currentTool ?: @"pen"
    });
  }
}

- (void)sendHistoryStateChangeEvent
{
  if (self.onHistoryStateChange) {
    self.onHistoryStateChange(@{
      @"canUndo": @(self.undoStack.count > 0),
      @"canRedo": @(self.redoStack.count > 0)
    });
  }
}

// MARK: - Import Annotations

/**
 * 导入保存的注释数据
 * 期望格式：{totalPages, pages:[{page, strokes:[{id, pathData, color, strokeWidth, alpha, toolType}]}]}
 */
- (void)importAnnotations:(NSString *)annotationsJson
{
  NSLog(@"📥 [NativePDFView] 开始导入注释数据...");

  @try {
    NSError *error = nil;
    NSData *jsonData = [annotationsJson dataUsingEncoding:NSUTF8StringEncoding];
    NSDictionary *annotationsDict = [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:&error];

    if (error) {
      NSLog(@"❌ [NativePDFView] 解析注释JSON失败: %@", error);
      [self sendError:@"PARSE_ERROR" message:[NSString stringWithFormat:@"解析JSON失败: %@", error.localizedDescription]];
      return;
    }

    NSInteger savedTotalPages = [annotationsDict[@"totalPages"] integerValue];
    // 页数不一致时明确告警：否则用户会看到「导入成功但笔迹不见了」而无从排查
    if (savedTotalPages > 0 && self.pdfDocument && savedTotalPages != self.pdfDocument.pageCount) {
      NSLog(@"[NativePDFView] 导入告警: 存档页数(%ld)与当前文档页数(%lu)不一致",
            (long)savedTotalPages, (unsigned long)self.pdfDocument.pageCount);
    }
    NSArray *pagesArray = annotationsDict[@"pages"];

    if (!pagesArray) {
      NSLog(@"⚠️ [NativePDFView] 注释数据中没有 pages 数组");
      return;
    }

    NSInteger importedStrokes = 0;

    for (NSDictionary *pageData in pagesArray) {
      NSInteger pageIndex = [pageData[@"page"] integerValue];
      NSArray *strokesArray = pageData[@"strokes"];

      if (!strokesArray || pageIndex < 0 || pageIndex >= self.pdfDocument.pageCount) {
        continue;
      }

      PDFPage *page = [self.pdfDocument pageAtIndex:pageIndex];
      if (!page) {
        continue;
      }

      for (NSDictionary *strokeData in strokesArray) {
        @try {
          // 创建 PDFAnnotation；填充形状/逐点变宽都必须用子类，基类只会定宽描边。
          BOOL wantsFill = [strokeData[@"fill"] boolValue];
          NSArray *savedWidths = [strokeData[@"widths"] isKindOfClass:[NSArray class]] ? strokeData[@"widths"] : nil;
          BOOL wantsVariable = savedWidths.count >= 2;
          Class annotationClass = wantsVariable ? [ZIVariableInkAnnotation class]
              : (wantsFill ? [ZIFilledInkAnnotation class] : [PDFAnnotation class]);
          PDFAnnotation *annotation = [[annotationClass alloc] initWithBounds:CGRectZero forType:PDFAnnotationSubtypeInk withProperties:nil];

          // 解析路径数据
          NSString *pathDataStr = strokeData[@"pathData"];
          if (!pathDataStr || [pathDataStr length] == 0) {
            continue;
          }

          // 解析颜色
          NSNumber *colorInt = strokeData[@"color"];
          UIColor *strokeColor = [self colorFromInt:[colorInt intValue]];

          // 解析线宽
          CGFloat strokeWidth = [strokeData[@"strokeWidth"] doubleValue];

          // 设置注释属性
          annotation.color = strokeColor;
          annotation.border = [[PDFBorder alloc] init];
          annotation.border.lineWidth = strokeWidth;

          // 解析路径点
          UIBezierPath *path = [self pathFromDataString:pathDataStr];

          if (path) {
            // 将路径添加到注释
            // PDFAnnotation 的 Ink 类型需要 NSArray of NSArray of NSPoint
            NSMutableArray *bezierPaths = [NSMutableArray array];
            NSMutableArray *points = [NSMutableArray array];

            CGPathRef cgPath = path.CGPath;
            // CGPathApply 收的是 C 函数指针，不能直接传 block（传了会编译失败）；
            // CGPathApplyWithBlock 是 iOS 11+ 的公开 API，正好用来收集路径点。
            CGPathApplyWithBlock(cgPath, ^(const CGPathElement *element) {
              switch (element->type) {
                case kCGPathElementMoveToPoint:
                case kCGPathElementAddLineToPoint: {
                  CGPoint pt = element->points[0];
                  [points addObject:[NSValue valueWithCGPoint:pt]];
                  break;
                }
                default:
                  break;
              }
            });

            if (points.count > 0) {
              if (wantsVariable && points.count == savedWidths.count) {
                // 变宽笔迹不能用 addBezierPath（它会把 /Inklist 变成系统曲线采样点，
                // 与 widths 对不上）；直接写原始点数组，由子类绘制轮廓。
                [annotation setValue:@[points] forAnnotationKey:PDFAnnotationKeyInklist];
              } else {
                // 必须用 addBezierPath: 让 PDFKit 自己生成内部 CGPath 数组。
                // 旧写法把 NSValue 点数组直接塞进 /Inklist，PDFKit 绘制时
                // +[PDFAnnotationDrawing createCGPathArrayWithBezierPaths:] 会对
                // NSArray 发 CGPath 消息，整机 SIGABRT 崩溃。
                [annotation addBezierPath:path];
              }

              // 计算边界框
              CGRect bounds = path.bounds;
              bounds = CGRectInset(bounds, -strokeWidth, -strokeWidth);
              annotation.bounds = bounds;

              // 把存档里的 id 落回注释，保持「导入 → 套索 → 删除/复制/移动」这条链路可用。
              // 与 addStrokeWithPoints 写的是同一种形态：contents 上的 JSON（带 id/color/width），
              // 于是 strokeIdentifierForAnnotation 与导出都能直接复用；老存档没有 id 时现生成一个，
              // 保证任何一条导入的笔迹都有稳定标识。
              NSString *incomingId = strokeData[@"id"];
              if (![incomingId isKindOfClass:[NSString class]] || incomingId.length == 0) {
                incomingId = [[NSUUID UUID] UUIDString];
              }
              NSMutableDictionary *metaDict = [@{
                @"id": incomingId,
                @"color": colorInt ?: @0,
                @"width": @(strokeWidth),
              } mutableCopy];
              if (wantsFill) {
                metaDict[@"fill"] = @YES;
                if (strokeData[@"shape"] != nil) metaDict[@"shape"] = strokeData[@"shape"];
              }
              if (wantsVariable && points.count == savedWidths.count) {
                metaDict[@"widths"] = savedWidths;
                if (strokeData[@"smoothing"] != nil) metaDict[@"smoothing"] = strokeData[@"smoothing"];
              }
              NSData *meta = [NSJSONSerialization dataWithJSONObject:metaDict options:0 error:NULL];
              if (meta) {
                annotation.contents = [[NSString alloc] initWithData:meta encoding:NSUTF8StringEncoding];
              }
              annotation.userName = incomingId;

              // 添加到页面
              [page addAnnotation:annotation];
              [self.inkAnnotations addObject:annotation];

              importedStrokes++;
            }
          }
        } @catch (NSException *exception) {
          NSLog(@"⚠️ [NativePDFView] 导入单个笔迹失败: %@", exception);
        }
      }

      NSLog(@"📄 [NativePDFView] 页面 %ld: 导入 %lu 个笔迹",
            (long)pageIndex, (unsigned long)[strokesArray count]);
    }

    // 刷新显示
    [self.pdfView setNeedsDisplay];

    NSLog(@"✅ [NativePDFView] 注释导入成功，总计 %ld 个笔迹", (long)importedStrokes);

  } @catch (NSException *exception) {
    NSLog(@"❌ [NativePDFView] 导入注释失败: %@", exception);
    [self sendError:@"IMPORT_FAILED" message:[NSString stringWithFormat:@"导入失败: %@", exception.reason]];
  }
}

/**
 * 从整数创建 UIColor
 */
- (UIColor *)colorFromInt:(int)colorInt
{
  return [UIColor colorWithRed:((colorInt >> 16) & 0xFF) / 255.0
                         green:((colorInt >> 8) & 0xFF) / 255.0
                          blue:(colorInt & 0xFF) / 255.0
                         alpha:((colorInt >> 24) & 0xFF) / 255.0];
}

/**
 * 从字符串数据创建 UIBezierPath
 * 格式: "x1,y1,x2,y2,x3,y3,..."
 */
/**
 * 把 UIBezierPath 转成 PDF 的 /Inklist 结构（数组的数组，元素是 NSValue(CGPoint)）。
 *
 * 之前这两处用的是 performSelector:@selector(setPaths:)，但 iOS 的 PDFKit
 * 根本没有 setPaths:（那是 macOS 侧 API），respondsToSelector 恒为 NO，
 * 于是笔迹/形状的路径**从未被写入注释**——屏幕上什么都不会出现。
 * 这里改为按 iOS 唯一正确的 key 写入。
 */
- (NSArray *)inkListFromBezierPath:(UIBezierPath *)bezierPath
{
  if (!bezierPath) {
    return @[];
  }
  NSMutableArray *points = [NSMutableArray array];
  CGPathApplyWithBlock(bezierPath.CGPath, ^(const CGPathElement *element) {
    switch (element->type) {
      case kCGPathElementMoveToPoint:
      case kCGPathElementAddLineToPoint: {
        [points addObject:[NSValue valueWithCGPoint:element->points[0]]];
        break;
      }
      case kCGPathElementAddQuadCurveToPoint: {
        [points addObject:[NSValue valueWithCGPoint:element->points[0]]];
        [points addObject:[NSValue valueWithCGPoint:element->points[1]]];
        break;
      }
      case kCGPathElementAddCurveToPoint: {
        [points addObject:[NSValue valueWithCGPoint:element->points[0]]];
        [points addObject:[NSValue valueWithCGPoint:element->points[1]]];
        [points addObject:[NSValue valueWithCGPoint:element->points[2]]];
        break;
      }
      default:
        break;
    }
  });
  return points.count > 0 ? @[points] : @[];
}

- (UIBezierPath *)pathFromDataString:(NSString *)pathData
{
  if (!pathData || [pathData length] == 0) {
    return nil;
  }

  NSArray *components = [pathData componentsSeparatedByString:@","];
  if ([components count] < 2) {
    return nil;
  }

  UIBezierPath *path = [UIBezierPath bezierPath];

  // 第一个点
  CGFloat x = [components[0] floatValue];
  CGFloat y = [components[1] floatValue];
  [path moveToPoint:CGPointMake(x, y)];

  // 后续点
  for (NSInteger i = 2; i < [components count]; i += 2) {
    if (i + 1 < [components count]) {
      x = [components[i] floatValue];
      y = [components[i + 1] floatValue];
      [path addLineToPoint:CGPointMake(x, y)];
    }
  }

  return path;
}

// MARK: - Cleanup

- (void)dealloc
{
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  if (self.isObservingPDFScroll) {
    @try {
      // 用当初注册时记下的那个实例注销：此时 PDFKit 可能已经换过 documentView，
      // 现场再查一次会摘不掉旧的监听，留下悬空 KVO 到已释放对象。
      [self.observedPDFScrollView removeObserver:self forKeyPath:@"contentOffset"];
    } @catch (NSException *exception) {
      NSLog(@"[NativePDFView] removeObserver(contentOffset) ignored: %@", exception.reason);
    }
    self.isObservingPDFScroll = NO;
    self.observedPDFScrollView = nil;
  }
  if (self.isObservingScaleFactor) {
    @try {
      [self.pdfView removeObserver:self forKeyPath:@"scaleFactor"];
    } @catch (NSException *exception) {
      NSLog(@"[NativePDFView] removeObserver(scaleFactor) ignored: %@", exception.reason);
    }
    self.isObservingScaleFactor = NO;
  }
}

// MARK: - Handwriting Recognition

- (void)recognizeHandwriting:(NSString *)strokeId
{
  if (!strokeId || [strokeId length] == 0) {
    return;
  }

  // 1. Find the annotation on the current page
  PDFPage *currentPage = [self.pdfView currentPage];
  if (!currentPage) return;

  PDFAnnotation *targetAnnotation = nil;
  for (PDFAnnotation *annotation in [currentPage annotations]) {
    if ([annotation.userName isEqualToString:strokeId]) {
      targetAnnotation = annotation;
      break;
    }
  }

  if (!targetAnnotation || ![targetAnnotation.type isEqualToString:PDFAnnotationSubtypeInk]) {
    NSLog(@"[NativePDFView] Handwriting recognition: Annotation not found or not an ink annotation for strokeId: %@", strokeId);
    return;
  }

  // 2. Render the annotation path to an image
  UIBezierPath *path = [targetAnnotation.paths firstObject];
  if (!path) return;

  CGRect boundingBox = path.bounds;
  CGFloat padding = 20.0;
  CGRect imageRect = CGRectInset(boundingBox, -padding, -padding);

  // 空路径时 imageRect 仍是 0 尺寸，直接建上下文会抛异常。
  if (!(imageRect.size.width >= 1.0) || !(imageRect.size.height >= 1.0)) return;

  UIGraphicsBeginImageContextWithOptions(imageRect.size, NO, [UIScreen mainScreen].scale);
  CGContextRef context = UIGraphicsGetCurrentContext();

  // Fill background with white
  CGContextSetFillColorWithColor(context, [UIColor whiteColor].CGColor);
  CGContextFillRect(context, CGRectMake(0, 0, imageRect.size.width, imageRect.size.height));

  // Translate context to draw the path correctly
  CGContextTranslateCTM(context, -imageRect.origin.x, -imageRect.origin.y);

  // Set stroke properties from annotation
  CGContextSetStrokeColorWithColor(context, targetAnnotation.color.CGColor);
  CGContextSetLineWidth(context, targetAnnotation.border.lineWidth);
  CGContextSetLineCap(context, kCGLineCapRound);
  CGContextSetLineJoin(context, kCGLineJoinRound);

  // Draw the path
  CGContextAddPath(context, path.CGPath);
  CGContextStrokePath(context);

  UIImage *handwritingImage = UIGraphicsGetImageFromCurrentImageContext();
  UIGraphicsEndImageContext();

  if (!handwritingImage) {
    NSLog(@"[NativePDFView] Failed to render handwriting image for strokeId: %@", strokeId);
    return;
  }

  // 3. Use Vision framework to recognize text
  VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] initWithCompletionHandler:^(VNRequest * _Nonnull req, NSError * _Nullable err) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (err) {
        NSLog(@"[NativePDFView] Handwriting recognition error: %@", err.localizedDescription);
        return;
      }

      NSMutableString *resultText = [NSMutableString new];
      float totalConfidence = 0.0;
      NSUInteger candidateCount = 0;

      for (VNRecognizedTextObservation *obs in req.results) {
        NSArray<VNRecognizedText *> *candidates = [obs topCandidates:1];
        if (candidates.count > 0) {
          VNRecognizedText *topCandidate = candidates.firstObject;
          [resultText appendString:topCandidate.string];
          [resultText appendString:@" "];
          totalConfidence += topCandidate.confidence;
          candidateCount++;
        }
      }

      float avgConfidence = candidateCount > 0 ? totalConfidence / candidateCount : 0.0;
      NSString *recognizedText = [resultText stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];

      if (self.onHandwritingRecognized) {
        self.onHandwritingRecognized(@{
          @"strokeId": strokeId,
          @"recognizedText": recognizedText ?: @"",
          @"confidence": @(avgConfidence)
        });
      }
    });
  }];

  request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
  request.recognitionLanguages = @[@"zh-Hans", @"en-US"];
  request.usesLanguageCorrection = YES;

  VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:handwritingImage.CGImage options:@{}];

  dispatch_async(dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_DEFAULT, 0), ^{
    NSError *e = nil;
    [handler performRequests:@[request] error:&e];
    if (e) {
      NSLog(@"[NativePDFView] Failed to perform handwriting recognition request: %@", e.localizedDescription);
    }
  });
}



// MARK: - Commands

- (void)undo {
  if (self.undoStack.count > 0) {
    // 将当前状态保存到重做栈
    [self.redoStack addObject:[self.inkAnnotations copy]];

    // 恢复上一个状态
    NSArray *previousStrokes = [self.undoStack lastObject];
    [self.undoStack removeLastObject];

    // 移除所有当前笔迹
    for (PDFAnnotation *annotation in self.inkAnnotations) {
      [annotation.page removeAnnotation:annotation];
    }
    [self.inkAnnotations removeAllObjects];

    // 添加恢复的笔迹
    for (PDFAnnotation *annotation in previousStrokes) {
      [annotation.page addAnnotation:annotation];
      [self.inkAnnotations addObject:annotation];
    }

    [self.pdfView setNeedsDisplay];
  }
  [self sendHistoryStateChangeEvent];
}

- (void)redo {
  if (self.redoStack.count > 0) {
    // 将当前状态保存到撤销栈
    [self.undoStack addObject:[self.inkAnnotations copy]];

    // 恢复重做的状态
    NSArray *redoStrokes = [self.redoStack lastObject];
    [self.redoStack removeLastObject];

    // 移除所有当前笔迹
    for (PDFAnnotation *annotation in self.inkAnnotations) {
      [annotation.page removeAnnotation:annotation];
    }
    [self.inkAnnotations removeAllObjects];

    // 添加恢复的笔迹
    for (PDFAnnotation *annotation in redoStrokes) {
      [annotation.page addAnnotation:annotation];
      [self.inkAnnotations addObject:annotation];
    }

    [self.pdfView setNeedsDisplay];
  }
  [self sendHistoryStateChangeEvent];
}

- (void)clear:(NSString *)clearType {
  if ([clearType isEqualToString:@"selected"]) {
    if (self.selectedAnnotations.count > 0) {
      [self.undoStack addObject:[self.inkAnnotations copy]];
      [self.redoStack removeAllObjects];

      for (PDFAnnotation *annotation in self.selectedAnnotations) {
        [annotation.page removeAnnotation:annotation];
        [self.inkAnnotations removeObject:annotation];
      }

      [self clearSelection];
      [self.pdfView setNeedsDisplay];
    }
  } else if ([clearType isEqualToString:@"all"]) {
    [self.undoStack addObject:[self.inkAnnotations copy]];
    [self.redoStack removeAllObjects];

    for (PDFAnnotation *annotation in self.inkAnnotations) {
      [annotation.page removeAnnotation:annotation];
    }
    [self.inkAnnotations removeAllObjects];
    [self.pdfView setNeedsDisplay];
  }
  [self sendHistoryStateChangeEvent];
}

#pragma mark - 选中墨迹注释的操作（与分页/无限画布同款协议）

/**
 * 把 JS 下发的 strokeIds JSON 数组字符串解成 NSString 数组。
 *
 * JS 侧 useNativeToolbarBridge 的 serializeStrokeIds 统一发 JSON 字符串；
 * 这里做一次容错：万一是逗号分隔的旧格式也能认。
 */
- (NSArray *)decodeStrokeIdsJson:(NSString *)strokeIdsJson {
  if (![strokeIdsJson isKindOfClass:[NSString class]] || strokeIdsJson.length == 0) {
    return @[];
  }
  NSData *data = [strokeIdsJson dataUsingEncoding:NSUTF8StringEncoding];
  id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL] : nil;
  if ([parsed isKindOfClass:[NSArray class]]) {
    NSMutableArray *ids = [NSMutableArray array];
    for (id item in (NSArray *)parsed) {
      if ([item isKindOfClass:[NSString class]]) {
        [ids addObject:item];
      }
    }
    return ids;
  }
  if ([parsed isKindOfClass:[NSString class]]) {
    return @[ parsed ];
  }
  // 兜底：逗号分隔
  NSMutableArray *ids = [NSMutableArray array];
  for (NSString *piece in [strokeIdsJson componentsSeparatedByString:@","]) {
    NSString *trimmed = [piece stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    if (trimmed.length > 0) {
      [ids addObject:trimmed];
    }
  }
  return ids;
}

/**
 * 注释的稳定标识。
 *
 * PDFKit 的 PDFAnnotation 没有 id 概念，所以「id」只能落在注释本身可持久化的
 * 属性上：优先走 contents（addStrokeWithPoints 与 importAnnotations 都在写它），
 * 其次退回 PDFAnnotationKeyName（文本/图片注释用它承载标识）。
 */
- (NSString *)strokeIdentifierForAnnotation:(PDFAnnotation *)annotation {
  id contents = annotation.contents;
  if ([contents isKindOfClass:[NSString class]] && ((NSString *)contents).length > 0) {
    return contents;
  }
  id name = [annotation valueForAnnotationKey:PDFAnnotationKeyName];
  if ([name isKindOfClass:[NSString class]] && ((NSString *)name).length > 0) {
    return name;
  }
  return nil;
}

- (NSArray<PDFAnnotation *> *)annotationsMatchingIds:(NSArray<NSString *> *)strokeIds {
  if (strokeIds.count == 0) {
    return @[];
  }
  NSSet *wanted = [NSSet setWithArray:strokeIds];
  NSMutableArray<PDFAnnotation *> *matched = [NSMutableArray array];
  for (PDFAnnotation *annotation in self.inkAnnotations) {
    NSString *identifier = [self strokeIdentifierForAnnotation:annotation];
    if (identifier && [wanted containsObject:identifier]) {
      [matched addObject:annotation];
    }
  }
  return matched;
}

/**
 * PDF 的墨迹注释位置由 /Inklist 里的页面坐标决定，没有 bounds 可直接平移。
 * 所以平移要逐点改 inklist 再靠 PDFKit 重绘。ZIDeltaInkList 返回是否真的改动了。
 */
static BOOL ZIDeltaInkList(PDFAnnotation *annotation, CGPoint delta) {
  NSArray *inkList = [annotation valueForAnnotationKey:PDFAnnotationKeyInklist];
  if (![inkList isKindOfClass:[NSArray class]] || [(NSArray *)inkList count] == 0) {
    return NO;
  }
  NSMutableArray *shifted = [NSMutableArray arrayWithCapacity:[(NSArray *)inkList count]];
  for (id path in (NSArray *)inkList) {
    NSMutableArray *points = [NSMutableArray array];
    for (id point in (NSArray *)path) {
      if ([point isKindOfClass:[NSValue class]]) {
        CGPoint p = [(NSValue *)point CGPointValue];
        [points addObject:[NSValue valueWithCGPoint:CGPointMake(p.x + delta.x, p.y + delta.y)]];
      } else if ([point isKindOfClass:[NSArray class]] && [(NSArray *)point count] >= 2) {
        CGFloat x = [[(NSArray *)point objectAtIndex:0] doubleValue] + delta.x;
        CGFloat y = [[(NSArray *)point objectAtIndex:1] doubleValue] + delta.y;
        [points addObject:@[ @(x), @(y) ]];
      }
    }
    if (points.count > 0) {
      [shifted addObject:points];
    }
  }
  if (shifted.count == 0) {
    return NO;
  }
  [annotation setValue:shifted forAnnotationKey:PDFAnnotationKeyInklist];
  return YES;
}

/**
 * 原地平移一条注释。
 *
 * ink 注释走 inklist 逐点平移；其它类型（图片/自由文本）改 bounds 原点即可。
 * 平移对 PDFKit 不透明：改完必须重新 addAnnotation 才会重绘。
 */
- (void)applyDelta:(CGPoint)delta toAnnotation:(PDFAnnotation *)annotation {
  if ([annotation.type isEqualToString:PDFAnnotationSubtypeInk]) {
    if (!ZIDeltaInkList(annotation, delta)) {
      NSLog(@"[NativePDFView] 平移墨迹失败：inklist 为空或格式未知");
      return;
    }
  } else {
    CGRect bounds = annotation.bounds;
    bounds.origin.x += delta.x;
    bounds.origin.y += delta.y;
    annotation.bounds = bounds;
  }
  PDFPage *page = annotation.page;
  if (page) {
    // PDFKit 对已有注释的属性改动不敏感，摘掉再挂回才会重绘
    [page removeAnnotation:annotation];
    [page addAnnotation:annotation];
  }
}

/**
 * 删除选中的墨迹注释（命令 17）。
 *
 * 与分页/无限画布一致：一次操作推一张快照，因此一次撤销就能整批还原。
 */
- (void)deleteSelectedStrokes:(NSString *)strokeIdsJson {
  NSArray<PDFAnnotation *> *targets = [self annotationsMatchingIds:[self decodeStrokeIdsJson:strokeIdsJson]];
  if (targets.count == 0) {
    NSLog(@"[NativePDFView] deleteSelectedStrokes: 未匹配到任何注释");
    [self sendHistoryStateChangeEvent];
    return;
  }

  [self.undoStack addObject:[self.inkAnnotations copy]];
  [self.redoStack removeAllObjects];

  for (PDFAnnotation *annotation in targets) {
    [annotation.page removeAnnotation:annotation];
    [self.inkAnnotations removeObject:annotation];
    [self.selectedAnnotations removeObject:annotation];
  }

  [self clearSelection];
  [self.pdfView setNeedsDisplay];
  [self sendHistoryStateChangeEvent];
  NSLog(@"[NativePDFView] 已删除 %lu 条选中墨迹", (unsigned long)targets.count);
}

/**
 * 复制选中的墨迹注释（命令 18）。
 *
 * 副本的标识必须换新（否则和原件同 id，下一次按 id 操作会同时命中两条），
 * 并且复制后把选中态转移到副本上——这与分页/无限画布的行为一致，
 * 用户连续点复制会得到一条条错开的副本。
 */
- (void)duplicateSelectedStrokes:(NSString *)strokeIdsJson dx:(CGFloat)dx dy:(CGFloat)dy {
  NSArray<PDFAnnotation *> *targets = [self annotationsMatchingIds:[self decodeStrokeIdsJson:strokeIdsJson]];
  if (targets.count == 0) {
    NSLog(@"[NativePDFView] duplicateSelectedStrokes: 未匹配到任何注释");
    [self sendHistoryStateChangeEvent];
    return;
  }

  [self.undoStack addObject:[self.inkAnnotations copy]];
  [self.redoStack removeAllObjects];

  NSMutableArray<PDFAnnotation *> *copies = [NSMutableArray array];
  for (PDFAnnotation *annotation in targets) {
    PDFAnnotation *copy = [annotation copy];
    if (!copy) {
      continue;
    }
    if ([copy.type isEqualToString:PDFAnnotationSubtypeInk]) {
      if (!ZIDeltaInkList(copy, CGPointMake(dx, dy))) {
        continue;
      }
    } else {
      CGRect bounds = copy.bounds;
      bounds.origin.x += dx;
      bounds.origin.y += dy;
      copy.bounds = bounds;
    }
    // 换新标识，避免与原件撞 id
    NSString *newId = [[NSUUID UUID] UUIDString];
    copy.contents = newId;
    [copy setValue:newId forAnnotationKey:PDFAnnotationKeyName];

    PDFPage *page = annotation.page;
    if (page) {
      [page addAnnotation:copy];
    }
    [self.inkAnnotations addObject:copy];
    [copies addObject:copy];
  }

  // 选中态转移到副本上
  [self.selectedAnnotations removeAllObjects];
  [self.selectedAnnotations addObjectsFromArray:copies];
  [self emitStrokesSelected];
  [self.pdfView setNeedsDisplay];
  [self sendHistoryStateChangeEvent];
  NSLog(@"[NativePDFView] 已复制 %lu 条选中墨迹", (unsigned long)copies.count);
}

/**
 * 平移选中的墨迹注释（命令 19）。
 *
 * 拖动过程中会连续下发，因此这里**不推快照**（否则撤销栈会被每一次移动塞满），
 * 只清空重做栈表示「产生了新操作」——与分页画布的 moveSelectedStrokes 一致。
 */
- (void)moveSelectedStrokes:(NSString *)strokeIdsJson dx:(CGFloat)dx dy:(CGFloat)dy {
  NSArray<PDFAnnotation *> *targets = [self annotationsMatchingIds:[self decodeStrokeIdsJson:strokeIdsJson]];
  if (targets.count == 0) {
    NSLog(@"[NativePDFView] moveSelectedStrokes: 未匹配到任何注释");
    return;
  }

  [self.redoStack removeAllObjects];

  for (PDFAnnotation *annotation in targets) {
    [self applyDelta:CGPointMake(dx, dy) toAnnotation:annotation];
  }

  [self.pdfView setNeedsDisplay];
  [self sendHistoryStateChangeEvent];
}

/** 清除选中态（命令 20）。不动任何注释，只把选中集合清空并同步本机高亮。 */
- (void)clearStrokeSelection {
  [self clearSelection];
  [self.pdfView setNeedsDisplay];
}

/** 把当前选中集合上报 JS。 */
- (void)emitStrokesSelected {
  NSMutableArray *ids = [NSMutableArray array];
  for (PDFAnnotation *annotation in self.selectedAnnotations) {
    NSString *identifier = [self strokeIdentifierForAnnotation:annotation];
    if (identifier) {
      [ids addObject:identifier];
    }
  }
  NSLog(@"[NativePDFView] 上报选中墨迹 %lu 条", (unsigned long)ids.count);
  if (self.onStrokesSelected) {
    self.onStrokesSelected(@{ @"strokeIds": ids, @"count": @(ids.count) });
  }
}

// MARK: - 命令通道补齐（Manager 已在用，此前 View 侧根本没有对应实现）

/**
 * 清除当前页面。
 *
 * Manager 的 clear 命令（ID 13）走的从来不是 clear:，而是这个选择器；
 * 它此前完全不存在，等于「PDF 模式的清除按钮点了没反应」。
 * 语义与分页一致：把当前页上的墨迹注释移除，其它页保持不变。
 */
- (void)clearCurrentPage {
  PDFPage *page = self.pdfView.currentPage;
  if (!page) {
    [self sendHistoryStateChangeEvent];
    return;
  }

  // 先存档再删，保证清除后仍可用 undo 撤回（与分页的 clear 行为对齐）
  [self.undoStack addObject:[self.inkAnnotations copy]];
  [self.redoStack removeAllObjects];

  NSArray *pageAnnotations = [page.annotations copy];
  for (PDFAnnotation *annotation in pageAnnotations) {
    if ([annotation.type isEqualToString:PDFAnnotationSubtypeInk]) {
      [page removeAnnotation:annotation];
      [self.inkAnnotations removeObject:annotation];
    }
  }

  [self.pdfView setNeedsDisplay];
  [self sendHistoryStateChangeEvent];
  NSLog(@"[NativePDFView] 已清除当前页墨迹注释");
}

/**
 * 把识别出的文本落成 FreeText 注释。
 *
 * JS 侧 PDFViewerNative 的「添加注释」按钮发命令 ID 6，参数就是纯文本；
 * View 侧此前没有这个选择器，所以点了没有任何效果。
 * 落点放在当前页的可视中心：JS 只传文本、不传坐标，中心落点最不容易跑到页面外。
 */
- (void)addTextAnnotation:(NSString *)text {
  [self addTextAnnotation:text textJson:nil];
}

/**
 * 带样式的版本。JS 协议命令是 addText(text, styleJson)，
 * style = {fontSize, color, bold, italic, underline, alignment}。
 * 此前视图只有单参实现、管理器只导出 addTextAnnotation，RN 按方法名解析时
 * 找不到 addText，整条命令直接落空——PDF 上插入文本毫无反应。
 */
- (void)addTextAnnotation:(NSString *)text textJson:(NSString *)textJson {
  if (![text isKindOfClass:[NSString class]] || text.length == 0) {
    return;
  }

  NSDictionary *style = nil;
  if ([textJson isKindOfClass:[NSString class]] && textJson.length > 0) {
    NSData *styleData = [textJson dataUsingEncoding:NSUTF8StringEncoding];
    id parsed = styleData
        ? [NSJSONSerialization JSONObjectWithData:styleData options:0 error:NULL] : nil;
    if ([parsed isKindOfClass:[NSDictionary class]]) {
      style = parsed;
    }
  }

  PDFPage *page = self.pdfView.currentPage;
  if (!page) {
    return;
  }

  CGRect pageBounds = [page boundsForBox:kPDFDisplayBoxMediaBox];
  CGFloat w = 240.0;
  CGFloat h = 90.0;
  CGRect textBounds = CGRectMake(CGRectGetMidX(pageBounds) - w / 2.0,
                                 CGRectGetMidY(pageBounds) - h / 2.0,
                                 w, h);

  PDFAnnotation *annotation = [[PDFAnnotation alloc] initWithBounds:textBounds
                                                            forType:PDFAnnotationSubtypeFreeText
                                                    withProperties:nil];
  annotation.contents = text;
  annotation.color = [UIColor clearColor];

  // 样式：字号 / 颜色 / 对齐。没带样式时退回当前笔色与 14pt，行为与旧版一致。
  UIColor *fontColor = self.currentStrokeColor;
  if (style[@"color"]) {
    UIColor *parsedColor = [self colorFromHexString:style[@"color"]];
    if (parsedColor) {
      fontColor = parsedColor;
    }
  }
  annotation.fontColor = fontColor;

  CGFloat fontSize = style[@"fontSize"] ? [style[@"fontSize"] doubleValue] : 14.0;
  if (!(fontSize > 0)) {
    fontSize = 14.0;
  }
  annotation.font = [UIFont systemFontOfSize:fontSize];

  NSString *alignment = [style[@"alignment"] isKindOfClass:[NSString class]] ? style[@"alignment"] : nil;
  if ([alignment isEqualToString:@"left"]) {
    annotation.alignment = NSTextAlignmentLeft;
  } else if ([alignment isEqualToString:@"right"]) {
    annotation.alignment = NSTextAlignmentRight;
  } else if ([alignment isEqualToString:@"center"]) {
    annotation.alignment = NSTextAlignmentCenter;
  }

  [page addAnnotation:annotation];

  // 文本注释也算一次可撤销的编辑：不计入 undoStack 的话，
  // 用户撤一次会跳过它去撤更早的笔迹，观感上像是「撤回不了」
  [self.undoStack addObject:[self.inkAnnotations copy]];

  [self.pdfView setNeedsDisplay];
  [self sendHistoryStateChangeEvent];
  NSLog(@"[NativePDFView] 已添加文本注释: %@", text);
}

/**
 * 套索选区的更新（JS 的 lassoUpdate / lassoSelect 别名）。
 *
 * 载荷是 JSON 字符串：可能是真实套索轨迹点，也可能是空对象。
 * 原生这边只能据此刷新可视套索层，真正的选中判定在 lassoComplete: 里做，
 * 因为 JS 侧只有在手势结束时才拿得到完整选区。
 */
- (void)lassoSelect:(NSString *)selectionData {
  if (![selectionData isKindOfClass:[NSString class]] || selectionData.length == 0) {
    return;
  }

  NSData *data = [selectionData dataUsingEncoding:NSUTF8StringEncoding];
  id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;

  // 兼容两种形态：{"points":[{x,y},...]} 与直接的点数组
  NSArray *points = nil;
  if ([parsed isKindOfClass:[NSDictionary class]]) {
    points = parsed[@"points"];
  } else if ([parsed isKindOfClass:[NSArray class]]) {
    points = parsed;
  }

  if (![points isKindOfClass:[NSArray class]] || points.count < 2) {
    NSLog(@"[NativePDFView] lassoSelect: 载荷中没有可用的套索轨迹");
    return;
  }

  PDFPage *page = self.pdfView.currentPage;
  if (!page) {
    return;
  }

  // 轨迹是页面坐标（与 JS 记录笔迹同一套坐标），直接构造套索路径
  UIBezierPath *path = [UIBezierPath bezierPath];
  BOOL first = YES;
  for (id item in points) {
    CGPoint point = CGPointZero;
    if ([item isKindOfClass:[NSDictionary class]]) {
      point = CGPointMake([item[@"x"] doubleValue], [item[@"y"] doubleValue]);
    } else if ([item isKindOfClass:[NSArray class]] && [item count] >= 2) {
      point = CGPointMake([item[0] doubleValue], [item[1] doubleValue]);
    }
    if (first) {
      [path moveToPoint:point];
      first = NO;
    } else {
      [path addLineToPoint:point];
    }
  }
  [path closePath];

  self.lassoPage = page;
  self.lassoPath = path;

  if (!self.lassoLayer) {
    self.lassoLayer = [CAShapeLayer layer];
    self.lassoLayer.strokeColor = [UIColor blueColor].CGColor;
    self.lassoLayer.fillColor = [[UIColor blueColor] colorWithAlphaComponent:0.1].CGColor;
    self.lassoLayer.lineWidth = 2.0;
    self.lassoLayer.lineDashPattern = @[@5, @3];
    [self.pdfView.layer addSublayer:self.lassoLayer];
  }
  self.lassoLayer.path = path.CGPath;

  // 立刻按当前套索路径重算选中集，让用户在完成前就能看到高亮
  [self.selectedAnnotations removeAllObjects];
  for (PDFAnnotation *annotation in [page.annotations copy]) {
    if ([annotation.type isEqualToString:PDFAnnotationSubtypeInk] &&
        [self isAnnotationSelected:annotation byLassoPath:path]) {
      [self.selectedAnnotations addObject:annotation];
    }
  }
  NSLog(@"[NativePDFView] lassoSelect: 选中 %lu 个注释",
        (unsigned long)self.selectedAnnotations.count);
}

/**
 * 套索完成：对选中集做最终确认。
 *
 * 载荷是 JS 侧已经判定好的条目 JSON（可能为空）。JS 才是选区判定的主源，
 * 所以这里以「载荷非空」为准；载荷为空但原生已有选中集时保留原选中集，
 * 避免把用户刚框住的内容清掉。
 */
- (void)lassoComplete:(NSString *)completionData {
  if (![completionData isKindOfClass:[NSString class]] || completionData.length == 0) {
    [self sendHistoryStateChangeEvent];
    return;
  }

  NSData *data = [completionData dataUsingEncoding:NSUTF8StringEncoding];
  id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;

  // 保持套索可视层（选中态），并把结果反映到历史状态上
  if ([parsed isKindOfClass:[NSArray class]] && [(NSArray *)parsed count] == 0) {
    [self clearSelection];
  } else if (self.selectedAnnotations.count > 0) {
    for (PDFAnnotation *annotation in self.selectedAnnotations) {
      [self highlightAnnotation:annotation];
    }
  }

  [self.pdfView setNeedsDisplay];
  [self sendHistoryStateChangeEvent];
  NSLog(@"[NativePDFView] lassoComplete: %lu 个注释处于选中态",
        (unsigned long)self.selectedAnnotations.count);
}

/**
 * 把图片落成注释。
 *
 * JS 只保证传 uri（bridge 里还会多带一个 metaJson，但 Manager 目前只取第一个参数），
 * 所以这里只依赖 uri。落图尺寸按页面宽度 60% 保持宽高比，与 Android 口径一致。
 * 位图交给 ZIImageAnnotation 子类通过 drawWithBox:inContext: 绘制，
 * 于是屏幕显示与 PDF 导出行的是同一条绘制路径，不会出现「能看不能存」。
 */
- (void)addImage:(NSString *)imageUri {
  [self addImage:imageUri metaJson:nil];
}

/**
 * 带元数据的版本。JS 下发 addImage(uri, metaJson)，meta = {width, height, fileName, fileSize}。
 * 此前管理器只导出一个参数，第二个参数要么被静默丢掉，要么在 Debug 下直接让整条命令不执行。
 */
- (void)addImage:(NSString *)imageUri metaJson:(NSString *)metaJson {
  if (![imageUri isKindOfClass:[NSString class]] || imageUri.length == 0) {
    return;
  }

  PDFPage *page = self.pdfView.currentPage;
  if (!page) {
    return;
  }

  UIImage *image = nil;
  if ([imageUri hasPrefix:@"file://"]) {
    image = [UIImage imageWithContentsOfFile:[imageUri substringFromIndex:7]];
  } else if ([imageUri hasPrefix:@"/"]) {
    image = [UIImage imageWithContentsOfFile:imageUri];
  } else {
    image = [UIImage imageWithData:[NSData dataWithContentsOfURL:[NSURL URLWithString:imageUri]]];
  }

  if (!image) {
    NSLog(@"[NativePDFView] addImage: 无法从 uri 读取图片: %@", imageUri);
    return;
  }

  CGRect pageBounds = [page boundsForBox:kPDFDisplayBoxMediaBox];
  // 元数据优先：JS 下发的 width/height 决定宽高比；没带才退回位图自身比例。
  CGFloat metaW = 0;
  CGFloat metaH = 0;
  if ([metaJson isKindOfClass:[NSString class]] && metaJson.length > 0) {
    NSData *metaData = [metaJson dataUsingEncoding:NSUTF8StringEncoding];
    NSDictionary *meta = metaData
        ? [NSJSONSerialization JSONObjectWithData:metaData options:0 error:NULL] : nil;
    if ([meta isKindOfClass:[NSDictionary class]]) {
      metaW = [meta[@"width"] doubleValue];
      metaH = [meta[@"height"] doubleValue];
    }
  }
  CGFloat targetW = CGRectGetWidth(pageBounds) * 0.6;
  CGFloat ratio = 0.0;
  if (metaW > 0 && metaH > 0) {
    ratio = metaH / metaW;
  } else {
    ratio = image.size.width > 0 ? image.size.height / image.size.width : 1.0;
  }
  CGFloat targetH = targetW * ratio;
  CGRect imageBounds = CGRectMake(CGRectGetMidX(pageBounds) - targetW / 2.0,
                                  CGRectGetMidY(pageBounds) - targetH / 2.0,
                                  targetW, targetH);

  ZIImageAnnotation *annotation = [[ZIImageAnnotation alloc] initWithBounds:imageBounds
                                                                   forType:PDFAnnotationSubtypeStamp
                                                           withProperties:nil];
  annotation.image = image;
  annotation.contents = [imageUri lastPathComponent];
  annotation.color = [UIColor clearColor];

  [page addAnnotation:annotation];
  [self.undoStack addObject:[self.inkAnnotations copy]];

  [self.pdfView setNeedsDisplay];
  [self sendHistoryStateChangeEvent];
  NSLog(@"[NativePDFView] 已添加图片注释: %@", imageUri);
}

// MARK: - OCR

/**
 * 区域 OCR。
 *
 * 此前它单独放在一个 @implementation NativePDFView (OCR) 分类里，
 * 结果主实现的 @end 缺失、同时触发「分类重复实现主类方法」告警。
 * 现在并在主实现内，声明（.h）与实现（.m）同属一个类，两条告警一并消失。
 */
- (void)recognizeTextInRect:(CGRect)rect completion:(void (^)(NSString *text, NSError *error))completion
{
  // bounds 为 {0,0} 时（视图尚未布局）UIGraphicsBeginImageContextWithOptions 会抛
  // "failed to allocate CGBitampContext" 异常，必须先挡掉，否则整条 JS UI block 崩红屏。
  if (!(self.bounds.size.width >= 1.0) || !(self.bounds.size.height >= 1.0)) {
    if (completion) completion(nil, [NSError errorWithDomain:@"NativePDFView" code:-3 userInfo:@{NSLocalizedDescriptionKey: @"视图尺寸无效，无法识别"}]);
    return;
  }
  UIGraphicsBeginImageContextWithOptions(self.bounds.size, NO, [UIScreen mainScreen].scale);
  [self.layer renderInContext:UIGraphicsGetCurrentContext()];
  UIImage *fullImage = UIGraphicsGetImageFromCurrentImageContext();
  UIGraphicsEndImageContext();

  if (!fullImage) {
    if (completion) completion(nil, [NSError errorWithDomain:@"NativePDFView" code:-1 userInfo:@{NSLocalizedDescriptionKey: @"渲染失败"}]);
    return;
  }

  CGRect cropRect = CGRectIntersection(rect, CGRectMake(0, 0, fullImage.size.width, fullImage.size.height));
  if (CGRectIsEmpty(cropRect)) {
    if (completion) completion(@"", nil);
    return;
  }

  CGImageRef cg = CGImageCreateWithImageInRect(fullImage.CGImage, cropRect);
  if (!cg) {
    if (completion) completion(nil, [NSError errorWithDomain:@"NativePDFView" code:-2 userInfo:@{NSLocalizedDescriptionKey: @"裁剪失败"}]);
    return;
  }
  UIImage *regionImage = [UIImage imageWithCGImage:cg];
  CGImageRelease(cg);

  VNRecognizeTextRequest *request = [[VNRecognizeTextRequest alloc] initWithCompletionHandler:^(VNRequest * _Nonnull req, NSError * _Nullable err) {
    if (err) {
      if (completion) completion(nil, err);
      return;
    }
    NSMutableString *result = [NSMutableString new];
    for (VNRecognizedTextObservation *obs in req.results) {
      VNRecognizedText *top = [[obs topCandidates:1] firstObject];
      if (top) {
        [result appendString:top.string];
        [result appendString:@"\n"];
      }
    }
    if (completion) completion(result.copy, nil);
  }];
  request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
  request.recognitionLanguages = @[@"zh-Hans", @"en-US"];
  request.usesLanguageCorrection = YES;

  VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:regionImage.CGImage options:@{}];
  NSError *e = nil;
  [handler performRequests:@[request] error:&e];
  if (e && completion) completion(nil, e);
}

@end
