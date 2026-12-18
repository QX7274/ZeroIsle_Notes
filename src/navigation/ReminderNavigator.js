import React from 'react';
import { createStackNavigator } from '@react-navigation/stack';
import { useTheme } from '../context/ThemeContext';
import { useReduceMotion } from '../hooks/useReduceMotion';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

// 导入屏幕
import {
  AddReminderScreen,
  ReminderDetailScreen,
  ReminderExportScreen,
} from '../screens/reminder';

// 创建一个临时的提醒列表屏幕
import { ReminderListView } from '../components/reminder';
import { View, StyleSheet, Text, TouchableOpacity } from 'react-native';
import ScreenHeaderBackButton from '../components/common/ScreenHeaderBackButton';
import Icon from 'react-native-vector-icons/MaterialIcons';
import VoiceReminderScreen from '../screens/voice/VoiceReminderScreen';

const ReminderScreen = ({ navigation, route }) => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const colors = theme?.colors || {};
  const cardBg = theme?.cardBackground || colors.card || '#FFFFFF';
  const border = theme?.border || colors.border || '#E0E0E0';
  const primary = theme?.primary || colors.primary || '#2196F3';
  const text = theme?.text || theme?.colors?.text || '#000000';
  const sampleReminder = {
    id: 'debug-reminder-sample',
    title: '联调详情样例提醒',
    description: '用于真机验证提醒详情页的可读性、按钮层级和页内提示，不代表真实服务端数据。',
    due_date: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    priority: 'medium',
    category: 'personal',
    frequency: 'once',
    tags: '联调,详情页',
    is_enabled: true,
    is_completed: false,
    repeat_end_date: null,
  };

  return (
    <SafeAreaView
      style={{ flex: 1, backgroundColor: theme?.background || colors.background || '#FFFFFF' }}
      testID="screen.reminderList"
    >
      {/* 顶部导航栏（统一返回按钮样式） */}
      <View style={[styles.headerBar, { borderBottomColor: border, backgroundColor: cardBg, paddingTop: Math.max(insets.top, 12) }]}>
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.reminder.list.back"
          style={[styles.backButton, { marginLeft: 0 }]}
        />
        <Text style={[styles.headerTitle, { color: text }]}>日程</Text>
        {/* RISK-VOICE-001：语音提醒入口（此前 VoiceReminderScreen 无任何可达入口） */}
        <TouchableOpacity
          style={styles.headerRight}
          onPress={() => navigation.navigate('ReminderVoice')}
          accessibilityLabel="语音提醒"
          testID="action.reminder.voiceEntry"
        >
          <Icon name="mic-none" size={22} color={primary} />
        </TouchableOpacity>
      </View>

      <ReminderListView navigation={navigation} route={route} />
      {__DEV__ ? (
        <View pointerEvents="box-none" style={styles.devSampleLayer}>
          <View style={[styles.devSampleButton, { backgroundColor: cardBg + 'F2', borderColor: primary + '2E' }]}>
            <Text
              style={[styles.devSampleText, { color: primary }]}
              onPress={() => navigation.navigate('ReminderDetail', {
                id: sampleReminder.id,
                reminder: sampleReminder,
              })}
              testID="action.reminder.openDetailSample"
            >
              详情样例
            </Text>
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
};

const Stack = createStackNavigator();

/**
 * 提醒导航器
 * 包含提醒列表、添加提醒、提醒详情等功能
 */
const ReminderNavigator = () => {
  const { theme } = useTheme();
  const { isReduceMotionEnabled } = useReduceMotion();

  return (
    <Stack.Navigator
      screenOptions={{
        // NA-UX-22：系统减弱动态时关闭页面切换动画。
        animation: isReduceMotionEnabled ? 'none' : 'default',
        headerShown: false,
        cardStyle: { backgroundColor: theme.background },
      }}
    >
      <Stack.Screen
        name="ReminderList"
        component={ReminderScreen}
        initialParams={{ hideTabBar: true }}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="ReminderAdd"
        component={AddReminderScreen}
        initialParams={{ hideTabBar: true }}
        options={{ title: '添加提醒' }}
      />
      <Stack.Screen
        name="ReminderDetail"
        component={ReminderDetailScreen}
        initialParams={{ hideTabBar: true }}
        options={({ route }) => ({
          title: route.params?.title || '提醒详情',
          headerBackTitleVisible: false,
        })}
      />
      <Stack.Screen
        name="ReminderExport"
        component={ReminderExportScreen}
        initialParams={{ hideTabBar: true }}
        options={{
          title: '导入/导出提醒',
          headerBackTitleVisible: false,
        }}
      />
      <Stack.Screen
        name="ReminderVoice"
        component={VoiceReminderScreen}
        initialParams={{ hideTabBar: true }}
        options={{ title: '语音提醒', headerShown: false }}
      />
    </Stack.Navigator>
  );
};

const styles = StyleSheet.create({
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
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
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  devSampleButton: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 1,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
  },
  devSampleText: {
    fontSize: 13,
    fontWeight: '600',
  },
  devSampleLayer: {
    position: 'absolute',
    right: 20,
    bottom: 96,
  },
});

export default ReminderNavigator;
