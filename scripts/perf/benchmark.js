#!/usr/bin/env node
/**
 * NA-UX-17 纯 JS 性能基准（可重复运行的本机基线）。
 *
 * 只测不依赖 Realm/原生/网络的纯函数热路径：
 * - 列表摘要投影（noteItemProjection）
 * - 写入侧预览元数据构建（notePreview）
 * - 搜索结果片段与高亮切段（searchHighlight）
 * - 首页网格列数/卡片宽度（homeGrid）
 *
 * 这些数字用于发现「算法级」回退，不等于真机首屏 P95、滚动 FPS 或内存。
 * 运行：
 *   node scripts/perf/benchmark.js
 * 退出码非 0 表示某一项超过预算；预算按当前开发机基线留了约 10 倍余量。
 */
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.BABEL_ENV = process.env.BABEL_ENV || 'test';

require('@babel/register')({
  extensions: ['.js'],
  rootMode: 'upward',
});

const { performance } = require('perf_hooks');

const { buildNotePreview } = require('../../src/models/utils/notePreview');
const {
  getItemPreviewText,
  itemHasContent,
  itemHasPages,
  itemHasStrokeData,
} = require('../../src/screens/common/noteItemProjection');
const {
  buildHighlightSegments,
  getSearchResultSnippet,
} = require('../../src/utils/searchHighlight');
const {
  resolveGridColumns,
  resolveGridItemWidth,
} = require('../../src/utils/homeGrid');

const CASES = [
  {
    name: 'note.summary.projection',
    iterations: 5000,
    budgetMs: 1500,
    fn: () => {
      const items = Array.from({ length: 5000 }, (_, index) => ({
        _id: `note-${index}`,
        title: `标题-${index}`,
        previewText: '这是一条用于首屏列表渲染的摘要文本，包含标签与分类信息。',
        hasContent: index % 3 !== 0,
        hasPages: index % 10 === 0,
        hasStrokeData: index % 25 === 0,
      }));
      return items.reduce(
        (count, item) =>
          count +
          (getItemPreviewText(item) ? 1 : 0) +
          (itemHasContent(item) ? 1 : 0) +
          (itemHasPages(item) ? 1 : 0) +
          (itemHasStrokeData(item) ? 1 : 0),
        0,
      );
    },
  },
  {
    name: 'note.preview.build',
    iterations: 2000,
    budgetMs: 2000,
    fn: () => {
      const content = '# 标题\n\n' + '正文段落，用于模拟中等长度笔记。'.repeat(300);
      const pages = JSON.stringify(
        Array.from({ length: 50 }, (_, index) => ({ page: index + 1, strokes: 20 })),
      );
      const strokeData = JSON.stringify(
        Array.from({ length: 100 }, (_, index) => ({ id: `stroke-${index}` })),
      );
      let total = 0;
      for (let index = 0; index < 2000; index += 1) {
        const metadata = buildNotePreview({ content, pages, strokeData });
        total += metadata.contentLength;
      }
      return total;
    },
  },
  {
    name: 'search.highlight',
    iterations: 2000,
    budgetMs: 1000,
    fn: () => {
      const text =
        '项目计划与项目复盘：项目目标、项目风险、项目排期都需要在项目周会上同步。'.repeat(
          4,
        );
      const item = {
        title: '项目周报',
        excerpt: text,
        matchDetails: { matches: [{ context: text, text }] },
      };
      let segments = 0;
      for (let index = 0; index < 2000; index += 1) {
        segments += buildHighlightSegments(text, '项目').length;
        segments += getSearchResultSnippet(item, 100).length;
      }
      return segments;
    },
  },
  {
    name: 'home.grid',
    iterations: 20000,
    budgetMs: 500,
    fn: () => {
      let total = 0;
      for (let index = 0; index < 20000; index += 1) {
        const width = 320 + (index % 1200);
        const columns = resolveGridColumns(width);
        total += resolveGridItemWidth(width, columns);
      }
      return total;
    },
  },
];

const formatMs = value => `${value.toFixed(2)}ms`;

const run = () => {
  const results = [];
  for (const testCase of CASES) {
    // 预热一次，避免首次 require/JIT 把冷启动算进基线。
    testCase.fn();
    const startedAt = performance.now();
    const value = testCase.fn();
    const durationMs = performance.now() - startedAt;
    const passed = durationMs <= testCase.budgetMs;
    results.push({
      name: testCase.name,
      iterations: testCase.iterations,
      durationMs,
      budgetMs: testCase.budgetMs,
      passed,
      value,
    });
    console.log(
      `${passed ? 'PASS' : 'FAIL'} ${testCase.name} ${formatMs(durationMs)} / 预算 ${formatMs(
        testCase.budgetMs,
      )}（${testCase.iterations} 次）`,
    );
  }

  console.log(
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        node: process.version,
        platform: `${process.platform}/${process.arch}`,
        results,
      },
      null,
      2,
    ),
  );

  if (results.some(result => !result.passed)) {
    process.exitCode = 1;
  }
};

run();
