/**
 * 认证相关导航配置
 */

import React from 'react';
import { createStackNavigator } from '@react-navigation/stack';
import { useReduceMotion } from '../hooks/useReduceMotion';
import { LoginScreen, RegisterScreen, ForgotPasswordScreen } from '../screens/auth';

const Stack = createStackNavigator();

/**
 * 认证相关导航堆栈
 * 包含登录、注册、忘记密码等认证相关屏幕
 */
const AuthNavigator = () => {
  const { isReduceMotionEnabled } = useReduceMotion();
  return (
    <Stack.Navigator
      initialRouteName="Login"
      screenOptions={{
        // NA-UX-22：系统减弱动态时关闭页面切换动画。
        animation: isReduceMotionEnabled ? 'none' : 'default',
        headerShown: false,
        cardStyle: { backgroundColor: 'white' },
      }}
    >
      <Stack.Screen name="Login" component={LoginScreen} />
      <Stack.Screen name="Register" component={RegisterScreen} />
      <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
    </Stack.Navigator>
  );
};

export default AuthNavigator;
