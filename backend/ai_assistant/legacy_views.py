"""
AI助手模块旧版视图
"""

import os
import json
import logging
import tempfile
import asyncio
from typing import Dict, Any, List, Optional
from asgiref.sync import async_to_sync

from django.conf import settings
from django.http import JsonResponse, StreamingHttpResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, parser_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.response import Response

from .models import Conversation, Message, ModelConfig, UsageRecord
from .serializers import ConversationSerializer, MessageSerializer
from .services import (
    OpenAIService,
    WhisperService,
    ImageAnalysisService,
    TextProcessingService,
    BaiduService,
    XunfeiService,
    ZhipuService,
    QianfanService,
    MoonshotService
)
from common.api_response import APIResponse
from common.error_codes import (
    UNAUTHORIZED, FORBIDDEN, NOT_FOUND, INVALID_INPUT,
    OPERATION_FAILED, INTERNAL_ERROR, AI_SERVICE_ERROR
)

logger = logging.getLogger(__name__)


ENGINE_SERVICES = {
    'openai': OpenAIService,
    'baidu': BaiduService,
    'xunfei': XunfeiService,
    'zhipu': ZhipuService,
    'qianfan': QianfanService,
    'moonshot': MoonshotService,
}


def _resolve_ai_service(engine):
    """按引擎名实例化 provider；未知引擎回退 OpenAI，并返回归一化后的名字。

    注意必须实例化：chat_completion 是实例方法，旧写法把类当实例调用，
    会以 messages 充当 self 并抛 TypeError（被 except 吞成 503）。
    """
    engine_name = (engine or 'openai').strip().lower()
    service_cls = ENGINE_SERVICES.get(engine_name)
    if service_cls is None:
        service_cls = OpenAIService
        engine_name = 'openai'
    return service_cls(), engine_name


def _normalize_chat_messages(data):
    """
    同时接受两种聊天请求形状：
      1. OpenAI 风格：{messages: [{role, content}]}
      2. 客户端风格：{message|prompt, history: [{sender, text}|{role, content}]}

    旧实现只读 messages，客户端发 message 时必然 400 / 空回复（AUD-B-001）。
    """
    raw_messages = data.get('messages')
    if isinstance(raw_messages, list) and raw_messages:
        return raw_messages

    messages = []
    history = data.get('history') or []
    for item in history:
        if not isinstance(item, dict):
            continue
        role = item.get('role')
        content = item.get('content')
        if not role:
            sender = (item.get('sender') or '').strip().lower()
            role = 'assistant' if sender in ('assistant', 'ai', 'bot') else 'user'
            content = item.get('text', content)
        if content:
            messages.append({'role': role, 'content': str(content)})

    text = data.get('message') or data.get('prompt') or ''
    if text:
        messages.append({'role': 'user', 'content': str(text)})
    return messages


def _extract_reply(result):
    """各 provider 返回键不一致（content/result/message），统一取文本。"""
    if isinstance(result, str):
        return result
    if isinstance(result, dict):
        for key in ('content', 'result', 'message', 'text'):
            value = result.get(key)
            if isinstance(value, str) and value:
                return value
    return ''


def _extract_usage(result):
    usage = result.get('usage') if isinstance(result, dict) else None
    usage = usage if isinstance(usage, dict) else {}
    prompt_tokens = usage.get('prompt_tokens', 0) or 0
    completion_tokens = usage.get('completion_tokens', 0) or 0
    total_tokens = usage.get('total_tokens') or (prompt_tokens + completion_tokens)
    return {
        'prompt_tokens': prompt_tokens,
        'completion_tokens': completion_tokens,
        'total_tokens': total_tokens,
    }



@api_view(['POST'])
@permission_classes([IsAuthenticated])
def chat_completion(request):
    """
    聊天完成API（统一入口）。

    AUD-B-001：客户端历史发 {message, history, engine, model}，旧实现只读
    {messages, model}，导致消息必 400；异常时又返回 200 假成功。
    现在同时兼容两种请求形状，按 engine 路由 provider，失败返回 503 错误码。
    """
    user = request.user
    data = request.data or {}

    messages = _normalize_chat_messages(data)
    if not messages:
        return APIResponse.error(
            message='消息格式不正确',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )

    engine = (data.get('engine') or 'openai').strip().lower()
    model_name = data.get('model') or None
    try:
        temperature = float(data.get('temperature', 0.7))
        max_tokens = int(data.get('max_tokens', 1000))
    except (TypeError, ValueError):
        return APIResponse.error(
            message='temperature/max_tokens 参数格式不正确',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )
    conversation_id = data.get('conversation_id')

    conversation = None
    if conversation_id:
        try:
            conversation = Conversation.objects.get(id=conversation_id, user=user)
        except Conversation.DoesNotExist:
            return APIResponse.not_found('对话不存在')
    else:
        title = messages[0].get('content', '')[:50] if messages else '新对话'
        conversation = Conversation.objects.create(
            user=user,
            title=title,
            model=model_name or engine
        )

    try:
        ai_service, engine = _resolve_ai_service(engine)
        call_kwargs = {
            'temperature': temperature,
            'max_tokens': max_tokens,
        }
        if model_name:
            call_kwargs['model'] = model_name

        response = ai_service.chat_completion(messages=messages, **call_kwargs)
        reply = _extract_reply(response)
        if not reply:
            raise ValueError('AI 服务未返回内容')

        usage = _extract_usage(response)

        # 保存用户消息与助手回复
        # 注意：Message 是 EmbeddedDocument，没有 .objects；旧代码调用
        # Message.objects.create 必抛 AttributeError，被兜底吞掉。
        user_message = Message(role='user', content=messages[-1]['content'])
        assistant_message = Message(role='assistant', content=reply)
        conversation.messages.append(user_message)
        conversation.messages.append(assistant_message)

        # 更新对话的最后消息时间（Conversation 没有 last_activity 字段，
        # 严格模式下赋值未定义字段会抛 FieldDoesNotExist，整轮回复随之丢失）
        conversation.last_message_at = timezone.now()
        conversation.save()

        # 记录使用情况
        UsageRecord.objects.create(
            user=user,
            model=model_name or engine,
            prompt_tokens=usage['prompt_tokens'],
            completion_tokens=usage['completion_tokens'],
            total_tokens=usage['total_tokens'],
            conversation=conversation
        )

        # response/message 双写：旧客户端读 message，新客户端读 response。
        return APIResponse.success(
            data={
                'conversation_id': str(conversation.id),
                'response': reply,
                'message': reply,
                'message_id': str(assistant_message.id),
                'usage': usage,
                'engine': engine,
            },
            message='聊天成功'
        )

    except Exception as e:
        logger.error(f"Chat completion error: {str(e)}")
        # AUD-B-006：供应商不可用时返回错误码，不再 200 + 假回复。
        return APIResponse.error(
            message='AI 服务暂时不可用，请检查引擎配置后重试',
            code=AI_SERVICE_ERROR,
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE
        )

@api_view(['POST'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser])
def transcribe_audio(request):
    """
    音频转写API
    处理用户的音频文件，调用Whisper API进行转写
    """
    user = request.user

    # 检查是否上传了音频文件
    # 支持'file'和'audio'两个字段名，以保持向后兼容性
    audio_file = request.FILES.get('file') or request.FILES.get('audio')
    if not audio_file:
        return APIResponse.error(
            message='未上传音频文件',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )

    from common.utils import validate_uploaded_file
    ok, err = validate_uploaded_file(audio_file, ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg'], max_size_mb=25)
    if not ok:
        return APIResponse.error(
            message=err,
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )
    language = request.data.get('language', 'zh')

    # 初始化Whisper服务
    whisper_service = WhisperService()

    try:
        # 保存临时文件
        with tempfile.NamedTemporaryFile(delete=False, suffix=os.path.splitext(audio_file.name)[1]) as temp_file:
            for chunk in audio_file.chunks():
                temp_file.write(chunk)
            temp_file_path = temp_file.name

        # 调用Whisper API
        result = whisper_service.transcribe(
            file_path=temp_file_path,
            language=language
        )

        # 删除临时文件
        os.unlink(temp_file_path)

        # 记录使用情况
        UsageRecord.objects.create(
            user=user,
            model='whisper',
            prompt_tokens=0,
            completion_tokens=len(result['text'].split()),
            total_tokens=len(result['text'].split())
        )

        # 返回结果
        return APIResponse.success(
            data={
                'text': result['text'],
                'language': result.get('language', language)
            },
            message='转写成功'
        )

    except Exception as e:
        logger.error(f"Transcription error: {str(e)}")
        # 确保删除临时文件
        if 'temp_file_path' in locals():
            try:
                os.unlink(temp_file_path)
            except:
                pass

        return APIResponse.error(
            message=f'处理音频时出错: {str(e)}',
            code=AI_SERVICE_ERROR,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def process_text(request):
    """
    文本处理API
    处理用户的文本，执行各种文本处理任务
    """
    user = request.user
    data = request.data

    # 获取请求参数
    text = data.get('text', '')
    task = data.get('task', 'summarize')

    if not text:
        return APIResponse.error(
            message='文本不能为空',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )

    # 初始化文本处理服务
    text_service = TextProcessingService()

    try:
        # 执行文本处理任务
        result = text_service.process_text(
            text=text,
            task=task
        )

        # 记录使用情况
        UsageRecord.objects.create(
            user=user,
            model='gpt-3.5-turbo',
            prompt_tokens=len(text.split()),
            completion_tokens=len(result['result'].split()),
            total_tokens=len(text.split()) + len(result['result'].split())
        )

        # 返回结果
        return APIResponse.success(data=result)

    except Exception as e:
        logger.error(f"Text processing error: {str(e)}")
        return APIResponse.error(
            message=f'处理文本时出错: {str(e)}',
            code=INTERNAL_ERROR,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser])
def analyze_image(request):
    """
    图像分析API
    处理用户的图像，执行各种图像分析任务
    """
    user = request.user

    # 检查是否上传了图像文件
    if 'file' not in request.FILES:
        return APIResponse.error(
            message='未上传图像文件',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )

    from common.utils import validate_uploaded_file
    image_file = request.FILES['file']
    ok, err = validate_uploaded_file(image_file, ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'], max_size_mb=20)
    if not ok:
        return APIResponse.error(message=err, code=INVALID_INPUT, status_code=status.HTTP_400_BAD_REQUEST)
    task = request.data.get('task', 'describe')
    prompt = request.data.get('prompt', '')

    # 初始化图像分析服务
    image_service = ImageAnalysisService()

    try:
        # 保存临时文件
        with tempfile.NamedTemporaryFile(delete=False, suffix=os.path.splitext(image_file.name)[1]) as temp_file:
            for chunk in image_file.chunks():
                temp_file.write(chunk)
            temp_file_path = temp_file.name

        # 调用图像分析服务
        result = image_service.analyze_image(
            file_path=temp_file_path,
            task=task,
            prompt=prompt
        )

        # 删除临时文件
        os.unlink(temp_file_path)

        # 记录使用情况
        UsageRecord.objects.create(
            user=user,
            model='gpt-4-vision',
            prompt_tokens=1000,  # 图像token估计
            completion_tokens=len(result['result'].split()),
            total_tokens=1000 + len(result['result'].split())
        )

        # 返回结果
        return APIResponse.success(data=result)

    except Exception as e:
        logger.error(f"Image analysis error: {str(e)}")
        # 确保删除临时文件
        if 'temp_file_path' in locals():
            try:
                os.unlink(temp_file_path)
            except:
                pass

        return APIResponse.error(
            message=f'处理图像时出错: {str(e)}',
            code=INTERNAL_ERROR,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def chat_stream(request):
    """
    流式聊天API（SSE）。

    AUD-B-001：旧实现调用 provider 上不存在的 chat_stream()，必然 AttributeError。
    OpenAI 走真实流式；其他引擎明确降级为一次性分片，不再伪装流式。
    """
    data = request.data or {}
    message = data.get('message') or data.get('prompt') or ''
    if not message:
        return APIResponse.error(
            message='消息不能为空',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )

    messages = _normalize_chat_messages({
        'message': message,
        'history': data.get('history') or [],
    })
    engine = (data.get('engine') or 'openai').strip().lower()
    model = data.get('model') or None

    def event_stream():
        try:
            ai_service, engine_name = _resolve_ai_service(engine)
            if engine_name == 'openai':
                kwargs = {'stream': True}
                if model:
                    kwargs['model'] = model
                stream_obj = ai_service.chat_completion(messages=messages, **kwargs)
                full_text = ''
                for chunk in stream_obj:
                    try:
                        choice = getattr(chunk, 'choices', [None])[0]
                        delta = getattr(choice, 'delta', None)
                        content = getattr(delta, 'content', None) if delta else None
                    except Exception:
                        content = None
                    if content:
                        full_text += content
                        yield 'data: ' + json.dumps(
                            {'content': content, 'full_text': full_text},
                            ensure_ascii=False
                        ) + '\n\n'
            else:
                kwargs = {}
                if model:
                    kwargs['model'] = model
                result = ai_service.chat_completion(messages=messages, **kwargs)
                reply = _extract_reply(result)
                if not reply:
                    raise ValueError('AI 服务未返回内容')
                yield 'data: ' + json.dumps(
                    {'content': reply, 'full_text': reply},
                    ensure_ascii=False
                ) + '\n\n'
        except Exception as e:
            logger.error(f"Stream chat error: {str(e)}")
            yield 'data: ' + json.dumps(
                {'error': 'AI 服务暂时不可用，请检查引擎配置后重试'},
                ensure_ascii=False
            ) + '\n\n'
        finally:
            yield 'data: [DONE]\n\n'

    response = StreamingHttpResponse(
        event_stream(),
        content_type='text/event-stream'
    )
    response['Cache-Control'] = 'no-cache'
    response['X-Accel-Buffering'] = 'no'
    return response

@api_view(['POST'])
@permission_classes([IsAuthenticated])
def summarize_text(request):
    """
    文本摘要API
    处理用户的文本，生成摘要
    """
    user = request.user
    data = request.data

    # 获取请求参数
    text = data.get('text', '')

    if not text:
        return APIResponse.error(
            message='文本不能为空',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )

    # 初始化文本处理服务
    text_service = TextProcessingService()

    try:
        # 执行摘要任务
        result = text_service.process_text(
            text=text,
            task='summarize'
        )

        # 记录使用情况
        UsageRecord.objects.create(
            user=user,
            model='gpt-3.5-turbo',
            prompt_tokens=len(text.split()),
            completion_tokens=len(result['result'].split()),
            total_tokens=len(text.split()) + len(result['result'].split())
        )

        # 返回结果
        return APIResponse.success(data=result)

    except Exception as e:
        logger.error(f"Summarize error: {str(e)}")
        return APIResponse.error(
            message=f'生成摘要时出错: {str(e)}',
            code=INTERNAL_ERROR,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def translate_text(request):
    """
    文本翻译API
    处理用户的文本，进行翻译
    """
    user = request.user
    data = request.data

    # 获取请求参数
    text = data.get('text', '')
    source_lang = data.get('source_lang', 'auto')
    target_lang = data.get('target_lang', 'zh')

    if not text:
        return APIResponse.error(
            message='文本不能为空',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )

    # 初始化文本处理服务
    text_service = TextProcessingService()

    try:
        # 执行翻译任务
        result = text_service.translate(
            text=text,
            source_lang=source_lang,
            target_lang=target_lang
        )

        # 记录使用情况
        UsageRecord.objects.create(
            user=user,
            model='gpt-3.5-turbo',
            prompt_tokens=len(text.split()),
            completion_tokens=len(result['translated_text'].split()),
            total_tokens=len(text.split()) + len(result['translated_text'].split())
        )

        # 返回结果
        return APIResponse.success(data=result)

    except Exception as e:
        logger.error(f"Translation error: {str(e)}")
        return APIResponse.error(
            message=f'翻译文本时出错: {str(e)}',
            code=INTERNAL_ERROR,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def analyze_sentiment(request):
    """
    情感分析API
    处理用户的文本，进行情感分析
    """
    user = request.user
    data = request.data

    # 获取请求参数
    text = data.get('text', '')

    if not text:
        return APIResponse.error(
            message='文本不能为空',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )

    # 初始化文本处理服务
    text_service = TextProcessingService()

    try:
        # 执行情感分析任务
        result = text_service.process_text(
            text=text,
            task='sentiment'
        )

        # 记录使用情况
        UsageRecord.objects.create(
            user=user,
            model='gpt-3.5-turbo',
            prompt_tokens=len(text.split()),
            completion_tokens=len(result['result'].split()),
            total_tokens=len(text.split()) + len(result['result'].split())
        )

        # 返回结果
        return APIResponse.success(data=result)

    except Exception as e:
        logger.error(f"Sentiment analysis error: {str(e)}")
        return APIResponse.error(
            message=f'分析情感时出错: {str(e)}',
            code=INTERNAL_ERROR,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def generate_content(request):
    """
    内容生成API
    根据用户的提示生成内容
    """
    user = request.user
    data = request.data

    # 获取请求参数
    prompt = data.get('prompt', '')
    type = data.get('type', 'text')
    length = data.get('length', 'medium')

    if not prompt:
        return APIResponse.error(
            message='提示不能为空',
            code=INVALID_INPUT,
            status_code=status.HTTP_400_BAD_REQUEST
        )

    # 初始化OpenAI服务
    openai_service = OpenAIService()

    try:
        # 调用内容生成
        result = openai_service.generate_content(
            prompt=prompt,
            type=type,
            length=length
        )

        # 记录使用情况
        UsageRecord.objects.create(
            user=user,
            model='gpt-3.5-turbo',
            prompt_tokens=len(prompt.split()),
            completion_tokens=len(result['content'].split()),
            total_tokens=len(prompt.split()) + len(result['content'].split())
        )

        # 返回结果
        return APIResponse.success(data=result)

    except Exception as e:
        logger.error(f"Content generation error: {str(e)}")
        return APIResponse.error(
            message=f'生成内容时出错: {str(e)}',
            code=INTERNAL_ERROR,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def reset_session(request):
    """
    重置会话API
    清除当前用户的会话状态
    """
    user = request.user

    try:
        # 标记所有对话为已删除
        Conversation.objects.filter(user=user).update(is_deleted=True)

        return APIResponse.success(data={'success': True}, message='会话已重置')

    except Exception as e:
        logger.error(f"Reset session error: {str(e)}")
        return APIResponse.error(
            message=f'重置会话时出错: {str(e)}',
            code=INTERNAL_ERROR,
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR
        )
