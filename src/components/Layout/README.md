# 布局组件

本目录保留 RN 页面实际使用的布局辅助组件：

- **Container.js**：内容容器，提供统一内边距与背景。
- **TabBar.js**：底部标签栏。

> 旧的 Web 端 `MainLayout`（依赖 `antd` / `react-router-dom`）已移除，避免被 RN 打包链路误引用；页面骨架请使用 `src/components/viewer/ViewerLayout` 或各屏幕自身的安全区布局。
