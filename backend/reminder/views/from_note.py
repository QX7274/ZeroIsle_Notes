"""从笔记创建提醒。

背景
----
旧实现位于 ``backend/reminder/views.py``，但该文件被同名包 ``reminder/views/`` 遮挡
（Python 解析 import 时包优先于模块），因此从未被路由到；同时它把 Django auth User
直接传给 MongoEngine 的 ``ReferenceField``，真实链路必然失败。

本模块提供可被挂载的 /api/v1/reminders/from-note/：
- 用 ``common.mongo_user.get_mongo_user`` 解析 MongoUser，绝不把 Django User 写入 Mongo；
- 笔记必须属于当前用户且未删除，否则 404；
- 兼容客户端既有字段 ``reminder_time``，也接受 ``due_date``；
- 响应保持提醒对象结构（裸 JSON，与本 app 其他接口一致）。
"""

import uuid

from django.utils import timezone
from rest_framework import permissions, serializers, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from common.mongo_user import get_mongo_user, mongo_user_required_response
from notes.mongodb_models import Note
from reminder.mongodb_models import Reminder


def _serialize_reminder(reminder, note_id):
    """提醒对象的稳定响应结构；note 用笔记 id 字符串，避免序列化整个文档。"""
    return {
        'id': str(reminder.id),
        'title': reminder.title,
        'description': reminder.description or '',
        'due_date': reminder.due_date,
        'priority': reminder.priority,
        'frequency': reminder.frequency,
        'is_completed': reminder.is_completed,
        'is_enabled': reminder.is_enabled,
        'note': str(note_id),
        'created_at': reminder.created_at,
        'updated_at': reminder.updated_at,
    }


@api_view(['POST'])
@permission_classes([permissions.IsAuthenticated])
def create_reminder_from_note(request):
    """从笔记创建一次性提醒。"""
    mongo_user = get_mongo_user(request)
    if not mongo_user:
        return mongo_user_required_response()

    note_id = request.data.get('note_id')
    title = (request.data.get('title') or '').strip()
    description = request.data.get('description') or ''
    reminder_time = request.data.get('reminder_time') or request.data.get('due_date')

    if not note_id or not title or not reminder_time:
        return Response({'error': '缺少必要参数'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        due_date = serializers.DateTimeField().to_internal_value(reminder_time)
    except (serializers.ValidationError, TypeError):
        return Response({'error': '提醒时间格式无效'}, status=status.HTTP_400_BAD_REQUEST)

    if timezone.is_naive(due_date):
        due_date = timezone.make_aware(due_date)
    if due_date <= timezone.now():
        return Response({'error': '提醒时间不能早于当前时间'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        note = Note.objects.get(
            id=uuid.UUID(str(note_id)),
            user=mongo_user,
            is_deleted=False,
        )
    except (Note.DoesNotExist, ValueError, TypeError):
        return Response({'error': '笔记不存在或ID无效'}, status=status.HTTP_404_NOT_FOUND)

    reminder = Reminder(
        user=mongo_user,
        note=note,
        title=title,
        description=description,
        due_date=due_date,
        priority='medium',
        frequency='once',
    )
    reminder.save()

    return Response(
        _serialize_reminder(reminder, note.id),
        status=status.HTTP_201_CREATED,
    )


__all__ = ['create_reminder_from_note']
