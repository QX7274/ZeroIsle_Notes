/**
 * 群组相关导航配置
 */
import React from 'react';
import { createStackNavigator } from '@react-navigation/stack';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useReduceMotion } from '../hooks/useReduceMotion';
import GroupsScreen from '../screens/groups/GroupsScreen';
import GroupDetailScreen from '../screens/groups/GroupDetailScreen';
import CreateGroupScreen from '../screens/groups/CreateGroupScreen';
import JoinGroupScreen from '../screens/groups/JoinGroupScreen';
import ScreenShareScreen from '../screens/groups/ScreenShareScreen';
import InvitationsScreen from '../screens/groups/InvitationsScreen';
import InviteMembersScreen from '../screens/groups/InviteMembersScreen';

const Stack = createStackNavigator();

/**
 * 群组相关导航堆栈
 * 包含群组列表、群组详情、创建群组、加入群组、屏幕共享等功能
 */
const GroupsNavigator = () => {
  const { isReduceMotionEnabled } = useReduceMotion();
  const navigation = useNavigation();

  useFocusEffect(
    React.useCallback(() => {
      const parentNavigations = [];
      let currentNavigation = navigation;

      while (currentNavigation?.getParent?.()) {
        currentNavigation = currentNavigation.getParent();
        if (!currentNavigation) {
          break;
        }
        parentNavigations.push(currentNavigation);
      }

      parentNavigations.forEach(parentNavigation => {
        parentNavigation?.setOptions?.({
          tabBarStyle: { display: 'none' },
        });
      });

      return () => {
        parentNavigations.forEach(parentNavigation => {
          parentNavigation?.setOptions?.({
            tabBarStyle: undefined,
          });
        });
      };
    }, [navigation])
  );

  return (
    <Stack.Navigator
      initialRouteName="GroupsList"
      screenOptions={{
        // NA-UX-22：系统减弱动态时关闭页面切换动画。
        animation: isReduceMotionEnabled ? 'none' : 'default',
        headerShown: false,
        cardStyle: { backgroundColor: 'white' },
      }}
    >
      <Stack.Screen
        name="GroupsList"
        component={GroupsScreen}
        options={{ title: '群组' }}
      />
      <Stack.Screen
        name="GroupDetail"
        component={GroupDetailScreen}
        options={{ title: '群组详情' }}
      />
      <Stack.Screen
        name="CreateGroup"
        component={CreateGroupScreen}
        options={{ title: '创建群组' }}
      />
      <Stack.Screen
        name="JoinGroup"
        component={JoinGroupScreen}
        options={{ title: '加入群组' }}
      />
      <Stack.Screen
        name="Invitations"
        component={InvitationsScreen}
        options={{ title: '群组邀请' }}
      />
      <Stack.Screen
        name="ScreenShare"
        component={ScreenShareScreen}
        options={{ title: '屏幕共享' }}
      />
      <Stack.Screen
        name="InviteMembers"
        component={InviteMembersScreen}
        options={{ title: '邀请成员' }}
      />
    </Stack.Navigator>
  );
};

export default GroupsNavigator;
