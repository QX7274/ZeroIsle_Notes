"""分享扩展 action 的路由契约测试（防止 router 注册被静默跳过）。"""

from django.test import SimpleTestCase
from django.urls import resolve

from notes.views.share import NoteShareViewSet


class NoteShareActionRouteTests(SimpleTestCase):
    def test_stats_route(self):
        match = resolve('/api/v1/notes/shares/00000000-0000-0000-0000-000000000000/stats/')
        self.assertIs(match.func.cls, NoteShareViewSet)
        self.assertIn('get', match.func.actions)

    def test_access_logs_route(self):
        match = resolve(
            '/api/v1/notes/shares/00000000-0000-0000-0000-000000000000/access-logs/'
        )
        self.assertIs(match.func.cls, NoteShareViewSet)
        self.assertIn('get', match.func.actions)

    def test_reset_link_route(self):
        match = resolve(
            '/api/v1/notes/shares/00000000-0000-0000-0000-000000000000/reset-link/'
        )
        self.assertIs(match.func.cls, NoteShareViewSet)
        self.assertIn('post', match.func.actions)
