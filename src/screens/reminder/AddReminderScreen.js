import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  TextInput,
  Platform,
  ToastAndroid,
  KeyboardAvoidingView,
  Keyboard,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useDispatch } from 'react-redux';
import SafeDateTimePicker from '../../components/common/SafeDateTimePicker';
import { format } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import Icon from 'react-native-vector-icons/MaterialIcons';
import reminderApi from '../../services/api/reminderApi';
import { isNetworkConnected } from '../../services/network/networkService';
import reminderNotificationService from '../../services/reminder/reminderNotificationService';
import { addLocalReminder, refreshUnsyncedCount } from '../../redux/slices/reminderSlice';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import { DEV_MODE_CONFIG } from '../../config';
import { shouldFallbackToLocalReminder } from './reminderCreatePolicy';
import {
  REMINDER_SCREEN_LAYOUT,
  REMINDER_CONTENT_LAYOUT,
  REMINDER_SCROLL_LAYOUT,
  REMINDER_ACTION_BAR_LAYOUT,
} from './reminderLayout';

const AddReminderScreen = ({ route, navigation }) => {
  const { date, category, noteId, noteTitle, noteDescription } = route.params || {};
  const linkedNoteId = noteId ? String(noteId) : null;
  const themeContext = useTheme();
  const theme = themeContext.theme;
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  /**
   * 底部操作栏的下内边距 = 安全区底部（手势条/三键导航）与 16 的较大值。
   *
   * 只在这里应用一次底部安全区：外层 SafeAreaView 改为 edges=[top,left,right]，
   * 保证「取消/创建」这一行永远在系统导航栏之上（见 RISK-UI-REMINDER-001）。
   */
  const actionBarBottomPadding = Math.max(16, Number(insets?.bottom) || 0);

  const [saving, setSaving] = useState(false);
  const [inlineHint, setInlineHint] = useState('');
  const [hintTone, setHintTone] = useState('warning');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [datePickerMode, setDatePickerMode] = useState('date');
  const [showRepeatEndPicker, setShowRepeatEndPicker] = useState(false);
  const createState = saving ? 'busy' : 'ready';
  const [reminder, setReminder] = useState({
    title: noteTitle || '',
    description: noteDescription || '',
    // 默认给未来 1 小时：后端拒绝「不晚于当前时间」的提醒，默认取 now 会让
    // 用户不改时间直接提交时必然 400（从笔记创建提醒也走同一表单）。
    due_date: date ? new Date(date) : new Date(Date.now() + 60 * 60 * 1000),
    priority: 'medium',
    frequency: 'once',
    category: category || 'other',
    color: '#3498db',
    tags: '',
    is_enabled: true,
    is_completed: false,
    repeat_end_date: null,
  });

  // 请求通知权限
  useEffect(() => {
    reminderNotificationService.requestPermissions();
  }, []);

  const notifyNonBlocking = (message, tone = 'warning') => {
    setHintTone(tone);
    setInlineHint(message);
    if (Platform.OS === 'android') {
      ToastAndroid.show(message, ToastAndroid.SHORT);
    }
  };

  const logHandledCreateIssue = useCallback((message, error) => {
    if (__DEV__) {
      console.log(message, error);
    }
  }, []);

  const createOptimisticLocalReminder = useCallback(() => ({
    ...reminderNotificationService.buildOfflineReminderPayload(reminder),
    createdAt: new Date().toISOString(),
  }), [reminder]);

  const navigateToReminderList = useCallback(() => {
    const currentState = navigation.getState?.();
    const currentRouteNames = currentState?.routeNames || [];

    if (currentRouteNames.includes('ReminderList')) {
      navigation.navigate('ReminderList');
      return;
    }

    const parentNavigation = navigation.getParent?.();
    const parentState = parentNavigation?.getState?.();
    const parentRouteNames = parentState?.routeNames || [];

    if (parentRouteNames.includes('Reminder')) {
      parentNavigation.navigate('Reminder', { screen: 'ReminderList' });
      return;
    }

    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }

    if (parentNavigation?.canGoBack?.()) {
      parentNavigation.goBack();
    }
  }, [navigation]);

  // 创建提醒
  const saveReminderLocally = useCallback(async () => {
    setSaving(true);
    setInlineHint('');

    const offlineReminder = await reminderNotificationService.saveOfflineReminder(reminder);
    let localReminder = offlineReminder;

    try {
      const notificationId = await reminderNotificationService.scheduleReminderNotification(offlineReminder);
      if (notificationId) {
        localReminder = { ...offlineReminder, notificationId };
      }
    } catch (notificationError) {
      console.warn('本地提醒已保存，但本地通知调度失败:', notificationError);
      notifyNonBlocking('已保存本地提醒，但通知调度失败', 'warning');
    }

    dispatch(addLocalReminder(localReminder));
    await dispatch(refreshUnsyncedCount());
    if (localReminder === offlineReminder) {
      notifyNonBlocking('已保存为本地提醒，联网后会自动同步', 'success');
    }
    navigateToReminderList();
  }, [dispatch, navigateToReminderList, reminder]);

  const fallbackToOptimisticLocalReminder = useCallback((message) => {
    const optimisticReminder = createOptimisticLocalReminder();
    dispatch(addLocalReminder(optimisticReminder));
    dispatch(refreshUnsyncedCount());
    notifyNonBlocking(message, 'warning');
    navigateToReminderList();
  }, [createOptimisticLocalReminder, dispatch, navigateToReminderList]);

  if (!theme || !theme.colors) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <Text>主题加载失败，请重启应用</Text>
      </View>
    );
  }
  const handleCreate = async () => {
    if (saving) {return;}
    Keyboard.dismiss();

    if (Platform.OS === 'android') {
      await new Promise(resolve => setTimeout(resolve, 120));
    }

    if (!reminder.title.trim()) {
      notifyNonBlocking('请输入提醒标题');
      return;
    }

    const isConnected = await isNetworkConnected();
    if (!isConnected) {
      try {
        await saveReminderLocally();
      } catch (offlineError) {
        logHandledCreateIssue('保存本地提醒失败:', offlineError);
        notifyNonBlocking('保存本地提醒失败，请稍后重试');
      } finally {
        setSaving(false);
      }
      return;
    }

    try {
      setSaving(true);
      setInlineHint('');

      const response = await reminderApi.createReminder(reminder, {
        suppressGlobalErrorUI: true,
      });

      try {
        await reminderNotificationService.scheduleReminderNotification(response.data);
      } catch (notificationError) {
        console.warn('提醒已创建，但本地通知调度失败:', notificationError);
        notifyNonBlocking('提醒已创建，但本地通知未成功安排', 'warning');
        navigateToReminderList();
        return;
      }

      notifyNonBlocking('提醒已创建', 'success');
      navigateToReminderList();
    } catch (error) {
      const isDeveloperDirectEntry = __DEV__
        && Boolean(DEV_MODE_CONFIG?.FEATURES?.SKIP_LOGIN_SCREEN);
      const shouldFallbackToLocal = shouldFallbackToLocalReminder(error, isDeveloperDirectEntry);

      if (shouldFallbackToLocal) {
        logHandledCreateIssue('创建提醒时触发离线回退:', error);
        try {
          await saveReminderLocally();
          return;
        } catch (offlineError) {
          console.error('远程创建失败后，本地兜底保存失败:', offlineError);
          notifyNonBlocking('网络不可用且本地保存失败，请稍后重试', 'warning');
          return;
        }
      }

      console.error('创建提醒失败:', error);
      notifyNonBlocking(error?.message || '创建提醒失败，请稍后重试', 'warning');
    } finally {
      setSaving(false);
    }
  };

  // NA-EDIT-08：从笔记创建提醒。后端按服务端 Note UUID 查笔记并建立
  // Reminder.note 关联；离线时不伪装成本地提醒（本地提醒没有服务端关联）。
  const createReminderForNote = async () => {
    if (!linkedNoteId || saving) {
      return;
    }
    setSaving(true);
    setInlineHint('');

    try {
      const response = await reminderApi.createReminderFromNote({
        note_id: linkedNoteId,
        title: reminder.title.trim(),
        description: reminder.description || '',
        reminder_time: new Date(reminder.due_date).toISOString(),
      });

      try {
        await reminderNotificationService.scheduleReminderNotification(response.data);
      } catch (notificationError) {
        console.warn('笔记提醒已创建，但本地通知调度失败:', notificationError);
        notifyNonBlocking('提醒已创建，但本地通知未成功安排', 'warning');
        navigateToReminderList();
        return;
      }

      notifyNonBlocking('提醒已创建', 'success');
      navigateToReminderList();
    } catch (error) {
      notifyNonBlocking(error?.message || '从笔记创建提醒失败，请稍后重试', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateWithFallback = async () => {
    if (saving) {return;}
    Keyboard.dismiss();

    if (Platform.OS === 'android') {
      await new Promise(resolve => setTimeout(resolve, 120));
    }

    if (!reminder.title.trim()) {
      notifyNonBlocking('请输入提醒标题');
      return;
    }

    if (linkedNoteId) {
      const isConnected = await isNetworkConnected();
      if (!isConnected) {
        notifyNonBlocking('为笔记创建提醒需要联网后重试', 'warning');
        return;
      }
      await createReminderForNote();
      return;
    }

    try {
      const isConnected = await isNetworkConnected();
      if (!isConnected) {
        try {
          await saveReminderLocally();
        } catch (offlineError) {
          logHandledCreateIssue('离线创建提醒的最终兜底失败:', offlineError);
          fallbackToOptimisticLocalReminder('已先在当前设备显示本地提醒，但本地存储未完全成功');
        } finally {
          setSaving(false);
        }
        return;
      }

      await handleCreate();
    } catch (error) {
      logHandledCreateIssue('创建提醒最终兜底失败:', error);
      fallbackToOptimisticLocalReminder('已先在当前设备显示本地提醒，但本地存储未完全成功');
    }
  };
  // 处理日期选择
  const handleDateChange = (event, selectedDate) => {
    if (saving) {
      setShowDatePicker(false);
      return;
    }
    try {
      // 如果没有选择日期，直接返回
      if (!selectedDate) {return;}

      // 处理选择的日期或时间
      if (datePickerMode === 'date') {
        // 如果是日期模式，保留原时间部分，只更新日期
        const currentDate = new Date(reminder.due_date);
        selectedDate.setHours(currentDate.getHours());
        selectedDate.setMinutes(currentDate.getMinutes());

        setReminder({
          ...reminder,
          due_date: selectedDate,
        });

        // 在选择完日期后，显示时间选择器
        // 使用更长的延迟时间，确保前一个选择器已完全关闭
        setTimeout(() => {
          try {
            setDatePickerMode('time');
            setShowDatePicker(true);
          } catch (err) {
            console.warn('打开时间选择器失败:', err);
          }
        }, 500);
      } else {
        // 如果是时间模式，合并日期和时间
        const currentDate = new Date(reminder.due_date);
        currentDate.setHours(selectedDate.getHours());
        currentDate.setMinutes(selectedDate.getMinutes());

        setReminder({
          ...reminder,
          due_date: currentDate,
        });
      }
    } catch (error) {
      console.error('处理日期选择错误:', error);
      // 确保选择器关闭
      setShowDatePicker(false);
    }
  };

  // 显示日期选择器
  const showDateTimePicker = () => {
    if (saving) {return;}
    // 确保在显示新的选择器之前，先关闭任何可能已经打开的选择器
    setShowDatePicker(false);

    // 使用setTimeout确保状态更新后再显示选择器
    setTimeout(() => {
      setDatePickerMode('date');
      setShowDatePicker(true);
    }, 100);
  };

  // 处理重复结束日期选择
  const handleRepeatEndChange = (event, selectedDate) => {
    if (saving) {
      setShowRepeatEndPicker(false);
      return;
    }
    try {
      if (!selectedDate) {return;}
      const endDate = new Date(selectedDate);
      endDate.setHours(0, 0, 0, 0);
      setReminder({
        ...reminder,
        repeat_end_date: endDate,
      });
    } catch (error) {
      console.error('处理重复结束日期选择错误:', error);
    } finally {
      setShowRepeatEndPicker(false);
    }
  };

  const openRepeatEndPicker = () => {
    if (saving) {return;}
    setShowRepeatEndPicker(true);
  };

  const handleBackPress = () => {
    if (saving) {return;}
    navigation.goBack();
  };

  // 获取优先级颜色
  const getPriorityColor = (priority) => {
    switch (priority) {
      case 'high':
        return theme.colors.error;
      case 'medium':
        return theme.colors.primary; // 中优先级改为蓝色
      case 'low':
        return theme.colors.success;
      default:
        return theme.colors.primary;
    }
  };

  // 获取优先级标签
  const getPriorityLabel = (priority) => {
    switch (priority) {
      case 'high':
        return '高';
      case 'medium':
        return '中';
      case 'low':
        return '低';
      default:
        return '中';
    }
  };

  // 获取分类标签
  const getCategoryLabel = (category) => {
    switch (category) {
      case 'work':
        return '工作';
      case 'study':
        return '学习';
      case 'personal':
        return '个人';
      case 'health':
        return '健康';
      case 'finance':
        return '财务';
      case 'social':
        return '社交';
      default:
        return '其他';
    }
  };

  // 获取频率标签
  const getFrequencyLabel = (frequency) => {
    switch (frequency) {
      case 'once':
        return '一次';
      case 'daily':
        return '每天';
      case 'weekly':
        return '每周';
      case 'monthly':
        return '每月';
      case 'yearly':
        return '每年';
      default:
        return '一次';
    }
  };

  // 渲染主界面
  return (
    <SafeAreaView
      // 底部安全区交给操作栏自己处理（只在 CTA 所在元素上应用一次），
      // 避免容器 + 操作栏双重 padding，也避免某些宿主容器不传递底部 inset 时 CTA 贴到导航栏上。
      edges={['top', 'left', 'right']}
      style={[styles.container, { backgroundColor: theme.colors.background }]}
      testID="screen.reminder"
    >
      <KeyboardAvoidingView
        style={REMINDER_SCREEN_LAYOUT}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={insets.top + 12}
      >
        <View testID={`state.reminder.create.state.${createState}`} />
        <View testID={`state.reminder.create.saving.visibility.${saving ? 'visible' : 'hidden'}`} />
        <View testID={`state.reminder.create.datePicker.visibility.${showDatePicker ? 'visible' : 'hidden'}`} />
        <View testID={`state.reminder.create.repeatEndPicker.visibility.${showRepeatEndPicker ? 'visible' : 'hidden'}`} />
        <View
          style={REMINDER_CONTENT_LAYOUT}
        >
        {/* 顶部导航栏（统一返回按钮样式） */}
        <View style={[styles.headerBar, { borderBottomColor: theme.colors.border, backgroundColor: theme.colors.card, paddingTop: Math.max(insets.top, 12) }]}>
          <ScreenHeaderBackButton
            onPress={handleBackPress}
            testID="action.reminder.back"
            style={styles.backButton}
          />
          <Text style={[styles.headerTitle, { color: theme.colors.text }]}>添加提醒</Text>
          <View style={styles.headerRight} />
        </View>
        <ScrollView
          // 关键：滚动区必须有 flex 约束（flexGrow/flexShrink/flexBasis/minHeight），
          // 否则 Android 上 ScrollView 会按内容高度撑开，把同级的操作栏顶出可视区
          // （RISK-UI-REMINDER-001 的历史根因，见 reminderLayout.REMINDER_SCROLL_LAYOUT）。
          style={REMINDER_SCROLL_LAYOUT}
          // 操作栏是同一个 flex 列里的普通流兄弟节点（不是覆盖层），
          // 因此不需要为它预留高度；这里只保留常规内容内边距与安全区留白。
          contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(24, actionBarBottomPadding) }]}
          keyboardShouldPersistTaps="handled"
        >
        {linkedNoteId ? (
          <View
            style={[
              styles.noteLinkBanner,
              {
                backgroundColor: theme.colors.primary + '12',
                borderColor: theme.colors.primary + '2E',
              },
            ]}
            testID="state.reminder.create.noteLink"
          >
            <Icon name="description" size={18} color={theme.colors.primary} style={styles.hintIcon} />
            <Text style={[styles.noteLinkText, { color: theme.colors.text }]} numberOfLines={2}>
              关联笔记：{noteTitle || '未命名笔记'}
            </Text>
          </View>
        ) : null}
        {inlineHint ? (
          <View
            style={[
              styles.hintBanner,
              {
                backgroundColor: hintTone === 'success'
                  ? theme.colors.success + '18'
                  : hintTone === 'error'
                    ? theme.colors.error + '18'
                    : theme.colors.primary + '12',
                borderColor: hintTone === 'success'
                  ? theme.colors.success + '44'
                  : hintTone === 'error'
                    ? theme.colors.error + '3E'
                    : theme.colors.primary + '2E',
              },
            ]}
            testID={`state.reminder.createHint.${hintTone || 'warning'}`}
          >
            <Icon
              name={
                hintTone === 'success'
                  ? 'check-circle-outline'
                  : hintTone === 'error'
                    ? 'error-outline'
                    : 'wifi-off'
              }
              size={18}
              color={
                hintTone === 'success'
                  ? theme.colors.success
                  : hintTone === 'error'
                    ? theme.colors.error
                    : theme.colors.primary
              }
              style={styles.hintIcon}
            />
            <Text
              style={[
                styles.hintText,
                {
                  color:
                    hintTone === 'success'
                      ? theme.colors.success
                      : hintTone === 'error'
                        ? theme.colors.error
                        : theme.colors.primary,
                },
              ]}
            >
              {inlineHint}
            </Text>
          </View>
        ) : null}
        <View
          style={[
            styles.contextCard,
            {
              backgroundColor: theme.colors.card + 'F2',
              borderColor: theme.colors.primary + '18',
            },
          ]}
        >
          <View style={[styles.contextIconWrap, { backgroundColor: theme.colors.primary + '14' }]}>
            <Icon name="notifications-active" size={18} color={theme.colors.primary} />
          </View>
          <View style={styles.contextContent}>
            <Text style={[styles.contextTitle, { color: theme.colors.text }]}>创建提醒</Text>
            <Text style={[styles.contextDescription, { color: theme.colors.textSecondary }]}>
              设置提醒时间和优先级，联网后会自动同步到你的账户。
            </Text>
          </View>
        </View>
        {/* 标题和描述 */}
        <View
          style={[
            styles.section,
            {
              backgroundColor: theme.colors.card + 'F2',
              borderColor: theme.colors.primary + '14',
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary }]}>标题</Text>
          <TextInput
            style={[styles.titleInput, { color: theme.colors.text, borderBottomColor: theme.colors.border }]}
            testID="input.reminder.title"
            value={reminder.title}
            onChangeText={(text) => setReminder({ ...reminder, title: text })}
            placeholder="提醒标题"
            placeholderTextColor={theme.colors.textDisabled}
            returnKeyType="done"
            blurOnSubmit
            onSubmitEditing={handleCreateWithFallback}
          />

          <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary, marginTop: 16 }]}>描述</Text>
          <TextInput
            style={[styles.descriptionInput, { color: theme.colors.text, borderColor: theme.colors.border }]}
            value={reminder.description}
            onChangeText={(text) => setReminder({ ...reminder, description: text })}
            placeholder="添加描述（可选）"
            placeholderTextColor={theme.colors.textDisabled}
            multiline
            numberOfLines={4}
            textAlignVertical="top"
          />
        </View>

        {/* 日期和时间 */}
        <View
          style={[
            styles.section,
            {
              backgroundColor: theme.colors.card + 'F2',
              borderColor: theme.colors.primary + '14',
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary }]}>日期和时间</Text>
          <TouchableOpacity
            style={styles.dateTimeButton}
            onPress={showDateTimePicker}
            disabled={saving}
            activeOpacity={saving ? 1 : 0.7}
            testID="action.reminder.pickDateTime"
          >
            <Icon name="event" size={24} color={theme.colors.primary} style={styles.dateTimeIcon} />
            <Text style={[styles.dateTimeText, { color: theme.colors.text }]}>
              {format(reminder.due_date, 'yyyy年MM月dd日 EEEE HH:mm', { locale: zhCN })}
            </Text>
          </TouchableOpacity>
        </View>

        {/* 优先级 */}
        <View
          style={[
            styles.section,
            {
              backgroundColor: theme.colors.card + 'F2',
              borderColor: theme.colors.primary + '14',
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary }]}>优先级</Text>
          <View style={styles.priorityContainer}>
            {['low', 'medium', 'high'].map((priority) => (
              <TouchableOpacity
                key={priority}
                style={[
                  styles.priorityButton,
                  {
                    backgroundColor: reminder.priority === priority && priority !== 'medium'
                      ? getPriorityColor(priority)
                      : theme.colors.background,
                    borderColor: getPriorityColor(priority),
                  },
                ]}
                onPress={() => setReminder({ ...reminder, priority })}
                disabled={saving}
                activeOpacity={saving ? 1 : 0.7}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                testID={`option.reminder.priority.${priority}`}
              >
                                  <Text
                    style={[
                      styles.priorityText,
                      {
                        color: reminder.priority === priority && priority !== 'medium'
                          ? '#fff'
                          : getPriorityColor(priority),
                      },
                    ]}
                  >
                    {getPriorityLabel(priority)}
                  </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* 分类 */}
        <View
          style={[
            styles.section,
            {
              backgroundColor: theme.colors.card + 'F2',
              borderColor: theme.colors.primary + '14',
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary }]}>分类</Text>
          <View style={styles.categoryContainer}>
            {['work', 'study', 'personal', 'health', 'finance', 'social', 'other'].map((category) => (
              <TouchableOpacity
                key={category}
                style={[
                  styles.categoryButton,
                  {
                    backgroundColor: reminder.category === category
                      ? theme.colors.primary
                      : theme.colors.background,
                    borderColor: theme.colors.primary,
                  },
                ]}
                onPress={() => setReminder({ ...reminder, category })}
                disabled={saving}
                activeOpacity={saving ? 1 : 0.7}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                testID={`option.reminder.category.${category}`}
              >
                <Text
                  style={[
                    styles.categoryText,
                    {
                      color: reminder.category === category
                        ? '#fff'
                        : theme.colors.primary,
                      },
                    ]
                  }>
                  {getCategoryLabel(category)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* 重复 */}
        <View
          style={[
            styles.section,
            {
              backgroundColor: theme.colors.card + 'F2',
              borderColor: theme.colors.primary + '14',
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary }]}>重复</Text>
          <View style={styles.frequencyContainer}>
            {['once', 'daily', 'weekly', 'monthly', 'yearly'].map((frequency) => (
              <TouchableOpacity
                key={frequency}
                style={[
                  styles.frequencyButton,
                  {
                    backgroundColor: reminder.frequency === frequency
                      ? theme.colors.primary
                      : theme.colors.background,
                    borderColor: theme.colors.primary,
                  },
                ]}
                onPress={() => setReminder({ ...reminder, frequency })}
                disabled={saving}
                activeOpacity={saving ? 1 : 0.7}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                testID={`option.reminder.frequency.${frequency}`}
              >
                <Text
                  style={[
                    styles.frequencyText,
                    {
                      color: reminder.frequency === frequency
                        ? '#fff'
                        : theme.colors.primary,
                      },
                  ]}
                >
                  {getFrequencyLabel(frequency)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {reminder.frequency !== 'once' && (
            <View style={styles.repeatEndContainer}>
              <Text style={[styles.repeatEndLabel, { color: theme.colors.textSecondary }]}>
                重复结束日期
              </Text>
              <TouchableOpacity
                style={styles.repeatEndButton}
                onPress={openRepeatEndPicker}
                disabled={saving}
                activeOpacity={saving ? 1 : 0.7}
                testID="action.reminder.pickRepeatEnd"
              >
                <Text style={[styles.repeatEndText, { color: theme.colors.text }]}>
                  {reminder.repeat_end_date
                    ? format(new Date(reminder.repeat_end_date), 'yyyy年MM月dd日', { locale: zhCN })
                    : '无结束日期'}
                </Text>
                <Icon name="event" size={20} color={theme.colors.primary} />
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* 标签 */}
        <View
          style={[
            styles.section,
            {
              backgroundColor: theme.colors.card + 'F2',
              borderColor: theme.colors.primary + '14',
            },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.colors.textSecondary }]}>标签</Text>
          <TextInput
            style={[styles.tagsInput, { color: theme.colors.text, borderBottomColor: theme.colors.border }]}
            value={reminder.tags}
            onChangeText={(text) => setReminder({ ...reminder, tags: text })}
            placeholder="添加标签，用逗号分隔"
            placeholderTextColor={theme.colors.textDisabled}
          />
        </View>

        </ScrollView>

        </View>

        <View
        style={[
          REMINDER_ACTION_BAR_LAYOUT,
          styles.actionBar,
          {
            backgroundColor: theme.colors.card + 'EB',
            borderTopColor: theme.colors.primary + '16',
            // 底部安全区只在这里应用一次：CTA 永远在系统导航栏之上
            paddingBottom: actionBarBottomPadding,
          },
        ]}
        testID="state.reminder.actionBar"
      >
        <View
          style={styles.actionButtons}
        >
          <TouchableOpacity
            style={[styles.cancelButton, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}
            onPress={navigateToReminderList}
            disabled={saving}
            activeOpacity={saving ? 1 : 0.75}
            testID="action.reminder.cancel"
          >
            <Text style={[styles.cancelButtonText, { color: theme.colors.text }]}>取消</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.createButton, { backgroundColor: theme.colors.primary }]}
            onPress={handleCreateWithFallback}
            disabled={saving}
            testID="action.reminder.create"
          >
            {saving ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={styles.createButtonText}>创建</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

        {/* 安全日期选择器 */}
        <SafeDateTimePicker
        value={reminder.due_date}
        mode={datePickerMode}
        is24Hour={true}
        display={Platform.OS === 'ios' ? 'spinner' : 'default'}
        onChange={handleDateChange}
        minimumDate={new Date()}
        visible={showDatePicker}
        onClose={() => setShowDatePicker(false)}
        testID="dateTimePicker"
      />

        {/* 重复结束日期选择器（仅日期） */}
        <SafeDateTimePicker
        value={reminder.repeat_end_date ? new Date(reminder.repeat_end_date) : new Date()}
        mode="date"
        is24Hour={true}
        display={Platform.OS === 'ios' ? 'spinner' : 'default'}
        onChange={handleRepeatEndChange}
        minimumDate={new Date(reminder.due_date)}
        visible={showRepeatEndPicker}
        onClose={() => setShowRepeatEndPicker(false)}
        testID="repeatEndPicker"
      />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    paddingTop: 24,
    borderBottomWidth: 1,
  },
  backButton: {
    marginLeft: -4,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontWeight: '600',
    fontSize: 18,
  },
  headerRight: {
    width: 40,
  },

  scrollContent: {
    padding: 16,
    paddingBottom: 24,
  },
  hintBanner: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  hintIcon: {
    marginRight: 10,
  },
  hintText: {
    fontSize: 13,
    flex: 1,
    lineHeight: 20,
  },
  noteLinkBanner: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  noteLinkText: {
    fontSize: 13,
    flex: 1,
    lineHeight: 20,
    fontWeight: '500',
  },
  contextCard: {
    borderRadius: 20,
    marginBottom: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  contextIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  contextContent: {
    flex: 1,
  },
  contextTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
  },
  contextDescription: {
    fontSize: 13,
    lineHeight: 20,
  },
  section: {
    borderRadius: 20,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    elevation: 1,
    shadowColor: '#1E3A8A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
  },
  sectionTitle: {
    fontSize: 14,
    marginBottom: 8,
  },
  titleInput: {
    fontSize: 18,
    fontWeight: 'bold',
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  descriptionInput: {
    fontSize: 16,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: 8,
    minHeight: 100,
  },
  dateTimeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  dateTimeIcon: {
    marginRight: 12,
  },
  dateTimeText: {
    fontSize: 16,
  },
  priorityContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  priorityButton: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1,
    marginHorizontal: 4,
    alignItems: 'center',
  },
  priorityText: {
    fontWeight: 'bold',
  },
  categoryContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -4,
  },
  categoryButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    margin: 4,
  },
  categoryText: {
    fontSize: 14,
  },
  frequencyContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -4,
  },
  frequencyButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    margin: 4,
  },
  frequencyText: {
    fontSize: 14,
  },
  repeatEndContainer: {
    marginTop: 16,
  },
  repeatEndLabel: {
    fontSize: 14,
    marginBottom: 8,
  },
  repeatEndButton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  repeatEndText: {
    fontSize: 16,
  },
  tagsInput: {
    fontSize: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  actionBar: {
    paddingHorizontal: 16,
    paddingTop: 12,
    // paddingBottom 由组件按安全区动态计算（见 actionBarBottomPadding），不在样式表里写死
    borderTopWidth: 1,
  },
  actionButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  cancelButton: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    flex: 1,
    marginRight: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  cancelButtonText: {
    fontWeight: 'bold',
  },
  createButton: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    flex: 1,
    marginLeft: 8,
    alignItems: 'center',
  },
  createButtonText: {
    color: '#fff',
    fontWeight: 'bold',
  },
});

export default AddReminderScreen;
