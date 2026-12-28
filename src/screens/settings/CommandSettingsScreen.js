import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import { showToast } from '../../components/common/ToastHelper';
import {
  CUSTOM_COMMAND_ACTION_TYPES,
  loadCustomCommandRecords,
  removeCustomCommandRecord,
  saveCustomCommandRecords,
  upsertCustomCommandRecord,
} from '../../services/commands/customCommands';
import {
  TEMPLATE_VARIABLES,
  applyNoteTemplateVariables,
} from '../../utils/templateVariables';

const EMPTY_FORM = {
  title: '',
  subtitle: '',
  actionType: 'template',
  query: '',
  content: '',
  tags: '',
  keywords: '',
};

/**
 * 自定义命令管理：用户把常用 Markdown 模板保存为一键命令（命令面板可搜索执行）。
 */
const CommandSettingsScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || {};
  const styles = getStyles(colors);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const list = await loadCustomCommandRecords();
      setRecords(Array.isArray(list) ? list : []);
    } catch (loadErrorValue) {
      setLoadError(loadErrorValue?.message || '读取自定义命令失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const updateField = useCallback((field, value) => {
    setForm(prev => ({ ...prev, [field]: value }));
    setError('');
  }, []);

  const resetForm = useCallback(() => {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setError('');
  }, []);

  const handleEdit = useCallback(record => {
    setEditingId(record.id);
    setForm({
      title: record.title || '',
      subtitle: record.subtitle || '',
      actionType: record.actionType === 'search' ? 'search' : 'template',
      query: record.query || '',
      content: record.content || '',
      tags: Array.isArray(record.tags) ? record.tags.join(', ') : '',
      keywords: Array.isArray(record.keywords) ? record.keywords.join(', ') : '',
    });
    setError('');
  }, []);

  const handleSave = useCallback(async () => {
    if (saving) {
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = upsertCustomCommandRecord(
        records,
        {
          title: form.title,
          subtitle: form.subtitle,
          actionType: form.actionType,
          query: form.query,
          content: form.content,
          tags: form.tags,
          keywords: form.keywords,
        },
        editingId ? { id: editingId } : undefined,
      );
      const saved = await saveCustomCommandRecords(result.records);
      if (!saved) {
        throw new Error('保存失败，请重试');
      }
      setRecords(result.records);
      resetForm();
      showToast.success(result.updated ? '自定义命令已更新' : '自定义命令已创建');
    } catch (saveError) {
      const message = saveError?.message || '保存失败，请重试';
      setError(message);
    } finally {
      setSaving(false);
    }
  }, [editingId, form, records, resetForm, saving]);

  const handleDelete = useCallback(
    record => {
      Alert.alert('删除自定义命令', `确定删除「${record.title}」吗？`, [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: async () => {
            try {
              const next = removeCustomCommandRecord(records, record.id);
              const saved = await saveCustomCommandRecords(next);
              if (!saved) {
                throw new Error('删除失败，请重试');
              }
              setRecords(next);
              if (editingId === record.id) {
                resetForm();
              }
              showToast.success('自定义命令已删除');
            } catch (deleteError) {
              setError(deleteError?.message || '删除失败，请重试');
            }
          },
        },
      ]);
    },
    [editingId, records, resetForm],
  );

  const insertVariable = useCallback(token => {
    setForm(prev => ({ ...prev, content: `${prev.content || ''}${token}` }));
    setError('');
  }, []);

  const templatePreview = useMemo(() => {
    if (form.actionType === 'search' || !String(form.content || '').trim()) {
      return '';
    }
    return applyNoteTemplateVariables(form.content, {
      now: new Date(),
      title: form.title || '示例标题',
    });
  }, [form.actionType, form.content, form.title]);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top', 'left', 'right']}
      testID="screen.commandSettings"
    >
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.commandSettings.back"
        />
        <Text style={[styles.headerTitle, { color: colors.text }]}>自定义命令</Text>
        <TouchableOpacity
          style={styles.headerAction}
          onPress={load}
          accessibilityRole="button"
          accessibilityLabel="刷新自定义命令"
          testID="action.commandSettings.refresh"
        >
          <Icon name="refresh" size={20} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerState} testID="state.commandSettings.loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            把常用 Markdown 模板保存为一键命令；之后在任意页面的「快捷命令面板」输入标题即可创建笔记。
            支持变量 `{'{{date}} {{time}} {{weekday}} {{title}}'}`。
          </Text>

          <Text style={[styles.sectionTitle, { color: colors.text }]}>已有命令（{records.length}）</Text>
          {loadError ? (
            <View style={styles.errorBox} testID="state.commandSettings.loadError">
              <Text style={[styles.errorText, { color: colors.error || '#DC2626' }]}>{loadError}</Text>
              <TouchableOpacity onPress={load} accessibilityRole="button" testID="action.commandSettings.retry">
                <Text style={[styles.retryText, { color: colors.primary }]}>重试</Text>
              </TouchableOpacity>
            </View>
          ) : records.length === 0 ? (
            <Text
              style={[styles.emptyText, { color: colors.textSecondary }]}
              testID="state.commandSettings.empty"
            >
              还没有自定义命令，在下方填写标题与模板即可创建。
            </Text>
          ) : (
            records.map(record => (
              <View
                key={record.id}
                style={[styles.recordCard, { backgroundColor: colors.card, borderColor: colors.border }]}
                testID={`item.commandSettings.${record.id}`}
              >
                <View style={styles.recordHeader}>
                  <View style={styles.recordTitleWrap}>
                    <Icon
                      name={record.actionType === 'search' ? 'search' : 'flash-on'}
                      size={16}
                      color={colors.primary}
                    />
                    <Text style={[styles.recordTitle, { color: colors.text }]} numberOfLines={1}>
                      {record.title}
                    </Text>
                    <View style={[styles.recordTypeBadge, { borderColor: colors.border }]}>
                      <Text style={[styles.recordTypeText, { color: colors.textSecondary }]}>
                        {record.actionType === 'search' ? '搜索' : '模板'}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.recordActions}>
                    <TouchableOpacity
                      style={styles.recordAction}
                      onPress={() => handleEdit(record)}
                      accessibilityRole="button"
                      accessibilityLabel={`编辑自定义命令 ${record.title}`}
                      testID={`action.commandSettings.edit.${record.id}`}
                    >
                      <Icon name="edit" size={18} color={colors.primary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.recordAction}
                      onPress={() => handleDelete(record)}
                      accessibilityRole="button"
                      accessibilityLabel={`删除自定义命令 ${record.title}`}
                      testID={`action.commandSettings.delete.${record.id}`}
                    >
                      <Icon name="delete-outline" size={18} color={colors.error || '#DC2626'} />
                    </TouchableOpacity>
                  </View>
                </View>
                <Text style={[styles.recordSubtitle, { color: colors.textSecondary }]} numberOfLines={1}>
                  {record.subtitle}
                </Text>
                <Text style={[styles.recordContent, { color: colors.textSecondary }]} numberOfLines={2}>
                  {record.actionType === 'search'
                    ? `搜索：${record.query || ''}`
                    : record.content}
                </Text>
              </View>
            ))
          )}

          <Text style={[styles.sectionTitle, { color: colors.text }]}>
            {editingId ? '编辑命令' : '新建命令'}
          </Text>
          <Text style={[styles.label, { color: colors.textSecondary }]}>动作类型</Text>
          <View style={styles.actionTypeRow}>
            {Object.keys(CUSTOM_COMMAND_ACTION_TYPES).map(type => {
              const active = form.actionType === type;
              return (
                <TouchableOpacity
                  key={type}
                  style={[
                    styles.actionTypeChip,
                    { borderColor: active ? colors.primary : colors.border },
                    active && { backgroundColor: `${colors.primary}18` },
                  ]}
                  onPress={() => updateField('actionType', type)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`动作类型 ${CUSTOM_COMMAND_ACTION_TYPES[type]}`}
                  testID={`action.commandSettings.actionType.${type}`}
                >
                  <Text
                    style={[
                      styles.actionTypeChipText,
                      { color: active ? colors.primary : colors.text },
                    ]}
                  >
                    {CUSTOM_COMMAND_ACTION_TYPES[type]}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <TextInput
            style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
            value={form.title}
            onChangeText={value => updateField('title', value)}
            placeholder="命令标题（必填，例如：周报模板）"
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="命令标题"
            testID="input.commandSettings.title"
          />
          <TextInput
            style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
            value={form.subtitle}
            onChangeText={value => updateField('subtitle', value)}
            placeholder="说明（可选）"
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="命令说明"
            testID="input.commandSettings.subtitle"
          />
          {form.actionType === 'search' ? (
            <TextInput
              style={[
                styles.input,
                { color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
              ]}
              value={form.query}
              onChangeText={value => updateField('query', value)}
              placeholder="搜索关键词（必填，例如：项目计划）"
              placeholderTextColor={colors.textSecondary}
              accessibilityLabel="搜索关键词"
              testID="input.commandSettings.query"
            />
          ) : (
            <>
              <TextInput
                style={[
                  styles.input,
                  styles.contentInput,
                  { color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
                ]}
                value={form.content}
                onChangeText={value => updateField('content', value)}
                placeholder="Markdown 模板内容（必填）"
                placeholderTextColor={colors.textSecondary}
                multiline
                textAlignVertical="top"
                accessibilityLabel="命令模板内容"
                testID="input.commandSettings.content"
              />
              <View style={styles.variableRow}>
                {TEMPLATE_VARIABLES.map(item => (
                  <TouchableOpacity
                    key={item.token}
                    style={[styles.variableChip, { borderColor: colors.border, backgroundColor: colors.card }]}
                    onPress={() => insertVariable(item.token)}
                    accessibilityRole="button"
                    accessibilityLabel={`插入变量 ${item.label}`}
                    testID={`action.commandSettings.insert.${item.token.replace(/[{}]/g, '')}`}
                  >
                    <Text style={[styles.variableChipText, { color: colors.primary }]}>{item.token}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {templatePreview ? (
                <View
                  style={[styles.previewBox, { backgroundColor: colors.card, borderColor: colors.border }]}
                  testID="state.commandSettings.preview"
                >
                  <Text style={[styles.previewLabel, { color: colors.textSecondary }]}>模板预览（当前时间/示例标题）</Text>
                  <Text style={[styles.previewText, { color: colors.text }]}>{templatePreview}</Text>
                </View>
              ) : null}
              <TextInput
                style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
                value={form.tags}
                onChangeText={value => updateField('tags', value)}
                placeholder="标签（逗号分隔，可选）"
                placeholderTextColor={colors.textSecondary}
                accessibilityLabel="命令默认标签"
                testID="input.commandSettings.tags"
              />
            </>
          )}
          <TextInput
            style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.card }]}
            value={form.keywords}
            onChangeText={value => updateField('keywords', value)}
            placeholder="搜索关键词（逗号分隔，可选）"
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="命令搜索关键词"
            testID="input.commandSettings.keywords"
          />

          {error ? (
            <Text style={[styles.errorText, { color: colors.error || '#DC2626' }]} testID="state.commandSettings.error">
              {error}
            </Text>
          ) : null}

          <View style={styles.actionRow}>
            {editingId ? (
              <TouchableOpacity
                style={[styles.secondaryButton, { borderColor: colors.border }]}
                onPress={resetForm}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel="取消编辑"
                testID="action.commandSettings.cancelEdit"
              >
                <Text style={[styles.secondaryButtonText, { color: colors.text }]}>取消编辑</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              style={[styles.primaryButton, { backgroundColor: colors.primary }, saving && styles.disabled]}
              onPress={handleSave}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel={editingId ? '保存自定义命令修改' : '创建自定义命令'}
              testID="action.commandSettings.save"
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.onPrimary || '#FFFFFF'} />
              ) : (
                <Icon name="check" size={16} color={colors.onPrimary || '#FFFFFF'} />
              )}
              <Text style={[styles.primaryButtonText, { color: colors.onPrimary || '#FFFFFF' }]}>
                {saving ? '保存中...' : editingId ? '保存修改' : '创建命令'}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    container: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    headerTitle: { flex: 1, fontSize: 18, fontWeight: '700', marginLeft: 10 },
    headerAction: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },
    centerState: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    content: { padding: 16, paddingBottom: 40 },
    hint: { fontSize: 12, lineHeight: 18, marginBottom: 12 },
    sectionTitle: { fontSize: 14, fontWeight: '700', marginTop: 12, marginBottom: 8 },
    label: { fontSize: 12, marginBottom: 6 },
    actionTypeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
    actionTypeChip: {
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    actionTypeChipText: { fontSize: 12, fontWeight: '600' },
    previewBox: {
      borderWidth: 1,
      borderRadius: 10,
      padding: 10,
      marginBottom: 8,
    },
    previewLabel: { fontSize: 10, marginBottom: 4 },
    previewText: { fontSize: 12, lineHeight: 18 },
    recordTypeBadge: {
      borderWidth: 1,
      borderRadius: 6,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    recordTypeText: { fontSize: 10 },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    retryText: { fontSize: 13, fontWeight: '600' },
    emptyText: { fontSize: 13, lineHeight: 19, marginBottom: 8 },
    recordCard: {
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
      marginBottom: 8,
    },
    recordHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    recordTitleWrap: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginRight: 8,
    },
    recordTitle: { flex: 1, fontSize: 14, fontWeight: '700' },
    recordActions: { flexDirection: 'row', alignItems: 'center' },
    recordAction: {
      width: 32,
      height: 32,
      alignItems: 'center',
      justifyContent: 'center',
    },
    recordSubtitle: { fontSize: 12, marginTop: 4 },
    recordContent: { fontSize: 12, marginTop: 4, lineHeight: 17 },
    input: {
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      marginBottom: 8,
    },
    contentInput: { minHeight: 110, lineHeight: 20 },
    variableRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 8,
    },
    variableChip: {
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 5,
    },
    variableChipText: { fontSize: 12, fontWeight: '600' },
    errorText: { fontSize: 12, marginTop: 4, marginBottom: 4 },
    actionRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 8 },
    secondaryButton: {
      minHeight: 42,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryButtonText: { fontSize: 14, fontWeight: '600' },
    primaryButton: {
      minHeight: 42,
      minWidth: 120,
      borderRadius: 10,
      paddingHorizontal: 16,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    primaryButtonText: { fontSize: 14, fontWeight: '700' },
    disabled: { opacity: 0.6 },
  });

export default CommandSettingsScreen;
