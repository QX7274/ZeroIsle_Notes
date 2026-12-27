#!/usr/bin/env node
/* eslint-env node */
/**
 * 本地搜索性能基准：旧版全量扫描 vs 倒排索引引擎。
 *
 * 运行：node scripts/bench/local_search_bench.js [--notes 20000] [--json]
 *
 * 合成语料使用固定随机种子，结果可复现；衡量的是纯 JS 搜索计算耗时，
 * 不包含 Realm 读取、React 渲染与真机 CPU 差异（真机数据需另行采集）。
 */
const fs = require('fs');
const path = require('path');

process.env.BABEL_CACHE_PATH =
  process.env.BABEL_CACHE_PATH || path.join(require('os').tmpdir(), 'zeroisle-babel-cache.json');
require('@babel/register')({
  extensions: ['.js'],
  presets: [['@babel/preset-env', { targets: { node: 'current' } }]],
  ignore: [/node_modules/],
  cache: false,
});

const {
  createLocalSearchEngine,
} = require('../../src/services/search/localSearchEngine');

const parseArgs = argv => {
  const args = { notes: 20000, json: false };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--notes' && argv[i + 1]) {
      args.notes = Math.max(100, parseInt(argv[i + 1], 10) || args.notes);
      i += 1;
    } else if (argv[i] === '--json') {
      args.json = true;
    }
  }
  return args;
};

// ---------------------------------------------------------------------------
// 旧版 searchSlice.performLocalSearch 的等价实现（性能对照基线）
// ---------------------------------------------------------------------------
const oldFuzzySearch = (text, query) => {
  if (!text || !query) {
    return false;
  }
  const textLower = text.toLowerCase();
  const queryLower = query.toLowerCase();
  if (textLower.includes(queryLower)) {
    return true;
  }
  let queryIndex = 0;
  for (let i = 0; i < textLower.length && queryIndex < queryLower.length; i += 1) {
    if (textLower[i] === queryLower[queryIndex]) {
      queryIndex += 1;
    }
  }
  return queryIndex === queryLower.length;
};

const oldSearchInContent = (content, query) => {
  if (!content || !query) {
    return { found: false, matches: [] };
  }
  const queryLower = query.toLowerCase();
  const contentLower = content.toLowerCase();
  const matches = [];
  let index = contentLower.indexOf(queryLower);
  while (index !== -1) {
    const start = Math.max(0, index - 30);
    const end = Math.min(content.length, index + queryLower.length + 30);
    matches.push({ index, context: content.substring(start, end), highlight: query });
    index = contentLower.indexOf(queryLower, index + 1);
  }
  return { found: matches.length > 0, matches };
};

const oldPerformLocalSearch = (allData, query, scope = 'all') => {
  const searchQuery = query.trim();
  if (!searchQuery) {
    return [];
  }
  const results = [];
  for (let i = 0; i < allData.length; i += 1) {
    const item = allData[i];
    if (!item) {
      continue;
    }
    if (scope !== 'all' && item.sourceType !== scope && item.type !== scope) {
      continue;
    }
    let relevanceScore = 0;
    const matchDetails = { titleMatch: false, contentMatch: false, matches: [] };
    const title = item.title || item.name || item.fileName || '';
    if (title && oldFuzzySearch(title, searchQuery)) {
      relevanceScore += 10;
      matchDetails.titleMatch = true;
    }
    const content = item.content || item.description || item.text || '';
    if (content) {
      const contentSearch = oldSearchInContent(content, searchQuery);
      if (contentSearch.found) {
        relevanceScore += 5 + contentSearch.matches.length;
        matchDetails.contentMatch = true;
        matchDetails.matches = contentSearch.matches;
      }
    }
    if (item.tags && Array.isArray(item.tags)) {
      item.tags.forEach(tag => {
        if (oldFuzzySearch(tag, searchQuery)) {
          relevanceScore += 3;
        }
      });
    }
    const pathValue = item.path || item.uri || item.filePath || '';
    if (pathValue && oldFuzzySearch(pathValue, searchQuery)) {
      relevanceScore += 2;
    }
    if (relevanceScore > 0) {
      results.push({
        ...item,
        relevanceScore,
        matchDetails,
        searchQuery,
        displayTitle: title || '未命名',
        displayContent: content ? `${content.substring(0, 100)}...` : '',
      });
    }
  }
  return results.sort((a, b) => b.relevanceScore - a.relevanceScore);
};

// ---------------------------------------------------------------------------
// 合成语料
// ---------------------------------------------------------------------------
const buildCorpus = count => {
  let state = 20261227;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const pick = list => list[Math.floor(rand() * list.length)];

  const cjkWords = [
    '项目', '计划', '会议', '纪要', '目标', '复盘', '需求', '设计', '开发', '测试',
    '发布', '上线', '数据', '分析', '用户', '增长', '运营', '内容', '策略', '方案',
    '笔记', '知识', '学习', '阅读', '思考', '总结', '记录', '时间', '管理', '效率',
    '团队', '协作', '沟通', '反馈', '问题', '风险', '质量', '流程', '系统', '架构',
    '接口', '服务', '存储', '搜索', '同步', '离线', '加密', '安全', '权限', '体验',
    '界面', '交互', '手写', '画布', '图层', '标签', '分类', '模板', '导入', '导出',
    '备份', '恢复', '版本', '历史', '评论', '分享', '提醒', '日历', '语音', '识别',
    '图像', '文档', '附件', '图片', '视频', '音频', '网络', '缓存', '性能', '内存',
    '电量', '设备', '平板', '手机', '桌面', '窗口', '键盘', '快捷', '命令', '设置',
    '主题', '字体', '颜色', '布局', '响应', '适配', '动画', '动效', '触控', '手势',
  ];
  const latinWords = [
    'project', 'roadmap', 'meeting', 'design', 'review', 'release', 'search', 'index',
    'sync', 'offline', 'encrypt', 'backup', 'canvas', 'drawing', 'sketch', 'note',
    'knowledge', 'graph', 'template', 'workflow', 'plugin', 'command', 'palette',
    'performance', 'pipeline', 'benchmark', 'cache', 'realtime', 'collab', 'mobile',
  ];
  const punctuation = ['，', '。', '；', '、', '\n', '，', '。', ' '];
  const filler = ['的', '了', '在', '是', '和', '与', '对', '把', '被', '这', '那', '我们', '可以', '需要'];

  const rareTargets = new Set();
  for (let i = 0; i < 8; i += 1) {
    rareTargets.add(Math.floor(rand() * count));
  }
  const mediumTargets = new Set();
  for (let i = 0; i < 40; i += 1) {
    mediumTargets.add(Math.floor(rand() * count));
  }
  const latinTargets = new Set();
  for (let i = 0; i < 150; i += 1) {
    latinTargets.add(Math.floor(rand() * count));
  }

  const notes = [];
  for (let i = 0; i < count; i += 1) {
    const title = rareTargets.has(i)
      ? `量子纠缠研究记录 ${i}`
      : mediumTargets.has(i)
        ? `项目排期讨论 ${i}`
        : `${pick(cjkWords)}${pick(cjkWords)}${pick(cjkWords)}`;
    const sentenceCount = 7 + Math.floor(rand() * 7);
    const parts = [];
    for (let s = 0; s < sentenceCount; s += 1) {
      const length = 5 + Math.floor(rand() * 8);
      for (let w = 0; w < length; w += 1) {
        parts.push(rand() < 0.12 ? pick(latinWords) : pick(cjkWords));
        if (rand() < 0.15) {
          parts.push(pick(filler));
        }
        if (rand() < 0.22) {
          parts.push(pick(punctuation));
        }
      }
      parts.push('。');
    }
    let content = parts.join('');
    if (rareTargets.has(i)) {
      content += ' 这里重点讨论量子纠缠现象与实验记录。';
    }
    if (mediumTargets.has(i)) {
      content += ' 本周项目排期已同步给所有成员。';
    }
    if (latinTargets.has(i)) {
      content += ' This release roadmap covers the project archive and plugin workflow.';
    }
    const tags = [
      pick(['工作', '学习', '项目', '生活', '研究']),
      pick(['会议', '设计', '复盘', '资料']),
    ];
    notes.push({
      _id: `note-${i}`,
      id: `note-${i}`,
      title,
      content,
      tags,
      sourceType: 'note',
      updated_at: new Date(1770000000000 + i * 1000),
    });
  }
  return notes;
};

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

const timeMs = fn => {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
};

const main = () => {
  const args = parseArgs(process.argv);
  const corpus = buildCorpus(args.notes);

  const buildTimes = [];
  let indexedEngine = null;
  for (let i = 0; i < 3; i += 1) {
    const engine = createLocalSearchEngine();
    const ms = timeMs(() => engine.sync(corpus));
    buildTimes.push(ms);
    if (!indexedEngine) {
      indexedEngine = engine;
    }
  }
  const indexBuildMs = median(buildTimes);

  const queries = ['量子纠缠', '项目排期', 'roadmap', '周会'];
  const rows = [];

  for (const query of queries) {
    oldPerformLocalSearch(corpus, query);
    indexedEngine.search(query);
    indexedEngine.search(query);

    const naiveRuns = [];
    for (let i = 0; i < 5; i += 1) {
      naiveRuns.push(timeMs(() => oldPerformLocalSearch(corpus, query)));
    }
    const naiveMs = median(naiveRuns);

    const indexedRuns = [];
    for (let batch = 0; batch < 3; batch += 1) {
      const loops = 50;
      const elapsed = timeMs(() => {
        for (let i = 0; i < loops; i += 1) {
          indexedEngine.search(query);
        }
      });
      indexedRuns.push(elapsed / loops);
    }
    const indexedMs = median(indexedRuns);

    const naiveResults = oldPerformLocalSearch(corpus, query);
    const indexedResults = indexedEngine.search(query);
    const indexedIds = new Set(indexedResults.map(item => item._id));
    const naiveIds = new Set(naiveResults.map(item => item._id));
    let overlap = 0;
    indexedIds.forEach(id => {
      if (naiveIds.has(id)) {
        overlap += 1;
      }
    });

    rows.push({
      query,
      naiveMs: Number(naiveMs.toFixed(4)),
      indexedMs: Number(indexedMs.toFixed(5)),
      speedup: Number((naiveMs / Math.max(indexedMs, 0.000001)).toFixed(1)),
      naiveResults: naiveResults.length,
      indexedResults: indexedResults.length,
      overlap,
    });
  }

  const output = {
    corpus: {
      notes: corpus.length,
      avgContentLength: Math.round(
        corpus.reduce((sum, item) => sum + item.content.length, 0) / corpus.length,
      ),
      totalChars: corpus.reduce(
        (sum, item) =>
          sum + item.title.length + item.content.length + (item.tags || []).join('').length,
        0,
      ),
    },
    indexBuildMs: Number(indexBuildMs.toFixed(1)),
    rows,
  };

  if (args.json) {
    fs.writeFileSync(
      path.join(process.cwd(), 'tmp', 'local-search-bench.json'),
      JSON.stringify(output, null, 2),
    );
    console.log(JSON.stringify(output, null, 2));
    return;
  }

  console.log(
    `语料: ${output.corpus.notes} 条笔记, 平均正文 ${output.corpus.avgContentLength} 字符, 总索引字符 ${output.corpus.totalChars}`,
  );
  console.log(`索引构建: ${output.indexBuildMs} ms`);
  console.log('');
  console.log('查询\t旧版全量扫描(ms)\t倒排索引(ms)\t加速比\t结果(旧/新/交集)');
  rows.forEach(row => {
    console.log(
      `${row.query}\t${row.naiveMs}\t${row.indexedMs}\t${row.speedup}x\t${row.naiveResults}/${row.indexedResults}/${row.overlap}`,
    );
  });
};

main();
