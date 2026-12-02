"""
MongoDB Realm分类视图
使用MongoDB Realm服务替代SQLite服务
"""

from rest_framework import viewsets, permissions, response, status
from rest_framework.decorators import action
from django.utils import timezone
from notes.mongodb_models import Category, Note
from notes.serializers import CategorySerializer
from common.permissions import IsOwnerOrReadOnly
from common.mongo_user import get_mongo_user, mongo_user_required_response
import uuid
import logging

logger = logging.getLogger(__name__)

class RealmCategoryViewSet(viewsets.ViewSet):
    """
    MongoDB Realm分类视图集
    提供分类的CRUD操作
    """
    serializer_class = CategorySerializer
    permission_classes = [permissions.IsAuthenticated, IsOwnerOrReadOnly]

    def list(self, request):
        """获取当前用户的分类列表"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        categories = Category.objects.filter(user=mongo_user, is_deleted=False)
        serializer = CategorySerializer(categories, many=True)
        return response.Response(serializer.data)

    def retrieve(self, request, pk=None):
        """获取单个分类详情"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            category = Category.objects.get(id=pk, user=mongo_user, is_deleted=False)
            serializer = CategorySerializer(category)
            return response.Response(serializer.data)
        except Category.DoesNotExist:
            return response.Response(
                {"detail": "分类不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

    def create(self, request):
        """创建分类"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        serializer = CategorySerializer(data=request.data)
        if serializer.is_valid():
            # 处理父分类
            parent = None
            parent_id = serializer.validated_data.get('parent')
            if parent_id:
                try:
                    parent = Category.objects.get(id=parent_id, user=mongo_user, is_deleted=False)
                except Category.DoesNotExist:
                    return response.Response(
                        {"detail": "父分类不存在或已删除"},
                        status=status.HTTP_400_BAD_REQUEST
                    )

            # 创建分类
            category_data = {
                'id': uuid.uuid4(),
                'user': mongo_user,
                'name': serializer.validated_data['name'],
                'description': serializer.validated_data.get('description', ''),
                'color': serializer.validated_data.get('color'),
                'parent': parent,
                'created_at': timezone.now(),
                'updated_at': timezone.now(),
                'realm_sync_status': 'pending'
            }

            category = Category(**category_data)
            category.save()

            # 返回序列化后的分类
            serializer = CategorySerializer(category)
            return response.Response(serializer.data, status=status.HTTP_201_CREATED)

        return response.Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def update(self, request, pk=None):
        """更新分类"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            category = Category.objects.get(id=pk, user=mongo_user, is_deleted=False)
            serializer = CategorySerializer(data=request.data)

            if serializer.is_valid():
                # 处理父分类
                parent = category.parent
                parent_id = serializer.validated_data.get('parent')
                if parent_id:
                    try:
                        parent = Category.objects.get(id=parent_id, user=mongo_user, is_deleted=False)

                        # 检查是否会形成循环引用
                        if str(parent.id) == str(category.id):
                            return response.Response(
                                {"detail": "不能将分类设为自己的父分类"},
                                status=status.HTTP_400_BAD_REQUEST
                            )

                        # 检查是否会形成多级循环引用
                        current_parent = parent
                        while current_parent:
                            if str(current_parent.id) == str(category.id):
                                return response.Response(
                                    {"detail": "不能形成循环引用"},
                                    status=status.HTTP_400_BAD_REQUEST
                                )
                            current_parent = current_parent.parent

                    except Category.DoesNotExist:
                        return response.Response(
                            {"detail": "父分类不存在或已删除"},
                            status=status.HTTP_400_BAD_REQUEST
                        )

                # 更新分类
                category.name = serializer.validated_data['name']
                category.description = serializer.validated_data.get('description', category.description)
                category.color = serializer.validated_data.get('color', category.color)
                category.parent = parent
                category.updated_at = timezone.now()
                category.realm_sync_status = 'pending'
                category.save()

                # 返回序列化后的分类
                serializer = CategorySerializer(category)
                return response.Response(serializer.data)

            return response.Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        except Category.DoesNotExist:
            return response.Response(
                {"detail": "分类不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

    def destroy(self, request, pk=None):
        """删除分类"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            category = Category.objects.get(id=pk, user=mongo_user, is_deleted=False)

            # 检查是否有子分类
            if Category.objects.filter(parent=category, is_deleted=False).count() > 0:
                return response.Response(
                    {"detail": "该分类下有子分类，无法删除"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 检查是否有笔记
            if Note.objects.filter(category=category, is_deleted=False).count() > 0:
                return response.Response(
                    {"detail": "该分类下有笔记，无法删除"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 软删除分类
            category.is_deleted = True
            category.deleted_at = timezone.now()
            category.realm_sync_status = 'pending'
            category.save()

            return response.Response(status=status.HTTP_204_NO_CONTENT)
        except Category.DoesNotExist:
            return response.Response(
                {"detail": "分类不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

    @action(detail=True, methods=['get'])
    def notes(self, request, pk=None):
        """获取分类下的笔记"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            category = Category.objects.get(id=pk, user=mongo_user, is_deleted=False)
            notes = Note.objects.filter(category=category, user=mongo_user, is_deleted=False)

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
        except Category.DoesNotExist:
            return response.Response(
                {"detail": "分类不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

    @action(detail=True, methods=['get'])
    def statistics(self, request, pk=None):
        """获取分类统计信息（笔记数/收藏数/子分类数）"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            category = Category.objects.get(id=pk, user=mongo_user, is_deleted=False)
        except Category.DoesNotExist:
            return response.Response(
                {"detail": "分类不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

        notes = Note.objects.filter(category=category, user=mongo_user, is_deleted=False)
        return response.Response({
            'category_id': str(category.id),
            'note_count': notes.count(),
            'favorite_count': notes.filter(is_favorite=True).count(),
            'child_count': Category.objects.filter(
                parent=category, user=mongo_user, is_deleted=False
            ).count(),
        })

    @action(detail=False, methods=['post'], url_path='batch_delete')
    def batch_delete(self, request):
        """批量软删除分类；有笔记/子分类的分类跳过并返回原因"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()

        ids = request.data.get('ids')
        if not isinstance(ids, list) or not ids:
            return response.Response(
                {"detail": "ids 必须是非空数组"},
                status=status.HTTP_400_BAD_REQUEST
            )

        deleted = []
        skipped = []
        for category_id in ids:
            try:
                category = Category.objects.get(
                    id=category_id, user=mongo_user, is_deleted=False
                )
            except Exception:
                skipped.append({'id': str(category_id), 'reason': 'not_found'})
                continue

            if Category.objects.filter(parent=category, is_deleted=False).count() > 0:
                skipped.append({'id': str(category.id), 'reason': 'has_children'})
                continue
            if Note.objects.filter(category=category, is_deleted=False).count() > 0:
                skipped.append({'id': str(category.id), 'reason': 'has_notes'})
                continue

            category.is_deleted = True
            category.deleted_at = timezone.now()
            category.realm_sync_status = 'pending'
            category.save()
            deleted.append(str(category.id))

        return response.Response({
            'deleted': deleted,
            'skipped': skipped,
        })

    @action(detail=True, methods=['post'], url_path='move_notes')
    def move_notes(self, request, pk=None):
        """把指定笔记移动到当前分类"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        try:
            category = Category.objects.get(id=pk, user=mongo_user, is_deleted=False)
        except Category.DoesNotExist:
            return response.Response(
                {"detail": "分类不存在或已删除"},
                status=status.HTTP_404_NOT_FOUND
            )

        note_ids = request.data.get('note_ids')
        if not isinstance(note_ids, list) or not note_ids:
            return response.Response(
                {"detail": "note_ids 必须是非空数组"},
                status=status.HTTP_400_BAD_REQUEST
            )

        moved = Note.objects(
            id__in=note_ids, user=mongo_user, is_deleted=False
        ).update(
            category=category,
            updated_at=timezone.now(),
            realm_sync_status='pending',
        )
        return response.Response({
            'category_id': str(category.id),
            'requested': len(note_ids),
            'moved': moved,
        })

    @action(detail=False, methods=['post'])
    def merge(self, request):
        """合并分类：源分类的笔记与子分类迁移到目标分类，源分类软删除"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()

        source_id = request.data.get('source_id')
        target_id = request.data.get('target_id')
        if not source_id or not target_id:
            return response.Response(
                {"detail": "source_id 与 target_id 必填"},
                status=status.HTTP_400_BAD_REQUEST
            )
        if str(source_id) == str(target_id):
            return response.Response(
                {"detail": "不能把分类合并到自身"},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            source = Category.objects.get(id=source_id, user=mongo_user, is_deleted=False)
            target = Category.objects.get(id=target_id, user=mongo_user, is_deleted=False)
        except Category.DoesNotExist:
            return response.Response(
                {"detail": "源分类或目标分类不存在"},
                status=status.HTTP_404_NOT_FOUND
            )

        moved_notes = Note.objects(
            category=source, user=mongo_user, is_deleted=False
        ).update(
            category=target,
            updated_at=timezone.now(),
            realm_sync_status='pending',
        )
        moved_children = Category.objects(
            parent=source, user=mongo_user, is_deleted=False
        ).update(
            parent=target,
            updated_at=timezone.now(),
            realm_sync_status='pending',
        )

        source.is_deleted = True
        source.deleted_at = timezone.now()
        source.realm_sync_status = 'pending'
        source.save()

        return response.Response({
            'source_id': str(source.id),
            'target_id': str(target.id),
            'moved_notes': moved_notes,
            'moved_children': moved_children,
        })

    @action(detail=False, methods=['get'])
    def tree(self, request):
        """获取分类树"""
        mongo_user = get_mongo_user(request)
        if not mongo_user:
            return mongo_user_required_response()
        categories = Category.objects.filter(user=mongo_user, is_deleted=False)

        # 构建分类树
        category_dict = {}
        for category in categories:
            category_dict[str(category.id)] = {
                'id': str(category.id),
                'name': category.name,
                'description': category.description,
                'color': category.color,
                'parent': str(category.parent.id) if category.parent else None,
                'children': []
            }

        # 构建树结构
        tree = []
        for category_id, category_data in category_dict.items():
            if category_data['parent'] is None:
                tree.append(category_data)
            else:
                parent_id = category_data['parent']
                if parent_id in category_dict:
                    category_dict[parent_id]['children'].append(category_data)

        return response.Response(tree)
