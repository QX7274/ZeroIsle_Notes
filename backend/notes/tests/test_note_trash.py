"""回收站契约（NA-HOME-07）：已删除列表 / 恢复 / 彻底删除。

覆盖：
- 回收站只返回当前用户已软删除的笔记；
- 恢复幂等，恢复后回到正常列表；
- 彻底删除只允许已删除笔记，且真正移除文档；
- 其他用户的回收站笔记不可见、不可恢复、不可彻底删除。
"""

import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Note

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


class NoteTrashTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.client = APIClient()
        self.user = User.objects.create_user(
            username='trashuser', email='trash@example.com', password='testpassword'
        )
        self.client.force_authenticate(user=self.user)
        self.mongo_user = mongo_user_for(self.user)

    def tearDown(self):
        Note.objects(user=self.mongo_user).delete()

    def _create_note(self, *, is_deleted, title='回收站笔记', user=None):
        note = Note(
            id=uuid.uuid4(),
            user=user or self.mongo_user,
            title=title,
            content='正文内容',
            note_type='text',
            is_deleted=is_deleted,
        )
        if is_deleted:
            note.deleted_at = timezone.now()
        note.save()
        return note

    def test_trash_lists_only_current_users_deleted_notes(self):
        deleted = self._create_note(is_deleted=True, title='已删除')
        active = self._create_note(is_deleted=False, title='正常笔记')

        resp = self.client.get('/api/v1/notes/notes/trash/')

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        ids = [str(item['id']) for item in resp.data['results']]
        self.assertIn(str(deleted.id), ids)
        self.assertNotIn(str(active.id), ids)
        row = next(item for item in resp.data['results'] if str(item['id']) == str(deleted.id))
        self.assertTrue(row['is_deleted'])
        self.assertIsNotNone(row['deleted_at'])

    def test_trash_supports_page_size(self):
        for index in range(3):
            self._create_note(is_deleted=True, title=f'已删除 {index}')

        resp = self.client.get('/api/v1/notes/notes/trash/?page_size=2')

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['count'], 3)
        self.assertEqual(len(resp.data['results']), 2)
        self.assertIsNotNone(resp.data['next'])

    def test_restore_returns_note_to_active_list(self):
        note = self._create_note(is_deleted=True)

        resp = self.client.post(f'/api/v1/notes/notes/{note.id}/restore/')

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertFalse(resp.data['is_deleted'])
        self.assertIsNone(resp.data['deleted_at'])

        note.reload()
        self.assertFalse(note.is_deleted)
        self.assertIsNone(note.deleted_at)

        active_resp = self.client.get('/api/v1/notes/notes/')
        active_ids = [str(item['id']) for item in active_resp.data['results']]
        self.assertIn(str(note.id), active_ids)

    def test_restore_is_idempotent_for_active_note(self):
        note = self._create_note(is_deleted=False)

        resp = self.client.post(f'/api/v1/notes/notes/{note.id}/restore/')

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertFalse(resp.data['is_deleted'])

    def test_permanent_delete_removes_document(self):
        note = self._create_note(is_deleted=True)
        note_id = note.id

        resp = self.client.delete(f'/api/v1/notes/notes/{note_id}/permanent/')

        self.assertEqual(resp.status_code, status.HTTP_204_NO_CONTENT)
        self.assertIsNone(Note.objects(id=note_id).first())

    def test_permanent_delete_rejects_active_note(self):
        note = self._create_note(is_deleted=False)

        resp = self.client.delete(f'/api/v1/notes/notes/{note.id}/permanent/')

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIsNotNone(Note.objects(id=note.id).first())

    def test_other_users_deleted_note_is_invisible_and_untouchable(self):
        other = User.objects.create_user(
            username='othertrash', email='other@example.com', password='testpassword'
        )
        other_mongo = mongo_user_for(other)
        note = self._create_note(is_deleted=True, title='别人的回收站', user=other_mongo)

        trash_resp = self.client.get('/api/v1/notes/notes/trash/')
        ids = [str(item['id']) for item in trash_resp.data['results']]
        self.assertNotIn(str(note.id), ids)

        restore_resp = self.client.post(f'/api/v1/notes/notes/{note.id}/restore/')
        self.assertEqual(restore_resp.status_code, status.HTTP_404_NOT_FOUND)

        permanent_resp = self.client.delete(f'/api/v1/notes/notes/{note.id}/permanent/')
        self.assertEqual(permanent_resp.status_code, status.HTTP_404_NOT_FOUND)

        note.reload()
        self.assertTrue(note.is_deleted)
