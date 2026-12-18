/**
 * 笔记标题重命名弹窗（NA-PAGED-07 / NA-CANVAS-05）。
 *
 * 分页笔记与无限画布此前标题只来自路由参数，进入后无法重命名。
 * 表单只在提交时把 trim 后的非空标题交给调用方，空标题不可提交。
 */

import React, { useEffect, useState } from 'react';
import {
  Modal,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  StyleSheet,
} from 'react-native';
import ModalKeyboardAvoider from '../common/ModalKeyboardAvoider';
import { useTheme } from '../../context/ThemeContext';
import { modalAnimationType } from '../../utils/motion';

const MAX_TITLE_LENGTH = 80;

const NoteTitleEditorModal = ({
  visible,
  initialTitle = '',
  onClose,
  onSubmit,
  testID = 'noteTitleEditor',
  title = '重命名笔记',
  placeholder = '输入笔记标题',
  inputLabel = '笔记标题',
}) => {
  const themeContext = useTheme();
  // 兼容两种主题上下文形状：生产 ThemeContext 提供 colors，部分旧测试桩只给
  // theme.colors。弹窗在编辑器里始终挂载，缺字段不能让整页渲染崩溃。
  const themeColors =
    themeContext.colors || (themeContext.theme && themeContext.theme.colors) || {};
  const colors = {
    surface: themeColors.surface || themeColors.card || '#FFFFFF',
    text: themeColors.text || '#111111',
    border: themeColors.border || '#DDDDDD',
    background: themeColors.background || '#FFFFFF',
    textSecondary: themeColors.textSecondary || '#666666',
    primary: themeColors.primary || '#2563EB',
    onPrimary: themeColors.onPrimary || '#FFFFFF',
  };
  const [draft, setDraft] = useState(initialTitle);

  // 每次打开都以当前标题为起点，避免上次取消留下的草稿串到另一条笔记。
  useEffect(() => {
    if (visible) {
      setDraft(initialTitle || '');
    }
  }, [visible, initialTitle]);

  const trimmed = draft.trim();

  const handleSubmit = () => {
    if (!trimmed) {
      return;
    }
    onSubmit?.(trimmed);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('fade')}
      onRequestClose={onClose}
    >
      <ModalKeyboardAvoider
        style={styles.overlay}
        testID={`overlay.${testID}`}
      >
        <View
          style={[styles.panel, { backgroundColor: colors.surface }]}
          testID={`modal.${testID}`}
        >
          <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
          <TextInput
            style={[
              styles.input,
              {
                color: colors.text,
                borderColor: colors.border,
                backgroundColor: colors.background,
              },
            ]}
            value={draft}
            onChangeText={setDraft}
            maxLength={MAX_TITLE_LENGTH}
            placeholder={placeholder}
            placeholderTextColor={colors.textSecondary}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={handleSubmit}
            testID={`input.${testID}`}
            accessibilityLabel={inputLabel}
          />
          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.button, { borderColor: colors.border }]}
              onPress={onClose}
              accessibilityRole="button"
              testID={`action.${testID}.cancel`}
            >
              <Text style={[styles.buttonText, { color: colors.text }]}>
                取消
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.button,
                styles.primary,
                { backgroundColor: colors.primary, borderColor: colors.primary },
                !trimmed && styles.disabled,
              ]}
              onPress={handleSubmit}
              disabled={!trimmed}
              accessibilityRole="button"
              accessibilityState={{ disabled: !trimmed }}
              testID={`action.${testID}.save`}
            >
              <Text style={[styles.buttonText, { color: colors.onPrimary }]}>
                保存
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ModalKeyboardAvoider>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 24,
  },
  panel: {
    width: '100%',
    maxWidth: 480,
    borderRadius: 16,
    padding: 20,
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 12,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 16,
    marginBottom: 16,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  button: {
    minHeight: 44,
    minWidth: 88,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
    paddingHorizontal: 16,
  },
  primary: {
    borderWidth: 1,
  },
  disabled: {
    opacity: 0.5,
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '600',
  },
});

export default NoteTitleEditorModal;
