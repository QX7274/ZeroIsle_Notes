"""笔记上行同步契约：create 必须接受客户端指定的 id 与 realm_id。

背景：客户端笔记只存在本地 Realm（Mongo ObjectId 十六进制串），而后端
Note.id 是 UUIDField。上行时客户端用确定性 UUID 作为服务端主键，并把本地
_id 放进 realm_id，后续导入/版本/分享才能按同一 id 访问。
"""

import uuid

from django.test import TestCase
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient
from rest_framework import status

from notes.mongodb_models import Note

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


class NoteUplinkCreateTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.client = APIClient()
        self.user = User.objects.create_user(
            username='uplinkuser', email='uplink@example.com', password='testpassword'
        )
        self.client.force_authenticate(user=self.user)
        self.mongo_user = mongo_user_for(self.user)

    def tearDown(self):
        Note.objects.filter(user=self.mongo_user).delete()

    def test_create_accepts_client_id_and_realm_id(self):
        server_id = uuid.uuid4()
        local_id = '507f1f77bcf86cd799439011'  # 模拟 Realm ObjectId hex
        resp = self.client.post(
            '/api/v1/notes/notes/',
            {
                'id': str(server_id),
                'realm_id': local_id,
                'title': '上行笔记',
                'content': '上行内容',
            },
            format='json',
        )
        self.assertIn(resp.status_code, (status.HTTP_200_OK, status.HTTP_201_CREATED))
        note = Note.objects.get(id=server_id)
        self.assertEqual(str(note.realm_id), local_id)
        self.assertEqual(note.title, '上行笔记')

    def test_create_without_id_falls_back_to_uuid4(self):
        resp = self.client.post(
            '/api/v1/notes/notes/',
            {'title': '无 id 笔记', 'content': '内容'},
            format='json',
        )
        self.assertIn(resp.status_code, (status.HTTP_200_OK, status.HTTP_201_CREATED))
        self.assertTrue(Note.objects.filter(user=self.mongo_user, title='无 id 笔记').count() == 1)
