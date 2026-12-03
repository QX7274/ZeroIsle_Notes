/**
 * 契约 4.2 新增键（8 个开关 / 枚举）的下发链路测试（WS-E）
 *
 * 与 useNativeToolbarBridge.handfeel.test.js 互补：那个文件锁定既有 7 个手感键，
 * 本文件只锁新增 8 键在 buildHandwritingToolConfig 里的归一化结果，
 * 并顺带证明"新增键不影响既有 7 键"——不然契约一旦加键就可能悄悄改掉老手感。
 */

jest.mock('../../native/recognitionBridge', () => ({
  recognizeHandwriting: jest.fn(async () => '识别文本'),
}));

const { buildHandwritingToolConfig, buildHandFeelPayload } = require('../useNativeToolbarBridge');
const handFeel = require('../../components/toolbar/handFeel');

const INK_EXTRA_KEYS = [
  'pressureEnabled',
  'tiltEnabled',
  'predictionEnabled',
  'eraserMode',
  'shapeSnapEnabled',
  'shapeSnapDelayMs',
  'magnifierEnabled',
  'magnifierZoom',
];

// 契约 4.2 的默认值（照抄文档，故意不引用实现里的常量：
// 直接引用就变成"实现自己证明自己"，文档与实现分叉时测不出来）
const CONTRACT_DEFAULTS = {
  pressureEnabled: true,
  tiltEnabled: true,
  predictionEnabled: true,
  eraserMode: 'stroke',
  shapeSnapEnabled: false,
  shapeSnapDelayMs: 600,
  magnifierEnabled: false,
  magnifierZoom: 2,
};

// 只取 8 个新键，避免断言被 tool/color/size 等既有键淹没
const inkExtraOf = (config) =>
  INK_EXTRA_KEYS.reduce((acc, key) => {
    acc[key] = config[key];
    return acc;
  }, {});

describe('契约 4.2 新增键：默认值', () => {
  it('空配置时 8 个键全部取契约默认值', () => {
    expect(inkExtraOf(buildHandwritingToolConfig({}))).toEqual(CONTRACT_DEFAULTS);
  });

  it('previousConfig 里没有这些键时也不产生 undefined', () => {
    const merged = buildHandwritingToolConfig({ tool: 'pencil' }, { tool: 'pencil', size: 4 });

    expect(inkExtraOf(merged)).toEqual(CONTRACT_DEFAULTS);
    INK_EXTRA_KEYS.forEach((key) => expect(merged[key]).toBeDefined());
  });

  it('默认值只在 handFeel 里写一份（bridge 不再手抄第二份）', () => {
    expect(handFeel.INK_EXTRA_DEFAULTS).toEqual(CONTRACT_DEFAULTS);
    // 同一个键集：新增键时两处必须一起变
    expect(Object.keys(handFeel.INK_EXTRA_DEFAULTS).sort()).toEqual([...INK_EXTRA_KEYS].sort());
    expect([...handFeel.INK_EXTRA_FIELDS].sort()).toEqual([...INK_EXTRA_KEYS].sort());
  });
});

describe('契约 4.2 新增键：宽松 bool', () => {
  // 三态：字符串/数字都要能关掉；Boolean('false') === true 是最容易踩的坑
  it.each([
    ['false', false],
    ['FALSE', false],
    [' false ', false],
    ['0', false],
    [0, false],
    [false, false],
  ])('输入 %p 归一化成关闭（false）', (input, expected) => {
    const merged = buildHandwritingToolConfig({ pressureEnabled: input });

    expect(merged.pressureEnabled).toBe(expected);
    expect(typeof merged.pressureEnabled).toBe('boolean');
  });

  it.each([
    ['true', true],
    ['TRUE', true],
    ['1', true],
    [1, true],
    [true, true],
  ])('输入 %p 归一化成开启（true）', (input, expected) => {
    const merged = buildHandwritingToolConfig({ magnifierEnabled: input });

    expect(merged.magnifierEnabled).toBe(expected);
    expect(typeof merged.magnifierEnabled).toBe('boolean');
  });

  it('每个 bool 键都走同一套宽松口径', () => {
    const merged = buildHandwritingToolConfig({
      tiltEnabled: '0',
      predictionEnabled: 0,
      shapeSnapEnabled: 'true',
      magnifierEnabled: 1,
    });

    expect(merged.tiltEnabled).toBe(false);
    expect(merged.predictionEnabled).toBe(false);
    expect(merged.shapeSnapEnabled).toBe(true);
    expect(merged.magnifierEnabled).toBe(true);
  });

  it('乱码输入回落契约默认值，而不是"truthy 即开启"', () => {
    const merged = buildHandwritingToolConfig({
      pressureEnabled: 'maybe',
      tiltEnabled: {},
      predictionEnabled: NaN,
      shapeSnapEnabled: [],
      magnifierEnabled: 'yes',
    });

    expect(merged.pressureEnabled).toBe(CONTRACT_DEFAULTS.pressureEnabled);
    expect(merged.tiltEnabled).toBe(CONTRACT_DEFAULTS.tiltEnabled);
    expect(merged.predictionEnabled).toBe(CONTRACT_DEFAULTS.predictionEnabled);
    expect(merged.shapeSnapEnabled).toBe(CONTRACT_DEFAULTS.shapeSnapEnabled);
    expect(merged.magnifierEnabled).toBe(CONTRACT_DEFAULTS.magnifierEnabled);
  });

  it('非法输入回落默认值而不是沿用旧值（配置被写坏时按契约默认值恢复）', () => {
    // 旧值故意与默认值相反：若实现错误地"沿用 previous"，这里会拿到 false
    const merged = buildHandwritingToolConfig({ pressureEnabled: 'nope' }, { pressureEnabled: false });

    expect(merged.pressureEnabled).toBe(CONTRACT_DEFAULTS.pressureEnabled);
  });
});

describe('契约 4.2 新增键：eraserMode 白名单', () => {
  it('"pixel" 通过并原样下发', () => {
    expect(buildHandwritingToolConfig({ eraserMode: 'pixel' }).eraserMode).toBe('pixel');
  });

  it('"stroke" 通过', () => {
    expect(buildHandwritingToolConfig({ eraserMode: 'stroke' }).eraserMode).toBe('stroke');
  });

  it('大小写变体不猜测，回落 "stroke"', () => {
    // 原生按字符串全等判模式，JS 侧猜大小写只会掩盖上游传错值
    expect(buildHandwritingToolConfig({ eraserMode: 'PIXEL' }).eraserMode).toBe('stroke');
    expect(buildHandwritingToolConfig({ eraserMode: 'Pixel' }).eraserMode).toBe('stroke');
  });

  it('非字符串与非枚举值一律回落 "stroke"', () => {
    expect(buildHandwritingToolConfig({ eraserMode: 123 }).eraserMode).toBe('stroke');
    expect(buildHandwritingToolConfig({ eraserMode: null }).eraserMode).toBe('stroke');
    expect(buildHandwritingToolConfig({ eraserMode: ['pixel'] }).eraserMode).toBe('stroke');
    expect(buildHandwritingToolConfig({ eraserMode: 'pixels' }).eraserMode).toBe('stroke');
  });

  it('空白是序列化噪声，trim 后接受', () => {
    expect(buildHandwritingToolConfig({ eraserMode: ' pixel ' }).eraserMode).toBe('pixel');
  });
});

describe('契约 4.2 新增键：magnifierZoom 边界（1.2~4.0）', () => {
  it('低于下界 clamp 到 1.2', () => {
    expect(buildHandwritingToolConfig({ magnifierZoom: 0.5 }).magnifierZoom).toBe(1.2);
    expect(buildHandwritingToolConfig({ magnifierZoom: 0 }).magnifierZoom).toBe(1.2);
    expect(buildHandwritingToolConfig({ magnifierZoom: -8 }).magnifierZoom).toBe(1.2);
  });

  it('高于上界 clamp 到 4', () => {
    expect(buildHandwritingToolConfig({ magnifierZoom: 99 }).magnifierZoom).toBe(4);
    expect(buildHandwritingToolConfig({ magnifierZoom: 4.01 }).magnifierZoom).toBe(4);
  });

  it('边界值本身保留', () => {
    expect(buildHandwritingToolConfig({ magnifierZoom: 1.2 }).magnifierZoom).toBe(1.2);
    expect(buildHandwritingToolConfig({ magnifierZoom: 4 }).magnifierZoom).toBe(4);
    expect(buildHandwritingToolConfig({ magnifierZoom: 2.75 }).magnifierZoom).toBe(2.75);
  });

  it('非数字回落默认值 2', () => {
    expect(buildHandwritingToolConfig({ magnifierZoom: 'abc' }).magnifierZoom).toBe(2);
    expect(buildHandwritingToolConfig({ magnifierZoom: NaN }).magnifierZoom).toBe(2);
    expect(buildHandwritingToolConfig({ magnifierZoom: {} }).magnifierZoom).toBe(2);
    expect(buildHandwritingToolConfig({ magnifierZoom: Infinity }).magnifierZoom).toBe(2);
  });
});

describe('契约 4.2 新增键：shapeSnapDelayMs 非负', () => {
  it('负值收到 0，而不是让吸附定时器立刻触发', () => {
    expect(buildHandwritingToolConfig({ shapeSnapDelayMs: -1 }).shapeSnapDelayMs).toBe(0);
    expect(buildHandwritingToolConfig({ shapeSnapDelayMs: -9999 }).shapeSnapDelayMs).toBe(0);
  });

  it('正数与 0 原样保留（毫秒取整）', () => {
    expect(buildHandwritingToolConfig({ shapeSnapDelayMs: 0 }).shapeSnapDelayMs).toBe(0);
    expect(buildHandwritingToolConfig({ shapeSnapDelayMs: 250 }).shapeSnapDelayMs).toBe(250);
    expect(buildHandwritingToolConfig({ shapeSnapDelayMs: 12.6 }).shapeSnapDelayMs).toBe(13);
  });

  it('非数字/无穷大回落默认值 600', () => {
    expect(buildHandwritingToolConfig({ shapeSnapDelayMs: 'abc' }).shapeSnapDelayMs).toBe(600);
    expect(buildHandwritingToolConfig({ shapeSnapDelayMs: NaN }).shapeSnapDelayMs).toBe(600);
    expect(buildHandwritingToolConfig({ shapeSnapDelayMs: Infinity }).shapeSnapDelayMs).toBe(600);
    expect(buildHandwritingToolConfig({ shapeSnapDelayMs: null }).shapeSnapDelayMs).toBe(600);
  });
});

describe('契约 4.2 新增键：未知键丢弃', () => {
  it('normalizeInkExtra 只输出这 8 个键', () => {
    const normalized = handFeel.normalizeInkExtra({
      pressureEnabled: 'true',
      unknownKey: 1,
      foo: 'bar',
      eraserMode: 'pixel',
    });

    expect(Object.keys(normalized).sort()).toEqual([...INK_EXTRA_KEYS].sort());
    expect(normalized.unknownKey).toBeUndefined();
    expect(normalized.foo).toBeUndefined();
  });

  it('未知键不会挤进新键集合，也不会把 8 键冲掉', () => {
    const merged = buildHandwritingToolConfig({ notAContractKey: 1, magnifierZoom: 3 });

    expect(inkExtraOf(merged).magnifierZoom).toBe(3);
    expect(Object.keys(inkExtraOf(merged)).sort()).toEqual([...INK_EXTRA_KEYS].sort());
  });

  it('8 个新键没有混进手感白名单（面板载荷键集保持 7 项）', () => {
    expect(handFeel.HAND_FEEL_FIELDS).toHaveLength(7);
    const payload = buildHandFeelPayload({ tool: 'pen' }, { smoothing: 0.5 });

    INK_EXTRA_KEYS.forEach((key) => expect(payload[key]).toBeUndefined());
    expect(Object.keys(payload).sort()).toEqual([
      'opacity',
      'pressureSensitivity',
      'smoothing',
      'strokeWidth',
      'taperIn',
      'taperOut',
      'velocitySensitivity',
    ]);
  });
});

describe('契约 4.2 新增键：既有 7 个手感键不受影响', () => {
  it('四个笔型的既有手感默认值一字不变', () => {
    // 只比 5 个连续量：size/opacity 的默认值本来就分两处（面板 getHandFeelDefaults
    // 用 strokeWidth=3、荧光笔 0.4；bridge 用 DEFAULT_TOOL_CONFIG 的 size=2 与
    // tool==='highlighter'），那是改造前就存在的口径，不属于本次改动范围。
    // 必须显式给 penProfile：bridge 的 inferPenProfile 在 previousConfig 已有笔型时
    // 优先沿用旧笔型（既有行为），只传 tool 推不出笔型这不属于本次改动范围。
    const TOOL_OF = { fountain: 'pen', pencil: 'pencil', brush: 'brush', marker: 'marker' };
    ['fountain', 'pencil', 'brush', 'marker'].forEach((penProfile) => {
      // previousConfig 传 {}：既有链路里"上一份配置已有值"会盖过新笔型的默认值
      // （用户微调过的值不能在切笔型时被抹掉），这里要验的是笔型默认值本身。
      const merged = buildHandwritingToolConfig({ tool: TOOL_OF[penProfile], penProfile }, {});
      const expected = handFeel.getHandFeelDefaults(penProfile);

      expect(merged.penProfile).toBe(penProfile);
      expect(merged.pressureSensitivity).toBe(expected.pressureSensitivity);
      expect(merged.velocitySensitivity).toBe(expected.velocitySensitivity);
      expect(merged.smoothing).toBe(expected.smoothing);
      expect(merged.taperIn).toBe(expected.taperIn);
      expect(merged.taperOut).toBe(expected.taperOut);
    });
  });

  it('同时传新键不会改变既有手感键的归一化结果', () => {
    const baseline = buildHandwritingToolConfig({ tool: 'brush' });
    const withExtras = buildHandwritingToolConfig({
      tool: 'brush',
      pressureEnabled: 'false',
      eraserMode: 'pixel',
      magnifierZoom: 3.5,
      shapeSnapDelayMs: -5,
    });

    ['pressureSensitivity', 'velocitySensitivity', 'smoothing', 'taperIn', 'taperOut', 'opacity', 'size'].forEach((key) => {
      expect(withExtras[key]).toBe(baseline[key]);
    });
  });

  it('既有 0~1 clamp 语义不变', () => {
    const merged = buildHandwritingToolConfig({
      tool: 'pen',
      smoothing: 5,
      taperIn: -1,
      opacity: 9,
    });

    expect(merged.smoothing).toBe(1);
    expect(merged.taperIn).toBe(0);
    expect(merged.opacity).toBe(1);
  });

  it('size 仍是"只取数值不 clamp"（1~50 的边界在面板/手感载荷层，不在 bridge）', () => {
    // 锁死这条分工：如果哪天有人给 bridge 的 size 加 clamp，
    // 手写载荷那条链路会被二次 clamp，越界值的行为就悄悄变了。
    expect(buildHandwritingToolConfig({ tool: 'pen', size: 999 }).size).toBe(999);
    expect(buildHandwritingToolConfig({ tool: 'pen', size: -3 }).size).toBe(-3);
  });
});
