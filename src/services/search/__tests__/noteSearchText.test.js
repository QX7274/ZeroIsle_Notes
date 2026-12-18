/**
 * NA-SEARCH-12：笔记可搜索文本聚合。
 *
 * 覆盖：分页文本元素（含 OCR 插入文本）、PDF 批注文本、附件名、
 * 组合顺序与长度截断，以及异常 JSON / Realm List 形态的容错。
 */
const {
  MAX_NOTE_SEARCH_TEXT_LENGTH,
  extractPagedNoteText,
  extractCanvasText,
  extractPdfAnnotationsText,
  extractAttachmentText,
  buildNoteSearchText,
} = require('../noteSearchText');

describe('noteSearchText 笔记可搜索文本聚合', () => {
  test('提取分页 pages 中的文本元素，忽略笔迹路径等非文本字段（NA-SEARCH-12）', () => {
    const pages = JSON.stringify([
      {
        pageNumber: 0,
        content: '',
        elements: [
          { type: 'text', text: '会议纪要', x: 10, y: 20 },
          { type: 'stroke', path_data: 'M0 0 L10 10' },
        ],
        strokes: [{ id: 's1', points: [[0, 0], [1, 1]] }],
      },
      { pageNumber: 1, content: '第二页文本' },
    ]);

    const text = extractPagedNoteText(pages);

    expect(text).toContain('会议纪要');
    expect(text).toContain('第二页文本');
    expect(text).not.toContain('M0 0 L10 10');
  });

  test('分页输入支持数组、{pages:[...]} 包装与 OCR 识别字段；非法 JSON 返回空串', () => {
    expect(extractPagedNoteText([
      { elements: [{ type: 'text', recognizedText: '识别出的文字' }] },
    ])).toContain('识别出的文字');

    expect(extractPagedNoteText({
      pages: [{ elements: [{ content: '包装页文本' }] }],
    })).toContain('包装页文本');

    expect(extractPagedNoteText('{not-json')).toBe('');
    expect(extractPagedNoteText(null)).toBe('');
  });

  test('提取无限画布 strokeData 中的文本元素（NA-SEARCH-12）', () => {
    const strokeData = JSON.stringify({
      elements: [
        { type: 'text', text: '画布文本' },
        { type: 'stroke', points: [[0, 0], [2, 2]] },
      ],
    });

    expect(extractCanvasText(strokeData)).toContain('画布文本');
    expect(extractCanvasText('{bad-json')).toBe('');
  });

  test('提取 PDF 批注中的评论/文本，支持 {annotations:[...]} 包装（NA-SEARCH-12）', () => {
    const annotations = JSON.stringify([
      { type: 'highlight', comment: '重点结论', rect: [0, 0, 1, 1] },
      { type: 'note', text: '页边批注' },
    ]);

    const text = extractPdfAnnotationsText(annotations);

    expect(text).toContain('重点结论');
    expect(text).toContain('页边批注');
    expect(extractPdfAnnotationsText({ annotations: [{ noteText: '包装批注' }] })).toContain('包装批注');
    expect(extractPdfAnnotationsText('')).toBe('');
  });

  test('提取附件名称，支持 Realm List 形态（NA-SEARCH-12）', () => {
    expect(extractAttachmentText([
      { name: '合同.pdf', type: 'pdf' },
      { file_name: '照片.jpg', type: 'image' },
      { type: 'file' },
    ])).toBe('合同.pdf\n照片.jpg');

    const realmListLike = {
      length: 2,
      0: { name: '附件一.docx' },
      1: { original_name: '附件二.png' },
    };
    expect(extractAttachmentText(realmListLike)).toBe('附件一.docx\n附件二.png');
    expect(extractAttachmentText(null)).toBe('');
  });

  test('buildNoteSearchText 汇总正文、分页文本、PDF 批注与附件名（NA-SEARCH-12）', () => {
    const note = {
      content: '正文关键词',
      pages: JSON.stringify([{ elements: [{ type: 'text', text: '手写识别文本' }] }]),
      strokeData: JSON.stringify([{ type: 'text', text: '画布文本关键词' }]),
      pdfAnnotations: JSON.stringify([{ comment: 'PDF 批注关键词' }]),
      pdfText: 'PDF 正文关键词',
      attachments: { length: 1, 0: { name: '附件名.pdf' } },
    };

    const text = buildNoteSearchText(note);

    expect(text).toContain('正文关键词');
    expect(text).toContain('手写识别文本');
    expect(text).toContain('画布文本关键词');
    expect(text).toContain('PDF 批注关键词');
    expect(text).toContain('PDF 正文关键词');
    expect(text).toContain('附件名.pdf');
    expect(text.indexOf('正文关键词')).toBeLessThan(text.indexOf('手写识别文本'));
  });

  test('无任何文本返回空串；超长时按上限截断', () => {
    expect(buildNoteSearchText(null)).toBe('');
    expect(buildNoteSearchText({ content: '', pages: '[]', attachments: [] })).toBe('');

    const long = buildNoteSearchText({ content: 'x'.repeat(MAX_NOTE_SEARCH_TEXT_LENGTH + 100) });
    expect(long).toHaveLength(MAX_NOTE_SEARCH_TEXT_LENGTH);

    const custom = buildNoteSearchText({ content: 'abcdef' }, { maxLength: 3 });
    expect(custom).toBe('abc');
  });
});
