"""笔记协作 REST 契约：字段必须与 NoteCollaboration 模型一致。

历史缺陷（NA-EXT-02）：视图按 owner/collaborator/view 查询与写入，而模型字段是
user（协作者）/created_by（创建者）/permission(read|write|admin)，真实请求必然
匹配不到任何文档或写入失败。本套件锁定「创建者=笔记所有者、user=受邀协作者」口径。
"""

import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Note, NoteCollaboration

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


class NoteCollaborationApiTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        NoteCollaboration.objects.all().delete()

        self.owner = User.objects.create_user(
            username='collabowner', email='owner@example.com', password='testpassword'
        )
        self.collaborator = User.objects.create_user(
            username='collabguest', email='guest@example.com', password='testpassword'
        )
        self.outsider = User.objects.create_user(
            username='collabout', email='outsider@example.com', password='testpassword'
        )
        self.owner_mongo = mongo_user_for(self.owner)
        self.collaborator_mongo = mongo_user_for(self.collaborator)
        self.outsider_mongo = mongo_user_for(self.outsider)

        self.note = Note(
            id=uuid.uuid4(),
            user=self.owner_mongo,
            title='协作笔记',
            content='内容',
        ).save()

        self.client = APIClient()
        self.client.force_authenticate(user=self.owner)

    def tearDown(self):
        NoteCollaboration.objects.all().delete()
        Note.objects.filter(id=self.note.id).delete()

    def _create_collaboration(self, **overrides):
        payload = {
            'note': str(self.note.id),
            'user': str(self.collaborator_mongo.id),
            'permission': 'read',
        }
        payload.update(overrides)
        return self.client.post('/api/v1/notes/collaborations/', payload, format='json')

    def test_create_persists_model_fields_and_returns_them(self):
        resp = self._create_collaboration(permission='write')

        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data['permission'], 'write')
        self.assertEqual(str(resp.data['user']), str(self.collaborator_mongo.id))
        self.assertEqual(str(resp.data['created_by']), str(self.owner_mongo.id))

        doc = NoteCollaboration.objects.get(note=self.note, user=self.collaborator_mongo)
        self.assertEqual(doc.created_by, self.owner_mongo)
        self.assertEqual(doc.permission, 'write')
        self.assertTrue(doc.is_active)

    def test_create_accepts_legacy_collaborator_field(self):
        resp = self._create_collaboration(**{'user': None, 'collaborator': str(self.collaborator_mongo.id)})

        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertTrue(
            NoteCollaboration.objects.filter(
                note=self.note, user=self.collaborator_mongo, created_by=self.owner_mongo
            ).count() == 1
        )

    def test_create_rejects_note_owned_by_someone_else(self):
        foreign_note = Note(
            id=uuid.uuid4(),
            user=self.outsider_mongo,
            title='别人的笔记',
            content='内容',
        ).save()

        resp = self._create_collaboration(note=str(foreign_note.id))

        self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)
        self.assertFalse(NoteCollaboration.objects.filter(note=foreign_note).count())
        foreign_note.delete()

    def test_create_rejects_self_invitation(self):
        resp = self._create_collaboration(user=str(self.owner_mongo.id))

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

    def test_create_rejects_invalid_permission(self):
        resp = self._create_collaboration(permission='view')

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(NoteCollaboration.objects.filter(note=self.note).count())

    def test_create_rejects_duplicate_collaboration(self):
        self.assertEqual(self._create_collaboration().status_code, status.HTTP_201_CREATED)

        resp = self._create_collaboration()

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

    def test_list_returns_only_collaborations_created_by_current_user(self):
        self.assertEqual(self._create_collaboration().status_code, status.HTTP_201_CREATED)
        NoteCollaboration(
            note=self.note,
            user=self.outsider_mongo,
            created_by=self.collaborator_mongo,
            permission='read',
        ).save()

        resp = self.client.get('/api/v1/notes/collaborations/', format='json')

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp.data), 1)
        self.assertEqual(str(resp.data[0]['user']), str(self.collaborator_mongo.id))

    def test_retrieve_visible_to_creator_and_collaborator_only(self):
        created = self._create_collaboration()
        detail_url = f"/api/v1/notes/collaborations/{created.data['id']}/"

        self.assertEqual(self.client.get(detail_url).status_code, status.HTTP_200_OK)

        self.client.force_authenticate(user=self.collaborator)
        self.assertEqual(self.client.get(detail_url).status_code, status.HTTP_200_OK)

        self.client.force_authenticate(user=self.outsider)
        self.assertEqual(self.client.get(detail_url).status_code, status.HTTP_403_FORBIDDEN)

    def test_update_permission_by_creator_only(self):
        created = self._create_collaboration()
        detail_url = f"/api/v1/notes/collaborations/{created.data['id']}/"

        resp = self.client.patch(detail_url, {'permission': 'admin'}, format='json')

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(
            NoteCollaboration.objects.get(id=created.data['id']).permission, 'admin'
        )

        self.client.force_authenticate(user=self.collaborator)
        resp = self.client.patch(detail_url, {'permission': 'read'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)

    def test_update_rejects_invalid_permission(self):
        created = self._create_collaboration()
        detail_url = f"/api/v1/notes/collaborations/{created.data['id']}/"

        resp = self.client.patch(detail_url, {'permission': 'view'}, format='json')

        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

    def test_destroy_soft_deletes_for_creator_only(self):
        created = self._create_collaboration()
        detail_url = f"/api/v1/notes/collaborations/{created.data['id']}/"

        self.client.force_authenticate(user=self.collaborator)
        self.assertEqual(self.client.delete(detail_url).status_code, status.HTTP_404_NOT_FOUND)

        self.client.force_authenticate(user=self.owner)
        self.assertEqual(self.client.delete(detail_url).status_code, status.HTTP_204_NO_CONTENT)

        doc = NoteCollaboration.objects.get(id=created.data['id'])
        self.assertFalse(doc.is_active)
        self.assertEqual(
            self.client.get('/api/v1/notes/collaborations/').data, []
        )

    def test_my_collaborations_returns_notes_shared_with_me(self):
        self.assertEqual(self._create_collaboration().status_code, status.HTTP_201_CREATED)

        self.client.force_authenticate(user=self.collaborator)
        resp = self.client.get('/api/v1/notes/collaborations/my_collaborations/', format='json')

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp.data), 1)
        self.assertEqual(resp.data[0]['note_title'], '协作笔记')

        self.client.force_authenticate(user=self.owner)
        resp = self.client.get('/api/v1/notes/collaborations/my_collaborations/', format='json')
        self.assertEqual(resp.data, [])

    def test_unauthenticated_requests_are_rejected(self):
        anonymous = APIClient()

        self.assertEqual(
            anonymous.get('/api/v1/notes/collaborations/').status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        self.assertEqual(
            anonymous.post('/api/v1/notes/collaborations/', {}, format='json').status_code,
            status.HTTP_401_UNAUTHORIZED,
        )

    def test_create_accepts_username_without_user_id(self):
        resp = self.client.post(
            '/api/v1/notes/collaborations/',
            {
                'note': str(self.note.id),
                'username': 'collabguest',
                'permission': 'write',
            },
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_201_CREATED, resp.data)
        doc = NoteCollaboration.objects.get(note=self.note, user=self.collaborator_mongo)
        self.assertEqual(doc.permission, 'write')
        self.assertEqual(doc.created_by, self.owner_mongo)

    def test_create_unknown_username_returns_404(self):
        resp = self.client.post(
            '/api/v1/notes/collaborations/',
            {
                'note': str(self.note.id),
                'username': 'no-such-user',
                'permission': 'read',
            },
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)
        self.assertFalse(NoteCollaboration.objects.filter(note=self.note).count())

    def test_list_includes_collaborations_where_current_user_is_invited(self):
        self.assertEqual(self._create_collaboration().status_code, status.HTTP_201_CREATED)

        self.client.force_authenticate(user=self.collaborator)
        resp = self.client.get(
            f'/api/v1/notes/collaborations/?note_id={self.note.id}',
            format='json',
        )

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(len(resp.data), 1)
        self.assertEqual(str(resp.data[0]['created_by']), str(self.owner_mongo.id))
