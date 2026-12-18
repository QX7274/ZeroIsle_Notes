"""NA-EXT-06：/sync/notes/ 加密写入护栏。

该端点用 pymongo `$set` 绕过 DRF 序列化器，因此必须单独验证：
- 合法信封落库时标题固定占位，正文/索引/标签/附件被清空；
- 信封缺失、明文正文、encryption_key 一律整条 failed，不写库。
"""

import base64
import os
import uuid
from unittest import TestCase
from unittest.mock import MagicMock, patch

from django.utils import timezone

from ..services import sync_service as sync_service_module
from ..services.sync_service import SyncService


def b64(raw):
    return base64.b64encode(raw).decode('ascii')


def make_envelope(note_id):
    return {
        'v': 1,
        'alg': 'aes-256-gcm',
        'note_id': str(note_id),
        'nonce': b64(os.urandom(12)),
        'ciphertext': b64(os.urandom(48)),
        'wrapped_dek': {
            'nonce': b64(os.urandom(12)),
            'ciphertext': b64(os.urandom(48)),
        },
    }


class SyncNotesEncryptionGuardTests(TestCase):
    def setUp(self):
        self.patcher = patch.object(sync_service_module, 'mongodb_service')
        self.mock_mongodb_service = self.patcher.start()
        self.addCleanup(self.patcher.stop)

        self.mock_db = MagicMock()
        self.mock_mongodb_service.db = self.mock_db
        self.mock_mongodb_service.initialized = True
        self.collection = self.mock_db.notes
        self.collection.find.return_value = []
        self.collection.bulk_write.return_value = MagicMock(
            upserted_count=1,
            modified_count=0,
            deleted_count=0,
            matched_count=0,
        )
        self.note_id = uuid.uuid4()

    def _note(self, **overrides):
        note = {
            '_id': str(self.note_id),
            'title': '加密笔记',
            'content': '',
            'is_encrypted': True,
            'encryption_version': 1,
            'encrypted_payload': make_envelope(self.note_id),
            'client_updated_at': timezone.now().isoformat(),
        }
        note.update(overrides)
        return note

    def test_valid_envelope_is_normalized_before_set(self):
        result = SyncService.sync_notes(
            'user-1',
            [self._note()],
            conflict_strategy='client',
        )

        self.assertTrue(result['success'], result)
        self.assertEqual(result['data']['failed'], 0)
        ops = self.collection.bulk_write.call_args[0][0]
        update_set = ops[0]._doc['$set']
        self.assertEqual(update_set['title'], '加密笔记')
        self.assertEqual(update_set['content'], '')
        # 必须显式清空，而不是依赖「请求里没出现」；否则已有明文会留在库里。
        self.assertEqual(update_set['search_text'], '')
        self.assertEqual(update_set['tags'], [])
        self.assertEqual(update_set['attachments'], [])
        self.assertIsNone(update_set['strokeData'])
        self.assertIsNone(update_set['pdfBookmarks'])
        self.assertFalse(update_set['is_public'])
        self.assertTrue(update_set['is_encrypted'])
        self.assertEqual(update_set['encrypted_payload']['note_id'], str(self.note_id))

    def test_plaintext_search_text_fails_without_write(self):
        result = SyncService.sync_notes(
            'user-1',
            [self._note(search_text='明文索引')],
            conflict_strategy='client',
        )

        self.assertEqual(result['data']['failed'], 1)
        self.collection.bulk_write.assert_not_called()

    def test_missing_envelope_fails_without_write(self):
        note = self._note()
        note.pop('encrypted_payload')
        result = SyncService.sync_notes('user-1', [note], conflict_strategy='client')

        self.assertEqual(result['data']['failed'], 1)
        self.collection.bulk_write.assert_not_called()

    def test_plaintext_content_fails_without_write(self):
        result = SyncService.sync_notes(
            'user-1',
            [self._note(content='真实明文正文')],
            conflict_strategy='client',
        )

        self.assertEqual(result['data']['failed'], 1)
        self.collection.bulk_write.assert_not_called()

    def test_uploaded_encryption_key_fails_without_write(self):
        result = SyncService.sync_notes(
            'user-1',
            [self._note(encryption_key='client-secret')],
            conflict_strategy='client',
        )

        self.assertEqual(result['data']['failed'], 1)
        self.collection.bulk_write.assert_not_called()

    def test_plain_note_with_envelope_fails_without_write(self):
        result = SyncService.sync_notes(
            'user-1',
            [
                {
                    '_id': str(self.note_id),
                    'title': '普通笔记',
                    'content': '普通正文',
                    'is_encrypted': False,
                    'encrypted_payload': make_envelope(self.note_id),
                    'client_updated_at': timezone.now().isoformat(),
                }
            ],
            conflict_strategy='client',
        )

        self.assertEqual(result['data']['failed'], 1)
        self.collection.bulk_write.assert_not_called()

    def test_existing_encrypted_note_cannot_be_downgraded_by_plaintext_update(self):
        self.collection.find.return_value = [
            {
                '_id': self.note_id,
                'user': 'user-1',
                'is_encrypted': True,
                'encrypted_payload': make_envelope(self.note_id),
            }
        ]
        result = SyncService.sync_notes(
            'user-1',
            [
                {
                    '_id': str(self.note_id),
                    'title': '明文标题',
                    'content': '明文正文',
                    'is_encrypted': False,
                    'client_updated_at': timezone.now().isoformat(),
                }
            ],
            conflict_strategy='client',
        )

        self.assertEqual(result['data']['failed'], 1)
        self.collection.bulk_write.assert_not_called()

    def test_encrypting_existing_plaintext_note_overwrites_old_plaintext_columns(self):
        self.collection.find.return_value = [
            {
                '_id': self.note_id,
                'user': 'user-1',
                'title': '旧明文标题',
                'content': '旧明文正文',
                'search_text': '旧索引',
                'tags': ['旧标签'],
                'attachments': [{'name': '旧附件.pdf'}],
                'stroke_data': '{"old": true}',
                'is_encrypted': False,
            }
        ]
        result = SyncService.sync_notes(
            'user-1',
            [self._note()],
            conflict_strategy='client',
        )

        self.assertTrue(result['success'], result)
        self.assertEqual(result['data']['failed'], 0)
        update_set = self.collection.bulk_write.call_args[0][0][0]._doc['$set']
        self.assertEqual(update_set['title'], '加密笔记')
        self.assertEqual(update_set['content'], '')
        self.assertEqual(update_set['search_text'], '')
        self.assertEqual(update_set['tags'], [])
        self.assertEqual(update_set['attachments'], [])
        self.assertIsNone(update_set['stroke_data'])
        self.assertTrue(update_set['is_encrypted'])

    def test_pull_notes_never_returns_legacy_encryption_key(self):
        cursor = MagicMock()
        cursor.sort.return_value = cursor
        cursor.limit.return_value = [
            {
                '_id': self.note_id,
                'user': 'user-1',
                'title': '旧笔记',
                'content': '旧正文',
                'encryption_key': 'legacy-secret',
            }
        ]
        self.collection.find.return_value = cursor

        result = SyncService.pull_notes('user-1')

        self.assertTrue(result['success'], result)
        self.assertEqual(len(result['data']['items']), 1)
        self.assertNotIn('encryption_key', result['data']['items'][0])
