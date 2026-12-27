import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import DocumentPicker from 'react-native-document-picker';
import RNFS from 'react-native-fs';
import { useTheme } from '../../context/ThemeContext';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import { showToast } from '../../components/common/ToastHelper';
import {
  deriveMarkdownTitle,
  exportLibraryArchive,
  importLibraryDocument,
  importMarkdownEntries,
  importZipArchive,
} from '../../services/backup/noteArchiveService';

const isZipFile = (name, type) =>
  /\.zip$/i.test(String(name || '')) || /zip/i.test(String(type || ''));

const isMarkdownFile = name => /\.(md|markdown|txt)$/i.test(String(name || ''));

const shareExportedFile = async (path, format) => {
  try {
    const shareModule = require('react-native-share');
    const Share = shareModule.default || shareModule;
    if (Share && typeof Share.open === 'function') {
      await Share.open({
        url: path.startsWith('file://') ? path : `file://${path}`,
        type: format === 'zip' ? 'application/zip' : 'application/json',
        failOnCancel: false,
      });
    }
  } catch (error) {
    // 系统分享不可用时保留已写出的文件，不把导入流程判失败。
  }
};

/**
 * 数据自由：全量归档导出/导入（JSON/ZIP）与 Obsidian / Notion Markdown ZIP 迁移。
 */
const DataPortabilityScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || {};
  const styles = getStyles(colors);
  const [includeAttachments, setIncludeAttachments] = useState(false);
  const [busy, setBusy] = useState('');
  const [lastSummary, setLastSummary] = useState('');

  const handleExport = useCallback(
    async format => {
      if (busy) {
        return;
      }
      setBusy(`export-${format}`);
      setLastSummary('');
      try {
        const result = await exportLibraryArchive({
          format,
          includeAttachments,
        });
        const summary = `已导出 ${result.notesCount} 条笔记到：${result.path}${
          includeAttachments && result.skippedAttachments > 0
            ? `（${result.skippedAttachments} 个附件因大小/读取失败未内嵌）`
            : ''
        }`;
        setLastSummary(summary);
        showToast.success('归档已导出');
        Alert.alert(
          '导出完成',
          summary,
          [
            { text: '关闭', style: 'cancel' },
            {
              text: '分享文件',
              onPress: () => {
                shareExportedFile(result.path, format);
              },
            },
          ],
        );
      } catch (error) {
        Alert.alert('导出失败', error?.message || '请稍后重试');
      } finally {
        setBusy('');
      }
    },
    [busy, includeAttachments],
  );

  const handlePickImport = useCallback(async () => {
    if (busy) {
      return;
    }
    let picked;
    try {
      const result = await DocumentPicker.pick({
        allowMultiSelection: false,
        type: [DocumentPicker.types.allFiles],
      });
      picked = Array.isArray(result) ? result[0] : result;
    } catch (error) {
      if (DocumentPicker.isCancel && DocumentPicker.isCancel(error)) {
        return;
      }
      Alert.alert('选择文件失败', error?.message || '请稍后重试');
      return;
    }
    if (!picked) {
      return;
    }
    const uri = picked.fileCopyUri || picked.uri;
    const name = picked.name || String(uri || '').split('/').pop() || '';
    if (!uri) {
      Alert.alert('导入失败', '无法读取所选文件的路径');
      return;
    }
    setBusy('import');
    setLastSummary('');
    try {
      let result;
      if (isZipFile(name, picked.type)) {
        const base64 = await RNFS.readFile(uri, 'base64');
        result = await importZipArchive(base64);
      } else {
        const text = await RNFS.readFile(uri, 'utf8');
        if (isMarkdownFile(name)) {
          const content = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
          result = await importMarkdownEntries([
            {
              path: name,
              title: deriveMarkdownTitle(name, content),
              content,
            },
          ]);
        } else {
          result = await importLibraryDocument(text);
        }
      }
      const summary = `导入完成：成功 ${result.imported} 条，失败 ${result.failed || 0} 条${
        result.attachmentsImported ? `，附件 ${result.attachmentsImported} 个` : ''
      }`;
      setLastSummary(summary);
      showToast.success('导入完成');
      Alert.alert('导入完成', summary);
    } catch (error) {
      Alert.alert('导入失败', error?.message || '请确认文件是零屿归档或 Markdown ZIP');
    } finally {
      setBusy('');
    }
  }, [busy]);

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top', 'left', 'right']}
      testID="screen.dataPortability"
    >
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.dataPortability.back"
        />
        <Text style={[styles.headerTitle, { color: colors.text }]}>全量归档与迁移</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.intro, { color: colors.textSecondary }]}>
          导出当前账号的全部未删除笔记（正文、标签、时间、扩展字段与附件元数据），用于换机、备份或迁移到其他工具。
          ZIP 归档同时包含 Markdown 文件；导入支持零屿归档 JSON/ZIP，以及 Obsidian、Notion 导出的 Markdown ZIP。
        </Text>

        <View style={[styles.toggleCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.toggleTextWrap}>
            <Text style={[styles.toggleTitle, { color: colors.text }]}>包含本地附件内容</Text>
            <Text style={[styles.toggleHint, { color: colors.textSecondary }]}>
              将本地可读附件以 base64 写入归档（单文件 ≤10MB、总计 ≤50MB，超出会跳过并提示）
            </Text>
          </View>
          <Switch
            value={includeAttachments}
            onValueChange={setIncludeAttachments}
            trackColor={{ false: colors.border, true: `${colors.primary}80` }}
            thumbColor={includeAttachments ? colors.primary : colors.card}
            testID="switch.dataPortability.includeAttachments"
          />
        </View>

        <Text style={[styles.sectionTitle, { color: colors.text }]}>导出归档</Text>
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[styles.actionButton, { backgroundColor: colors.primary }]}
            onPress={() => handleExport('json')}
            disabled={Boolean(busy)}
            accessibilityRole="button"
            accessibilityLabel="导出 JSON 全量归档"
            testID="action.dataPortability.exportJson"
          >
            {busy === 'export-json' ? (
              <ActivityIndicator size="small" color={colors.onPrimary || '#FFFFFF'} />
            ) : (
              <Icon name="data-object" size={18} color={colors.onPrimary || '#FFFFFF'} />
            )}
            <Text style={[styles.actionButtonText, { color: colors.onPrimary || '#FFFFFF' }]}>
              {busy === 'export-json' ? '导出中...' : '导出 JSON'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionButton, { backgroundColor: colors.primary }]}
            onPress={() => handleExport('zip')}
            disabled={Boolean(busy)}
            accessibilityRole="button"
            accessibilityLabel="导出 ZIP 全量归档"
            testID="action.dataPortability.exportZip"
          >
            {busy === 'export-zip' ? (
              <ActivityIndicator size="small" color={colors.onPrimary || '#FFFFFF'} />
            ) : (
              <Icon name="folder-zip" size={18} color={colors.onPrimary || '#FFFFFF'} />
            )}
            <Text style={[styles.actionButtonText, { color: colors.onPrimary || '#FFFFFF' }]}>
              {busy === 'export-zip' ? '导出中...' : '导出 ZIP'}
            </Text>
          </TouchableOpacity>
        </View>

        <Text style={[styles.sectionTitle, { color: colors.text }]}>导入与迁移</Text>
        <TouchableOpacity
          style={[
            styles.importButton,
            { borderColor: colors.primary, backgroundColor: colors.card },
          ]}
          onPress={handlePickImport}
          disabled={Boolean(busy)}
          accessibilityRole="button"
          accessibilityLabel="选择归档或 Markdown ZIP 导入"
          testID="action.dataPortability.import"
        >
          {busy === 'import' ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Icon name="upload-file" size={18} color={colors.primary} />
          )}
          <Text style={[styles.importButtonText, { color: colors.primary }]}>
            {busy === 'import' ? '导入中...' : '选择文件导入'}
          </Text>
        </TouchableOpacity>
        <Text style={[styles.hint, { color: colors.textSecondary }]}>
          支持的格式：零屿归档 `.json`、零屿全量 `.zip`、Obsidian/Notion 导出的 Markdown `.zip`，以及单个 `.md/.txt` 文件。
          导入会为每篇笔记生成新记录，不覆盖现有笔记。
        </Text>

        {lastSummary ? (
          <View
            style={[styles.resultCard, { backgroundColor: colors.card, borderColor: colors.border }]}
            testID="state.dataPortability.lastSummary"
          >
            <Text style={[styles.resultText, { color: colors.text }]}>{lastSummary}</Text>
          </View>
        ) : null}
      </ScrollView>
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
    headerSpacer: { width: 40 },
    content: { padding: 16, paddingBottom: 40 },
    intro: { fontSize: 12, lineHeight: 18, marginBottom: 14 },
    toggleCard: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
      gap: 12,
      marginBottom: 8,
    },
    toggleTextWrap: { flex: 1 },
    toggleTitle: { fontSize: 14, fontWeight: '600' },
    toggleHint: { fontSize: 11, lineHeight: 16, marginTop: 3 },
    sectionTitle: { fontSize: 14, fontWeight: '700', marginTop: 16, marginBottom: 8 },
    actionRow: { flexDirection: 'row', gap: 10 },
    actionButton: {
      flex: 1,
      minHeight: 44,
      borderRadius: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 12,
    },
    actionButtonText: { fontSize: 14, fontWeight: '700' },
    importButton: {
      minHeight: 44,
      borderWidth: 1,
      borderRadius: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    importButtonText: { fontSize: 14, fontWeight: '700' },
    hint: { fontSize: 11, lineHeight: 17, marginTop: 8 },
    resultCard: {
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
      marginTop: 16,
    },
    resultText: { fontSize: 13, lineHeight: 19 },
  });

export default DataPortabilityScreen;
