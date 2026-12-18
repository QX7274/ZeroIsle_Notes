import { modalAnimationType } from '../../utils/motion';
import React, { useState, useEffect } from 'react';
import { View, Modal, TextInput, FlatList, TouchableOpacity, StyleSheet } from 'react-native';
import { useTheme } from '../../context/ThemeContext';
import { Text } from './Typography';
import realmService from '../../services/database/realmService';
import { buildBlockIndex } from '../../utils/markdownBlockUtils';

const BlockReferenceModal = ({ visible, onClose, onSelectBlock }) => {
  const { theme } = useTheme();
  const styles = getStyles(theme);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);

  useEffect(() => {
    if (!visible) {
      setResults([]);
      setQuery('');
      return;
    }
    if (query.length > 2) {
      const searchBlocks = async () => {
        const realm = await realmService.getRealm();
        const allNotes = realm.objects('Note');
        const searchResults = [];
        const normalizedQuery = query.toLowerCase();

        allNotes.forEach(note => {
          if (!note.content) {
            return;
          }
          // NA-EDIT-04：块索引由正文派生，不依赖 ^id 标记，旧标记仍兼容。
          buildBlockIndex(note.content, String(note._id)).forEach(block => {
            if (block.content.toLowerCase().includes(normalizedQuery)) {
              searchResults.push({
                id: block.id,
                noteId: String(note._id),
                content: block.content,
                noteTitle: note.title,
              });
            }
          });
        });
        setResults(searchResults);
      };
      searchBlocks();
    } else {
      setResults([]);
    }
  }, [query, visible]);

  const renderItem = ({ item }) => (
    <TouchableOpacity
      style={styles.resultItem}
      onPress={() => onSelectBlock(item.id)}
      accessibilityRole="button"
      accessibilityLabel={`引用块 ${item.content}`}
      testID={`item.blockReference.${item.noteId}.${item.id}`}
    >
      <Text style={styles.resultContent}>{item.content}</Text>
      <Text style={styles.resultNoteTitle}>来自：{item.noteTitle}</Text>
    </TouchableOpacity>
  );

  return (
    <Modal visible={visible} transparent={true} animationType={modalAnimationType('slide')} onRequestClose={onClose}>
      <View style={styles.modalContainer}>
        <View style={[styles.modalContent, { backgroundColor: theme.colors.card }]}>
          <TextInput
            style={styles.searchInput}
            placeholder="搜索要引用的段落..."
            placeholderTextColor={theme.colors.textSecondary}
            value={query}
            onChangeText={setQuery}
            autoFocus
            accessibilityLabel="搜索块引用"
            testID="input.blockReference.search"
          />
          <FlatList
            data={results}
            renderItem={renderItem}
            keyExtractor={(item) => `${item.noteId}-${item.id}`}
            ListEmptyComponent={
              <Text style={styles.emptyText} testID="state.blockReference.empty">
                没有找到可引用的段落。
              </Text>
            }
          />
        </View>
      </View>
    </Modal>
  );
};

const getStyles = (theme) => StyleSheet.create({
  modalContainer: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  modalContent: {
    height: '50%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
  },
  searchInput: {
    fontSize: 18,
    color: theme.colors.text,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    marginBottom: 15,
    paddingBottom: 10,
  },
  resultItem: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  resultContent: {
    fontSize: 16,
    color: theme.colors.text,
  },
  resultNoteTitle: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    marginTop: 4,
  },
  emptyText: {
    textAlign: 'center',
    marginTop: 20,
    color: theme.colors.textSecondary,
  },
});

export default BlockReferenceModal;

