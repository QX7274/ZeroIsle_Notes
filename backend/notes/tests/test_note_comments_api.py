"""笔记评论 API 回归（NA-EXT-01）。

覆盖此前客户端未接线的笔记评论端点，并锁定本次修复：
- 视图必须把 Django request.user 解析为 MongoUser 后再交给 CommentService，
  否则私有笔记的所有者比较永远失败、评论创建会因 ReferenceField 无法编码
  Django 模型而 500；
- 列表/创建/回复/点赞在有权与无权场景下给出可见结果，不静默伪装空。
"""

import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient, APIRequestFactory, force_authenticate

from notes.mongodb_models import Note, NoteComment
from notes.tests.helpers import mongo_user_for, reset_mongo_test_data
from notes.views.comment import NoteCommentViewSet
from users.mongodb_models import User as MongoUser

User = get_user_model()


class NoteCommentApiTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        Note.objects.all().delete()
        NoteComment.objects.all().delete()

        self.client = APIClient()
        self.owner_django = User.objects.create_user(
            username='comment_owner', email='owner@example.com', password='testpassword'
        )
        self.other_django = User.objects.create_user(
            username='comment_other', email='other@example.com', password='testpassword'
        )
        self.owner = mongo_user_for(self.owner_django)
        self.other = mongo_user_for(self.other_django)

        self.private_note = Note(
            id=uuid.uuid4(),
            user=self.owner,
            title='私有笔记',
            content='正文',
            is_public=False,
        ).save()
        self.public_note = Note(
            id=uuid.uuid4(),
            user=self.owner,
            title='公开笔记',
            content='正文',
            is_public=True,
        ).save()
        self.client.force_authenticate(user=self.owner_django)

    def tearDown(self):
        NoteComment.objects.all().delete()
        Note.objects.all().delete()

    def _list_url(self, note):
        return f'/api/v1/notes/comments/?note_id={note.id}'

    def test_owner_lists_comments_on_private_note(self):
        NoteComment(note=self.private_note, user=self.owner, content='第一条评论').save()

        response = self.client.get(self._list_url(self.private_note))

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data['count'], 1)
        item = response.data['results'][0]
        self.assertEqual(item['content'], '第一条评论')
        self.assertEqual(item['username'], 'comment_owner')
        self.assertEqual(item['user'], str(self.owner.id))

    def test_comment_counts_only_return_visible_notes(self):
        """NA-EXT-08：批量评论数只统计当前用户有权查看的笔记。"""
        NoteComment(note=self.private_note, user=self.owner, content='私有评论一').save()
        NoteComment(note=self.private_note, user=self.owner, content='私有评论二').save()
        NoteComment(note=self.public_note, user=self.owner, content='公开评论').save()
        NoteComment(
            note=self.private_note, user=self.owner, content='已删除评论', is_deleted=True
        ).save()

        url = (
            '/api/v1/notes/comments/counts/'
            f'?note_ids={self.private_note.id},{self.public_note.id}'
        )
        response = self.client.get(url)

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        counts = response.data['counts']
        self.assertEqual(counts[str(self.private_note.id)], 2)
        self.assertEqual(counts[str(self.public_note.id)], 1)

        # 其他用户只能看到公开笔记的计数，私有笔记的 id 不应出现在响应里。
        self.client.force_authenticate(user=self.other_django)
        other_response = self.client.get(url)

        self.assertEqual(other_response.status_code, status.HTTP_200_OK, other_response.data)
        other_counts = other_response.data['counts']
        self.assertNotIn(str(self.private_note.id), other_counts)
        self.assertEqual(other_counts[str(self.public_note.id)], 1)

    def test_comment_counts_requires_note_ids(self):
        response = self.client.get('/api/v1/notes/comments/counts/')

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)
        self.assertIn('note_ids', response.data['detail'])

    def test_comment_counts_limits_batch_size(self):
        note_ids = ','.join(str(uuid.uuid4()) for _ in range(101))

        response = self.client.get(
            f'/api/v1/notes/comments/counts/?note_ids={note_ids}'
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, response.data)
        self.assertIn('100', response.data['detail'])

    def test_owner_creates_comment_with_mongo_user(self):
        response = self.client.post(
            '/api/v1/notes/comments/',
            {'note': str(self.private_note.id), 'content': '新评论'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        saved = NoteComment.objects.get(id=response.data['id'])
        self.assertEqual(saved.user.id, self.owner.id)
        self.assertEqual(saved.note.id, self.private_note.id)

    def test_public_note_allows_other_user_to_comment(self):
        self.client.force_authenticate(user=self.other_django)

        response = self.client.post(
            '/api/v1/notes/comments/',
            {'note': str(self.public_note.id), 'content': '公开评论'},
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        saved = NoteComment.objects.get(id=response.data['id'])
        self.assertEqual(saved.user.id, self.other.id)

    def test_private_note_rejects_other_user_comment(self):
        self.client.force_authenticate(user=self.other_django)

        response = self.client.post(
            '/api/v1/notes/comments/',
            {'note': str(self.private_note.id), 'content': '越权评论'},
            format='json',
        )

        self.assertIn(
            response.status_code,
            (status.HTTP_400_BAD_REQUEST, status.HTTP_403_FORBIDDEN),
            response.data,
        )
        self.assertEqual(NoteComment.objects.count(), 0)

    def test_private_note_list_returns_403_not_empty_list(self):
        NoteComment(note=self.private_note, user=self.owner, content='仅所有者可见').save()
        self.client.force_authenticate(user=self.other_django)

        response = self.client.get(self._list_url(self.private_note))

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN, response.data)
        self.assertNotIn('results', response.data)

    def test_unmapped_django_user_gets_401_instead_of_empty_list(self):
        unmapped = User.objects.create_user(
            username='comment_unmapped', password='testpassword'
        )
        # post_save 信号会创建 Mongo 镜像；显式删除以模拟 Mongo 中查不到账号。
        # 这里直接调用视图而不经过 APIClient：真实请求会由
        # users.middleware.CustomAuthenticationMiddleware 注入（并按需补建）
        # request.mongo_user，走不到「解析失败」分支；本用例锁定的是
        # 解析确实失败时视图必须 401，而不是静默返回空列表。
        MongoUser.objects(username='comment_unmapped').delete()

        request = APIRequestFactory().get(self._list_url(self.private_note))
        force_authenticate(request, user=unmapped)
        request.mongo_user = None

        response = NoteCommentViewSet.as_view({'get': 'list'})(request)

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED, response.data)

    def test_reply_and_like_comment(self):
        parent = NoteComment(note=self.private_note, user=self.owner, content='父评论').save()

        reply_response = self.client.post(
            f'/api/v1/notes/comments/{parent.id}/reply/',
            {'content': '回复内容'},
            format='json',
        )
        self.assertEqual(reply_response.status_code, status.HTTP_201_CREATED, reply_response.data)
        reply = NoteComment.objects.get(id=reply_response.data['id'])
        self.assertEqual(reply.parent.id, parent.id)

        like_response = self.client.post(f'/api/v1/notes/comments/{parent.id}/like/')
        self.assertEqual(like_response.status_code, status.HTTP_200_OK, like_response.data)
        self.assertEqual(like_response.data['likes_count'], 1)

        unlike_response = self.client.post(f'/api/v1/notes/comments/{parent.id}/unlike/')
        self.assertEqual(unlike_response.status_code, status.HTTP_200_OK, unlike_response.data)
        self.assertEqual(unlike_response.data['likes_count'], 0)
