"""Contract tests for IndexerService.index_object/remove_index."""

import pickle
from unittest.mock import MagicMock

from django.test import TestCase

from ..services.indexer_service import IndexerService
from ..mongodb_models import SearchIndex
from users.mongodb_models import User


class FakeNote:
    def __init__(self, note_id, title, content, search_text=''):
        self.id = note_id
        self.title = title
        self.content = content
        self.search_text = search_text
        self.tags = []


class IndexerServiceTests(TestCase):
    def setUp(self):
        SearchIndex.objects.all().delete()
        User.objects.all().delete()
        self.user = User.objects.create(
            username='testuser', email='test@example.com', password='testpass'
        )
        self.vector_service = MagicMock()
        self.vector_service.generate_vector.return_value = pickle.dumps('vector')
        self.indexer = IndexerService()
        self.indexer.vector_service = self.vector_service

    def tearDown(self):
        SearchIndex.objects.all().delete()
        User.objects.all().delete()

    def test_index_object_creates_new_index(self):
        note = FakeNote('note-1', 'Title', 'Body')
        index = self.indexer.index_object(note, index_type='note', user=self.user)

        self.assertEqual(SearchIndex.objects.count(), 1)
        self.assertEqual(index.content_type, 'FakeNote')
        self.assertEqual(index.object_id, 'note-1')
        self.assertEqual(index.title, 'Title')
        self.assertEqual(index.content, 'Body')
        self.assertEqual(index.user, self.user)
        self.assertEqual(index.vector, pickle.dumps('vector'))
        self.vector_service.generate_vector.assert_called_once_with('Title', 'Body')

    def test_index_object_updates_existing_index(self):
        note = FakeNote('note-1', 'Title', 'Body')
        self.indexer.index_object(note, index_type='note', user=self.user)

        updated = FakeNote('note-1', 'New title', 'New body')
        self.vector_service.generate_vector.return_value = pickle.dumps('vector-2')
        self.indexer.index_object(updated, index_type='note', user=self.user)

        self.assertEqual(SearchIndex.objects.count(), 1)
        index = SearchIndex.objects.get(object_id='note-1')
        self.assertEqual(index.title, 'New title')
        self.assertEqual(index.content, 'New body')
        self.assertEqual(bytes(index.vector), pickle.dumps('vector-2'))

    def test_note_index_includes_search_text(self):
        """NA-SEARCH-12：分页文本/PDF 批注/附件名聚合文本参与索引与向量生成。"""
        note = FakeNote('note-2', '手写', '正文', '手写识别文本\n批注关键词\n附件名.pdf')
        index = self.indexer.index_object(note, index_type='note', user=self.user)

        self.assertEqual(index.content, '正文\n手写识别文本\n批注关键词\n附件名.pdf')
        self.vector_service.generate_vector.assert_called_once_with(
            '手写', '正文\n手写识别文本\n批注关键词\n附件名.pdf'
        )

    def test_remove_index(self):
        note = FakeNote('note-1', 'Title', 'Body')
        self.indexer.index_object(note, index_type='note', user=self.user)

        self.assertTrue(self.indexer.remove_index(note))
        self.assertEqual(SearchIndex.objects.count(), 0)
        self.assertFalse(self.indexer.remove_index(note))
