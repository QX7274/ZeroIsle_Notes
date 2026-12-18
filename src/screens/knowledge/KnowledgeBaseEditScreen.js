/**
 * 知识库创建/编辑屏幕
 * @description 用于创建新知识库或编辑现有知识库的基本信息。
 */
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ToastAndroid,
  Platform,
} from 'react-native';
import { useRoute, useNavigation } from '@react-navigation/native';
import { useDispatch, useSelector } from 'react-redux';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import {
  createKnowledgeBase,
  fetchKnowledgeBaseDetails,
  updateKnowledgeBase,
} from '../../redux/slices/knowledgeBaseSlice';
import { Button, Card } from '../../components/common';
import { SPACING, FONT_SIZES, BORDER_RADIUS } from '../../utils/constants/dimensions';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';

const ICON_OPTIONS = [
  { name: 'work', label: '工作' },
  { name: 'school', label: '学习' },
  { name: 'group', label: '团队' },
  { name: 'lightbulb', label: '创意' },
  { name: 'code', label: '代码' },
  { name: 'science', label: '科学' },
];

const COLOR_OPTIONS = [
  '#4A90E2',
  '#50E3C2',
  '#F5A623',
  '#E74C3C',
  '#9B59B6',
  '#1ABC9C',
];

const COLOR_LABELS = {
  '#4A90E2': '蓝色',
  '#50E3C2': '青色',
  '#F5A623': '橙色',
  '#E74C3C': '红色',
  '#9B59B6': '紫色',
  '#1ABC9C': '绿松石色',
};

const KnowledgeBaseEditScreen = () => {
  const route = useRoute();
  const navigation = useNavigation();
  const { theme } = useTheme();
  const styles = getStyles(theme);
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();

  const { currentKnowledgeBase, status, error } = useSelector((state) => state.knowledgeBase);

  const kbId = route?.params?.kbId;
  const isEditMode = !!kbId;

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedIcon, setSelectedIcon] = useState('work');
  const [selectedColor, setSelectedColor] = useState('#4A90E2');
  const [inlineHint, setInlineHint] = useState('');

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
    if (isEditMode && currentKnowledgeBase && currentKnowledgeBase.id === kbId) {
      setName(currentKnowledgeBase.name);
      setDescription(currentKnowledgeBase.description);
      setSelectedIcon(currentKnowledgeBase.icon || 'work');
      setSelectedColor(currentKnowledgeBase.color || '#4A90E2');
    }
  }, [isEditMode, currentKnowledgeBase, kbId]);

  useEffect(() => {
    navigation.setOptions({ title: isEditMode ? '编辑知识库' : '创建知识库' });
  }, [isEditMode, navigation]);

  // 从列表直接进入编辑时，Redux 里可能还没有这条知识库；
  // 之前这里只挂 TODO，表单会空白且无法保存。
  useEffect(() => {
    if (!isEditMode || status === 'loading' || status === 'failed') {
      return;
    }
    if (!currentKnowledgeBase || currentKnowledgeBase.id !== kbId) {
      dispatch(fetchKnowledgeBaseDetails(kbId));
    }
  }, [currentKnowledgeBase, dispatch, isEditMode, kbId, status]);

  const handleSave = async () => {
    if (!name.trim()) {
      notifyNonBlocking('请输入知识库名称');
      return;
    }

    const kbData = {
      name: name.trim(),
      description: description.trim(),
      icon: selectedIcon,
      color: selectedColor,
    };

    try {
      if (isEditMode) {
        // slice 解构 {id, kbData}；旧写法 {id, ...kbData} 会让 kbData 为
        // undefined，PUT 空体 400，改名/描述永不生效（AUD-C-003）。
        await dispatch(updateKnowledgeBase({ id: kbId, kbData })).unwrap();
        notifyNonBlocking('知识库已更新');
      } else {
        await dispatch(createKnowledgeBase(kbData)).unwrap();
        notifyNonBlocking('知识库已创建');
      }
      navigation.goBack();
    } catch (err) {
      notifyNonBlocking(err.message || '保存失败，请重试');
    }
  };

  const handleIconSelect = (iconName) => {
    setSelectedIcon(iconName);
  };

  const handleColorSelect = (color) => {
    setSelectedColor(color);
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <View style={[styles.pageHeader, { paddingTop: Math.max(insets.top, 8) }]}>
        <View style={styles.pageHeaderTopRow}>
          <ScreenHeaderBackButton
            onPress={() => navigation.goBack()}
            testID="action.knowledgeBaseEdit.back"
            style={styles.backButton}
          />
          <Text style={styles.pageTitle}>{isEditMode ? '编辑知识库' : '创建知识库'}</Text>
          <View style={styles.headerSpacer} />
        </View>
      </View>
      <ScrollView style={styles.scrollContainer} contentContainerStyle={styles.content}>
        {inlineHint ? <Text style={styles.hintText}>{inlineHint}</Text> : null}
        <Card style={styles.card}>
        <Text style={styles.label}>知识库名称 *</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder="例如：我的项目知识库"
          placeholderTextColor={theme.colors.textSecondary}
        />

        <Text style={styles.label}>描述</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          value={description}
          onChangeText={setDescription}
          placeholder="简要描述这个知识库的用途..."
          placeholderTextColor={theme.colors.textSecondary}
          multiline
          numberOfLines={4}
        />

        <Text style={styles.label}>图标</Text>
        <View style={styles.iconGrid}>
          {ICON_OPTIONS.map(icon => (
            <TouchableOpacity
              key={icon.name}
              style={[
                styles.iconOption,
                selectedIcon === icon.name && styles.iconOptionSelected,
              ]}
              onPress={() => handleIconSelect(icon.name)}
              accessibilityRole="button"
              accessibilityLabel={`选择图标 ${icon.label}`}
              accessibilityState={{ selected: selectedIcon === icon.name }}
            >
              <Icon name={icon.name} size={28} color={selectedIcon === icon.name ? theme.colors.primary : theme.colors.textSecondary} />
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.label}>颜色</Text>
        <View style={styles.colorGrid}>
          {COLOR_OPTIONS.map(color => (
            <TouchableOpacity
              key={color}
              style={[
                styles.colorOption,
                { backgroundColor: color },
                selectedColor === color && styles.colorOptionSelected,
              ]}
              onPress={() => handleColorSelect(color)}
              accessibilityRole="button"
              accessibilityLabel={`选择主题色 ${COLOR_LABELS[color] || color}`}
              accessibilityState={{ selected: selectedColor === color }}
            >
              {selectedColor === color && (
                <Icon name="check" size={20} color="#FFFFFF" />
              )}
            </TouchableOpacity>
          ))}
        </View>
        </Card>

        <View style={styles.previewCard}>
        <Text style={styles.previewLabel}>预览</Text>
        <View style={styles.previewContent}>
          <Icon name={selectedIcon} size={32} color={selectedColor} style={styles.previewIcon} />
          <View style={styles.previewText}>
            <Text style={styles.previewName}>{name || '知识库名称'}</Text>
            <Text style={styles.previewDescription} numberOfLines={2}>
              {description || '知识库描述'}
            </Text>
          </View>
        </View>
        </View>

        <Button
          title={isEditMode ? '保存' : '创建'}
          onPress={handleSave}
          loading={status === 'loading'}
          style={styles.saveButton}
        />
      </ScrollView>
    </SafeAreaView>
  );
};

const getStyles = (theme) => StyleSheet.create({
  container: {
    flex: 1,
  },
  pageHeader: {
    paddingHorizontal: SPACING.medium,
    paddingBottom: SPACING.medium,
    backgroundColor: theme.colors.background,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  pageHeaderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: {
    marginRight: SPACING.small,
  },
  pageTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: FONT_SIZES.large,
    fontWeight: '700',
    color: theme.colors.text,
  },
  headerSpacer: {
    width: 40,
    height: 40,
  },
  scrollContainer: {
    flex: 1,
  },
  content: {
    padding: SPACING.medium,
  },
  hintText: {
    marginBottom: SPACING.small,
    color: theme.colors.warning || '#ff9800',
    fontSize: FONT_SIZES.small,
  },
  card: {
    padding: SPACING.medium,
    marginBottom: SPACING.medium,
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
  label: {
    fontSize: FONT_SIZES.medium,
    fontWeight: 'bold',
    color: theme.colors.text,
    marginBottom: SPACING.small,
    marginTop: SPACING.medium,
  },
  input: {
    backgroundColor: theme.colors.card,
    borderRadius: BORDER_RADIUS.medium,
    padding: SPACING.medium,
    fontSize: FONT_SIZES.medium,
    color: theme.colors.text,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  textArea: {
    height: 100,
    textAlignVertical: 'top',
  },
  iconGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: SPACING.small,
  },
  iconOption: {
    width: 56,
    height: 56,
    borderRadius: BORDER_RADIUS.medium,
    backgroundColor: theme.colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACING.small,
    marginBottom: SPACING.small,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  iconOptionSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.background,
  },
  colorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: SPACING.small,
  },
  colorOption: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACING.small,
    marginBottom: SPACING.small,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  colorOptionSelected: {
    borderColor: theme.colors.text,
  },
  previewCard: {
    backgroundColor: theme.colors.card,
    borderRadius: BORDER_RADIUS.large,
    padding: SPACING.medium,
    marginBottom: SPACING.medium,
    borderWidth: 1,
    borderColor: theme.colors.border,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  previewLabel: {
    fontSize: FONT_SIZES.medium,
    fontWeight: 'bold',
    color: theme.colors.text,
    marginBottom: SPACING.medium,
  },
  previewContent: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  previewIcon: {
    marginRight: SPACING.medium,
  },
  previewText: {
    flex: 1,
  },
  previewName: {
    fontSize: FONT_SIZES.large,
    fontWeight: 'bold',
    color: theme.colors.text,
    marginBottom: SPACING.extraSmall,
  },
  previewDescription: {
    fontSize: FONT_SIZES.medium,
    color: theme.colors.textSecondary,
    lineHeight: 20,
  },
  saveButton: {
    marginBottom: SPACING.large,
  },
});

export default KnowledgeBaseEditScreen;
