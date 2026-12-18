/**
 * 统一四态占位组件
 *
 * 只负责 loading / empty / error 三种非成功态；成功态由页面内容自行渲染。
 * 统一 testID 约定：state.<scope>.<status>，错误重试为 action.<scope>.retry，
 * 空态主动作为 action.<scope>.emptyAction，便于 adb / uiautomator 取证。
 */
import React from 'react';
import EmptyState from './EmptyState';
import ErrorState from './ErrorState';
import Loading from './Loading';
import ListSkeleton from './ListSkeleton';
import { useTheme } from '../../context/ThemeContext';

/**
 * 把 thunk 的 rejectWithValue 载荷（字符串 / Error / {message}）收敛成可展示文案。
 */
export const resolveStateMessage = (error, fallback = '请稍后重试') => {
  if (!error) {
    return fallback;
  }
  if (typeof error === 'string') {
    return error;
  }
  return error.message || error.error?.message || fallback;
};

const ScreenState = ({
  status = 'loading',
  scope = 'screen',
  title,
  message,
  icon,
  onRetry,
  retryLabel,
  actionLabel,
  onAction,
  actionTestID,
  loadingText,
  style,
  testID,
  // NA-UX-11：列表类 loading 可用结构骨架代替居中转圈；表单/详情保持转圈。
  skeleton = false,
  skeletonRows = 5,
}) => {
  const { colors } = useTheme();
  const resolvedTestID = testID || `state.${scope}.${status}`;

  if (status === 'loading') {
    if (skeleton) {
      return (
        <ListSkeleton
          rows={skeletonRows}
          colors={colors}
          accessibilityLabel={loadingText || title || '正在加载列表'}
          testID={resolvedTestID}
          style={style}
        />
      );
    }
    return (
      <Loading
        testID={resolvedTestID}
        text={loadingText || title || '加载中...'}
        style={style}
      />
    );
  }

  if (status === 'error') {
    return (
      <ErrorState
        testID={resolvedTestID}
        title={title || '加载失败'}
        message={message}
        onRetry={onRetry}
        buttonTitle={retryLabel}
        retryTestID={`action.${scope}.retry`}
        style={style}
      />
    );
  }

  return (
    <EmptyState
      testID={resolvedTestID}
      icon={icon}
      title={title}
      message={message}
      buttonTitle={actionLabel}
      onButtonPress={onAction}
      buttonTestID={actionTestID || `action.${scope}.emptyAction`}
      style={style}
    />
  );
};

export default ScreenState;
