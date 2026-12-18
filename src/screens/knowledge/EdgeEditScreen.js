/**
 * 知识图谱边编辑屏幕
 * 用于创建和编辑知识图谱中的边（关系）
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useEffect, useState } from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Modal,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS } from '../../utils/constants/colors';
import { Text } from 'react-native';

// 统一颜色键，避免直接使用常量大写键导致的 undefined
const colors = {
  background: COLORS.BACKGROUND,
  primary: COLORS.PRIMARY,
  error: COLORS.DANGER,
  warning: COLORS.WARNING,
  surface: COLORS.SURFACE,
  border: COLORS.BORDER,
  text: COLORS.TEXT_PRIMARY,
  textSecondary: COLORS.TEXT_SECONDARY,
};
import { Button, Card, Toast } from '../../components/common';
import Icon from 'react-native-vector-icons/MaterialIcons';
import EdgeEditor from '../../components/knowledge/EdgeEditor';
// AUD-C-005：slice 只有 createEdge，缺少其余边 CRUD thunk。
// 旧代码 dispatch(undefined) 一进页面就崩；这里直接调用已有且完整的 API 层。
import knowledgeGraphApi from '../../services/api/knowledgeGraphApi';
// 已移除 offlineStorageService 导入，现在直接使用 realmService
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';

const EdgeEditScreen = ({ route, navigation }) => {
  const { edgeId, sourceNodeId, targetNodeId } = route.params || {};
  const insets = useSafeAreaInsets();

  // 本地状态（API 层已统一返回 {success,data}）
  const [edge, setEdge] = useState(null);
  const [nodes, setNodes] = useState([]);
  const [isLoadingEdge, setIsLoadingEdge] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCreating] = useState(!edgeId);
  const [toastMessage, setToastMessage] = useState('');
  const [toastType, setToastType] = useState('info');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isOffline] = useState(false); // 简化离线状态检查

  const handleGoBack = () => navigation.goBack();
  const goBackAfterDelay = () => setTimeout(handleGoBack, 1000);
  const openDeleteConfirm = () => setShowDeleteConfirm(true);
  const closeDeleteConfirm = () => setShowDeleteConfirm(false);
  const clearToastMessage = React.useCallback(() => setToastMessage(''), []);

  // 监听离线状态变化
  useEffect(() => {
    // 已移除 offlineStorageService 监听器，现在直接使用简化状态
    const unsubscribe = () => {}; // 空函数，保持接口兼容

    return () => unsubscribe();
  }, []);

  // 显示Toast消息
  const showToast = React.useCallback((message, type = 'info') => {
    setToastMessage(message);
    setToastType(type);

    // 自动关闭
    setTimeout(() => {
      clearToastMessage();
    }, 3000);
  }, [clearToastMessage]);

  // KGResponse 形状：{data: {data: payload, error, meta}}（apiClient 已解一层）
  const unwrapKgPayload = (result) => {
    const body = result?.data;
    if (body && typeof body === 'object' && 'data' in body) {
      return body.data;
    }
    return body;
  };

  const loadEdgeData = React.useCallback(async () => {
    if (!edgeId) {return;}
    setIsLoadingEdge(true);
    setLoadError(null);
    try {
      const result = await knowledgeGraphApi.getEdgeById(edgeId);
      const payload = unwrapKgPayload(result);
      if (!payload || typeof payload !== 'object') {
        throw new Error('关系数据为空');
      }
      setEdge(payload);
    } catch (err) {
      const message = err?.message || '加载关系数据失败';
      setLoadError(message);
      showToast('加载关系数据失败: ' + message, 'error');
    } finally {
      setIsLoadingEdge(false);
    }
  }, [edgeId, showToast]);

  useEffect(() => {
    if (edgeId) {
      loadEdgeData();
    } else {
      // 创建新边
      setEdge({
        source: sourceNodeId || '',
        target: targetNodeId || '',
        type: 'related',
        label: '',
        properties: {},
      });
    }
  }, [edgeId, loadEdgeData, sourceNodeId, targetNodeId]);

  // 加载所有节点（关系编辑器需要节点下拉数据）
  useEffect(() => {
    let active = true;
    const loadNodes = async () => {
      try {
        const result = await knowledgeGraphApi.getAllNodes({ page_size: 1000 });
        const payload = unwrapKgPayload(result);
        if (active && Array.isArray(payload)) {
          setNodes(payload);
        }
      } catch (err) {
        // 节点列表失败不阻断页面；选择器会显示为空，保存时给出可见错误。
        console.warn('加载节点列表失败:', err?.message || err);
      }
    };
    loadNodes();
    return () => {
      active = false;
    };
  }, []);

  // 处理保存
  const handleSave = async () => {
    if (!edge) {return;}

    // 验证数据
    if (!edge.source) {
      showToast('请选择源节点', 'error');
      return;
    }

    if (!edge.target) {
      showToast('请选择目标节点', 'error');
      return;
    }

    if (!edge.type) {
      showToast('请选择关系类型', 'error');
      return;
    }

    try {
      setIsSaving(true);
      if (isCreating) {
        await knowledgeGraphApi.createEdge(edge);
        showToast('创建成功', 'success');
      } else {
        await knowledgeGraphApi.updateEdge(edgeId, edge);
        showToast('保存成功', 'success');
      }

      // 返回上一页
      goBackAfterDelay();
    } catch (err) {
      showToast('保存失败: ' + (err.message || '请稍后重试'), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // 处理删除
  const handleDelete = async () => {
    if (isCreating) {
      handleGoBack();
      return;
    }

    try {
      await knowledgeGraphApi.deleteEdge(edgeId);
      handleGoBack();
      showToast('关系已删除', 'success');
    } catch (err) {
      showToast('删除失败: ' + (err.message || '请稍后重试'), 'error');
    }
  };

  const handleDeleteConfirm = async () => {
    closeDeleteConfirm();
    await handleDelete();
  };

  // 渲染加载状态
  if (isLoadingEdge && !edge && !isCreating) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text
            variant="body"
            size="medium"
            color="hint"
            style={styles.loadingText}
          >
            加载关系数据中...
          </Text>
        </View>
      </View>
    );
  }

  // 渲染错误状态
  if (loadError && !edge && !isCreating) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.errorContainer}>
          <Icon name="error-outline" size={48} color={colors.error} />
          <Text
            variant="body"
            size="medium"
            color="error"
            style={styles.errorText}
          >
            {loadError}
          </Text>
          <Button
            title="重试"
            onPress={loadEdgeData}
            style={styles.retryButton}
          />
        </View>
      </View>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.pageHeader, { paddingTop: Math.max(insets.top, 8), borderBottomColor: colors.border, backgroundColor: colors.background }]}>
        <View style={styles.pageHeaderTopRow}>
          <ScreenHeaderBackButton
            onPress={handleGoBack}
            testID="action.edgeEdit.back"
            style={styles.backButton}
          />
          <Text variant="heading" level="h5" style={[styles.pageTitle, { color: colors.text }]}>
            {isCreating ? '创建关系' : '编辑关系'}
          </Text>
          <View style={styles.headerSpacer} />
        </View>
      </View>

      {/* 离线指示器 */}
      {isOffline && (
        <View style={[styles.offlineBar, { backgroundColor: colors.warning + '20' }]}>
          <Icon name="cloud-off" size={16} color={colors.warning} />
          <Text
            variant="caption"
            color="warning"
            style={styles.offlineText}
          >
            离线模式：部分功能可能不可用
          </Text>
        </View>
      )}

      <ScrollView style={styles.scrollView}>
        <Card style={styles.card}>
          {edge && (
            <EdgeEditor
              edge={edge}
              onChange={setEdge}
              nodes={nodes}
              isCreating={isCreating}
            />
          )}

          <View style={styles.cardActions}>
            <Button
              title="取消"
              type="outline"
              onPress={handleGoBack}
              style={styles.actionButton}
            />

            {!isCreating && (
              <Button
                title="删除"
                type="outline"
                icon="delete"
                onPress={openDeleteConfirm}
                style={[styles.actionButton, styles.deleteButton]}
                textColor="error"
                disabled={isOffline}
              />
            )}

            <Button
              title={isCreating ? '创建' : '保存'}
              onPress={handleSave}
              style={styles.actionButton}
              disabled={isOffline || isSaving}
            />
          </View>
        </Card>
      </ScrollView>

      <Modal
        visible={showDeleteConfirm}
        transparent
        animationType={modalAnimationType('fade')}
        onRequestClose={closeDeleteConfirm}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>删除关系</Text>
            <Text style={styles.modalMessage}>确定要删除此关系吗？此操作不可撤销。</Text>
            <View style={styles.modalActions}>
              <Button
                title="取消"
                type="outline"
                onPress={closeDeleteConfirm}
                style={styles.modalButton}
              />
              <Button
                title="删除"
                onPress={handleDeleteConfirm}
                style={styles.modalButton}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* Toast消息 */}
      {toastMessage ? (
        <Toast
          message={toastMessage}
          onDismiss={clearToastMessage}
          type={toastType}
        />
      ) : null}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  pageHeader: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  pageHeaderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: {
    width: 40,
    height: 40,
  },
  pageTitle: {
    flex: 1,
    textAlign: 'center',
    fontWeight: '700',
  },
  headerSpacer: {
    width: 40,
    height: 40,
  },
  offlineBar: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
    justifyContent: 'center',
  },
  offlineText: {
    marginLeft: 8,
  },
  scrollView: {
    flex: 1,
    padding: 16,
  },
  card: {
    marginBottom: 16,
    padding: 16,
  },
  cardTitle: {
    marginBottom: 16,
  },
  cardActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 16,
  },
  actionButton: {
    marginLeft: 8,
  },
  deleteButton: {
    borderColor: '#F44336',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 16,
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  errorText: {
    marginTop: 16,
    marginBottom: 16,
    textAlign: 'center',
  },
  retryButton: {
    minWidth: 120,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.text,
    marginBottom: 8,
  },
  modalMessage: {
    fontSize: 14,
    color: colors.textSecondary,
    marginBottom: 16,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  modalButton: {
    flex: 1,
  },
});

export default EdgeEditScreen;
