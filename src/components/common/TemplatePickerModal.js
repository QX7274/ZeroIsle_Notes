import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useMemo, useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  StyleSheet,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import templateApi from '../../services/api/templateApi';

// 服务端模板类型 → 内置图标/色块；未识别类型回退 note。
const SERVER_TEMPLATE_META = {
  note: { icon: 'note', color: '#2196F3' },
  daily: { icon: 'today', color: '#4CAF50' },
  weekly: { icon: 'date-range', color: '#FF9800' },
  monthly: { icon: 'calendar-today', color: '#3F51B5' },
  project: { icon: 'assignment', color: '#9C27B0' },
  custom: { icon: 'auto-awesome', color: '#E91E63' },
};

const mapServerTemplate = template => {
  const meta = SERVER_TEMPLATE_META[template.template_type] || SERVER_TEMPLATE_META.note;
  return {
    ...template,
    id: `server:${template.id}`,
    serverId: template.id,
    source: 'server',
    icon: meta.icon,
    color: meta.color,
    description: template.description || '我的模板',
  };
};

/**
 * 模板选择模态框
 * 用于选择笔记模板并创建新笔记。
 *
 * NA-DATA-10：内置模板始终可用；在线时额外加载当前用户的服务端模板，
 * 加载/删除失败在弹窗内给出可重试错误态，不把网络失败伪装成「没有模板」。
 */
const TemplatePickerModal = ({ visible, onClose, onSelectTemplate }) => {
  const { colors } = useTheme();
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [serverTemplates, setServerTemplates] = useState([]);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverError, setServerError] = useState('');
  const [serverNotice, setServerNotice] = useState('');
  const [deletingId, setDeletingId] = useState(null);
  const [customTitle, setCustomTitle] = useState('');

  // 默认模板列表
  const defaultTemplates = useMemo(() => [
    {
      id: 'blank',
      title: '空白笔记',
      description: '创建一个空白笔记',
      icon: 'note',
      color: '#2196F3',
      content: '',
    },
    {
      id: 'meeting',
      title: '会议纪要',
      description: '记录会议要点和决议',
      icon: 'group',
      color: '#FF9800',
      content: `# 会议纪要

**日期**: {{date}}
**参与人**:
**地点**:

## 议程

1.

## 讨论要点

-

## 决议

-

## 后续行动

| 任务 | 负责人 | 截止日期 |
|------|--------|---------|
|  |  |  |
`,
    },
    {
      id: 'todo',
      title: '待办清单',
      description: '管理任务和待办事项',
      icon: 'check-box',
      color: '#4CAF50',
      content: `# 待办清单

## 今日任务

- [ ]
- [ ]
- [ ]

## 本周任务

- [ ]
- [ ]

## 优先级

### 高优先级
- [ ]

### 中优先级
- [ ]

### 低优先级
- [ ]
`,
    },
    {
      id: 'diary',
      title: '日记模板',
      description: '记录日常生活和感想',
      icon: 'book',
      color: '#E91E63',
      content: `# 日记 - {{date}}

## 今日总结

### 发生的事
-

### 感受和思考
-

### 收获和学习
-

## 明天计划

-

## 心情指数
😊 😐 😢
`,
    },
    {
      id: 'project',
      title: '项目计划',
      description: '规划项目目标和任务',
      icon: 'assignment',
      color: '#9C27B0',
      content: `# 项目计划

**项目名称**:
**开始日期**: {{date}}
**预期完成日期**:
**项目负责人**:

## 项目目标

1.
2.
3.

## 主要任务

### 阶段1
- [ ]
- [ ]

### 阶段2
- [ ]
- [ ]

## 资源需求

- 人力:
- 预算:
- 工具:

## 风险评估

| 风险 | 影响 | 应对措施 |
|------|------|--------|
|  |  |  |
`,
    },
    {
      id: 'brainstorm',
      title: '头脑风暴',
      description: '创意发散和想法整理',
      icon: 'lightbulb',
      color: '#FFC107',
      content: `# 头脑风暴 - {{date}}

## 主题
-

## 初步想法

### 想法1
-

### 想法2
-

### 想法3
-

## 可行性分析

| 想法 | 优点 | 缺点 | 可行性 |
|------|------|------|--------|
|  |  |  |  |

## 下一步行动

-
`,
    },
  ], []);

  const loadTemplates = useCallback(async () => {
    setServerLoading(true);
    setServerError('');
    setServerNotice('');
    try {
      const data = await templateApi.getTemplates();
      const mapped = (Array.isArray(data) ? data : []).map(mapServerTemplate);
      setServerTemplates(mapped);
      setSelectedTemplate(prev => {
        if (prev && prev.source === 'server') {
          return (
            mapped.find(item => item.serverId === prev.serverId) ||
            defaultTemplates[0]
          );
        }
        return prev || defaultTemplates[0];
      });
    } catch (error) {
      // 内置模板不受影响；错误必须留在界面上，用户可重试。
      setServerTemplates([]);
      setServerError(error?.message || '服务端模板加载失败');
      setSelectedTemplate(prev =>
        prev && prev.source === 'server' ? defaultTemplates[0] : prev || defaultTemplates[0],
      );
    } finally {
      setServerLoading(false);
    }
  }, [defaultTemplates]);

  useEffect(() => {
    if (visible) {
      setCustomTitle('');
      loadTemplates();
    }
  }, [loadTemplates, visible]);

  const handleDeleteServerTemplate = template => {
    if (!template?.serverId || deletingId) {
      return;
    }
    Alert.alert(
      '删除模板',
      `删除后不可恢复，确定删除「${template.title}」？`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: async () => {
            setDeletingId(template.serverId);
            setServerNotice('');
            try {
              await templateApi.deleteTemplate(template.serverId);
              setServerTemplates(prev =>
                prev.filter(item => item.serverId !== template.serverId),
              );
              setSelectedTemplate(prev =>
                prev?.serverId === template.serverId ? defaultTemplates[0] : prev,
              );
              setServerNotice('模板已删除');
            } catch (error) {
              Alert.alert('删除模板失败', error?.message || '请稍后重试');
            } finally {
              setDeletingId(null);
            }
          },
        },
      ],
    );
  };

  const handleSelectTemplate = () => {
    if (!selectedTemplate) {
      return;
    }

    const template = {
      ...selectedTemplate,
      title: customTitle.trim() || selectedTemplate.title,
    };

    onSelectTemplate(template);
    setCustomTitle('');
    setSelectedTemplate(null);
  };

  const handleClose = () => {
    setCustomTitle('');
    setSelectedTemplate(null);
    setServerError('');
    setServerNotice('');
    onClose();
  };

  const renderTemplateItem = template => {
    const isSelected = selectedTemplate?.id === template.id;
    const isServer = template.source === 'server';
    return (
      <TouchableOpacity
        key={template.id}
        style={[
          styles.templateItem,
          {
            backgroundColor: isSelected ? colors.primary + '20' : colors.surface,
            borderColor: isSelected ? colors.primary : colors.border,
          },
        ]}
        onPress={() => setSelectedTemplate(template)}
        onLongPress={isServer ? () => handleDeleteServerTemplate(template) : undefined}
        testID={`item.noteTemplatePicker.${template.id}`}
      >
        <View style={[styles.templateIcon, { backgroundColor: template.color }]}>
          <Icon name={template.icon} size={32} color="#fff" />
        </View>
        <View style={styles.templateInfo}>
          <Text style={[styles.templateTitle, { color: colors.text }]}>
            {template.title}
          </Text>
          <Text
            style={[styles.templateDescription, { color: colors.textSecondary }]}
          >
            {template.description}
          </Text>
        </View>
        {isServer && (
          <TouchableOpacity
            style={styles.deleteButton}
            onPress={() => handleDeleteServerTemplate(template)}
            disabled={deletingId === template.serverId}
            accessibilityRole="button"
            accessibilityLabel={`删除模板${template.title}`}
            testID={`action.noteTemplatePicker.delete.${template.serverId}`}
          >
            {deletingId === template.serverId ? (
              <ActivityIndicator size="small" color={colors.error || '#DC2626'} />
            ) : (
              <Icon name="delete-outline" size={22} color={colors.error || '#DC2626'} />
            )}
          </TouchableOpacity>
        )}
        {isSelected && (
          <Icon name="check-circle" size={24} color={colors.primary} />
        )}
      </TouchableOpacity>
    );
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('slide')}
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[styles.container, { backgroundColor: colors.background }]}
        testID="modal.noteTemplatePicker"
      >
        {/* 顶部标题栏 */}
        <View style={[styles.header, { backgroundColor: colors.primary }]}>
          <TouchableOpacity
            onPress={handleClose}
            accessibilityRole="button"
            accessibilityLabel="关闭模板选择"
            testID="action.noteTemplatePicker.close"
          >
            <Icon name="close" size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text }]}>
            选择模板
          </Text>
          <View style={{ width: 24 }} />
        </View>

        <ScrollView
          style={styles.templateList}
          contentContainerStyle={styles.templateListContent}
        >
          {/* 我的模板（服务端） */}
          <View
            style={styles.sectionTitleRow}
            testID="section.noteTemplatePicker.mine"
          >
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              我的模板
            </Text>
            {serverLoading && (
              <ActivityIndicator size="small" color={colors.primary} />
            )}
          </View>

          {serverError ? (
            <View
              style={[
                styles.errorBanner,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.error || '#DC2626',
                },
              ]}
              testID="banner.noteTemplatePicker.serverError"
            >
              <Text style={[styles.errorText, { color: colors.error || '#DC2626' }]}>
                {serverError}
              </Text>
              <TouchableOpacity
                style={[styles.retryButton, { borderColor: colors.primary }]}
                onPress={loadTemplates}
                accessibilityRole="button"
                accessibilityLabel="重新加载服务端模板"
                testID="action.noteTemplatePicker.retry"
              >
                <Text style={[styles.retryText, { color: colors.primary }]}>
                  重试
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {serverNotice ? (
            <Text
              style={[styles.noticeText, { color: colors.textSecondary }]}
              testID="status.noteTemplatePicker.serverNotice"
            >
              {serverNotice}
            </Text>
          ) : null}

          {!serverLoading && !serverError && serverTemplates.length === 0 ? (
            <Text
              style={[styles.serverHint, { color: colors.textSecondary }]}
              testID="hint.noteTemplatePicker.noServerTemplates"
            >
              还没有自定义模板。可在笔记编辑页点「保存为模板」创建。
            </Text>
          ) : null}

          {serverTemplates.map(renderTemplateItem)}

          {/* 内置模板 */}
          <Text
            style={[
              styles.sectionTitle,
              styles.builtinSectionTitle,
              { color: colors.text },
            ]}
            testID="section.noteTemplatePicker.builtin"
          >
            内置模板
          </Text>
          {defaultTemplates.map(renderTemplateItem)}
        </ScrollView>

        {/* 自定义标题输入 */}
        {selectedTemplate && (
          <View
            style={[
              styles.customTitleSection,
              { backgroundColor: colors.surface },
            ]}
          >
            <Text style={[styles.customTitleLabel, { color: colors.text }]}>
              自定义标题（可选）
            </Text>
            <TextInput
              style={[
                styles.customTitleInput,
                {
                  backgroundColor: colors.background,
                  color: colors.text,
                  borderColor: colors.border,
                },
              ]}
              placeholder="输入笔记标题"
              placeholderTextColor={colors.textSecondary}
              value={customTitle}
              onChangeText={setCustomTitle}
              testID="input.noteTemplatePicker.title"
            />
          </View>
        )}

        {/* 底部按钮 */}
        <View
          style={[
            styles.footer,
            { backgroundColor: colors.surface, borderTopColor: colors.border },
          ]}
        >
          <TouchableOpacity
            style={[
              styles.cancelButton,
              { backgroundColor: colors.background },
            ]}
            onPress={handleClose}
            testID="action.noteTemplatePicker.cancel"
          >
            <Text style={[styles.buttonText, { color: colors.text }]}>
              取消
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.confirmButton,
              {
                backgroundColor: colors.primary,
                opacity: selectedTemplate ? 1 : 0.5,
              },
            ]}
            onPress={handleSelectTemplate}
            disabled={!selectedTemplate}
            testID="action.noteTemplatePicker.confirm"
          >
            <Text style={[styles.buttonText, { color: '#fff' }]}>
              创建笔记
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    paddingTop: Platform.OS === 'ios' ? 16 : 12,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  templateList: {
    flex: 1,
  },
  templateListContent: {
    padding: 16,
    gap: 12,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 28,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  builtinSectionTitle: {
    marginTop: 8,
  },
  serverHint: {
    fontSize: 13,
    lineHeight: 19,
  },
  errorBanner: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    gap: 8,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 19,
  },
  retryButton: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  retryText: {
    fontSize: 13,
    fontWeight: '600',
  },
  noticeText: {
    fontSize: 13,
  },
  templateItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 8,
    borderWidth: 2,
    gap: 12,
  },
  templateIcon: {
    width: 56,
    height: 56,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  templateInfo: {
    flex: 1,
  },
  templateTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 4,
  },
  templateDescription: {
    fontSize: 13,
  },
  deleteButton: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  customTitleSection: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  customTitleLabel: {
    fontSize: 14,
    fontWeight: '500',
    marginBottom: 8,
  },
  customTitleInput: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  footer: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    paddingBottom: Platform.OS === 'ios' ? 24 : 12,
    borderTopWidth: 1,
  },
  cancelButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 6,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#ccc',
  },
  confirmButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 6,
    alignItems: 'center',
  },
  buttonText: {
    fontSize: 16,
    fontWeight: '600',
  },
});

export default TemplatePickerModal;
