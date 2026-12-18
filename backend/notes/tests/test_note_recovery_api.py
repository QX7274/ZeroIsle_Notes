"""NA-EXT-06 恢复记录 API（2026-12-18 恢复设计）。

服务端只保存 recovery_blob 密文并做结构/绑定校验：恢复码、KEK、明文主密钥
不得进入请求或数据库；版本号用 expected_version 做乐观并发控制。
"""

import base64
import os

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import NoteKeyRecovery

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()
URL = '/api/v1/notes/recovery/'


def b64(raw):
    return base64.b64encode(raw).decode('ascii')


def make_blob(user_id, version=1, **overrides):
    blob = {
        'v': 1,
        'alg': 'aes-256-gcm',
        'user_id': str(user_id),
        'key_id': b64(os.urandom(8)),
        'version': version,
        'kdf': {
            'name': 'hkdf-sha256',
            'salt': b64(os.urandom(16)),
        },
        'nonce': b64(os.urandom(12)),
        'ciphertext': b64(os.urandom(48)),
    }
    blob.update(overrides)
    return blob


class NoteRecoveryApiTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.client = APIClient()
        self.user = User.objects.create_user(
            username='recoveryuser',
            email='recoveryuser@example.com',
            password='testpassword',
        )
        self.client.force_authenticate(user=self.user)
        self.mongo_user = mongo_user_for(self.user)

    def tearDown(self):
        NoteKeyRecovery.objects.all().delete()

    def _put(self, blob, expected_version, client=None):
        return (client or self.client).put(
            URL,
            {'recovery': blob, 'expected_version': expected_version},
            format='json',
        )

    def test_requires_authentication_with_envelope(self):
        anonymous = APIClient()
        get_resp = anonymous.get(URL)
        put_resp = self._put(make_blob(self.mongo_user.id), 0, client=anonymous)
        for resp in (get_resp, put_resp):
            self.assertEqual(resp.status_code, status.HTTP_401_UNAUTHORIZED)
            self.assertEqual(resp.data['code'], 1001)
            self.assertIn('data', resp.data)

    def test_get_empty_returns_version_zero_and_null_recovery(self):
        resp = self.client.get(URL)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['code'], 0)
        self.assertEqual(resp.data['data']['version'], 0)
        self.assertIsNone(resp.data['data']['recovery'])

    def test_create_then_get_returns_same_blob(self):
        blob = make_blob(self.mongo_user.id, version=1)
        resp = self._put(blob, 0)
        self.assertEqual(resp.status_code, status.HTTP_200_OK, resp.data)
        self.assertEqual(resp.data['code'], 0)
        self.assertEqual(resp.data['data']['version'], 1)
        self.assertEqual(resp.data['data']['recovery'], blob)
        self.assertIsNotNone(resp.data['data']['created_at'])

        fetched = self.client.get(URL)
        self.assertEqual(fetched.status_code, status.HTTP_200_OK)
        self.assertEqual(fetched.data['data']['recovery'], blob)
        self.assertEqual(fetched.data['data']['version'], 1)

        record = NoteKeyRecovery.objects.get(user=self.mongo_user)
        self.assertEqual(record.recovery_version, 1)
        self.assertEqual(record.recovery_blob, blob)
        # 只存 blob 字段，不含恢复码/KEK/明文主密钥
        stored_keys = set(record.recovery_blob.keys())
        self.assertNotIn('recovery_code', stored_keys)
        self.assertNotIn('master_key', stored_keys)

    def test_create_twice_with_expected_zero_conflicts(self):
        blob = make_blob(self.mongo_user.id, version=1)
        self.assertEqual(self._put(blob, 0).status_code, status.HTTP_200_OK)
        stale = make_blob(self.mongo_user.id, version=1)
        resp = self._put(stale, 0)
        self.assertEqual(resp.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(resp.data['code'], 2002)
        self.assertEqual(NoteKeyRecovery.objects.count(), 1)

    def test_update_requires_expected_version_and_increments(self):
        first = make_blob(self.mongo_user.id, version=1)
        self.assertEqual(self._put(first, 0).status_code, status.HTTP_200_OK)

        second = make_blob(self.mongo_user.id, version=2)
        resp = self._put(second, 1)
        self.assertEqual(resp.status_code, status.HTTP_200_OK, resp.data)
        self.assertEqual(resp.data['data']['version'], 2)
        self.assertEqual(resp.data['data']['recovery'], second)
        self.assertEqual(
            self.client.get(URL).data['data']['recovery'],
            second,
        )

        # 旧版本重放必须 409，且不覆盖 v2
        replay = make_blob(self.mongo_user.id, version=2)
        conflict = self._put(replay, 1)
        self.assertEqual(conflict.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(
            self.client.get(URL).data['data']['recovery'],
            second,
        )

    def test_rejects_version_not_incrementing_by_one(self):
        first = make_blob(self.mongo_user.id, version=1)
        self.assertEqual(self._put(first, 0).status_code, status.HTTP_200_OK)
        bad = make_blob(self.mongo_user.id, version=3)
        resp = self._put(bad, 1)
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(resp.data['code'], 3001)

        initial_bad = make_blob(self.mongo_user.id, version=2)
        fresh_client = APIClient()
        fresh_user = User.objects.create_user(
            username='recoveryfresh',
            email='recoveryfresh@example.com',
            password='testpassword',
        )
        fresh_client.force_authenticate(user=fresh_user)
        fresh_mongo = mongo_user_for(fresh_user)
        resp = self._put(
            make_blob(fresh_mongo.id, version=2), 0, client=fresh_client
        )
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        NoteKeyRecovery.objects(user=fresh_mongo).delete()

    def test_rejects_wrong_user_id_and_unexpected_payload_keys(self):
        wrong_user = make_blob(os.urandom(8).hex(), version=1)
        resp = self._put(wrong_user, 0)
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(NoteKeyRecovery.objects.count(), 0)

        extra_top = self.client.put(
            URL,
            {
                'recovery': make_blob(self.mongo_user.id),
                'expected_version': 0,
                'plaintext': 'secret',
            },
            format='json',
        )
        self.assertEqual(extra_top.status_code, status.HTTP_400_BAD_REQUEST)

        blob = make_blob(self.mongo_user.id)
        blob['plaintext'] = 'secret'
        resp = self._put(blob, 0)
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(NoteKeyRecovery.objects.count(), 0)

    def test_rejects_invalid_field_lengths_and_kdf(self):
        cases = [
            {'v': 2},
            {'alg': 'aes-128-cbc'},
            {'version': 0},
            {'version': True},
            {'key_id': b64(os.urandom(4))},
            {'nonce': b64(os.urandom(8))},
            {'ciphertext': b64(os.urandom(32))},
            {'kdf': {'name': 'hkdf-sha512', 'salt': b64(os.urandom(16))}},
            {'kdf': {'name': 'hkdf-sha256', 'salt': b64(os.urandom(8))}},
            {'kdf': {'name': 'hkdf-sha256', 'salt': b64(os.urandom(16)), 'extra': 1}},
        ]
        for overrides in cases:
            blob = make_blob(self.mongo_user.id)
            blob.update(overrides)
            resp = self._put(blob, 0)
            self.assertEqual(
                resp.status_code,
                status.HTTP_400_BAD_REQUEST,
                overrides,
            )
            self.assertEqual(NoteKeyRecovery.objects.count(), 0, overrides)

    def test_other_user_cannot_read_or_overwrite_record(self):
        first = make_blob(self.mongo_user.id, version=1)
        self.assertEqual(self._put(first, 0).status_code, status.HTTP_200_OK)

        other_user = User.objects.create_user(
            username='recoveryother',
            email='recoveryother@example.com',
            password='testpassword',
        )
        other_client = APIClient()
        other_client.force_authenticate(user=other_user)
        other_mongo = mongo_user_for(other_user)

        self.assertIsNone(other_client.get(URL).data['data']['recovery'])
        # 拿 A 的 blob 绑 B 的 user_id 不匹配；伪造匹配 B 的 blob 只创建 B 自己的记录
        forged = make_blob(other_mongo.id, version=1)
        resp = self._put(forged, 0, client=other_client)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(
            self.client.get(URL).data['data']['recovery'],
            first,
        )
        NoteKeyRecovery.objects(user=other_mongo).delete()
