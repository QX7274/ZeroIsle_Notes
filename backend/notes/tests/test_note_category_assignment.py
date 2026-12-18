"""笔记分类写入契约（NA-ORG-07）。

客户端编辑器新增「分类」选择后，取消分类会显式上行 ``category_id: null``。
历史实现无法区分「传了 null」与「没传」：前者会保留旧分类，下次 pull 又把分类写回本地。
"""

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Category, Note

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()

NOTES_API = '/api/v1/notes/notes/'


class NoteCategoryAssignmentTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.user_a = User.objects.create_user(
            username='note-cat-a', email='note-cat-a@example.com', password='p'
        )
        self.user_b = User.objects.create_user(
            username='note-cat-b', email='note-cat-b@example.com', password='p'
        )
        self.mongo_a = mongo_user_for(self.user_a)
        self.mongo_b = mongo_user_for(self.user_b)
        self.client_a = APIClient()
        self.client_a.force_authenticate(user=self.user_a)

    def _category(self, name, user=None):
        return Category(name=name, user=user or self.mongo_a).save()

    def _note(self, title, category=None):
        return Note(
            title=title,
            content='内容',
            user=self.mongo_a,
            category=category,
        ).save()

    def test_explicit_null_clears_category(self):
        category = self._category('工作')
        note = self._note('会议纪要', category)

        response = self.client_a.put(
            f'{NOTES_API}{note.id}/',
            {'title': '会议纪要', 'content': '内容', 'category_id': None},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIsNone(Note.objects.get(id=note.id).category)

    def test_missing_category_field_keeps_category(self):
        category = self._category('工作')
        note = self._note('会议纪要', category)

        response = self.client_a.put(
            f'{NOTES_API}{note.id}/',
            {'title': '会议纪要', 'content': '更新后的正文'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(Note.objects.get(id=note.id).category.id, category.id)

    def test_cannot_assign_other_users_category(self):
        mine = self._category('我的分类')
        theirs = self._category('别人的分类', user=self.mongo_b)
        note = self._note('会议纪要', mine)

        response = self.client_a.put(
            f'{NOTES_API}{note.id}/',
            {'title': '会议纪要', 'content': '内容', 'category_id': str(theirs.id)},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(Note.objects.get(id=note.id).category.id, mine.id)
