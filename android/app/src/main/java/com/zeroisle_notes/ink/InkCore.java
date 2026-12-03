package com.zeroisle_notes.ink;

/**
 * 手写墨迹共享核心（Android 端）。
 *
 * <p>本类只做纯计算、不持有视图状态、不引入任何第三方依赖，供分页笔记与无限画布两个原生视图共用。
 * 参数口径对齐 {\@code NativeInfiniteCanvasView} 的既有语义（默认值、速度量纲、低通系数、笔刷表），
 * 以免两个视图对同一份 toolConfig 得出不同笔迹宽度。
 */
public final class InkCore {

    private InkCore() {
    }

    /** 采样去重阈值：与上一采样点距离小于该值的点丢弃，避免速度为 0 时宽度爆表（契约 6.2）。 */
    public static final float MIN_SAMPLE_DISTANCE = 0.6f;

    /** 速度归一化量纲：与 NativeInfiniteCanvasView 里 velocity / 2200 保持一致。 */
    public static final float VELOCITY_NORM_MAX = 2200.0f;

    /** 速度低通滤波保留系数：与既有 filteredStrokeVelocity * 0.72 + velocity * 0.28 一致。 */
    public static final float VELOCITY_FILTER_KEEP = 0.72f;

    /** 变宽上下限相对 base 的比例（契约 6.4）。 */
    public static final float WIDTH_MIN_RATIO = 0.35f;
    public static final float WIDTH_MAX_RATIO = 2.2f;

    /** 起收笔收窄下限相对 base 的比例（契约 6.5）。 */
    public static final float TAPER_MIN_RATIO = 0.25f;

    /** 倾斜角满量程：Android AXIS_TILT 以弧度返回，0 为笔杆垂直屏幕，PI/2 为完全侧躺。 */
    private static final float TILT_FULL_ANGLE = (float) (Math.PI / 2.0);

    // ==================== 防御性取值 ====================

    public static float clamp(float value, float min, float max) {
        if (value < min) {
            return min;
        }
        if (value > max) {
            return max;
        }
        return value;
    }

    public static float clamp01(float value) {
        return clamp(value, 0.0f, 1.0f);
    }

    /** NaN / 无穷一律视为非法：它们会顺着乘法污染整条笔迹，必须在此拦掉。 */
    public static boolean isFinite(float value) {
        return !Float.isNaN(value) && !Float.isInfinite(value);
    }

    /**
     * 数字取值，缺失或非法回落默认值。兼容 Number 与数字字符串，
     * 因为配置经 JSON 下发，Android 端拿到的可能是 Double 也可能是 String。
     */
    public static float numberOr(Object raw, float fallback) {
        if (raw instanceof Number) {
            float value = ((Number) raw).floatValue();
            return isFinite(value) ? value : fallback;
        }
        if (raw instanceof String) {
            try {
                float value = Float.parseFloat(((String) raw).trim());
                return isFinite(value) ? value : fallback;
            } catch (NumberFormatException ignored) {
                return fallback;
            }
        }
        return fallback;
    }

    /** 0~1 比例键：非法回落默认值，合法则夹到 [0,1]（契约 4.3）。 */
    public static float numberOr01(Object raw, float fallback) {
        float value = numberOr(raw, fallback);
        return clamp01(value);
    }

    /** 布尔取值，兼容 true/false 与 "true"/"false"/1/0，其余回落默认值（契约 4.3）。 */
    public static boolean boolOr(Object raw, boolean fallback) {
        if (raw instanceof Boolean) {
            return (Boolean) raw;
        }
        if (raw instanceof Number) {
            return ((Number) raw).doubleValue() != 0.0;
        }
        if (raw instanceof String) {
            String text = ((String) raw).trim();
            if ("true".equalsIgnoreCase(text) || "1".equals(text)) {
                return true;
            }
            if ("false".equalsIgnoreCase(text) || "0".equals(text)) {
                return false;
            }
        }
        return fallback;
    }

    public static float distance(float x1, float y1, float x2, float y2) {
        float dx = x2 - x1;
        float dy = y2 - y1;
        return (float) Math.sqrt(dx * dx + dy * dy);
    }

    // ==================== 采样与速度 ====================

    /** 与上一采样点距离过近则丢弃（契约 6.2）；坐标非法时同样丢弃，宁可少点也不要坏点。 */
    public static boolean shouldDropSample(float lastX, float lastY, float x, float y) {
        if (!isFinite(x) || !isFinite(y)) {
            return true;
        }
        if (!isFinite(lastX) || !isFinite(lastY)) {
            return false;
        }
        return distance(lastX, lastY, x, y) < MIN_SAMPLE_DISTANCE;
    }

    /** 一阶低通：系数与 NativeInfiniteCanvasView 的 0.72/0.28 一致，保证两视图手感相同。 */
    public static float smoothVelocity(float previous, float measured) {
        float safePrevious = isFinite(previous) ? Math.max(0.0f, previous) : 0.0f;
        float safeMeasured = isFinite(measured) ? Math.max(0.0f, measured) : 0.0f;
        return safePrevious * VELOCITY_FILTER_KEEP + safeMeasured * (1.0f - VELOCITY_FILTER_KEEP);
    }

    /** 由相邻采样点的位移与时间差求瞬时速度（pt/s）；时间差下限 1ms，与既有实现一致。 */
    public static float velocityOf(float dx, float dy, long deltaMs) {
        float delta = Math.max(1.0f, (float) deltaMs);
        return distance(0.0f, 0.0f, dx, dy) / delta * 1000.0f;
    }

    // ==================== 笔刷参数表 ====================

    /**
     * 单支笔刷的参数集合。
     *
     * <p>press/velocity/taper 是「权重」而非最终系数：用户显式下发的灵敏度覆盖权重，
     * 未下发时退回这里的默认值，等价于既有 resolveProfileDefault 的分支表。
     */
    public static final class Brush {
        public final String profile;
        public final float pressureWeight;
        public final float velocityWeight;
        public final float widthScale;
        public final float taperWeight;
        public final float taperIn;
        public final float taperOut;
        public final float smoothing;
        /** marker 定宽：压感/速度/收锋一律不生效（契约 6.6）。 */
        public final boolean fixedWidth;

        Brush(String profile,
              float pressureWeight,
              float velocityWeight,
              float widthScale,
              float taperWeight,
              float taperIn,
              float taperOut,
              float smoothing,
              boolean fixedWidth) {
            this.profile = profile;
            this.pressureWeight = pressureWeight;
            this.velocityWeight = velocityWeight;
            this.widthScale = widthScale;
            this.taperWeight = taperWeight;
            this.taperIn = taperIn;
            this.taperOut = taperOut;
            this.smoothing = smoothing;
            this.fixedWidth = fixedWidth;
        }
    }

    public static final Brush FOUNTAIN_BRUSH = new Brush("fountain", 0.9f, 0.45f, 1.0f, 1.0f, 0.28f, 0.22f, 0.72f, false);
    public static final Brush PENCIL_BRUSH = new Brush("pencil", 0.55f, 0.35f, 0.8f, 0.15f, 0.08f, 0.08f, 0.45f, false);
    public static final Brush INK_BRUSH = new Brush("brush", 1.0f, 0.7f, 1.5f, 1.0f, 0.32f, 0.26f, 0.82f, false);
    public static final Brush MARKER_BRUSH = new Brush("marker", 0.18f, 0.08f, 2.0f, 0.0f, 0.0f, 0.0f, 0.3f, true);
    // 圆珠笔/书法笔：与 iOS InkCore.h 的同名 profile 参数逐项对齐，
    // 否则同一工具在两端画出的手感不同。
    public static final Brush BALLPOINT_BRUSH = new Brush("ballpoint", 0.35f, 0.2f, 1.0f, 1.0f, 0.05f, 0.05f, 0.5f, false);
    public static final Brush CALLIGRAPHY_BRUSH = new Brush("calligraphy", 0.8f, 0.6f, 1.0f, 1.0f, 0.4f, 0.35f, 0.9f, false);

    /** 笔刷表查询，未知 profile 一律回落 fountain，绝不返回 null。 */
    public static Brush brushFor(String profile) {
        if ("pencil".equals(profile)) {
            return PENCIL_BRUSH;
        }
        if ("brush".equals(profile)) {
            return INK_BRUSH;
        }
        if ("marker".equals(profile)) {
            return MARKER_BRUSH;
        }
        if ("ballpoint".equals(profile)) {
            return BALLPOINT_BRUSH;
        }
        if ("calligraphy".equals(profile)) {
            return CALLIGRAPHY_BRUSH;
        }
        return FOUNTAIN_BRUSH;
    }

    /** 工具名到笔刷的映射，与既有 resolvePenProfileForTool 完全一致。 */
    public static String profileForTool(String tool) {
        if ("pencil".equals(tool)) {
            return "pencil";
        }
        if ("brush".equals(tool)) {
            return "brush";
        }
        if ("highlighter".equals(tool) || "marker".equals(tool)) {
            return "marker";
        }
        if ("ballpoint".equals(tool)) {
            return "ballpoint";
        }
        if ("calligraphy".equals(tool)) {
            return "calligraphy";
        }
        return "fountain";
    }

    // ==================== 变宽 ====================

    /** 一次笔迹生效的参数。调用方按 profile 初始化后再用 numberOr/boolOr 覆盖用户下发的键。 */
    public static final class InkParams {
        public String profile = "fountain";
        public float pressureSensitivity = 0.9f;
        public float velocitySensitivity = 0.45f;
        public float taperIn = 0.28f;
        public float taperOut = 0.22f;
        public float smoothing = 0.72f;
        public float tiltBoost = 0.35f;
        public float widthScale = 1.0f;
        public float taperWeight = 1.0f;
        public boolean pressureEnabled = true;
        public boolean tiltEnabled = true;
        public boolean fixedWidth = false;
    }

    public static InkParams paramsForProfile(String profile) {
        Brush brush = brushFor(profile);
        InkParams params = new InkParams();
        params.profile = brush.profile;
        params.pressureSensitivity = brush.pressureWeight;
        params.velocitySensitivity = brush.velocityWeight;
        params.taperIn = brush.taperIn;
        params.taperOut = brush.taperOut;
        params.smoothing = brush.smoothing;
        params.widthScale = brush.widthScale;
        params.taperWeight = brush.taperWeight;
        params.fixedWidth = brush.fixedWidth;
        return params;
    }

    /** 压感系数：契约 6.4 口径，任一系数为 1 时保持原宽度。 */
    public static float pressureFactor(float pressure, InkParams params) {
        if (params == null || params.fixedWidth || !params.pressureEnabled) {
            return 1.0f;
        }
        // 无压感设备的 force 常为 0 或负值，按「无信息」当作满压，避免整条线被压成最细。
        float input = isFinite(pressure) && pressure > 0.0f ? pressure : 1.0f;
        float p = clamp01(input);
        float sensitivity = clamp01(params.pressureSensitivity);
        return 1.0f - sensitivity + sensitivity * p;
    }

    /** 速度系数：用低通后的速度归一化，快速划线变细。 */
    public static float velocityFactor(float velocity, InkParams params) {
        if (params == null || params.fixedWidth) {
            return 1.0f;
        }
        float safeVelocity = isFinite(velocity) ? Math.max(0.0f, velocity) : 0.0f;
        float velocityNorm = clamp(safeVelocity / VELOCITY_NORM_MAX, 0.0f, 1.0f);
        return 1.0f - clamp01(params.velocitySensitivity) * 0.35f * velocityNorm;
    }

    /** 倾斜系数：侧锋（笔杆越接近屏幕）笔画越宽，压感/速度均不改变倾斜项。 */
    public static float tiltFactor(float altitudeAngle, InkParams params) {
        if (params == null || params.fixedWidth || !params.tiltEnabled) {
            return 1.0f;
        }
        if (!isFinite(altitudeAngle)) {
            return 1.0f;
        }
        float angleNorm = clamp(altitudeAngle / TILT_FULL_ANGLE, 0.0f, 1.0f);
        return 1.0f + clamp(params.tiltBoost, 0.0f, 1.0f) * angleNorm;
    }

    /**
     * 单点宽度：w = base * 压感 * 速度 * 倾斜 * 笔刷，并夹在 [0.35*base, 2.2*base]。
     *
     * @param altitude angle 单位为弧度，等价于 MotionEvent.AXIS_TILT。
     */
    public static float sampleWidth(float base, float pressure, float velocity, float altitudeAngle, InkParams params) {
        float safeBase = isFinite(base) ? Math.max(0.0f, base) : 0.0f;
        if (safeBase <= 0.0f) {
            return 0.0f;
        }
        if (params == null) {
            return safeBase;
        }
        float scale = clamp(params.widthScale, 0.05f, 8.0f);
        float width = safeBase
                * pressureFactor(pressure, params)
                * velocityFactor(velocity, params)
                * tiltFactor(altitudeAngle, params)
                * scale;
        return clamp(width, WIDTH_MIN_RATIO * safeBase, WIDTH_MAX_RATIO * safeBase);
    }

    // ==================== 起收笔收窄 ====================

    /**
     * 按弧长比例生成收窄后的宽度：前 taperIn / 后 taperOut 段（占总弧长的比例）
     * 沿余弦曲线平滑过渡到 0.25*base。余弦而非线性，是为了让收锋处没有明显的斜率断点。
     *
     * @param widths    逐点宽度，原地改写
     * @param arcLength 逐点累计弧长，与 widths 等长，末项即整条笔迹总长
     */
    public static void taperWidths(float[] widths, float[] arcLength, float base, InkParams params) {
        if (widths == null || arcLength == null || params == null) {
            return;
        }
        int count = Math.min(widths.length, arcLength.length);
        if (count < 2 || params.fixedWidth || !isFinite(base) || base <= 0.0f) {
            return;
        }
        float total = arcLength[count - 1];
        if (!isFinite(total) || total <= 0.0f) {
            return;
        }

        float weight = clamp01(params.taperWeight);
        float inRatio = clamp01(params.taperIn) * weight;
        float outRatio = clamp01(params.taperOut) * weight;
        // 两端收锋区不得相互覆盖，否则中段会被二次压缩成一根细棍。
        if (inRatio + outRatio > 0.9f) {
            float scale = 0.9f / (inRatio + outRatio);
            inRatio *= scale;
            outRatio *= scale;
        }
        if (inRatio <= 0.0f && outRatio <= 0.0f) {
            return;
        }

        float inLength = inRatio * total;
        float outLength = outRatio * total;
        float minWidth = TAPER_MIN_RATIO * base;

        for (int i = 0; i < count; i++) {
            float travelled = clamp(arcLength[i], 0.0f, total);
            float blend = Math.min(cosineBlend(travelled, inLength), cosineBlend(total - travelled, outLength));
            float current = isFinite(widths[i]) ? widths[i] : minWidth;
            widths[i] = minWidth + (current - minWidth) * blend;
        }
    }

    /** 0=完全收窄，1=不受影响；余弦过渡保证斜率连续。 */
    private static float cosineBlend(float distanceFromTip, float regionLength) {
        if (regionLength <= 0.0f) {
            return 1.0f;
        }
        if (distanceFromTip >= regionLength) {
            return 1.0f;
        }
        float u = clamp01(distanceFromTip / regionLength);
        return 0.5f - 0.5f * (float) Math.cos(Math.PI * u);
    }

    // ==================== Catmull-Rom → 三次贝塞尔 ====================

    /**
     * 计算第 index 段（index → index+1）的三次贝塞尔控制点，结果写入 out[0..3]，
     * 可直接交给 Path.cubicTo。
     *
     * <p>张力由 smoothing 线性给出：0 时控制点落在端点上，退化为折线；1 时为标准
     * Catmull-Rom（1/6 邻域差）。Catmull-Rom 曲线插值经过原始采样点，因此在急转角处
     * 不会像 B 样条那样被抹平；这里再按转角角度额外衰减张力（公式与 iOS ZIInkCornerScale 一致），进一步保住转折锐度。
     *
     * <p>首尾段用镜像虚拟邻点，避免端点切线朝向反折导致起笔处出现小钩。
     */
    public static void catmullRomControls(float[] xs, float[] ys, int index, float smoothing, float[] out) {
        if (xs == null || ys == null || out == null || out.length < 4) {
            return;
        }
        int count = Math.min(xs.length, ys.length);
        if (count < 2) {
            return;
        }
        int i = Math.max(0, Math.min(index, count - 2));

        float x1 = xs[i];
        float y1 = ys[i];
        float x2 = xs[i + 1];
        float y2 = ys[i + 1];
        float x0;
        float y0;
        float x3;
        float y3;
        if (i > 0) {
            x0 = xs[i - 1];
            y0 = ys[i - 1];
        } else {
            x0 = 2.0f * x1 - x2;
            y0 = 2.0f * y1 - y2;
        }
        if (i + 2 < count) {
            x3 = xs[i + 2];
            y3 = ys[i + 2];
        } else {
            x3 = 2.0f * x2 - x1;
            y3 = 2.0f * y2 - y1;
        }

        float tension = clamp01(smoothing);
        float tensionStart = tension * sharpCornerDamping(x0, y0, x1, y1, x2, y2);
        float tensionEnd = tension * sharpCornerDamping(x1, y1, x2, y2, x3, y3);
        float scale = 1.0f / 6.0f;

        out[0] = x1 + (x2 - x0) * scale * tensionStart;
        out[1] = y1 + (y2 - y0) * scale * tensionStart;
        out[2] = x2 - (x3 - x1) * scale * tensionEnd;
        out[3] = y2 - (y3 - y1) * scale * tensionEnd;
    }

    /**
     * 转角衰减系数：照抄 iOS ZIInkCornerScale 的角度法——turn=0（直行）不衰减，
     * turn=PI（掉头）衰减到下限 0.15。两端必须同式，否则同一条笔迹在两端软硬不一致。
     */
    private static float sharpCornerDamping(float ax, float ay, float bx, float by, float cx, float cy) {
        float inX = bx - ax;
        float inY = by - ay;
        float outX = cx - bx;
        float outY = cy - by;
        float inLength = (float) Math.sqrt(inX * inX + inY * inY);
        float outLength = (float) Math.sqrt(outX * outX + outY * outY);
        if (inLength <= 0.0001f || outLength <= 0.0001f) {
            return 1.0f;
        }
        float dot = (inX * outX + inY * outY) / (inLength * outLength);
        // 角度法：turn=0 直行不衰减，turn=PI 掉头衰减到下限。
        // 与 iOS ZIInkCornerScale 同式，两端衰减曲线一致，手感才不会一边硬一边软。
        float turn = (float) Math.acos(clamp(dot, -1.0f, 1.0f));
        return clamp(1.0f - (turn / (float) Math.PI) * 1.6f, 0.15f, 1.0f);
    }
}
