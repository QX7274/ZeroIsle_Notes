"""
笔记协作视图
"""

from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from django.utils import timezone
from mongoengine import Q
from mongoengine.errors import ValidationError as MongoValidationError
from notes.mongodb_models import NoteCollaboration, Note
from users.mongodb_models import User
from notes.serializers import NoteCollaborationSerializer
from common.permissions import IsOwnerOrReadOnly
from common.mongo_user import get_mongo_user, mongo_user_required_response
import logging
import uuid

logger = logging.getLogger(__name__)

class NoteCollaborationViewSet(viewsets.ViewSet):
    """
    笔记协作视图集
    """
    serializer_class = NoteCollaborationSerializer
    permission_classes = [IsOwnerOrReadOnly]

    def list(self, request):
        """获取与当前用户相关的协作（自己创建的或受邀的；可按笔记过滤）。"""
        user = get_mongo_user(request)
        if user is None:
            return mongo_user_required_response()
        note_id = request.query_params.get('note_id')

        try:
            # 所有者看到自己创建的协作；协作者也能看到自己参与的记录，
            # 否则协作面板对受邀用户显示为空，无法确认成员。
            query = Q(is_active=True) & (Q(created_by=user) | Q(user=user))
            if note_id:
                query &= Q(note=note_id)
            collaborations = NoteCollaboration.objects.filter(query)
            data = NoteCollaborationSerializer(collaborations, many=True).data
        except MongoValidationError:
            return Response(
                {"detail": "无效的笔记 ID"},
                status=status.HTTP_400_BAD_REQUEST
            )

        return Response(data)

    def retrieve(self, request, pk=None):
        """获取单个协作详情（创建者或协作者可见）"""
        user = get_mongo_user(request)
        if user is None:
            return mongo_user_required_response()
        try:
            collaboration = NoteCollaboration.objects.get(id=pk, is_active=True)
            # 检查权限
            if collaboration.created_by == user or collaboration.user == user:
                serializer = NoteCollaborationSerializer(collaboration)
                return Response(serializer.data)
            else:
                return Response(
                    {"detail": "您没有权限查看此协作"},
                    status=status.HTTP_403_FORBIDDEN
                )
        except (NoteCollaboration.DoesNotExist, MongoValidationError):
            return Response(
                {"detail": "协作不存在或已失效"},
                status=status.HTTP_404_NOT_FOUND
            )

    def create(self, request):
        """创建协作：created_by 是笔记所有者，user 是被邀请的协作者。

        协作者支持三种定位：user（Mongo UUID）、collaborator（旧字段）、
        username（精确用户名，协作面板使用）；三选一即可。
        """
        user = get_mongo_user(request)
        if user is None:
            return mongo_user_required_response()

        payload = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
        note_id = payload.get('note')
        collaborator_ref = payload.get('user') or payload.get('collaborator')
        username = (payload.get('username') or '').strip()

        # 笔记必须是当前用户自己的
        try:
            note = Note.objects.get(id=note_id, user=user)
        except (Note.DoesNotExist, MongoValidationError):
            return Response(
                {"detail": "笔记不存在或您没有权限"},
                status=status.HTTP_404_NOT_FOUND
            )

        # 解析协作者：ID 优先，其次用户名
        collaborator = None
        if collaborator_ref:
            try:
                collaborator = User.objects.get(id=collaborator_ref)
            except (User.DoesNotExist, MongoValidationError):
                collaborator = None
        elif username:
            collaborator = User.objects(username=username).first()

        if collaborator is None:
            return Response(
                {"detail": "协作者不存在"},
                status=status.HTTP_404_NOT_FOUND
            )

        if collaborator == user:
            return Response(
                {"detail": "不能邀请自己协作"},
                status=status.HTTP_400_BAD_REQUEST
            )

        permission = payload.get('permission', 'read')
        if permission not in ('read', 'write', 'admin'):
            return Response(
                {"detail": "无效的协作权限"},
                status=status.HTTP_400_BAD_REQUEST
            )

        existing = NoteCollaboration.objects.filter(
            note=note,
            user=collaborator,
            is_active=True
        ).first()
        if existing:
            return Response(
                {"detail": "已存在与该用户的协作"},
                status=status.HTTP_400_BAD_REQUEST
            )

        collaboration = NoteCollaboration(
            id=uuid.uuid4(),
            note=note,
            user=collaborator,
            created_by=user,
            permission=permission,
            is_active=True,
            created_at=timezone.now(),
            updated_at=timezone.now()
        )
        collaboration.save()

        return Response(
            NoteCollaborationSerializer(collaboration).data,
            status=status.HTTP_201_CREATED
        )

    def update(self, request, pk=None):
        """更新协作权限（仅创建者）"""
        user = get_mongo_user(request)
        if user is None:
            return mongo_user_required_response()
        try:
            collaboration = NoteCollaboration.objects.get(id=pk, created_by=user, is_active=True)
            payload = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
            payload['note'] = str(collaboration.note.id)
            payload['user'] = str(collaboration.user.id)
            payload.setdefault('permission', collaboration.permission)

            serializer = NoteCollaborationSerializer(collaboration, data=payload, context={'request': request})
            if serializer.is_valid():
                permission = payload.get('permission', collaboration.permission)
                if permission not in ('read', 'write', 'admin'):
                    return Response(
                        {"detail": "无效的协作权限"},
                        status=status.HTTP_400_BAD_REQUEST
                    )
                collaboration.permission = permission
                collaboration.updated_at = timezone.now()
                collaboration.save()

                serializer = NoteCollaborationSerializer(collaboration)
                return Response(serializer.data)
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
        except (NoteCollaboration.DoesNotExist, MongoValidationError):
            return Response(
                {"detail": "协作不存在或已失效"},
                status=status.HTTP_404_NOT_FOUND
            )

    def partial_update(self, request, pk=None):
        """PATCH 与 PUT 同语义：只允许改 permission。"""
        return self.update(request, pk=pk)

    def destroy(self, request, pk=None):
        """删除协作（仅创建者，软删除）"""
        user = get_mongo_user(request)
        if user is None:
            return mongo_user_required_response()
        try:
            collaboration = NoteCollaboration.objects.get(id=pk, created_by=user, is_active=True)
            collaboration.is_active = False
            collaboration.updated_at = timezone.now()
            collaboration.save()
            return Response(status=status.HTTP_204_NO_CONTENT)
        except (NoteCollaboration.DoesNotExist, MongoValidationError):
            return Response(
                {"detail": "协作不存在或已失效"},
                status=status.HTTP_404_NOT_FOUND
            )

    @action(detail=False, methods=['get'])
    def my_collaborations(self, request):
        """获取我作为协作者参与的协作"""
        user = get_mongo_user(request)
        if user is None:
            return mongo_user_required_response()
        try:
            collaborations = NoteCollaboration.objects.filter(
                user=user,
                is_active=True
            )
            serializer = NoteCollaborationSerializer(collaborations, many=True)
            return Response(serializer.data)
        except Exception as e:
            logger.error(f"获取协作列表失败: {str(e)}")
            return Response(
                {'error': f'获取协作列表失败: {str(e)}'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )