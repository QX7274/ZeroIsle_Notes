/**
 * NA-UX-21：群组详情头部安全区回归
 *
 * 刘海屏顶部 inset 大于页面基础间距时，头部必须让出状态栏高度；
 * 无刘海（inset 为 0）时保持原有 12dp 基础间距，不回退到贴边。
 */

import React from 'react';
import {render} from '@testing-library/react-native';

const mockGoBack = jest.fn();
const mockDispatch = jest.fn();

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({top: 44, right: 0, bottom: 34, left: 0}),
}));

jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({params: {groupId: 'group-1'}}),
  useNavigation: () => ({goBack: mockGoBack}),
}));

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
}));

jest.mock('../../../redux/slices/groupsSlice', () => ({
  setCurrentGroup: jest.fn(() => ({type: 'groups/setCurrentGroup'})),
}));

jest.mock('../../../components/groups/GroupDetail', () => {
  const ReactMock = require('react');
  const {View} = require('react-native');
  return function MockGroupDetail({groupId}) {
    return ReactMock.createElement(View, {testID: 'stub.groupDetail', accessibilityLabel: groupId});
  };
});

jest.mock('../../../components/common/ScreenHeaderBackButton', () => {
  const ReactMock = require('react');
  const {Text} = require('react-native');
  return function MockBackButton() {
    return ReactMock.createElement(Text, {testID: 'stub.backButton'}, '返回');
  };
});

import GroupDetailScreen from '../GroupDetailScreen';

const flattenStyle = style => {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return style || {};
};

describe('GroupDetailScreen 安全区', () => {
  it('刘海屏下头部让出顶部 inset（44dp），并正常渲染群组详情', () => {
    const {getByTestId} = render(<GroupDetailScreen />);

    const header = getByTestId('panel.group.detailScreen.header');
    expect(flattenStyle(header.props.style).paddingTop).toBe(44);
    expect(getByTestId('stub.groupDetail').props.accessibilityLabel).toBe('group-1');
    expect(getByTestId('stub.backButton')).toBeTruthy();
  });
});
