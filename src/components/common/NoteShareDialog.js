/**
 * 笔记分享对话框组件
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Modal, TouchableOpacity, TextInput, ScrollView, Alert, ActivityIndicator } from 'react-native';
import Button from './Button';
import { showToast } from './ToastHelper';
import Icon from 'react-native-vector-icons/MaterialIcons';
import DateTimePicker from '@react-native-community/datetimepicker';
import Clipboard from '@react-native-clipboard/clipboard';
import * as noteShareApi from '../../services/api/noteShareApi';
import { ensureNoteUploadedForShare } from '../../services/notes/sharePreparation';
import { buildShareUrl } from '../../utils/shareLink';
import { useTheme } from '@react-navigation/native';
import { describeError } from '../../utils/errorMessage';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../utils/responsiveLayout';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';

// 后端序列化器返回 share_type（link|email|user），界面历史代码按 access_type 展示。
const normalizeShare = (share) => {
  if (!share || typeof share !== 'object') {
    return share;
  }
  if (share.access_type) {
    return share;
  }
  const accessType =
    share.share_type === 'link' && share.is_password_protected
      ? 'password'
      : {
          link: 'link',
          email: 'specific_users',
          user: 'specific_users',
        }[share.share_type] || 'link';
  return { ...share, access_type: accessType };
};

const NoteShareDialog = ({ visible, onClose, noteId, noteTitle, navigation }) => {
  // 创建一个引用，用于存储Modal的dismiss方法
  const modalRef = useRef(null);

  // 获取主题颜色
  const { colors } = useTheme();

  // 获取动态样式
  const styles = getStyles(colors);

  // 分享设置状态
  const [accessType, setAccessType] = useState('link');
  const [password, setPassword] = useState('');
  const [expiresAt, setExpiresAt] = useState(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [allowedEmails, setAllowedEmails] = useState('');

  // 分享结果状态
  const [shareResult, setShareResult] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [existingShares, setExistingShares] = useState([]);
  const [showExistingShares, setShowExistingShares] = useState(false);
  // NA-SHARE-02/09：加载失败不再伪装成「暂无分享记录」；表单校验与创建
  // 失败改为对话框内可见错误，不再用阻塞 Alert 打断操作。
  const [sharesError, setSharesError] = useState('');
  const [formError, setFormError] = useState('');

  // 加载现有分享
  const loadExistingShares = useCallback(async () => {
    try {
      setIsLoading(true);
      setSharesError('');
      const response = await noteShareApi.getNoteShares(noteId);
      const list = Array.isArray(response) ? response : response?.data || [];
      setExistingShares(list.map(normalizeShare));
    } catch (error) {
      console.error('加载分享失败:', error);
      setSharesError(
        describeError(error, { action: '加载分享记录' }).message ||
          '加载分享记录失败，请重试',
      );
    } finally {
      setIsLoading(false);
    }
  }, [noteId]);

  // 加载笔记的现有分享
  useEffect(() => {
    if (visible && noteId) {
      loadExistingShares();
    }
  }, [loadExistingShares, noteId, visible]);

  const describePreparationFailure = (reason) => {
    switch (reason) {
      case 'offline':
        return '离线状态无法创建分享，请先联网同步笔记';
      case 'not_found':
        return '笔记不存在，请先保存笔记';
      case 'realm_unavailable':
        return '本地笔记暂不可用，请重启应用后重试';
      default:
        return '笔记尚未同步到服务器，请稍后重试';
    }
  };

  // 应用内预览公开分享（NA-SHARE-05/06）：创建/已有分享都可进入只读查看页。
  const openSharePreview = (share) => {
    const code = share?.share_code;
    if (!code) {
      showToast.info('该分享没有可预览的链接');
      return;
    }
    if (navigation && typeof navigation.navigate === 'function') {
      navigation.navigate('SharedNote', {
        code,
        title: share.note_title || noteTitle || '',
      });
      return;
    }
    showToast.info('当前页面无法打开预览');
  };

  // 创建分享
  const handleCreateShare = async () => {
    setFormError('');
    if (!noteId) {
      setFormError('请先保存笔记');
      return;
    }

    try {
      setIsLoading(true);

      // NA-SHARE-04：后端按服务端 UUID 找 Note；本地尚未上行时先同步，失败就
      // 明确提示，不让用户拿到一个必然 404 的「创建成功」。
      const prepared = await ensureNoteUploadedForShare(noteId);
      if (!prepared.ok) {
        setFormError(describePreparationFailure(prepared.reason));
        return;
      }

      // 准备分享数据
      // NA-SHARE-07：后端 NoteShare 没有 is_editable 字段，也没有公开编辑接口；
      // 前端不再发送该选项，避免「开启允许编辑」实际被静默忽略。
      const shareData = {
        note_id: noteId,
        access_type: accessType,
      };

      // 根据访问类型添加额外数据
      if (accessType === 'password') {
        if (!password) {
          setFormError('请设置访问密码');
          return;
        }
        shareData.password = password;
      } else if (accessType === 'specific_users') {
        if (!allowedEmails) {
          setFormError('请输入允许访问的用户邮箱');
          return;
        }
        // 分割邮箱地址并去除空白
        const emails = allowedEmails.split(',').map(email => email.trim()).filter(email => email);
        if (emails.length === 0) {
          setFormError('请输入有效的邮箱地址');
          return;
        }
        shareData.allowed_users_emails = emails;
      }

      // 添加过期时间
      if (expiresAt) {
        shareData.expires_at = expiresAt.toISOString();
      }

      // 创建分享
      const response = await noteShareApi.createNoteShare(shareData);
      const payload = response?.data || response;
      setShareResult(payload ? normalizeShare(payload) : null);
      setFormError('');
      showToast.success('分享创建成功');

      // 重新加载分享列表
      loadExistingShares();
    } catch (error) {
      console.error('创建分享失败:', error);
      // 不再弹阻塞 Alert：错误留在表单内，用户可直接修改后重试。
      setFormError(
        error.response?.data?.error ||
          describeError(error, { action: '创建分享' }).message,
      );
    } finally {
      setIsLoading(false);
    }
  };

  // 复制分享链接
  const copyShareLink = (shareUrl) => {
    const fullUrl = buildShareUrl(shareUrl);
    Clipboard.setString(fullUrl);
    showToast.success('链接已复制到剪贴板');
  };

  // 删除分享
  const handleDeleteShare = async (shareId) => {
    Alert.alert(
      '删除分享',
      '确定要删除这个分享吗？删除后无法恢复。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: async () => {
            try {
              setIsLoading(true);
              await noteShareApi.deleteNoteShare(shareId);
              showToast.success('分享已删除');
              loadExistingShares();
            } catch (error) {
              console.error('删除分享失败:', error);
              showToast.error('删除失败，请稍后重试');
            } finally {
              setIsLoading(false);
            }
          },
        },
      ]
    );
  };

  // 查看分享统计与最近访问
  const handleShowShareStats = async (shareId) => {
    try {
      setIsLoading(true);
      const [stats, logsResponse] = await Promise.all([
        noteShareApi.getNoteShareStats(shareId),
        noteShareApi.getShareAccessLogs(shareId, {page_size: 5}),
      ]);
      const logs = Array.isArray(logsResponse)
        ? logsResponse
        : logsResponse?.results || logsResponse?.data || [];
      const viewLimit = stats?.max_view_count
        ? `${stats.view_count}/${stats.max_view_count}`
        : `${stats?.view_count ?? 0}`;
      const lines = [
        `查看次数：${viewLimit}`,
        `独立访客：${stats?.unique_visitors ?? 0}`,
        `访问记录：${stats?.access_log_count ?? logs.length} 条`,
      ];
      if (logs.length > 0) {
        lines.push('', '最近访问：');
        logs.slice(0, 5).forEach(log => {
          const time = log.timestamp ? new Date(log.timestamp).toLocaleString() : '未知时间';
          lines.push(`${time}${log.ip ? ` · ${log.ip}` : ''}`);
        });
      }
      Alert.alert('分享统计', lines.join('\n'));
    } catch (error) {
      console.error('加载分享统计失败:', error);
      showToast.error(
        describeError(error, { action: '加载分享统计' }).message,
      );
    } finally {
      setIsLoading(false);
    }
  };

  // 重置分享链接
  const handleResetShareLink = async (shareId) => {
    Alert.alert(
      '重置链接',
      '确定要重置分享链接吗？旧链接将失效。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '重置',
          onPress: async () => {
            try {
              setIsLoading(true);
              await noteShareApi.resetShareLink(shareId);
              showToast.success('分享链接已重置');
              // 重新拉取列表，拿到服务端重新生成的 share_url（apiClient 已解包，不能再读 response.data）
              await loadExistingShares();
            } catch (error) {
              console.error('重置链接失败:', error);
              showToast.error('重置链接失败，请稍后重试');
            } finally {
              setIsLoading(false);
            }
          },
        },
      ]
    );
  };

  // 渲染访问类型选择器
  const renderAccessTypeSelector = () => (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
        访问方式
      </Text>
      <View style={styles.accessTypeContainer}>
        <TouchableOpacity
          style={[styles.accessTypeButton, accessType === 'public' && styles.accessTypeButtonActive]}
          onPress={() => {
            setAccessType('public');
            setFormError('');
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: accessType === 'public' }}
          accessibilityLabel="公开访问"
          testID="action.share.access.public"
        >
          <Icon name="public" size={24} color={accessType === 'public' ? colors.primary : colors.text} />
          <Text style={styles.accessTypeText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
            公开访问
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.accessTypeButton, accessType === 'link' && styles.accessTypeButtonActive]}
          onPress={() => {
            setAccessType('link');
            setFormError('');
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: accessType === 'link' }}
          accessibilityLabel="链接访问"
          testID="action.share.access.link"
        >
          <Icon name="link" size={24} color={accessType === 'link' ? colors.primary : colors.text} />
          <Text style={styles.accessTypeText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
            链接访问
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.accessTypeButton, accessType === 'password' && styles.accessTypeButtonActive]}
          onPress={() => {
            setAccessType('password');
            setFormError('');
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: accessType === 'password' }}
          accessibilityLabel="密码访问"
          testID="action.share.access.password"
        >
          <Icon name="lock" size={24} color={accessType === 'password' ? colors.primary : colors.text} />
          <Text style={styles.accessTypeText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
            密码访问
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.accessTypeButton, accessType === 'specific_users' && styles.accessTypeButtonActive]}
          onPress={() => {
            setAccessType('specific_users');
            setFormError('');
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: accessType === 'specific_users' }}
          accessibilityLabel="指定用户访问"
          testID="action.share.access.users"
        >
          <Icon name="people" size={24} color={accessType === 'specific_users' ? colors.primary : colors.text} />
          <Text style={styles.accessTypeText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
            指定用户
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  // 渲染密码输入框
  const renderPasswordInput = () => {
    if (accessType !== 'password') {return null;}

    return (
      <View style={styles.section}>
        <Text style={styles.sectionTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
          访问密码
        </Text>
        <TextInput
          style={styles.input}
          value={password}
          onChangeText={setPassword}
          placeholder="设置访问密码"
          secureTextEntry
          accessibilityLabel="访问密码"
          testID="input.share.password"
        />
      </View>
    );
  };

  // 渲染指定用户输入框
  const renderAllowedUsersInput = () => {
    if (accessType !== 'specific_users') {return null;}

    return (
      <View style={styles.section}>
        <Text style={styles.sectionTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
          允许访问的用户
        </Text>
        <TextInput
          style={styles.input}
          value={allowedEmails}
          onChangeText={setAllowedEmails}
          placeholder="输入邮箱地址，多个用逗号分隔"
          multiline
          accessibilityLabel="允许访问的用户邮箱，多个用逗号分隔"
          testID="input.share.allowedUsers"
        />
        <Text style={styles.helperText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
          多个邮箱请用逗号分隔
        </Text>
      </View>
    );
  };

  // 渲染过期时间设置
  const renderExpirationSetting = () => (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
        过期时间
      </Text>
      <TouchableOpacity
        style={styles.datePickerButton}
        onPress={() => setShowDatePicker(true)}
        accessibilityRole="button"
        accessibilityLabel={`设置过期时间，当前${expiresAt ? expiresAt.toLocaleString() : '永不过期'}`}
        testID="action.share.expiration"
      >
        <Text style={styles.datePickerText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
          {expiresAt ? expiresAt.toLocaleString() : '永不过期'}
        </Text>
        <Icon name="event" size={24} color={colors.text} />
      </TouchableOpacity>

      {showDatePicker && (
        <DateTimePicker
          value={expiresAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)}
          mode="datetime"
          display="default"
          onChange={(event, selectedDate) => {
            setShowDatePicker(false);
            if (selectedDate) {
              setExpiresAt(selectedDate);
            }
          }}
        />
      )}

      {expiresAt && (
        <TouchableOpacity
          style={styles.clearDateButton}
          onPress={() => setExpiresAt(null)}
          accessibilityRole="button"
          accessibilityLabel="清除过期时间"
          testID="action.share.clearExpiration"
        >
          <Text style={styles.clearDateText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
            清除过期时间
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );

  // 渲染分享结果
  const renderShareResult = () => {
    if (!shareResult) {return null;}

    return (
      <View style={styles.shareResultContainer}>
        <Text style={styles.shareResultTitle}>分享成功</Text>
        {shareResult.share_url ? (
          <View style={styles.shareUrlContainer}>
            <Text style={styles.shareUrl} numberOfLines={1} ellipsizeMode="middle">
              {buildShareUrl(shareResult.share_url)}
            </Text>
            <TouchableOpacity
              style={styles.copyButton}
              testID="action.share.copy.result"
              accessibilityRole="button"
              accessibilityLabel="复制分享链接"
              onPress={() => copyShareLink(shareResult.share_url)}
            >
              <Icon name="content-copy" size={20} color={colors.white} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.copyButton}
              testID="action.share.preview.result"
              accessibilityRole="button"
              accessibilityLabel="预览分享"
              onPress={() => openSharePreview(shareResult)}
            >
              <Icon name="visibility" size={20} color={colors.white} />
            </TouchableOpacity>
          </View>
        ) : null}

        <View style={styles.shareInfoContainer}>
          <Text style={styles.shareInfoLabel}>访问方式:</Text>
          <Text style={styles.shareInfoValue}>
            {{
              'public': '公开访问',
              'link': '链接访问',
              'password': '密码访问',
              'specific_users': '指定用户',
            }[shareResult.access_type]}
          </Text>
        </View>

        {shareResult.access_type === 'password' && (
          <View style={styles.shareInfoContainer}>
            <Text style={styles.shareInfoLabel}>访问密码:</Text>
            <Text style={styles.shareInfoValue}>{password}</Text>
          </View>
        )}

        {shareResult.expires_at && (
          <View style={styles.shareInfoContainer}>
            <Text style={styles.shareInfoLabel}>过期时间:</Text>
            <Text style={styles.shareInfoValue}>
              {new Date(shareResult.expires_at).toLocaleString()}
            </Text>
          </View>
        )}
      </View>
    );
  };

  // 渲染现有分享列表
  const renderExistingShares = () => {
    if (sharesError) {
      return (
        <View style={styles.emptySharesContainer} testID="state.share.error">
          <Icon name="error-outline" size={48} color={colors.danger} />
          <Text
            style={styles.emptySharesText}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          >
            {sharesError}
          </Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={loadExistingShares}
            accessibilityRole="button"
            accessibilityLabel="重新加载分享记录"
            testID="action.share.retryShares"
          >
            <Text
              style={styles.retryText}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            >
              重新加载
            </Text>
          </TouchableOpacity>
        </View>
      );
    }

    if (existingShares.length === 0) {
      return (
        <View style={styles.emptySharesContainer}>
          <Icon name="share" size={48} color={colors.lightGray} />
          <Text style={styles.emptySharesText}>暂无分享记录</Text>
        </View>
      );
    }

    return (
      <ScrollView style={styles.existingSharesContainer}>
        {existingShares.map(share => (
          <View key={share.id} style={styles.shareItem}>
            <View style={styles.shareItemHeader}>
              <View style={styles.shareTypeContainer}>
                <Icon
                  name={{
                    'public': 'public',
                    'link': 'link',
                    'password': 'lock',
                    'specific_users': 'people',
                  }[share.access_type]}
                  size={16}
                  color={colors.primary}
                />
                <Text style={styles.shareTypeText}>
                  {{
                    'public': '公开访问',
                    'link': '链接访问',
                    'password': '密码访问',
                    'specific_users': '指定用户',
                  }[share.access_type]}
                </Text>
              </View>
              <Text style={styles.shareDate}>
                {new Date(share.created_at).toLocaleDateString()}
              </Text>
            </View>

            {share.share_url ? (
              <View style={styles.shareUrlContainer}>
                <Text style={styles.shareUrl} numberOfLines={1} ellipsizeMode="middle">
                  {buildShareUrl(share.share_url)}
                </Text>
                <TouchableOpacity
                  style={styles.copyButton}
                  testID={`action.share.copy.${share.id}`}
                  accessibilityRole="button"
                  accessibilityLabel="复制分享链接"
                  onPress={() => copyShareLink(share.share_url)}
                >
                  <Icon name="content-copy" size={20} color={colors.white} />
                </TouchableOpacity>
              </View>
            ) : null}

            <View style={styles.shareItemFooter}>
              <View style={styles.shareStats}>
                <Icon name="visibility" size={16} color={colors.text} />
                <Text style={styles.shareStatsText}>{share.view_count} 次查看</Text>
                {share.is_expired && (
                  <View style={[styles.editableTag, styles.expiredTag]}>
                    <Text style={styles.editableTagText}>已过期</Text>
                  </View>
                )}
              </View>

              <View style={styles.shareActions}>
                {share.share_code ? (
                  <TouchableOpacity
                    style={styles.shareAction}
                    testID={`action.share.preview.${share.id}`}
                    accessibilityRole="button"
                    accessibilityLabel="预览分享"
                    onPress={() => openSharePreview(share)}
                  >
                    <Icon name="visibility" size={20} color={colors.primary} />
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  style={styles.shareAction}
                  testID={`action.share.stats.${share.id}`}
                  accessibilityRole="button"
                  accessibilityLabel="查看分享统计"
                  onPress={() => handleShowShareStats(share.id)}
                >
                  <Icon name="bar-chart" size={20} color={colors.primary} />
                </TouchableOpacity>
                {(share.access_type === 'link' || share.access_type === 'password') && (
                  <TouchableOpacity
                    style={styles.shareAction}
                    testID={`action.share.reset.${share.id}`}
                    accessibilityRole="button"
                    accessibilityLabel="重置分享链接"
                    onPress={() => handleResetShareLink(share.id)}
                  >
                    <Icon name="refresh" size={20} color={colors.primary} />
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.shareAction}
                  accessibilityRole="button"
                  accessibilityLabel={`删除分享 ${share.id}`}
                  testID={`action.share.delete.${share.id}`}
                  onPress={() => handleDeleteShare(share.id)}
                >
                  <Icon name="delete" size={20} color={colors.danger} />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ))}
      </ScrollView>
    );
  };

  // 安全关闭对话框
  const safeClose = () => {
    try {
      if (modalRef.current && modalRef.current.dismiss) {
        modalRef.current.dismiss();
      }
      if (onClose) {
        onClose();
      }
    } catch (error) {
      console.error('关闭对话框时出错:', error);
      // 如果dismiss方法失败，仍然尝试调用onClose
      if (onClose) {
        onClose();
      }
    }
  };

  return (
    <Modal
      ref={modalRef}
      visible={visible}
      animationType={modalAnimationType('slide')}
      transparent={true}
      onRequestClose={safeClose}
    >
      <ModalKeyboardAvoider
        style={styles.modalOverlay}
        testID="overlay.noteShare"
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}>
              {showExistingShares ? '分享管理' : '分享笔记'}
            </Text>
            <TouchableOpacity
              onPress={safeClose}
              style={styles.closeButton}
              accessibilityRole="button"
              accessibilityLabel="关闭分享对话框"
              testID="action.share.close"
            >
              <Icon name="close" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>

          <View style={styles.noteInfoContainer}>
            <Icon name="description" size={20} color={colors.primary} />
            <Text
              style={styles.noteTitle}
              numberOfLines={1}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            >
              {noteTitle || '未命名笔记'}
            </Text>
          </View>

          <View style={styles.tabContainer}>
            <TouchableOpacity
              style={[styles.tab, !showExistingShares && styles.activeTab]}
              onPress={() => setShowExistingShares(false)}
              accessibilityRole="tab"
              accessibilityState={{ selected: !showExistingShares }}
              accessibilityLabel="创建分享"
              testID="tab.share.create"
            >
              <Text
                style={[styles.tabText, !showExistingShares && styles.activeTabText]}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
              >
                创建分享
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.tab, showExistingShares && styles.activeTab]}
              onPress={() => setShowExistingShares(true)}
              accessibilityRole="tab"
              accessibilityState={{ selected: showExistingShares }}
              accessibilityLabel={`分享管理，共 ${existingShares.length} 条`}
              testID="tab.share.manage"
            >
              <Text
                style={[styles.tabText, showExistingShares && styles.activeTabText]}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
              >
                分享管理
              </Text>
              {existingShares.length > 0 && (
                <View style={styles.badgeContainer}>
                  <Text style={styles.badgeText}>{existingShares.length}</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>

          {isLoading && (
            <View
              style={styles.loadingContainer}
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel="正在加载分享信息"
              testID="state.share.loading"
            >
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          )}

          {!isLoading && !showExistingShares && (
            <ScrollView
              style={styles.modalContent}
              keyboardShouldPersistTaps="handled"
            >
              {renderAccessTypeSelector()}
              {renderPasswordInput()}
              {renderAllowedUsersInput()}
              {renderExpirationSetting()}
              {renderShareResult()}

              {formError ? (
                <Text
                  style={styles.formErrorText}
                  accessibilityRole="alert"
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                  testID="state.share.formError"
                >
                  {formError}
                </Text>
              ) : null}

              <Button
                title="创建分享"
                testID="action.share.create"
                onPress={handleCreateShare}
                style={styles.createButton}
              />
            </ScrollView>
          )}

          {!isLoading && showExistingShares && renderExistingShares()}
        </View>
      </ModalKeyboardAvoider>
    </Modal>
  );
};

// 创建一个函数来获取样式，这样我们可以在组件内部使用它
const getStyles = (colors) => StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContainer: {
    width: '90%',
    maxHeight: '80%',
    backgroundColor: colors.background,
    borderRadius: 10,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 15,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.text,
  },
  closeButton: {
    padding: 5,
  },
  noteInfoContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 15,
    backgroundColor: colors.cardBackground,
  },
  noteTitle: {
    fontSize: 16,
    color: colors.text,
    marginLeft: 10,
    flex: 1,
  },
  tabContainer: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
  },
  activeTab: {
    borderBottomWidth: 2,
    borderBottomColor: colors.primary,
  },
  tabText: {
    fontSize: 14,
    color: colors.text,
  },
  activeTabText: {
    color: colors.primary,
    fontWeight: 'bold',
  },
  badgeContainer: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 5,
  },
  badgeText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: 'bold',
    paddingHorizontal: 5,
  },
  modalContent: {
    padding: 15,
  },
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 10,
    color: colors.text,
  },
  accessTypeContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  accessTypeButton: {
    width: '48%',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 10,
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
  },
  accessTypeButtonActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  accessTypeText: {
    marginLeft: 8,
    fontSize: 14,
    color: colors.text,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
    fontSize: 14,
    color: colors.text,
  },
  helperText: {
    fontSize: 12,
    color: colors.textLight,
    marginTop: 5,
  },
  datePickerButton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
  },
  datePickerText: {
    fontSize: 14,
    color: colors.text,
  },
  clearDateButton: {
    marginTop: 10,
    alignSelf: 'flex-start',
  },
  clearDateText: {
    fontSize: 14,
    color: colors.primary,
  },
  switchContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  createButton: {
    marginTop: 10,
    marginBottom: 20,
  },
  shareResultContainer: {
    backgroundColor: colors.cardBackground,
    borderRadius: 8,
    padding: 15,
    marginVertical: 15,
  },
  shareResultTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: colors.success,
    marginBottom: 10,
  },
  shareUrlContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.backgroundDark,
    borderRadius: 8,
    padding: 10,
    marginBottom: 10,
  },
  shareUrl: {
    flex: 1,
    fontSize: 14,
    color: colors.text,
  },
  copyButton: {
    backgroundColor: colors.primary,
    borderRadius: 4,
    padding: 5,
    marginLeft: 10,
  },
  shareInfoContainer: {
    flexDirection: 'row',
    marginBottom: 5,
  },
  shareInfoLabel: {
    fontSize: 14,
    color: colors.textLight,
    width: 80,
  },
  shareInfoValue: {
    fontSize: 14,
    color: colors.text,
    flex: 1,
  },
  loadingContainer: {
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  existingSharesContainer: {
    padding: 15,
  },
  emptySharesContainer: {
    padding: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptySharesText: {
    marginTop: 10,
    fontSize: 16,
    color: colors.textLight,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 15,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  retryText: {
    fontSize: 14,
    color: colors.primary,
    fontWeight: 'bold',
  },
  formErrorText: {
    marginTop: 8,
    marginBottom: 4,
    fontSize: 14,
    color: colors.danger,
  },
  shareItem: {
    backgroundColor: colors.cardBackground,
    borderRadius: 8,
    padding: 15,
    marginBottom: 15,
  },
  shareItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  shareTypeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  shareTypeText: {
    fontSize: 14,
    color: colors.primary,
    marginLeft: 5,
    fontWeight: 'bold',
  },
  shareDate: {
    fontSize: 12,
    color: colors.textLight,
  },
  shareItemFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  shareStats: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  shareStatsText: {
    fontSize: 12,
    color: colors.textLight,
    marginLeft: 5,
    marginRight: 10,
  },
  editableTag: {
    backgroundColor: colors.success,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  expiredTag: {
    backgroundColor: colors.danger,
  },
  editableTagText: {
    fontSize: 10,
    color: colors.white,
    fontWeight: 'bold',
  },
  shareActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  shareAction: {
    marginLeft: 10,
    padding: 5,
  },
});

export default NoteShareDialog;
