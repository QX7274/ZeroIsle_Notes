"""
笔记模板视图。

修复要点（NA-DATA-10）：模型 ``NoteTemplate`` 只有 ``created_by``，没有
``user`` / ``is_deleted`` / ``increment_view_count``；原实现按不存在的字段查询，
任何模板请求都会 500/FieldError。这里统一：
- Django ``request.user`` → MongoUser（``get_mongo_user``），查不到返回 401；
- 所有写操作校验模板/分类/标签归属；
- 应用模板复制为当前用户的 Markdown 笔记，并累加 ``use_count``。
"""

import logging
import uuid

from django.utils import timezone
from mongoengine.queryset.visitor import Q
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from common.mongo_user import get_mongo_user
from notes.mongodb_models import Category, Note, NoteTemplate, Tag
from notes.serializers import CategorySerializer, NoteTemplateSerializer

logger = logging.getLogger(__name__)


def _parse_uuid(value):
    try:
        return uuid.UUID(str(value))
    except (AttributeError, TypeError, ValueError):
        return None


class NoteTemplateViewSet(viewsets.ViewSet):
    """笔记模板视图集。"""

    serializer_class = NoteTemplateSerializer
    permission_classes = [permissions.IsAuthenticated]

    # ------------------------------------------------------------------ helpers
    def _mongo_user(self, request):
        return get_mongo_user(request)

    @staticmethod
    def _unauthorized():
        return Response(
            {'detail': '用户未认证或未找到'}, status=status.HTTP_401_UNAUTHORIZED
        )

    @staticmethod
    def _bad_request(message):
        return Response({'detail': message}, status=status.HTTP_400_BAD_REQUEST)

    def _get_template(self, pk):
        template_id = _parse_uuid(pk)
        if template_id is None:
            return None
        return NoteTemplate.objects(id=template_id).first()

    def _resolve_category(self, raw, user):
        """把 category_id 解析为当前用户的分类；返回 (object, error)。"""
        if raw in (None, ''):
            return None, None
        category_id = _parse_uuid(raw)
        if category_id is None:
            return None, '分类ID格式无效'
        category = Category.objects(id=category_id, user=user).first()
        if category is None:
            return None, '分类不存在或无权使用'
        return category, None

    def _resolve_tags(self, raw, user):
        """把 tag_ids 解析为当前用户的标签；任一不存在都返回错误，不静默丢弃。"""
        if raw in (None, []):
            return [], None
        if not isinstance(raw, list):
            return None, '标签ID必须是数组'
        tag_ids = []
        for item in raw:
            tag_id = _parse_uuid(item)
            if tag_id is None:
                return None, '标签ID格式无效'
            tag_ids.append(tag_id)
        tags = list(Tag.objects(id__in=tag_ids, user=user))
        found = {str(tag.id) for tag in tags}
        missing = [str(tag_id) for tag_id in tag_ids if str(tag_id) not in found]
        if missing:
            return None, '部分标签不存在或无权使用'
        return tags, None

    # ------------------------------------------------------------------- CRUD
    def list(self, request):
        """获取当前用户创建的模板列表；可按 category 过滤。"""
        user = self._mongo_user(request)
        if user is None:
            return self._unauthorized()

        queryset = NoteTemplate.objects(created_by=user)
        category_id = request.query_params.get('category')
        if category_id:
            parsed = _parse_uuid(category_id)
            if parsed is None:
                return self._bad_request('分类ID格式无效')
            queryset = queryset.filter(category=parsed)

        serializer = NoteTemplateSerializer(queryset, many=True)
        return Response(serializer.data)

    def retrieve(self, request, pk=None):
        """获取模板详情；本人或公开模板可见。"""
        user = self._mongo_user(request)
        if user is None:
            return self._unauthorized()

        template = self._get_template(pk)
        if template is None:
            return Response(
                {'detail': '模板不存在'}, status=status.HTTP_404_NOT_FOUND
            )
        if template.created_by != user and not template.is_public:
            return Response(
                {'detail': '您没有权限查看此模板'},
                status=status.HTTP_403_FORBIDDEN,
            )

        return Response(NoteTemplateSerializer(template).data)

    def create(self, request):
        """创建模板。"""
        user = self._mongo_user(request)
        if user is None:
            return self._unauthorized()

        serializer = NoteTemplateSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        data = serializer.validated_data

        category = None
        if 'category_id' in request.data:
            category, error = self._resolve_category(
                request.data.get('category_id'), user
            )
            if error:
                return self._bad_request(error)

        tags = []
        if 'tag_ids' in request.data:
            tags, error = self._resolve_tags(request.data.get('tag_ids'), user)
            if error:
                return self._bad_request(error)

        template = NoteTemplate(
            id=uuid.uuid4(),
            created_by=user,
            title=data['title'],
            content=data['content'],
            description=data.get('description', ''),
            template_type=data.get('template_type', 'note'),
            category=category,
            tags=tags,
            is_public=data.get('is_public', False),
        )
        template.save()

        return Response(
            NoteTemplateSerializer(template).data,
            status=status.HTTP_201_CREATED,
        )

    def update(self, request, pk=None):
        """更新模板；仅创建者可写。"""
        user = self._mongo_user(request)
        if user is None:
            return self._unauthorized()

        template = self._get_template(pk)
        if template is None:
            return Response(
                {'detail': '模板不存在'}, status=status.HTTP_404_NOT_FOUND
            )
        if template.created_by != user:
            return Response(
                {'detail': '您没有权限修改此模板'},
                status=status.HTTP_403_FORBIDDEN,
            )

        serializer = NoteTemplateSerializer(
            template, data=request.data, partial=True
        )
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        data = serializer.validated_data

        for field in ('title', 'content', 'description', 'template_type', 'is_public'):
            if field in data:
                setattr(template, field, data[field])

        if 'category_id' in request.data:
            category, error = self._resolve_category(
                request.data.get('category_id'), user
            )
            if error:
                return self._bad_request(error)
            template.category = category

        if 'tag_ids' in request.data:
            tags, error = self._resolve_tags(request.data.get('tag_ids'), user)
            if error:
                return self._bad_request(error)
            template.tags = tags

        template.updated_at = timezone.now()
        template.save()

        return Response(NoteTemplateSerializer(template).data)

    def partial_update(self, request, pk=None):
        """PATCH 与 PUT 共用更新逻辑（字段均按出现与否处理）。"""
        return self.update(request, pk)

    def destroy(self, request, pk=None):
        """删除模板（硬删除）；仅创建者可删。"""
        user = self._mongo_user(request)
        if user is None:
            return self._unauthorized()

        template = self._get_template(pk)
        if template is None:
            return Response(
                {'detail': '模板不存在'}, status=status.HTTP_404_NOT_FOUND
            )
        if template.created_by != user:
            return Response(
                {'detail': '您没有权限删除此模板'},
                status=status.HTTP_403_FORBIDDEN,
            )

        # FileField 的 Document.delete() 会强制经由 GridFS 删除缩略图；
        # mongomock 下 GridFS 会因 fake database 类型直接抛 TypeError。
        # 先显式删文件（有则删），再用 queryset 删文档，生产/测试行为一致。
        if getattr(template, 'thumbnail', None):
            try:
                template.thumbnail.delete()
            except Exception:
                logger.warning('删除模板缩略图失败 template=%s', template.id, exc_info=True)
        NoteTemplate.objects(id=template.id).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    # ----------------------------------------------------------------- actions
    @action(detail=True, methods=['post'])
    def apply(self, request, pk=None):
        """把模板复制为当前用户的一篇 Markdown 笔记。"""
        user = self._mongo_user(request)
        if user is None:
            return self._unauthorized()

        template = self._get_template(pk)
        if template is None:
            return Response(
                {'detail': '模板不存在'}, status=status.HTTP_404_NOT_FOUND
            )
        if template.created_by != user and not template.is_public:
            return Response(
                {'detail': '您没有权限使用此模板'},
                status=status.HTTP_403_FORBIDDEN,
            )

        title = str(request.data.get('title') or '').strip() or template.title

        try:
            note = Note(
                id=uuid.uuid4(),
                user=user,
                title=title[:255],
                content=template.content or '',
                note_type='markdown',
            )
            # 分类/标签只在模板属于当前用户时复制：公共模板的引用
            # 属于其他用户，直接挂到新笔记上会造成跨用户引用。
            if template.created_by == user:
                note.category = template.category if template.category else None
                note.tags = list(template.tags or [])
            note.save()

            template.use_count = (template.use_count or 0) + 1
            template.save(update_fields=['use_count'])
        except Exception:
            logger.exception('应用笔记模板失败 template=%s user=%s', pk, user.username)
            return Response(
                {'detail': '应用模板失败，请稍后重试'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        return Response(
            {
                'message': '模板应用成功',
                'note_id': str(note.id),
                'title': note.title,
            }
        )

    @action(detail=False, methods=['get'])
    def categories(self, request):
        """获取当前用户模板使用过的分类（按 id 去重）。"""
        user = self._mongo_user(request)
        if user is None:
            return self._unauthorized()

        categories = {}
        for template in NoteTemplate.objects(created_by=user):
            category = template.category
            if category:
                categories[str(category.id)] = category

        serializer = CategorySerializer(list(categories.values()), many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def public_templates(self, request):
        """获取公开模板（按使用次数倒序，默认最多 50 条）。"""
        user = self._mongo_user(request)
        if user is None:
            return self._unauthorized()

        try:
            limit = int(request.query_params.get('limit', 50))
        except (TypeError, ValueError):
            limit = 50
        limit = max(1, min(limit, 100))

        queryset = (
            NoteTemplate.objects(Q(is_public=True))
            .order_by('-use_count', '-created_at')
            .limit(limit)
        )
        serializer = NoteTemplateSerializer(queryset, many=True)
        return Response(serializer.data)
