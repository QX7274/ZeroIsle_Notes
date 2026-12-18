"""笔记备份 REST 契约：字段必须与 NoteBackup 模型一致。

历史缺陷（NA-DATA-05）：视图读取 backup.title/content、按 note 过滤，而模型只有
file_name/backup_file 且 file_name 必填；导出/恢复必然 500，创建必然 400。
本套件锁定「备份=笔记快照」口径，并覆盖归属校验与软删除。
"""

import json
import os
import shutil
import uuid
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Note, NoteBackup

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


class NoteBackupApiTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        NoteBackup.objects.all().delete()

        self.owner = User.objects.create_user(
            username='backupowner', email='owner@example.com', password='testpassword'
        )
        self.outsider = User.objects.create_user(
            username='backupout', email='out@example.com', password='testpassword'
        )
        self.owner_mongo = mongo_user_for(self.owner)
        self.outsider_mongo = mongo_user_for(self.outsider)

        self.note = Note(
            id=uuid.uuid4(),
            user=self.owner_mongo,
            title='备份标题',
            content='备份正文',
        ).save()

        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)

    def tearDown(self):
        NoteBackup.objects.all().delete()
        Note.objects.filter(id=self.note.id).delete()
        shutil.rmtree(os.path.join('media', 'backups', str(self.note.id)), ignore_errors=True)

    def _create_backup(self, **overrides):
        payload = {'note': str(self.note.id), 'backup_type': 'manual'}
        payload.update(overrides)
        return self.client.post('/api/v1/notes/backups/', payload, format='json')

    def test_create_snapshots_title_and_content(self):
        resp = self._create_backup()

        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data['title'], '备份标题')
        self.assertEqual(resp.data['content'], '备份正文')
        self.assertEqual(str(resp.data['note']), str(self.note.id))

        doc = NoteBackup.objects.get(id=resp.data['id'])
        self.assertEqual(doc.user, self.owner_mongo)
        self.assertEqual(doc.note, self.note)
        self.assertTrue(doc.file_name)

    def test_create_rejects_foreign_note(self):
        foreign_note = Note(
            id=uuid.uuid4(), user=self.outsider_mongo, title='别人的', content='内容'
        ).save()

        resp = self.client.post(
            '/api/v1/notes/backups/',
            {'note': str(foreign_note.id), 'backup_type': 'manual'},
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)
        foreign_note.delete()

    def test_list_returns_only_current_users_backups_and_supports_note_filter(self):
        self.assertEqual(self._create_backup().status_code, status.HTTP_201_CREATED)

        resp = self.client.get('/api/v1/notes/backups/', format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp.data), 1)

        resp = self.client.get(
            f'/api/v1/notes/backups/?note_id={self.note.id}', format='json'
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp.data), 1)

        self.client.force_authenticate(user=self.outsider)
        resp = self.client.get('/api/v1/notes/backups/', format='json')
        self.assertEqual(resp.data, [])
        resp = self.client.get(
            f'/api/v1/notes/backups/?note_id={self.note.id}', format='json'
        )
        self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)

    def test_retrieve_and_destroy_are_owner_only(self):
        created = self._create_backup()
        detail_url = f"/api/v1/notes/backups/{created.data['id']}/"

        self.client.force_authenticate(user=self.outsider)
        self.assertEqual(self.client.get(detail_url).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.client.delete(detail_url).status_code, status.HTTP_404_NOT_FOUND)

        self.client.force_authenticate(user=self.owner)
        self.assertEqual(self.client.get(detail_url).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.delete(detail_url).status_code, status.HTTP_204_NO_CONTENT)

        doc = NoteBackup.objects.get(id=created.data['id'])
        self.assertTrue(doc.is_deleted)
        self.assertIsNotNone(doc.deleted_at)
        self.assertEqual(self.client.get('/api/v1/notes/backups/').data, [])

    def test_restore_overwrites_note_and_keeps_pre_restore_snapshot(self):
        created = self._create_backup()

        self.note.title = '修改后的标题'
        self.note.content = '修改后的正文'
        self.note.save()

        resp = self.client.post(
            f"/api/v1/notes/backups/{created.data['id']}/restore/", {}, format='json'
        )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        restored = Note.objects.get(id=self.note.id)
        self.assertEqual(restored.title, '备份标题')
        self.assertEqual(restored.content, '备份正文')

        new_backup = NoteBackup.objects.get(id=resp.data['new_backup_id'])
        self.assertEqual(new_backup.title, '修改后的标题')
        self.assertEqual(new_backup.content, '修改后的正文')
        self.assertEqual(new_backup.backup_type, 'auto')

    def test_export_writes_snapshot_json_files(self):
        self.assertEqual(self._create_backup().status_code, status.HTTP_201_CREATED)

        resp = self.client.post(
            '/api/v1/notes/backups/export/', {'note': str(self.note.id)}, format='json'
        )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp.data['exported_files']), 1)
        filepath = resp.data['exported_files'][0]
        self.assertTrue(os.path.exists(filepath))
        with open(filepath, encoding='utf-8') as f:
            payload = json.load(f)
        self.assertEqual(payload['title'], '备份标题')
        self.assertEqual(payload['content'], '备份正文')

    def test_auto_backup_creates_auto_snapshot(self):
        resp = self.client.post(
            '/api/v1/notes/backups/auto_backup/', {'note': str(self.note.id)}, format='json'
        )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        doc = NoteBackup.objects.get(id=resp.data['backup_id'])
        self.assertEqual(doc.backup_type, 'auto')
        self.assertEqual(doc.content, '备份正文')

    def test_import_backup_updates_note_from_json(self):
        payload = json.dumps({'title': '导入标题', 'content': '导入正文'}).encode('utf-8')
        upload = SimpleUploadedFile('backup.json', payload, content_type='application/json')

        with mock.patch('mongoengine.fields.GridFSProxy.put', return_value=None):
            resp = self.client.post(
                '/api/v1/notes/backups/import_backup/',
                {'note': str(self.note.id), 'file': upload},
                format='multipart',
            )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        note = Note.objects.get(id=self.note.id)
        self.assertEqual(note.title, '导入标题')
        self.assertEqual(note.content, '导入正文')
        backup = NoteBackup.objects.get(id=resp.data['backup_id'])
        self.assertEqual(backup.file_name, 'backup.json')

    def test_import_rejects_invalid_json(self):
        upload = SimpleUploadedFile('bad.json', b'not-json', content_type='application/json')

        resp = self.client.post(
            '/api/v1/notes/backups/import_backup/',
            {'note': str(self.note.id), 'file': upload},
            format='multipart',
        )

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

    def test_unauthenticated_requests_are_rejected(self):
        anonymous = APIClient()
        self.assertEqual(
            anonymous.get('/api/v1/notes/backups/').status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
