# 导航目录

这个目录包含应用的导航配置和组件。

## 导航结构

- **AppNavigator.js**：应用的主导航器（`src/App.js` 实际渲染的唯一入口），整合底部 Tab 与各业务堆栈
- **AuthNavigator.js**：认证相关的导航堆栈
- **ReminderNavigator.js / SettingsNavigator.js / KnowledgeNavigator.js / GroupsNavigator.js**：各业务子栈
- **navigationRef.js**：全局导航引用与导航队列

> 说明（RISK-NAV-001）：此前的 `MainNavigator.js` 从未被任何入口渲染，且 import 了不存在的
> `../screens/notes`、注册了无 schema 的 `TemplateEditor`。它已删除；原先只在它里面登记的
> `NoteEditor`/`NoteList`/`TagNotes` 已在 `AppNavigator.js` 的 HomeStack 中登记为真实可达路由。

## 导航类型

应用使用React Navigation库实现导航功能，包括：

1. 堆栈导航（Stack Navigation）：用于屏幕间的前进和后退
2. 底部标签导航（Tab Navigation）：用于主要功能模块间的切换
3. 抽屉导航（Drawer Navigation）：用于侧边菜单

## 导航参数

导航参数应该在导航器中定义，并在屏幕组件中通过props.route.params访问。
