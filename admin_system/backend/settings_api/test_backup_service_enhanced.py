import os
import json
import hashlib
import tempfile
import shutil
from unittest import TestCase, mock
from bson import ObjectId, json_util

from settings_api.backup_service_enhanced import BackupServiceEnhanced


class BackupServiceEnhancedTests(TestCase):
    """AUD-H-018：让此前未纳入 pytest 门禁的备份服务测试重新可执行。

    旧文件针对的是已经重写掉的 API（_export_collection/_calculate_sha256/
    create_backup 等），长期 100% 失败，实际上从未作为门禁。本文件按当前
    BackupServiceEnhanced 的公开方法重写，覆盖导出/导入/哈希/清单四条主链。
    """

    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.service = BackupServiceEnhanced(backup_dir=self.test_dir)
        self.mock_collection = mock.MagicMock()
        self.mock_collection.name = 'test_collection'
        self.service.db = {'test_collection': self.mock_collection}

    def tearDown(self):
        shutil.rmtree(self.test_dir, ignore_errors=True)

    def test_calculate_file_hash_matches_sha256(self):
        file_path = os.path.join(self.test_dir, 'data.txt')
        with open(file_path, 'wb') as f:
            f.write(b'abc')

        expected = hashlib.sha256(b'abc').hexdigest()
        self.assertEqual(self.service.calculate_file_hash(file_path), expected)

    def test_restore_objectid_in_document(self):
        oid = ObjectId()
        doc = {
            'user_id': str(oid),
            'tags': [str(oid), 'not-an-object-id'],
            'name': 'keep',
        }

        restored = self.service.restore_objectid_in_document(
            doc, fields={'user_id', 'tags'}
        )

        self.assertEqual(restored['user_id'], oid)
        self.assertEqual(restored['tags'][0], oid)
        self.assertEqual(restored['tags'][1], 'not-an-object-id')
        self.assertEqual(restored['name'], 'keep')

    def test_export_collection_batch_batches_and_serializes(self):
        oid = ObjectId()
        docs = [
            {'user_id': oid, 'content': 'doc1'},
            {'user_id': oid, 'content': 'doc2'},
        ]
        cursor = mock.MagicMock()
        cursor.__iter__.return_value = iter(docs)
        self.mock_collection.find.return_value.batch_size.return_value = cursor

        total, files = self.service.export_collection_batch(
            'test_collection', self.test_dir, batch_size=1
        )

        self.assertEqual(total, 2)
        self.assertEqual(len(files), 2)
        with open(files[0], 'r', encoding='utf-8') as f:
            data = json.load(f, object_hook=json_util.object_hook)
        self.assertEqual(data[0]['user_id'], oid)
        cursor.close.assert_called_once()

    def test_import_collection_batch_restores_objectids(self):
        oid = ObjectId()
        file_path = os.path.join(self.test_dir, 'test_collection.json')
        with open(file_path, 'w', encoding='utf-8') as f:
            json.dump([{'user_id': str(oid), 'content': 'doc1'}], f)

        self.mock_collection.insert_many.return_value.inserted_ids = [oid]

        stats = self.service.import_collection_batch(
            'test_collection', [file_path], clear_existing=False
        )

        self.assertEqual(stats['inserted'], 1)
        self.assertEqual(stats['errors'], 0)
        inserted_doc = self.mock_collection.insert_many.call_args[0][0][0]
        self.assertEqual(inserted_doc['user_id'], oid)

    def test_manifest_detects_hash_mismatch(self):
        file_path = os.path.join(self.test_dir, 'data.json')
        with open(file_path, 'w', encoding='utf-8') as f:
            f.write('abcd')

        self.service.create_manifest(
            self.test_dir,
            {'test_collection': {'count': 1, 'files': [file_path]}},
        )
        ok, errors = self.service.verify_manifest(self.test_dir)
        self.assertTrue(ok, errors)

        # 同样长度、不同内容：只会触发哈希不匹配，而不是大小不匹配。
        with open(file_path, 'w', encoding='utf-8') as f:
            f.write('abce')

        ok, errors = self.service.verify_manifest(self.test_dir)
        self.assertFalse(ok)
        self.assertTrue(any('哈希' in error for error in errors))
