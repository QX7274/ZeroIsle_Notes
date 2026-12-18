from unittest import TestCase, mock
from datetime import datetime

# Mock Django settings for standalone run
from django.conf import settings
if not settings.configured:
    settings.configure()

from ..services import AnalyticsService

class AnalyticsServiceTests(TestCase):

    def setUp(self):
        # 注意：MagicMock 的 __getitem__ 对所有 key 返回同一个子 mock，
        # 直接当 db 用会让 users/login_logs 共享 aggregate 返回值。
        # 因此这里用显式 dict，每个集合一个独立 mock。
        self.users_collection = mock.MagicMock()
        self.notes_collection = mock.MagicMock()
        self.comments_collection = mock.MagicMock()
        self.attachments_collection = mock.MagicMock()
        self.login_logs_collection = mock.MagicMock()
        self.mock_db = {
            'users': self.users_collection,
            'notes': self.notes_collection,
            'comments': self.comments_collection,
            'attachments': self.attachments_collection,
            'login_logs': self.login_logs_collection,
        }
        self.service = AnalyticsService(
            mongo_host='localhost', mongo_port=27017, mongo_db='test_db'
        )
        # 不连接真实 Mongo/Redis：构造后替换为可断言的 mock。
        self.service.db = self.mock_db
        self.service.redis_client = mock.MagicMock()

    def test_get_dashboard_data_uses_real_collections(self):
        """Test that dashboard data reads the real users/notes/comments collections."""
        for collection in (
            self.users_collection,
            self.notes_collection,
            self.comments_collection,
        ):
            collection.aggregate.return_value = []

        self.service.get_dashboard_data()

        self.users_collection.count_documents.assert_any_call({})
        self.users_collection.count_documents.assert_any_call({'status': 'active'})
        pipeline = self.users_collection.aggregate.call_args[0][0]
        self.assertIn('$gte', pipeline[0]['$match']['created_at'])
        self.assertEqual(pipeline[1]['$group']['_id']['$dateToString']['format'], '%Y-%m-%d')
        self.assertEqual(pipeline[1]['$group']['count']['$sum'], 1)

    # 说明（AUD-H-018）：原文件还有一个
    # test_generate_report_async_triggers_task，调用的
    # AnalyticsService.generate_report_async 在当前实现中并不存在，
    # 且 patch 路径带着不存在的 admin_system.backend 前缀，属于长期
    # 未纳入门禁的失效用例。真实异步入口是 views.py 直接调
    # generate_report_task.delay，故删除该过期用例，保留其余有效断言。

    def test_sanitize_csv_cell_prevents_injection(self):
        """Test that CSV cell sanitization prevents formula injection."""
        output = self.service.export_report(
            {
                'rows': [{'name': '=2+2', 'note': '+SUM(A1:A2)'}],
                'summary': {'@SUM(A1:A2)': '-A1', 'safe_string': 'safe_string'},
            },
            'csv',
        )

        self.assertIn("'=2+2", output)
        self.assertIn("'+SUM(A1:A2)", output)
        self.assertIn("'@SUM(A1:A2)", output)
        self.assertIn("'-A1", output)

    def test_get_user_analytics_aggregation_pipeline(self):
        """Test the aggregation pipeline for user analytics."""
        self.users_collection.aggregate.return_value = [{
            'total_users': [{'count': 3}],
            'registration_by_hour': [],
            'status_distribution': [],
        }]
        self.login_logs_collection.aggregate.return_value = []

        result = self.service.get_user_analytics(datetime.now(), datetime.now())

        pipeline = self.users_collection.aggregate.call_args[0][0]
        self.assertIn('$facet', pipeline[1])
        facet_stage = pipeline[1]['$facet']
        self.assertIn('total_users', facet_stage)
        self.assertIn('registration_by_hour', facet_stage)
        self.assertIn('status_distribution', facet_stage)
        self.assertEqual(result['total_users'], 3)
        self.assertEqual(len(result['registration_by_hour']), 24)

