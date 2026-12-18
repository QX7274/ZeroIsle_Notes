/**
 * 分类管理页（NA-ORG-03/04/06/07）
 *
 * 历史缺陷：
 * - 页面自建「添加」按钮放在 headerRight，却与页面导航配置不一致，入口不可见；
 * - 又额外挂了一个 onSave 只关闭弹窗的 CategoryEditor，用户输入被直接丢弃。
 *
 * 现在创建/编辑统一由 CategoryManager 内的编辑器承担（工具栏「+」与长按菜单），
 * 本页只负责搜索、选择分类并把 categoryId 交给首页筛选。
 */

import React, { useState, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDispatch } from 'react-redux';
import { UnifiedSearchBar } from '../../components/search';
import { useTheme } from '../../context/ThemeContext';
import { CategoryManager } from '../../components/category';

import {
  fetchCategories,
  setCurrentCategory,
} from '../../redux/slices/categorySlice';

const CategoryScreen = ({ navigation }) => {
  const dispatch = useDispatch();
  const { colors } = useTheme();

  const [searchQuery, setSearchQuery] = useState('');

  // 加载分类数据
  useEffect(() => {
    dispatch(fetchCategories());
  }, [dispatch]);

  // 处理分类选择：把 categoryId/categoryName 交给首页做真实过滤（NA-ORG-06）。
  const handleSelectCategory = category => {
    dispatch(setCurrentCategory(category));
    navigation.navigate('HomeStack', {
      screen: 'Home',
      params: {
        categoryId: category.id || category._id,
        categoryName: category.name,
      },
    });
  };

  // 处理搜索结果
  const handleSearch = results => {
    if (results && results.length > 0) {
      navigation.navigate('SearchResults', { results, source: 'category' });
    }
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      testID="screen.categories"
    >
      <View style={styles.searchContainer}>
        <UnifiedSearchBar
          searchScope="category"
          resultScreenName="SearchResults"
          onSearch={handleSearch}
          initialQuery={searchQuery}
          onCancel={() => setSearchQuery('')}
          onFocus={() => {}}
          placeholder="搜索分类..."
        />
      </View>

      <CategoryManager onCategorySelect={handleSelectCategory} />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
});

export default CategoryScreen;
