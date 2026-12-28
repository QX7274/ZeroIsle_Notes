import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import { showToast } from '../../components/common/ToastHelper';
import realmService from '../../services/database/realmService';
import {
  REVIEW_QUALITY,
  createManualFlashcard,
  getDueFlashcards,
  getFlashcardStats,
  loadFlashcards,
  parseFlashcardsFromNote,
  reviewFlashcard,
  saveFlashcards,
  upsertFlashcards,
} from '../../services/flashcards/flashcardService';

const RATING_BUTTONS = [
  { quality: REVIEW_QUALITY.AGAIN, label: '忘记', icon: 'close', tone: 'error' },
  { quality: REVIEW_QUALITY.HARD, label: '困难', icon: 'sentiment-dissatisfied', tone: 'warning' },
  { quality: REVIEW_QUALITY.GOOD, label: '一般', icon: 'sentiment-neutral', tone: 'primary' },
  { quality: REVIEW_QUALITY.EASY, label: '简单', icon: 'sentiment-very-satisfied', tone: 'success' },
];

/**
 * 本地闪卡复习页：从笔记 Markdown（问题::答案 / Q:A）导入或手动添加，
 * 按简化 SM-2 展示到期卡片并持久化进度。
 */
const FlashcardReviewScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || {};
  const styles = getStyles(colors);
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [revealed, setRevealed] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [addError, setAddError] = useState('');
  const [notePickerVisible, setNotePickerVisible] = useState(false);
  const [notes, setNotes] = useState([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const stored = await loadFlashcards();
      setCards(stored);
      setNowTick(Date.now());
    } catch (error) {
      setLoadError(error?.message || '读取闪卡失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const dueCards = useMemo(() => getDueFlashcards(cards, nowTick), [cards, nowTick]);
  const stats = useMemo(() => getFlashcardStats(cards, nowTick), [cards, nowTick]);
  const currentCard = dueCards[0] || null;

  useEffect(() => {
    setRevealed(false);
  }, [currentCard?.id]);

  const handleRate = useCallback(
    async quality => {
      if (!currentCard) {
        return;
      }
      const timestamp = Date.now();
      const updated = reviewFlashcard(currentCard, quality, { now: timestamp });
      const nextCards = cards.map(card => (card.id === updated.id ? updated : card));
      setCards(nextCards);
      setNowTick(timestamp);
      setReviewedCount(count => count + 1);
      setRevealed(false);
      const saved = await saveFlashcards(nextCards);
      if (!saved) {
        showToast.error('保存复习进度失败，请重试');
      }
    },
    [cards, currentCard],
  );

  const handleAddManual = useCallback(async () => {
    setAddError('');
    try {
      const timestamp = Date.now();
      const card = createManualFlashcard({ front, back }, { now: timestamp });
      const result = upsertFlashcards(cards, [card], { now: timestamp });
      setCards(result.cards);
      setNowTick(timestamp);
      setFront('');
      setBack('');
      const saved = await saveFlashcards(result.cards);
      if (!saved) {
        showToast.error('保存闪卡失败，请重试');
      } else {
        showToast.success('已添加卡片');
      }
    } catch (error) {
      setAddError(error?.message || '添加卡片失败');
    }
  }, [back, cards, front]);

  const loadNotes = useCallback(async () => {
    setNotesLoading(true);
    setNotesError('');
    try {
      const realm = await realmService.getRealm();
      let collection = realm.objects('Note');
      try {
        collection = collection.filtered('is_deleted == false');
      } catch (error) {
        // 测试/精简 Realm 不支持谓词时继续使用原集合。
      }
      let list = [];
      try {
        const sliced =
          typeof collection.sorted === 'function'
            ? collection.sorted('updated_at', true).slice(0, 200)
            : typeof collection.slice === 'function'
              ? collection.slice(0, 200)
              : collection;
        list = Array.from(sliced || []);
      } catch (error) {
        list = [];
      }
      setNotes(
        list
          .filter(note => note && note.is_deleted !== true)
          .map(note => ({
            _id: String(note._id !== undefined && note._id !== null ? note._id : note.id || ''),
            title: String(note.title || '未命名'),
            content: String(note.content || ''),
          }))
          .filter(note => note._id),
      );
    } catch (error) {
      setNotes([]);
      setNotesError(error?.message || '读取笔记失败');
    } finally {
      setNotesLoading(false);
    }
  }, []);

  const openNotePicker = useCallback(() => {
    setNotePickerVisible(true);
    loadNotes();
  }, [loadNotes]);

  const closeNotePicker = useCallback(() => {
    setNotePickerVisible(false);
  }, []);

  const handleImportNote = useCallback(
    async note => {
      const timestamp = Date.now();
      const incoming = parseFlashcardsFromNote(note, { now: timestamp });
      if (incoming.length === 0) {
        Alert.alert(
          '未找到闪卡',
          '在笔记正文中使用「问题::答案」或「Q: 问题 / A: 答案」语法后再试。',
        );
        return;
      }
      const result = upsertFlashcards(cards, incoming, { now: timestamp });
      setCards(result.cards);
      setNowTick(timestamp);
      setNotePickerVisible(false);
      const saved = await saveFlashcards(result.cards);
      if (!saved) {
        showToast.error('保存导入的闪卡失败，请重试');
      } else {
        showToast.success(
          `已导入 ${result.added} 张卡片${result.updated ? `，更新 ${result.updated} 张` : ''}`,
        );
      }
    },
    [cards],
  );

  const toneColor = tone => {
    if (tone === 'error') {
      return colors.error || '#DC2626';
    }
    if (tone === 'warning') {
      return colors.warning || '#B45309';
    }
    if (tone === 'success') {
      return colors.success || '#16A34A';
    }
    return colors.primary || '#1D4ED8';
  };

  const renderReviewSection = () => {
    if (currentCard) {
      return (
        <View
          style={[styles.reviewCard, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="section.flashcards.review"
        >
          <Text style={[styles.reviewMeta, { color: colors.textSecondary }]}>
            待复习 · 剩余 {dueCards.length}
            {currentCard.noteTitle ? ` · 来自「${currentCard.noteTitle}」` : ''}
          </Text>
          <Text style={[styles.frontText, { color: colors.text }]} testID="text.flashcards.front">
            {currentCard.front}
          </Text>
          {revealed ? (
            <>
              <View style={[styles.divider, { backgroundColor: colors.border }]} />
              <Text style={[styles.backText, { color: colors.text }]} testID="text.flashcards.back">
                {currentCard.back}
              </Text>
              <View style={styles.ratingRow}>
                {RATING_BUTTONS.map(item => {
                  const tone = toneColor(item.tone);
                  return (
                    <TouchableOpacity
                      key={item.quality}
                      style={[
                        styles.ratingButton,
                        { borderColor: tone, backgroundColor: `${tone}14` },
                      ]}
                      onPress={() => handleRate(item.quality)}
                      accessibilityRole="button"
                      accessibilityLabel={`评分：${item.label}`}
                      testID={`action.flashcards.rate.${item.quality}`}
                    >
                      <Icon name={item.icon} size={18} color={tone} />
                      <Text style={[styles.ratingText, { color: tone }]}>{item.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          ) : (
            <TouchableOpacity
              style={[styles.primaryButton, { backgroundColor: colors.primary }]}
              onPress={() => setRevealed(true)}
              accessibilityRole="button"
              accessibilityLabel="显示答案"
              testID="action.flashcards.reveal"
            >
              <Icon name="visibility" size={18} color={colors.onPrimary || '#FFFFFF'} />
              <Text style={[styles.primaryButtonText, { color: colors.onPrimary || '#FFFFFF' }]}>
                显示答案
              </Text>
            </TouchableOpacity>
          )}
        </View>
      );
    }

    return (
      <View
        style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}
        testID={cards.length === 0 ? 'state.flashcards.empty' : 'state.flashcards.done'}
      >
        <Icon
          name={cards.length === 0 ? 'school' : 'check-circle'}
          size={32}
          color={cards.length === 0 ? colors.primary : colors.success || '#16A34A'}
        />
        <Text style={[styles.emptyTitle, { color: colors.text }]}>
          {cards.length === 0 ? '还没有闪卡' : '今日复习完成'}
        </Text>
        <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
          {cards.length === 0
            ? '在笔记中使用「问题::答案」或「Q: 问题 / A: 答案」语法后，点击「从笔记导入」；也可以在下方手动添加。'
            : `共 ${stats.total} 张卡片。点击「从笔记导入」或手动添加更多卡片，到期后会再次出现。`}
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top', 'left', 'right']}
      testID="screen.flashcards"
    >
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.flashcards.back"
        />
        <Text style={[styles.headerTitle, { color: colors.text }]}>闪卡复习</Text>
        <TouchableOpacity
          style={styles.headerAction}
          onPress={load}
          accessibilityRole="button"
          accessibilityLabel="刷新闪卡"
          testID="action.flashcards.refresh"
        >
          <Icon name="refresh" size={20} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerState} testID="state.flashcards.loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : loadError ? (
        <View style={styles.centerState} testID="state.flashcards.error">
          <Text style={[styles.errorText, { color: colors.error || '#DC2626' }]}>{loadError}</Text>
          <TouchableOpacity
            style={[styles.primaryButton, { backgroundColor: colors.primary }]}
            onPress={load}
            accessibilityRole="button"
            accessibilityLabel="重试读取闪卡"
            testID="action.flashcards.retry"
          >
            <Text style={[styles.primaryButtonText, { color: colors.onPrimary || '#FFFFFF' }]}>重试</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View
            style={[styles.statsCard, { backgroundColor: colors.card, borderColor: colors.border }]}
            testID="text.flashcards.stats"
          >
            <Text style={[styles.statsText, { color: colors.textSecondary }]}>
              共 {stats.total} 张 · 待复习 {stats.due} · 新卡 {stats.fresh} · 本次已复习 {reviewedCount}
            </Text>
          </View>

          {renderReviewSection()}

          <TouchableOpacity
            style={[styles.secondaryButton, { borderColor: colors.primary, backgroundColor: colors.card }]}
            onPress={openNotePicker}
            accessibilityRole="button"
            accessibilityLabel="从笔记导入闪卡"
            testID="action.flashcards.importFromNote"
          >
            <Icon name="note-add" size={18} color={colors.primary} />
            <Text style={[styles.secondaryButtonText, { color: colors.primary }]}>
              从笔记导入闪卡
            </Text>
          </TouchableOpacity>

          <Text style={[styles.sectionTitle, { color: colors.text }]}>手动添加卡片</Text>
          <TextInput
            style={[
              styles.input,
              { color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
            ]}
            value={front}
            onChangeText={value => {
              setFront(value);
              if (addError) {
                setAddError('');
              }
            }}
            placeholder="问题（必填）"
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="闪卡问题"
            testID="input.flashcards.front"
          />
          <TextInput
            style={[
              styles.input,
              styles.backInput,
              { color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
            ]}
            value={back}
            onChangeText={value => {
              setBack(value);
              if (addError) {
                setAddError('');
              }
            }}
            placeholder="答案（必填）"
            placeholderTextColor={colors.textSecondary}
            multiline
            textAlignVertical="top"
            accessibilityLabel="闪卡答案"
            testID="input.flashcards.back"
          />
          {addError ? (
            <Text
              style={[styles.errorText, { color: colors.error || '#DC2626' }]}
              testID="state.flashcards.addError"
            >
              {addError}
            </Text>
          ) : null}
          <TouchableOpacity
            style={[styles.primaryButton, { backgroundColor: colors.primary }]}
            onPress={handleAddManual}
            accessibilityRole="button"
            accessibilityLabel="添加闪卡"
            testID="action.flashcards.addManual"
          >
            <Icon name="add" size={18} color={colors.onPrimary || '#FFFFFF'} />
            <Text style={[styles.primaryButtonText, { color: colors.onPrimary || '#FFFFFF' }]}>
              添加卡片
            </Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      <Modal
        visible={notePickerVisible}
        transparent
        animationType="slide"
        onRequestClose={closeNotePicker}
      >
        <View style={styles.modalRoot}>
          <View
            style={[styles.modalPanel, { backgroundColor: colors.card }]}
            testID="modal.flashcards.importNotes"
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>选择要导入闪卡的笔记</Text>
              <TouchableOpacity
                onPress={closeNotePicker}
                accessibilityRole="button"
                accessibilityLabel="关闭笔记选择"
                testID="action.flashcards.closeNotePicker"
              >
                <Icon name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            {notesLoading ? (
              <View style={styles.modalState} testID="state.flashcards.notesLoading">
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : notesError ? (
              <View style={styles.modalState} testID="state.flashcards.notesError">
                <Text style={[styles.errorText, { color: colors.error || '#DC2626' }]}>
                  {notesError}
                </Text>
                <TouchableOpacity
                  onPress={loadNotes}
                  accessibilityRole="button"
                  testID="action.flashcards.retryNotes"
                >
                  <Text style={[styles.retryText, { color: colors.primary }]}>重试</Text>
                </TouchableOpacity>
              </View>
            ) : notes.length === 0 ? (
              <View style={styles.modalState} testID="state.flashcards.notesEmpty">
                <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                  还没有可选择的笔记。
                </Text>
              </View>
            ) : (
              <ScrollView style={styles.noteList} keyboardShouldPersistTaps="handled">
                {notes.map(note => (
                  <TouchableOpacity
                    key={note._id}
                    style={[styles.noteItem, { borderBottomColor: colors.border }]}
                    onPress={() => handleImportNote(note)}
                    accessibilityRole="button"
                    accessibilityLabel={`从笔记 ${note.title} 导入闪卡`}
                    testID={`item.flashcards.note.${note._id}`}
                  >
                    <Text style={[styles.noteTitle, { color: colors.text }]} numberOfLines={1}>
                      {note.title}
                    </Text>
                    <Text style={[styles.notePreview, { color: colors.textSecondary }]} numberOfLines={2}>
                      {note.content || '（空白笔记）'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    container: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    headerTitle: { flex: 1, fontSize: 18, fontWeight: '700', marginLeft: 10 },
    headerAction: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },
    centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
    errorText: { fontSize: 13, textAlign: 'center' },
    content: { padding: 16, paddingBottom: 40 },
    statsCard: {
      borderWidth: 1,
      borderRadius: 10,
      paddingVertical: 8,
      paddingHorizontal: 12,
      marginBottom: 12,
    },
    statsText: { fontSize: 12 },
    reviewCard: {
      borderWidth: 1,
      borderRadius: 14,
      padding: 16,
      marginBottom: 12,
    },
    reviewMeta: { fontSize: 11, marginBottom: 8 },
    frontText: { fontSize: 20, fontWeight: '700', lineHeight: 28 },
    backText: { fontSize: 16, lineHeight: 24 },
    divider: { height: StyleSheet.hairlineWidth, marginVertical: 14 },
    ratingRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 },
    ratingButton: {
      flexGrow: 1,
      flexBasis: '22%',
      minHeight: 44,
      borderWidth: 1,
      borderRadius: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 6,
    },
    ratingText: { fontSize: 13, fontWeight: '700' },
    primaryButton: {
      marginTop: 12,
      minHeight: 44,
      borderRadius: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    primaryButtonText: { fontSize: 15, fontWeight: '700' },
    secondaryButton: {
      minHeight: 44,
      borderWidth: 1,
      borderRadius: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    secondaryButtonText: { fontSize: 14, fontWeight: '600' },
    emptyCard: {
      borderWidth: 1,
      borderRadius: 14,
      padding: 20,
      alignItems: 'center',
      gap: 8,
      marginBottom: 12,
    },
    emptyTitle: { fontSize: 16, fontWeight: '700' },
    emptyText: { fontSize: 12, lineHeight: 18, textAlign: 'center' },
    sectionTitle: { fontSize: 14, fontWeight: '700', marginTop: 18, marginBottom: 8 },
    input: {
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      marginBottom: 8,
    },
    backInput: { minHeight: 90, lineHeight: 20 },
    retryText: { fontSize: 13, fontWeight: '600' },
    modalRoot: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: 'rgba(0,0,0,0.5)',
    },
    modalPanel: {
      maxHeight: '75%',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 24,
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    modalTitle: { fontSize: 16, fontWeight: '700' },
    modalState: { paddingVertical: 28, alignItems: 'center', gap: 8 },
    noteList: { maxHeight: 420 },
    noteItem: {
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    noteTitle: { fontSize: 14, fontWeight: '600' },
    notePreview: { fontSize: 12, marginTop: 3, lineHeight: 17 },
  });

export default FlashcardReviewScreen;
