"""
笔记分享视图（优化版）
- 使用ShareService封装业务逻辑
- 修复权限控制（by_code和verify_password允许匿名访问）
- 修复查询语法
- 添加访问审计
"""

from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, AllowAny
from django.utils import timezone
from notes.mongodb_models import NoteShare, Note
from notes.serializers import NoteShareSerializer
from notes.services.share_service import ShareService
from common.mongo_user import get_mongo_user, mongo_user_required_response
from common.permissions import IsOwnerOrReadOnly
import logging

logger = logging.getLogger(__name__)


def _iso(value):
    if not value:
        return None
    try:
        return value.isoformat()
    except AttributeError:
        return str(value)


def _shared_note_payload(share):
    """公开访问时随分享返回只读笔记内容。

    列表/创建等所有者接口不返回正文（序列化器保持轻量）；只有 `by_code` 与
    `verify_password` 在通过密码/过期/次数校验后才调用这里。
    """
    note = share.note
    if note is None:
        return None
    return {
        'id': str(note.id),
        'title': note.title,
        'content': note.content or '',
        'note_type': note.note_type or 'text',
        'updated_at': _iso(note.updated_at),
    }


def _shared_note_error(share):
    """返回不可公开查看的错误文案；可查看返回 None。"""
    note = share.note
    if note is None or getattr(note, 'is_deleted', False):
        return '笔记已删除'
    if getattr(note, 'is_encrypted', False):
        return '加密笔记暂不支持公开查看'
    return None


class NoteShareViewSet(viewsets.ViewSet):
    """
    笔记分享视图集（优化版）
    - 使用ShareService
    - 修复查询语法
    - 正确的权限控制
    """
    serializer_class = NoteShareSerializer
    permission_classes = [IsAuthenticated]  # 默认需要认证

    def get_permissions(self):
        """
        根据action设置不同的权限
        """
        if self.action in ['by_code', 'verify_password']:
            # by_code和verify_password允许匿名访问
            return [AllowAny()]
        return [IsAuthenticated()]

    def list(self, request):
        """获取分享列表（修复查询语法）"""
        user = get_mongo_user(request)
        if user is None:
            return mongo_user_required_response()
        note_id = request.query_params.get('note_id')

        if note_id:
            # 修复：先获取Note对象，再按note引用过滤
            try:
                note = Note.objects.get(id=note_id, user=user)
                shares = ShareService.get_user_shares(user, note=note)
            except Note.DoesNotExist:
                return Response(
                    {"detail": "笔记不存在"},
                    status=status.HTTP_404_NOT_FOUND
                )
        else:
            shares = ShareService.get_user_shares(user)

        serializer = NoteShareSerializer(shares, many=True)
        return Response(serializer.data)

    def retrieve(self, request, pk=None):
        """获取单个分享详情"""
        try:
            share = NoteShare.objects.get(id=pk, user=get_mongo_user(request))
            serializer = NoteShareSerializer(share)
            return Response(serializer.data)
        except NoteShare.DoesNotExist:
            return Response(
                {"detail": "分享不存在"},
                status=status.HTTP_404_NOT_FOUND
            )

    def create(self, request):
        """创建分享（使用ShareService）"""
        # 获取笔记
        note_id = request.data.get('note')
        if not note_id:
            return Response(
                {"detail": "缺少笔记ID"},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            note = Note.objects.get(id=note_id, user=get_mongo_user(request))
        except Note.DoesNotExist:
            return Response(
                {"detail": "笔记不存在或无权访问"},
                status=status.HTTP_404_NOT_FOUND
            )

        # 使用ShareService创建分享
        try:
            share = ShareService.create_share(
                note=note,
                user=get_mongo_user(request),
                share_type=request.data.get('share_type', 'link'),
                share_to=request.data.get('share_to'),
                password=request.data.get('password'),
                expires_at=request.data.get('expires_at'),
                max_view_count=request.data.get('max_view_count')
            )

            serializer = NoteShareSerializer(share)
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        except ValueError as e:
            return Response(
                {"detail": str(e)},
                status=status.HTTP_400_BAD_REQUEST
            )
        except Exception as e:
            logger.error(f"创建分享失败: {str(e)}")
            return Response(
                {"detail": "创建分享失败"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    def update(self, request, pk=None):
        """更新分享（使用ShareService）"""
        try:
            share = NoteShare.objects.get(id=pk, user=get_mongo_user(request))

            # 使用ShareService更新
            password = request.data.get('password') if 'password' in request.data else None

            share = ShareService.update_share(
                share=share,
                share_type=request.data.get('share_type'),
                share_to=request.data.get('share_to'),
                password=password,
                expires_at=request.data.get('expires_at'),
                max_view_count=request.data.get('max_view_count'),
                is_active=request.data.get('is_active')
            )

            serializer = NoteShareSerializer(share)
            return Response(serializer.data)
        except NoteShare.DoesNotExist:
            return Response(
                {"detail": "分享不存在或无权访问"},
                status=status.HTTP_404_NOT_FOUND
            )
        except Exception as e:
            logger.error(f"更新分享失败: {str(e)}")
            return Response(
                {"detail": "更新分享失败"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    def destroy(self, request, pk=None):
        """删除分享（软删除）"""
        try:
            share = NoteShare.objects.get(id=pk, user=get_mongo_user(request))
            ShareService.revoke_share(share)
            return Response(status=status.HTTP_204_NO_CONTENT)
        except NoteShare.DoesNotExist:
            return Response(
                {"detail": "分享不存在或无权访问"},
                status=status.HTTP_404_NOT_FOUND
            )
        except Exception as e:
            logger.error(f"删除分享失败: {str(e)}")
            return Response(
                {"detail": "删除分享失败"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=True, methods=['post'])
    def revoke(self, request, pk=None):
        """撤销分享（使用ShareService）"""
        try:
            share = NoteShare.objects.get(id=pk, user=get_mongo_user(request))
            ShareService.revoke_share(share)
            return Response({'message': '分享已撤销'})
        except NoteShare.DoesNotExist:
            return Response(
                {"detail": "分享不存在或无权访问"},
                status=status.HTTP_404_NOT_FOUND
            )
        except Exception as e:
            logger.error(f"撤销分享失败: {str(e)}")
            return Response(
                {'error': '撤销分享失败'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['get'])
    def shared_with_me(self, request):
        """获取与我分享的笔记（使用ShareService）"""
        user = get_mongo_user(request)
        if user is None:
            return mongo_user_required_response()
        try:
            shares = ShareService.get_shares_to_user(user, active_only=True)
            serializer = NoteShareSerializer(shares, many=True)
            return Response(serializer.data)
        except Exception as e:
            logger.error(f"获取分享笔记失败: {str(e)}")
            return Response(
                {'error': '获取分享笔记失败'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['get'])
    def my_shares(self, request):
        """获取我分享的笔记（使用ShareService）"""
        user = get_mongo_user(request)
        if user is None:
            return mongo_user_required_response()
        try:
            shares = ShareService.get_user_shares(user, active_only=True)
            serializer = NoteShareSerializer(shares, many=True)
            return Response(serializer.data)
        except Exception as e:
            logger.error(f"获取我的分享失败: {str(e)}")
            return Response(
                {'error': '获取我的分享失败'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['get'], permission_classes=[AllowAny])
    def by_code(self, request):
        """通过分享码获取分享（允许匿名访问，使用ShareService）"""
        share_code = request.query_params.get('code')
        if not share_code:
            return Response(
                {'error': '缺少分享码'},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            # 使用ShareService获取分享
            share = ShareService.get_share_by_code(share_code)
            if not share:
                return Response(
                    {'error': '分享不存在或已失效'},
                    status=status.HTTP_404_NOT_FOUND
                )

            # 验证访问权限（不提供密码）
            access_result = ShareService.verify_share_access(share)

            if not access_result['accessible']:
                if access_result['requires_password']:
                    # 需要密码，返回部分信息
                    serializer = NoteShareSerializer(share, context={'hide_content': True})
                    return Response({
                        'share': serializer.data,
                        'requires_password': True
                    })
                else:
                    # 其他原因不可访问
                    return Response(
                        {'error': access_result['reason']},
                        status=status.HTTP_400_BAD_REQUEST
                    )

            # 笔记被删除/加密时不暴露任何正文
            note_error = _shared_note_error(share)
            if note_error:
                return Response(
                    {'error': note_error},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 记录访问（包含审计日志）
            request_meta = request.META if hasattr(request, 'META') else None
            if not ShareService.record_share_access(share, request_meta):
                return Response(
                    {'error': '已达到最大访问次数'},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 返回分享设置 + 只读笔记正文（公开查看页/客户端消费）
            serializer = NoteShareSerializer(share)
            data = dict(serializer.data)
            data['note_detail'] = _shared_note_payload(share)
            return Response(data)
        except Exception as e:
            logger.error(f"获取分享失败: {str(e)}")
            return Response(
                {'error': '获取分享失败'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=True, methods=['post'], permission_classes=[AllowAny])
    def verify_password(self, request, pk=None):
        """验证分享密码（允许匿名访问，使用ShareService）"""
        password = request.data.get('password')
        if not password:
            return Response(
                {'error': '缺少密码'},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            share = NoteShare.objects.get(id=pk, is_active=True)

            # 使用ShareService验证访问权限（包含密码验证）
            access_result = ShareService.verify_share_access(share, password=password)

            if not access_result['accessible']:
                return Response(
                    {'error': access_result['reason']},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 笔记被删除/加密时不暴露任何正文
            note_error = _shared_note_error(share)
            if note_error:
                return Response(
                    {'error': note_error},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 记录访问（包含审计日志）
            request_meta = request.META if hasattr(request, 'META') else None
            if not ShareService.record_share_access(share, request_meta):
                return Response(
                    {'error': '已达到最大访问次数'},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 返回分享设置 + 只读笔记正文（公开查看页/客户端消费）
            serializer = NoteShareSerializer(share)
            data = dict(serializer.data)
            data['note_detail'] = _shared_note_payload(share)
            return Response(data)
        except NoteShare.DoesNotExist:
            return Response(
                {'error': '分享不存在或已失效'},
                status=status.HTTP_404_NOT_FOUND
            )
        except Exception as e:
            logger.error(f"验证密码失败: {str(e)}")
            return Response(
                {'error': '验证密码失败'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=True, methods=['get'])
    def stats(self, request, pk=None):
        """分享访问统计（真实 view_count / access_logs）。"""
        try:
            share = NoteShare.objects.get(id=pk, user=get_mongo_user(request))
        except NoteShare.DoesNotExist:
            return Response(
                {"detail": "分享不存在或无权访问"},
                status=status.HTTP_404_NOT_FOUND
            )

        data = ShareService.get_share_stats(share)
        data['last_accessed_at'] = _iso(data.get('last_accessed_at'))
        data['created_at'] = _iso(share.created_at)
        data['expires_at'] = _iso(share.expires_at)
        data['share_code'] = share.share_code
        return Response(data)

    @action(detail=True, methods=['get'], url_path='access-logs')
    def access_logs(self, request, pk=None):
        """分享访问日志（按时间倒序分页）。"""
        try:
            share = NoteShare.objects.get(id=pk, user=get_mongo_user(request))
        except NoteShare.DoesNotExist:
            return Response(
                {"detail": "分享不存在或无权访问"},
                status=status.HTTP_404_NOT_FOUND
            )

        page_data = ShareService.get_access_logs(
            share,
            page=request.query_params.get('page', 1),
            page_size=request.query_params.get('page_size', 20),
        )
        page_data['results'] = [
            {
                'timestamp': _iso(log.get('timestamp')),
                'ip': log.get('ip', 'unknown'),
                'user_agent': log.get('user_agent', 'unknown'),
            }
            for log in page_data['results']
        ]
        return Response(page_data)

    @action(detail=True, methods=['post'], url_path='reset-link')
    def reset_link(self, request, pk=None):
        """重置链接分享的分享码。"""
        try:
            share = NoteShare.objects.get(id=pk, user=get_mongo_user(request))
        except NoteShare.DoesNotExist:
            return Response(
                {"detail": "分享不存在或无权访问"},
                status=status.HTTP_404_NOT_FOUND
            )

        try:
            share = ShareService.reset_share_link(share)
        except ValueError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)

        return Response(NoteShareSerializer(share).data)