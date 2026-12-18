import { buildFileInfo, resolveFileViewerType } from '../fileViewerHelpers';

describe('buildFileInfo', () => {
  test('keeps the resolved local cache path for offline viewing', () => {
    const result = buildFileInfo({
      processedUri: '/cache/attachments/remote_hash.pdf',
      name: 'report.pdf',
      stats: { size: 12, mtime: new Date('2026-07-17T00:00:00.000Z') },
      fileType: 'pdf',
    });

    expect(result).toEqual({
      uri: '/cache/attachments/remote_hash.pdf',
      name: 'report.pdf',
      size: 12,
      type: 'pdf',
      lastModified: new Date('2026-07-17T00:00:00.000Z'),
    });
  });
});

describe('resolveFileViewerType（NA-DATA-13）', () => {
  test('按扩展名识别图片与音频附件', () => {
    expect(resolveFileViewerType({name: '照片.JPG'})).toBe('image');
    expect(resolveFileViewerType({name: '录音.m4a'})).toBe('audio');
    expect(resolveFileViewerType({uri: 'file:///tmp/a.png'})).toBe('image');
  });

  test('按 MIME 类型识别，服务器返回的 image/*、audio/* 不再 unknown', () => {
    expect(resolveFileViewerType({type: 'image/jpeg'})).toBe('image');
    expect(resolveFileViewerType({type: 'audio/mpeg'})).toBe('audio');
    expect(resolveFileViewerType({type: 'application/pdf'})).toBe('pdf');
    expect(
      resolveFileViewerType({
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    ).toBe('docx');
  });

  test('既有扩展名与内部类型保持兼容', () => {
    expect(resolveFileViewerType({name: 'report.pdf'})).toBe('pdf');
    expect(resolveFileViewerType({name: 'notes.md'})).toBe('markdown');
    expect(resolveFileViewerType({name: 'notes.txt'})).toBe('text');
    expect(resolveFileViewerType({name: 'deck.pptx'})).toBe('powerpoint');
    expect(resolveFileViewerType({type: 'pdf'})).toBe('pdf');
    expect(resolveFileViewerType({})).toBe('unknown');
  });
});
