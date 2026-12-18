"""多级标签（NA-ORG-11）契约。

Tag 之前只有分类关联，没有 parent；创建/更新也只接受 name/color/category。
本套件覆盖：创建子标签、跨用户父标签拒绝、层级上限、循环拒绝、
删除父标签时子标签提升到祖父级，以及列表返回 parent 字段。
"""

import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Tag

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()

NOTES_API = '/api/v1/notes/'


class TagHierarchyTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.user_a = User.objects.create_user(
            username='tag-tree-a', email='tag-tree-a@example.com', password='p'
        )
        self.user_b = User.objects.create_user(
            username='tag-tree-b', email='tag-tree-b@example.com', password='p'
        )
        self.mongo_a = mongo_user_for(self.user_a)
        self.mongo_b = mongo_user_for(self.user_b)

    def _client_for(self, django_user):
        client = APIClient()
        client.force_authenticate(user=django_user)
        return client

    def _tag(self, name, parent=None, user=None):
        return Tag.objects.create(
            id=uuid.uuid4(),
            user=user or self.mongo_a,
            name=name,
            parent=parent,
        )

    def test_create_child_returns_parent_and_name(self):
        parent = self._tag('父标签')

        response = self._client_for(self.user_a).post(
            NOTES_API + 'tags/',
            {'name': '子标签', 'parent': str(parent.id)},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.content)
        body = response.json()
        self.assertEqual(body['parent'], str(parent.id))
        self.assertEqual(body['parent_name'], '父标签')
        child = Tag.objects.get(id=body['id'])
        self.assertEqual(child.parent.id, parent.id)

    def test_cannot_use_another_users_tag_as_parent(self):
        foreign_parent = self._tag('别人的标签', user=self.mongo_b)

        response = self._client_for(self.user_a).post(
            NOTES_API + 'tags/',
            {'name': '子标签', 'parent': str(foreign_parent.id)},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('父标签', response.json()['detail'])

    def test_depth_is_limited_to_five_levels(self):
        node = self._tag('第 1 级')
        for level in range(2, 6):
            node = self._tag(f'第 {level} 级', parent=node)

        response = self._client_for(self.user_a).post(
            NOTES_API + 'tags/',
            {'name': '第 6 级', 'parent': str(node.id)},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('5 级', response.json()['detail'])

    def test_cannot_create_cycle_on_update(self):
        parent = self._tag('父标签')
        child = self._tag('子标签', parent=parent)

        response = self._client_for(self.user_a).put(
            NOTES_API + f'tags/{parent.id}/',
            {'name': '父标签', 'parent': str(child.id)},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('子标签', response.json()['detail'])

    def test_delete_parent_promotes_children_to_grandparent(self):
        grandparent = self._tag('祖父')
        parent = self._tag('父亲', parent=grandparent)
        child = self._tag('孩子', parent=parent)

        response = self._client_for(self.user_a).delete(
            NOTES_API + f'tags/{parent.id}/'
        )

        self.assertIn(response.status_code, (status.HTTP_200_OK, status.HTTP_204_NO_CONTENT), response.content)
        child.reload()
        self.assertFalse(child.is_deleted)
        self.assertEqual(child.parent.id, grandparent.id)

    def test_list_exposes_parent_and_supports_root_filter(self):
        root = self._tag('根')
        child = self._tag('子', parent=root)

        client = self._client_for(self.user_a)
        all_body = client.get(NOTES_API + 'tags/').json()
        by_name = {item['name']: item for item in all_body}
        self.assertIsNone(by_name['根']['parent'])
        self.assertEqual(by_name['子']['parent'], str(root.id))
        self.assertEqual(by_name['子']['parent_name'], '根')

        root_body = client.get(NOTES_API + 'tags/?parent=root').json()
        self.assertEqual([item['name'] for item in root_body], ['根'])

        children_body = client.get(
            NOTES_API + f'tags/?parent={child.parent.id}'
        ).json()
        self.assertEqual([item['name'] for item in children_body], ['子'])
