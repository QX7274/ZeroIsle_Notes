"""协作 WebSocket 权限回归（NA-EXT-03/04）。

历史上的消费者直接拿 Django auth User（scope["user"]，来自 QueryStringJWT）去：
1. 与 ``note.user.id``（Mongo ObjectId）做字符串比较 —— 所有者永远不匹配；
2. 查询 ``NoteCollaboration.user``（mongoengine ReferenceField）—— 无法编码
   Django 模型，异常被吞后统一按「无权限」关闭（4003）。

本套件锁定修复后的口径：先把 Django user 映射成 MongoUser，再按
「所有者或有效协作者」判定；用户信息/Redis 身份统一使用 Mongo id。
"""

import uuid

from asgiref.sync import async_to_sync
from django.contrib.auth import get_user_model
from django.test import TestCase

from notes.mongodb_models import Note, NoteCollaboration
from notes.services.collaboration_access import can_access_note
from notes.tests.helpers import mongo_user_for, reset_mongo_test_data
from notes.websocket_consumers import NoteCollaborationConsumer
from users.mongodb_models import User as MongoUser

User = get_user_model()


class CollaborationAccessTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        NoteCollaboration.objects.all().delete()
        Note.objects.all().delete()

        self.owner_django = User.objects.create_user(
            username='ws_owner', email='ws_owner@example.com', password='testpassword'
        )
        self.guest_django = User.objects.create_user(
            username='ws_guest', email='ws_guest@example.com', password='testpassword'
        )
        self.outsider_django = User.objects.create_user(
            username='ws_outsider', email='ws_outsider@example.com', password='testpassword'
        )
        self.owner = mongo_user_for(self.owner_django)
        self.guest = mongo_user_for(self.guest_django)

        self.note = Note(
            id=uuid.uuid4(),
            user=self.owner,
            title='协作中的笔记',
            content='正文',
        ).save()
        NoteCollaboration(
            note=self.note,
            user=self.guest,
            created_by=self.owner,
            permission='write',
        ).save()

    def tearDown(self):
        NoteCollaboration.objects.all().delete()
        Note.objects.filter(id=self.note.id).delete()

    def test_owner_django_user_resolves_to_mongo_user_with_access(self):
        mongo_user, has_access = can_access_note(str(self.note.id), self.owner_django)

        self.assertIsNotNone(mongo_user)
        self.assertEqual(str(mongo_user.id), str(self.owner.id))
        self.assertTrue(has_access)

    def test_collaborator_has_access(self):
        mongo_user, has_access = can_access_note(str(self.note.id), self.guest_django)

        self.assertEqual(str(mongo_user.id), str(self.guest.id))
        self.assertTrue(has_access)

    def test_outsider_is_denied_but_still_resolves(self):
        mongo_user, has_access = can_access_note(str(self.note.id), self.outsider_django)

        self.assertIsNotNone(mongo_user)
        self.assertFalse(has_access)

    def test_soft_deleted_note_is_denied(self):
        self.note.is_deleted = True
        self.note.save()

        _mongo_user, has_access = can_access_note(str(self.note.id), self.owner_django)

        self.assertFalse(has_access)

    def test_local_object_id_is_denied_without_raising(self):
        mongo_user, has_access = can_access_note('507f1f77bcf86cd799439011', self.owner_django)

        self.assertIsNotNone(mongo_user)
        self.assertFalse(has_access)

    def test_django_user_without_mongo_mirror_is_denied(self):
        MongoUser.objects(username='ws_owner').delete()

        mongo_user, has_access = can_access_note(str(self.note.id), self.owner_django)

        self.assertIsNone(mongo_user)
        self.assertFalse(has_access)

    def test_consumer_user_info_uses_mongo_identity(self):
        consumer = NoteCollaborationConsumer()
        consumer.user = self.owner_django
        consumer.mongo_user = self.owner

        info = async_to_sync(consumer._get_user_info)()

        self.assertEqual(info['id'], str(self.owner.id))
        self.assertEqual(info['username'], 'ws_owner')
        self.assertIn('color', info)

    def test_disconnect_after_rejected_connect_is_noop(self):
        """connect 未加入房间即关闭时，disconnect 不应访问 None 的 mongo_user。"""
        consumer = NoteCollaborationConsumer()
        consumer.user = self.owner_django
        consumer.note_id = str(self.note.id)
        consumer.mongo_user = None

        async_to_sync(consumer.disconnect)(4003)


class CollaborationQueryTokenAuthTests(TestCase):
    """锁定 ASGI 中间件顺序：?token= 必须能通过真实 application 鉴权。

    历史实现把 QueryStringJWTAuthMiddleware 套在 AuthMiddlewareStack 外层，
    AuthMiddleware 随后无条件用 session（匿名）覆盖 scope["user"]，导致移动端
    的 ?token= 连接全部被 4001 拒绝。
    """

    def setUp(self):
        reset_mongo_test_data()
        NoteCollaboration.objects.all().delete()
        Note.objects.all().delete()
        self.owner_django = User.objects.create_user(
            username='ws_token_owner', email='ws_token_owner@example.com', password='testpassword'
        )
        self.owner = mongo_user_for(self.owner_django)
        self.note = Note(
            id=uuid.uuid4(), user=self.owner, title='token 鉴权', content='正文'
        ).save()

    def tearDown(self):
        NoteCollaboration.objects.all().delete()
        Note.objects.filter(id=self.note.id).delete()

    def _connect(self, path):
        from channels.testing import WebsocketCommunicator
        from backend.asgi import application

        async def run():
            ws = WebsocketCommunicator(
                application,
                path,
                headers=[(b'origin', b'http://testserver')],
            )
            connected, code = await ws.connect()
            try:
                if connected:
                    state = await ws.receive_json_from(timeout=3)
                    return connected, code, state
                return connected, code, None
            finally:
                if connected:
                    await ws.disconnect()

        return async_to_sync(run)()

    def test_query_token_authenticates_through_real_asgi_stack(self):
        from rest_framework_simplejwt.tokens import AccessToken

        token = str(AccessToken.for_user(self.owner_django))
        connected, code, state = self._connect(
            f'/ws/notes/{self.note.id}/collaborate/?token={token}'
        )

        self.assertTrue(connected, f'close_code={code}')
        self.assertEqual(state['type'], 'session_state')

    def test_missing_token_is_rejected_with_4001(self):
        connected, code, _state = self._connect(
            f'/ws/notes/{self.note.id}/collaborate/'
        )

        self.assertFalse(connected)
        self.assertEqual(code, 4001)
