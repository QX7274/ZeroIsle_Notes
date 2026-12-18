"""
AUD-D-001 / AUD-D-002 回归：

- 客户端历史上发 cancellation_date，服务端 action 读取 original_occurrence_date；
  现在 action 两字段都接受。
- 取消/完成重复提醒的某个实例后，该实例的 pending 通知必须撤销，
  且下一次通知要排到「下一个未被取消/完成的实例」，不能继续投递被取消的那次。
"""

from datetime import timedelta
from types import SimpleNamespace

from django.test import TestCase
from django.utils import timezone
from django.utils.dateparse import parse_datetime
import mongomock
import uuid
from mongoengine import connect, disconnect

from reminder.mongodb_models import Reminder, ReminderNotification
from reminder.services import ReminderService
from reminder.views.actions import ReminderActionView
from users.mongodb_models import User


class OccurrenceNotificationTestCase(TestCase):
    @classmethod
    def setUpClass(cls):
        disconnect()
        connect(
            'mongoenginetest',
            mongo_client_class=mongomock.MongoClient,
            uuidRepresentation='standard',
        )

    @classmethod
    def tearDownClass(cls):
        disconnect()

    def setUp(self):
        self.user = User(
            id=uuid.uuid4(),
            username='occurrence-user',
            email='occurrence@example.com',
            password='testpass',
        )
        self.user.save()
        self.service = ReminderService()

    def tearDown(self):
        ReminderNotification.objects.delete()
        Reminder.objects.delete()
        User.objects.delete()

    def _create_daily_reminder(self):
        due = (timezone.now() + timedelta(days=1)).replace(microsecond=0)
        reminder = Reminder(
            id=uuid.uuid4(),
            user=self.user,
            title='每日提醒',
            due_date=due,
            frequency='daily',
        )
        reminder.save()
        notification = ReminderNotification(
            id=uuid.uuid4(),
            reminder=reminder,
            scheduled_time=due,
            status='pending',
        )
        notification.save()
        return reminder, due

    def test_cancel_occurrence_cancels_pending_notification_and_schedules_next(self):
        reminder, due = self._create_daily_reminder()

        self.service.cancel_reminder(
            self.user,
            str(reminder.id),
            scope='this_instance',
            cancellation_date=due,
        )

        cancelled = ReminderNotification.objects.filter(status='cancelled')
        self.assertEqual(cancelled.count(), 1)
        self.assertEqual(cancelled.first().scheduled_time.date(), due.date())

        pending = list(ReminderNotification.objects.filter(status='pending'))
        self.assertEqual(len(pending), 1)
        # 下一次通知不能还是被取消的那一天（mongomock 读回为 naive UTC）
        self.assertGreater(pending[0].scheduled_time, due.replace(tzinfo=None))

    def test_complete_occurrence_cancels_pending_notification(self):
        reminder, due = self._create_daily_reminder()

        self.service.complete_reminder(
            self.user,
            str(reminder.id),
            scope='this_instance',
            completion_date=due,
        )

        self.assertEqual(
            ReminderNotification.objects.filter(status='cancelled').count(), 1
        )
        pending = list(ReminderNotification.objects.filter(status='pending'))
        self.assertEqual(len(pending), 1)
        self.assertGreater(pending[0].scheduled_time, due.replace(tzinfo=None))

    def test_action_accepts_legacy_cancellation_date(self):
        view = ReminderActionView()
        iso = '2026-12-10T09:00:00+08:00'
        request = SimpleNamespace(data={'cancellation_date': iso})

        parsed = view._get_date_param(request, 'original_occurrence_date')

        self.assertEqual(parsed, parse_datetime(iso))

    def test_action_prefers_original_occurrence_date(self):
        view = ReminderActionView()
        canonical = '2026-12-11T09:00:00+08:00'
        legacy = '2026-12-10T09:00:00+08:00'
        request = SimpleNamespace(
            data={
                'original_occurrence_date': canonical,
                'cancellation_date': legacy,
            }
        )

        parsed = view._get_date_param(request, 'original_occurrence_date')

        self.assertEqual(parsed, parse_datetime(canonical))
