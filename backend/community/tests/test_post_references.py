"""
AUD-E-002 / AUD-E-003 回归：

社区帖子的 category/tags 都是 MongoEngine ReferenceField，
客户端传 id/slug/name 时必须先解析成文档，否则写入会抛 ValidationError。
"""

import uuid

from django.test import TestCase
import mongomock
from mongoengine import connect, disconnect

from community.mongodb_models import Category, Tag, Post
from community.views.post import (
    _resolve_category_reference,
    _resolve_tag_references,
)
from users.mongodb_models import User


class PostReferenceResolutionTestCase(TestCase):
    @classmethod
    def setUpClass(cls):
        disconnect()
        connect(
            'mongoenginetest',
            mongo_client_class=mongomock.MongoClient,
            uuidRepresentation='standard',
        )

    @classmethod
    def tearDownClass(cls):
        disconnect()

    def setUp(self):
        self.user = User(
            id=uuid.uuid4(),
            username='community-author',
            email='author@example.com',
            password='!',
        )
        self.user.save()
        self.category = Category(name='学习资料', slug='learning').save()
        self.tag = Tag(name='学习', slug='learning-tag').save()

    def tearDown(self):
        Post.objects.delete()
        Tag.objects.delete()
        Category.objects.delete()
        User.objects.delete()

    def test_resolve_category_by_id_and_slug(self):
        self.assertEqual(
            _resolve_category_reference(str(self.category.id)).id,
            self.category.id,
        )
        self.assertEqual(
            _resolve_category_reference('learning').id,
            self.category.id,
        )
        self.assertIsNone(_resolve_category_reference('missing'))

    def test_resolve_tags_by_id_name_and_slug(self):
        by_id = _resolve_tag_references([str(self.tag.id)])
        by_name = _resolve_tag_references(['学习'])
        by_slug = _resolve_tag_references(['learning-tag'])

        for resolved in (by_id, by_name, by_slug):
            self.assertEqual(len(resolved), 1)
            self.assertEqual(resolved[0].id, self.tag.id)

    def test_resolve_tags_ignores_unknown_and_duplicates(self):
        resolved = _resolve_tag_references(
            ['学习', 'missing', '学习', str(self.tag.id)]
        )

        self.assertEqual(len(resolved), 1)

    def test_post_with_resolved_references_can_be_saved(self):
        post = Post(
            id=uuid.uuid4(),
            user=self.user,
            title='带分类和标签的帖子',
            content='正文',
            category=_resolve_category_reference(str(self.category.id)),
            tags=_resolve_tag_references(['学习']),
        )
        post.save()

        stored = Post.objects.get(id=post.id)
        self.assertEqual(stored.category.id, self.category.id)
        self.assertEqual([tag.id for tag in stored.tags], [self.tag.id])
