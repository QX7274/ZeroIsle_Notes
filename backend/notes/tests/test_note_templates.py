"""笔记模板 API（NA-DATA-10）回归。

原视图按 ``user`` / ``is_deleted`` / ``increment_view_count`` 查询模型不存在的字段，
任何模板请求都会 500。本套件锁定真实模型口径：
- Django User → MongoUser（``created_by``）；
- 分类/标签只能引用当前用户自己的文档；
- 应用模板复制为当前用户的 Markdown 笔记并累加 ``use_count``；
- 非创建者不能改/删，非本人且非公开不能读/应用。
"""

import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Category, Note, NoteTemplate, Tag

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()

NOTES_API = '/api/v1/notes/'
TEMPLATES_API = NOTES_API + 'templates/'


class NoteTemplateApiTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.user_a = User.objects.create_user(
            username='template-a', email='template-a@example.com', password='p'
        )
        self.user_b = User.objects.create_user(
            username='template-b', email='template-b@example.com', password='p'
        )
        self.mongo_a = mongo_user_for(self.user_a)
        self.mongo_b = mongo_user_for(self.user_b)

        self.category_a = Category.objects.create(
            id=uuid.uuid4(), user=self.mongo_a, name='工作'
        )
        self.category_b = Category.objects.create(
            id=uuid.uuid4(), user=self.mongo_b, name='他人分类'
        )
        self.tag_a = Tag.objects.create(
            id=uuid.uuid4(), user=self.mongo_a, name='周报'
        )
        self.tag_b = Tag.objects.create(
            id=uuid.uuid4(), user=self.mongo_b, name='他人标签'
        )

    def _client_for(self, django_user):
        client = APIClient()
        client.force_authenticate(user=django_user)
        return client

    def _make_template(self, owner, **overrides):
        payload = {
            'title': '周报模板',
            'content': '# 周报\n\n- 进展',
            'created_by': owner,
        }
        payload.update(overrides)
        return NoteTemplate.objects.create(**payload)

    # ------------------------------------------------------------------- list
    def test_list_returns_only_own_templates_with_nested_category_and_tags(self):
        self._make_template(
            self.mongo_a,
            category=self.category_a,
            tags=[self.tag_a],
            template_type='weekly',
        )
        self._make_template(self.mongo_b, title='他人模板')

        response = self._client_for(self.user_a).get(TEMPLATES_API)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        body = response.json()
        self.assertEqual(len(body), 1)
        item = body[0]
        self.assertEqual(item['title'], '周报模板')
        self.assertEqual(item['template_type'], 'weekly')
        self.assertEqual(
            item['category'], {'id': str(self.category_a.id), 'name': '工作'}
        )
        self.assertEqual(item['tags'][0]['id'], str(self.tag_a.id))
        self.assertEqual(item['tags'][0]['name'], '周报')

    def test_list_filters_by_own_category_and_rejects_invalid_uuid(self):
        self._make_template(self.mongo_a, category=self.category_a)
        other_category = Category.objects.create(
            id=uuid.uuid4(), user=self.mongo_a, name='生活'
        )
        self._make_template(self.mongo_a, title='生活模板', category=other_category)

        client = self._client_for(self.user_a)
        response = client.get(
            TEMPLATES_API, {'category': str(self.category_a.id)}
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual([item['title'] for item in response.json()], ['周报模板'])

        bad = client.get(TEMPLATES_API, {'category': 'not-a-uuid'})
        self.assertEqual(bad.status_code, status.HTTP_400_BAD_REQUEST)

    # ----------------------------------------------------------------- create
    def test_create_uses_created_by_and_resolves_category_tags(self):
        response = self._client_for(self.user_a).post(
            TEMPLATES_API,
            {
                'title': ' 项目模板 ',
                'content': '# 项目',
                'description': '项目启动',
                'template_type': 'project',
                'category_id': str(self.category_a.id),
                'tag_ids': [str(self.tag_a.id)],
                'is_public': True,
            },
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        body = response.json()
        self.assertEqual(body['title'], '项目模板')
        self.assertTrue(body['is_public'])
        self.assertEqual(body['created_by'], str(self.mongo_a.id))
        self.assertEqual(body['created_by_username'], 'template-a')
        self.assertEqual(body['category']['name'], '工作')

        template = NoteTemplate.objects.get(id=body['id'])
        self.assertEqual(template.created_by.id, self.mongo_a.id)
        self.assertEqual(template.category.id, self.category_a.id)
        self.assertEqual([tag.id for tag in template.tags], [self.tag_a.id])

    def test_create_rejects_foreign_category_or_tag(self):
        client = self._client_for(self.user_a)
        for payload in (
            {
                'title': 't',
                'content': 'c',
                'category_id': str(self.category_b.id),
            },
            {'title': 't', 'content': 'c', 'tag_ids': [str(self.tag_b.id)]},
            {'title': 't', 'content': 'c', 'tag_ids': [str(self.tag_a.id), 'bad']},
        ):
            response = client.post(TEMPLATES_API, payload, format='json')
            self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

        self.assertEqual(NoteTemplate.objects.count(), 0)

    # -------------------------------------------------------- retrieve/update
    def test_private_template_invisible_to_others(self):
        template = self._make_template(self.mongo_a)
        client_b = self._client_for(self.user_b)

        detail = client_b.get(f'{TEMPLATES_API}{template.id}/')
        self.assertEqual(detail.status_code, status.HTTP_403_FORBIDDEN)

        public_template = self._make_template(
            self.mongo_a, title='公开模板', is_public=True
        )
        detail = client_b.get(f'{TEMPLATES_API}{public_template.id}/')
        self.assertEqual(detail.status_code, status.HTTP_200_OK)
        self.assertEqual(detail.json()['title'], '公开模板')

    def test_update_and_delete_only_owner(self):
        template = self._make_template(self.mongo_a)
        client_b = self._client_for(self.user_b)
        payload = {'title': '被改标题'}

        self.assertEqual(
            client_b.patch(
                f'{TEMPLATES_API}{template.id}/', payload, format='json'
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            client_b.delete(f'{TEMPLATES_API}{template.id}/').status_code,
            status.HTTP_403_FORBIDDEN,
        )

        client_a = self._client_for(self.user_a)
        updated = client_a.patch(
            f'{TEMPLATES_API}{template.id}/',
            {'title': '新标题', 'category_id': None, 'tag_ids': []},
            format='json',
        )
        self.assertEqual(updated.status_code, status.HTTP_200_OK)
        body = updated.json()
        self.assertEqual(body['title'], '新标题')
        self.assertIsNone(body['category'])
        self.assertEqual(body['tags'], [])

        deleted = client_a.delete(f'{TEMPLATES_API}{template.id}/')
        self.assertEqual(deleted.status_code, status.HTTP_204_NO_CONTENT)
        self.assertIsNone(NoteTemplate.objects(id=template.id).first())

    def test_invalid_template_id_returns_404(self):
        response = self._client_for(self.user_a).get(
            f'{TEMPLATES_API}not-a-uuid/'
        )
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    # ------------------------------------------------------------------ apply
    def test_apply_copies_markdown_note_and_increments_use_count(self):
        template = self._make_template(
            self.mongo_a,
            title='会议模板',
            content='# 会议\n\n- 议题',
            category=self.category_a,
            tags=[self.tag_a],
        )

        response = self._client_for(self.user_a).post(
            f'{TEMPLATES_API}{template.id}/apply/',
            {'title': '周一会议'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        body = response.json()
        self.assertEqual(body['title'], '周一会议')
        note = Note.objects.get(id=body['note_id'])
        self.assertEqual(note.user.id, self.mongo_a.id)
        self.assertEqual(note.note_type, 'markdown')
        self.assertEqual(note.content, '# 会议\n\n- 议题')
        self.assertEqual(note.category.id, self.category_a.id)
        self.assertEqual([tag.id for tag in note.tags], [self.tag_a.id])

        template.reload()
        self.assertEqual(template.use_count, 1)

    def test_apply_public_template_does_not_copy_foreign_refs(self):
        template = self._make_template(
            self.mongo_b,
            title='公开周报',
            content='# 周报',
            is_public=True,
            category=self.category_b,
            tags=[self.tag_b],
        )

        response = self._client_for(self.user_a).post(
            f'{TEMPLATES_API}{template.id}/apply/', {}, format='json'
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        body = response.json()
        self.assertEqual(body['title'], '公开周报')
        note = Note.objects.get(id=body['note_id'])
        self.assertEqual(note.user.id, self.mongo_a.id)
        self.assertIsNone(note.category)
        self.assertEqual(list(note.tags or []), [])

    def test_apply_private_template_of_others_returns_403(self):
        template = self._make_template(self.mongo_b)

        response = self._client_for(self.user_a).post(
            f'{TEMPLATES_API}{template.id}/apply/', {}, format='json'
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(Note.objects.count(), 0)
        template.reload()
        self.assertEqual(template.use_count, 0)

    # --------------------------------------------------------------- actions
    def test_public_templates_lists_public_only_sorted_by_use_count(self):
        low = self._make_template(
            self.mongo_b, title='少用', is_public=True, use_count=1
        )
        high = self._make_template(
            self.mongo_b, title='常用', is_public=True, use_count=9
        )
        self._make_template(self.mongo_b, title='私有')

        response = self._client_for(self.user_a).get(
            TEMPLATES_API + 'public_templates/'
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        titles = [item['title'] for item in response.json()]
        self.assertEqual(titles, ['常用', '少用'])
        self.assertEqual(
            {item['id'] for item in response.json()},
            {str(low.id), str(high.id)},
        )

    def test_categories_action_deduplicates_own_template_categories(self):
        self._make_template(self.mongo_a, category=self.category_a)
        self._make_template(self.mongo_a, title='另一个', category=self.category_a)

        response = self._client_for(self.user_a).get(TEMPLATES_API + 'categories/')

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        body = response.json()
        self.assertEqual(len(body), 1)
        self.assertEqual(body[0]['id'], str(self.category_a.id))
