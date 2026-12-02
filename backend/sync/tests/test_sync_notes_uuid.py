"""notes 同步与 MongoEngine 模型一致性集成测试（UUID 主键 / user 引用）。

背景：sync_service 的 notes 分支历史上用原生 pymongo 以 ``user_id`` 字段查询、
并把笔记 id 转成 bson.ObjectId（无法解析时还随机生成新 ObjectId），与
``notes`` 模型（backend/notes/mongodb_models/note.py:17 ``id = UUIDField(primary_key=True)``、
``user = ReferenceField(User)``）完全不一致，导致永远查不到数据、还可能产生孤儿文档。

本文件用真实 MongoEngine ``Note`` / ``MongoUser`` 造数据（mongomock 后端），断言修复后的行为：
- ``pull_notes`` 能查到该用户的笔记，且 UUID id 原样（字符串）返回；
- ``sync_notes`` 收到非法（非 UUID）id 时记 failed，且数据库前后文档数不变（不产生新文档）。
"""

import uuid
from unittest import TestCase
from unittest.mock import patch

from mongoengine.connection import get_db

from notes.mongodb_models import Note
from notes.tests.helpers import reset_mongo_test_data
from users.mongodb_models import User as MongoUser

from ..services import sync_service as sync_service_module
from ..services.sync_service import SyncService


class SyncNotesUuidIntegrationTests(TestCase):
    """notes 同步与 UUID 模型一致性的端到端断言（mock 掉单例，改用 mongoengine 的真实 db）。"""

    def setUp(self):
        # 用例隔离：清掉 mongoengine 集合，避免唯一索引冲突 / 跨用例脏数据
        reset_mongo_test_data()
        self.addCleanup(reset_mongo_test_data)

        # 用 mongoengine 实际连接的 mongomock 数据库替换 mongodb_service.db，
        # 这样 sync_service 里的原生 pymongo 查询与 MongoEngine 写入落在同一库。
        self.db = get_db()
        self.patcher = patch.object(sync_service_module, 'mongodb_service')
        self.mock_service = self.patcher.start()
        self.addCleanup(self.patcher.stop)
        self.mock_service.db = self.db
        self.mock_service.initialized = True

    def _make_user(self):
        return MongoUser(username='uuid_note_user', password='!unusable-password-hash').save()

    def test_pull_notes_returns_user_notes_with_uuid_id(self):
        """pull_notes 能按 user 字段查到该用户笔记，UUID id 原样（字符串）返回。"""
        user = self._make_user()
        note = Note(title='hello', content='world', user=user).save()

        result = SyncService.pull_notes(str(user.id))

        self.assertTrue(result['success'])
        items = result['data']['items']
        ids = [item['_id'] for item in items]
        self.assertIn(str(note.id), ids, f'未查到该用户笔记，实际返回: {ids}')

        pulled = next(item for item in items if item['_id'] == str(note.id))
        # 返回的 _id 是字符串且能解析回原 UUID（"UUID id 原样返回"）
        self.assertEqual(uuid.UUID(pulled['_id']), note.id)

    def test_pull_notes_does_not_leak_other_users_notes(self):
        """pull_notes 只返回目标用户的笔记（user 过滤生效）。"""
        user = self._make_user()
        other = MongoUser(username='other_user', password='!unusable-password-hash').save()
        Note(title='mine', content='x', user=user).save()
        Note(title='theirs', content='y', user=other).save()

        result = SyncService.pull_notes(str(user.id))

        self.assertTrue(result['success'])
        titles = [item.get('title') for item in result['data']['items']]
        self.assertIn('mine', titles)
        self.assertNotIn('theirs', titles)

    def test_sync_notes_invalid_id_marks_failed_and_creates_no_document(self):
        """非法（非 UUID）id 记 failed，且不产生任何新文档（前后 count 比对）。"""
        user = self._make_user()
        before_model = Note.objects.count()
        before_raw = self.db.notes.count_documents({})

        result = SyncService.sync_notes(
            str(user.id),
            [
                {
                    '_id': 'not-a-valid-uuid',
                    'title': 'bad note',
                    'content': 'bad content',
                    'client_updated_at': '2026-01-01T00:00:00+00:00',
                }
            ],
        )

        self.assertTrue(result['success'])
        data = result['data']
        self.assertEqual(data['failed'], 1)
        self.assertEqual(data['created'], 0)
        self.assertEqual(data['updated'], 0)
        self.assertTrue(any(d['status'] == 'failed' for d in data['details']))

        # 关键断言：非法 id 绝不产生新文档（修复前会随机生成 ObjectId 并 upsert 出孤儿文档）
        self.assertEqual(Note.objects.count(), before_model)
        self.assertEqual(self.db.notes.count_documents({}), before_raw)

    def test_sync_notes_valid_uuid_id_is_written_and_queryable_by_user(self):
        """合法 UUID id 正常 upsert，之后能被 pull_notes 按 user 查到（id 原样）。"""
        user = self._make_user()
        note_id = str(uuid.uuid4())
        payload = [
            {
                '_id': note_id,
                'title': 'synced note',
                'content': 'synced content',
                'client_updated_at': '2026-01-01T00:00:00+00:00',
            }
        ]

        sync_result = SyncService.sync_notes(str(user.id), payload)
        self.assertTrue(sync_result['success'])
        self.assertEqual(sync_result['data']['failed'], 0)

        pull_result = SyncService.pull_notes(str(user.id))
        self.assertTrue(pull_result['success'])
        ids = [item['_id'] for item in pull_result['data']['items']]
        self.assertIn(note_id, ids)
