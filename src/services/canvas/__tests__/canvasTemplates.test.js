/**
 * 无限画布内容模板（NA-CANVAS-09）。
 */
import {
  CANVAS_TEMPLATES,
  applyCanvasTemplate,
  buildTemplateElements,
  buildTextCommandArgs,
  getCanvasTemplate,
} from '../canvasTemplates';

describe('canvasTemplates', () => {
  test('模板 id 唯一且都有文本元素', () => {
    const ids = CANVAS_TEMPLATES.map(template => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    CANVAS_TEMPLATES.forEach(template => {
      expect(template.name).toBeTruthy();
      expect(template.elements.length).toBeGreaterThan(0);
      template.elements.forEach(element => {
        expect(typeof element.text).toBe('string');
        expect(element.text.length).toBeGreaterThan(0);
      });
    });
  });

  test('按视口中心把相对偏移换算成世界坐标并补默认样式', () => {
    const template = getCanvasTemplate('meeting');
    const elements = buildTemplateElements(template, {
      centerX: 100,
      centerY: 200,
    });

    expect(elements).toHaveLength(template.elements.length);
    expect(elements[0]).toEqual(
      expect.objectContaining({
        text: '会议纪要',
        x: -220,
        y: -80,
        fontSize: 44,
        bold: true,
        italic: false,
        underline: false,
        alignment: 'left',
      }),
    );
    expect(elements[0].color).toBeUndefined();
    expect(elements[1].fontSize).toBe(26);
  });

  test('未知模板或空元素返回空数组', () => {
    expect(buildTemplateElements(null)).toEqual([]);
    expect(buildTemplateElements(getCanvasTemplate('missing'))).toEqual([]);
  });

  test('命令参数无样式时保留空串，有样式时序列化为 JSON', () => {
    expect(buildTextCommandArgs('文本')).toEqual(['文本', '']);
    const style = {x: 12, y: -8, fontSize: 30};
    const [, styleJson] = buildTextCommandArgs('文本', style);
    expect(JSON.parse(styleJson)).toEqual(style);
  });

  test('applyCanvasTemplate 逐条下发并跳过失败条目', () => {
    const addText = jest
      .fn()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false)
      .mockReturnValue(true);

    const added = applyCanvasTemplate(getCanvasTemplate('todo'), {
      centerX: 50,
      centerY: -50,
      addText,
    });

    expect(addText).toHaveBeenCalledTimes(5);
    expect(added).toBe(4);
    expect(addText.mock.calls[0][1]).toEqual(
      expect.objectContaining({ x: -270, y: -330, fontSize: 44 }),
    );
    expect(applyCanvasTemplate(getCanvasTemplate('todo'))).toBe(0);
  });
});
