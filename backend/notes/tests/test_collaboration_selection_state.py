"""协作选区 Redis 状态（NA-EXT-10）。

不连接真实 Redis：用最小 FakeRedis 验证 key 分离、读写与离开清理，
真实多进程广播仍属未验证边界。
"""

from django.test import SimpleTestCase

from notes.services.redis_service import RedisService


class FakeRedis:
    def __init__(self):
        self.hashes = {}

    def hset(self, key, field, value):
        self.hashes.setdefault(key, {})[field] = value
        return 1

    def hgetall(self, key):
        return dict(self.hashes.get(key, {}))

    def hdel(self, key, field):
        self.hashes.get(key, {}).pop(field, None)
        return 1

    def expire(self, key, ttl):
        return True


class CollaborationSelectionStateTestCase(SimpleTestCase):
    def setUp(self):
        self.redis = FakeRedis()
        self.service = RedisService()
        # 绕过真实连接：属性已存在时不会触发 ping。
        self.service._r = self.redis

    def test_selection_is_stored_separately_from_cursor(self):
        self.service.update_cursor(
            'note-1', 'user-1', {'position': 4, 'line': 1, 'column': 5}
        )
        self.service.update_selection('note-1', 'user-1', {'start': 2, 'end': 8})

        self.assertEqual(
            self.service.get_cursors('note-1'),
            {'user-1': {'position': 4, 'line': 1, 'column': 5}},
        )
        self.assertEqual(
            self.service.get_selections('note-1'),
            {'user-1': {'start': 2, 'end': 8}},
        )

    def test_remove_user_clears_cursor_and_selection(self):
        self.service.add_user('note-1', 'user-1', {'username': 'alice'})
        self.service.update_cursor('note-1', 'user-1', {'line': 1, 'column': 2})
        self.service.update_selection('note-1', 'user-1', {'start': 1, 'end': 3})

        self.service.remove_user('note-1', 'user-1')

        self.assertEqual(self.service.get_users('note-1'), {})
        self.assertEqual(self.service.get_cursors('note-1'), {})
        self.assertEqual(self.service.get_selections('note-1'), {})

    def test_selection_write_failure_is_swallowed(self):
        class BrokenRedis(FakeRedis):
            def hset(self, key, field, value):
                raise RuntimeError('redis down')

        self.service._r = BrokenRedis()
        self.service.update_selection('note-1', 'user-1', {'start': 0, 'end': 1})
        self.service.update_cursor('note-1', 'user-1', {'line': 1, 'column': 1})
        # 写失败只记日志，读侧返回空而不是抛到消费者。
        self.assertEqual(self.service.get_selections('note-1'), {})


class RedisEndpointSettingsTestCase(SimpleTestCase):
    """RedisService 与 Channels 必须使用同一端点（REDIS_HOST/REDIS_PORT）。

    历史配置只在 CHANNEL_LAYERS 内读环境变量，RedisService 读 settings 时
    回退到 127.0.0.1:6379；部署改过 REDIS_HOST/PORT 后，广播与协作状态会
    落到不同 Redis 实例。
    """

    def test_service_uses_shared_redis_settings(self):
        from django.conf import settings

        self.assertTrue(hasattr(settings, 'REDIS_HOST'))
        self.assertTrue(hasattr(settings, 'REDIS_PORT'))

        service = RedisService()
        self.assertEqual(service.redis_host, settings.REDIS_HOST)
        self.assertEqual(service.redis_port, settings.REDIS_PORT)

        hosts = settings.CHANNEL_LAYERS.get('default', {}).get('CONFIG', {}).get('hosts')
        if hosts:
            self.assertEqual(
                (service.redis_host, service.redis_port), tuple(hosts[0])
            )
