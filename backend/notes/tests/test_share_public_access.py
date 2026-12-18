"""分享公开访问契约（NA-SHARE-04/05/06）。

覆盖三类历史缺陷：
1. 视图把 DRF 的 Django User 直接交给 mongoengine，真实用户创建/列表分享必 404；
2. 匿名 by_code / verify_password 只返回分享设置，公开查看页拿不到正文；
3. 密码未通过、笔记已删除/加密、过期/超次数时，不得泄露正文。
"""

from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from ..mongodb_models.note import Note
from ..mongodb_models.note_share import NoteShare
from ..services.share_service import ShareService
from users.mongodb_models import User as MongoUser

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()

SHARES_URL = '/api/v1/notes/shares/'


class NoteSharePublicAccessTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()

        self.django_user = User.objects.create_user(
            username='share-public-user',
            email='share-public@example.com',
            password='django-test-password',
        )
        self.mongo_user = mongo_user_for(self.django_user)

        self.note = Note.objects.create(
            title='公开分享笔记',
            content='这是分享正文，只应在校验通过后返回。',
            note_type='markdown',
            user=self.mongo_user,
        )

        self.client = APIClient()
        self.client.force_authenticate(user=self.django_user)
        self.anonymous = APIClient()

    def tearDown(self):
        NoteShare.objects.all().delete()
        Note.objects.all().delete()
        MongoUser.objects.all().delete()

    def _create_share(self, **overrides):
        payload = {'note': str(self.note.id), 'share_type': 'link'}
        payload.update(overrides)
        response = self.client.post(SHARES_URL, payload, format='json')
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        return response.data

    def _by_code(self, code):
        return self.anonymous.get(SHARES_URL + 'by_code/', {'code': code})

    # --- 真实用户写路径（Django User → MongoUser） ---

    def test_real_user_can_create_and_list_own_share(self):
        created = self._create_share()
        self.assertEqual(created['note_title'], '公开分享笔记')

        listed = self.client.get(SHARES_URL, {'note_id': str(self.note.id)})
        self.assertEqual(listed.status_code, status.HTTP_200_OK, listed.data)
        self.assertEqual(len(listed.data), 1)
        self.assertEqual(listed.data[0]['share_code'], created['share_code'])

        mine = self.client.get(SHARES_URL + 'my_shares/')
        self.assertEqual(mine.status_code, status.HTTP_200_OK)
        self.assertEqual(len(mine.data), 1)

        shared_with_me = self.client.get(SHARES_URL + 'shared_with_me/')
        self.assertEqual(shared_with_me.status_code, status.HTTP_200_OK)
        self.assertEqual(shared_with_me.data, [])

    def test_other_user_cannot_list_share_of_first_user(self):
        self._create_share()
        other = User.objects.create_user(
            username='share-public-other',
            email='share-public-other@example.com',
            password='django-test-password',
        )
        mongo_user_for(other)
        other_client = APIClient()
        other_client.force_authenticate(user=other)

        response = other_client.get(SHARES_URL, {'note_id': str(self.note.id)})

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_unauthenticated_owner_actions_are_401(self):
        for method, path in (
            ('get', ''),
            ('get', 'shared_with_me/'),
            ('get', 'my_shares/'),
            ('post', ''),
        ):
            response = getattr(self.anonymous, method)(SHARES_URL + path)
            self.assertEqual(
                response.status_code,
                status.HTTP_401_UNAUTHORIZED,
                f'{method.upper()} {path or "list"} 应要求认证',
            )

    # --- 匿名公开读取 ---

    def test_by_code_returns_read_only_note_detail_and_counts_view(self):
        created = self._create_share()

        response = self._by_code(created['share_code'])

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertFalse(response.data.get('requires_password'))
        detail = response.data['note_detail']
        self.assertEqual(detail['id'], str(self.note.id))
        self.assertEqual(detail['title'], '公开分享笔记')
        self.assertEqual(detail['content'], '这是分享正文，只应在校验通过后返回。')
        self.assertEqual(detail['note_type'], 'markdown')
        self.assertTrue(detail['updated_at'])

        share = NoteShare.objects.get(id=created['id'])
        self.assertEqual(share.view_count, 1)
        self.assertEqual(len(share.access_logs), 1)

    def test_by_code_unknown_code_is_404(self):
        response = self._by_code('does-not-exist-code')
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_by_code_requires_code(self):
        response = self.anonymous.get(SHARES_URL + 'by_code/')
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    # --- 密码分享 ---

    def test_password_share_does_not_leak_content_before_verification(self):
        created = self._create_share(password='share-test-password')

        response = self._by_code(created['share_code'])

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertTrue(response.data['requires_password'])
        self.assertEqual(response.data['share']['id'], created['id'])
        self.assertNotIn('note_detail', response.data)
        self.assertNotIn('content', response.data['share'])
        self.assertEqual(NoteShare.objects.get(id=created['id']).view_count, 0)

    def test_verify_password_wrong_keeps_content_hidden(self):
        created = self._create_share(password='share-test-password')

        response = self.anonymous.post(
            SHARES_URL + created['id'] + '/verify_password/',
            {'password': 'wrong-password'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.data['error'], '密码错误')
        self.assertNotIn('note_detail', response.data)
        self.assertEqual(NoteShare.objects.get(id=created['id']).view_count, 0)

    def test_verify_password_correct_returns_note_detail(self):
        created = self._create_share(password='share-test-password')

        response = self.anonymous.post(
            SHARES_URL + created['id'] + '/verify_password/',
            {'password': 'share-test-password'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data['note_detail']['content'], self.note.content)
        self.assertEqual(NoteShare.objects.get(id=created['id']).view_count, 1)

    def test_verify_password_requires_password_field(self):
        created = self._create_share(password='share-test-password')

        response = self.anonymous.post(
            SHARES_URL + created['id'] + '/verify_password/',
            {},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    # --- 失效与敏感状态 ---

    def test_expired_share_is_rejected_without_content(self):
        share = ShareService.create_share(
            self.note,
            self.mongo_user,
            'link',
            expires_at=timezone.now() - timedelta(minutes=1),
        )

        response = self._by_code(share.share_code)

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.data['error'], '分享已过期')
        self.assertNotIn('note_detail', response.data)

    def test_revoked_share_is_rejected(self):
        share = ShareService.create_share(self.note, self.mongo_user, 'link')
        ShareService.revoke_share(share)

        response = self._by_code(share.share_code)

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_view_limit_stops_second_access_without_content(self):
        share = ShareService.create_share(
            self.note,
            self.mongo_user,
            'link',
            max_view_count=1,
        )
        first = self._by_code(share.share_code)
        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.assertIn('note_detail', first.data)

        second = self._by_code(share.share_code)

        self.assertEqual(second.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(second.data['error'], '已达到最大访问次数')
        self.assertNotIn('note_detail', second.data)

    def test_deleted_note_is_rejected_without_content(self):
        share = ShareService.create_share(self.note, self.mongo_user, 'link')
        self.note.is_deleted = True
        self.note.save()

        response = self._by_code(share.share_code)

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.data['error'], '笔记已删除')
        self.assertNotIn('note_detail', response.data)

    def test_encrypted_note_is_rejected_without_content(self):
        share = ShareService.create_share(self.note, self.mongo_user, 'link')
        self.note.is_encrypted = True
        self.note.save()

        response = self._by_code(share.share_code)

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.data['error'], '加密笔记暂不支持公开查看')
        self.assertNotIn('note_detail', response.data)
