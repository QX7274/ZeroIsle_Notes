"""NA-EXT-06：客户端加密尚未上线时的服务端写入护栏。

历史实现允许客户端上传 `is_encrypted=true` 与明文 `encryption_key`，
服务端原样落库：正文仍是明文，却会被分享接口当作加密笔记拒绝，
密钥也以明文字符串存进 notes 集合。在密钥管理/密文格式/恢复方案确定前，
这里锁定「显式拒绝」，而不是静默保存或假装已加密。
"""

import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Note

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


class NoteEncryptionWriteGuardTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.client = APIClient()
        self.user = User.objects.create_user(
            username='encguard', email='encguard@example.com', password='testpassword'
        )
        self.client.force_authenticate(user=self.user)
        self.mongo_user = mongo_user_for(self.user)

    def tearDown(self):
        Note.objects.filter(user=self.mongo_user).delete()

    def test_create_rejects_is_encrypted_true(self):
        resp = self.client.post(
            '/api/v1/notes/notes/',
            {'title': '加密笔记', 'content': '明文正文', 'is_encrypted': True},
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Note.objects.filter(user=self.mongo_user).count(), 0)

    def test_create_rejects_uploaded_encryption_key(self):
        resp = self.client.post(
            '/api/v1/notes/notes/',
            {
                'title': '带密钥的笔记',
                'content': '明文正文',
                'is_encrypted': False,
                'encryption_key': 'client-supplied-secret',
            },
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Note.objects.filter(user=self.mongo_user).count(), 0)

    def test_update_rejects_encryption_fields_without_touching_note(self):
        note = Note(
            id=uuid.uuid4(),
            user=self.mongo_user,
            title='原样',
            content='原正文',
            is_encrypted=False,
        ).save()

        resp = self.client.put(
            f'/api/v1/notes/notes/{note.id}/',
            {
                'title': '被改标题',
                'content': '被改正文',
                'is_encrypted': True,
                'encryption_key': 'secret',
            },
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        note.reload()
        self.assertEqual(note.title, '原样')
        self.assertEqual(note.content, '原正文')
        self.assertFalse(note.is_encrypted)
        self.assertFalse(bool(note.encryption_key))

    def test_plain_note_still_creates_with_false_and_empty_key(self):
        resp = self.client.post(
            '/api/v1/notes/notes/',
            {
                'title': '普通笔记',
                'content': '普通正文',
                'is_encrypted': False,
                'encryption_key': '',
            },
            format='json',
        )

        self.assertIn(
            resp.status_code,
            (status.HTTP_200_OK, status.HTTP_201_CREATED),
            getattr(resp, 'data', None),
        )
        note = Note.objects.get(user=self.mongo_user, title='普通笔记')
        self.assertFalse(note.is_encrypted)
        self.assertFalse(bool(note.encryption_key))
