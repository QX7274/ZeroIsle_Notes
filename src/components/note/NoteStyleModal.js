import { modalAnimationType } from '../../utils/motion';
import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  StyleSheet,
  ScrollView,
  TextInput,
  useWindowDimensions,
} from 'react-native';
import { useTheme } from '../../context/ThemeContext';
import Svg, { Rect, Line, Circle } from 'react-native-svg';
import ModalKeyboardAvoider from '../common/ModalKeyboardAvoider';
import {
  MAX_FONT_SIZE_MULTIPLIER,
  resolveResponsiveModalWidth,
} from '../../utils/responsiveLayout';

// 导出笔记样式配置供其他组件使用
export const noteStyles = [
  {
    id: 'blank',
    name: '空白笔记',
    description: '纯白色背景，适合自由书写和绘画',
    backgroundColor: '#FFFFFF',
    pattern: null,
  },
  {
    id: 'lined',
    name: '横线笔记',
    description: '横线背景，适合文字书写和笔记',
    backgroundColor: '#FFFFFF',
    pattern: 'lines',
  },
  {
    id: 'grid',
    name: '方格笔记',
    description: '网格背景，适合绘制图表和几何图形',
    backgroundColor: '#FFFFFF',
    pattern: 'grid',
  },
  {
    id: 'dotted',
    name: '点阵笔记',
    description: '点阵背景，适合手写和创意绘画',
    backgroundColor: '#FFFFFF',
    pattern: 'dots',
  },
  {
    id: 'yellow_lined',
    name: '淡黄横线',
    description: '温暖的淡黄色横线背景，护眼舒适',
    backgroundColor: '#FFF8DC',
    pattern: 'lines',
  },
  {
    id: 'cornell',
    name: '康奈尔笔记',
    description: '康奈尔笔记格式，适合学习和整理',
    backgroundColor: '#FFFFFF',
    pattern: 'cornell',
  },
];

/**
 * 笔记样式选择模态框
 * 类似CanvasStyleModal的样式，用于选择笔记纸张样式
 */
const NoteStyleModal = ({ visible, onClose, onSelect }) => {
  const { colors } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const [selectedStyle, setSelectedStyle] = useState('blank');
  const [noteName, setNoteName] = useState('');

  // NA-UX-10：窄屏保持比例，平板放宽到 560，避免居中弹窗在横屏上过窄。
  const modalWidth = resolveResponsiveModalWidth(windowWidth);
  const surfaceColor = colors.surface || colors.card || colors.background;
  const secondaryTextColor = colors.textSecondary || colors.textLight || colors.text;
  const onPrimaryColor = colors.onPrimary || '#FFFFFF';

  // 渲染样式预览
  const renderStylePreview = (style) => {
    const previewSize = 60;

    return (
      <View style={[styles.previewContainer, { backgroundColor: style.backgroundColor }]}>
        <Svg width={previewSize} height={previewSize}>
          <Rect
            width={previewSize}
            height={previewSize}
            fill={style.backgroundColor}
            stroke="#E0E0E0"
            strokeWidth={1}
          />

          {style.pattern === 'grid' && (
            <>
              {/* 垂直线 */}
              {[15, 30, 45].map(x => (
                <Line
                  key={`v${x}`}
                  x1={x}
                  y1={0}
                  x2={x}
                  y2={previewSize}
                  stroke="#E0E0E0"
                  strokeWidth={0.5}
                />
              ))}
              {/* 水平线 */}
              {[15, 30, 45].map(y => (
                <Line
                  key={`h${y}`}
                  x1={0}
                  y1={y}
                  x2={previewSize}
                  y2={y}
                  stroke="#E0E0E0"
                  strokeWidth={0.5}
                />
              ))}
            </>
          )}

          {style.pattern === 'lines' && (
            <>
              {/* 水平线 */}
              {[15, 30, 45].map(y => (
                <Line
                  key={`line${y}`}
                  x1={0}
                  y1={y}
                  x2={previewSize}
                  y2={y}
                  stroke="#E0E0E0"
                  strokeWidth={0.5}
                />
              ))}
            </>
          )}

          {style.pattern === 'dots' && (
            <>
              {/* 点阵 */}
              {[10, 20, 30, 40, 50].map(x =>
                [10, 20, 30, 40, 50].map(y => (
                  <Circle
                    key={`dot${x}${y}`}
                    cx={x}
                    cy={y}
                    r={0.5}
                    fill="#E0E0E0"
                  />
                ))
              )}
            </>
          )}

          {style.pattern === 'cornell' && (
            <>
              {/* 康奈尔笔记格式 */}
              <Line x1={15} y1={0} x2={15} y2={previewSize} stroke="#E0E0E0" strokeWidth={0.5} />
              <Line x1={0} y1={45} x2={previewSize} y2={45} stroke="#E0E0E0" strokeWidth={0.5} />
              {[15, 30].map(y => (
                <Line
                  key={`cornell${y}`}
                  x1={15}
                  y1={y}
                  x2={previewSize}
                  y2={y}
                  stroke="#E0E0E0"
                  strokeWidth={0.3}
                />
              ))}
            </>
          )}
        </Svg>
      </View>
    );
  };

  const handleConfirm = () => {
    const finalName = noteName.trim() || `${noteStyles.find(s => s.id === selectedStyle)?.name} ${new Date().toLocaleString()}`;
    onSelect(selectedStyle, finalName);
    onClose();
    setNoteName('');
  };

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType={modalAnimationType('slide')}
      onRequestClose={onClose}
    >
      <ModalKeyboardAvoider style={styles.overlay} testID="overlay.noteStyle">
        <View
          style={[styles.container, { width: modalWidth, backgroundColor: surfaceColor }]}
          testID="modal.noteStyle"
        >
          <View style={styles.header}>
            <Text
              style={[styles.title, { color: colors.text }]}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            >
              选择笔记样式
            </Text>
            <TouchableOpacity
              style={styles.closeButton}
              onPress={onClose}
              testID="action.noteStyle.close"
            >
              <Text
                style={[styles.closeButtonText, { color: secondaryTextColor }]}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
              >
                ×
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <Text
              style={[styles.subtitle, { color: secondaryTextColor }]}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            >
              选择适合您需求的笔记背景样式
            </Text>

            <View style={styles.stylesGrid}>
              {noteStyles.map((style) => (
                <TouchableOpacity
                  key={style.id}
                  style={[
                    styles.styleItem,
                    {
                      backgroundColor: colors.background,
                      borderColor: selectedStyle === style.id ? colors.primary : colors.border,
                      borderWidth: selectedStyle === style.id ? 2 : 1,
                    },
                  ]}
                  onPress={() => setSelectedStyle(style.id)}
                  testID={`option.noteStyle.${style.id}`}
                >
                  {renderStylePreview(style)}

                  <View style={styles.styleInfo}>
                    <Text
                      style={[styles.styleName, { color: colors.text }]}
                      maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                    >
                      {style.name}
                    </Text>
                    <Text
                      style={[styles.styleDescription, { color: secondaryTextColor }]}
                      maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                    >
                      {style.description}
                    </Text>
                  </View>

                  {selectedStyle === style.id && (
                    <View style={[styles.selectedIndicator, { backgroundColor: colors.primary }]}>
                      <Text
                        style={[styles.selectedText, { color: onPrimaryColor }]}
                        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                      >
                        ✓
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <TextInput
              style={[
                styles.nameInput,
                {
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                  color: colors.text,
                },
              ]}
              placeholder="输入名称（默认日期）"
              placeholderTextColor={secondaryTextColor}
              value={noteName}
              onChangeText={setNoteName}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
              testID="input.noteStyle.name"
            />


            <TouchableOpacity
              style={[styles.button, styles.confirmButton, { backgroundColor: colors.primary }]}
              onPress={handleConfirm}
              testID="action.noteStyle.create"
            >
              <Text
                style={[styles.buttonText, { color: onPrimaryColor }]}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
              >
                创建笔记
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
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  container: {
    maxHeight: '80%',
    borderRadius: 16,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    paddingBottom: 10,
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
  },
  closeButton: {
    width: 30,
    height: 30,
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeButtonText: {
    fontSize: 18,
    fontWeight: '500',
  },
  content: {
    paddingHorizontal: 20,
  },
  subtitle: {
    fontSize: 14,
    marginBottom: 20,
    textAlign: 'center',
  },
  stylesGrid: {
    gap: 12,
  },
  styleItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 12,
    position: 'relative',
  },
  previewContainer: {
    width: 60,
    height: 60,
    borderRadius: 8,
    marginRight: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E0E0E0',
  },
  styleInfo: {
    flex: 1,
  },
  styleName: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 4,
  },
  styleDescription: {
    fontSize: 14,
    lineHeight: 20,
  },
  selectedIndicator: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  selectedText: {
    fontSize: 12,
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    padding: 20,
    gap: 12,
    alignItems: 'center',
  },
  nameInput: {
    flex: 2,
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 16,
  },
  button: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  confirmButton: {
    // backgroundColor will be set dynamically
  },
  buttonText: {
    fontSize: 16,
    fontWeight: '600',
  },
});

export default NoteStyleModal;
