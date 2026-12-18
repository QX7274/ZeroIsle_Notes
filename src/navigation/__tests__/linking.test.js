/**
 * NA-SHARE-06：外部分享深链配置。
 * 只验证 JS 解析；Android intent-filter / iOS URL scheme 与 AppDelegate 为原生配置，
 * 本机无设备构建，不能声称真机已验证。
 */
const { getStateFromPath } = require('@react-navigation/native');
const { linking, buildShareDeepLink, parseShareCode } = require('../linking');

describe('分享深链', () => {
  test('zeroisle://share/<code> 解析到 SharedNote', () => {
    const state = getStateFromPath('share/abc123', linking.config);

    expect(state.routes[0]).toMatchObject({
      name: 'SharedNote',
      params: { code: 'abc123' },
    });
  });

  test('buildShareDeepLink 生成可往返的编码链接', () => {
    const link = buildShareDeepLink('a/b c');

    expect(link).toBe('zeroisle://share/a%2Fb%20c');

    const state = getStateFromPath(link.replace('zeroisle://', ''), linking.config);
    expect(state.routes[0].params.code).toBe('a/b c');
  });

  test('parseShareCode 对非法百分号编码不抛错', () => {
    expect(parseShareCode('%E0%A4%A')).toBe('%E0%A4%A');
    expect(parseShareCode('  code-1  ')).toBe('code-1');
  });

  test('缺少分享码时不生成链接', () => {
    expect(buildShareDeepLink('')).toBeNull();
    expect(buildShareDeepLink(null)).toBeNull();
  });
});
