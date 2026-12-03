//
//  InkCore.h
//  ZeroIsle_Notes
//
//  iOS 端手写墨迹共享核心（header-only，static inline）。
//
//  为什么是 header-only：仓库约束不允许为了一个纯计算文件去改 .pbxproj；
//  分页笔记视图通过 `#import "../InkKit/InkCore.h"` 直接引入，编译单元内实例化。
//  参数口径必须与 Android 的 InkCore.java 保持一致，否则同一条 toolConfig
//  在两端会算出不同的笔迹宽度（历史上 iOS 端曾整体缺失该文件，导致目标无法编译）。
//
//  设计要点：
//  - 只做纯计算，不持有视图状态、不引入第三方依赖；
//  - 所有入口对 NaN / 非法输入做防御，坏值只影响当前采样点，不污染整条笔迹；
//  - 变宽、收锋、Catmull-Rom 平滑的公式与 Android 侧逐项对齐。
//

#ifndef ZI_INK_CORE_H
#define ZI_INK_CORE_H

#import <UIKit/UIKit.h>
#import <math.h>

NS_ASSUME_NONNULL_BEGIN

// ==================== 常量（与 Android InkCore.java 对齐） ====================

static const CGFloat ZIInkMinSampleDistance = 0.6;
static const CGFloat ZIInkVelocityNormMax = 2200.0;
static const CGFloat ZIInkVelocityFilterKeep = 0.72;
static const CGFloat ZIInkWidthMinRatio = 0.35;
static const CGFloat ZIInkWidthMaxRatio = 2.2;
static const CGFloat ZIInkTaperMinRatio = 0.25;

// ==================== 防御性取值 ====================

static inline CGFloat ZIInkClamp(CGFloat value, CGFloat min, CGFloat max) {
  if (isnan(value)) {
    return min;
  }
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

static inline CGFloat ZIInkClamp01(CGFloat value) {
  return ZIInkClamp(value, 0.0, 1.0);
}

static inline BOOL ZIInkIsFinite(CGFloat value) {
  return isfinite(value) ? YES : NO;
}

static inline CGFloat ZIInkNumber(NSDictionary *config, NSString *key, CGFloat fallback) {
  id raw = config[key];
  if ([raw isKindOfClass:[NSNumber class]]) {
    CGFloat value = [(NSNumber *)raw doubleValue];
    return ZIInkIsFinite(value) ? value : fallback;
  }
  if ([raw isKindOfClass:[NSString class]]) {
    NSScanner *scanner = [NSScanner scannerWithString:(NSString *)raw];
    double value = 0;
    if ([scanner scanDouble:&value] && scanner.isAtEnd && ZIInkIsFinite(value)) {
      return (CGFloat)value;
    }
  }
  return fallback;
}

static inline BOOL ZIInkBool(NSDictionary *config, NSString *key, BOOL fallback) {
  id raw = config[key];
  if ([raw isKindOfClass:[NSNumber class]]) {
    return [(NSNumber *)raw boolValue];
  }
  if ([raw isKindOfClass:[NSString class]]) {
    NSString *text = [(NSString *)raw lowercaseString];
    if ([text isEqualToString:@"true"] || [text isEqualToString:@"1"]) {
      return YES;
    }
    if ([text isEqualToString:@"false"] || [text isEqualToString:@"0"]) {
      return NO;
    }
  }
  return fallback;
}

static inline CGFloat ZIInkDistance(CGPoint a, CGPoint b) {
  CGFloat dx = b.x - a.x;
  CGFloat dy = b.y - a.y;
  return (CGFloat)sqrt(dx * dx + dy * dy);
}

// ==================== 笔刷参数 ====================

typedef struct {
  CGFloat baseWidth;
  CGFloat pressureSensitivity;
  CGFloat velocitySensitivity;
  CGFloat taperIn;
  CGFloat taperOut;
  CGFloat smoothing;
  CGFloat widthScale;
  CGFloat taperWeight;
  CGFloat tiltBoost;
  BOOL pressureEnabled;
  BOOL tiltEnabled;
  BOOL fixedWidth;
} ZIInkParams;

static inline NSString *ZIInkProfileForTool(NSString * _Nullable tool) {
  if ([tool isEqualToString:@"pencil"]) return @"pencil";
  if ([tool isEqualToString:@"brush"]) return @"brush";
  if ([tool isEqualToString:@"highlighter"] || [tool isEqualToString:@"marker"]) return @"marker";
  if ([tool isEqualToString:@"ballpoint"]) return @"ballpoint";
  if ([tool isEqualToString:@"calligraphy"]) return @"calligraphy";
  return @"fountain";
}

static inline CGFloat ZIInkProfileWidthScale(NSString *profile) {
  if ([profile isEqualToString:@"pencil"]) return 0.8;
  if ([profile isEqualToString:@"brush"]) return 1.5;
  if ([profile isEqualToString:@"marker"]) return 2.0;
  return 1.0;
}

/**
 * 从 JS 下发的 toolConfig 构造一次笔迹的生效参数。
 *
 * 取值顺序与 Android 一致：笔型默认 -> 用户显式下发的灵敏度/收锋/平滑。
 * fallbackWidth 是视图根据当前 zoom/线宽推导出的基准宽度，不能被配置里的 size 覆盖，
 * 否则同一条笔迹在不同缩放下会画出不同粗细。
 */
static inline ZIInkParams ZIInkParamsFromToolConfig(NSDictionary * _Nullable config, CGFloat fallbackWidth) {
  NSDictionary *dict = [config isKindOfClass:[NSDictionary class]] ? config : @{};
  NSString *profile = dict[@"penProfile"];
  if (![profile isKindOfClass:[NSString class]] || profile.length == 0) {
    profile = ZIInkProfileForTool(dict[@"tool"]);
  }

  ZIInkParams params;
  params.baseWidth = ZIInkIsFinite(fallbackWidth) ? MAX(0.0, fallbackWidth) : 1.0;
  params.widthScale = ZIInkProfileWidthScale(profile);
  params.fixedWidth = [profile isEqualToString:@"marker"];
  params.tiltBoost = 0.35;
  params.taperWeight = 1.0;

  if ([profile isEqualToString:@"pencil"]) {
    params.pressureSensitivity = 0.55;
    params.velocitySensitivity = 0.35;
    // Android PENCIL_BRUSH 的 taperWeight 是 0.15（铅笔收锋更克制），此处必须一致，
    // 否则同一支铅笔在 iPad 上会比 Android 更尖。
    params.taperWeight = 0.15;
    params.taperIn = 0.08;
    params.taperOut = 0.08;
    params.smoothing = 0.45;
  } else if ([profile isEqualToString:@"brush"]) {
    params.pressureSensitivity = 1.0;
    params.velocitySensitivity = 0.7;
    params.taperIn = 0.32;
    params.taperOut = 0.26;
    params.smoothing = 0.82;
  } else if ([profile isEqualToString:@"marker"]) {
    params.pressureSensitivity = 0.18;
    params.velocitySensitivity = 0.08;
    params.taperIn = 0.0;
    params.taperOut = 0.0;
    params.smoothing = 0.3;
  } else if ([profile isEqualToString:@"ballpoint"]) {
    params.pressureSensitivity = 0.35;
    params.velocitySensitivity = 0.2;
    params.taperIn = 0.05;
    params.taperOut = 0.05;
    params.smoothing = 0.5;
  } else if ([profile isEqualToString:@"calligraphy"]) {
    params.pressureSensitivity = 0.8;
    params.velocitySensitivity = 0.6;
    params.taperIn = 0.4;
    params.taperOut = 0.35;
    params.smoothing = 0.9;
  } else {
    params.pressureSensitivity = 0.9;
    params.velocitySensitivity = 0.45;
    params.taperIn = 0.28;
    params.taperOut = 0.22;
    params.smoothing = 0.72;
  }

  params.pressureSensitivity = ZIInkClamp01(ZIInkNumber(dict, @"pressureSensitivity", params.pressureSensitivity));
  params.velocitySensitivity = ZIInkClamp01(ZIInkNumber(dict, @"velocitySensitivity", params.velocitySensitivity));
  params.taperIn = ZIInkClamp01(ZIInkNumber(dict, @"taperIn", params.taperIn));
  params.taperOut = ZIInkClamp01(ZIInkNumber(dict, @"taperOut", params.taperOut));
  params.smoothing = ZIInkClamp01(ZIInkNumber(dict, @"smoothing", params.smoothing));
  params.widthScale = ZIInkClamp(ZIInkNumber(dict, @"widthScale", params.widthScale), 0.05, 8.0);
  params.taperWeight = ZIInkClamp01(ZIInkNumber(dict, @"taperWeight", params.taperWeight));
  params.pressureEnabled = ZIInkBool(dict, @"pressureEnabled", YES);
  params.tiltEnabled = ZIInkBool(dict, @"tiltEnabled", YES);
  return params;
}

static inline CGFloat ZIInkEffectiveTaperIn(ZIInkParams params) {
  return ZIInkClamp01(params.taperIn) * ZIInkClamp01(params.taperWeight);
}

static inline CGFloat ZIInkEffectiveTaperOut(ZIInkParams params) {
  return ZIInkClamp01(params.taperOut) * ZIInkClamp01(params.taperWeight);
}

// ==================== 采样与速度 ====================

static inline BOOL ZIInkShouldDropSample(CGPoint last, CGPoint point) {
  if (!ZIInkIsFinite(point.x) || !ZIInkIsFinite(point.y)) {
    return YES;
  }
  if (!ZIInkIsFinite(last.x) || !ZIInkIsFinite(last.y)) {
    return NO;
  }
  return ZIInkDistance(last, point) < ZIInkMinSampleDistance;
}

static inline CGFloat ZIInkSmoothVelocity(CGFloat previous, CGFloat measured) {
  CGFloat safePrevious = ZIInkIsFinite(previous) ? MAX(0.0, previous) : 0.0;
  CGFloat safeMeasured = ZIInkIsFinite(measured) ? MAX(0.0, measured) : 0.0;
  return safePrevious * ZIInkVelocityFilterKeep + safeMeasured * (1.0 - ZIInkVelocityFilterKeep);
}

// ==================== 变宽 ====================

static inline CGFloat ZIInkPressureFactor(CGFloat pressure, ZIInkParams params) {
  if (params.fixedWidth || !params.pressureEnabled) {
    return 1.0;
  }
  // 手指/无压感设备 force 常为 0：按「无信息」视为满压，否则整条线被压成最细。
  CGFloat input = (ZIInkIsFinite(pressure) && pressure > 0.0) ? pressure : 1.0;
  CGFloat p = ZIInkClamp01(input);
  CGFloat sensitivity = ZIInkClamp01(params.pressureSensitivity);
  return 1.0 - sensitivity + sensitivity * p;
}

static inline CGFloat ZIInkVelocityFactor(CGFloat velocity, ZIInkParams params) {
  if (params.fixedWidth) {
    return 1.0;
  }
  CGFloat safeVelocity = ZIInkIsFinite(velocity) ? MAX(0.0, velocity) : 0.0;
  CGFloat normalized = ZIInkClamp(safeVelocity / ZIInkVelocityNormMax, 0.0, 1.0);
  return 1.0 - ZIInkClamp01(params.velocitySensitivity) * 0.35 * normalized;
}

static inline CGFloat ZIInkTiltFactor(CGFloat altitude, ZIInkParams params) {
  if (params.fixedWidth || !params.tiltEnabled || !ZIInkIsFinite(altitude)) {
    return 1.0;
  }
  CGFloat angle = ZIInkClamp(altitude / (M_PI / 2.0), 0.0, 1.0);
  return 1.0 + ZIInkClamp(params.tiltBoost, 0.0, 1.0) * angle;
}

static inline CGFloat ZIInkSampleWidth(CGFloat base,
                                       CGFloat pressure,
                                       CGFloat velocity,
                                       CGFloat altitude,
                                       ZIInkParams params) {
  CGFloat safeBase = ZIInkIsFinite(base) ? MAX(0.0, base) : 0.0;
  if (safeBase <= 0.0) {
    return 0.0;
  }
  CGFloat width = safeBase
      * ZIInkPressureFactor(pressure, params)
      * ZIInkVelocityFactor(velocity, params)
      * ZIInkTiltFactor(altitude, params)
      * ZIInkClamp(params.widthScale, 0.05, 8.0);
  return ZIInkClamp(width, ZIInkWidthMinRatio * safeBase, ZIInkWidthMaxRatio * safeBase);
}

// ==================== 起收笔收窄 ====================

static inline CGFloat ZIInkCosineBlend(CGFloat distanceFromTip, CGFloat regionLength) {
  if (regionLength <= 0.0) {
    return 1.0;
  }
  if (distanceFromTip >= regionLength) {
    return 1.0;
  }
  CGFloat u = ZIInkClamp01(distanceFromTip / regionLength);
  return 0.5 - 0.5 * (CGFloat)cos(M_PI * u);
}

/**
 * 按弧长比例收窄首尾：前 taperIn / 后 taperOut（占总弧长比例）余弦过渡到 0.25*base。
 * widths 原地改写，调用方保证 points 与 widths 等长。
 */
static inline void ZIInkTaperWidths(const CGPoint *points,
                                    CGFloat *widths,
                                    NSUInteger count,
                                    CGFloat base,
                                    CGFloat taperIn,
                                    CGFloat taperOut) {
  if (!points || !widths || count < 2 || !ZIInkIsFinite(base) || base <= 0.0) {
    return;
  }
  if (taperIn <= 0.0 && taperOut <= 0.0) {
    return;
  }

  CGFloat total = 0.0;
  for (NSUInteger i = 1; i < count; i++) {
    total += ZIInkDistance(points[i - 1], points[i]);
  }
  if (!ZIInkIsFinite(total) || total <= 0.0) {
    return;
  }

  CGFloat inRatio = ZIInkClamp01(taperIn);
  CGFloat outRatio = ZIInkClamp01(taperOut);
  if (inRatio + outRatio > 0.9) {
    CGFloat scale = 0.9 / (inRatio + outRatio);
    inRatio *= scale;
    outRatio *= scale;
  }

  CGFloat inLength = inRatio * total;
  CGFloat outLength = outRatio * total;
  CGFloat minWidth = ZIInkTaperMinRatio * base;
  CGFloat travelled = 0.0;

  for (NSUInteger i = 0; i < count; i++) {
    if (i > 0) {
      travelled += ZIInkDistance(points[i - 1], points[i]);
    }
    CGFloat remaining = total - travelled;
    CGFloat blend = MIN(ZIInkCosineBlend(travelled, inLength),
                        ZIInkCosineBlend(remaining, outLength));
    CGFloat current = ZIInkIsFinite(widths[i]) ? widths[i] : minWidth;
    widths[i] = minWidth + (current - minWidth) * blend;
  }
}

// ==================== Catmull-Rom -> 三次贝塞尔 ====================

/** 转角衰减：直行 1，掉头降到 0.15（与 Android sharpCornerDamping 同式）。 */
static inline CGFloat ZIInkCornerScale(CGPoint a, CGPoint b, CGPoint c) {
  CGFloat inX = b.x - a.x;
  CGFloat inY = b.y - a.y;
  CGFloat outX = c.x - b.x;
  CGFloat outY = c.y - b.y;
  CGFloat inLength = (CGFloat)sqrt(inX * inX + inY * inY);
  CGFloat outLength = (CGFloat)sqrt(outX * outX + outY * outY);
  if (inLength <= 0.0001 || outLength <= 0.0001) {
    return 1.0;
  }
  CGFloat dot = (inX * outX + inY * outY) / (inLength * outLength);
  CGFloat turn = (CGFloat)acos(ZIInkClamp(dot, -1.0, 1.0));
  return ZIInkClamp(1.0 - (turn / (CGFloat)M_PI) * 1.6, 0.15, 1.0);
}

static inline void ZIInkControlPoints(const CGPoint *points,
                                      NSUInteger count,
                                      NSUInteger index,
                                      CGFloat smoothing,
                                      CGPoint *out) {
  if (!points || count < 2 || !out) {
    return;
  }
  NSUInteger i = MIN(index, count - 2);
  CGPoint p1 = points[i];
  CGPoint p2 = points[i + 1];
  CGPoint p0 = (i > 0) ? points[i - 1] : CGPointMake(2.0 * p1.x - p2.x, 2.0 * p1.y - p2.y);
  CGPoint p3 = (i + 2 < count) ? points[i + 2] : CGPointMake(2.0 * p2.x - p1.x, 2.0 * p2.y - p1.y);

  CGFloat tension = ZIInkClamp01(smoothing);
  CGFloat start = tension * ZIInkCornerScale(p0, p1, p2);
  CGFloat end = tension * ZIInkCornerScale(p1, p2, p3);
  CGFloat scale = 1.0 / 6.0;

  out[0] = CGPointMake(p1.x + (p2.x - p0.x) * scale * start,
                       p1.y + (p2.y - p0.y) * scale * start);
  out[1] = CGPointMake(p2.x - (p3.x - p1.x) * scale * end,
                       p2.y - (p3.y - p1.y) * scale * end);
  out[2] = p2;
  out[3] = p2;
}

/**
 * 由「逐点中心 + 逐点宽度」生成闭合填充轮廓。
 *
 * 返回 nil 的情况：点数不足或在计算中出现非有限值。调用方据此退回定宽折线，
 * 比画出一条 NaN 路径（整层消失或崩图）安全。
 */
static inline UIBezierPath * _Nullable ZIInkVariableWidthPath(const CGPoint *points,
                                                             const CGFloat *widths,
                                                             NSUInteger count,
                                                             CGFloat smoothing) {
  if (!points || !widths || count < 2) {
    return nil;
  }

  CGPoint *left = (CGPoint *)malloc(sizeof(CGPoint) * count);
  CGPoint *right = (CGPoint *)malloc(sizeof(CGPoint) * count);
  if (!left || !right) {
    free(left);
    free(right);
    return nil;
  }

  BOOL valid = YES;
  for (NSUInteger i = 0; i < count; i++) {
    CGPoint previous = points[i > 0 ? i - 1 : i];
    CGPoint next = points[i + 1 < count ? i + 1 : i];
    CGFloat dx = next.x - previous.x;
    CGFloat dy = next.y - previous.y;
    CGFloat length = (CGFloat)sqrt(dx * dx + dy * dy);
    CGFloat width = ZIInkIsFinite(widths[i]) ? MAX(0.0, widths[i]) : 0.0;
    if (!ZIInkIsFinite(points[i].x) || !ZIInkIsFinite(points[i].y) || length <= 0.0001) {
      valid = NO;
      break;
    }
    CGFloat nx = -dy / length;
    CGFloat ny = dx / length;
    CGFloat half = width * 0.5;
    left[i] = CGPointMake(points[i].x + nx * half, points[i].y + ny * half);
    right[i] = CGPointMake(points[i].x - nx * half, points[i].y - ny * half);
  }

  if (!valid) {
    free(left);
    free(right);
    return nil;
  }

  UIBezierPath *path = [UIBezierPath bezierPath];
  [path moveToPoint:left[0]];
  for (NSUInteger i = 0; i + 1 < count; i++) {
    CGPoint controls[4];
    ZIInkControlPoints(left, count, i, smoothing, controls);
    [path addCurveToPoint:controls[2] controlPoint1:controls[0] controlPoint2:controls[1]];
  }
  [path addLineToPoint:right[count - 1]];
  for (NSUInteger i = count - 1; i > 0; i--) {
    CGPoint controls[4];
    ZIInkControlPoints(right, count, i - 1, smoothing, controls);
    [path addCurveToPoint:controls[2] controlPoint1:controls[1] controlPoint2:controls[0]];
  }
  [path closePath];

  free(left);
  free(right);
  return path;
}

NS_ASSUME_NONNULL_END

#endif /* ZI_INK_CORE_H */
