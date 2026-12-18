import { modalAnimationType } from '../../utils/motion';
import React from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTheme } from '../../context/ThemeContext';
import { CANVAS_TEMPLATES } from '../../services/canvas/canvasTemplates';

/**
 * 无限画布内容模板选择（NA-CANVAS-09）。
 *
 * 选择后由画布页按当前视口中心逐个添加文本元素，不替换已有内容。
 */
const CanvasTemplateModal = ({ visible, onClose, onSelect }) => {
  const { colors } = useTheme();

  const handleSelect = template => {
    if (typeof onSelect === 'function') {
      onSelect(template);
    }
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('slide')}
      onRequestClose={onClose}
      testID="canvasTemplateModal.root"
    >
      <View style={styles.overlay}>
        <View
          style={[styles.container, { backgroundColor: colors.surface || '#FFFFFF' }]}
          testID="canvasTemplateModal"
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.text }]}>插入内容模板</Text>
            <TouchableOpacity
              style={styles.closeButton}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭模板选择"
              testID="action.canvasTemplate.cancel"
            >
              <Text style={[styles.closeButtonText, { color: colors.textSecondary }]}>
                ×
              </Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            模板只添加文本元素，不会清空已有笔迹；添加后可逐条撤销。
          </Text>

          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {CANVAS_TEMPLATES.map(template => (
              <TouchableOpacity
                key={template.id}
                style={[
                  styles.item,
                  {
                    backgroundColor: colors.background || colors.surface,
                    borderColor: colors.border,
                  },
                ]}
                onPress={() => handleSelect(template)}
                accessibilityRole="button"
                accessibilityLabel={`插入模板：${template.name}`}
                testID={`action.canvasTemplate.${template.id}`}
              >
                <View style={styles.itemText}>
                  <Text style={[styles.itemName, { color: colors.text }]}>
                    {template.name}
                  </Text>
                  <Text
                    style={[styles.itemDescription, { color: colors.textSecondary }]}
                  >
                    {template.description}
                  </Text>
                </View>
                <Text style={[styles.itemCount, { color: colors.primary }]}>
                  {template.elements.length} 项
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  container: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '80%',
    borderRadius: 16,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 8,
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
  },
  closeButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonText: {
    fontSize: 28,
    lineHeight: 30,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 20,
    paddingBottom: 10,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 18,
  },
  item: {
    minHeight: 64,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  itemText: {
    flex: 1,
    paddingRight: 12,
  },
  itemName: {
    fontSize: 16,
    fontWeight: '600',
  },
  itemDescription: {
    fontSize: 13,
    marginTop: 2,
  },
  itemCount: {
    fontSize: 13,
    fontWeight: '600',
  },
});

export default CanvasTemplateModal;
