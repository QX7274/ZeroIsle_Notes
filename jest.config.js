module.exports = {
  preset: 'react-native',
  // 只在这些目录中发现测试/构建 haste 映射。此前缺省 roots 会让 Jest 遍历
  // 整个 worktree；本地取证目录 `.local/audit/gradle-home` 有数万目录，
  // 单次启动会卡住数分钟。这里覆盖现有全部 Jest 用例所在目录。
  roots: [
    '<rootDir>/src',
    '<rootDir>/admin_system/frontend/src',
    '<rootDir>/web/js',
    '<rootDir>/scripts',
  ],
  setupFiles: [
    '<rootDir>/src/tests/jestSetup.js',
  ],
transform: {
    '^.+\\.(js|jsx|ts|tsx)$': ['babel-jest', { configFile: './babel.config.js' }],
  },
  // transform: {
  //   '^.+\\.(js|jsx|ts|tsx)$': ['babel-jest', { configFile: './babel.config.js' }],
  // },
  transformIgnorePatterns: [
    'node_modules/(?!(react-native|@react-native|@react-navigation|react-native-reanimated|react-native-gesture-handler|react-native-paper|@react-native-community|@shopify/react-native-skia|react-native-vector-icons|react-native-safe-area-context|react-native-screens|react-native-device-info|@react-native-async-storage|react-native-voice|react-native-permissions|@react-native-google-signin|axios|react-native-linear-gradient|react-redux|@reduxjs/toolkit|immer|react-native-keychain)/)',
  ],
  moduleNameMapper: {
    '^react-native-keychain$': '<rootDir>/src/tests/__mocks__/reactNativeKeychainMock.js',
    '\\.(jpg|jpeg|png|gif|eot|otf|webp|svg|ttf|woff|woff2|mp4|webm|wav|mp3|m4a|aac|oga)$': '<rootDir>/src/tests/__mocks__/fileMock.js',
  },
  testPathIgnorePatterns: [
    '/node_modules/',
    '<rootDir>/output/',
    '<rootDir>/e2e/',
    // 本地取证目录（Android/gradle 缓存可达数万目录），不参与测试发现。
    '<rootDir>/.local/',
    '<rootDir>/tmp/',
  ],
  modulePathIgnorePatterns: [
    '<rootDir>/output/',
    // haste map 会尊重 modulePathIgnorePatterns；忽略取证/临时产物，
    // 否则每次 Jest 启动都要爬取 .local/audit/gradle-home 的数千个目录。
    '<rootDir>/.local/',
    '<rootDir>/tmp/',
  ],
};
