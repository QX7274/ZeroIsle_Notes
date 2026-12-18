import React, { useState, useEffect } from 'react';
import {
  View,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  Alert,
  TextInput,
  Animated,
  Dimensions,
} from 'react-native';
import realmService from '../../services/database/realmService';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { Text } from '../common/Typography';
import { motionDuration } from '../../utils/motion';

// 存储键
const STORAGE_KEYS = {
  CHAT_HISTORY: 'ai_chat_history',
};

const ChatHistorySidebar = ({
  visible,
  onClose,
  onSelectSession,
  colors,
  currentSessionId,
  interactionDisabled = false,
}) => {
  const [chatSessions, setChatSessions] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [editingSessionId, setEditingSessionId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');
  const slideAnim = useState(new Animated.Value(visible ? 0 : -300))[0];
  const screenWidth = Dimensions.get('window').width;
  const sidebarWidth = Math.min(300, screenWidth * 0.8);

  // 当visible属性变化时，执行动画
  useEffect(() => {
    Animated.timing(slideAnim, {
      toValue: visible ? 0 : -sidebarWidth,
      duration: motionDuration(300),
      useNativeDriver: true,
    }).start();
  }, [visible, slideAnim, sidebarWidth]);

  // 加载聊天历史
  useEffect(() => {
    if (visible) {
      loadChatHistory();
    }
  }, [visible]);

  // 加载聊天历史
  const loadChatHistory = async () => {
    try {
      setIsLoading(true);
      const realm = await realmService.getRealm();
      const item = realm.objects('StorageItem').filtered(`key = "${STORAGE_KEYS.CHAT_HISTORY}"`);
      const historyJson = item.length > 0 ? item[0].value : null;
      if (historyJson) {
        const history = JSON.parse(historyJson);
        // 将历史记录转换为会话列表
        const sessions = Object.keys(history).map(key => {
          // 确保history[key]是一个数组
          if (!history[key] || !Array.isArray(history[key])) {
            return {
              id: key,
        title: `对话 ${new Date(parseInt(key, 10)).toLocaleString()}`,
              customTitle: history[key]?.customTitle,
        date: new Date(parseInt(key, 10)),
              messageCount: 0,
              lastMessage: '无消息',
            };
          }

          // 使用第一条用户消息作为标题
          const firstUserMessage = history[key].find(msg => msg.sender === 'user');
          const title = firstUserMessage ?
            (firstUserMessage.text.length > 30 ?
              firstUserMessage.text.substring(0, 30) + '...' :
              firstUserMessage.text) :
          `对话 ${new Date(parseInt(key, 10)).toLocaleString()}`;

          return {
            id: key,
            title: title,
            customTitle: history[key].customTitle,
        date: new Date(parseInt(key, 10)),
            messageCount: history[key].length,
            lastMessage: history[key][history[key].length - 1]?.text || '无消息',
          };
        });

        // 按日期排序，最新的在前面
        sessions.sort((a, b) => b.date - a.date);

        // 过滤掉1970年的测试数据
        const filteredSessions = sessions.filter(session =>
          session.date.getFullYear() > 1971
        );

        setChatSessions(filteredSessions);
      }
    } catch (error) {
      console.error('加载聊天历史失败:', error);
      Alert.alert('错误', '加载聊天历史失败');
    } finally {
      setIsLoading(false);
    }
  };

  // 创建新会话
  const handleCreateNewSession = () => {
    if (interactionDisabled) {return;}
    const newSessionId = Date.now().toString();
    onSelectSession(newSessionId);
    onClose();
  };

  // 选择会话
  const handleSelectSession = (sessionId) => {
    if (interactionDisabled) {return;}
    onSelectSession(sessionId);
    onClose();
  };

  const handleCloseSidebar = () => {
    if (interactionDisabled) {return;}
    onClose();
  };

  // 删除会话
  const handleDeleteSession = async (sessionId) => {
    if (interactionDisabled) {return;}
    try {
      const realm = await realmService.getRealm();
      const item = realm.objects('StorageItem').filtered(`key = "${STORAGE_KEYS.CHAT_HISTORY}"`);
      const historyJson = item.length > 0 ? item[0].value : null;
      if (historyJson) {
        const history = JSON.parse(historyJson);
        // 删除指定会话
        delete history[sessionId];
        // 保存更新后的历史记录
        const realm = await realmService.getRealm();
        realm.write(() => {
          const existingItem = realm.objects('StorageItem').filtered(`key = "${STORAGE_KEYS.CHAT_HISTORY}"`);
          if (existingItem.length > 0) {
            existingItem[0].value = JSON.stringify(history);
            existingItem[0].updated_at = new Date();
          } else {
            realm.create('StorageItem', {
              key: STORAGE_KEYS.CHAT_HISTORY,
              value: JSON.stringify(history),
              createdAt: new Date(),
              updated_at: new Date(),
            });
          }
        });
        // 更新状态
        setChatSessions(chatSessions.filter(session => session.id !== sessionId));

        // 如果删除的是当前会话，创建一个新会话
        if (sessionId === currentSessionId) {
          handleCreateNewSession();
        }
      }
    } catch (error) {
      console.error('删除会话失败:', error);
      Alert.alert('错误', '删除会话失败');
    }
  };

  // 确认删除会话
  const confirmDeleteSession = (session) => {
    Alert.alert(
      '确认删除',
      `确定要删除会话 "${session.customTitle || session.title}" 吗？`,
      [
        {
          text: '取消',
          style: 'cancel',
        },
        {
          text: '删除',
          onPress: () => handleDeleteSession(session.id),
          style: 'destructive',
        },
      ]
    );
  };

  // 开始编辑会话标题
  const startEditingTitle = (session) => {
    if (interactionDisabled) {return;}
    setEditingSessionId(session.id);
    setEditingTitle(session.customTitle || session.title);
  };

  // 保存会话标题
  const saveSessionTitle = async () => {
    if (interactionDisabled) {return;}
    if (!editingSessionId) {return;}

    try {
      const realm = await realmService.getRealm();
      const item = realm.objects('StorageItem').filtered(`key = "${STORAGE_KEYS.CHAT_HISTORY}"`);
      const historyJson = item.length > 0 ? item[0].value : null;
      if (historyJson) {
        const history = JSON.parse(historyJson);
        if (history[editingSessionId]) {
          // 添加自定义标题
          history[editingSessionId].customTitle = editingTitle;
          // 保存更新后的历史记录
          const realm = await realmService.getRealm();
        realm.write(() => {
          const existingItem = realm.objects('StorageItem').filtered(`key = "${STORAGE_KEYS.CHAT_HISTORY}"`);
          if (existingItem.length > 0) {
            existingItem[0].value = JSON.stringify(history);
            existingItem[0].updated_at = new Date();
          } else {
            realm.create('StorageItem', {
              key: STORAGE_KEYS.CHAT_HISTORY,
              value: JSON.stringify(history),
              createdAt: new Date(),
              updated_at: new Date(),
            });
          }
        });

          // 更新状态
          setChatSessions(chatSessions.map(session =>
            session.id === editingSessionId
              ? {...session, customTitle: editingTitle}
              : session
          ));
        }
      }
    } catch (error) {
      console.error('保存会话标题失败:', error);
      Alert.alert('错误', '保存会话标题失败');
    } finally {
      setEditingSessionId(null);
    }
  };

  // 渲染会话项
  const renderSessionItem = ({ item }) => {
    const isEditing = item.id === editingSessionId;
    const isActive = item.id === currentSessionId;

    return (
      <View style={[
        styles.sessionItem,
        {
          backgroundColor: isActive ? `${colors.primary}15` : 'transparent',
          borderLeftWidth: isActive ? 3 : 0,
          borderLeftColor: colors.primary,
        },
      ]}>
        {isEditing ? (
          <View style={styles.editTitleContainer}>
            <TextInput
              style={[styles.editTitleInput, { color: colors.text, borderColor: colors.border }]}
              value={editingTitle}
              onChangeText={setEditingTitle}
              autoFocus
              onBlur={saveSessionTitle}
              onSubmitEditing={saveSessionTitle}
            />
            <TouchableOpacity
              onPress={saveSessionTitle}
              style={styles.saveButton}
              disabled={interactionDisabled}
              accessibilityRole="button"
              accessibilityLabel="保存会话标题"
              accessibilityState={{ disabled: interactionDisabled }}
            >
              <Icon name="check" size={20} color={colors.primary} />
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            style={[styles.sessionContent, interactionDisabled ? { opacity: 0.6 } : null]}
            onPress={() => handleSelectSession(item.id)}
            disabled={interactionDisabled}
          >
            <View style={styles.sessionInfo}>
              <Text
                variant="body"
                size="medium"
                bold={isActive}
                style={{
                  color: isActive ? colors.primary : colors.text,
                  marginBottom: 4,
                }}
              >
                {item.customTitle || item.title}
              </Text>
              <Text
                variant="caption"
                size="tiny"
                style={{ color: colors.textSecondary }}
              >
                    {new Date(parseInt(item.id, 10)).toLocaleDateString()} · {item.messageCount}条消息
              </Text>
            </View>
            <View style={styles.sessionActions}>
              <TouchableOpacity
                style={styles.actionButton}
                onPress={() => startEditingTitle(item)}
                disabled={interactionDisabled}
                accessibilityRole="button"
                accessibilityLabel="编辑会话标题"
                accessibilityState={{ disabled: interactionDisabled }}
              >
                <Icon name="edit" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.actionButton}
                onPress={() => confirmDeleteSession(item)}
                disabled={interactionDisabled}
                accessibilityRole="button"
                accessibilityLabel="删除会话"
                accessibilityState={{ disabled: interactionDisabled }}
              >
                <Icon name="delete" size={18} color={colors.error} />
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  return (
    <Animated.View
      style={[
        styles.container,
        {
          backgroundColor: colors.card,
          borderRightColor: colors.border,
          width: sidebarWidth,
          transform: [{ translateX: slideAnim }],
        },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.headerTitleContainer}>
          <Text
            variant="heading"
            level="h4"
            style={styles.headerTitle}
          >
            聊天历史
          </Text>
        </View>
        <TouchableOpacity
          style={styles.closeButton}
          onPress={handleCloseSidebar}
          disabled={interactionDisabled}
          accessibilityRole="button"
          accessibilityLabel="关闭聊天历史"
          accessibilityState={{ disabled: interactionDisabled }}
        >
          <Icon name="close" size={24} color={colors.text} />
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[
          styles.newChatButton,
          {
            backgroundColor: colors.card,
            borderWidth: 1,
            borderColor: colors.primary,
            borderRadius: 24,
            elevation: 3,
            shadowColor: colors.primary,
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.2,
            shadowRadius: 3,
          },
        ]}
        onPress={handleCreateNewSession}
        disabled={interactionDisabled}
      >
        <View style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
          <Icon name="add" size={24} color={colors.primary} />
          <Text
            variant="body"
            size="medium"
            style={[styles.newChatButtonText, { color: colors.primary, fontWeight: '700' }]}
          >
            新对话
          </Text>
        </View>
      </TouchableOpacity>

      {chatSessions.length === 0 && !isLoading ? (
        <View style={styles.emptyContainer}>
          <Icon name="history" size={48} color={`${colors.textSecondary}50`} />
          <Text
            variant="body"
            size="medium"
            color="textSecondary"
            center
            style={{ marginTop: 16 }}
          >
            暂无聊天历史
          </Text>
        </View>
      ) : (
        <FlatList
          data={chatSessions}
          renderItem={renderSessionItem}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.sessionsList}
        />
      )}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: 1000,
    borderRightWidth: 1,
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 2, height: 0 },
    shadowOpacity: 0.2,
    shadowRadius: 5,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0,0,0,0.1)',
  },
  headerTitleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  closeButton: {
    padding: 4,
  },
  newChatButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    margin: 16,
    padding: 14,
    borderRadius: 8,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
  },
  newChatButtonText: {
    fontWeight: '700',
    marginLeft: 8,
    fontSize: 16,
  },
  sessionsList: {
    paddingHorizontal: 8,
    paddingBottom: 20,
  },
  sessionItem: {
    borderRadius: 8,
    marginVertical: 4,
    marginHorizontal: 8,
    overflow: 'hidden',
  },
  sessionContent: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
  },
  sessionInfo: {
    flex: 1,
    paddingRight: 8,
  },
  sessionActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    padding: 6,
    marginLeft: 4,
  },
  editTitleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
  },
  editTitleInput: {
    flex: 1,
    padding: 8,
    borderWidth: 1,
    borderRadius: 4,
    fontSize: 14,
  },
  saveButton: {
    padding: 8,
    marginLeft: 8,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
});

export default ChatHistorySidebar;
