import { modalAnimationType } from '../../utils/motion';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
  Modal,
  Text,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useDispatch, useSelector } from 'react-redux';
import {
  search,
  clearSearchResults,
  addToSearchHistory,
  selectSearchResults,
  selectIsLoading,
  selectError,
} from '../../redux/slices/searchSlice';
import {
  SearchResults,
  SearchHistory,
  UnifiedSearchBar,
} from '../../components/search';

/**
 * 搜索屏幕
 * 集成多模态搜索和搜索结果展示
 */
const SearchScreen = ({ navigation, route }) => {
  const themeContext = useTheme();
  const { colors, theme } = useMemo(() => {
    const fallbackColors = {
      primary: '#007AFF',
      text: '#000000',
      textSecondary: '#8E8E93',
      card: '#FFFFFF',
      background: '#F2F2F2',
      border: '#E5E5EA',
    };
    const resolvedColors = themeContext?.colors || fallbackColors;
    return {
      colors: resolvedColors,
      theme: themeContext?.theme || { colors: resolvedColors },
    };
  }, [themeContext]);
  const dispatch = useDispatch();

  // Build styles after colors are available
  const styles = useMemo(() => getStyles(theme, colors), [theme, colors]);


  // 从Redux获取状态
  const results = useSelector(selectSearchResults);
  const isLoading = useSelector(selectIsLoading);
  const error = useSelector(selectError);

  // 本地状态
  const initialQuery = route.params?.query || '';
  const lastSearchRef = useRef(initialQuery ? { query: initialQuery, mode: 'text' } : null);
  const [searchPerformed, setSearchPerformed] = useState(false);
  const [showHistory, setShowHistory] = useState(!initialQuery);
  const [showHelpModal, setShowHelpModal] = useState(false);

  // 清理搜索结果
  useEffect(() => {
    return () => {
      dispatch(clearSearchResults());
    };
  }, [dispatch]);

  // 处理搜索
  const handleSearch = (searchData) => {
    // 记住本次搜索参数，供失败后重试
    lastSearchRef.current = searchData;
    // 添加到搜索历史
    if (searchData.query) {
      dispatch(addToSearchHistory({
        query: searchData.query,
        mode: searchData.mode || 'text',
        timestamp: new Date().toISOString(),
      }));
    }

    // 执行搜索
    dispatch(search(searchData));
    setSearchPerformed(true);
    setShowHistory(false);
  };

  // 处理历史项点击
  const handleHistoryItemPress = (query, mode) => {
    // 执行搜索
    lastSearchRef.current = { query, mode };
    dispatch(search({ query, mode }));
    setSearchPerformed(true);
    setShowHistory(false);
  };

  // 处理搜索失败后的重试
  const handleRetry = () => {
    if (!lastSearchRef.current) {return;}
    dispatch(search(lastSearchRef.current));
  };

  // 处理取消
  const handleCancel = () => {
    navigation.goBack();
  };

  // 处理结果点击
  const handleResultPress = (result) => {
    switch (result.type) {
      case 'note':
        // RISK-NAV-001：NoteDetail 不可达，改跳运行时已登记的 NoteEditor
        navigation.navigate('NoteEditor', { noteId: result.id });
        break;
      case 'tag':
        navigation.navigate('TagNotes', { tagId: result.id, tagName: result.title });
        break;
      case 'knowledge':
        navigation.navigate('NodeDetail', { nodeId: result.id });
        break;
      default:
        break;
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} testID="screen.search">
      {/* 自动化取证锚点：零尺寸、无样式，不参与布局，仅承载页面状态 */}
      <View testID={`state.search.performed.${searchPerformed ? 'true' : 'false'}`} />
      <View testID={`state.search.history.visibility.${showHistory ? 'visible' : 'hidden'}`} />
      <View testID={`state.search.results.visibility.${searchPerformed ? 'visible' : 'hidden'}`} />
      <View testID={`state.search.loading.visibility.${isLoading ? 'visible' : 'hidden'}`} />
      <View testID={`state.search.error.visibility.${error ? 'visible' : 'hidden'}`} />
      <View testID={`state.search.helpModal.visibility.${showHelpModal ? 'visible' : 'hidden'}`} />
      <View testID={`state.search.results.count.${Array.isArray(results) ? results.length : 0}`} />
      <KeyboardAvoidingView
        style={styles.keyboardAvoidingContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : null}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
      >
        <View style={styles.searchContainer}>
          <UnifiedSearchBar
            searchScope="home"
            resultScreenName="SearchResults"
            onSearch={handleSearch}
            onCancel={handleCancel}
            initialQuery={initialQuery}
          />
          <TouchableOpacity
            onPress={() => setShowHelpModal(true)}
            style={styles.helpButton}
            accessibilityRole="button"
            accessibilityLabel="搜索语法帮助"
            testID="action.search.openHelp"
          >
            <Icon name="help-outline" size={24} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        {searchPerformed ? (
          <View style={styles.resultsContainer}>
            <SearchResults
              results={results}
              isLoading={isLoading}
              error={error}
              onRetry={handleRetry}
              onResultPress={handleResultPress}
              navigation={navigation}
            />
          </View>
        ) : showHistory && (
          <View style={styles.historyContainer}>
            <SearchHistory
              onHistoryItemPress={handleHistoryItemPress}
              visible={true}
            />
          </View>
        )}

        <Modal
          visible={showHelpModal}
          transparent={true}
          animationType={modalAnimationType('fade')}
          onRequestClose={() => setShowHelpModal(false)}
        >
          <TouchableOpacity
            style={styles.modalOverlay}
            onPress={() => setShowHelpModal(false)}
            accessible={false}
            testID="action.search.help.close"
          >
            <View
              style={[styles.helpModalContainer, { backgroundColor: colors.card }]}
              testID="modal.search.help"
              accessible
              accessibilityRole="alert"
              accessibilityLabel="搜索语法帮助：可用 is: 限定类型，tag: 限定标签，linked-to: 限定链接笔记。双击关闭"
            >
              <Text style={styles.helpTitle}>高级搜索</Text>
              <Text style={styles.helpText}>可使用以下语法缩小搜索范围：</Text>
              <Text style={styles.helpExample}><Text style={styles.operator}>is:</Text>note、pdf 等类型</Text>
              <Text style={styles.helpExample}><Text style={styles.operator}>tag:</Text>#项目名</Text>
              <Text style={styles.helpExample}><Text style={styles.operator}>linked-to:</Text>[[笔记标题]]</Text>
            </View>
          </TouchableOpacity>
        </Modal>

      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const getStyles = (theme, colors) => StyleSheet.create({
  container: {
    flex: 1,
  },
  keyboardAvoidingContainer: {
    flex: 1,
  },
  searchContainer: {
    padding: 16,
  },
  resultsContainer: {
    flex: 1,
  },
  historyContainer: {
    flex: 1,
  },
  helpButton: {
    marginLeft: 10,
    justifyContent: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  helpModalContainer: {
    width: '80%',
    padding: 20,
    borderRadius: 10,
  },
  helpTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    marginBottom: 15,
  },
  helpText: {
    fontSize: 16,
    marginBottom: 10,
  },
  helpExample: {
    fontSize: 14,
    marginBottom: 5,
  },
  operator: {
    fontWeight: 'bold',
    color: colors.primary,
  },
});

export default SearchScreen;
