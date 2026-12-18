/**
 * NA-EDIT-18：附件转 Markdown 的纯函数契约。
 */
const {
  isImageAttachment,
  buildAttachmentMarkdown,
  appendAttachmentMarkdown,
} = require('../attachmentInsertion');

describe('attachmentInsertion', () => {
  it('按 MIME 或扩展名识别图片', () => {
    expect(isImageAttachment({ type: 'image/jpeg', name: 'a.bin' })).toBe(true);
    expect(isImageAttachment({ type: 'application/octet-stream', name: 'a.PNG' })).toBe(true);
    expect(isImageAttachment({ type: 'application/pdf', name: 'a.pdf' })).toBe(false);
  });

  it('图片生成图片语法，附件生成链接语法', () => {
    expect(
      buildAttachmentMarkdown({ name: '照片.jpg', type: 'image/jpeg', url: 'https://x.test/a.jpg' }),
    ).toBe('![照片.jpg](https://x.test/a.jpg)');
    expect(
      buildAttachmentMarkdown({ name: '报告.pdf', type: 'application/pdf', url: 'https://x.test/a.pdf' }),
    ).toBe('[报告.pdf](https://x.test/a.pdf)');
  });

  it('无服务端 url 时退回本地 uri，并转义空格与括号', () => {
    expect(
      buildAttachmentMarkdown({ name: '照片.jpg', type: 'image/jpeg', localUri: 'file:///a b(1).jpg' }),
    ).toBe('![照片.jpg](file:///a%20b%281%29.jpg)');
  });

  it('没有可用地址时返回空串', () => {
    expect(buildAttachmentMarkdown({ name: '空' })).toBe('');
    expect(appendAttachmentMarkdown('原正文', { name: '空' })).toBe('原正文');
  });

  it('追加到正文末尾并保持段落分隔', () => {
    expect(
      appendAttachmentMarkdown('第一段', { name: 'a.jpg', type: 'image/jpeg', url: 'u' }),
    ).toBe('第一段\n\n![a.jpg](u)\n');
    expect(
      appendAttachmentMarkdown('', { name: 'a.jpg', type: 'image/jpeg', url: 'u' }),
    ).toBe('![a.jpg](u)\n');
  });
});
