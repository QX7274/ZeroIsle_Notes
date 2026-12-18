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

from notes.mongodb_models import Category, Note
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

    def test_sync_notes_normalizes_type_and_persists_archive_attachments(self):
        """客户端 type 必须落成 note_type，归档/置顶/附件不能丢。"""
        user = self._make_user()
        note_id = uuid.uuid4()

        result = SyncService.sync_notes(
            str(user.id),
            [
                {
                    'id': str(note_id),
                    'title': '画布',
                    'content': '',
                    'type': 'canvas',
                    'is_archived': True,
                    'is_pinned': True,
                    'attachments': [{'_id': 'att-1', 'name': '附件.png', 'type': 'image'}],
                }
            ],
        )

        self.assertTrue(result['success'])
        document = self.db.notes.find_one({'_id': note_id})
        self.assertEqual(document.get('note_type'), 'canvas')
        self.assertNotIn('type', document)
        self.assertTrue(document.get('is_archived'))
        self.assertTrue(document.get('is_pinned'))
        self.assertEqual(document.get('attachments')[0]['name'], '附件.png')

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

        # 修复契约：任一条目失败时 success 必须为 False，否则只判 success 的
        # 客户端会把非法 id 当成“已同步”并从离线队列清除。
        self.assertFalse(result['success'])
        self.assertFalse(result['partial'])
        self.assertEqual(result['errors'][0]['code'], 'SYNC_ALL_FAILED')
        data = result['data']
        self.assertEqual(data['failed'], 1)
        self.assertEqual(data['created'], 0)
        self.assertEqual(data['updated'], 0)
        self.assertTrue(any(d['status'] == 'failed' for d in data['details']))

        # 关键断言：非法 id 绝不产生新文档（修复前会随机生成 ObjectId 并 upsert 出孤儿文档）
        self.assertEqual(Note.objects.count(), before_model)
        self.assertEqual(self.db.notes.count_documents({}), before_raw)

    def test_sync_notes_partial_failure_is_not_reported_as_success(self):
        """一条合法 + 一条非法：合法条目落库，但整体 success=False、partial=True。"""
        user = self._make_user()
        valid_id = str(uuid.uuid4())
        before_raw = self.db.notes.count_documents({})

        result = SyncService.sync_notes(
            str(user.id),
            [
                {
                    '_id': valid_id,
                    'title': 'valid note',
                    'content': 'ok',
                    'client_updated_at': '2026-01-01T00:00:00+00:00',
                },
                {
                    '_id': 'not-a-valid-uuid',
                    'title': 'bad note',
                    'content': 'bad',
                    'client_updated_at': '2026-01-01T00:00:00+00:00',
                },
            ],
        )

        self.assertFalse(result['success'])
        self.assertTrue(result['partial'])
        self.assertEqual(result['data']['failed'], 1)
        self.assertEqual(result['data']['created'], 1)
        self.assertEqual(result['errors'][0]['code'], 'SYNC_PARTIAL_FAILED')
        self.assertEqual(self.db.notes.count_documents({}), before_raw + 1)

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

    def test_sync_notes_drops_unknown_client_fields(self):
        """NA-SYNC-17：本地路径/同步标记等未知字段不得原样写入服务端文档。"""
        user = self._make_user()
        note_id = uuid.uuid4()

        result = SyncService.sync_notes(str(user.id), [{
            '_id': str(note_id),
            'title': '白名单',
            'content': '正文',
            'local_path': '/tmp/secret-local-path',
            'is_synced': True,
            'client_op_id': 'op-123',
        }])

        self.assertTrue(result['success'], result)
        doc = self.db.notes.find_one({'_id': note_id})
        self.assertIsNotNone(doc)
        self.assertEqual(doc['title'], '白名单')
        for forbidden in ('local_path', 'is_synced', 'client_op_id'):
            self.assertNotIn(forbidden, doc)

    def test_sync_notes_keeps_pdf_bookmarks(self):
        """NA-DATA-09：PDF 书签（含删除墓碑）必须随笔记上行原样落库。"""
        user = self._make_user()
        note_id = uuid.uuid4()
        bookmarks = (
            '[{"id":"bm-1","name":"第一章","page":2,"offsetY":50},'
            '{"id":"bm-2","name":"已删除","page":3,"offsetY":0,'
            '"deleted":true,"deletedAt":"2026-12-10T00:00:00.000Z"}]'
        )

        result = SyncService.sync_notes(str(user.id), [{
            '_id': str(note_id),
            'title': 'PDF 笔记',
            'content': '',
            'pdfBookmarks': bookmarks,
        }])

        self.assertTrue(result['success'], result)
        doc = self.db.notes.find_one({'_id': note_id})
        self.assertIsNotNone(doc)
        self.assertEqual(doc['pdfBookmarks'], bookmarks)

    def test_sync_notes_keeps_structured_content_and_file_metadata(self):
        """NA-FILE-08 / 分页 / 画布：离线重放不得丢弃结构化内容与阅读位置。"""
        user = self._make_user()
        note_id = uuid.uuid4()
        structured = {
            'pages': '[{"page":1,"elements":[]}]',
            'strokeData': '{"strokes":[[0,0,1,1]]}',
            'viewport': '{"scale":1.25,"offsetX":10,"offsetY":20}',
            'canvasStyle': '{"background":"grid"}',
            'noteStyle': '{"font":"serif"}',
            'pageStyle': '{"margin":24}',
            'pdfAnnotations': '[{"id":"a1","type":"highlight","page":2}]',
            'pdfBookmarks': '[{"id":"bm-1","name":"第一章","page":2}]',
            'pdfCurrentPage': 3,
            'pdfTotalPages': 12,
            'pdfScale': 1.5,
            'currentPage': 2,
            'totalPages': 5,
            'file_name': '手册.pdf',
            'file_type': 'pdf',
            'original_file_name': 'manual.pdf',
            'viewer_type': 'pdf',
            'original_type': 'pdf',
        }

        result = SyncService.sync_notes(str(user.id), [{
            '_id': str(note_id),
            'title': '结构化笔记',
            'content': '',
            **structured,
        }])

        self.assertTrue(result['success'], result)
        doc = self.db.notes.find_one({'_id': note_id})
        self.assertIsNotNone(doc)
        for key, expected in structured.items():
            self.assertEqual(doc.get(key), expected, key)

        pulled = SyncService.pull_notes(str(user.id))
        self.assertTrue(pulled['success'], pulled)
        item = next(
            (entry for entry in pulled['data']['items'] if entry['_id'] == str(note_id)),
            None,
        )
        self.assertIsNotNone(item)
        for key, expected in structured.items():
            self.assertEqual(item.get(key), expected, key)

    def test_sync_notes_persists_owned_category_reference(self):
        """NA-ORG-08：category 必须是用户自己的 UUID，且能被 pull_notes 回传。"""
        user = self._make_user()
        category = Category(user=user, name='工作').save()
        note_id = uuid.uuid4()

        result = SyncService.sync_notes(str(user.id), [{
            '_id': str(note_id),
            'title': '分类笔记',
            'content': '内容',
            'category': str(category.id),
        }])

        self.assertTrue(result['success'], result)
        doc = self.db.notes.find_one({'_id': note_id})
        self.assertIsNotNone(doc)
        self.assertEqual(doc.get('category'), category.id)

        pulled = SyncService.pull_notes(str(user.id))
        self.assertTrue(pulled['success'], pulled)
        item = next(
            (entry for entry in pulled['data']['items'] if entry['_id'] == str(note_id)),
            None,
        )
        self.assertIsNotNone(item)
        self.assertEqual(str(item.get('category')), str(category.id))

    def test_sync_notes_accepts_category_id_alias(self):
        """DRF 客户端字段名是 category_id；sync 侧应兼容并落成 category 引用。"""
        user = self._make_user()
        category = Category(user=user, name='资料').save()
        note_id = uuid.uuid4()

        result = SyncService.sync_notes(str(user.id), [{
            '_id': str(note_id),
            'title': '别名分类',
            'content': '',
            'category_id': str(category.id),
        }])

        self.assertTrue(result['success'], result)
        doc = self.db.notes.find_one({'_id': note_id})
        self.assertEqual(doc.get('category'), category.id)
        self.assertNotIn('category_id', doc)

    def test_sync_notes_drops_other_users_category(self):
        """不能把别人的分类 UUID 挂到自己笔记上（越权引用直接丢弃）。"""
        user = self._make_user()
        other = MongoUser(username='category_owner_2', password='!unusable-password-hash').save()
        foreign_category = Category(user=other, name='他人分类').save()
        note_id = uuid.uuid4()

        result = SyncService.sync_notes(str(user.id), [{
            '_id': str(note_id),
            'title': '越权分类',
            'content': '',
            'category': str(foreign_category.id),
        }])

        self.assertTrue(result['success'], result)
        doc = self.db.notes.find_one({'_id': note_id})
        self.assertIsNotNone(doc)
        self.assertIsNone(doc.get('category'))

    def test_sync_notes_explicit_null_category_clears_reference(self):
        """显式 category: null 表示取消分类，不能被当成「未携带」保留旧值。"""
        user = self._make_user()
        category = Category(user=user, name='待移除').save()
        note_id = uuid.uuid4()
        Note(id=note_id, title='旧分类', content='', user=user, category=category).save()

        result = SyncService.sync_notes(str(user.id), [{
            '_id': str(note_id),
            'title': '旧分类',
            'content': '',
            'category': None,
        }])

        self.assertTrue(result['success'], result)
        doc = self.db.notes.find_one({'_id': note_id})
        self.assertIsNone(doc.get('category'))

class SyncNotesLegacyUuidCompatibilityTests(TestCase):
    """真实 Mongo 验收发现的兼容回归：Binary(subtype 3) 用户/默认字段/异常字节串。"""

    def test_coerce_uuid_and_to_string_handle_binary_and_repr(self):
        from bson.binary import Binary

        raw = uuid.uuid4()
        legacy = Binary(raw.bytes, 3)
        assert SyncService._coerce_uuid(raw) == raw
        assert SyncService._coerce_uuid(str(raw)) == raw
        assert SyncService._coerce_uuid(legacy) == raw
        assert SyncService._coerce_uuid(str(legacy)) == raw
        assert SyncService._uuid_to_string(legacy) == str(raw)
        assert SyncService._uuid_to_string(raw) == str(raw)

    def test_request_user_id_normalizes_binary_and_uuid(self):
        from types import SimpleNamespace
        from bson.binary import Binary
        from sync.views import _request_user_id

        raw = uuid.uuid4()
        assert _request_user_id(SimpleNamespace(user=SimpleNamespace(id=raw))) == str(raw)
        assert _request_user_id(SimpleNamespace(user=SimpleNamespace(id=Binary(raw.bytes, 3)))) == str(raw)
        assert _request_user_id(SimpleNamespace(user=SimpleNamespace(id=str(raw)))) == str(raw)

class SyncNotesInsertDefaultsTests(TestCase):
    """sync_notes 新文档必须带 is_deleted 等默认字段，否则 DRF queryset 查不到。"""

    def setUp(self):
        reset_mongo_test_data()
        self.addCleanup(reset_mongo_test_data)
        self.db = get_db()
        self.patcher = patch.object(sync_service_module, 'mongodb_service')
        self.mock_service = self.patcher.start()
        self.addCleanup(self.patcher.stop)
        self.mock_service.db = self.db
        self.mock_service.initialized = True

    def test_new_sync_note_is_visible_to_drf_queryset_with_is_deleted_false(self):
        user = MongoUser(username='sync_defaults_user', password='!unusable-password-hash').save()
        note_id = uuid.uuid4()
        result = SyncService.sync_notes(str(user.id), [{
            '_id': str(note_id),
            'title': 'sync defaults',
            'content': 'x',
            'type': 'text',
        }])
        self.assertTrue(result['success'], result)
        doc = self.db.notes.find_one({'_id': note_id})
        self.assertIs(doc.get('is_deleted'), False)
        self.assertIs(doc.get('is_archived'), False)
        self.assertIs(doc.get('is_encrypted'), False)
        self.assertIsNotNone(Note.objects(id=note_id, user=user, is_deleted=False).first())
