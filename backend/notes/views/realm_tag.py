"""
MongoDB Realm标签视图
使用MongoDB Realm服务替代SQLite服务
"""

from rest_framework import permissions, response, status
from rest_framework import viewsets
from rest_framework.decorators import action
from django.utils import timezone
from notes.mongodb_models import Tag, Note, Category
from notes.serializers import TagSerializer
from common.permissions import IsOwnerOrReadOnly
from common.mongo_user import get_mongo_user, mongo_user_required_response
import uuid
import logging

logger = logging.getLogger(__name__)

# NA-ORG-11：最多 5 级标签（含新建的一级），防止任意深树拖垮列表与选择器。
MAX_TAG_DEPTH = 5


def _resolve_parent_tag(mongo_user, parent_id, current=None):
    """校验父标签归属、层级与循环。

    Returns:
        (parent, error)：成功时 error 为 None；失败时 parent 为 None。
    """
    if not parent_id:
        return None, None
    try:
        parent = Tag.objects.get(id=parent_id, user=mongo_user, is_deleted=False)
    except Tag.DoesNotExist:
        return None, '父标签不存在或已删除'

    level = 1
    node = parent
    seen = set()
    while node is not None:
        node_id = str(node.id)
        if node_id in seen:
            return None, '标签层级存在循环'
        if current is not None and node_id == str(current.id):
            return None, '不能把标签设为自己的子标签'
        seen.add(node_id)
        if level >= MAX_TAG_DEPTH:
            return None, f'标签层级最多 {MAX_TAG_DEPTH} 级'
        node = node.parent
        level += 1
    return parent, None


class RealmTagViewSet(viewsets.ViewSet):
    """
    MongoDB Realm标签视图集
    提供标签的CRUD操作
    """
    serializer_class = TagSerializer
    permission_classes = [permissions.IsAuthenticated, IsOwnerOrReadOnly]

    def list(self, request):
        """获取当前用户的标签列表"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        tags = Tag.objects.filter(user=mongo_user, is_deleted=False)
        # NA-ORG-11：可按父标签过滤，parent=root 只看顶级标签。
        parent_filter = request.query_params.get('parent')
        if parent_filter == 'root':
            tags = tags.filter(parent=None)
        elif parent_filter:
            try:
                parent_uuid = uuid.UUID(str(parent_filter))
            except (ValueError, TypeError, AttributeError):
                return response.Response(
                    {"detail": "parent 必须是 UUID 或 root"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            tags = tags.filter(parent=parent_uuid)
        serializer = TagSerializer(tags, many=True)
        return response.Response(serializer.data)

    def retrieve(self, request, pk=None):
        """获取单个标签详情"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            tag = Tag.objects.get(id=pk, user=mongo_user, is_deleted=False)
            serializer = TagSerializer(tag)
            return response.Response(serializer.data)
        except Tag.DoesNotExist:
            return response.Response(
                {"detail": "标签不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

    def create(self, request):
        """创建标签"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        serializer = TagSerializer(data=request.data)
        if serializer.is_valid():
            # 处理分类
            category = None
            category_id = serializer.validated_data.get('category')
            if category_id:
                try:
                    category = Category.objects.get(id=category_id, user=mongo_user, is_deleted=False)
                except Category.DoesNotExist:
                    return response.Response(
                        {"detail": "分类不存在或已删除"},
                        status=status.HTTP_400_BAD_REQUEST
                    )

            # NA-ORG-11：父标签必须是当前用户未删除的标签，最多 5 级。
            parent, parent_error = _resolve_parent_tag(
                mongo_user, serializer.validated_data.get('parent')
            )
            if parent_error:
                return response.Response(
                    {"detail": parent_error},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # 检查标签名是否已存在
            if Tag.objects.filter(user=mongo_user, name=serializer.validated_data['name'], is_deleted=False).count() > 0:
                return response.Response(
                    {"detail": "标签名已存在"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 创建标签
            tag_data = {
                'id': uuid.uuid4(),
                'user': mongo_user,
                'name': serializer.validated_data['name'],
                'color': serializer.validated_data.get('color'),
                'category': category,
                'parent': parent,
                'created_at': timezone.now(),
                'updated_at': timezone.now(),
                'realm_sync_status': 'pending'
            }

            tag = Tag(**tag_data)
            tag.save()

            # 返回序列化后的标签
            serializer = TagSerializer(tag)
            return response.Response(serializer.data, status=status.HTTP_201_CREATED)

        return response.Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='batch')
    def batch_create(self, request):
        """批量创建标签（NA-ORG-15）。

        逐条创建并返回 created/skipped/failed 三段结果：已存在的同名标签
        记入 skipped，空名/超长或写入异常记入 failed，不再让一个失败吞掉
        整批已创建结果。重复名称只处理一次。
        """
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()

        names = request.data.get('names')
        if not isinstance(names, list) or not names:
            return response.Response(
                {"detail": "names 必须是非空数组"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        created = []
        skipped = []
        failed = []
        seen = set()
        for raw in names:
            name = str(raw or '').strip()
            if not name or len(name) > 50:
                failed.append({"name": str(raw or ''), "error": "标签名为空或超过 50 字"})
                continue
            if name in seen:
                skipped.append(name)
                continue
            seen.add(name)
            try:
                existing = Tag.objects.filter(
                    user=mongo_user, name=name, is_deleted=False
                ).first()
                if existing:
                    skipped.append(name)
                    continue
                tag = Tag(
                    id=uuid.uuid4(),
                    user=mongo_user,
                    name=name,
                    created_at=timezone.now(),
                    updated_at=timezone.now(),
                    realm_sync_status='pending',
                )
                tag.save()
                created.append(TagSerializer(tag).data)
            except Exception as exc:  # 单条失败不阻断其余标签
                logger.warning("批量创建标签失败: %s", exc)
                failed.append({"name": name, "error": "创建失败"})

        return response.Response(
            {"created": created, "skipped": skipped, "failed": failed},
            status=status.HTTP_200_OK,
        )

    def update(self, request, pk=None):
        """更新标签"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            tag = Tag.objects.get(id=pk, user=mongo_user, is_deleted=False)
            serializer = TagSerializer(data=request.data)

            if serializer.is_valid():
                # 处理分类
                category = tag.category
                category_id = serializer.validated_data.get('category')
                if category_id:
                    try:
                        category = Category.objects.get(id=category_id, user=mongo_user, is_deleted=False)
                    except Category.DoesNotExist:
                        return response.Response(
                            {"detail": "分类不存在或已删除"},
                            status=status.HTTP_400_BAD_REQUEST
                        )

                # 检查标签名是否已存在
                if serializer.validated_data['name'] != tag.name and Tag.objects.filter(user=mongo_user, name=serializer.validated_data['name'], is_deleted=False).count() > 0:
                    return response.Response(
                        {"detail": "标签名已存在"},
                        status=status.HTTP_400_BAD_REQUEST
                    )

                # NA-ORG-11：只有请求显式带 parent 时才改层级；parent=null 表示升为顶级。
                parent = tag.parent
                if 'parent' in request.data:
                    parent, parent_error = _resolve_parent_tag(
                        mongo_user, serializer.validated_data.get('parent'), current=tag
                    )
                    if parent_error:
                        return response.Response(
                            {"detail": parent_error},
                            status=status.HTTP_400_BAD_REQUEST,
                        )

                # 更新标签
                tag.name = serializer.validated_data['name']
                tag.color = serializer.validated_data.get('color', tag.color)
                tag.category = category
                tag.parent = parent
                tag.updated_at = timezone.now()
                tag.realm_sync_status = 'pending'
                tag.save()

                # 返回序列化后的标签
                serializer = TagSerializer(tag)
                return response.Response(serializer.data)

            return response.Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        except Tag.DoesNotExist:
            return response.Response(
                {"detail": "标签不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

    def destroy(self, request, pk=None):
        """删除标签"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            tag = Tag.objects.get(id=pk, user=mongo_user, is_deleted=False)

            # 检查是否有笔记使用此标签
            if Note.objects.filter(tags=tag, is_deleted=False).count() > 0:
                return response.Response(
                    {"detail": "该标签下有笔记，无法删除"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # NA-ORG-11：删除父标签前把子标签提升到祖父级，避免悬空 parent。
            for child in Tag.objects.filter(parent=tag, is_deleted=False):
                child.parent = tag.parent
                child.updated_at = timezone.now()
                child.realm_sync_status = 'pending'
                child.save()

            # 软删除标签
            tag.is_deleted = True
            tag.deleted_at = timezone.now()
            tag.realm_sync_status = 'pending'
            tag.save()

            return response.Response(status=status.HTTP_204_NO_CONTENT)
        except Tag.DoesNotExist:
            return response.Response(
                {"detail": "标签不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

    @action(detail=True, methods=['get'])
    def notes(self, request, pk=None):
        """获取标签下的笔记"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            tag = Tag.objects.get(id=pk, user=mongo_user, is_deleted=False)
            notes = Note.objects.filter(tags=tag, user=mongo_user, is_deleted=False)

            # 分页
            page = int(request.query_params.get('page', 1))
            page_size = int(request.query_params.get('page_size', 10))
            start = (page - 1) * page_size
            end = start + page_size

            # 排序
            ordering = request.query_params.get('ordering', '-updated_at')
            notes = notes.order_by(ordering)

            # 序列化
            from notes.serializers import NoteListSerializer
            serializer = NoteListSerializer(notes[start:end], many=True, context={'request': request})

            return response.Response({
                'count': notes.count(),
                'results': serializer.data
            })
        except Tag.DoesNotExist:
            return response.Response(
                {"detail": "标签不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

    @action(detail=False, methods=['get'])
    def statistics(self, request):
        """获取标签统计信息"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        tags = Tag.objects.filter(user=mongo_user, is_deleted=False)

        # 统计每个标签下的笔记数量
        tag_stats = []
        for tag in tags:
            count = Note.objects.filter(tags=tag, user=mongo_user, is_deleted=False).count()
            if count > 0:
                tag_stats.append({
                    'id': str(tag.id),
                    'name': tag.name,
                    'color': tag.color,
                    'count': count
                })

        # 按笔记数量排序
        tag_stats.sort(key=lambda x: x['count'], reverse=True)

        return response.Response(tag_stats)

    @action(detail=True, methods=['post'])
    def add_to_note(self, request, pk=None):
        """将标签添加到笔记"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            tag = Tag.objects.get(id=pk, user=mongo_user, is_deleted=False)
            note_id = request.data.get('note_id')

            if not note_id:
                return response.Response(
                    {"detail": "缺少笔记ID"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            try:
                note = Note.objects.get(id=note_id, user=mongo_user, is_deleted=False)

                # 检查标签是否已添加
                if tag in note.tags:
                    return response.Response(
                        {"detail": "标签已添加到笔记"},
                        status=status.HTTP_400_BAD_REQUEST
                    )

                # 添加标签
                note.tags.append(tag)
                note.updated_at = timezone.now()
                note.realm_sync_status = 'pending'
                note.save()

                return response.Response({"detail": "标签已添加到笔记"})
            except Note.DoesNotExist:
                return response.Response(
                    {"detail": "笔记不存在或已删除"},
                    status=status.HTTP_404_NOT_FOUND
                )
        except Tag.DoesNotExist:
            return response.Response(
                {"detail": "标签不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

    @action(detail=True, methods=['post'])
    def remove_from_note(self, request, pk=None):
        """从笔记中移除标签"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            tag = Tag.objects.get(id=pk, user=mongo_user, is_deleted=False)
            note_id = request.data.get('note_id')

            if not note_id:
                return response.Response(
                    {"detail": "缺少笔记ID"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            try:
                note = Note.objects.get(id=note_id, user=mongo_user, is_deleted=False)

                # 检查标签是否已添加
                if tag not in note.tags:
                    return response.Response(
                        {"detail": "标签未添加到笔记"},
                        status=status.HTTP_400_BAD_REQUEST
                    )

                # 移除标签
                note.tags.remove(tag)
                note.updated_at = timezone.now()
                note.realm_sync_status = 'pending'
                note.save()

                return response.Response({"detail": "标签已从笔记中移除"})
            except Note.DoesNotExist:
                return response.Response(
                    {"detail": "笔记不存在或已删除"},
                    status=status.HTTP_404_NOT_FOUND
                )
        except Tag.DoesNotExist:
            return response.Response(
                {"detail": "标签不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )
