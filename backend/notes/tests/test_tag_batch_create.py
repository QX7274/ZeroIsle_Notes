"""批量创建标签（NA-ORG-15）的逐条结果契约。

此前客户端只能循环单条 POST：一个失败会抛错，已创建的结果丢失，
重复名称也没有汇总。现在 `POST /notes/tags/batch/` 返回
created/skipped/failed 三段，单条失败不阻断其余标签。
"""

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Tag

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()

NOTES_API = '/api/v1/notes/'


class TagBatchCreateTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.user_a = User.objects.create_user(
            username='batch-a', email='batch-a@example.com', password='p'
        )
        self.user_b = User.objects.create_user(
            username='batch-b', email='batch-b@example.com', password='p'
        )
        self.mongo_a = mongo_user_for(self.user_a)
        self.mongo_b = mongo_user_for(self.user_b)

    def _client_for(self, django_user):
        client = APIClient()
        client.force_authenticate(user=django_user)
        return client

    def test_partial_result_reports_created_skipped_and_failed(self):
        Tag.objects.create(
            id='11111111-1111-1111-1111-111111111111',
            user=self.mongo_a,
            name='已存在',
        )

        response = self._client_for(self.user_a).post(
            NOTES_API + 'tags/batch/',
            {'names': ['已存在', '新标签', '', '重复', '重复', 'x' * 51]},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        body = response.json()
        self.assertEqual([item['name'] for item in body['created']], ['新标签', '重复'])
        # 同名只创建一次：已存在与批内重复都进入 skipped。
        self.assertEqual(body['skipped'], ['已存在', '重复'])
        self.assertEqual(len(body['failed']), 2)
        self.assertEqual(
            {tag.name for tag in Tag.objects.filter(user=self.mongo_a)},
            {'已存在', '新标签', '重复'},
        )

    def test_existing_tag_of_another_user_does_not_count_as_skipped(self):
        Tag.objects.create(
            id='22222222-2222-2222-2222-222222222222',
            user=self.mongo_b,
            name='共享名字',
        )

        response = self._client_for(self.user_a).post(
            NOTES_API + 'tags/batch/', {'names': ['共享名字']}, format='json'
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        body = response.json()
        self.assertEqual(len(body['created']), 1)
        self.assertEqual(body['skipped'], [])
        self.assertEqual(
            Tag.objects.filter(user=self.mongo_a, name='共享名字').count(), 1
        )
        self.assertEqual(
            Tag.objects.filter(user=self.mongo_b, name='共享名字').count(), 1
        )

    def test_empty_names_returns_400(self):
        client = self._client_for(self.user_a)
        for payload in ({}, {'names': []}, {'names': '不是数组'}):
            response = client.post(
                NOTES_API + 'tags/batch/', payload, format='json'
            )
            self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
