/**
 * 分享链接域名拼接（NA-SHARE-05）。
 * 后端 share_url 是相对路径 `/share/<code>`，UI 必须拼上公开页域名。
 */
const { buildShareUrl } = require('../shareLink');

describe('buildShareUrl', () => {
  test('相对路径拼上默认域名', () => {
    expect(buildShareUrl('/share/AbC123')).toBe(
      'https://zeroislenotes.com/share/AbC123',
    );
  });

  test('自定义域名去掉多余尾斜杠', () => {
    expect(buildShareUrl('/share/AbC123', 'https://share.example.com///')).toBe(
      'https://share.example.com/share/AbC123',
    );
  });

  test('缺少前导斜杠时补上', () => {
    expect(buildShareUrl('share/AbC123', 'https://share.example.com')).toBe(
      'https://share.example.com/share/AbC123',
    );
  });

  test('已是绝对地址时原样返回（不重复拼域名）', () => {
    expect(buildShareUrl('https://other.example.com/share/X')).toBe(
      'https://other.example.com/share/X',
    );
    expect(buildShareUrl('http://other.example.com/share/X', 'https://a.com')).toBe(
      'http://other.example.com/share/X',
    );
  });

  test('空路径返回空字符串', () => {
    expect(buildShareUrl('')).toBe('');
    expect(buildShareUrl(null)).toBe('');
    expect(buildShareUrl('   ')).toBe('');
  });

  test('域名配置为空时退回相对路径', () => {
    expect(buildShareUrl('/share/AbC123', '')).toBe('/share/AbC123');
    expect(buildShareUrl('share/AbC123', '')).toBe('/share/AbC123');
  });
});
