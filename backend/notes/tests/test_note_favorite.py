"""笔记收藏动作测试。

覆盖客户端 src/config/api.js NOTES.FAVORITE 指向的端点：
    POST /api/v1/notes/notes/{id}/favorite/
（DRF router 资源名 notes 挂载在 api/v1/notes/ 下 → 路径中包含两次 notes）

背景：Note 模型早已有 BooleanField is_favorite（见
backend/notes/mongodb_models/note.py），此处只补视图动作与测试，无需改模型。
"""

import uuid

from django.test import TestCase
from django.utils import timezone
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from rest_framework import status

from notes.mongodb_models import Note

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


class NoteFavoriteActionTestCase(TestCase):
    """RealmNoteViewSet.favorite 动作测试"""

    def setUp(self):
        reset_mongo_test_data()
        self.client = APIClient()

        self.user = User.objects.create_user(
            username='favuser',
            email='fav@example.com',
            password='testpassword',
        )
        self.client.force_authenticate(user=self.user)
        # mongoengine 引用的是镜像出的 MongoUser，而非 Django auth User
        self.mongo_user = mongo_user_for(self.user)

        self.note = Note(
            id=uuid.uuid4(),
            user=self.mongo_user,
            title='收藏测试笔记',
            content='收藏测试笔记内容',
            is_favorite=False,
            created_at=timezone.now(),
            updated_at=timezone.now(),
        )
        self.note.save()

    def tearDown(self):
        Note.objects.filter(user=self.mongo_user).delete()

    def _url(self):
        return f'/api/v1/notes/notes/{self.note.id}/favorite/'

    def test_favorite_toggle_default(self):
        """空 body 时切换：False → True，返回 200 与统一格式"""
        resp = self.client.post(self._url(), {}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['code'], 0)
        self.assertEqual(str(resp.data['data']['id']), str(self.note.id))
        self.assertTrue(resp.data['data']['is_favorite'])

        # 落库生效
        self.note.reload()
        self.assertTrue(self.note.is_favorite)

    def test_favorite_set_explicit_true_false(self):
        """body 传 favorite 时按值设置（而非切换）"""
        resp = self.client.post(self._url(), {'favorite': True}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertTrue(resp.data['data']['is_favorite'])
        self.note.reload()
        self.assertTrue(self.note.is_favorite)

        resp = self.client.post(self._url(), {'favorite': False}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertFalse(resp.data['data']['is_favorite'])
        self.note.reload()
        self.assertFalse(self.note.is_favorite)

    def test_favorite_unknown_note_returns_404(self):
        """不存在的笔记 → 404"""
        resp = self.client.post(
            f'/api/v1/notes/notes/{uuid.uuid4()}/favorite/', {}, format='json'
        )
        self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)
