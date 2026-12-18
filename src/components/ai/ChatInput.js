/**
 * 聊天输入组件
 */
import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  Keyboard,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { useTheme } from '../../context/ThemeContext';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { Text } from 'react-native';

/**
 * 聊天输入组件
 * @param {Function} onSend - 发送回调
 * @param {boolean} isLoading - 是否正在加载
 * @param {boolean} voiceEnabled - 是否启用语音
 * @param {Function} onStartVoice - 开始语音输入回调
 * @param {Function} onStopVoice - 停止语音输入回调
 * @param {boolean} isRecording - 是否正在录音
 * @param {Function} onCancel - 取消回调
 * @param {string} value - 受控输入值（语音识别结果由屏幕写入）
 * @param {Function} onChangeText - 受控输入变更回调
 */
const ChatInput = ({
  onSend,
  isLoading = false,
  voiceEnabled = true,
  onStartVoice,
  onStopVoice,
  isRecording = false,
  onCancel,
  value,
  onChangeText,
}) => {
  const { theme } = useTheme();
  const { colors, dimensions } = theme;

  // 本地状态
  const [internalMessage, setInternalMessage] = useState('');
  const [isKeyboardVisible, setKeyboardVisible] = useState(false);
  // 受控模式：语音识别/翻译等外部结果可以直接写入输入框（AUD-B-005）。
  const isControlled = value !== undefined;
  const message = isControlled ? value || '' : internalMessage;
  const setMessage = next => {
    if (isControlled) {
      onChangeText && onChangeText(next);
    } else {
      setInternalMessage(next);
    }
  };

  // 输入框引用
  const inputRef = useRef(null);

  // 监听键盘显示/隐藏
  useEffect(() => {
    const keyboardDidShowListener = Keyboard.addListener(
      'keyboardDidShow',
      () => {
        setKeyboardVisible(true);
      }
    );
    const keyboardDidHideListener = Keyboard.addListener(
      'keyboardDidHide',
      () => {
        setKeyboardVisible(false);
      }
    );

    return () => {
      keyboardDidShowListener.remove();
      keyboardDidHideListener.remove();
    };
  }, []);

  // 发送消息
  const handleSend = () => {
    if (message.trim() === '') {return;}

    onSend && onSend(message.trim());
    setMessage('');
  };

  // 处理语音按钮
  const handleVoiceButton = () => {
    if (isRecording) {
      onStopVoice && onStopVoice();
    } else {
      onStartVoice && onStartVoice();
    }
  };

  // 处理取消
  const handleCancel = () => {
    onCancel && onCancel();
  };

  // 渲染取消按钮
  const renderCancelButton = () => {
    if (isLoading) {
      return (
        <TouchableOpacity
          style={[
            styles.actionButton,
            { backgroundColor: colors.error },
          ]}
          onPress={handleCancel}
        >
          <Icon name="close" size={20} color={colors.card} />
          <Text
            variant="body"
            size="small"
            color="card"
            style={styles.buttonText}
          >
            取消
          </Text>
        </TouchableOpacity>
      );
    }
    return null;
  };

  // 渲染语音按钮
  const renderVoiceButton = () => {
    if (isLoading || !voiceEnabled) {return null;}

    return (
        <TouchableOpacity
          style={[
            styles.actionButton,
            {
              backgroundColor: isRecording ? colors.error : colors.primary,
            borderRadius: 25,
            width: 50,
            height: 50,
            elevation: 4,
            shadowColor: isRecording ? colors.error : colors.primary,
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.3,
            shadowRadius: 3,
          },
          ]}
          onPress={handleVoiceButton}
          activeOpacity={0.7}
          testID="action.ai.voice"
        >
        {isRecording ? (
          <View style={styles.recordingIndicatorContainer}>
            <Icon
              name="mic"
              size={24}
              color={colors.card}
            />
            <Text
              variant="body"
              size="small"
              color="card"
              style={styles.buttonText}
            >
              录音中
            </Text>
            <View style={[styles.recordingPulse, { borderColor: colors.card }]} />
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Icon
              name="mic"
              size={24}
              color={colors.card}
            />
            <Text
              variant="body"
              size="small"
              color="card"
              style={styles.buttonText}
            >
              语音
            </Text>
          </View>
        )}
      </TouchableOpacity>
    );
  };

  // 渲染发送按钮
  const renderSendButton = () => {
    const isDisabled = isLoading || message.trim() === '';

    return (
        <TouchableOpacity
          style={[
            styles.actionButton,
            {
              backgroundColor: isDisabled ? colors.primary + '80' : colors.primary,
            borderRadius: 25,
            width: 50,
            height: 50,
            elevation: 4,
            shadowColor: colors.primary,
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.3,
            shadowRadius: 3,
          },
          ]}
          onPress={handleSend}
          disabled={isDisabled}
          activeOpacity={0.7}
          testID="action.ai.send"
        >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Icon name="send" size={24} color={colors.card} />
          <Text
            variant="body"
            size="small"
            color="card"
            style={styles.buttonText}
          >
            发送
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[
      styles.container,
      { backgroundColor: colors.card },
    ]}>
      <View style={[
        styles.inputContainer,
        { backgroundColor: colors.background },
      ]}>
        <TextInput
          ref={inputRef}
          style={[
            styles.input,
            { color: colors.text },
          ]}
          testID="input.ai.message"
          value={message}
          onChangeText={setMessage}
          placeholder="输入消息..."
          placeholderTextColor={colors.textHint}
          multiline
          maxLength={2000}
          editable={!isLoading && !isRecording}
        />

        {isRecording && (
          <ActivityIndicator
            style={styles.recordingIndicator}
            color={colors.error}
            size="small"
          />
        )}
      </View>

      <View style={styles.actionsContainer}>
        {renderCancelButton()}
        {renderVoiceButton()}
        {renderSendButton()}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(0,0,0,0.1)',
  },
  inputContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 24,
    paddingHorizontal: 16,
    paddingVertical: Platform.OS === 'ios' ? 10 : 2,
    marginRight: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.05)',
  },
  input: {
    flex: 1,
    fontSize: 16,
    maxHeight: 120,
    paddingTop: Platform.OS === 'ios' ? 0 : 8,
    paddingBottom: Platform.OS === 'ios' ? 0 : 8,
    lineHeight: 20,
  },
  actionsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    flexDirection: 'row',
    height: 46,
    borderRadius: 23,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginLeft: 8,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    minWidth: 90,
  },
  buttonText: {
    marginLeft: 6,
    fontWeight: '500',
  },
  recordingIndicator: {
    marginLeft: 10,
  },
  // 新增样式
  recordingIndicatorContainer: {
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  recordingPulse: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    opacity: 0.5,
    transform: [{ scale: 1.2 }],
    // 添加动画效果
    animationName: 'pulse',
    animationDuration: '1.5s',
    animationIterationCount: 'infinite',
  },
});

export default ChatInput;
