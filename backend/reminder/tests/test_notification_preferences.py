"""
AUD-D-006 回归：提醒通知偏好必须与设置页共用同一 schema。

覆盖：
- 发送端从 UserSettings.notification_preferences 读取总开关/提醒开关；
- 免打扰时段解析（含跨天）与推送抑制（高优先级除外）；
- 偏好更新服务允许写入 reminders.quiet_hours，且忽略未知渠道。
"""

from datetime import timedelta
from unittest.mock import patch
import uuid

from django.test import TestCase
from django.utils import timezone
import mongomock
from mongoengine import connect, disconnect

from reminder.mongodb_models import Reminder
from reminder.services.notification_service import NotificationService
from users.mongodb_models import User, UserSettings
from users.services.user_settings_service import UserSettingsService


class ReminderNotificationPreferencesTestCase(TestCase):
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
            username='prefs-user',
            email='prefs@example.com',
            password='testpass',
        )
        self.user.save()
        self.service = NotificationService()

    def tearDown(self):
        UserSettings.objects.delete()
        Reminder.objects.delete()
        User.objects.delete()

    def _set_preferences(self, preferences):
        UserSettings.objects.delete()
        UserSettings(user=self.user, notification_preferences=preferences).save()

    def _reminder(self, priority='medium'):
        return Reminder(
            id=uuid.uuid4(),
            user=self.user,
            title='偏好测试提醒',
            due_date=timezone.now() + timedelta(hours=1),
            priority=priority,
        )

    def test_master_switch_off_disables_push_but_keeps_email_setting(self):
        self._set_preferences(
            {
                'system': {'push': False, 'email': False},
                'reminders': {'push': True, 'email': True},
            }
        )

        preferences = self.service._get_user_notification_preferences(self.user)

        self.assertFalse(preferences['push_enabled'])
        self.assertTrue(preferences['email_enabled'])

    def test_reminder_switch_off_disables_push(self):
        self._set_preferences(
            {
                'system': {'push': True, 'email': False},
                'reminders': {'push': False, 'email': True},
            }
        )

        preferences = self.service._get_user_notification_preferences(self.user)

        self.assertFalse(preferences['push_enabled'])
        self.assertTrue(preferences['email_enabled'])

    def test_missing_user_settings_falls_back_to_defaults(self):
        preferences = self.service._get_user_notification_preferences(self.user)

        self.assertTrue(preferences['push_enabled'])
        self.assertTrue(preferences['email_enabled'])
        self.assertEqual(preferences['quiet_hours'], {})

    def test_quiet_hours_supports_cross_day_window(self):
        preferences = {
            'quiet_hours': {'enabled': True, 'start': '22:00', 'end': '07:00'}
        }
        local_now = timezone.localtime()

        late_night = local_now.replace(hour=23, minute=30)
        early_morning = local_now.replace(hour=6, minute=30)
        noon = local_now.replace(hour=12, minute=0)

        self.assertTrue(self.service._is_in_quiet_hours(preferences, now=late_night))
        self.assertTrue(self.service._is_in_quiet_hours(preferences, now=early_morning))
        self.assertFalse(self.service._is_in_quiet_hours(preferences, now=noon))

    def test_quiet_hours_disabled_or_invalid_is_ignored(self):
        disabled = {'quiet_hours': {'enabled': False, 'start': '22:00', 'end': '07:00'}}
        invalid = {'quiet_hours': {'enabled': True, 'start': 'x', 'end': '07:00'}}

        self.assertFalse(self.service._is_in_quiet_hours(disabled))
        self.assertFalse(self.service._is_in_quiet_hours(invalid))

    def test_push_is_skipped_during_quiet_hours_unless_high_priority(self):
        now_minutes = timezone.localtime()
        current = now_minutes.hour * 60 + now_minutes.minute

        def clock(minutes):
            return f'{(minutes // 60) % 24:02d}:{minutes % 60:02d}'

        self._set_preferences(
            {
                'system': {'push': True, 'email': False},
                'reminders': {
                    'push': True,
                    'email': True,
                    'quiet_hours': {
                        'enabled': True,
                        'start': clock(current - 60),
                        'end': clock(current + 60),
                    },
                },
            }
        )

        with patch.object(
            self.service, '_send_email_notification', return_value=True
        ) as email_mock, patch.object(
            self.service, '_send_push_notification', return_value=True
        ) as push_mock, patch.object(
            self.service, '_send_websocket_notification', return_value=False
        ):
            self.assertTrue(
                self.service._send_notification_to_user(self.user, self._reminder())
            )

        self.assertEqual(email_mock.call_count, 1)
        self.assertEqual(push_mock.call_count, 0)

        with patch.object(
            self.service, '_send_email_notification', return_value=True
        ), patch.object(
            self.service, '_send_push_notification', return_value=True
        ) as push_mock, patch.object(
            self.service, '_send_websocket_notification', return_value=False
        ):
            self.service._send_notification_to_user(
                self.user, self._reminder(priority='high')
            )

        self.assertEqual(push_mock.call_count, 1)

    def test_update_service_persists_quiet_hours_and_ignores_unknown_keys(self):
        self._set_preferences(
            {
                'system': {'push': True, 'email': False},
                'reminders': {'push': True, 'email': True},
            }
        )

        UserSettingsService.update_notification_preferences(
            self.user,
            {
                'reminders': {
                    'push': False,
                    'quiet_hours': {
                        'enabled': True,
                        'start': '22:00',
                        'end': '07:00',
                    },
                    'unknown_channel': True,
                },
                'unknown_category': {'push': False},
            },
        )

        stored = UserSettings.objects.get(user=self.user).notification_preferences
        self.assertFalse(stored['reminders']['push'])
        self.assertNotIn('unknown_channel', stored['reminders'])
        self.assertEqual(
            stored['reminders']['quiet_hours'],
            {'enabled': True, 'start': '22:00', 'end': '07:00'},
        )
        self.assertNotIn('unknown_category', stored)
