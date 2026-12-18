"""从笔记创建提醒端点回归（NA-EDIT-08）。

锁定：
1. 路由是顶层 /api/v1/reminders/from-note/，不会被 reminders/<pk>/ 详情路由吞掉；
2. Reminder.user / Reminder.note 都指向 mongoengine 文档，绝不把 Django auth User 写进 Mongo；
3. 只能关联自己的、未删除的笔记（他人笔记 / 已删除笔记 404）；
4. 缺参数、过去时间、非法时间都返回 400，而不是 500。
"""

from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
import mongomock
from mongoengine import connect, disconnect
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Note
from notes.tests.helpers import mongo_user_for, reset_mongo_test_data
from reminder.mongodb_models import Reminder

User = get_user_model()

FROM_NOTE_URL = '/api/v1/reminders/from-note/'


class CreateReminderFromNoteTests(TestCase):
    # 与 reminder 其它测试文件保持同一约定：本文件自带连接，避免受前一个
    # tearDownClass 的 disconnect() 影响（该目录内各文件互相不保证连接仍存在）。
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        disconnect()
        connect(
            'mongoenginetest',
            mongo_client_class=mongomock.MongoClient,
            uuidRepresentation='standard',
        )

    @classmethod
    def tearDownClass(cls):
        disconnect()
        super().tearDownClass()

    def setUp(self):
        reset_mongo_test_data()
        Reminder.objects.all().delete()

        self.user_a = User.objects.create_user(
            username='from-note-a', email='from-note-a@example.com', password='p'
        )
        self.user_b = User.objects.create_user(
            username='from-note-b', email='from-note-b@example.com', password='p'
        )
        self.mongo_a = mongo_user_for(self.user_a)
        self.mongo_b = mongo_user_for(self.user_b)

    def _client_for(self, django_user):
        client = APIClient()
        client.force_authenticate(user=django_user)
        return client

    def _create_note(self, user=None, **overrides):
        payload = {
            'user': user or self.mongo_a,
            'title': '项目计划',
            'content': '正文',
        }
        payload.update(overrides)
        return Note(**payload).save()

    def _future_iso(self, hours=2):
        return (timezone.now() + timedelta(hours=hours)).isoformat()

    def test_creates_reminder_linked_to_own_note(self):
        note = self._create_note()

        response = self._client_for(self.user_a).post(
            FROM_NOTE_URL,
            {
                'note_id': str(note.id),
                'title': '评审项目计划',
                'description': '周会前过一遍',
                'reminder_time': self._future_iso(),
            },
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data['title'], '评审项目计划')
        self.assertEqual(response.data['note'], str(note.id))
        self.assertIn('id', response.data)

        reminder = Reminder.objects.get(id=response.data['id'])
        # 归属必须是 MongoUser，且 note 是真实文档引用
        self.assertEqual(Reminder.objects.filter(user=self.mongo_a, note=note).count(), 1)
        self.assertEqual(str(reminder._data['user'].id), str(self.mongo_a.id))
        self.assertEqual(str(reminder.note.id), str(note.id))

    def test_accepts_due_date_alias(self):
        note = self._create_note()

        response = self._client_for(self.user_a).post(
            FROM_NOTE_URL,
            {
                'note_id': str(note.id),
                'title': '兼容字段',
                'due_date': self._future_iso(3),
            },
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)

    def test_other_users_note_returns_404(self):
        note = self._create_note(user=self.mongo_a)

        response = self._client_for(self.user_b).post(
            FROM_NOTE_URL,
            {
                'note_id': str(note.id),
                'title': '越权提醒',
                'reminder_time': self._future_iso(),
            },
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(Reminder.objects.count(), 0)

    def test_deleted_note_returns_404(self):
        note = self._create_note(is_deleted=True)

        response = self._client_for(self.user_a).post(
            FROM_NOTE_URL,
            {
                'note_id': str(note.id),
                'title': '回收站笔记',
                'reminder_time': self._future_iso(),
            },
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(Reminder.objects.count(), 0)

    def test_missing_required_fields_returns_400(self):
        note = self._create_note()

        response = self._client_for(self.user_a).post(
            FROM_NOTE_URL,
            {'note_id': str(note.id)},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_past_time_returns_400(self):
        note = self._create_note()

        response = self._client_for(self.user_a).post(
            FROM_NOTE_URL,
            {
                'note_id': str(note.id),
                'title': '过去时间',
                'reminder_time': (timezone.now() - timedelta(minutes=5)).isoformat(),
            },
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Reminder.objects.count(), 0)

    def test_invalid_time_returns_400(self):
        note = self._create_note()

        response = self._client_for(self.user_a).post(
            FROM_NOTE_URL,
            {
                'note_id': str(note.id),
                'title': '非法时间',
                'reminder_time': 'not-a-date',
            },
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Reminder.objects.count(), 0)
