"""AI 助手旧版聊天端点契约回归（AUD-B-001 / AUD-B-006）。

覆盖：
- 客户端形状 {message, engine, history} 与 OpenAI 形状 {messages} 都能用；
- 按 engine 实例化 provider，而不是把类当实例调用；
- provider 返回键 content/result 都能取到文本；
- 失败返回 503 + AI_SERVICE_ERROR，不再 200 假成功；
- 消息真正写回 Conversation（EmbeddedDocument append）；
- 流式端点只对 OpenAI 走真流式，其他引擎单分片降级，且始终以 [DONE] 收尾。
"""

import pytest
from rest_framework.test import APIClient

from ai_assistant import legacy_views
from ai_assistant.mongodb_models import (
    Conversation,
    UsageRecord,
)
from users.mongodb_models import User


class _FakeProvider:
    """按需返回固定结果或抛错的 provider 替身。"""

    reply = '默认回复'
    payload_key = 'content'
    error = None
    seen_messages = None
    seen_kwargs = None
    stream_chunks = None

    def __init__(self):
        pass

    def chat_completion(self, messages, **kwargs):
        type(self).seen_messages = messages
        type(self).seen_kwargs = kwargs
        if type(self).error is not None:
            raise type(self).error
        if kwargs.get('stream'):
            return iter(type(self).stream_chunks or [])
        return {
            type(self).payload_key: type(self).reply,
            'usage': {'prompt_tokens': 3, 'completion_tokens': 5, 'total_tokens': 8},
        }


class _Chunk:
    class _Delta:
        def __init__(self, content):
            self.content = content

    class _Choice:
        def __init__(self, content):
            self.delta = _Chunk._Delta(content)

    def __init__(self, content):
        self.choices = [_Chunk._Choice(content)]


@pytest.mark.django_db
class TestLegacyChatContracts:
    def setup_method(self):
        _FakeProvider.reply = '默认回复'
        _FakeProvider.payload_key = 'content'
        _FakeProvider.error = None
        _FakeProvider.seen_messages = None
        _FakeProvider.seen_kwargs = None
        _FakeProvider.stream_chunks = None
        self._original = None
        self._fake_engine = None

        Conversation.objects.all().delete()
        UsageRecord.objects.all().delete()
        User.objects(username='chat_contract_user').delete()

        # force_authenticate 不校验密码，password 只需满足 required=True。
        self.user = User(
            username='chat_contract_user',
            email='chat_contract@example.com',
            password='!',
            is_active=True,
        ).save()

        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        self.url = '/api/v1/ai-assistant/chat/'
        self.stream_url = '/api/v1/ai-assistant/chat/stream/'

    def _install_fake(self, engine='openai'):
        self._fake_engine = engine
        self._original = legacy_views.ENGINE_SERVICES[engine]
        legacy_views.ENGINE_SERVICES[engine] = _FakeProvider

    def teardown_method(self):
        engine = getattr(self, '_fake_engine', None)
        if engine and getattr(self, '_original', None) is not None:
            legacy_views.ENGINE_SERVICES[engine] = self._original
        self._original = None
        self._fake_engine = None

    def test_client_shaped_payload_persists_conversation(self):
        self._install_fake('openai')
        resp = self.client.post(
            self.url,
            data={
                'message': '你好',
                'engine': 'openai',
                'history': [{'sender': 'assistant', 'text': '上一句'}],
            },
            format='json',
        )

        assert resp.status_code == 200
        body = resp.json()
        assert body['code'] == 0
        assert body['data']['response'] == '默认回复'
        assert body['data']['message'] == '默认回复'

        sent = _FakeProvider.seen_messages
        assert sent == [
            {'role': 'assistant', 'content': '上一句'},
            {'role': 'user', 'content': '你好'},
        ]

        conversation = Conversation.objects.get(id=body['data']['conversation_id'])
        assert conversation.message_count == 2
        assert conversation.messages[0].role == 'user'
        assert conversation.messages[0].content == '你好'
        assert conversation.messages[1].role == 'assistant'
        assert conversation.messages[1].content == '默认回复'
        assert UsageRecord.objects.count() == 1
        usage = UsageRecord.objects.first()
        assert usage.total_tokens == 8

    def test_openai_shaped_messages_and_result_key(self):
        self._original_engine = legacy_views.ENGINE_SERVICES['moonshot']
        legacy_views.ENGINE_SERVICES['moonshot'] = _FakeProvider
        _FakeProvider.payload_key = 'result'
        _FakeProvider.reply = 'moonshot 回复'
        try:
            resp = self.client.post(
                self.url,
                data={'messages': [{'role': 'user', 'content': 'hi'}], 'engine': 'moonshot'},
                format='json',
            )
        finally:
            legacy_views.ENGINE_SERVICES['moonshot'] = self._original_engine

        assert resp.status_code == 200
        body = resp.json()
        assert body['data']['response'] == 'moonshot 回复'
        assert body['data']['engine'] == 'moonshot'
        assert _FakeProvider.seen_messages == [{'role': 'user', 'content': 'hi'}]

    def test_empty_message_returns_400(self):
        resp = self.client.post(self.url, data={'engine': 'openai'}, format='json')
        assert resp.status_code == 400
        assert resp.json()['code'] != 0

    def test_bad_temperature_returns_400(self):
        resp = self.client.post(
            self.url,
            data={'message': 'hi', 'temperature': 'hot'},
            format='json',
        )
        assert resp.status_code == 400
        assert resp.json()['code'] != 0

    def test_provider_failure_returns_503_not_fake_success(self):
        self._install_fake('openai')
        _FakeProvider.error = RuntimeError('provider down')

        resp = self.client.post(self.url, data={'message': '你好'}, format='json')

        assert resp.status_code == 503
        body = resp.json()
        assert body['code'] == 3100
        assert 'AI 服务暂时不可用' in body['message']
        conversation = Conversation.objects.first()
        assert conversation is None or conversation.message_count == 0

    def test_unknown_conversation_returns_404(self):
        self._install_fake('openai')
        resp = self.client.post(
            self.url,
            data={
                'message': '你好',
                'conversation_id': '00000000-0000-0000-0000-000000000000',
            },
            format='json',
        )
        assert resp.status_code == 404
        assert resp.json()['code'] != 0

    def test_stream_openai_emits_chunks_then_done(self):
        self._install_fake('openai')
        _FakeProvider.stream_chunks = [_Chunk('你'), _Chunk('好')]

        resp = self.client.post(
            self.stream_url,
            data={'message': 'hi', 'engine': 'openai'},
            format='json',
        )
        assert resp.status_code == 200
        raw = b''.join(resp.streaming_content).decode('utf-8')
        events = [e.strip() for e in raw.split('\n\n') if e.strip()]
        assert any('你' in e for e in events)
        assert any('你好' in e for e in events)
        assert events[-1] == 'data: [DONE]'

    def test_stream_non_openai_degrades_to_single_chunk(self):
        self._install_fake('zhipu')
        _FakeProvider.reply = '整段回复'
        _FakeProvider.payload_key = 'result'
        resp = self.client.post(
            self.stream_url,
            data={'message': 'hi', 'engine': 'zhipu'},
            format='json',
        )
        assert resp.status_code == 200
        chunks = list(resp.streaming_content)
        raw = ''.join(c.decode('utf-8') for c in chunks)
        sep = chr(10) * 2
        events = [e.strip() for e in raw.split(sep) if e.strip()]
        assert any('整段回复' in e for e in events)


if __name__ == '__main__':
    import unittest

    unittest.main()
