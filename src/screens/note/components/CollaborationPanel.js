/**
 * 笔记协作面板（NA-EXT-03）。
 *
 * 只负责「成员」与「连接状态」的展示/邀请/移除；WebSocket 连接由编辑器
 * 持有（关闭面板不应断开正在进行的协作）。服务端契约见
 * src/services/api/noteCollaborationApi.js。
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Modal,
  ScrollView,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../../context/ThemeContext';
import { modalAnimationType } from '../../../utils/motion';
import noteCollaborationApi from '../../../services/api/noteCollaborationApi';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../../utils/responsiveLayout';

const PERMISSION_OPTIONS = [
  { value: 'read', label: '只读' },
  { value: 'write', label: '可编辑' },
];

const START_REASON_TEXT = {
  realm_unavailable: '本地笔记库暂时不可用，请稍后重试',
  not_found: '笔记不存在或已被删除',
  offline: '当前离线，请联网后再开启协作',
  push_failed: '笔记尚未同步到服务端，请稍后重试',
  no_token: '登录状态已失效，请重新登录',
};

const initialOf = name => (name ? String(name).charAt(0).toUpperCase() : '?');

export const CollaborationPanel = ({
  visible,
  onClose,
  noteTitle,
  serverNoteId,
  isOwner,
  isConnected,
  isConnecting,
  connectionError,
  collaboratorCount,
  onStart,
  onRetry,
}) => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = getStyles(theme);

  const [members, setMembers] = useState([]);
  const [loadState, setLoadState] = useState('idle');
  const [loadError, setLoadError] = useState('');
  const [username, setUsername] = useState('');
  const [permission, setPermission] = useState('read');
  const [inviteState, setInviteState] = useState('idle');
  const [inviteError, setInviteError] = useState('');
  const [removeId, setRemoveId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [startState, setStartState] = useState('idle');
  const [startError, setStartError] = useState('');

  const loadMembers = useCallback(async () => {
    if (!serverNoteId) {
      setMembers([]);
      setLoadState('idle');
      return;
    }
    setLoadState('loading');
    setLoadError('');
    try {
      const items = await noteCollaborationApi.listCollaborations(serverNoteId);
      setMembers(items);
      setLoadState(items.length > 0 ? 'success' : 'empty');
    } catch (error) {
      setLoadError(error?.message || '协作成员加载失败');
      setLoadState('error');
    }
  }, [serverNoteId]);

  useEffect(() => {
    if (visible) {
      loadMembers();
    }
  }, [visible, loadMembers]);

  const handleStart = async () => {
    if (!onStart) {
      return;
    }
    setStartState('loading');
    setStartError('');
    try {
      const result = await onStart();
      if (result?.ok) {
        setStartState('success');
      } else {
        setStartState('error');
        setStartError(
          START_REASON_TEXT[result?.reason] || '笔记同步失败，请稍后重试',
        );
      }
    } catch (error) {
      setStartState('error');
      setStartError(error?.message || '笔记同步失败，请稍后重试');
    }
  };

  const handleInvite = async () => {
    const name = username.trim();
    if (!name) {
      setInviteState('error');
      setInviteError('请输入协作者用户名');
      return;
    }
    setInviteState('loading');
    setInviteError('');
    setActionError('');
    try {
      await noteCollaborationApi.createCollaboration({
        note: serverNoteId,
        username: name,
        permission,
      });
      setUsername('');
      setInviteState('success');
      await loadMembers();
    } catch (error) {
      setInviteState('error');
      setInviteError(error?.message || '邀请失败');
    }
  };

  const handleRemove = async member => {
    if (!member?.id) {
      return;
    }
    if (removeId !== member.id) {
      setRemoveId(member.id);
      return;
    }
    setActionError('');
    try {
      await noteCollaborationApi.removeCollaboration(member.id);
      setRemoveId(null);
      await loadMembers();
    } catch (error) {
      setActionError(error?.message || '移除失败');
    }
  };

  const statusColor = isConnecting
    ? theme.colors.warning || '#F59E0B'
    : isConnected
      ? theme.colors.success || '#10B981'
      : theme.colors.textSecondary;
  const statusText = isConnecting
    ? '协作连接中…'
    : isConnected
      ? collaboratorCount > 0
        ? `${collaboratorCount + 1} 人在线`
        : '已连接'
      : '协作未连接';

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('fade')}
      onRequestClose={onClose}
    >
      <View style={styles.overlay} testID="screen.collaborationPanel">
        <View
          style={[styles.card, { paddingBottom: Math.max(insets.bottom, 16) }]}
        >
          <View style={styles.header}>
            <Text style={styles.title}>笔记协作</Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭协作面板"
              testID="action.collaborationPanel.close"
              style={styles.closeButton}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Icon name="close" size={22} color={theme.colors.text} />
            </TouchableOpacity>
          </View>
          <Text style={styles.subtitle} numberOfLines={1}>
            {noteTitle || '当前笔记'}
          </Text>

          {!serverNoteId ? (
            <View style={styles.section} testID="state.collaborationPanel.notSynced">
              <Text style={styles.hint}>
                笔记尚未同步到服务端。开启协作会先上行当前标题与正文，成功后建立实时连接。
              </Text>
              {startError ? (
                <Text
                  style={styles.error}
                  testID="state.collaborationPanel.startError"
                >
                  {startError}
                </Text>
              ) : null}
              <TouchableOpacity
                onPress={handleStart}
                disabled={startState === 'loading'}
                accessibilityRole="button"
                accessibilityLabel="同步并开启协作"
                accessibilityState={{ disabled: startState === 'loading' }}
                testID="action.collaborationPanel.start"
                style={[
                  styles.primaryButton,
                  startState === 'loading' && styles.buttonDisabled,
                ]}
              >
                {startState === 'loading' ? (
                  <ActivityIndicator
                    size="small"
                    color={theme.colors.onPrimary || '#FFFFFF'}
                  />
                ) : (
                  <Text style={styles.primaryButtonText}>同步并开启协作</Text>
                )}
              </TouchableOpacity>
            </View>
          ) : (
            <ScrollView
              style={styles.body}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: 8 }}
            >
              <View
                style={styles.connectionRow}
                testID="state.collaborationPanel.connection"
              >
                <View
                  style={[styles.statusDot, { backgroundColor: statusColor }]}
                />
                <Text style={styles.statusText}>{statusText}</Text>
                {!isConnected && !isConnecting && onRetry ? (
                  <TouchableOpacity
                    onPress={onRetry}
                    accessibilityRole="button"
                    accessibilityLabel="重新连接协作"
                    testID="action.collaborationPanel.reconnect"
                    style={styles.linkButton}
                  >
                    <Text style={styles.linkText}>重连</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              {connectionError ? (
                <Text
                  style={styles.error}
                  testID="state.collaborationPanel.connectionError"
                >
                  {connectionError}
                </Text>
              ) : null}

              <Text style={styles.sectionTitle}>协作者</Text>
              {loadState === 'loading' ? (
                <ActivityIndicator
                  size="small"
                  color={theme.colors.primary}
                  testID="state.collaborationPanel.loading"
                />
              ) : null}
              {loadState === 'error' ? (
                <View testID="state.collaborationPanel.loadError">
                  <Text style={styles.error}>{loadError}</Text>
                  <TouchableOpacity
                    onPress={loadMembers}
                    accessibilityRole="button"
                    accessibilityLabel="重新加载协作成员"
                    testID="action.collaborationPanel.retry"
                    style={styles.linkButton}
                  >
                    <Text style={styles.linkText}>重试</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              {loadState === 'empty' ? (
                <Text
                  style={styles.hint}
                  testID="state.collaborationPanel.empty"
                >
                  还没有协作者
                </Text>
              ) : null}
              {loadState === 'success'
                ? members.map(member => (
                    <View
                      key={member.id}
                      style={styles.memberRow}
                      testID={`item.collaborationPanel.${member.id}`}
                    >
                      <View style={styles.avatar}>
                        <Text style={styles.avatarText}>
                          {initialOf(member.username)}
                        </Text>
                      </View>
                      <View style={styles.memberInfo}>
                        <Text style={styles.memberName}>
                          {member.username}
                        </Text>
                        <Text style={styles.memberPermission}>
                          {member.permissionLabel}
                        </Text>
                      </View>
                      {isOwner ? (
                        <TouchableOpacity
                          onPress={() => handleRemove(member)}
                          accessibilityRole="button"
                          accessibilityLabel={
                            removeId === member.id
                              ? `确认移除协作者 ${member.username}`
                              : `移除协作者 ${member.username}`
                          }
                          testID={`action.collaborationPanel.remove.${member.id}`}
                          style={styles.removeButton}
                        >
                          <Text style={styles.removeText}>
                            {removeId === member.id ? '确认移除' : '移除'}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  ))
                : null}
              {actionError ? (
                <Text
                  style={styles.error}
                  testID="state.collaborationPanel.actionError"
                >
                  {actionError}
                </Text>
              ) : null}

              {isOwner ? (
                <View style={styles.inviteBox} testID="state.collaborationPanel.inviteForm">
                  <Text style={styles.sectionTitle}>邀请协作者</Text>
                  <TextInput
                    value={username}
                    onChangeText={value => {
                      setUsername(value);
                      setInviteError('');
                    }}
                    placeholder="输入对方用户名"
                    placeholderTextColor={theme.colors.textSecondary}
                    autoCapitalize="none"
                    style={styles.input}
                    accessibilityLabel="协作者用户名"
                    testID="input.collaborationPanel.username"
                  />
                  <View style={styles.permissionRow}>
                    {PERMISSION_OPTIONS.map(option => {
                      const selected = permission === option.value;
                      return (
                        <TouchableOpacity
                          key={option.value}
                          onPress={() => setPermission(option.value)}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          accessibilityLabel={`协作者权限：${option.label}`}
                          testID={`action.collaborationPanel.permission.${option.value}`}
                          style={[
                            styles.permissionChip,
                            selected && styles.permissionChipSelected,
                          ]}
                        >
                          <Text
                            style={[
                              styles.permissionChipText,
                              selected && styles.permissionChipTextSelected,
                            ]}
                          >
                            {option.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {inviteError ? (
                    <Text
                      style={styles.error}
                      testID="state.collaborationPanel.inviteError"
                    >
                      {inviteError}
                    </Text>
                  ) : null}
                  <TouchableOpacity
                    onPress={handleInvite}
                    disabled={inviteState === 'loading'}
                    accessibilityRole="button"
                    accessibilityLabel="邀请协作者"
                    accessibilityState={{ disabled: inviteState === 'loading' }}
                    testID="action.collaborationPanel.invite"
                    style={[
                      styles.primaryButton,
                      inviteState === 'loading' && styles.buttonDisabled,
                    ]}
                  >
                    {inviteState === 'loading' ? (
                      <ActivityIndicator
                    size="small"
                    color={theme.colors.onPrimary || '#FFFFFF'}
                  />
                    ) : (
                      <Text style={styles.primaryButtonText}>发送邀请</Text>
                    )}
                  </TouchableOpacity>
                </View>
              ) : null}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
};

const getStyles = theme =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.45)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
    },
    card: {
      width: '100%',
      maxWidth: 520,
      maxHeight: '82%',
      borderRadius: 14,
      backgroundColor: theme.colors.card || theme.colors.surface,
      paddingTop: 16,
      paddingHorizontal: 18,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    title: {
      fontSize: 18,
      fontWeight: '600',
      color: theme.colors.text,
    },
    closeButton: {
      padding: 4,
    },
    subtitle: {
      marginTop: 2,
      marginBottom: 12,
      fontSize: 12,
      color: theme.colors.textSecondary,
    },
    body: {
      flexGrow: 0,
    },
    section: {
      paddingBottom: 8,
    },
    sectionTitle: {
      marginTop: 10,
      marginBottom: 6,
      fontSize: 14,
      fontWeight: '600',
      color: theme.colors.text,
    },
    hint: {
      fontSize: 13,
      lineHeight: 19,
      color: theme.colors.textSecondary,
    },
    connectionRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    statusDot: {
      width: 9,
      height: 9,
      borderRadius: 5,
      marginRight: 8,
    },
    statusText: {
      flex: 1,
      fontSize: 13,
      color: theme.colors.text,
    },
    linkButton: {
      paddingVertical: 4,
      paddingHorizontal: 6,
    },
    linkText: {
      fontSize: 13,
      color: theme.colors.primary,
    },
    error: {
      marginTop: 6,
      fontSize: 13,
      color: theme.colors.error || '#DC2626',
    },
    memberRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    avatar: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: theme.colors.primary,
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 10,
    },
    avatarText: {
      color: theme.colors.onPrimary || '#FFFFFF',
      fontWeight: '600',
      fontSize: 15,
    },
    memberInfo: {
      flex: 1,
    },
    memberName: {
      fontSize: 14,
      color: theme.colors.text,
      maxFontSizeMultiplier: MAX_FONT_SIZE_MULTIPLIER,
    },
    memberPermission: {
      marginTop: 1,
      fontSize: 12,
      color: theme.colors.textSecondary,
      maxFontSizeMultiplier: MAX_FONT_SIZE_MULTIPLIER,
    },
    removeButton: {
      paddingVertical: 8,
      paddingHorizontal: 10,
      minHeight: 44,
      justifyContent: 'center',
    },
    removeText: {
      fontSize: 13,
      color: theme.colors.error || '#DC2626',
    },
    inviteBox: {
      marginTop: 8,
    },
    input: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      color: theme.colors.text,
      backgroundColor: theme.colors.background,
    },
    permissionRow: {
      flexDirection: 'row',
      marginTop: 8,
    },
    permissionChip: {
      paddingVertical: 8,
      paddingHorizontal: 14,
      minHeight: 40,
      borderRadius: 20,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      marginRight: 8,
      justifyContent: 'center',
    },
    permissionChipSelected: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    permissionChipText: {
      fontSize: 13,
      color: theme.colors.text,
    },
    permissionChipTextSelected: {
      color: theme.colors.onPrimary || '#FFFFFF',
    },
    primaryButton: {
      marginTop: 12,
      minHeight: 44,
      borderRadius: 10,
      backgroundColor: theme.colors.primary,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 16,
    },
    buttonDisabled: {
      opacity: 0.6,
    },
    primaryButtonText: {
      color: theme.colors.onPrimary || '#FFFFFF',
      fontSize: 15,
      fontWeight: '600',
    },
  });

export default CollaborationPanel;
