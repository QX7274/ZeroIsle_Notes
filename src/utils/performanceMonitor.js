/**
 * 轻量运行时性能监控（NA-UX-17）。
 *
 * 目标：给首屏列表、编辑器保存、画布加载等关键路径一个统一的埋点口径，
 * 在开发/测试环境对超出预算的样本给出告警，并保留最近 200 条样本供调试页
 * 或日志导出查看。生产环境不主动打印，避免刷屏和额外开销。
 *
 * 注意：这里只测量 JS 侧耗时，不能替代真机上的首屏 P95、滚动 FPS 与内存采样；
 * 真机指标仍需按 `src/tests/perf/README.md` 的步骤采集。
 */

/** 默认预算（毫秒）。超预算只告警，不阻断业务。 */
export const DEFAULT_PERFORMANCE_BUDGETS = Object.freeze({
  'home.list.load': 3000,
  'editor.save': 2000,
  'canvas.load': 3000,
});

const MAX_SAMPLES = 200;

const defaultBudgets = () => ({ ...DEFAULT_PERFORMANCE_BUDGETS });

let budgets = defaultBudgets();
let samples = [];
let activeMeasurements = new Map();
let nextMeasurementId = 1;
let reporter = null;

const isDevEnvironment = () => {
  if (typeof __DEV__ !== 'undefined') {
    return Boolean(__DEV__);
  }
  return process.env.NODE_ENV !== 'production';
};

const now = () => {
  if (
    typeof global !== 'undefined' &&
    global.performance &&
    typeof global.performance.now === 'function'
  ) {
    return global.performance.now();
  }
  return Date.now();
};

const normalizeDuration = value => {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
};

const pushSample = sample => {
  samples.push(sample);
  if (samples.length > MAX_SAMPLES) {
    samples = samples.slice(samples.length - MAX_SAMPLES);
  }
  if (sample.overBudget) {
    if (typeof reporter === 'function') {
      reporter(sample);
    } else if (isDevEnvironment()) {
      console.warn(
        `[PERF] ${sample.name} ${sample.durationMs.toFixed(1)}ms 超出预算 ${sample.budgetMs}ms`,
        sample.meta,
      );
    }
  }
  return sample;
};

/**
 * 覆盖预算，用于针对特定机型/场景放宽或收紧。传 null 取消该指标的预算。
 * @param {Object<string, number|null>} overrides
 */
export const configurePerformanceBudgets = overrides => {
  if (!overrides || typeof overrides !== 'object') {
    return;
  }
  budgets = { ...budgets, ...overrides };
};

/**
 * 设置超预算回调；传 null 恢复默认开发环境 console.warn。
 * @param {((sample: Object) => void) | null} handler
 */
export const setPerformanceReporter = handler => {
  reporter = typeof handler === 'function' ? handler : null;
};

/**
 * 开始一次测量。
 * @param {string} name 指标名，优先使用 DEFAULT_PERFORMANCE_BUDGETS 中的键
 * @param {Object} [meta] 附加信息（条数、来源、是否自动保存等）
 * @returns {{id: number, name: string, startMs: number, meta: Object}}
 */
export const startMeasurement = (name, meta = {}) => {
  const measurement = {
    id: nextMeasurementId,
    name: String(name || 'unknown'),
    startMs: now(),
    meta: meta && typeof meta === 'object' ? meta : {},
  };
  nextMeasurementId += 1;
  activeMeasurements.set(measurement.id, measurement);
  return measurement;
};

/**
 * 取消测量（组件卸载或流程中断），不产生样本。
 */
export const cancelMeasurement = measurement => {
  if (!measurement) {
    return;
  }
  activeMeasurements.delete(measurement.id);
};

/**
 * 记录一个外部已经算好的耗时样本；没有 start/finish 对的路径可直接调用。
 * @param {string} name
 * @param {number} durationMs
 * @param {Object} [meta]
 * @returns {Object|null}
 */
export const recordPerformanceSample = (name, durationMs, meta = {}) => {
  const metric = String(name || 'unknown');
  const duration = normalizeDuration(durationMs);
  const budgetMs = Number.isFinite(budgets[metric]) ? budgets[metric] : null;
  return pushSample({
    name: metric,
    durationMs: duration,
    budgetMs,
    overBudget: budgetMs !== null && duration > budgetMs,
    at: Date.now(),
    meta: meta && typeof meta === 'object' ? meta : {},
  });
};

/**
 * 结束一次测量并记录样本；空 token 或重复结束时返回 null。
 * @param {ReturnType<typeof startMeasurement>} measurement
 * @param {Object} [meta] 与开始时的 meta 合并，后者覆盖前者
 * @returns {Object|null}
 */
export const finishMeasurement = (measurement, meta = {}) => {
  if (!measurement || !activeMeasurements.has(measurement.id)) {
    return null;
  }
  activeMeasurements.delete(measurement.id);
  const durationMs = Math.max(0, now() - measurement.startMs);
  return recordPerformanceSample(measurement.name, durationMs, {
    ...measurement.meta,
    ...(meta && typeof meta === 'object' ? meta : {}),
  });
};

/**
 * 测量同步函数；函数抛错时仍记录耗时，然后把错误抛回。
 */
export const measureSync = (name, fn, meta = {}) => {
  const measurement = startMeasurement(name, meta);
  try {
    return fn();
  } finally {
    finishMeasurement(measurement);
  }
};

/**
 * 测量异步函数；函数 reject 时仍记录耗时，然后把错误抛回。
 */
export const measureAsync = async (name, fn, meta = {}) => {
  const measurement = startMeasurement(name, meta);
  try {
    return await fn();
  } finally {
    finishMeasurement(measurement);
  }
};

/** 返回最近样本的浅拷贝，避免调用方修改内部数组。 */
export const getPerformanceSamples = () => samples.map(sample => ({ ...sample }));

/**
 * 按指标汇总：count / avg / max / p95 / 超预算次数。
 * @returns {Array<Object>}
 */
export const getPerformanceSummary = () => {
  const grouped = new Map();
  samples.forEach(sample => {
    if (!grouped.has(sample.name)) {
      grouped.set(sample.name, []);
    }
    grouped.get(sample.name).push(sample);
  });

  return Array.from(grouped.entries())
    .map(([name, items]) => {
      const durations = items.map(item => item.durationMs).sort((a, b) => a - b);
      const total = durations.reduce((sum, value) => sum + value, 0);
      const p95Index = Math.max(0, Math.ceil(durations.length * 0.95) - 1);
      return {
        name,
        count: items.length,
        avgMs: total / items.length,
        maxMs: durations[durations.length - 1],
        p95Ms: durations[p95Index],
        budgetMs: items[0].budgetMs,
        overBudgetCount: items.filter(item => item.overBudget).length,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
};

/** 清空样本、进行中的测量、预算覆盖与自定义 reporter（测试与调试用）。 */
export const resetPerformanceMonitor = () => {
  samples = [];
  activeMeasurements = new Map();
  nextMeasurementId = 1;
  budgets = defaultBudgets();
  reporter = null;
};

export default {
  DEFAULT_PERFORMANCE_BUDGETS,
  configurePerformanceBudgets,
  setPerformanceReporter,
  startMeasurement,
  cancelMeasurement,
  recordPerformanceSample,
  finishMeasurement,
  measureSync,
  measureAsync,
  getPerformanceSamples,
  getPerformanceSummary,
  resetPerformanceMonitor,
};
