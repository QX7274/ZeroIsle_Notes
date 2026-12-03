module.exports = {
  root: true,
  extends: '@react-native',
  env: {
    jest: true,
  },
  globals: {
    Buffer: 'readonly',
    crypto: 'readonly',
    TextEncoder: 'readonly',
    TextDecoder: 'readonly',
    realm: 'readonly',
    RTCPeerConnection: 'readonly',
    RTCSessionDescription: 'readonly',
    RTCIceCandidate: 'readonly',
    performance: 'readonly',
    React: 'readonly',
    FormData: 'readonly',
    fetch: 'readonly',
    Headers: 'readonly',
    Request: 'readonly',
    Response: 'readonly',
    URL: 'readonly',
    URLSearchParams: 'readonly',
    WebSocket: 'readonly',
    Set: 'readonly',
    Map: 'readonly',
    Promise: 'readonly',
    console: 'readonly',
    setTimeout: 'readonly',
    clearTimeout: 'readonly',
    setInterval: 'readonly',
    clearInterval: 'readonly',
    process: 'readonly',
    __DEV__: 'readonly',
    globalThis: 'readonly',
  },
  rules: {
    // RISK-REL-002 收口（2026-10-03）：把「按设计如此」的规则显式定策，避免 1204 条告警里
    // 混入大量非缺陷噪声；保留 no-unused-vars 作为真实死代码信号（其余规则见下方注释）。
    //
    // 444 条：RN 允许内联 style；本项目用内联 style 承载动态主题色（如 editorTheme 明暗切换），
    // 逐条外提收益低、回归风险高。
    'react-native/no-inline-styles': 'off',
    // 56 条：no-catch-shadow 是 IE8 时代规则；ES2019 起 catch 绑定不再污染外层作用域，规则本身已过时。
    'no-catch-shadow': 'off',
    // 29 条：位运算集中出现在 crypto/hash/颜色工具，属有意为之。
    'no-bitwise': 'off',
    // 20 条：React Native 常见的内联 render 函数/组件工厂（renderItem、headerRight 等），属有意为之。
    'react/no-unstable-nested-components': 'off',
    // 111 条：绝大多数是 `catch (error)` 遮蔽外层同名变量，属命名风格；
    // 保留为告警以便后续在具体文件内按需收敛（rename pass），不属本轮功能缺陷。
    'no-shadow': 'warn',
  },
  overrides: [
    {
      files: ['e2e/**/*.js'],
      globals: {
        by: 'readonly',
        device: 'readonly',
        element: 'readonly',
      },
    },
  ],
};
