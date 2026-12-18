/**
 * 应用深链配置（NA-SHARE-06 外部入口）。
 *
 * 只注册自定义 scheme `zeroisle://`：
 *   zeroisle://share/<code>  → SharedNote（匿名按分享码读取）
 *
 * 目前没有可用的 HTTPS 域名与
 * apple-app-site-association / assetlinks.json，因此不做 Universal Link；
 * 公开 Web 页仍由现有静态站承接。
 */
export const SHARE_DEEP_LINK_SCHEME = 'zeroisle://';
export const SHARE_DEEP_LINK_PREFIXES = [SHARE_DEEP_LINK_SCHEME];

export const parseShareCode = value => {
  const text = String(value || '').trim();
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export const buildShareDeepLink = shareCode => {
  if (!shareCode) {
    return null;
  }
  return `${SHARE_DEEP_LINK_SCHEME}share/${encodeURIComponent(String(shareCode))}`;
};

export const linking = {
  prefixes: SHARE_DEEP_LINK_PREFIXES,
  config: {
    screens: {
      SharedNote: {
        path: 'share/:code',
        parse: { code: parseShareCode },
      },
    },
  },
};

export default linking;
