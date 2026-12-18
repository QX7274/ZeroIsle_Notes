/**
 * 无限画布内容模板（NA-CANVAS-09）。
 *
 * 原生 `importCanvas` 会清空整幅画布，因此模板不能走导入，而是逐个
 * `addTextElement(text, styleJson)` 增量添加文本元素；每条都可单独撤销。
 * 坐标 `dx/dy` 是相对当前视口中心（原生 viewport x/y 即屏幕中心的世界坐标）
 * 的偏移，由页面换算成绝对世界坐标后下发。样式与 iOS `addText`、
 * Android `addTextElement` 的 styleJson 字段一致。
 */

export const CANVAS_TEMPLATES = [
  {
    id: 'meeting',
    name: '会议纪要',
    description: '时间、参会人、议题、结论与待办',
    elements: [
      { text: '会议纪要', dx: -320, dy: -280, fontSize: 44, bold: true },
      { text: '时间：____    地点：____', dx: -320, dy: -205, fontSize: 26 },
      { text: '参会人：', dx: -320, dy: -150, fontSize: 28 },
      { text: '议题：', dx: -320, dy: -90, fontSize: 28, bold: true },
      { text: '讨论要点：', dx: -320, dy: -20, fontSize: 28, bold: true },
      { text: '结论：', dx: -320, dy: 70, fontSize: 28, bold: true },
      { text: '待办事项：', dx: -320, dy: 150, fontSize: 28, bold: true },
    ],
  },
  {
    id: 'cornell',
    name: '康奈尔笔记',
    description: '线索区、笔记区与总结区',
    elements: [
      { text: '康奈尔笔记', dx: -320, dy: -280, fontSize: 44, bold: true },
      { text: '线索 / 问题', dx: -320, dy: -200, fontSize: 28, bold: true },
      { text: '笔记', dx: -80, dy: -200, fontSize: 28, bold: true },
      { text: '总结', dx: -320, dy: 160, fontSize: 28, bold: true },
    ],
  },
  {
    id: 'quadrant',
    name: '四象限',
    description: '按重要 / 紧急划分四个区域',
    elements: [
      { text: '四象限', dx: -320, dy: -280, fontSize: 44, bold: true },
      { text: '重要且紧急', dx: -230, dy: -160, fontSize: 30, bold: true },
      { text: '重要不紧急', dx: 110, dy: -160, fontSize: 30, bold: true },
      { text: '紧急不重要', dx: -230, dy: 80, fontSize: 30, bold: true },
      { text: '不重要不紧急', dx: 110, dy: 80, fontSize: 30, bold: true },
    ],
  },
  {
    id: 'todo',
    name: '待办清单',
    description: '今日待办与完成标记',
    elements: [
      { text: '今日待办', dx: -320, dy: -280, fontSize: 44, bold: true },
      { text: '□ 事项一', dx: -320, dy: -200, fontSize: 30 },
      { text: '□ 事项二', dx: -320, dy: -140, fontSize: 30 },
      { text: '□ 事项三', dx: -320, dy: -80, fontSize: 30 },
      { text: '备注：', dx: -320, dy: 20, fontSize: 26 },
    ],
  },
];

export const getCanvasTemplate = templateId =>
  CANVAS_TEMPLATES.find(template => template.id === templateId) || null;

/**
 * 把模板的相对偏移换算成世界坐标。页面传入当前视口中心即可把模板放在
 * 用户看得到的位置；不传时以 (0,0) 为原点。
 */
export const buildTemplateElements = (
  template,
  { centerX = 0, centerY = 0 } = {},
) => {
  if (!template || !Array.isArray(template.elements)) {
    return [];
  }
  return template.elements
    .filter(element => element && typeof element.text === 'string')
    .map(element => ({
      text: element.text,
      x: centerX + (Number(element.dx) || 0),
      y: centerY + (Number(element.dy) || 0),
      fontSize: element.fontSize || 28,
      bold: Boolean(element.bold),
      italic: Boolean(element.italic),
      underline: Boolean(element.underline),
      alignment: element.alignment || 'left',
      // 未指定颜色时不下发 color，避免原生把 JSON null 当成 "null" 解析告警。
      ...(element.color ? { color: element.color } : {}),
    }));
};

/**
 * 原生桥参数：Android 管理器与 iOS `addText` 都接收
 * `[text, styleJson]`，没有样式时保留空串。
 */
export const buildTextCommandArgs = (text, style = null) => [
  text,
  style ? JSON.stringify(style) : '',
];

/**
 * 逐个下发模板元素。`addText(text, style)` 返回 false 的条目不计入成功，
 * 这样画布页可以只在真的发出命令后调度导出。
 */
export const applyCanvasTemplate = (
  template,
  { centerX = 0, centerY = 0, addText } = {},
) => {
  if (typeof addText !== 'function') {
    return 0;
  }
  let added = 0;
  buildTemplateElements(template, { centerX, centerY }).forEach(element => {
    if (addText(element.text, element)) {
      added += 1;
    }
  });
  return added;
};
