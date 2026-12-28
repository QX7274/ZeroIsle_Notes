import React from 'react';
import { Alert } from 'react-native';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

const mockLoad = jest.fn();
const mockSave = jest.fn();
const mockReview = jest.fn();
const mockGetRealm = jest.fn();

jest.mock('../../../services/flashcards/flashcardService', () => ({
  REVIEW_QUALITY: { AGAIN: 1, HARD: 3, GOOD: 4, EASY: 5 },
  loadFlashcards: (...args) => mockLoad(...args),
  saveFlashcards: (...args) => mockSave(...args),
  reviewFlashcard: (...args) => mockReview(...args),
  getDueFlashcards: (cards, now) => cards.filter(card => card.dueAt <= now),
  getFlashcardStats: (cards, now) => ({
    total: cards.length,
    due: cards.filter(card => card.dueAt <= now).length,
    fresh: cards.filter(card => !card.repetitions).length,
    learning: cards.filter(card => card.repetitions).length,
  }),
  parseFlashcardsFromNote: note => (note && note.content && note.content.includes('Q:') ? [{ ...dueCard }] : []),
  upsertFlashcards: (existing, incoming) => ({
    cards: [
      ...existing,
      ...incoming.filter(card => !existing.some(item => item.id === card.id)),
    ],
    added: incoming.length,
    updated: 0,
  }),
  createManualFlashcard: ({ front, back }, { now }) => {
    if (!String(front || '').trim()) {
      throw new Error('问题不能为空');
    }
    return {
      id: `manual-${Date.now()}`,
      front,
      back,
      dueAt: now,
      createdAt: now,
      updatedAt: now,
      ease: 2.5,
      intervalDays: 0,
      repetitions: 0,
      lapses: 0,
    };
  },
}));

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: { getRealm: (...args) => mockGetRealm(...args) },
}));

jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
}));

jest.mock('../../../context/ThemeContext', () => {
  const colors = {
    background: '#FFFFFF',
    card: '#FFFFFF',
    text: '#111111',
    textSecondary: '#666666',
    primary: '#1D4ED8',
    border: '#DDDDDD',
    error: '#DC2626',
    warning: '#B45309',
    success: '#16A34A',
    onPrimary: '#FFFFFF',
  };
  return { useTheme: () => ({ theme: { colors }, colors }) };
});

jest.mock('react-native-safe-area-context', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return { SafeAreaView: ({ children, ...props }) => ReactLib.createElement(View, props, children) };
});

const FlashcardReviewScreen = require('../FlashcardReviewScreen').default;

const navigation = { goBack: jest.fn() };
const dueCard = {
  id: 'c1',
  front: '什么是 AES-GCM？',
  back: '带认证的加密模式',
  dueAt: 0,
  ease: 2.5,
  intervalDays: 0,
  repetitions: 0,
  lapses: 0,
  createdAt: 0,
  updatedAt: 0,
  noteId: 'n1',
  noteTitle: '加密笔记',
};

describe('FlashcardReviewScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLoad.mockResolvedValue([dueCard]);
    mockSave.mockResolvedValue(true);
    mockReview.mockImplementation((card, quality, { now }) => ({
      ...card,
      dueAt: now + (quality < 3 ? 600000 : 86400000),
      repetitions: quality < 3 ? 0 : 1,
      lastReviewedAt: now,
      updatedAt: now,
    }));
    Alert.alert = jest.fn();
  });

  test('显示正面，显示答案后评分并保存', async () => {
    const { getByTestId, queryByTestId } = render(
      <FlashcardReviewScreen navigation={navigation} />,
    );
    await waitFor(() => expect(getByTestId('text.flashcards.front')).toBeTruthy());
    expect(getByTestId('text.flashcards.front').props.children).toBe('什么是 AES-GCM？');
    expect(queryByTestId('action.flashcards.rate.1')).toBeNull();

    fireEvent.press(getByTestId('action.flashcards.reveal'));
    expect(getByTestId('text.flashcards.back').props.children).toBe('带认证的加密模式');
    fireEvent.press(getByTestId('action.flashcards.rate.4'));
    await waitFor(() => expect(mockReview).toHaveBeenCalledWith(dueCard, 4, expect.any(Object)));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(getByTestId('state.flashcards.done')).toBeTruthy();
  });

  test('空状态展示，手动添加校验并成功添加', async () => {
    mockLoad.mockResolvedValue([]);
    const { getByTestId, getByText } = render(
      <FlashcardReviewScreen navigation={navigation} />,
    );
    await waitFor(() => expect(getByTestId('state.flashcards.empty')).toBeTruthy());
    fireEvent.press(getByTestId('action.flashcards.addManual'));
    await waitFor(() => expect(getByTestId('state.flashcards.addError')).toBeTruthy());
    expect(getByText('问题不能为空')).toBeTruthy();

    fireEvent.changeText(getByTestId('input.flashcards.front'), '新问题');
    fireEvent.changeText(getByTestId('input.flashcards.back'), '新答案');
    fireEvent.press(getByTestId('action.flashcards.addManual'));
    await waitFor(() => expect(getByTestId('text.flashcards.front').props.children).toBe('新问题'));
    expect(mockSave).toHaveBeenCalled();
  });

  test('从笔记导入卡片', async () => {
    mockLoad.mockResolvedValue([]);
    const note = {
      _id: 'n1',
      title: '加密笔记',
      content: 'Q: 什么是 AES-GCM？\nA: 带认证的加密模式',
      _flashcards: [{ ...dueCard }],
    };
    mockGetRealm.mockResolvedValue({
      objects: () => ({
        filtered: () => [note],
        sorted: () => ({ slice: () => [note] }),
        slice: () => [note],
      }),
    });
    const { getByTestId } = render(<FlashcardReviewScreen navigation={navigation} />);
    await waitFor(() => expect(getByTestId('state.flashcards.empty')).toBeTruthy());
    fireEvent.press(getByTestId('action.flashcards.importFromNote'));
    await waitFor(() => expect(getByTestId('item.flashcards.note.n1')).toBeTruthy());
    fireEvent.press(getByTestId('item.flashcards.note.n1'));
    await waitFor(() => expect(getByTestId('text.flashcards.front')).toBeTruthy());
    expect(mockSave).toHaveBeenCalled();
  });
});
