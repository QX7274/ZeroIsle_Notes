"""
MongoDB Realm笔记视图
使用MongoDB Realm服务替代SQLite服务
"""

from django.http import Http404
from rest_framework import viewsets, permissions, response, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.pagination import PageNumberPagination
from rest_framework.decorators import action
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from datetime import timezone as dt_timezone
from email.utils import parsedate_to_datetime
# 导入模型
from notes.mongodb_models import Note, Category, Tag
import uuid
from django.utils import timezone
from notes.serializers import NoteSerializer, NoteListSerializer, NoteDetailSerializer
from common.permissions import IsOwnerOrReadOnly
from common.mongo_user import get_mongo_user
from common.error_codes import RESOURCE_CONFLICT
from common.note_encryption import (
    ENCRYPTED_NOTE_CLEARED_FIELDS,
    ENCRYPTED_NOTE_TITLE,
    NOTE_ENCRYPTION_VERSION,
)
# 如果需要mongodb_service，请确保正确导入
# from mongodb_service import mongodb_service
import uuid
import logging
from mongoengine.queryset.visitor import Q

logger = logging.getLogger(__name__)


def _parse_conditional_timestamp(request):
    """解析 If-Match / If-Unmodified-Since。

    客户端用 ``If-Match: "<updated_at ISO>"`` 做乐观并发控制。ETag 允许弱校验前缀
    与引号；同时兼容 HTTP-date（If-Unmodified-Since 的标准形式）。无版本头返回 None，
    保持旧客户端的 last-write-wins 行为。
    """
    raw = request.headers.get('If-Match')
    if raw is None:
        raw = request.headers.get('If-Unmodified-Since')
    if not raw:
        return None

    value = str(raw).strip()
    if value.startswith('W/'):
        value = value[2:].strip()
    if len(value) >= 2 and value[0] == '"' and value[-1] == '"':
        value = value[1:-1].strip()
    if not value or value == '*':
        return None

    parsed = parse_datetime(value)
    if parsed is None:
        try:
            parsed = parsedate_to_datetime(value)
        except (TypeError, ValueError):
            return None
    if parsed is None:
        return None

    if timezone.is_naive(parsed):
        parsed = parsed.replace(tzinfo=dt_timezone.utc)
    return parsed.astimezone(dt_timezone.utc)


def _timestamp_millis(value):
    """统一到 UTC 毫秒精度：MongoDB 只存毫秒，客户端序列化值可能带微秒。"""
    if value is None:
        return None
    if timezone.is_naive(value):
        value = value.replace(tzinfo=dt_timezone.utc)
    value = value.astimezone(dt_timezone.utc)
    return value.replace(microsecond=(value.microsecond // 1000) * 1000)


def _iso_utc(value):
    if value is None:
        return None
    if timezone.is_naive(value):
        value = value.replace(tzinfo=dt_timezone.utc)
    return value.astimezone(dt_timezone.utc).isoformat()


class RealmNoteViewSet(viewsets.ViewSet):
    """
    MongoDB Realm笔记视图集
    提供笔记的CRUD操作
    """
    serializer_class = NoteSerializer
    permission_classes = [permissions.IsAuthenticated, IsOwnerOrReadOnly]

    def _get_mongo_user(self, request):
        """
        从请求中获取对应的 MongoDB 用户对象。

        实现已提取到 common.mongo_user.get_mongo_user（行为与提取前逐字一致：
        优先 request.mongo_user，其次按 username 查，查不到/异常返回 None）。
        保留本方法是为了不改变既有调用点与子类覆写点。
        """
        return get_mongo_user(request)

    def get_queryset(self):
        """获取当前用户可访问的笔记查询集"""
        mongo_user = self._get_mongo_user(self.request)
        if not mongo_user:
            # 对于未认证或找不到用户的，只返回公开笔记
            return Note.objects(is_public=True, is_deleted=False)

        # 用户自己的笔记 或 其他用户的公开笔记
        return Note.objects(
            Q(user=mongo_user, is_deleted=False) |
            Q(is_public=True, is_deleted=False)
        )

    def get_object(self):
        """获取单个对象并自动检查权限"""
        pk = self.kwargs.get('pk')
        if not pk:
            raise Http404("需要提供笔记ID")

        try:
            if isinstance(pk, str):
                pk = uuid.UUID(pk)
        except ValueError:
            raise Http404("无效的笔记ID格式")

        # 使用 get_queryset 来确保基础的可见性
        queryset = self.get_queryset()
        try:
            obj = queryset.get(id=pk)
        except Note.DoesNotExist:
            raise Http404("笔记不存在或无权访问")

        # 关键：DRF 会自动调用此方法来检查对象级权限
        self.check_object_permissions(self.request, obj)
        return obj

    def _get_owned_note_including_deleted(self, pk):
        """按主键取当前用户自己的笔记（含回收站内已软删除的）。

        默认 ``get_queryset`` 会过滤 ``is_deleted=False``，因此恢复/彻底删除
        不能复用它；这里显式校验 owner，避免借回收站端点读写他人笔记。
        """
        mongo_user = self._get_mongo_user(self.request)
        if not mongo_user:
            raise Http404("用户未认证或未找到")

        try:
            note_uuid = uuid.UUID(str(pk))
        except (ValueError, TypeError):
            raise Http404("无效的笔记ID格式")

        note = Note.objects(id=note_uuid, user=mongo_user).first()
        if note is None:
            raise Http404("笔记不存在或无权访问")
        return note

    def list(self, request):
        """获取笔记列表"""
        # 获取查询参数
        category_id = request.query_params.get('category')
        is_favorite = request.query_params.get('is_favorite')
        is_public = request.query_params.get('is_public')
        search = request.query_params.get('search')
        tag_id = request.query_params.get('tag')

        # 构建查询
        queryset = self.get_queryset()

        if category_id:
            queryset = queryset.filter(category=category_id)

        if is_favorite:
            is_favorite = is_favorite.lower() == 'true'
            queryset = queryset.filter(is_favorite=is_favorite)

        if is_public:
            is_public = is_public.lower() == 'true'
            queryset = queryset.filter(is_public=is_public)

        if search:
            queryset = queryset.filter(
                Q(title__icontains=search) |
                Q(content__icontains=search)
            )

        if tag_id:
            queryset = queryset.filter(tags=tag_id)

        # 排序
        ordering = request.query_params.get('ordering', '-updated_at')
        queryset = queryset.order_by(ordering)

        # 使用 DRF 分页
        paginator = PageNumberPagination()
        # 允许通过查询参数覆盖 page_size（默认 settings.PAGE_SIZE）
        page_size = request.query_params.get('page_size')
        if page_size:
            try:
                paginator.page_size = int(page_size)
            except Exception:
                pass
        page_qs = paginator.paginate_queryset(queryset, request)

        serializer = NoteListSerializer(page_qs, many=True, context={'request': request})
        return paginator.get_paginated_response(serializer.data)

    def retrieve(self, request, pk=None):
        """获取单个笔记详情"""
        try:
            note = self.get_object()
            mongo_user = self._get_mongo_user(request)

            # 更新查看次数和最后查看时间
            if mongo_user and note.user.id != mongo_user.id:
                # 只有其他用户查看公开笔记时才增加浏览次数
                note.view_count += 1
                note.save(update_fields=['view_count'])

            if mongo_user and note.user.id == mongo_user.id:
                # 只有所有者查看时才更新最后查看时间
                note.last_viewed_at = timezone.now()
                note.save(update_fields=['last_viewed_at'])

            serializer = NoteDetailSerializer(note, context={'request': request})
            return response.Response(serializer.data)
        except Http404 as e:
            return response.Response({"detail": str(e)}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            logger.error(f"获取笔记详情失败: {str(e)}", exc_info=True)
            return response.Response(
                {"detail": "获取笔记详情时发生内部错误"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    def create(self, request):
        """创建笔记"""
        mongo_user = self._get_mongo_user(request)
        if not mongo_user:
            return response.Response({"detail": "用户未认证或未找到"}, status=status.HTTP_401_UNAUTHORIZED)

        serializer = NoteSerializer(data=request.data, context={'request': request})
        if not serializer.is_valid():
            logger.warning(f"笔记创建失败, 验证错误: {serializer.errors}")
            return response.Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        try:
            validated_data = serializer.validated_data
            category = None

            # 兼容两种入参结构：category_id（旧）或 category.id（当前序列化器source）
            category_id = validated_data.get('category_id')
            if not category_id:
                category_obj = validated_data.get('category')
                if isinstance(category_obj, dict):
                    category_id = category_obj.get('id')

            if category_id:
                try:
                    category = Category.objects.get(id=category_id, user=mongo_user)
                except Category.DoesNotExist:
                    return response.Response({"detail": "分类不存在"}, status=status.HTTP_400_BAD_REQUEST)

            tags = []
            # 兼容两种入参结构：tag_ids（旧）或 tags（当前序列化器）
            tag_ids = validated_data.get('tag_ids', []) or validated_data.get('tags', [])
            for tag_id in tag_ids:
                try:
                    tags.append(Tag.objects.get(id=tag_id, user=mongo_user))
                except Tag.DoesNotExist:
                    logger.warning(f"创建笔记时指定的标签不存在: {tag_id}")
                    pass  # 忽略不存在的标签

            note = Note(
                id=validated_data.get('id') or uuid.uuid4(),
                user=mongo_user,
                title=validated_data['title'],
                content=validated_data['content'],
                search_text=validated_data.get('search_text') or '',
                note_type=validated_data.get('note_type') or 'text',
                realm_id=validated_data.get('realm_id') or None,
                category=category,
                tags=tags,
                is_favorite=validated_data.get('is_favorite', False),
                is_archived=validated_data.get('is_archived', False),
                is_pinned=validated_data.get('is_pinned', False),
                attachments=validated_data.get('attachments') or [],
                # 结构化内容：原样落库，客户端拉取时恢复分页/画布/PDF 批注与阅读位置。
                pages=validated_data.get('pages'),
                stroke_data=validated_data.get('strokeData'),
                viewport=validated_data.get('viewport'),
                canvas_style=validated_data.get('canvasStyle'),
                note_style=validated_data.get('noteStyle'),
                page_style=validated_data.get('pageStyle'),
                pdf_annotations=validated_data.get('pdfAnnotations'),
                pdf_bookmarks=validated_data.get('pdfBookmarks'),
                pdf_current_page=validated_data.get('pdfCurrentPage'),
                pdf_total_pages=validated_data.get('pdfTotalPages'),
                pdf_scale=validated_data.get('pdfScale'),
                current_page=validated_data.get('currentPage'),
                total_pages=validated_data.get('totalPages'),
                file_name=validated_data.get('file_name'),
                file_type=validated_data.get('file_type'),
                original_file_name=validated_data.get('original_file_name'),
                viewer_type=validated_data.get('viewer_type'),
                original_type=validated_data.get('original_type'),
                is_public=validated_data.get('is_public', False),
                is_encrypted=validated_data.get('is_encrypted', False),
                encrypted_payload=validated_data.get('encrypted_payload') or {},
                encryption_version=(
                    NOTE_ENCRYPTION_VERSION
                    if validated_data.get('is_encrypted')
                    else 0
                ),
                realm_sync_status='pending'
            )
            # NA-EXT-06：加密笔记落库前强制清空所有明文字段，标题用占位。
            # 序列化器已拒绝非占位明文，这里再做一次纵深防御。
            if note.is_encrypted:
                for attr, value in ENCRYPTED_NOTE_CLEARED_FIELDS.items():
                    setattr(note, attr, value)
                note.title = ENCRYPTED_NOTE_TITLE
            note.save()
            logger.debug(f"笔记创建成功, ID: {note.id}")

            # 异步触发知识图谱构建已移至 signals.py 处理
            # try:
            #     build_graph_for_note_task.delay(str(note.id), str(mongo_user.id), True)
            # except Exception as e:
            #     logger.warning(f"提交构建知识图谱任务失败: {e}")


            response_serializer = NoteDetailSerializer(note, context={'request': request})
            return response.Response(response_serializer.data, status=status.HTTP_201_CREATED)

        except Exception as e:
            logger.error(f"创建笔记时发生内部错误: {str(e)}", exc_info=True)
            return response.Response({"detail": "创建笔记时发生内部错误"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    def update(self, request, pk=None):
        """更新笔记"""
        try:
            note = self.get_object()  # get_object 已经处理了权限和存在性检查
            mongo_user = self._get_mongo_user(request)

            # NA-EXT-06：加密笔记不能被一次「没带 is_encrypted」的旧客户端 PUT
            # 静默降级成明文；也不支持服务端直接解密（没有密钥）。
            if note.is_encrypted and request.data.get('is_encrypted') is not True:
                return response.Response(
                    {
                        'is_encrypted': (
                            '该笔记已加密；更新必须显式携带 is_encrypted=true 与信封。'
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # NA-SYNC-09：乐观并发控制。客户端带 If-Match 时，只有服务端版本仍是
            # 客户端上次看到的 updated_at 才允许写入；否则返回 409 + 服务端快照，
            # 由客户端先保留服务端副本再决定是否覆盖，避免两端同时编辑静默丢失。
            expected_updated_at = _parse_conditional_timestamp(request)
            if expected_updated_at is not None:
                current_updated_at = _timestamp_millis(note.updated_at)
                if (
                    current_updated_at is not None
                    and current_updated_at != _timestamp_millis(expected_updated_at)
                ):
                    return response.Response(
                        {
                            'code': RESOURCE_CONFLICT,
                            'detail': '笔记已在其他设备更新',
                            'server_updated_at': _iso_utc(note.updated_at),
                            'server_note': NoteDetailSerializer(
                                note, context={'request': request}
                            ).data,
                        },
                        status=status.HTTP_409_CONFLICT,
                    )

            serializer = NoteSerializer(data=request.data, context={'request': request})
            if not serializer.is_valid():
                logger.warning(f"笔记更新失败, 验证错误: {serializer.errors}")
                return response.Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

            validated_data = serializer.validated_data
            category = note.category
            # NA-ORG-07：区分「显式传 null（取消分类）」与「没传（保持原分类）」。
            category_provided = (
                'category_id' in request.data or 'category' in request.data
            )

            category_id = validated_data.get('category_id')
            if not category_id:
                category_obj = validated_data.get('category')
                if isinstance(category_obj, dict):
                    category_id = category_obj.get('id')

            if category_provided:
                category = None
                if category_id:
                    try:
                        category = Category.objects.get(id=category_id, user=mongo_user)
                    except Category.DoesNotExist:
                        return response.Response({"detail": "分类不存在"}, status=status.HTTP_400_BAD_REQUEST)

            # 只有请求里显式带了标签字段才替换，避免「更新正文」把服务端标签清空。
            # 客户端上行 payload 目前只包含标题/正文/收藏，不带 tags；旧实现会把
            # note.tags 直接覆盖成 []，导致用户编辑一次笔记就丢光标签。
            tags_provided = 'tags' in request.data or 'tag_ids' in request.data
            tags = list(note.tags or [])
            if tags_provided:
                tag_ids = validated_data.get('tag_ids', []) or validated_data.get('tags', [])
                tags = []
                for tag_id in tag_ids:
                    try:
                        tags.append(Tag.objects.get(id=tag_id, user=mongo_user))
                    except Tag.DoesNotExist:
                        logger.warning(f"更新笔记时指定的标签不存在: {tag_id}")
                        pass

            # 更新字段
            note.title = validated_data['title']
            note.content = validated_data['content']
            # NA-SEARCH-12：只有显式携带时才覆盖，旧客户端不会清空既有索引文本。
            if 'search_text' in validated_data:
                note.search_text = validated_data.get('search_text') or ''
            note.note_type = validated_data.get('note_type', note.note_type)
            note.category = category
            note.tags = tags
            note.is_favorite = validated_data.get('is_favorite', note.is_favorite)
            note.is_archived = validated_data.get('is_archived', note.is_archived)
            note.is_pinned = validated_data.get('is_pinned', note.is_pinned)
            if 'attachments' in validated_data:
                note.attachments = validated_data.get('attachments') or []
            # 结构化内容：只有请求显式携带时才覆盖，避免「只改标题」清空分页/画布/PDF
            # 批注或阅读位置。键名是客户端契约（camelCase），模型列名由 db_field 对齐。
            structured_fields = {
                'pages': 'pages',
                'strokeData': 'stroke_data',
                'viewport': 'viewport',
                'canvasStyle': 'canvas_style',
                'noteStyle': 'note_style',
                'pageStyle': 'page_style',
                'pdfAnnotations': 'pdf_annotations',
                'pdfBookmarks': 'pdf_bookmarks',
                'pdfCurrentPage': 'pdf_current_page',
                'pdfTotalPages': 'pdf_total_pages',
                'pdfScale': 'pdf_scale',
                'currentPage': 'current_page',
                'totalPages': 'total_pages',
                'file_name': 'file_name',
                'file_type': 'file_type',
                'original_file_name': 'original_file_name',
                'viewer_type': 'viewer_type',
                'original_type': 'original_type',
            }
            for payload_key, model_attr in structured_fields.items():
                if payload_key in validated_data:
                    setattr(note, model_attr, validated_data.get(payload_key))
            note.is_public = validated_data.get('is_public', note.is_public)
            if validated_data.get('is_encrypted') is True:
                note.is_encrypted = True
                note.encrypted_payload = (
                    validated_data.get('encrypted_payload')
                    or note.encrypted_payload
                    or {}
                )
                note.encryption_version = NOTE_ENCRYPTION_VERSION
                # 纵深防御：无论请求里夹带什么明文，落库前统一清空。
                for attr, value in ENCRYPTED_NOTE_CLEARED_FIELDS.items():
                    setattr(note, attr, value)
                note.title = ENCRYPTED_NOTE_TITLE
            else:
                note.is_encrypted = False
                note.encrypted_payload = {}
                note.encryption_version = 0
            # 历史明文密钥字段永不写入。
            note.encryption_key = None
            note.updated_at = timezone.now()
            note.realm_sync_status = 'pending'
            note.save()
            logger.debug(f"笔记更新成功, ID: {note.id}")

            # 异步触发知识图谱构建已移至 signals.py 处理
            # try:
            #     build_graph_for_note_task.delay(str(note.id), str(mongo_user.id), True)
            # except Exception as e:
            #     logger.warning(f"提交构建知识图谱任务失败: {e}")


            response_serializer = NoteDetailSerializer(note, context={'request': request})
            return response.Response(response_serializer.data)

        except Http404 as e:
            return response.Response({"detail": str(e)}, status=status.HTTP_404_NOT_FOUND)
        except PermissionDenied as e:
            return response.Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except Exception as e:
            logger.error(f"更新笔记时发生内部错误: {str(e)}", exc_info=True)
            return response.Response({"detail": "更新笔记时发生内部错误"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    def destroy(self, request, pk=None):
        """删除笔记（软删除）"""
        try:
            note = self.get_object()  # get_object 已经处理了权限和存在性检查
            note.is_deleted = True
            note.deleted_at = timezone.now()
            note.realm_sync_status = 'pending'
            note.save()
            logger.debug(f"笔记软删除成功, ID: {note.id}")
            return response.Response(status=status.HTTP_204_NO_CONTENT)
        except Http404 as e:
            return response.Response({"detail": str(e)}, status=status.HTTP_404_NOT_FOUND)
        except PermissionDenied as e:
            return response.Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except Exception as e:
            logger.error(f"删除笔记时发生内部错误: {str(e)}", exc_info=True)
            return response.Response({"detail": "删除笔记时发生内部错误"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=False, methods=['get'], url_path='trash')
    def trash(self, request):
        """回收站列表：当前用户已软删除的笔记（按删除时间倒序）。

        客户端 ``GET /notes/notes/trash/``。默认 ``list``/``get_queryset`` 会排除
        软删除记录，因此这里单独查询；分页口径与列表接口一致。
        """
        mongo_user = self._get_mongo_user(request)
        if not mongo_user:
            return response.Response(
                {"detail": "用户未认证或未找到"},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        queryset = Note.objects(user=mongo_user, is_deleted=True).order_by(
            '-deleted_at', '-updated_at'
        )
        paginator = PageNumberPagination()
        page_size = request.query_params.get('page_size')
        if page_size:
            try:
                paginator.page_size = int(page_size)
            except (TypeError, ValueError):
                pass
        page_qs = paginator.paginate_queryset(queryset, request)
        serializer = NoteDetailSerializer(page_qs, many=True, context={'request': request})
        return paginator.get_paginated_response(serializer.data)

    @action(detail=True, methods=['post'])
    def restore(self, request, pk=None):
        """从回收站恢复笔记（幂等：未删除时直接返回当前内容）。"""
        try:
            note = self._get_owned_note_including_deleted(pk)
        except Http404 as e:
            return response.Response({"detail": str(e)}, status=status.HTTP_404_NOT_FOUND)

        try:
            if note.is_deleted:
                note.is_deleted = False
                note.deleted_at = None
                note.realm_sync_status = 'pending'
                note.updated_at = timezone.now()
                note.save()
                logger.debug(f"笔记已从回收站恢复, ID: {note.id}")
            serializer = NoteDetailSerializer(note, context={'request': request})
            return response.Response(serializer.data)
        except Exception as e:
            logger.error(f"恢复笔记时发生内部错误: {str(e)}", exc_info=True)
            return response.Response(
                {"detail": "恢复笔记时发生内部错误"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    @action(detail=True, methods=['delete'], url_path='permanent')
    def permanent(self, request, pk=None):
        """彻底删除回收站中的笔记，不可恢复。

        只允许删除已进入回收站的记录；活跃笔记必须先走 ``DELETE`` 软删除，
        避免误调用把正常笔记直接抹掉。
        """
        try:
            note = self._get_owned_note_including_deleted(pk)
        except Http404 as e:
            return response.Response({"detail": str(e)}, status=status.HTTP_404_NOT_FOUND)

        if not note.is_deleted:
            return response.Response(
                {"detail": "只能彻底删除回收站中的笔记"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            note.delete()
            logger.debug(f"笔记已彻底删除, ID: {pk}")
            return response.Response(status=status.HTTP_204_NO_CONTENT)
        except Exception as e:
            logger.error(f"彻底删除笔记时发生内部错误: {str(e)}", exc_info=True)
            return response.Response(
                {"detail": "彻底删除笔记时发生内部错误"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    @action(detail=True, methods=['post'])
    def favorite(self, request, pk=None):
        """收藏 / 取消收藏笔记。

        客户端 src/config/api.js NOTES.FAVORITE 指向 POST
        /api/v1/notes/notes/{id}/favorite/。body 可含 ``{"favorite": true/false}``
        显式设置；缺省时切换当前收藏状态。返回统一格式
        ``{code: 0, data: {id, is_favorite}}``。
        """
        try:
            note = self.get_object()  # 已处理存在性 + 对象级权限（写操作仅所有者）
        except Http404 as e:
            return response.Response({"detail": str(e)}, status=status.HTTP_404_NOT_FOUND)
        except PermissionDenied as e:
            return response.Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)

        raw_value = request.data.get('favorite', None) if hasattr(request.data, 'get') else None
        if raw_value is None:
            # 缺省：切换
            note.is_favorite = not note.is_favorite
        elif isinstance(raw_value, str):
            note.is_favorite = raw_value.strip().lower() in ('1', 'true', 'yes', 'on')
        else:
            note.is_favorite = bool(raw_value)

        note.updated_at = timezone.now()
        note.realm_sync_status = 'pending'
        note.save()
        logger.debug(f"笔记收藏状态更新成功, ID: {note.id}, is_favorite: {note.is_favorite}")

        return response.Response({
            'code': 0,
            'message': 'success',
            'data': {'id': str(note.id), 'is_favorite': note.is_favorite},
        })

    @action(detail=False, methods=['get'])
    def statistics(self, request):
        """获取笔记统计信息"""
        mongo_user = self._get_mongo_user(request)
        if not mongo_user:
            return response.Response({"detail": "用户未认证或未找到"}, status=status.HTTP_401_UNAUTHORIZED)

        try:
            user_notes = Note.objects(user=mongo_user)
            total_notes = user_notes.filter(is_deleted=False).count()
            favorite_notes = user_notes.filter(is_favorite=True, is_deleted=False).count()
            public_notes = user_notes.filter(is_public=True, is_deleted=False).count()
            deleted_notes = user_notes.filter(is_deleted=True).count()

            # 分类统计
            category_stats = []
            for category in Category.objects(user=mongo_user, is_deleted=False):
                count = user_notes.filter(category=category, is_deleted=False).count()
                if count > 0:
                    category_stats.append({'id': str(category.id), 'name': category.name, 'count': count})

            # 标签统计
            tag_stats = []
            for tag in Tag.objects(user=mongo_user):
                count = user_notes.filter(tags=tag, is_deleted=False).count()
                if count > 0:
                    tag_stats.append({'id': str(tag.id), 'name': tag.name, 'count': count})

            logger.debug(f"获取笔记统计信息成功, 用户: {mongo_user.username}, 总笔记数: {total_notes}")
            return response.Response({
                'total_notes': total_notes,
                'favorite_notes': favorite_notes,
                'public_notes': public_notes,
                'deleted_notes': deleted_notes,
                'categories': category_stats,
                'tags': tag_stats
            })
        except Exception as e:
            logger.error(f"获取笔记统计信息失败: {str(e)}", exc_info=True)
            return response.Response(
                {"detail": "获取笔记统计信息时发生内部错误"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
