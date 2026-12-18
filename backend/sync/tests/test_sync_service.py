import unittest
from unittest.mock import MagicMock, patch
from datetime import timedelta
import uuid

from django.utils import timezone

# Mock Django settings
from django.conf import settings
if not settings.configured:
    settings.configure()

# 当前实现 SyncService 全部为 staticmethod，依赖模块级 mongodb_service 单例；
# 原用例针对已不存在的实例化 API（SyncService(mongodb_service=...) / sync_documents / sync_deleted_documents /
# total_new 等结果键），这里按当前契约重写：patch 模块级 mongodb_service，调用 SyncService.sync_notes(...)，
# 保留每个用例的原场景意图（新增写入、server/client/latest 冲突策略、删除），断言强度不降低。
from ..services import sync_service as sync_service_module
from ..services.sync_service import SyncService


class SyncServiceTests(unittest.TestCase):

    def setUp(self):
        """Set up mocks for MongoDBService and its collection."""
        self.patcher = patch.object(sync_service_module, 'mongodb_service')
        self.mock_mongodb_service = self.patcher.start()
        self.addCleanup(self.patcher.stop)

        self.mock_db = MagicMock()
        self.mock_mongodb_service.db = self.mock_db
        self.mock_mongodb_service.initialized = True

        self.mock_collection = self.mock_db.notes
        self.mock_collection.find.return_value = []
        self._set_bulk_result()

    def _set_bulk_result(self, upserted=0, modified=0, deleted=0, matched=0):
        """配置 bulk_write 返回值（对应 upsert 插入 / 修改 / 删除 / 命中数量）。"""
        self.mock_collection.bulk_write.return_value = MagicMock(
            upserted_count=upserted,
            modified_count=modified,
            deleted_count=deleted,
            matched_count=matched,
        )

    def test_sync_documents_new_client_docs(self):
        """Test syncing new documents from the client."""
        client_docs = [
            {
                '_id': str(uuid.uuid4()),
                'title': 'new doc 1',
                'client_updated_at': timezone.now().isoformat(),
            },
        ]

        self.mock_collection.find.return_value = []
        self._set_bulk_result(upserted=1)

        result = SyncService.sync_notes('test_user', client_docs)

        self.assertTrue(result['success'])
        self.assertEqual(result['data']['created'], 1)
        self.assertEqual(result['data']['updated'], 0)
        self.mock_collection.bulk_write.assert_called_once()
        operations = self.mock_collection.bulk_write.call_args[0][0]
        self.assertEqual(len(operations), 1)
        # 当前实现统一走 UpdateOne(..., upsert=True)（新文档即 upsert 插入）
        self.assertEqual(operations[0].__class__.__name__, 'UpdateOne')
        self.assertTrue(getattr(operations[0], '_upsert', False), '新文档应通过 upsert 写入')
        self.assertEqual(operations[0]._filter['user'], 'test_user')
        self.assertEqual(result['data']['details'][0]['decision'], 'upsert')

    def test_sync_documents_conflict_resolution_server_wins(self):
        """Test conflict resolution with 'server' strategy (client changes are rejected)."""
        doc_id = uuid.uuid4()
        server_time = timezone.now()
        client_time = server_time - timedelta(hours=1)  # Client is older

        client_docs = [
            {'_id': str(doc_id), 'title': 'client version', 'client_updated_at': client_time.isoformat()}
        ]
        server_docs = [
            {'_id': doc_id, 'title': 'server version', 'updated_at': server_time}
        ]

        self.mock_collection.find.return_value = server_docs

        result = SyncService.sync_notes('test_user', client_docs, conflict_strategy='server')

        self.assertTrue(result['success'])
        self.assertEqual(result['data']['conflicts'], 1)
        self.assertEqual(result['data']['updated'], 0)
        # No bulk write should happen as the conflict is rejected
        self.mock_collection.bulk_write.assert_not_called()
        details = result['data']['details']
        self.assertEqual(len(details), 1)
        self.assertEqual(details[0]['status'], 'conflict_ignored')
        self.assertEqual(details[0]['decision'], 'ignore_client')
        # RISK-BE-009：本地改动未被采纳才计 conflict，且 details 给出原因
        self.assertTrue(details[0]['conflict'])
        self.assertTrue(details[0]['diverged'])
        self.assertEqual(details[0]['reason'], 'client_change_not_applied')

    def test_sync_documents_conflict_resolution_client_wins(self):
        """Test conflict resolution with 'client' strategy (client changes are forced)."""
        doc_id = uuid.uuid4()
        server_time = timezone.now()
        client_time = server_time - timedelta(hours=1)

        client_docs = [
            {'_id': str(doc_id), 'title': 'client version', 'client_updated_at': client_time.isoformat()}
        ]
        server_docs = [
            {'_id': doc_id, 'title': 'server version', 'updated_at': server_time}
        ]

        self.mock_collection.find.return_value = server_docs
        self._set_bulk_result(modified=1, matched=1)

        result = SyncService.sync_notes('test_user', client_docs, conflict_strategy='client')

        self.assertTrue(result['success'])
        # RISK-BE-009：客户端最终覆盖成功 = 本地改动被采纳 => conflicts 为 0（属于「已解决的分歧」）
        self.assertEqual(result['data']['conflicts'], 0)
        self.assertEqual(result['data']['updated'], 1)
        self.assertEqual(result['data']['unchanged'], 0)
        self.mock_collection.bulk_write.assert_called_once()
        operations = self.mock_collection.bulk_write.call_args[0][0]
        self.assertEqual(operations[0].__class__.__name__, 'UpdateOne')
        self.assertEqual(operations[0]._filter['_id'], doc_id)
        details = result['data']['details']
        self.assertEqual(details[0]['status'], 'processed')
        self.assertFalse(details[0]['conflict'])
        self.assertTrue(details[0]['diverged'])
        self.assertEqual(details[0]['resolution'], 'client_wins')

    def test_sync_documents_conflict_resolution_latest_wins(self):
        """Test conflict resolution where the latest timestamp wins."""
        doc_id = uuid.uuid4()
        server_time = timezone.now()
        client_time = server_time + timedelta(hours=1)  # Client is newer

        client_docs = [
            {'_id': str(doc_id), 'title': 'newer client version', 'client_updated_at': client_time.isoformat()}
        ]
        server_docs = [
            {'_id': doc_id, 'title': 'older server version', 'updated_at': server_time}
        ]

        self.mock_collection.find.return_value = server_docs
        self._set_bulk_result(modified=1, matched=1)

        result = SyncService.sync_notes('test_user', client_docs, conflict_strategy='latest')

        self.assertTrue(result['success'])
        # RISK-BE-009：latest 且客户端较新 => 采纳本地改动 => conflicts 为 0
        self.assertEqual(result['data']['conflicts'], 0)
        self.assertEqual(result['data']['updated'], 1)
        self.mock_collection.bulk_write.assert_called_once()
        operations = self.mock_collection.bulk_write.call_args[0][0]
        self.assertEqual(operations[0].__class__.__name__, 'UpdateOne')
        self.assertTrue(getattr(operations[0], '_upsert', False))
        details = result['data']['details']
        self.assertEqual(details[0]['status'], 'processed')
        self.assertFalse(details[0]['conflict'])
        self.assertTrue(details[0]['diverged'])
        self.assertEqual(details[0]['resolution'], 'client_wins')

    def test_sync_deleted_docs(self):
        """删除操作必须与 DRF DELETE 一致：软删除（保留回收站数据）。"""
        doc_id_to_delete = uuid.uuid4()
        deleted_docs = [{'_id': str(doc_id_to_delete), '_operation': 'delete'}]

        self._set_bulk_result(modified=1, matched=1)

        result = SyncService.sync_notes('test_user', deleted_docs)

        self.assertTrue(result['success'])
        self.assertEqual(result['data']['deleted'], 1)
        self.assertEqual(result['data']['updated'], 0)
        self.mock_collection.bulk_write.assert_called_once()
        operations = self.mock_collection.bulk_write.call_args[0][0]
        self.assertEqual(len(operations), 1)
        self.assertEqual(operations[0].__class__.__name__, 'UpdateOne')
        self.assertEqual(operations[0]._filter, {'_id': doc_id_to_delete, 'user': 'test_user'})
        set_fields = operations[0]._doc['$set']
        self.assertTrue(set_fields['is_deleted'])
        self.assertIsNotNone(set_fields['deleted_at'])
        self.assertEqual(result['data']['details'][0]['status'], 'deleted')

    def test_sync_permanent_delete_docs(self):
        """回收站「彻底删除」是唯一允许硬删的同步操作。"""
        doc_id_to_delete = uuid.uuid4()
        docs = [{'_id': str(doc_id_to_delete), '_operation': 'permanent_delete'}]

        self._set_bulk_result(deleted=1)

        result = SyncService.sync_notes('test_user', docs)

        self.assertTrue(result['success'])
        self.assertEqual(result['data']['deleted'], 1)
        operations = self.mock_collection.bulk_write.call_args[0][0]
        self.assertEqual(operations[0].__class__.__name__, 'DeleteOne')
        self.assertEqual(operations[0]._filter, {'_id': doc_id_to_delete, 'user': 'test_user'})
        self.assertEqual(result['data']['details'][0]['status'], 'permanently_deleted')


if __name__ == '__main__':
    unittest.main()
