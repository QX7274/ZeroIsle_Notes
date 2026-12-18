/**
 * 公开分享页（web/js/share.js）纯函数与请求契约。
 * 页面无构建步骤，这里只测可导出的部分，避免依赖 DOM。
 */
const share = require('../share');

const jsonResponse = (body, ok = true, status = 200) => ({
  ok,
  status,
  json: async () => body,
});

describe('parseShareCode', () => {
  test('优先读取 ?code=', () => {
    expect(share.parseShareCode({ search: '?code=AbC123', pathname: '/share/Other' })).toBe(
      'AbC123',
    );
  });

  test('支持 /share/<code> 与 hash 路由', () => {
    expect(share.parseShareCode({ search: '', pathname: '/share/AbC123/' })).toBe(
      'AbC123',
    );
    expect(
      share.parseShareCode({
        search: '',
        pathname: '/share.html',
        hash: '#/share/HashCode',
      }),
    ).toBe('HashCode');
  });

  test('查询参数做 URL 解码', () => {
    expect(share.parseShareCode({ search: '?code=A%2FB' })).toBe('A/B');
  });

  test('没有分享码时返回 null', () => {
    expect(share.parseShareCode({ search: '', pathname: '/', hash: '' })).toBeNull();
    expect(share.parseShareCode(null)).toBeNull();
  });
});

describe('buildApiUrl', () => {
  test('归一化域名与路径之间的斜杠', () => {
    expect(share.buildApiUrl('https://api.example.com/api/v1/', '/notes/shares/')).toBe(
      'https://api.example.com/api/v1/notes/shares/',
    );
    expect(share.buildApiUrl('https://api.example.com/api/v1', 'notes/shares/')).toBe(
      'https://api.example.com/api/v1/notes/shares/',
    );
  });
});

describe('normalizePayload', () => {
  test('密码分享只返回 share，不返回正文', () => {
    const normalized = share.normalizePayload({
      requires_password: true,
      share: { id: 'share-1' },
    });

    expect(normalized).toEqual({
      kind: 'password',
      share: { id: 'share-1' },
    });
  });

  test('读取 note_detail 正文', () => {
    const normalized = share.normalizePayload({
      note_detail: {
        id: 'note-1',
        title: '标题',
        content: '正文',
        note_type: 'markdown',
      },
    });

    expect(normalized.kind).toBe('content');
    expect(normalized.note.content).toBe('正文');
  });

  test('兼容旧的平铺字段', () => {
    const normalized = share.normalizePayload({
      note_title: '旧标题',
      note_content: '旧正文',
      note_type: 'text',
    });

    expect(normalized).toEqual({
      kind: 'content',
      share: expect.any(Object),
      note: {
        title: '旧标题',
        content: '旧正文',
        note_type: 'text',
        updated_at: undefined,
      },
    });
  });

  test('缺少正文与分享信息时返回错误态', () => {
    expect(share.normalizePayload(null).kind).toBe('error');
    expect(share.normalizePayload({}).kind).toBe('error');
    expect(share.normalizePayload({ requires_password: true }).kind).toBe('error');
  });
});

describe('loadShare / verifyPassword', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test('loadShare 匿名请求 by_code 并编码分享码', async () => {
    global.fetch = jest.fn(async () => jsonResponse({ note_detail: { content: '正文' } }));

    await share.loadShare('A/B');

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe(
      'http://127.0.0.1:8001/api/v1/notes/shares/by_code/?code=A%2FB',
    );
    expect(options.method).toBeUndefined();
  });

  test('verifyPassword POST JSON 到 verify_password', async () => {
    global.fetch = jest.fn(async () => jsonResponse({ note_detail: { content: '正文' } }));

    await share.verifyPassword('share-1', 'share-test-password');

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe(
      'http://127.0.0.1:8001/api/v1/notes/shares/share-1/verify_password/',
    );
    expect(options.method).toBe('POST');
    expect(options.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(options.body)).toEqual({ password: 'share-test-password' });
  });

  test('后端错误文案透传给页面', async () => {
    global.fetch = jest.fn(async () =>
      jsonResponse({ error: '已达到最大访问次数' }, false, 400),
    );

    await expect(share.loadShare('code')).rejects.toThrow('已达到最大访问次数');
  });

  test('非 JSON 错误响应给出状态码', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error('not json');
      },
    }));

    await expect(share.verifyPassword('share-1', 'x')).rejects.toThrow('请求失败（502）');
  });
});
