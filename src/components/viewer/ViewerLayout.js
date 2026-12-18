import React from 'react';
import { View, StyleSheet, Platform, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import FileHistoryNavigation from './FileHistoryNavigation';
import AllInOneToolbar from '../common/AllInOneToolbar';

/**
 * 文档查看器通用布局组件
 * 确保所有查看器的布局一致性，内容区域紧贴工具栏下方
 */
const ViewerLayout = ({
  colors,
  children,
  style,
  contentStyle,
  headerLeft,
  headerRight,
  title,
  showToolbar = true,
  toolbarHeight = 56, // 标准工具栏高度
  showHistoryNavigation = true, // 是否显示历史导航
  historyNavigationHeight = 28, // 历史导航组件高度（缩小）
  noteId, // 笔记ID，用于历史导航
  navigation, // 导航对象
  // 工具栏相关props
  toolbarProps = {},
  showExternalToolbar = true, // 是否显示工具栏
  // 工具栏模式：决定哪些工具组可见（canvas / paged / pdf / markdown / file-viewer）。
  // 不传时沿用 toolbarProps.mode，最后回落到 canvas，避免调用方漏传时静默按 canvas 渲染。
  toolbarMode,
}) => {
  const insets = useSafeAreaInsets();
  // 顶部安全区：取设备真实状态栏高度与旧硬编码值的较大者。
  // 刘海屏（iPhone 47~59）不再被 44 裁切；测试/无 Provider 时 insets 为 0，
  // 回落 44/24，与历史行为一致。
  const statusBarTop = Math.max(insets?.top || 0, Platform.OS === 'ios' ? 44 : 24);
  // 底部安全区：内容区让出 Home Indicator / 手势条，避免画布底边被系统手势截获。
  const bottomInset = insets?.bottom || 0;
  // 横屏/分屏时刘海可能位于左右侧，整页让出左右 inset，避免工具栏和内容被挖孔遮挡。
  const horizontalInsetStyle = {
    paddingLeft: insets?.left || 0,
    paddingRight: insets?.right || 0,
  };

  return (
  <View
    testID="viewerLayout.container"
    style={[
      styles.container,
      { backgroundColor: colors?.background },
      horizontalInsetStyle,
      style,
    ]}
  >
    {/* 工具栏区域 */}
    {showToolbar && (
      <View
        testID="viewerLayout.toolbar"
        style={[
          styles.toolbar,
          {
            height: toolbarHeight,
            paddingTop: statusBarTop,
            backgroundColor: colors?.surface || colors?.background,
          },
        ]}
      >
        {/* 左侧按钮 */}
        {!!headerLeft && (
          <View style={styles.headerLeftWrap} pointerEvents="box-none">
            {headerLeft}
          </View>
        )}


        {/* 标题 */}
        {title && (
          <View style={styles.titleContainer}>
            <Text style={[styles.titleText, { color: colors?.text }]} numberOfLines={1}>
              {title}
            </Text>
          </View>
        )}

        {/* 右侧按钮 */}
        {!!headerRight && (
          <View style={styles.headerRightWrap} pointerEvents="box-none">
            {headerRight}
          </View>
        )}
      </View>
    )}

    {/* 历史导航组件 - 位于标题栏和工具栏之间，高度受控 */}
    {showHistoryNavigation && noteId && navigation && (
      <View style={[styles.historyNavigationContainer, { height: historyNavigationHeight }]}>
        <FileHistoryNavigation
          noteId={noteId}
          navigation={navigation}
          colors={colors}
          compact={true}
        />
      </View>
    )}

    {/* 工具栏 */}
    {showExternalToolbar && (
      <View style={styles.toolbarContainer}>
        <AllInOneToolbar
          // 必须先展开 toolbarProps，再显式指定 mode：
          // 反过来的话，只要 toolbarProps 里存在 mode 键（哪怕是 '' 或 null），
          // 就会把整条回退链（toolbarProps.mode -> toolbarMode -> 'canvas'）覆盖掉，
          // 导致调用点漏传/传空时工具栏静默按 canvas 渲染（拿不到 PDF 书签组等）。
          {...toolbarProps}
          mode={toolbarProps.mode || toolbarMode || 'canvas'}
        />
      </View>
    )}

    {/* 内容区域 - 使用flex布局自动填充剩余空间 */}
    <View
      testID="viewerLayout.content"
      style={[
        styles.contentContainer,
        bottomInset ? { paddingBottom: bottomInset } : null,
        contentStyle,
      ]}
    >
      {children}
    </View>
  </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    // paddingTop 由组件内按 safe-area inset 动态给出（旧值 44/24 作为回落）。
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(0,0,0,0.1)',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    zIndex: 10, // 确保工具栏在最上层
  },
  headerLeftWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 80,
    justifyContent: 'flex-start',
  },
  headerRightWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 80,
    justifyContent: 'flex-end',
  },
  titleContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  titleText: {
    fontSize: 18,
    fontWeight: '600',
    textAlign: 'center',
  },
  historyNavigationContainer: {
    backgroundColor: 'rgba(248, 249, 250, 0.95)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(0,0,0,0.1)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    overflow: 'hidden', // 确保内容不超出高度限制
    zIndex: 9, // 确保历史导航在内容之上，但在工具栏之下
  },
  toolbarContainer: {
    backgroundColor: 'transparent',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(0,0,0,0.1)',
    zIndex: 8,
  },
  contentContainer: {
    flex: 1,
    zIndex: 1, // 确保内容可见，但低于工具栏和历史导航
    // 动态样式会覆盖这些默认值
  },
});

export default ViewerLayout;
