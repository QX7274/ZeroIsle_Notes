"""NoteShare 统计 / 访问日志 / 重置链接的契约测试。"""

from django.test import TestCase

from ..mongodb_models.note import Note
from ..mongodb_models.note_share import NoteShare
from ..services.share_service import ShareService
from users.mongodb_models import User

from .helpers import reset_mongo_test_data


class NoteShareActionsTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.user = User.objects.create(
            username='share-actions-user',
            email='share-actions@example.com',
            password='hashed-test-password',
        )
        self.note = Note.objects.create(
            title='Share Actions Note',
            content='content',
            user=self.user,
        )
        self.share = ShareService.create_share(
            self.note,
            self.user,
            'link',
            max_view_count=5,
        )

    def tearDown(self):
        NoteShare.objects.all().delete()
        Note.objects.all().delete()
        User.objects.all().delete()

    def test_stats_reflect_recorded_accesses(self):
        ShareService.record_share_access(
            self.share, {'REMOTE_ADDR': '1.1.1.1', 'HTTP_USER_AGENT': 'ua-1'}
        )
        ShareService.record_share_access(
            self.share, {'REMOTE_ADDR': '2.2.2.2', 'HTTP_USER_AGENT': 'ua-2'}
        )
        share = NoteShare.objects.get(id=self.share.id)

        stats = ShareService.get_share_stats(share)

        self.assertEqual(stats['share_id'], str(self.share.id))
        self.assertEqual(stats['view_count'], 2)
        self.assertEqual(stats['max_view_count'], 5)
        self.assertEqual(stats['remaining_views'], 3)
        self.assertEqual(stats['unique_visitors'], 2)
        self.assertEqual(stats['access_log_count'], 2)
        self.assertIsNotNone(stats['last_accessed_at'])
        self.assertTrue(stats['is_active'])
        self.assertFalse(stats['is_expired'])
        self.assertFalse(stats['is_view_limit_reached'])

    def test_access_logs_are_newest_first_and_paginated(self):
        for index in range(3):
            ShareService.record_share_access(
                self.share,
                {'REMOTE_ADDR': f'10.0.0.{index}', 'HTTP_USER_AGENT': 'ua'},
            )
        share = NoteShare.objects.get(id=self.share.id)

        first_page = ShareService.get_access_logs(share, page=1, page_size=2)
        second_page = ShareService.get_access_logs(share, page=2, page_size=2)

        self.assertEqual(first_page['total'], 3)
        self.assertEqual(len(first_page['results']), 2)
        self.assertEqual(len(second_page['results']), 1)
        self.assertEqual(first_page['results'][0]['ip'], '10.0.0.2')
        self.assertEqual(first_page['results'][1]['ip'], '10.0.0.1')

    def test_reset_share_link_changes_code(self):
        self.assertTrue(self.share.share_code)
        old_code = self.share.share_code

        share = ShareService.reset_share_link(self.share)

        self.assertNotEqual(share.share_code, old_code)
        self.assertEqual(NoteShare.objects.get(id=self.share.id).share_code, share.share_code)

    def test_reset_share_link_rejects_non_link_share(self):
        email_share = ShareService.create_share(
            self.note,
            self.user,
            'email',
            share_to='other@example.com',
        )

        with self.assertRaises(ValueError):
            ShareService.reset_share_link(email_share)
