from rest_framework import viewsets, status, filters
from rest_framework.exceptions import ValidationError
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from common.filters import MongoFilterBackend, MongoSearchFilter
from django.utils import timezone
from mongoengine.queryset.visitor import Q
from mongoengine.errors import ValidationError as MongoValidationError
import uuid
from .models import NoteCategory, Tag, ContentReport, Note, Comment, Attachment, NoteVersion
from .serializers import (
    NoteCategorySerializer,
    TagSerializer,
    ContentReportSerializer,
    ContentReportListSerializer,
    ContentReportUpdateSerializer,
    NoteSerializer,
    NoteListSerializer,
    NoteCreateSerializer,
    NoteUpdateSerializer,
    CommentSerializer,
    CommentListSerializer,
    AttachmentSerializer,
    AttachmentListSerializer,
    NoteVersionSerializer,
)
from .services import content_service
import logging

logger = logging.getLogger(__name__)


def _note_status_flags(status_value):
    """管理端状态 → 主后端真实字段。"""
    if status_value == 'published':
        return {'is_public': True, 'is_archived': False, 'is_deleted': False}
    if status_value == 'draft':
        return {'is_public': False, 'is_archived': False, 'is_deleted': False}
    if status_value == 'archived':
        return {'is_archived': True, 'is_deleted': False}
    if status_value == 'deleted':
        return {'is_deleted': True}
    return {}


def _apply_note_status_compat(validated_data):
    """NA-STACK-02：把管理端的 status 写成主后端真实字段。

    主 App 只认 is_public/is_archived/is_deleted；管理后台的
    「发布/草稿/归档/删除」动作必须落到这些字段，否则状态只写在一个
    主 App 从不读取的 status 字段里，页面看起来改了、实际没变。

    同时把历史 status 清空：如果保留旧的 status，resolved_status 会
    一直优先返回它，主 App 之后修改 is_* 也无法反映到管理后台。
    """
    status_value = validated_data.pop('status', None)
    if status_value:
        validated_data.update(_note_status_flags(status_value))
        validated_data['status'] = None
    return status_value


def _parse_uuid(value):
    try:
        return uuid.UUID(str(value))
    except (ValueError, TypeError, AttributeError):
        return None


def _filter_notes_by_status(queryset, status_value):
    """NA-STACK-02：把管理端状态映射到主后端真实字段。

    判定口径与 `Note.resolved_status` 完全一致：历史 `status` 字段优先，
    没有 status 时才由 is_deleted > is_archived > is_public 推导。
    这样筛选结果与列表展示的状态一致，四个状态也互不重叠，
    `stats` 按状态计数不会重复。
    """
    if status_value == 'deleted':
        return queryset.filter(
            Q(status='deleted') | (Q(status=None) & Q(is_deleted=True))
        )
    if status_value == 'archived':
        return queryset.filter(
            Q(status='archived')
            | (Q(status=None) & Q(is_deleted=False) & Q(is_archived=True))
        )
    if status_value == 'published':
        return queryset.filter(
            Q(status='published')
            | (
                Q(status=None)
                & Q(is_deleted=False)
                & Q(is_archived=False)
                & Q(is_public=True)
            )
        )
    if status_value == 'draft':
        return queryset.filter(
            Q(status='draft')
            | (
                Q(status=None)
                & Q(is_deleted=False)
                & Q(is_archived=False)
                & Q(is_public=False)
            )
        )
    if status_value:
        return queryset.filter(status=status_value)
    return queryset


NOTE_TYPE_DISPLAY = dict(Note.NOTE_TYPE_CHOICES)
NOTE_STATUS_DISPLAY = dict(Note.NOTE_STATUS_CHOICES)

class NoteCategoryViewSet(viewsets.ModelViewSet):
    """笔记分类视图集"""
    queryset = []
    def get_queryset(self):
        """
        惰性返回 mongoengine 查询集。
        
        原先用 queryset = [] 作占位，但 DRF 的 list/retrieve 会调用
        queryset.order_by() / filter()，而 list 没有这些方法，导致接口 500
        （AttributeError: list object has no attribute order_by）。
        改为在方法内构造，既保留不在 import 期连库的意图，又保证可用。
        """
        return NoteCategory.objects.all()

    serializer_class = NoteCategorySerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [MongoSearchFilter, filters.OrderingFilter]
    search_fields = ['name', 'description']
    ordering_fields = ['name', 'created_at', 'updated_at']
    ordering = ['name']

    def perform_update(self, serializer):
        """更新分类时的操作"""
        category = serializer.save()
        logger.info(f"管理员 {self.request.user} 更新了分类: {category.name}")

        # 同步到主应用
        try:
            category_data = {
                "name": category.name,
                "description": category.description,
                "updated_at": timezone.now()
            }
            content_service.update_category_in_main_app(category.id, category_data)
        except Exception as e:
            logger.error(f"同步分类数据到主应用时出错: {str(e)}")

    @action(detail=False, methods=['post'])
    def sync(self, request):
        """同步分类数据"""
        try:
            incremental = request.data.get('incremental', True)
            last_sync_time = None

            if incremental:
                # 获取上次同步时间
                from sync.models import SyncConfig
                try:
                    config = SyncConfig.objects.get(key='last_sync_time_categories')
                    last_sync_time = config.value
                except SyncConfig.DoesNotExist:
                    pass

            result = content_service.sync_categories(incremental, last_sync_time)

            # 更新同步时间
            from sync.models import SyncConfig

            try:
                config = SyncConfig.objects.get(key='last_sync_time_categories')
                config.value = timezone.now().isoformat()
                config.save()
            except SyncConfig.DoesNotExist:
                SyncConfig(
                    key='last_sync_time_categories',
                    value=timezone.now().isoformat(),
                    description='分类数据的最后同步时间'
                ).save()

            return Response({
                'status': 'success',
                'message': '分类数据同步成功',
                'result': result
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"同步分类数据时出错: {str(e)}")
            return Response(
                {"error": f"同步分类数据失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

class TagViewSet(viewsets.ModelViewSet):
    """标签视图集"""
    queryset = []
    def get_queryset(self):
        """
        惰性返回 mongoengine 查询集。
        
        原先用 queryset = [] 作占位，但 DRF 的 list/retrieve 会调用
        queryset.order_by() / filter()，而 list 没有这些方法，导致接口 500
        （AttributeError: list object has no attribute order_by）。
        改为在方法内构造，既保留不在 import 期连库的意图，又保证可用。
        """
        return Tag.objects.all()

    serializer_class = TagSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [MongoSearchFilter, filters.OrderingFilter]
    search_fields = ['name']
    ordering_fields = ['name', 'created_at']
    ordering = ['name']

    @action(detail=False, methods=['post'])
    def sync(self, request):
        """同步标签数据"""
        try:
            incremental = request.data.get('incremental', True)
            last_sync_time = None

            if incremental:
                # 获取上次同步时间
                from sync.models import SyncConfig
                try:
                    config = SyncConfig.objects.get(key='last_sync_time_tags')
                    last_sync_time = config.value
                except SyncConfig.DoesNotExist:
                    pass

            result = content_service.sync_tags(incremental, last_sync_time)

            # 更新同步时间
            from sync.models import SyncConfig

            try:
                config = SyncConfig.objects.get(key='last_sync_time_tags')
                config.value = timezone.now().isoformat()
                config.save()
            except SyncConfig.DoesNotExist:
                SyncConfig(
                    key='last_sync_time_tags',
                    value=timezone.now().isoformat(),
                    description='标签数据的最后同步时间'
                ).save()

            return Response({
                'status': 'success',
                'message': '标签数据同步成功',
                'result': result
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"同步标签数据时出错: {str(e)}")
            return Response(
                {"error": f"同步标签数据失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

class ContentReportViewSet(viewsets.ModelViewSet):
    """内容举报视图集"""
    queryset = []
    permission_classes = [IsAuthenticated]
    filter_backends = [MongoFilterBackend, MongoSearchFilter, filters.OrderingFilter]
    filterset_fields = ['status', 'reason', 'content_type']
    search_fields = ['content_id', 'reporter_id', 'description']
    ordering_fields = ['created_at', 'updated_at']
    ordering = ['-created_at']

    def get_serializer_class(self):
        """根据操作类型选择序列化器"""
        if self.action == 'list':
            return ContentReportListSerializer
        elif self.action in ['update', 'partial_update']:
            return ContentReportUpdateSerializer
        return ContentReportSerializer

    def get_queryset(self):
        """自定义查询集"""
        queryset = ContentReport.objects.all()

        # 按创建时间范围筛选
        start_date = self.request.query_params.get('start_date')
        end_date = self.request.query_params.get('end_date')
        if start_date:
            queryset = queryset.filter(created_at__gte=start_date)
        if end_date:
            queryset = queryset.filter(created_at__lte=end_date)

        return queryset

    def perform_update(self, serializer):
        """更新举报时的操作"""
        report = serializer.save()
        logger.info(f"管理员 {self.request.user} 更新了举报: {report.id}")

        # 同步到主应用
        try:
            report_data = {
                "status": report.status,
                "admin_comment": report.admin_comment,
                "updated_at": timezone.now()
            }
            content_service.update_report_in_main_app(report.id, report_data)
        except Exception as e:
            logger.error(f"同步举报数据到主应用时出错: {str(e)}")

    @action(detail=True, methods=['post'])
    def process(self, request, pk=None):
        """标记为处理中"""
        report = self.get_object()
        report.status = 'processing'
        report.save()

        # 同步到主应用
        try:
            report_data = {
                "status": "processing",
                "updated_at": timezone.now()
            }
            content_service.update_report_in_main_app(report.id, report_data)
        except Exception as e:
            logger.error(f"同步举报状态到主应用时出错: {str(e)}")

        return Response({
            'status': 'success',
            'message': '举报已标记为处理中'
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    def resolve(self, request, pk=None):
        """标记为已解决"""
        report = self.get_object()
        report.status = 'resolved'
        report.admin_comment = request.data.get('admin_comment', report.admin_comment)
        report.save()

        # 同步到主应用
        try:
            report_data = {
                "status": "resolved",
                "admin_comment": report.admin_comment,
                "updated_at": timezone.now()
            }
            content_service.update_report_in_main_app(report.id, report_data)
        except Exception as e:
            logger.error(f"同步举报状态到主应用时出错: {str(e)}")

        return Response({
            'status': 'success',
            'message': '举报已标记为已解决'
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        """标记为已驳回"""
        report = self.get_object()
        report.status = 'rejected'
        report.admin_comment = request.data.get('admin_comment', report.admin_comment)
        report.save()

        # 同步到主应用
        try:
            report_data = {
                "status": "rejected",
                "admin_comment": report.admin_comment,
                "updated_at": timezone.now()
            }
            content_service.update_report_in_main_app(report.id, report_data)
        except Exception as e:
            logger.error(f"同步举报状态到主应用时出错: {str(e)}")

        return Response({
            'status': 'success',
            'message': '举报已标记为已驳回'
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'])
    def stats(self, request):
        """举报统计信息"""
        total_reports = ContentReport.objects.count()
        pending_reports = ContentReport.objects.filter(status='pending').count()
        processing_reports = ContentReport.objects.filter(status='processing').count()
        resolved_reports = ContentReport.objects.filter(status='resolved').count()
        rejected_reports = ContentReport.objects.filter(status='rejected').count()

        return Response({
            'status': 'success',
            'data': {
                'total_reports': total_reports,
                'pending_reports': pending_reports,
                'processing_reports': processing_reports,
                'resolved_reports': resolved_reports,
                'rejected_reports': rejected_reports
            }
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'])
    def sync(self, request):
        """同步举报数据"""
        try:
            incremental = request.data.get('incremental', True)
            last_sync_time = None

            if incremental:
                # 获取上次同步时间
                from sync.models import SyncConfig
                try:
                    config = SyncConfig.objects.get(key='last_sync_time_reports')
                    last_sync_time = config.value
                except SyncConfig.DoesNotExist:
                    pass

            result = content_service.sync_reports(incremental, last_sync_time)

            # 更新同步时间
            from sync.models import SyncConfig

            try:
                config = SyncConfig.objects.get(key='last_sync_time_reports')
                config.value = timezone.now().isoformat()
                config.save()
            except SyncConfig.DoesNotExist:
                SyncConfig(
                    key='last_sync_time_reports',
                    value=timezone.now().isoformat(),
                    description='举报数据的最后同步时间'
                ).save()

            return Response({
                'status': 'success',
                'message': '举报数据同步成功',
                'result': result
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"同步举报数据时出错: {str(e)}")
            return Response(
                {"error": f"同步举报数据失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

class NoteViewSet(viewsets.ModelViewSet):
    """笔记视图集"""
    queryset = []
    permission_classes = [IsAuthenticated]
    filter_backends = [MongoFilterBackend, MongoSearchFilter, filters.OrderingFilter]
    search_fields = ['title', 'content']
    ordering_fields = ['created_at', 'updated_at', 'view_count', 'like_count', 'comment_count']
    ordering = ['-created_at']

    def get_serializer_class(self):
        """根据操作类型选择序列化器"""
        if self.action == 'list':
            return NoteListSerializer
        elif self.action == 'create':
            return NoteCreateSerializer
        elif self.action in ['update', 'partial_update']:
            return NoteUpdateSerializer
        return NoteSerializer

    def get_queryset(self):
        """自定义查询集"""
        queryset = Note.objects.all()

        # 按状态筛选（NA-STACK-02：兼容主后端的 is_public/is_archived/is_deleted）
        status_filter = self.request.query_params.get('status')
        queryset = _filter_notes_by_status(queryset, status_filter)

        # 按用户筛选
        # 同时接受 user_id（后端口径）与 userId（前端历史写法）。
        # 主后端笔记没有 user_id，作者在 user 引用上；这里两种口径都查。
        user_id = (self.request.query_params.get('user_id')
                   or self.request.query_params.get('userId'))
        if user_id:
            user_uuid = _parse_uuid(user_id)
            if user_uuid is not None:
                queryset = queryset.filter(
                    Q(user=user_uuid) | Q(user_id=str(user_id))
                )
            else:
                queryset = queryset.filter(user_id=user_id)

        # 按分类筛选
        category_id = self.request.query_params.get('category_id')
        if category_id:
            queryset = queryset.filter(category=category_id)

        # 按标签筛选
        tag_id = self.request.query_params.get('tag_id')
        if tag_id:
            queryset = queryset.filter(tags=tag_id)

        # 按创建时间范围筛选
        start_date = self.request.query_params.get('start_date')
        end_date = self.request.query_params.get('end_date')
        if start_date:
            queryset = queryset.filter(created_at__gte=start_date)
        if end_date:
            queryset = queryset.filter(created_at__lte=end_date)

        # 按笔记类型筛选
        note_type = self.request.query_params.get('note_type')
        if note_type:
            queryset = queryset.filter(note_type=note_type)

        # 按公开状态筛选
        is_public = self.request.query_params.get('is_public')
        if is_public is not None:
            is_public_bool = is_public.lower() == 'true'
            queryset = queryset.filter(is_public=is_public_bool)

        return queryset

    def perform_create(self, serializer):
        """创建笔记时的操作"""
        _apply_note_status_compat(serializer.validated_data)
        note = serializer.save()
        logger.info(f"管理员 {self.request.user} 创建了笔记: {note.title}")

    def perform_update(self, serializer):
        """更新笔记时的操作"""
        _apply_note_status_compat(serializer.validated_data)
        note = serializer.save()
        logger.info(f"管理员 {self.request.user} 更新了笔记: {note.title}")

        # 同步到主应用
        # 注意：不能把 serializer.data 整体写回 notes 集合——它包含
        # status_display/category_name 等只读展示字段，会把脏字段塞进
        # 主 App 的共享文档。这里只同步主后端真实存在的列。
        try:
            note_data = {
                'title': note.title,
                'content': note.content,
                'note_type': note.note_type,
                'is_public': note.is_public,
                'is_archived': note.is_archived,
                'is_deleted': note.is_deleted,
                'updated_at': timezone.now(),
            }
            content_service.update_note_in_main_app(note.id, note_data)
        except Exception as e:
            logger.error(f"同步笔记数据到主应用时出错: {str(e)}")

    def perform_destroy(self, instance):
        """删除笔记时的操作"""
        title = instance.title
        logger.info(f"管理员 {self.request.user} 删除了笔记: {title}")

        # 同步到主应用
        try:
            content_service.delete_note_in_main_app(instance.id)
        except Exception as e:
            logger.error(f"在主应用中删除笔记时出错: {str(e)}")

        instance.delete()

    @action(detail=True, methods=['get'])
    def versions(self, request, pk=None):
        """某条笔记的版本历史（只读）。

        为什么新增该端点：
        前端 NoteDetail 页面调用 /notes/{id}/versions 展示版本历史，
        但该端点在管理后台**从来不存在**，功能一直是坏的
        （此前只能由 noteService 的 mock 假数据兜底）。

        数据来源是主后端写入的 note_versions 集合，管理后台只读展示；
        按版本号倒序返回，便于前端直接渲染"最新在前"的列表。
        """
        note = self.get_object()
        versions = NoteVersion.objects.filter(note=note).order_by('-version_number')
        serializer = NoteVersionSerializer(versions, many=True)
        return Response({
            'count': len(serializer.data),
            'results': serializer.data,
        })

    @action(detail=True, methods=['post'], url_path='restore_version')
    def restore_version(self, request, pk=None):
        """把笔记恢复到指定历史版本（NA-STACK-01）。

        与主后端 `NoteVersionViewSet.restore` 保持同一语义：先把笔记的
        title/content 改写为所选版本，再生成一条新的「当前版本」记录，
        其他版本取消 is_current。恢复不删除历史，仍可再次回退。

        管理后台与主 App 共享 `note_versions` 集合；这里必须写入主后端
        声明的 user / restored_from / updated_at，否则主 App 的版本
        序列化器会因缺少 user 而 500。
        """
        note = self.get_object()
        version_id = request.data.get('version_id')
        if not version_id:
            return Response(
                {'detail': '缺少 version_id 参数'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            version = NoteVersion.objects.get(id=version_id, note=note)
        except (NoteVersion.DoesNotExist, MongoValidationError, ValueError, TypeError):
            return Response(
                {'detail': '版本不存在或不属于该笔记'},
                status=status.HTTP_404_NOT_FOUND,
            )

        if version.is_deleted:
            return Response(
                {'detail': '已删除的版本不能恢复'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # 版本记录必须带创建者；优先沿用历史版本的 user，缺失时退回笔记作者。
        try:
            actor = version.user
        except Exception:
            actor = None
        if actor is None:
            try:
                actor = note.user
            except Exception:
                actor = None
        if actor is None:
            return Response(
                {'detail': '无法确定版本操作者，版本记录缺少 user'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        latest = (
            NoteVersion.objects(note=note)
            .order_by('-version_number')
            .first()
        )
        next_number = (latest.version_number + 1) if latest else 1

        note.title = version.title
        note.content = version.content
        note.updated_at = timezone.now()
        note.save()

        NoteVersion.objects(note=note, is_current=True).update(set__is_current=False)
        restored = NoteVersion(
            note=note,
            user=actor,
            title=version.title,
            content=version.content,
            description=f'从版本 {version.version_number} 恢复',
            version_number=next_number,
            is_auto_save=False,
            is_current=True,
            restored_from=version,
            created_at=timezone.now(),
            updated_at=timezone.now(),
        )
        restored.save()

        logger.info(
            "管理员 %s 将笔记 %s 恢复到版本 %s",
            request.user,
            note.id,
            version.version_number,
        )
        return Response(
            NoteVersionSerializer(restored).data,
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=['get'])
    def stats(self, request):
        """获取笔记统计信息"""
        try:
            # 统计笔记总数
            total_notes = Note.objects.count()

            # 按笔记类型统计
            note_types = {}
            for note_type, note_type_display in Note.NOTE_TYPE_CHOICES:
                note_types[note_type] = {
                    'count': Note.objects.filter(note_type=note_type).count(),
                    'display': note_type_display
                }

            # 按状态统计（NA-STACK-02：按主后端真实字段推导，
            # 不能只数 status 字段——主 App 写的笔记根本没有该字段）
            note_status = {}
            for status_value, status_display in Note.NOTE_STATUS_CHOICES:
                note_status[status_value] = {
                    'count': _filter_notes_by_status(
                        Note.objects.all(), status_value
                    ).count(),
                    'display': status_display
                }

            # 按公开状态统计
            public_notes = Note.objects.filter(is_public=True).count()
            private_notes = Note.objects.filter(is_public=False).count()

            # 统计最近一周的笔记数量
            one_week_ago = timezone.now() - timezone.timedelta(days=7)
            recent_notes = Note.objects.filter(created_at__gte=one_week_ago).count()

            # 统计今日新增笔记
            today = timezone.now().replace(hour=0, minute=0, second=0, microsecond=0)
            today_new_notes = Note.objects.filter(created_at__gte=today).count()

            # 统计最近30天的笔记增长趋势
            from collections import defaultdict
            growth_data = []
            thirty_days_ago = timezone.now() - timezone.timedelta(days=30)
            recent_notes_by_day = Note.objects.filter(created_at__gte=thirty_days_ago)

            # 按日期分组统计
            notes_by_date = defaultdict(int)
            for note in recent_notes_by_day:
                date_str = note.created_at.strftime('%Y-%m-%d')
                notes_by_date[date_str] += 1

            # 生成最近30天的日期列表
            date_list = []
            current_date = thirty_days_ago
            while current_date <= timezone.now():
                date_str = current_date.strftime('%Y-%m-%d')
                date_list.append(date_str)
                current_date += timezone.timedelta(days=1)

            # 生成增长数据
            for date_str in date_list:
                growth_data.append({
                    'date': date_str,
                    'count': notes_by_date.get(date_str, 0)
                })

            # 统计最活跃的分类
            # mongoengine 的 QuerySet 没有 annotate()（Django ORM 专有），
            # 且 Note.category 是 ReferenceField —— ORM 式的 Count('note') 反向计数
            # 在 mongoengine 下也不成立。这里改为显式计数：
            # 用 Note 集合按 category 做一次聚合，再回填名称。
            category_counts = Note.objects.aggregate([
                {'$match': {'category': {'$ne': None}}},
                {'$group': {'_id': '$category', 'note_count': {'$sum': 1}}},
                {'$sort': {'note_count': -1}},
                {'$limit': 5},
            ])
            top_categories_data = []
            for row in category_counts:
                category = NoteCategory.objects(id=row["_id"]).first()
                if category is None:
                    continue
                top_categories_data.append({
                    'id': str(category.id),
                    'name': category.name,
                    'note_count': row.get('note_count', 0),
                })

            # 统计最活跃的标签
            # 同上：Note.tags 是 ListField(ReferenceField)，先 unwind 再分组。
            tag_counts = Note.objects.aggregate([
                {'$unwind': '$tags'},
                {'$group': {'_id': '$tags', 'note_count': {'$sum': 1}}},
                {'$sort': {'note_count': -1}},
                {'$limit': 5},
            ])
            top_tags_data = []
            for row in tag_counts:
                tag = Tag.objects(id=row["_id"]).first()
                if tag is None:
                    continue
                top_tags_data.append({
                    'id': str(tag.id),
                    'name': tag.name,
                    'note_count': row.get('note_count', 0),
                })
            # 统计浏览量、点赞数和评论数最多的笔记
            top_viewed_notes = Note.objects.order_by('-view_count')[:5]
            top_liked_notes = Note.objects.order_by('-like_count')[:5]
            top_commented_notes = Note.objects.order_by('-comment_count')[:5]

            top_viewed_notes_data = []
            for note in top_viewed_notes:
                top_viewed_notes_data.append({
                    'id': str(note.id),
                    'title': note.title,
                    'view_count': note.view_count
                })

            top_liked_notes_data = []
            for note in top_liked_notes:
                top_liked_notes_data.append({
                    'id': str(note.id),
                    'title': note.title,
                    'like_count': note.like_count
                })

            top_commented_notes_data = []
            for note in top_commented_notes:
                top_commented_notes_data.append({
                    'id': str(note.id),
                    'title': note.title,
                    'comment_count': note.comment_count
                })

            return Response({
                'status': 'success',
                'data': {
                    'total_notes': total_notes,
                    'published_notes': note_status.get('published', {}).get('count', 0),
                    'draft_notes': note_status.get('draft', {}).get('count', 0),
                    'today_new_notes': today_new_notes,
                    'note_types': note_types,
                    'note_status': note_status,
                    'public_notes': public_notes,
                    'private_notes': private_notes,
                    'recent_notes': recent_notes,
                    'growth_data': growth_data,
                    'top_categories': top_categories_data,
                    'top_tags': top_tags_data,
                    'top_viewed_notes': top_viewed_notes_data,
                    'top_liked_notes': top_liked_notes_data,
                    'top_commented_notes': top_commented_notes_data
                }
            })
        except Exception as e:
            logger.error(f"获取笔记统计信息时出错: {str(e)}")
            return Response(
                {"error": f"获取笔记统计信息失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['post'])
    def sync(self, request):
        """同步笔记数据"""
        try:
            incremental = request.data.get('incremental', True)
            last_sync_time = None

            if incremental:
                # 获取上次同步时间
                from sync.models import SyncConfig
                try:
                    config = SyncConfig.objects.get(key='last_sync_time_notes')
                    last_sync_time = config.value
                except SyncConfig.DoesNotExist:
                    pass

            result = content_service.sync_notes(incremental, last_sync_time)

            # 更新同步时间
            from sync.models import SyncConfig

            try:
                config = SyncConfig.objects.get(key='last_sync_time_notes')
                config.value = timezone.now().isoformat()
                config.save()
            except SyncConfig.DoesNotExist:
                SyncConfig(
                    key='last_sync_time_notes',
                    value=timezone.now().isoformat(),
                    description='笔记数据的最后同步时间'
                ).save()

            return Response({
                'status': 'success',
                'message': '笔记数据同步成功',
                'result': result
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"同步笔记数据时出错: {str(e)}")
            return Response(
                {"error": f"同步笔记数据失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['post'])
    def batch_update_status(self, request):
        """批量更新笔记状态"""
        try:
            note_ids = request.data.get('note_ids', [])
            new_status = request.data.get('status')

            if not note_ids:
                return Response(
                    {"error": "未提供笔记ID列表"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            if not new_status or new_status not in [s[0] for s in Note.NOTE_STATUS_CHOICES]:
                return Response(
                    {"error": f"无效的状态值: {new_status}"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 批量更新笔记状态
            status_flags = _note_status_flags(new_status)
            updated_count = 0
            for note_id in note_ids:
                try:
                    note = Note.objects.get(id=note_id)
                    old_status = note.resolved_status
                    # NA-STACK-02：状态必须落到主 App 真正读取的字段；
                    # 清空历史 status，避免它压过 is_* 让状态永远停在旧值。
                    note.status = None
                    for field_name, field_value in status_flags.items():
                        setattr(note, field_name, field_value)
                    note.updated_at = timezone.now()
                    note.save()

                    # 同步到主应用（主 App 只认 is_public/is_archived/is_deleted，
                    # 不能把 status 写回共享文档）
                    try:
                        note_data = {
                            "updated_at": timezone.now()
                        }
                        note_data.update(status_flags)
                        content_service.update_note_in_main_app(note.id, note_data)
                    except Exception as e:
                        logger.error(f"同步笔记状态到主应用时出错: {str(e)}")

                    logger.info(f"管理员 {request.user} 将笔记 {note.title} 的状态从 {old_status} 更新为 {new_status}")
                    updated_count += 1
                except Note.DoesNotExist:
                    logger.warning(f"笔记不存在: {note_id}")
                except Exception as e:
                    logger.error(f"更新笔记状态时出错: {str(e)}")

            status_display = dict(Note.NOTE_STATUS_CHOICES).get(new_status, new_status)
            return Response({
                "status": "success",
                "message": f"成功将 {updated_count} 个笔记状态更新为 {status_display}",
                "updated_count": updated_count
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"批量更新笔记状态时出错: {str(e)}")
            return Response(
                {"error": f"批量更新笔记状态失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['post'])
    def batch_delete(self, request):
        """批量删除笔记"""
        try:
            note_ids = request.data.get('note_ids', [])
            if not note_ids:
                return Response(
                    {"error": "未提供笔记ID列表"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 批量删除笔记
            deleted_count = 0
            for note_id in note_ids:
                try:
                    note = Note.objects.get(id=note_id)
                    title = note.title

                    # 同步到主应用
                    try:
                        content_service.delete_note_in_main_app(note_id)
                    except Exception as e:
                        logger.error(f"在主应用中删除笔记时出错: {str(e)}")

                    # 删除本地笔记
                    note.delete()

                    logger.info(f"管理员 {request.user} 批量删除了笔记: {title}")
                    deleted_count += 1
                except Note.DoesNotExist:
                    logger.warning(f"笔记不存在: {note_id}")
                except Exception as e:
                    logger.error(f"删除笔记时出错: {str(e)}")

            return Response({
                "status": "success",
                "message": f"成功删除 {deleted_count} 个笔记",
                "deleted_count": deleted_count
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"批量删除笔记时出错: {str(e)}")
            return Response(
                {"error": f"批量删除笔记失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['post'])
    def export(self, request):
        """导出笔记数据"""
        try:
            # 获取筛选参数
            filters = request.data.get('filters', {})
            note_ids = request.data.get('note_ids', [])

            # 构建查询集
            queryset = self.get_queryset()

            # 如果提供了笔记ID列表，则只导出这些笔记
            if note_ids:
                queryset = queryset.filter(id__in=note_ids)

            # 应用筛选条件
            if 'keyword' in filters and filters['keyword']:
                keyword = filters['keyword']
                queryset = queryset.filter(
                    Q(title__icontains=keyword) |
                    Q(content__icontains=keyword)
                )

            if 'status' in filters and filters['status'] != 'all':
                queryset = _filter_notes_by_status(queryset, filters['status'])

            if 'note_type' in filters and filters['note_type'] != 'all':
                queryset = queryset.filter(note_type=filters['note_type'])

            if 'start_date' in filters and filters['start_date']:
                queryset = queryset.filter(created_at__gte=filters['start_date'])

            if 'end_date' in filters and filters['end_date']:
                queryset = queryset.filter(created_at__lte=filters['end_date'])

            # 获取笔记数据
            notes_data = []
            for note in queryset:
                notes_data.append({
                    'id': str(note.id),
                    'title': note.title,
                    'note_type': note.note_type,
                    'note_type_display': NOTE_TYPE_DISPLAY.get(note.note_type, note.note_type),
                    'status': note.resolved_status,
                    'status_display': NOTE_STATUS_DISPLAY.get(note.resolved_status, note.resolved_status),
                    'user_id': note.resolved_user_id,
                    'username': note.resolved_username,
                    'category': str(note.category.id) if note.category else '',
                    'category_name': note.category.name if note.category else '',
                    'tags_count': len(note.tags) if note.tags else 0,
                    'is_public': note.is_public,
                    'view_count': note.view_count,
                    'like_count': note.like_count,
                    'comment_count': note.comment_count,
                    'created_at': note.created_at.strftime('%Y-%m-%d %H:%M:%S') if note.created_at else '',
                    'updated_at': note.updated_at.strftime('%Y-%m-%d %H:%M:%S') if note.updated_at else ''
                })

            return Response({
                "status": "success",
                "message": f"成功导出 {len(notes_data)} 个笔记数据",
                "data": notes_data
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"导出笔记数据时出错: {str(e)}")
            return Response(
                {"error": f"导出笔记数据失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

class CommentViewSet(viewsets.ModelViewSet):
    """评论视图集"""
    queryset = []
    permission_classes = [IsAuthenticated]
    filter_backends = [MongoFilterBackend, MongoSearchFilter, filters.OrderingFilter]
    search_fields = ['content', 'username']
    ordering_fields = ['created_at', 'like_count']
    ordering = ['-created_at']

    def get_serializer_class(self):
        """根据操作类型选择序列化器"""
        if self.action == 'list':
            return CommentListSerializer
        return CommentSerializer

    def get_queryset(self):
        """自定义查询集"""
        queryset = Comment.objects.all()

        # 按笔记筛选
        note_id = self.request.query_params.get('note_id')
        if note_id:
            queryset = queryset.filter(note=note_id)

        # 按用户筛选
        user_id = self.request.query_params.get('user_id')
        if user_id:
            queryset = queryset.filter(user_id=user_id)

        # 按删除状态筛选
        is_deleted = self.request.query_params.get('is_deleted')
        if is_deleted is not None:
            is_deleted_bool = is_deleted.lower() == 'true'
            queryset = queryset.filter(is_deleted=is_deleted_bool)

        # 按创建时间范围筛选
        start_date = self.request.query_params.get('start_date')
        end_date = self.request.query_params.get('end_date')
        if start_date:
            queryset = queryset.filter(created_at__gte=start_date)
        if end_date:
            queryset = queryset.filter(created_at__lte=end_date)

        return queryset

    def perform_create(self, serializer):
        """创建评论时的操作"""
        comment = serializer.save()
        logger.info(f"管理员 {self.request.user} 创建了评论: {comment.id}")

    def perform_update(self, serializer):
        """更新评论时的操作"""
        comment = serializer.save()
        logger.info(f"管理员 {self.request.user} 更新了评论: {comment.id}")

        # 同步到主应用
        try:
            comment_data = serializer.data
            comment_data['updated_at'] = timezone.now()
            content_service.update_comment_in_main_app(comment.id, comment_data)
        except Exception as e:
            logger.error(f"同步评论数据到主应用时出错: {str(e)}")

    def perform_destroy(self, instance):
        """删除评论时的操作"""
        comment_id = instance.id
        logger.info(f"管理员 {self.request.user} 删除了评论: {comment_id}")

        # 同步到主应用
        try:
            content_service.delete_comment_in_main_app(comment_id)
        except Exception as e:
            logger.error(f"在主应用中删除评论时出错: {str(e)}")

        instance.delete()

    @action(detail=False, methods=['post'])
    def batch_delete(self, request):
        """批量删除评论"""
        try:
            comment_ids = request.data.get('comment_ids', [])
            if not comment_ids:
                return Response(
                    {"error": "未提供评论ID列表"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 批量删除评论
            deleted_count = 0
            for comment_id in comment_ids:
                try:
                    comment = Comment.objects.get(id=comment_id)

                    # 同步到主应用
                    try:
                        content_service.delete_comment_in_main_app(comment_id)
                    except Exception as e:
                        logger.error(f"在主应用中删除评论时出错: {str(e)}")

                    # 删除本地评论
                    comment.delete()

                    logger.info(f"管理员 {request.user} 批量删除了评论: {comment_id}")
                    deleted_count += 1
                except Comment.DoesNotExist:
                    logger.warning(f"评论不存在: {comment_id}")
                except Exception as e:
                    logger.error(f"删除评论时出错: {str(e)}")

            return Response({
                "status": "success",
                "message": f"成功删除 {deleted_count} 个评论",
                "deleted_count": deleted_count
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"批量删除评论时出错: {str(e)}")
            return Response(
                {"error": f"批量删除评论失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['post'])
    def sync(self, request):
        """同步评论数据"""
        try:
            incremental = request.data.get('incremental', True)
            last_sync_time = None

            if incremental:
                # 获取上次同步时间
                from sync.models import SyncConfig
                try:
                    config = SyncConfig.objects.get(key='last_sync_time_comments')
                    last_sync_time = config.value
                except SyncConfig.DoesNotExist:
                    pass

            result = content_service.sync_comments(incremental, last_sync_time)

            # 更新同步时间
            from sync.models import SyncConfig

            try:
                config = SyncConfig.objects.get(key='last_sync_time_comments')
                config.value = timezone.now().isoformat()
                config.save()
            except SyncConfig.DoesNotExist:
                SyncConfig(
                    key='last_sync_time_comments',
                    value=timezone.now().isoformat(),
                    description='评论数据的最后同步时间'
                ).save()

            return Response({
                'status': 'success',
                'message': '评论数据同步成功',
                'result': result
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"同步评论数据时出错: {str(e)}")
            return Response(
                {"error": f"同步评论数据失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

class AttachmentViewSet(viewsets.ModelViewSet):
    """附件视图集"""
    queryset = []
    permission_classes = [IsAuthenticated]
    filter_backends = [MongoFilterBackend, MongoSearchFilter, filters.OrderingFilter]
    search_fields = ['filename', 'mime_type']
    ordering_fields = ['created_at', 'file_size']
    ordering = ['-created_at']

    def get_serializer_class(self):
        """根据操作类型选择序列化器"""
        if self.action == 'list':
            return AttachmentListSerializer
        return AttachmentSerializer

    def get_queryset(self):
        """自定义查询集"""
        queryset = Attachment.objects.all()

        # 按笔记筛选
        note_id = self.request.query_params.get('note_id')
        if note_id:
            queryset = queryset.filter(note=note_id)

        # 按用户筛选
        user_id = self.request.query_params.get('user_id')
        if user_id:
            queryset = queryset.filter(user_id=user_id)

        # 按文件类型筛选
        file_type = self.request.query_params.get('file_type')
        if file_type:
            queryset = queryset.filter(file_type=file_type)

        # 按创建时间范围筛选
        start_date = self.request.query_params.get('start_date')
        end_date = self.request.query_params.get('end_date')
        if start_date:
            queryset = queryset.filter(created_at__gte=start_date)
        if end_date:
            queryset = queryset.filter(created_at__lte=end_date)

        # 按文件大小范围筛选
        min_size = self.request.query_params.get('min_size')
        max_size = self.request.query_params.get('max_size')
        if min_size:
            queryset = queryset.filter(file_size__gte=int(min_size))
        if max_size:
            queryset = queryset.filter(file_size__lte=int(max_size))

        return queryset

    def perform_create(self, serializer):
        """创建附件时的操作"""
        attachment = serializer.save()
        logger.info(f"管理员 {self.request.user} 创建了附件: {attachment.filename}")

    def perform_update(self, serializer):
        """更新附件时的操作"""
        attachment = serializer.save()
        logger.info(f"管理员 {self.request.user} 更新了附件: {attachment.filename}")

        # 同步到主应用
        try:
            attachment_data = serializer.data
            content_service.update_attachment_in_main_app(attachment.id, attachment_data)
        except Exception as e:
            logger.error(f"同步附件数据到主应用时出错: {str(e)}")

    def perform_destroy(self, instance):
        """删除附件时的操作"""
        filename = instance.filename
        logger.info(f"管理员 {self.request.user} 删除了附件: {filename}")

        # 同步到主应用
        try:
            content_service.delete_attachment_in_main_app(instance.id)
        except Exception as e:
            logger.error(f"在主应用中删除附件时出错: {str(e)}")

        instance.delete()

    @action(detail=False, methods=['post'])
    def batch_delete(self, request):
        """批量删除附件"""
        try:
            attachment_ids = request.data.get('attachment_ids', [])
            if not attachment_ids:
                return Response(
                    {"error": "未提供附件ID列表"},
                    status=status.HTTP_400_BAD_REQUEST
                )

            # 批量删除附件
            deleted_count = 0
            for attachment_id in attachment_ids:
                try:
                    attachment = Attachment.objects.get(id=attachment_id)
                    filename = attachment.filename

                    # 同步到主应用
                    try:
                        content_service.delete_attachment_in_main_app(attachment_id)
                    except Exception as e:
                        logger.error(f"在主应用中删除附件时出错: {str(e)}")

                    # 删除本地附件
                    attachment.delete()

                    logger.info(f"管理员 {request.user} 批量删除了附件: {filename}")
                    deleted_count += 1
                except Attachment.DoesNotExist:
                    logger.warning(f"附件不存在: {attachment_id}")
                except Exception as e:
                    logger.error(f"删除附件时出错: {str(e)}")

            return Response({
                "status": "success",
                "message": f"成功删除 {deleted_count} 个附件",
                "deleted_count": deleted_count
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"批量删除附件时出错: {str(e)}")
            return Response(
                {"error": f"批量删除附件失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=False, methods=['post'])
    def sync(self, request):
        """同步附件数据"""
        try:
            incremental = request.data.get('incremental', True)
            last_sync_time = None

            if incremental:
                # 获取上次同步时间
                from sync.models import SyncConfig
                try:
                    config = SyncConfig.objects.get(key='last_sync_time_attachments')
                    last_sync_time = config.value
                except SyncConfig.DoesNotExist:
                    pass

            result = content_service.sync_attachments(incremental, last_sync_time)

            # 更新同步时间
            from sync.models import SyncConfig

            try:
                config = SyncConfig.objects.get(key='last_sync_time_attachments')
                config.value = timezone.now().isoformat()
                config.save()
            except SyncConfig.DoesNotExist:
                SyncConfig(
                    key='last_sync_time_attachments',
                    value=timezone.now().isoformat(),
                    description='附件数据的最后同步时间'
                ).save()

            return Response({
                'status': 'success',
                'message': '附件数据同步成功',
                'result': result
            })
        except ValidationError:
            # 数据不合法应由 DRF 返回 400；若在这里被 except Exception
            # 吞掉并转成 500，就会把客户端错误伪装成服务端故障。
            raise
        except Exception as e:
            logger.error(f"同步附件数据时出错: {str(e)}")
            return Response(
                {"error": f"同步附件数据失败: {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
