import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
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
  DEFAULT_DAILY_NOTE_TEMPLATE,
  loadDailyNoteTemplate,
  renderDailyNoteTemplate,
  resetDailyNoteTemplate,
  saveDailyNoteTemplate,
} from '../../services/notes/dailyNoteService';
import { TEMPLATE_VARIABLES } from '../../utils/templateVariables';

/**
 * 每日笔记模板设置：编辑并持久化「今日笔记」的默认 Markdown 模板。
 * 支持 {{date}} {{time}} {{weekday}} {{title}} 等变量与实时预览。
 */
const TemplateSettingsScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || {};
  const styles = getStyles(colors);
  const [template, setTemplate] = useState(DEFAULT_DAILY_NOTE_TEMPLATE);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    loadDailyNoteTemplate()
      .then(value => {
        if (active) {
          setTemplate(value || DEFAULT_DAILY_NOTE_TEMPLATE);
        }
      })
      .catch(() => {
        if (active) {
          setTemplate(DEFAULT_DAILY_NOTE_TEMPLATE);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const preview = useMemo(() => {
    const source = template && template.trim() ? template : DEFAULT_DAILY_NOTE_TEMPLATE;
    return renderDailyNoteTemplate(source, { now: new Date() });
  }, [template]);

  const handleInsertVariable = useCallback(token => {
    setTemplate(prev => `${prev || ''}${token}`);
    setSaved(false);
    setError('');
  }, []);

  const handleSave = useCallback(async () => {
    if (saving) {
      return;
    }
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const ok = await saveDailyNoteTemplate(template);
      if (!ok) {
        throw new Error('保存失败，请重试');
      }
      setTemplate(String(template || '').trim());
      setSaved(true);
      showToast.success('每日笔记模板已保存');
    } catch (saveError) {
      const message = saveError?.message || '保存失败，请重试';
      setError(message);
      showToast.error(message);
    } finally {
      setSaving(false);
    }
  }, [saving, template]);

  const handleReset = useCallback(async () => {
    if (saving) {
      return;
    }
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await resetDailyNoteTemplate();
      setTemplate(DEFAULT_DAILY_NOTE_TEMPLATE);
      showToast.success('已恢复默认模板');
    } catch (resetError) {
      setError(resetError?.message || '恢复默认模板失败');
    } finally {
      setSaving(false);
    }
  }, [saving]);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top', 'left', 'right']}
      testID="screen.templateSettings"
    >
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.templateSettings.back"
        />
        <Text style={[styles.headerTitle, { color: colors.text }]}>每日笔记模板</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.centerState} testID="state.templateSettings.loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            新建「今日笔记」时使用此模板；`{'{{quickHeading}}'}` 会渲染为「今日速记」，新建后的日期笔记可直接接收闪念速记。
          </Text>

          <View style={styles.variableRow}>
            {TEMPLATE_VARIABLES.map(item => (
              <TouchableOpacity
                key={item.token}
                style={[styles.variableChip, { borderColor: colors.border, backgroundColor: colors.card }]}
                onPress={() => handleInsertVariable(item.token)}
                accessibilityRole="button"
                accessibilityLabel={`插入变量 ${item.label}`}
                testID={`action.templateSettings.insert.${item.token.replace(/[{}]/g, '')}`}
              >
                <Text style={[styles.variableChipText, { color: colors.primary }]}>
                  {item.token}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={[styles.label, { color: colors.text }]}>模板内容（Markdown）</Text>
          <TextInput
            style={[
              styles.templateInput,
              { color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
            ]}
            value={template}
            onChangeText={value => {
              setTemplate(value);
              setSaved(false);
              if (error) {
                setError('');
              }
            }}
            multiline
            textAlignVertical="top"
            placeholder="输入每日笔记模板..."
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="每日笔记模板内容"
            testID="input.templateSettings.content"
          />

          {error ? (
            <Text style={[styles.errorText, { color: colors.error || '#DC2626' }]} testID="state.templateSettings.error">
              {error}
            </Text>
          ) : saved ? (
            <Text style={[styles.savedText, { color: colors.success || '#16A34A' }]} testID="state.templateSettings.saved">
              模板已保存，将用于之后创建的今日笔记。
            </Text>
          ) : null}

          <View style={styles.actionRow}>
            <TouchableOpacity
              style={[styles.secondaryButton, { borderColor: colors.border }]}
              onPress={handleReset}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="恢复默认模板"
              testID="action.templateSettings.reset"
            >
              <Icon name="restore" size={16} color={colors.text} />
              <Text style={[styles.secondaryButtonText, { color: colors.text }]}>恢复默认</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.primaryButton, { backgroundColor: colors.primary }, saving && styles.disabled]}
              onPress={handleSave}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="保存每日笔记模板"
              testID="action.templateSettings.save"
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.onPrimary || '#FFFFFF'} />
              ) : (
                <Icon name="save" size={16} color={colors.onPrimary || '#FFFFFF'} />
              )}
              <Text style={[styles.primaryButtonText, { color: colors.onPrimary || '#FFFFFF' }]}>
                {saving ? '保存中...' : '保存模板'}
              </Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.label, { color: colors.text }]}>预览（以当前日期渲染）</Text>
          <View
            style={[styles.previewCard, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <Text
              style={[styles.previewText, { color: colors.text }]}
              testID="text.templateSettings.preview"
            >
              {preview}
            </Text>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    container: {
      flex: 1,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    headerTitle: {
      flex: 1,
      fontSize: 18,
      fontWeight: '700',
      marginLeft: 10,
    },
    headerSpacer: {
      width: 40,
    },
    centerState: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    content: {
      padding: 16,
      paddingBottom: 40,
    },
    hint: {
      fontSize: 12,
      lineHeight: 18,
      marginBottom: 12,
    },
    variableRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 14,
    },
    variableChip: {
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    variableChipText: {
      fontSize: 12,
      fontWeight: '600',
    },
    label: {
      fontSize: 13,
      fontWeight: '700',
      marginBottom: 6,
      marginTop: 6,
    },
    templateInput: {
      minHeight: 180,
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
      fontSize: 14,
      lineHeight: 21,
    },
    errorText: {
      fontSize: 12,
      marginTop: 8,
    },
    savedText: {
      fontSize: 12,
      marginTop: 8,
    },
    actionRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 10,
      marginTop: 14,
    },
    secondaryButton: {
      minHeight: 42,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    secondaryButtonText: {
      fontSize: 14,
      fontWeight: '600',
    },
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
    primaryButtonText: {
      fontSize: 14,
      fontWeight: '700',
    },
    disabled: {
      opacity: 0.6,
    },
    previewCard: {
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
      marginTop: 6,
    },
    previewText: {
      fontSize: 13,
      lineHeight: 20,
    },
  });

export default TemplateSettingsScreen;
