"""知识库节点与分析动作测试。

覆盖此前缺失的端点：
    GET/POST /api/v1/knowledge-bases/{kb}/nodes/
    PUT      /api/v1/knowledge-bases/{kb}/nodes/{node_id}/
    GET      /api/v1/knowledge-bases/{kb}/analysis/

节点归属沿用项目约定 properties.knowledge_base_id。
"""

import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from knowledge_base.mongodb_models import KnowledgeBase
from knowledge_graph.mongodb_models import KnowledgeEdge, KnowledgeNode
from notes.tests.helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()


class KnowledgeBaseNodesAndAnalysisTestCase(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        KnowledgeEdge.objects.all().delete()
        KnowledgeNode.objects.all().delete()
        KnowledgeBase.objects.all().delete()

        self.client = APIClient()
        self.user = User.objects.create_user(
            username='kbuser', email='kb@example.com', password='testpassword'
        )
        self.client.force_authenticate(user=self.user)
        self.mongo_user = mongo_user_for(self.user)

        self.kb = KnowledgeBase(
            id=uuid.uuid4(),
            name='测试知识库',
            owner=self.mongo_user,
            type='personal',
        ).save()

    def tearDown(self):
        KnowledgeEdge.objects.all().delete()
        KnowledgeNode.objects.all().delete()
        KnowledgeBase.objects.all().delete()

    def _nodes_url(self):
        return f'/api/v1/knowledge-bases/{self.kb.id}/nodes/'

    def test_create_node_sets_knowledge_base_property(self):
        response = self.client.post(
            self._nodes_url(),
            {'title': '概念A', 'type': 'concept'},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.assertEqual(response.data['title'], '概念A')
        node = KnowledgeNode.objects.get(id=response.data['id'])
        self.assertEqual(node.properties.get('knowledge_base_id'), str(self.kb.id))

    def test_list_nodes_only_returns_current_kb(self):
        KnowledgeNode(
            user=self.mongo_user,
            title='本库节点',
            properties={'knowledge_base_id': str(self.kb.id)},
        ).save()
        KnowledgeNode(
            user=self.mongo_user,
            title='其他库节点',
            properties={'knowledge_base_id': str(uuid.uuid4())},
        ).save()

        response = self.client.get(self._nodes_url())
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        titles = [item['title'] for item in response.data]
        self.assertEqual(titles, ['本库节点'])

    def test_update_node(self):
        node = KnowledgeNode(
            user=self.mongo_user,
            title='旧标题',
            properties={'knowledge_base_id': str(self.kb.id)},
        ).save()

        response = self.client.put(
            f'{self._nodes_url()}{node.id}/',
            {'title': '新标题', 'description': '更新后的描述'},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        node.reload()
        self.assertEqual(node.title, '新标题')
        self.assertEqual(node.description, '更新后的描述')

    def test_analysis_returns_density_gaps_and_key_nodes(self):
        a = KnowledgeNode(
            user=self.mongo_user,
            title='节点A',
            properties={'knowledge_base_id': str(self.kb.id)},
        ).save()
        b = KnowledgeNode(
            user=self.mongo_user,
            title='节点B',
            properties={'knowledge_base_id': str(self.kb.id)},
        ).save()
        KnowledgeNode(
            user=self.mongo_user,
            title='孤立节点',
            properties={'knowledge_base_id': str(self.kb.id)},
        ).save()
        KnowledgeEdge(
            user=self.mongo_user,
            source=a,
            target=b,
            type='related',
            properties={'knowledge_base_id': str(self.kb.id)},
        ).save()

        response = self.client.get(f'/api/v1/knowledge-bases/{self.kb.id}/analysis/')
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertTrue(response.data['success'])
        data = response.data['data']
        self.assertGreaterEqual(data['densityScore'], 0)
        self.assertLessEqual(data['densityScore'], 1)
        self.assertEqual(len(data['keyNodes']), 3)
        self.assertEqual(data['keyNodes'][0]['connections'], 1)
        gap_titles = [gap['title'] for gap in data['knowledgeGaps']]
        self.assertTrue(any('孤立节点' in title for title in gap_titles))

    def test_create_and_list_knowledge_base(self):
        response = self.client.post(
            '/api/v1/knowledge-bases/',
            {'name': '新建知识库', 'description': '说明'},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)

        listed = self.client.get('/api/v1/knowledge-bases/')
        self.assertEqual(listed.status_code, status.HTTP_200_OK)
        payload = listed.data
        items = payload.get('results') if isinstance(payload, dict) else payload
        self.assertGreaterEqual(len(items), 1)
        self.assertTrue(any(item['name'] == '新建知识库' for item in items))

    def test_other_user_cannot_access_kb(self):
        other = User.objects.create_user(
            username='other', email='other@example.com', password='testpassword'
        )
        mongo_user_for(other)
        client = APIClient()
        client.force_authenticate(user=other)

        response = client.get(f'/api/v1/knowledge-bases/{self.kb.id}/analysis/')
        self.assertIn(
            response.status_code,
            (status.HTTP_403_FORBIDDEN, status.HTTP_404_NOT_FOUND),
        )
