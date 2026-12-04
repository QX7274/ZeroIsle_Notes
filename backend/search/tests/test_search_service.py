"""Contract tests for SearchService keyword/vector search."""

import pickle

import numpy as np
from django.test import TestCase

from ..services.search_service import SearchService
from ..mongodb_models import SearchIndex, SearchQuery, SearchResult
from users.mongodb_models import User


def _vec(values):
    return pickle.dumps(np.array(values, dtype='float32'))


class SearchServiceTests(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        SearchIndex.objects.all().delete()
        User.objects.all().delete()
        cls.user = User.objects.create(
            username='testuser', email='test@example.com', password='testpass'
        )
        SearchIndex.objects.create(
            object_id='note1', title='Django note',
            content='A note about the Django web framework.',
            index_type='note', content_type='Note', user=cls.user,
            vector=_vec([0.1, 0.8, 0.1]),
        )
        SearchIndex.objects.create(
            object_id='note2', title='Python note',
            content='A note about Python programming.',
            index_type='note', content_type='Note', user=cls.user,
            vector=_vec([0.8, 0.1, 0.1]),
        )
        SearchIndex.objects.create(
            object_id='task1', title='Django task',
            content='A task related to the Django admin.',
            index_type='knowledge_node', content_type='Task', user=cls.user,
            vector=_vec([0.1, 0.9, 0.2]),
        )

    @classmethod
    def tearDownClass(cls):
        SearchIndex.objects.all().delete()
        SearchQuery.objects.all().delete()
        SearchResult.objects.all().delete()
        User.objects.all().delete()
        super().tearDownClass()

    def setUp(self):
        self.service = SearchService()
        SearchQuery.objects.all().delete()
        SearchResult.objects.all().delete()

    def test_search_by_keyword(self):
        response = self.service.search('Django', self.user)
        ids = [r.get('object_id') for r in response['results']]
        self.assertGreaterEqual(response['total'], 2)
        self.assertIn('note1', ids)
        self.assertIn('task1', ids)

        filtered = self.service.search('Django', self.user, filters={'index_type': 'knowledge_node'})
        self.assertEqual([r.get('object_id') for r in filtered['results']], ['task1'])

    def test_search_by_keyword_no_results(self):
        response = self.service.search('nonexistentterm', self.user)
        self.assertEqual(response['total'], 0)
        self.assertEqual(response['results'], [])

    def test_search_by_vector(self):
        self.service.vector_service.generate_vector = lambda text: np.array([0.1, 0.9, 0.2], dtype='float32')
        response = self.service.search('Django', self.user, use_vector=True)
        ids = [r.get('object_id') for r in response['results']]
        self.assertGreater(len(ids), 0)
        self.assertIn('task1', ids)
        self.assertIn('note1', ids)
        self.assertEqual(SearchQuery.objects.count(), 1)
        self.assertGreaterEqual(SearchResult.objects.count(), 1)
