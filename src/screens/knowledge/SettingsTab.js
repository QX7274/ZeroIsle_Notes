/**
 * 知识库设置标签页
 * @description 管理知识库的名称、描述、成员和权限等设置。
 */
import { modalAnimationType } from '../../utils/motion';
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
  TextInput,
  Modal,
  ToastAndroid,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useDispatch, useSelector } from 'react-redux';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import {
  deleteKnowledgeBase,
  updateKnowledgeBase,
  fetchKnowledgeBaseMembers,
  addKnowledgeBaseMember,
  updateKnowledgeBaseMemberRole,
  removeKnowledgeBaseMember,
} from '../../redux/slices/knowledgeBaseSlice';
import { Card, Button, EmptyState } from '../../components/common';
import { SPACING, FONT_SIZES, BORDER_RADIUS } from '../../utils/constants/dimensions';

const ROLE_LABELS = {
  owner: '所有者',
  admin: '管理员',
  editor: '编辑者',
  viewer: '查看者',
};

const ASSIGNABLE_ROLES = ['admin', 'editor', 'viewer'];

const memberDisplayName = (member) => {
  if (!member) {
    return '未知用户';
  }
  return (
    member.name ||
    member.username ||
    member.user?.username ||
    member.email ||
    member.user?.email ||
    '未知用户'
  );
};

const memberEmail = (member) =>
  member?.email || member?.user?.email || '';

const memberUserId = (member) =>
  member?.id || member?.user?.id || member?.user_id || '';

const SettingsTab = ({ kbId }) => {
  const { theme } = useTheme();
  const styles = getStyles(theme);
  const navigation = useNavigation();
  const dispatch = useDispatch();

  const {
    currentKnowledgeBase,
    membersStatus,
    membersError,
    memberActionStatus,
  } = useSelector((state) => state.knowledgeBase);
  const members = Array.isArray(currentKnowledgeBase?.members)
    ? currentKnowledgeBase.members
    : [];
  const currentKnowledgeBaseId = currentKnowledgeBase?.id;
  // 后端详情新增 my_role；旧数据/旧后端没有该字段时保持原行为，
  // viewer 或公开库非成员（null）不展示管理入口，避免点击后才收 403。
  const myRole = currentKnowledgeBase?.myRole;
  const canManageMembers =
    myRole === undefined || myRole === 'owner' || myRole === 'admin';

  const [kbName, setKbName] = useState('');
  const [kbDescription, setKbDescription] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [inlineHint, setInlineHint] = useState('');
  const [showAddMember, setShowAddMember] = useState(false);
  const [memberUsername, setMemberUsername] = useState('');
  const [memberRole, setMemberRole] = useState('viewer');
  const [memberFormError, setMemberFormError] = useState('');
  const [selectedMember, setSelectedMember] = useState(null);
  const [showRemoveMemberConfirm, setShowRemoveMemberConfirm] = useState(false);

  const openEditModal = () => setShowEditModal(true);
  const closeEditModal = () => setShowEditModal(false);
  const openDeleteConfirm = () => setShowDeleteConfirm(true);
  const closeDeleteConfirm = () => setShowDeleteConfirm(false);

  const notifyNonBlocking = (message) => {
    if (!message) {
      return;
    }
    setInlineHint(message);
    if (Platform.OS === 'android') {
      ToastAndroid.show(message, ToastAndroid.SHORT);
    }
  };

  useEffect(() => {
    if (currentKnowledgeBase) {
      setKbName(currentKnowledgeBase.name);
      setKbDescription(currentKnowledgeBase.description || '');
      setIsPublic(currentKnowledgeBase.is_public || false);
    }
  }, [currentKnowledgeBase]);

  useEffect(() => {
    // 等详情加载出当前知识库再拉成员，避免请求返回时把 A 库成员写进 B 库；
    // 已加载/加载中不重复请求，失败后由用户点「重新加载」重试。
    if (
      !kbId ||
      String(currentKnowledgeBaseId) !== String(kbId) ||
      membersStatus !== 'idle'
    ) {
      return;
    }
    dispatch(fetchKnowledgeBaseMembers(kbId));
  }, [kbId, currentKnowledgeBaseId, membersStatus, dispatch]);

  const memberActionErrorMessage = (error, fallback) =>
    error?.message || error?.detail || fallback;

  const openAddMember = () => {
    setMemberUsername('');
    setMemberRole('viewer');
    setMemberFormError('');
    setShowAddMember(true);
  };

  const closeAddMember = () => {
    setShowAddMember(false);
    setMemberFormError('');
  };

  const handleAddMember = async () => {
    const username = memberUsername.trim();
    if (!username) {
      setMemberFormError('请输入成员用户名');
      return;
    }
    try {
      await dispatch(
        addKnowledgeBaseMember({ kbId, memberData: { username, role: memberRole } }),
      ).unwrap();
      setShowAddMember(false);
      setMemberUsername('');
      setMemberRole('viewer');
      setMemberFormError('');
      notifyNonBlocking('成员已添加');
    } catch (error) {
      setMemberFormError(memberActionErrorMessage(error, '添加失败，请检查用户名'));
    }
  };

  const openMemberActions = (member) => {
    setMemberFormError('');
    setSelectedMember(member);
  };

  const closeMemberActions = () => {
    setSelectedMember(null);
    setShowRemoveMemberConfirm(false);
    setMemberFormError('');
  };

  const handleUpdateMemberRole = async (role) => {
    const userId = memberUserId(selectedMember);
    if (!selectedMember || !userId || role === selectedMember.role) {
      return;
    }
    try {
      await dispatch(
        updateKnowledgeBaseMemberRole({ kbId, userId, role }),
      ).unwrap();
      closeMemberActions();
      notifyNonBlocking('成员角色已更新');
    } catch (error) {
      setMemberFormError(memberActionErrorMessage(error, '角色更新失败，请重试'));
    }
  };

  const handleRemoveMember = async () => {
    const userId = memberUserId(selectedMember);
    if (!userId) {
      return;
    }
    try {
      await dispatch(removeKnowledgeBaseMember({ kbId, userId })).unwrap();
      closeMemberActions();
      notifyNonBlocking('成员已移除');
    } catch (error) {
      setMemberFormError(memberActionErrorMessage(error, '移除失败，请重试'));
    }
  };

  const handleSave = async () => {
    try {
      const kbData = {
        name: kbName.trim(),
        description: kbDescription.trim(),
        is_public: isPublic,
      };
      await dispatch(updateKnowledgeBase({ id: kbId, kbData })).unwrap();
      closeEditModal();
      notifyNonBlocking('知识库信息已更新');
    } catch (error) {
      notifyNonBlocking(error?.message || '更新失败，请重试');
    }
  };

  const handleDeleteKB = async () => {
    try {
      await dispatch(deleteKnowledgeBase(kbId)).unwrap();
      notifyNonBlocking('知识库已删除');
      navigation.goBack();
    } catch (error) {
      notifyNonBlocking(error?.message || '删除失败，请重试');
    }
  };

  const handleConfirmDeleteKB = async () => {
    closeDeleteConfirm();
    await handleDeleteKB();
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {inlineHint ? <Text style={styles.hintText}>{inlineHint}</Text> : null}
      {/* 基本信息卡片 */}
      <Card style={styles.card}>
        <Text style={styles.sectionTitle}>基本信息</Text>
        <TouchableOpacity style={styles.settingItem} onPress={openEditModal}>
          <Icon name="edit" size={24} color={theme.colors.primary} style={styles.itemIcon} />
          <View style={styles.itemContent}>
            <Text style={styles.itemLabel}>名称</Text>
            <Text style={styles.itemValue}>{kbName}</Text>
          </View>
          <Icon name="chevron-right" size={24} color={theme.colors.textSecondary} />
        </TouchableOpacity>
        <TouchableOpacity style={styles.settingItem} onPress={openEditModal}>
          <Icon name="description" size={24} color={theme.colors.primary} style={styles.itemIcon} />
          <View style={styles.itemContent}>
            <Text style={styles.itemLabel}>描述</Text>
            <Text style={styles.itemValue} numberOfLines={1}>{kbDescription}</Text>
          </View>
          <Icon name="chevron-right" size={24} color={theme.colors.textSecondary} />
        </TouchableOpacity>
      </Card>

      {/* 权限设置卡片 */}
      <Card style={styles.card}>
        <Text style={styles.sectionTitle}>权限设置</Text>
        <View style={styles.settingItem}>
          <Icon name="public" size={24} color={theme.colors.primary} style={styles.itemIcon} />
          <View style={styles.itemContent}>
            <Text style={styles.itemLabel}>公开知识库</Text>
            <Text style={styles.itemDescription}>允许其他用户查看此知识库</Text>
          </View>
          <Switch value={isPublic} onValueChange={setIsPublic} />
        </View>
      </Card>

      {/* 成员管理卡片 */}
      <Card style={styles.card}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>成员管理</Text>
          {canManageMembers ? (
            <TouchableOpacity
              onPress={openAddMember}
              disabled={membersStatus === 'loading' || memberActionStatus === 'loading'}
              accessibilityRole="button"
              accessibilityLabel="添加成员"
              accessibilityState={{
                disabled:
                  membersStatus === 'loading' || memberActionStatus === 'loading',
              }}
              testID="action.knowledgeBaseSettings.addMember"
            >
              <Icon name="person-add" size={24} color={theme.colors.primary} />
            </TouchableOpacity>
          ) : null}
        </View>
        {!canManageMembers ? (
          <Text
            style={styles.itemDescription}
            testID="state.knowledgeBaseSettings.membersReadOnly"
          >
            仅所有者或管理员可管理成员
          </Text>
        ) : null}
        {membersStatus === 'loading' ? (
          <View
            style={styles.membersLoadingRow}
            testID="state.knowledgeBaseSettings.membersLoading"
          >
            <ActivityIndicator size="small" color={theme.colors.primary} />
            <Text style={styles.itemDescription}>正在加载成员...</Text>
          </View>
        ) : membersStatus === 'failed' ? (
          <View testID="state.knowledgeBaseSettings.membersError">
            <Text style={styles.memberErrorText}>
              {membersError?.message || '成员加载失败，请重试'}
            </Text>
            <TouchableOpacity
              onPress={() => dispatch(fetchKnowledgeBaseMembers(kbId))}
              accessibilityRole="button"
              accessibilityLabel="重新加载成员"
              testID="action.knowledgeBaseSettings.retryMembers"
            >
              <Text style={styles.retryText}>重新加载</Text>
            </TouchableOpacity>
          </View>
        ) : members.length === 0 ? (
          <EmptyState message="还没有其他成员" icon="group-add" />
        ) : (
          members.map((member, index) => {
            const name = memberDisplayName(member);
            const email = memberEmail(member);
            const userId = memberUserId(member) || index;
            return (
              <View key={userId} style={styles.memberItem}>
                <View style={styles.memberAvatar}>
                  <Icon name="person" size={24} color={theme.colors.primary} />
                </View>
                <View style={styles.memberInfo}>
                  <Text style={styles.memberName}>{name}</Text>
                  {email ? <Text style={styles.memberEmail}>{email}</Text> : null}
                  <Text style={styles.memberRole}>
                    {ROLE_LABELS[member.role] || member.role}
                  </Text>
                </View>
                {canManageMembers && member.role !== 'owner' && (
                  <TouchableOpacity
                    onPress={() => openMemberActions(member)}
                    accessibilityRole="button"
                    accessibilityLabel={`成员 ${name} 的更多操作`}
                    testID={`action.knowledgeBaseSettings.memberActions.${userId}`}
                  >
                    <Icon name="more-vert" size={24} color={theme.colors.textSecondary} />
                  </TouchableOpacity>
                )}
              </View>
            );
          })
        )}
      </Card>

      {/* 危险操作卡片 */}
      <Card style={styles.card}>
        <Text style={styles.sectionTitle}>危险操作</Text>
        <TouchableOpacity style={styles.dangerButton} onPress={openDeleteConfirm}>
          <Icon name="delete" size={24} color="#E74C3C" style={styles.itemIcon} />
          <Text style={styles.dangerText}>删除知识库</Text>
        </TouchableOpacity>
      </Card>

      <Modal
        visible={showDeleteConfirm}
        animationType={modalAnimationType('fade')}
        transparent
        onRequestClose={closeDeleteConfirm}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.confirmModalContent}>
            <Text style={styles.modalTitle}>删除知识库</Text>
            <Text style={styles.confirmMessage}>确定要删除这个知识库吗？此操作无法撤销。</Text>
            <View style={styles.modalButtons}>
              <Button
                title="取消"
                onPress={closeDeleteConfirm}
                variant="outline"
                style={styles.modalButton}
              />
              <Button
                title="删除"
                onPress={handleConfirmDeleteKB}
                style={styles.modalButton}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* 编辑模态框 */}
      <Modal visible={showEditModal} animationType={modalAnimationType('slide')} transparent={true}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>编辑知识库信息</Text>
            <TextInput
              style={styles.input}
              value={kbName}
              onChangeText={setKbName}
              placeholder="知识库名称"
              placeholderTextColor={theme.colors.textSecondary}
            />
            <TextInput
              style={[styles.input, styles.textArea]}
              value={kbDescription}
              onChangeText={setKbDescription}
              placeholder="知识库描述"
              placeholderTextColor={theme.colors.textSecondary}
              multiline
              numberOfLines={4}
            />
            <View style={styles.modalButtons}>
              <Button title="取消" onPress={closeEditModal} variant="outline" style={styles.modalButton} />
              <Button title="保存" onPress={handleSave} style={styles.modalButton} />
            </View>
          </View>
        </View>
      </Modal>

      {/* 添加成员模态框：仅在打开时挂载，隐藏内容不进入无障碍树 */}
      {showAddMember ? (
      <Modal
        visible={showAddMember}
        animationType={modalAnimationType('slide')}
        transparent
        onRequestClose={closeAddMember}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>添加成员</Text>
            <TextInput
              style={styles.input}
              value={memberUsername}
              onChangeText={(text) => {
                setMemberUsername(text);
                setMemberFormError('');
              }}
              placeholder="成员用户名"
              placeholderTextColor={theme.colors.textSecondary}
              autoCapitalize="none"
              autoCorrect={false}
              testID="input.knowledgeBaseSettings.memberUsername"
            />
            <Text style={styles.fieldLabel}>成员权限</Text>
            <View style={styles.roleOptions}>
              {ASSIGNABLE_ROLES.map((role) => {
                const active = memberRole === role;
                return (
                  <TouchableOpacity
                    key={role}
                    onPress={() => setMemberRole(role)}
                    style={[styles.roleOption, active && styles.roleOptionActive]}
                    accessibilityRole="radio"
                    accessibilityLabel={ROLE_LABELS[role]}
                    accessibilityState={{ selected: active }}
                    testID={`action.knowledgeBaseSettings.memberRole.${role}`}
                  >
                    <Text
                      style={[
                        styles.roleOptionText,
                        active && styles.roleOptionTextActive,
                      ]}
                    >
                      {ROLE_LABELS[role]}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {memberFormError ? (
              <Text style={styles.memberErrorText}>{memberFormError}</Text>
            ) : null}
            <View style={styles.modalButtons}>
              <Button
                title="取消"
                onPress={closeAddMember}
                variant="outline"
                style={styles.modalButton}
              />
              <Button
                title="添加"
                onPress={handleAddMember}
                loading={memberActionStatus === 'loading'}
                disabled={memberActionStatus === 'loading'}
                style={styles.modalButton}
                testID="action.knowledgeBaseSettings.confirmAddMember"
              />
            </View>
          </View>
        </View>
      </Modal>
      ) : null}

      {/* 成员操作模态框 */}
      {selectedMember && !showRemoveMemberConfirm ? (
      <Modal
        visible={!!selectedMember && !showRemoveMemberConfirm}
        animationType={modalAnimationType('slide')}
        transparent
        onRequestClose={closeMemberActions}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>成员操作</Text>
            <Text style={styles.actionMemberName}>
              {memberDisplayName(selectedMember)}
            </Text>
            <Text style={styles.fieldLabel}>成员权限</Text>
            <View style={styles.roleOptions}>
              {ASSIGNABLE_ROLES.map((role) => {
                const active = selectedMember?.role === role;
                const busy = memberActionStatus === 'loading';
                return (
                  <TouchableOpacity
                    key={role}
                    onPress={() => handleUpdateMemberRole(role)}
                    disabled={busy}
                    style={[styles.roleOption, active && styles.roleOptionActive]}
                    accessibilityRole="radio"
                    accessibilityLabel={ROLE_LABELS[role]}
                    accessibilityState={{ selected: active, disabled: busy }}
                    testID={`action.knowledgeBaseSettings.setMemberRole.${role}`}
                  >
                    <Text
                      style={[
                        styles.roleOptionText,
                        active && styles.roleOptionTextActive,
                      ]}
                    >
                      {ROLE_LABELS[role]}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {memberFormError ? (
              <Text style={styles.memberErrorText}>{memberFormError}</Text>
            ) : null}
            <TouchableOpacity
              onPress={() => setShowRemoveMemberConfirm(true)}
              disabled={memberActionStatus === 'loading'}
              style={styles.removeMemberButton}
              accessibilityRole="button"
              accessibilityLabel="移除成员"
              accessibilityState={{ disabled: memberActionStatus === 'loading' }}
              testID="action.knowledgeBaseSettings.removeMember"
            >
              <Icon name="person-remove" size={20} color="#E74C3C" />
              <Text style={styles.removeMemberText}>移除成员</Text>
            </TouchableOpacity>
            <View style={styles.modalButtons}>
              <Button
                title="关闭"
                onPress={closeMemberActions}
                variant="outline"
                style={styles.modalButton}
              />
            </View>
          </View>
        </View>
      </Modal>
      ) : null}

      {/* 移除成员确认 */}
      {showRemoveMemberConfirm ? (
      <Modal
        visible={showRemoveMemberConfirm}
        animationType={modalAnimationType('fade')}
        transparent
        onRequestClose={() => setShowRemoveMemberConfirm(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.confirmModalContent}>
            <Text style={styles.modalTitle}>移除成员</Text>
            <Text style={styles.confirmMessage}>
              确定要将「{memberDisplayName(selectedMember)}」移出知识库吗？
            </Text>
            <View style={styles.modalButtons}>
              <Button
                title="取消"
                onPress={() => setShowRemoveMemberConfirm(false)}
                variant="outline"
                style={styles.modalButton}
              />
              <Button
                title="移除"
                onPress={handleRemoveMember}
                loading={memberActionStatus === 'loading'}
                disabled={memberActionStatus === 'loading'}
                style={styles.modalButton}
                testID="action.knowledgeBaseSettings.confirmRemoveMember"
              />
            </View>
          </View>
        </View>
      </Modal>
      ) : null}
    </ScrollView>
  );
};

const getStyles = (theme) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  content: {
    padding: SPACING.medium,
  },
  hintText: {
    marginHorizontal: 16,
    marginTop: 8,
    color: theme.colors.warning || '#ff9800',
    fontSize: 13,
  },
  card: {
    marginBottom: SPACING.medium,
    padding: SPACING.medium,
    borderRadius: BORDER_RADIUS.large,
    backgroundColor: theme.colors.card,
    borderWidth: 1,
    borderColor: theme.colors.border,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  sectionTitle: {
    fontSize: FONT_SIZES.large,
    fontWeight: 'bold',
    color: theme.colors.text,
    marginBottom: SPACING.medium,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.medium,
  },
  settingItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.small,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  itemIcon: {
    marginRight: SPACING.medium,
  },
  itemContent: {
    flex: 1,
  },
  itemLabel: {
    fontSize: FONT_SIZES.medium,
    fontWeight: 'bold',
    color: theme.colors.text,
  },
  itemValue: {
    fontSize: FONT_SIZES.small,
    color: theme.colors.textSecondary,
    marginTop: SPACING.extraSmall,
  },
  itemDescription: {
    fontSize: FONT_SIZES.small,
    color: theme.colors.textSecondary,
    marginTop: SPACING.extraSmall,
  },
  memberItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.small,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  memberAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACING.medium,
  },
  memberInfo: {
    flex: 1,
  },
  memberName: {
    fontSize: FONT_SIZES.medium,
    fontWeight: 'bold',
    color: theme.colors.text,
  },
  memberRole: {
    fontSize: FONT_SIZES.small,
    color: theme.colors.textSecondary,
    marginTop: SPACING.extraSmall,
  },
  memberEmail: {
    fontSize: FONT_SIZES.small,
    color: theme.colors.textSecondary,
  },
  membersLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.small,
    gap: SPACING.small,
  },
  memberErrorText: {
    fontSize: FONT_SIZES.small,
    color: '#E74C3C',
    marginBottom: SPACING.small,
  },
  retryText: {
    fontSize: FONT_SIZES.small,
    color: theme.colors.primary,
    fontWeight: 'bold',
    marginBottom: SPACING.small,
  },
  fieldLabel: {
    fontSize: FONT_SIZES.small,
    color: theme.colors.textSecondary,
    marginBottom: SPACING.extraSmall,
  },
  roleOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: SPACING.medium,
    gap: SPACING.small,
  },
  roleOption: {
    paddingVertical: SPACING.small,
    paddingHorizontal: SPACING.medium,
    borderRadius: BORDER_RADIUS.medium,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  roleOptionActive: {
    borderColor: theme.colors.primary,
    backgroundColor: `${theme.colors.primary}22`,
  },
  roleOptionText: {
    fontSize: FONT_SIZES.small,
    color: theme.colors.text,
  },
  roleOptionTextActive: {
    color: theme.colors.primary,
    fontWeight: 'bold',
  },
  actionMemberName: {
    fontSize: FONT_SIZES.medium,
    fontWeight: 'bold',
    color: theme.colors.text,
    marginBottom: SPACING.medium,
  },
  removeMemberButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.small,
    marginBottom: SPACING.medium,
    gap: SPACING.extraSmall,
  },
  removeMemberText: {
    fontSize: FONT_SIZES.medium,
    color: '#E74C3C',
    fontWeight: 'bold',
  },
  dangerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.small,
  },
  dangerText: {
    fontSize: FONT_SIZES.medium,
    color: '#E74C3C',
    fontWeight: 'bold',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: theme.colors.card,
    borderRadius: BORDER_RADIUS.large,
    padding: SPACING.large,
    width: '85%',
  },
  confirmModalContent: {
    backgroundColor: theme.colors.card,
    borderRadius: BORDER_RADIUS.large,
    padding: SPACING.large,
    width: '85%',
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  confirmMessage: {
    fontSize: FONT_SIZES.medium,
    color: theme.colors.textSecondary,
    marginBottom: SPACING.medium,
  },
  modalTitle: {
    fontSize: FONT_SIZES.xlarge,
    fontWeight: 'bold',
    color: theme.colors.text,
    marginBottom: SPACING.medium,
  },
  input: {
    backgroundColor: theme.colors.card,
    borderRadius: BORDER_RADIUS.medium,
    padding: SPACING.medium,
    fontSize: FONT_SIZES.medium,
    color: theme.colors.text,
    marginBottom: SPACING.medium,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  textArea: {
    height: 100,
    textAlignVertical: 'top',
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  modalButton: {
    flex: 1,
    marginHorizontal: SPACING.small,
  },
});

export default SettingsTab;
