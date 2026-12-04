"""Tests for VectorService's current corpus/vector API."""

import os
import pickle
import shutil
import tempfile
from unittest.mock import patch

from django.test import TestCase, override_settings

from ..services.vector_service import VectorService


class VectorServiceTests(TestCase):
    def setUp(self):
        self.tmpdir = tempfile.mkdtemp()
        self.vocab_path = os.path.join(self.tmpdir, 'vector_vocabulary.pkl')
        VectorService._instance = None
        VectorService._vectorizer = None
        VectorService._is_fitted = False
        VectorService._vocabulary_path = None
        self._path_patch = patch.object(
            type(__import__('django.conf').conf.settings),
            'VECTOR_VOCABULARY_PATH',
            self.vocab_path,
            create=True,
        )
        self._path_patch.start()
        self.service = VectorService()

    def tearDown(self):
        self._path_patch.stop()
        VectorService._instance = None
        VectorService._vectorizer = None
        VectorService._is_fitted = False
        VectorService._vocabulary_path = None
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def test_singleton(self):
        self.assertIs(VectorService(), self.service)

    def test_generate_vector_requires_fitted_vocabulary(self):
        self.assertFalse(self.service.is_fitted())
        self.assertIsNone(self.service.generate_vector('title', 'content'))
        self.assertEqual(self.service.get_vocabulary_size(), 0)

    def test_fit_corpus_persists_vocabulary(self):
        fitted = self.service.fit_corpus(
            ['django web framework', 'python programming', 'django admin task']
        )
        self.assertTrue(fitted)
        self.assertTrue(self.service.is_fitted())
        self.assertGreater(self.service.get_vocabulary_size(), 0)
        self.assertTrue(os.path.exists(self.vocab_path))

    def test_generate_vector_serializes_sparse_matrix(self):
        self.service.fit_corpus(['django web framework', 'python programming'])
        vector = self.service.generate_vector('django', 'web framework')
        self.assertIsInstance(vector, bytes)
        matrix = pickle.loads(vector)
        self.assertEqual(matrix.shape[0], 1)
        self.assertGreater(matrix.shape[1], 0)

    def test_generate_vector_empty_text(self):
        self.service.fit_corpus(['django web framework'])
        self.assertIsNone(self.service.generate_vector('', ''))

    def test_calculate_similarity(self):
        self.service.fit_corpus(
            ['django web framework', 'python programming language', 'cooking recipes']
        )
        a = self.service.generate_vector('django', 'web framework')
        b = self.service.generate_vector('django', 'web framework')
        c = self.service.generate_vector('cooking', 'recipes')
        self.assertAlmostEqual(self.service.calculate_similarity(a, b), 1.0, places=5)
        self.assertLess(self.service.calculate_similarity(a, c), 0.5)
        self.assertEqual(self.service.calculate_similarity(None, a), 0.0)
        self.assertEqual(self.service.calculate_similarity(a, b'broken'), 0.0)

    def test_vocabulary_reloaded_by_new_instance(self):
        self.service.fit_corpus(['django web framework', 'python programming'])
        VectorService._instance = None
        reloaded = VectorService()
        self.assertTrue(reloaded.is_fitted())
        self.assertGreater(reloaded.get_vocabulary_size(), 0)
        self.assertIsInstance(reloaded.generate_vector('django', 'framework'), bytes)
