"""笔记协作 WebSocket 访问判定（两个消费者共用）。

历史缺陷（NA-EXT-03/04）：协作消费者直接拿 Django auth User 去比较
``note.user.id``（Mongo ObjectId）和查询 ``NoteCollaboration.user``
（mongoengine ReferenceField），真实 JWT 连接下所有者永远匹配不上、协作者
查询还会因无法编码 Django 模型而抛异常，最终统一以 4003 拒绝。

本模块只做一件事：先把 Django user 解析成 MongoUser，再按
「笔记所有者 or 有效协作者」判定。解析失败返回 ``(None, False)``，
调用方据此返回 4003/4001，不静默放行，也不创建新的 Mongo 镜像。
"""

from notes.mongodb_models import Note, NoteCollaboration
from common.mongo_user import resolve_mongo_user_for_django_user


def can_access_note(note_id, django_user):
    """按笔记 UUID 判断 Django 用户是否有权参与协作。

    返回 ``(mongo_user, has_access)``：
    - mongo_user 为 None：Django 用户没有 Mongo 镜像或入参无效；
    - has_access False：笔记不存在、已删除，或既非所有者也无有效协作记录。
    """
    mongo_user = resolve_mongo_user_for_django_user(django_user)
    if mongo_user is None:
        return None, False

    try:
        note = Note.objects(id=note_id).first()
    except Exception:
        # 非 UUID 的旧客户端 ObjectId 会在这里被 mongoengine 拒绝；
        # 返回 False 让消费者以 4003 关闭，不抛出到 ASGI 层。
        return mongo_user, False

    if note is None or getattr(note, 'is_deleted', False):
        return mongo_user, False

    if str(note.user.id) == str(mongo_user.id):
        return mongo_user, True

    collaboration = NoteCollaboration.objects(
        note=note,
        user=mongo_user,
        is_active=True,
    ).first()
    return mongo_user, collaboration is not None
