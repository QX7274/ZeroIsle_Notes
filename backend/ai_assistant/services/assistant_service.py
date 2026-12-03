"""
AI 助手统一入口（兼容层）

早期代码（knowledge_base.services.qa_service）按 ``AIAssistantService.chat()``
调用；当前底层实际实现为 ``OpenAIService.chat_completion()``。这里提供一层薄
封装，避免调用方直接依赖具体服务商，同时保留可见的真实调用链。
"""

from .openai_service import OpenAIService


class AIAssistantService:
    """统一聊天入口：当前路由到 OpenAIService。"""

    def __init__(self):
        self._provider = OpenAIService()

    def chat(self, messages, **kwargs):
        return self._provider.chat_completion(messages, **kwargs)
