import React from 'react';
import { TouchableOpacity, StyleSheet } from 'react-native';
import Ionicons from 'react-native-vector-icons/Ionicons';

const BackButton = ({
  onPress,
  color = '#007AFF',
  background = 'transparent',
  size = 28,
  style,
  testID = 'action.viewer.back',
}) => {
  return (
    <TouchableOpacity
      style={[styles.backButton, { backgroundColor: background }, style]}
      onPress={onPress}
      activeOpacity={0.7}
      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
      accessibilityRole="button"
      accessibilityLabel="返回"
      testID={testID}
    >
      <Ionicons name="arrow-back" size={size} color={color} />
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  backButton: {
    marginTop: 1,
    padding: 8,
    marginRight: 10,
    // NA-UX-04：44dp 最小触控目标，命中区由 hitSlop 再兜底。
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
});

export default BackButton;

