"""知识库成员管理接口测试。

覆盖此前前端没有接线、后端也没有回归保护的一组端点：
    GET    /api/v1/knowledge-bases/{kb}/members/
    POST   /api/v1/knowledge-bases/{kb}/members/
    PUT    /api/v1/knowledge-bases/{kb}/members/{user_id}/
    DELETE /api/v1/knowledge-bases/{kb}/members/{user_id}/

同时锁定两条容易回归的口径：
1) 视图必须把 Django user 解析为 Mongo user 后再交给服务层，
   否则 force_authenticate / Session 入口下所有者判定永远失败；
2) 成员列表返回 {user: {id, username, email}, role, joined_at}，
   前端不再从 member.id/member.name 读取。
"""

import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from knowledge_base.mongodb_models import KnowledgeBase, KnowledgeBaseMember
from notes.tests.helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


class KnowledgeBaseMembersTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        KnowledgeBase.objects.all().delete()

        self.client = APIClient()
        self.owner_django = User.objects.create_user(
            username='kb_owner', email='owner@example.com', password='testpassword'
        )
        self.member_django = User.objects.create_user(
            username='kb_member', email='member@example.com', password='testpassword'
        )
        self.viewer_django = User.objects.create_user(
            username='kb_viewer', email='viewer@example.com', password='testpassword'
        )
        self.owner = mongo_user_for(self.owner_django)
        self.member = mongo_user_for(self.member_django)
        self.viewer = mongo_user_for(self.viewer_django)

        self.client.force_authenticate(user=self.owner_django)
        self.kb = KnowledgeBase(
            id=uuid.uuid4(),
            name='团队知识库',
            owner=self.owner,
            type='team',
        ).save()

    def tearDown(self):
        KnowledgeBase.objects.all().delete()

    def _members_url(self):
        return f'/api/v1/knowledge-bases/{self.kb.id}/members/'

    def _member_url(self, user_id):
        return f'{self._members_url()}{user_id}/'

    def test_list_members_returns_nested_user_and_role(self):
        self.kb.members = [KnowledgeBaseMember(user=self.member, role='editor')]
        self.kb.save()

        response = self.client.get(self._members_url())

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(len(response.data), 1)
        item = response.data[0]
        self.assertEqual(item['role'], 'editor')
        self.assertEqual(item['user']['id'], str(self.member.id))
        self.assertEqual(item['user']['username'], 'kb_member')
        self.assertEqual(item['user']['email'], 'member@example.com')
        self.assertNotIn('user_id', item)
        self.assertIn('joined_at', item)

    def test_owner_adds_member_by_username(self):
        response = self.client.post(
            self._members_url(),
            {'username': 'kb_member', 'role': 'editor'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.kb.reload()
        self.assertEqual(len(self.kb.members), 1)
        self.assertEqual(str(self.kb.members[0].user.id), str(self.member.id))
        self.assertEqual(self.kb.members[0].role, 'editor')
        self.assertEqual(response.data[0]['user']['username'], 'kb_member')

    def test_owner_adds_member_by_user_id(self):
        response = self.client.post(
            self._members_url(),
            {'user_id': str(self.member.id), 'role': 'viewer'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.kb.reload()
        self.assertEqual(self.kb.members[0].role, 'viewer')

    def test_add_unknown_user_returns_404(self):
        response = self.client.post(
            self._members_url(),
            {'username': 'does-not-exist'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND, response.data)
        self.kb.reload()
        self.assertEqual(len(self.kb.members), 0)

    def test_add_requires_user_id_or_username(self):
        response = self.client.post(self._members_url(), {'role': 'viewer'}, format='json')

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)

    def test_duplicate_member_returns_400(self):
        self.client.post(
            self._members_url(),
            {'username': 'kb_member', 'role': 'editor'},
            format='json',
        )

        response = self.client.post(
            self._members_url(),
            {'username': 'kb_member', 'role': 'viewer'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)
        self.kb.reload()
        self.assertEqual(len(self.kb.members), 1)

    def test_viewer_member_cannot_add_another_member(self):
        self.kb.members = [KnowledgeBaseMember(user=self.viewer, role='viewer')]
        self.kb.save()
        self.client.force_authenticate(user=self.viewer_django)

        response = self.client.post(
            self._members_url(),
            {'username': 'kb_member', 'role': 'viewer'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN, response.data)
        self.kb.reload()
        self.assertEqual(len(self.kb.members), 1)

    def test_owner_updates_member_role(self):
        self.kb.members = [KnowledgeBaseMember(user=self.member, role='viewer')]
        self.kb.save()

        response = self.client.put(
            self._member_url(self.member.id),
            {'role': 'admin'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.kb.reload()
        self.assertEqual(self.kb.members[0].role, 'admin')
        self.assertEqual(response.data[0]['role'], 'admin')

    def test_update_unknown_member_returns_400(self):
        response = self.client.put(
            self._member_url(self.member.id),
            {'role': 'admin'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)

    def test_owner_removes_member(self):
        self.kb.members = [KnowledgeBaseMember(user=self.member, role='editor')]
        self.kb.save()

        response = self.client.delete(self._member_url(self.member.id))

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, response.data)
        self.kb.reload()
        self.assertEqual(len(self.kb.members), 0)

    def test_cannot_remove_owner(self):
        # 所有者即使出现在 members 中也不可被移除。
        self.kb.members = [KnowledgeBaseMember(user=self.owner, role='admin')]
        self.kb.save()

        response = self.client.delete(self._member_url(self.owner.id))

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)
        self.kb.reload()
        self.assertEqual(len(self.kb.members), 1)

    def test_non_member_cannot_list_private_members(self):
        self.client.force_authenticate(user=self.member_django)

        response = self.client.get(self._members_url())

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN, response.data)

    def test_detail_reports_owner_admin_and_viewer_roles(self):
        """详情 my_role 供前端预隐藏无权限的成员管理入口。"""
        self.kb.members = [
            KnowledgeBaseMember(user=self.member, role='admin'),
            KnowledgeBaseMember(user=self.viewer, role='viewer'),
        ]
        self.kb.save()
        detail_url = f'/api/v1/knowledge-bases/{self.kb.id}/'

        owner_response = self.client.get(detail_url)
        self.assertEqual(owner_response.status_code, status.HTTP_200_OK, owner_response.data)
        self.assertEqual(owner_response.data['my_role'], 'owner')

        self.client.force_authenticate(user=self.member_django)
        admin_response = self.client.get(detail_url)
        self.assertEqual(admin_response.status_code, status.HTTP_200_OK, admin_response.data)
        self.assertEqual(admin_response.data['my_role'], 'admin')

        self.client.force_authenticate(user=self.viewer_django)
        viewer_response = self.client.get(detail_url)
        self.assertEqual(viewer_response.status_code, status.HTTP_200_OK, viewer_response.data)
        self.assertEqual(viewer_response.data['my_role'], 'viewer')

    def test_list_includes_my_role_for_accessible_knowledge_bases(self):
        self.kb.members = [KnowledgeBaseMember(user=self.member, role='editor')]
        self.kb.save()

        owner_response = self.client.get('/api/v1/knowledge-bases/')
        self.assertEqual(owner_response.status_code, status.HTTP_200_OK, owner_response.data)
        owner_item = owner_response.data['results'][0]
        self.assertEqual(owner_item['my_role'], 'owner')

        self.client.force_authenticate(user=self.member_django)
        member_response = self.client.get('/api/v1/knowledge-bases/')
        self.assertEqual(member_response.status_code, status.HTTP_200_OK, member_response.data)
        member_item = member_response.data['results'][0]
        self.assertEqual(member_item['my_role'], 'editor')

    def test_public_knowledge_base_non_member_has_no_my_role(self):
        self.kb.is_public = True
        self.kb.save()
        self.client.force_authenticate(user=self.member_django)

        response = self.client.get(f'/api/v1/knowledge-bases/{self.kb.id}/')

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertIsNone(response.data['my_role'])
