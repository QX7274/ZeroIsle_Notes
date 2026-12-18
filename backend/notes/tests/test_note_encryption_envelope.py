"""NA-EXT-06：笔记加密信封的 API 写入/更新护栏。

服务端不持密钥、不解密；这些用例验证的是「只存信封、拒绝明文冒充」：
- 合法信封可以创建/更新，落库标题固定为占位、正文/搜索文本/标签/附件清空；
- 信封缺失、note_id 不匹配、明文字段非空、明文密钥上传一律 400；
- 已加密笔记不能被未显式声明 is_encrypted=true 的更新降级成明文。
"""

import base64
import os
import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Note

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


def b64(raw):
    return base64.b64encode(raw).decode('ascii')


def make_envelope(note_id):
    """结构合法的信封；服务端不解密，密文内容无需真实可解。"""
    return {
        'v': 1,
        'alg': 'aes-256-gcm',
        'note_id': str(note_id),
        'nonce': b64(os.urandom(12)),
        'ciphertext': b64(os.urandom(48)),
        'wrapped_dek': {
            'nonce': b64(os.urandom(12)),
            'ciphertext': b64(os.urandom(48)),
        },
    }


def encrypted_payload(note_id, **overrides):
    payload = {
        'id': str(note_id),
        'title': '加密笔记',
        'content': '',
        'type': 'text',
        'is_encrypted': True,
        'encryption_version': 1,
        'encrypted_payload': make_envelope(note_id),
    }
    payload.update(overrides)
    return payload


class NoteEncryptionEnvelopeApiTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.client = APIClient()
        self.user = User.objects.create_user(
            username='encenvelope', email='encenvelope@example.com', password='testpassword'
        )
        self.client.force_authenticate(user=self.user)
        self.mongo_user = mongo_user_for(self.user)

    def tearDown(self):
        Note.objects.filter(user=self.mongo_user).delete()

    def _create_encrypted(self):
        note_id = uuid.uuid4()
        resp = self.client.post(
            '/api/v1/notes/notes/',
            encrypted_payload(note_id),
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED, resp.data)
        return note_id

    def test_create_valid_envelope_stores_only_ciphertext_and_placeholder(self):
        note_id = self._create_encrypted()
        note = Note.objects.get(id=note_id)

        self.assertTrue(note.is_encrypted)
        self.assertEqual(note.title, '加密笔记')
        self.assertEqual(note.content, '')
        self.assertEqual(note.search_text, '')
        self.assertEqual(note.encryption_version, 1)
        self.assertEqual(note.encrypted_payload['note_id'], str(note_id))
        self.assertFalse(bool(note.encryption_key))

    def test_create_rejects_envelope_with_plaintext_content(self):
        note_id = uuid.uuid4()
        resp = self.client.post(
            '/api/v1/notes/notes/',
            encrypted_payload(note_id, content='真实明文正文'),
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(Note.objects(id=note_id).first())

    def test_create_rejects_missing_envelope(self):
        note_id = uuid.uuid4()
        payload = encrypted_payload(note_id)
        payload.pop('encrypted_payload')
        resp = self.client.post('/api/v1/notes/notes/', payload, format='json')

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(Note.objects(id=note_id).first())

    def test_create_rejects_note_id_mismatch(self):
        note_id = uuid.uuid4()
        other_id = uuid.uuid4()
        resp = self.client.post(
            '/api/v1/notes/notes/',
            encrypted_payload(note_id, encrypted_payload=make_envelope(other_id)),
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(Note.objects(id=note_id).first())

    def test_create_rejects_plain_note_carrying_envelope(self):
        note_id = uuid.uuid4()
        payload = {
            'id': str(note_id),
            'title': '普通笔记',
            'content': '普通正文',
            'is_encrypted': False,
            'encrypted_payload': make_envelope(note_id),
        }
        resp = self.client.post('/api/v1/notes/notes/', payload, format='json')

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(Note.objects(id=note_id).first())

    def test_create_still_rejects_uploaded_encryption_key(self):
        note_id = uuid.uuid4()
        resp = self.client.post(
            '/api/v1/notes/notes/',
            encrypted_payload(note_id, encryption_key='client-secret'),
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(Note.objects(id=note_id).first())

    def test_update_encrypted_note_requires_explicit_flag(self):
        note_id = self._create_encrypted()
        original = Note.objects.get(id=note_id)
        original_envelope_id = original.encrypted_payload['nonce']

        resp = self.client.put(
            f'/api/v1/notes/notes/{note_id}/',
            {'id': str(note_id), 'title': '加密笔记', 'content': ''},
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        note = Note.objects.get(id=note_id)
        self.assertTrue(note.is_encrypted)
        self.assertEqual(note.encrypted_payload['nonce'], original_envelope_id)

    def test_update_encrypted_note_replaces_envelope_and_clears_plaintext(self):
        note_id = self._create_encrypted()
        new_envelope = make_envelope(note_id)
        resp = self.client.put(
            f'/api/v1/notes/notes/{note_id}/',
            encrypted_payload(
                note_id,
                encrypted_payload=new_envelope,
                search_text='不该出现的明文索引',
                attachments=[{'name': 'secret.pdf'}],
            ),
            format='json',
        )

        # 明文字段非空必须 400，不能因为「反正是加密笔记」就静默接受。
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

        resp = self.client.put(
            f'/api/v1/notes/notes/{note_id}/',
            encrypted_payload(note_id, encrypted_payload=new_envelope),
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK, resp.data)
        note = Note.objects.get(id=note_id)
        self.assertTrue(note.is_encrypted)
        self.assertEqual(note.title, '加密笔记')
        self.assertEqual(note.content, '')
        self.assertEqual(note.encrypted_payload, new_envelope)
        self.assertEqual(list(note.tags or []), [])
        self.assertEqual(list(note.attachments or []), [])
