"""服务端版本创建契约（NA-VER-05/06）。

- `create_auto_save` 用请求里的 title/content 建版本，但不保存笔记本身；
- 内容相同的自动保存版本不重复堆积；
- 版本列表可按笔记查询。
"""

import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Note, NoteVersion

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


class NoteVersionAutoSaveTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.client = APIClient()
        self.user = User.objects.create_user(
            username='versionuser', email='version@example.com', password='testpassword'
        )
        self.client.force_authenticate(user=self.user)
        self.mongo_user = mongo_user_for(self.user)
        self.note_id = uuid.uuid4()
        self.note = Note(
            id=self.note_id,
            user=self.mongo_user,
            title='当前标题',
            content='当前内容',
            note_type='text',
        ).save()

    def tearDown(self):
        NoteVersion.objects.filter(note=self.note).delete()
        Note.objects.filter(id=self.note_id).delete()

    def test_auto_save_snapshots_request_content_without_saving_note(self):
        resp = self.client.post(
            '/api/v1/notes/versions/create_auto_save/',
            {
                'note': str(self.note_id),
                'title': '保存前标题',
                'content': '保存前内容',
            },
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data.get('title'), '保存前标题')
        self.assertEqual(resp.data.get('content'), '保存前内容')
        self.assertTrue(resp.data.get('is_auto_save'))

        # 版本快照的是保存前内容；笔记本身不能被这个接口改写。
        self.note.reload()
        self.assertEqual(self.note.title, '当前标题')
        self.assertEqual(self.note.content, '当前内容')
        self.assertEqual(NoteVersion.objects(note=self.note).count(), 1)

    def test_auto_save_dedupes_identical_content(self):
        payload = {
            'note': str(self.note_id),
            'title': '保存前标题',
            'content': '保存前内容',
        }
        first = self.client.post(
            '/api/v1/notes/versions/create_auto_save/', payload, format='json'
        )
        second = self.client.post(
            '/api/v1/notes/versions/create_auto_save/', payload, format='json'
        )

        self.assertEqual(first.status_code, status.HTTP_201_CREATED)
        self.assertEqual(second.status_code, status.HTTP_201_CREATED)
        # 第二次返回同一个版本，不新增版本号。
        self.assertEqual(second.data.get('id'), first.data.get('id'))
        self.assertEqual(NoteVersion.objects(note=self.note).count(), 1)

    def test_version_list_returns_auto_save_version(self):
        self.client.post(
            '/api/v1/notes/versions/create_auto_save/',
            {
                'note': str(self.note_id),
                'title': '保存前标题',
                'content': '保存前内容',
            },
            format='json',
        )

        resp = self.client.get(
            '/api/v1/notes/versions/', {'note_id': str(self.note_id)}
        )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        results = resp.data.get('results', resp.data)
        self.assertEqual(len(results), 1)
        self.assertEqual(results[0].get('content'), '保存前内容')

    def test_manual_create_snapshots_request_content_without_saving_note(self):
        resp = self.client.post(
            '/api/v1/notes/versions/',
            {
                'note': str(self.note_id),
                'title': '保存前标题',
                'content': '保存前内容',
                'description': '保存前自动备份',
            },
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data.get('title'), '保存前标题')
        self.assertEqual(resp.data.get('content'), '保存前内容')
        self.assertFalse(resp.data.get('is_auto_save'))

        self.note.reload()
        self.assertEqual(self.note.title, '当前标题')
        self.assertEqual(self.note.content, '当前内容')
        self.assertEqual(NoteVersion.objects(note=self.note).count(), 1)

    def test_restore_with_real_django_user_does_not_403(self):
        """回归：视图必须把 Django User 解析成 MongoUser 再比较笔记归属。"""
        created = self.client.post(
            '/api/v1/notes/versions/',
            {'note': str(self.note_id), 'title': '旧标题', 'content': '旧内容'},
            format='json',
        )
        version_id = created.data.get('id')

        resp = self.client.post(
            f'/api/v1/notes/versions/{version_id}/restore/', format='json'
        )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.note.reload()
        self.assertEqual(self.note.title, '旧标题')
        self.assertEqual(self.note.content, '旧内容')
