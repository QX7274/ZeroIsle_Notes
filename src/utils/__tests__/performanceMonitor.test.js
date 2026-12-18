/**
 * NA-UX-17：运行时性能监控工具。
 *
 * 只验证埋点/预算/汇总逻辑，不做耗时断言；真实耗时基线由
 * `scripts/perf/benchmark.js` 与本机运行结果记录，避免 CI flaky。
 */
import {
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
} from '../performanceMonitor';

describe('NA-UX-17 运行时性能监控', () => {
  beforeEach(() => {
    resetPerformanceMonitor();
  });

  afterEach(() => {
    resetPerformanceMonitor();
  });

  test('开始/结束测量记录耗时与 meta，取消后不产生样本', () => {
    const measurement = startMeasurement('editor.save', { auto: true });
    const sample = finishMeasurement(measurement, { noteId: 'n1' });
    expect(sample).toMatchObject({
      name: 'editor.save',
      overBudget: false,
      meta: { auto: true, noteId: 'n1' },
    });
    expect(sample.durationMs).toBeGreaterThanOrEqual(0);
    expect(sample.budgetMs).toBe(DEFAULT_PERFORMANCE_BUDGETS['editor.save']);
    expect(finishMeasurement(measurement)).toBeNull();

    const cancelled = startMeasurement('canvas.load');
    cancelMeasurement(cancelled);
    expect(finishMeasurement(cancelled)).toBeNull();
    expect(getPerformanceSamples()).toHaveLength(1);
  });

  test('超预算样本触发自定义 reporter，未超预算不触发', () => {
    const reported = [];
    configurePerformanceBudgets({ 'home.list.load': 100 });
    setPerformanceReporter(sample => reported.push(sample));

    recordPerformanceSample('home.list.load', 150, { count: 50 });
    recordPerformanceSample('home.list.load', 100, { count: 50 });

    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatchObject({
      name: 'home.list.load',
      durationMs: 150,
      budgetMs: 100,
      overBudget: true,
      meta: { count: 50 },
    });
  });

  test('measureSync / measureAsync 返回原结果并各记录一条样本', async () => {
    expect(measureSync('editor.save', () => 42)).toBe(42);
    await expect(measureAsync('canvas.load', async () => 'ok')).resolves.toBe(
      'ok',
    );

    const samples = getPerformanceSamples();
    expect(samples.map(item => item.name)).toEqual([
      'editor.save',
      'canvas.load',
    ]);
  });

  test('measureSync 抛错时仍记录样本并继续抛错', () => {
    expect(() =>
      measureSync('editor.save', () => {
        throw new Error('save failed');
      }),
    ).toThrow('save failed');
    expect(getPerformanceSamples()).toHaveLength(1);
  });

  test('汇总给出 count/avg/max/p95 与超预算次数', () => {
    configurePerformanceBudgets({ 'home.list.load': 20 });
    setPerformanceReporter(() => {});
    recordPerformanceSample('home.list.load', 10);
    recordPerformanceSample('home.list.load', 20);
    recordPerformanceSample('home.list.load', 30);
    recordPerformanceSample('canvas.load', 5);

    const summary = getPerformanceSummary();
    const home = summary.find(item => item.name === 'home.list.load');
    const canvas = summary.find(item => item.name === 'canvas.load');

    expect(home).toMatchObject({
      count: 3,
      avgMs: 20,
      maxMs: 30,
      p95Ms: 30,
      budgetMs: 20,
      overBudgetCount: 1,
    });
    expect(canvas).toMatchObject({
      count: 1,
      avgMs: 5,
      maxMs: 5,
      p95Ms: 5,
      overBudgetCount: 0,
    });
  });

  test('样本最多保留最近 200 条，reset 恢复默认预算', () => {
    for (let index = 0; index < 205; index += 1) {
      recordPerformanceSample('canvas.load', index);
    }
    const samples = getPerformanceSamples();
    expect(samples).toHaveLength(200);
    expect(samples[0].durationMs).toBe(5);
    expect(samples[199].durationMs).toBe(204);

    configurePerformanceBudgets({ 'canvas.load': 1 });
    resetPerformanceMonitor();
    expect(
      recordPerformanceSample('canvas.load', 2).budgetMs,
    ).toBe(DEFAULT_PERFORMANCE_BUDGETS['canvas.load']);
  });
});
