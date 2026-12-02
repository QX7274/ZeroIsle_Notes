"""分类扩展动作契约：statistics / batch_delete / move_notes / merge。

客户端 `src/services/api/categoryApi.js` 早已调用这 4 个 action，但后端此前只有
notes / tree，在线必然 404。本文件锁定真实路由与用户隔离。
"""

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Category, Note

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()

CATEGORIES_API = '/api/v1/notes/categories/'


class RealmCategoryActionTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.user_a = User.objects.create_user(
            username='cat-a', email='cat-a@example.com', password='p'
        )
        self.user_b = User.objects.create_user(
            username='cat-b', email='cat-b@example.com', password='p'
        )
        self.mongo_a = mongo_user_for(self.user_a)
        self.mongo_b = mongo_user_for(self.user_b)
        self.client_a = self._client_for(self.user_a)
        self.client_b = self._client_for(self.user_b)

    def _client_for(self, django_user):
        client = APIClient()
        client.force_authenticate(user=django_user)
        return client

    def _category(self, name, user=None, parent=None):
        return Category(name=name, user=user or self.mongo_a, parent=parent).save()

    def _note(self, title, category, user=None):
        return Note(
            title=title,
            content='内容',
            user=user or self.mongo_a,
            category=category,
        ).save()

    def test_statistics_reports_notes_favorites_and_children(self):
        category = self._category('统计分类')
        child = self._category('子分类', parent=category)
        self._note('普通笔记', category)
        favorite = self._note('收藏笔记', category)
        favorite.is_favorite = True
        favorite.save()

        response = self.client_a.get(f'{CATEGORIES_API}{category.id}/statistics/')

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['note_count'], 2)
        self.assertEqual(response.data['favorite_count'], 1)
        self.assertEqual(response.data['child_count'], 1)
        self.assertEqual(response.data['category_id'], str(category.id))
        # 子分类自身没有笔记
        child_stats = self.client_a.get(f'{CATEGORIES_API}{child.id}/statistics/')
        self.assertEqual(child_stats.data['note_count'], 0)

    def test_statistics_is_isolated_per_user(self):
        category = self._category('A 的分类')
        response = self.client_b.get(f'{CATEGORIES_API}{category.id}/statistics/')
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_batch_delete_removes_empty_and_skips_non_empty(self):
        empty = self._category('空分类')
        with_notes = self._category('有笔记分类')
        with_children = self._category('有子分类')
        self._category('子', parent=with_children)
        self._note('占位', with_notes)

        response = self.client_a.post(
            f'{CATEGORIES_API}batch_delete/',
            {'ids': [str(empty.id), str(with_notes.id), str(with_children.id), 'not-a-uuid']},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['deleted'], [str(empty.id)])
        reasons = {item['id']: item['reason'] for item in response.data['skipped']}
        self.assertEqual(reasons[str(with_notes.id)], 'has_notes')
        self.assertEqual(reasons[str(with_children.id)], 'has_children')
        self.assertEqual(reasons['not-a-uuid'], 'not_found')
        self.assertTrue(Category.objects.get(id=empty.id).is_deleted)
        self.assertFalse(Category.objects.get(id=with_notes.id).is_deleted)

    def test_batch_delete_requires_ids(self):
        response = self.client_a.post(f'{CATEGORIES_API}batch_delete/', {}, format='json')
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_move_notes_reassigns_only_owned_notes(self):
        source = self._category('源')
        target = self._category('目标')
        note = self._note('要移动', source)
        foreign_note = self._note('别人的', source, user=self.mongo_b)

        response = self.client_a.post(
            f'{CATEGORIES_API}{target.id}/move_notes/',
            {'note_ids': [str(note.id), str(foreign_note.id)]},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['moved'], 1)
        self.assertEqual(Note.objects.get(id=note.id).category.id, target.id)
        self.assertEqual(Note.objects.get(id=foreign_note.id).category.id, source.id)

    def test_merge_moves_notes_and_children_then_deletes_source(self):
        source = self._category('待合并')
        target = self._category('合并目标')
        child = self._category('源子分类', parent=source)
        note = self._note('源笔记', source)

        response = self.client_a.post(
            f'{CATEGORIES_API}merge/',
            {'source_id': str(source.id), 'target_id': str(target.id)},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data['moved_notes'], 1)
        self.assertEqual(response.data['moved_children'], 1)
        self.assertEqual(Note.objects.get(id=note.id).category.id, target.id)
        self.assertEqual(Category.objects.get(id=child.id).parent.id, target.id)
        self.assertTrue(Category.objects.get(id=source.id).is_deleted)

    def test_merge_rejects_self_and_missing_target(self):
        source = self._category('自身')
        response = self.client_a.post(
            f'{CATEGORIES_API}merge/',
            {'source_id': str(source.id), 'target_id': str(source.id)},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

        missing = self.client_a.post(
            f'{CATEGORIES_API}merge/',
            {'source_id': str(source.id), 'target_id': '00000000-0000-0000-0000-000000000000'},
            format='json',
        )
        self.assertEqual(missing.status_code, status.HTTP_404_NOT_FOUND)