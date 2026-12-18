"""
笔记备份视图

口径（与 NoteBackup 模型对齐）：
- 备份 = 某条笔记某一时刻 title/content 的快照，可选携带原始 JSON 文件；
- 所有查询/写入都用 get_mongo_user 解析出的 MongoUser（request.user 是 Django User，
  直接写进 ReferenceField 会抛 InvalidDocument）；
- 写操作一律校验笔记归属，越权返回 404/403，不静默成功。
"""

import json
import os
import uuid
from datetime import datetime

from django.utils import timezone
from mongoengine.errors import ValidationError as MongoValidationError
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from common.mongo_user import get_mongo_user, mongo_user_required_response
from common.permissions import IsOwnerOrReadOnly
from notes.mongodb_models import Note, NoteBackup
from notes.serializers import NoteBackupSerializer


class NoteBackupViewSet(viewsets.ViewSet):
    """
    笔记备份视图集
    """
    serializer_class = NoteBackupSerializer
    permission_classes = [IsOwnerOrReadOnly]

    # ---- 内部工具 -------------------------------------------------------

    def _resolve_user_or_response(self, request):
        user = get_mongo_user(request)
        if user is None:
            return None, mongo_user_required_response()
        return user, None

    def _get_owned_note(self, user, note_id):
        """返回 (note, error_response)；note 必须属于当前用户。"""
        if not note_id:
            return None, Response({'error': '缺少note参数'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            note = Note.objects.get(id=note_id, user=user)
        except (Note.DoesNotExist, MongoValidationError):
            return None, Response({'detail': '笔记不存在或您没有权限'}, status=status.HTTP_404_NOT_FOUND)
        return note, None

    @staticmethod
    def _snapshot_backup(user, note, backup_type='manual', description=''):
        backup = NoteBackup(
            id=uuid.uuid4(),
            user=user,
            note=note,
            title=note.title,
            content=note.content,
            file_name=f'note_{note.id}_{datetime.now().strftime("%Y%m%d_%H%M%S")}.json',
            backup_type=backup_type,
            description=description,
            created_at=timezone.now(),
            updated_at=timezone.now(),
        )
        backup.save()
        return backup

    # ---- 标准 CRUD ------------------------------------------------------

    def list(self, request):
        """获取备份列表（可按 note_id 过滤）"""
        user, error = self._resolve_user_or_response(request)
        if error:
            return error

        note_id = request.query_params.get('note_id')
        try:
            if note_id:
                note, error = self._get_owned_note(user, note_id)
                if error:
                    return error
                backups = NoteBackup.objects.filter(note=note, is_deleted=False)
            else:
                backups = NoteBackup.objects.filter(user=user, is_deleted=False)
            data = NoteBackupSerializer(backups, many=True).data
        except MongoValidationError:
            return Response({'detail': '无效的笔记 ID'}, status=status.HTTP_400_BAD_REQUEST)
        return Response(data)

    def retrieve(self, request, pk=None):
        """获取单个备份详情"""
        user, error = self._resolve_user_or_response(request)
        if error:
            return error
        try:
            backup = NoteBackup.objects.get(id=pk, user=user, is_deleted=False)
        except (NoteBackup.DoesNotExist, MongoValidationError):
            return Response({'detail': '备份不存在或已删除'}, status=status.HTTP_404_NOT_FOUND)
        return Response(NoteBackupSerializer(backup).data)

    def create(self, request):
        """为一条笔记创建快照备份（可选附带备份文件）"""
        user, error = self._resolve_user_or_response(request)
        if error:
            return error

        note, error = self._get_owned_note(user, request.data.get('note'))
        if error:
            return error

        serializer = NoteBackupSerializer(data=request.data, context={'request': request})
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        backup_type = request.data.get('backup_type', 'manual')
        if backup_type not in ('manual', 'auto'):
            return Response({'detail': '无效的备份类型'}, status=status.HTTP_400_BAD_REQUEST)

        backup = self._snapshot_backup(
            user, note, backup_type=backup_type,
            description=request.data.get('description', ''),
        )

        backup_file = request.FILES.get('backup_file')
        if backup_file:
            backup.backup_file.put(backup_file, content_type=backup_file.content_type)
            backup.file_name = getattr(backup_file, 'name', backup.file_name)
            backup.file_size = getattr(backup_file, 'size', 0)
            backup.save()

        return Response(NoteBackupSerializer(backup).data, status=status.HTTP_201_CREATED)

    def destroy(self, request, pk=None):
        """软删除备份"""
        user, error = self._resolve_user_or_response(request)
        if error:
            return error
        try:
            backup = NoteBackup.objects.get(id=pk, user=user, is_deleted=False)
        except (NoteBackup.DoesNotExist, MongoValidationError):
            return Response({'detail': '备份不存在或已删除'}, status=status.HTTP_404_NOT_FOUND)

        backup.is_deleted = True
        backup.deleted_at = timezone.now()
        backup.updated_at = timezone.now()
        backup.save()
        return Response(status=status.HTTP_204_NO_CONTENT)

    # ---- 自定义动作 ------------------------------------------------------

    @action(detail=True, methods=['post'])
    def restore(self, request, pk=None):
        """恢复备份：先把当前内容存成一份新备份，再覆盖笔记。"""
        user, error = self._resolve_user_or_response(request)
        if error:
            return error
        try:
            backup = NoteBackup.objects.get(id=pk, user=user, is_deleted=False)
        except (NoteBackup.DoesNotExist, MongoValidationError):
            return Response({'detail': '备份不存在或已删除'}, status=status.HTTP_404_NOT_FOUND)

        note = backup.note
        if note is None or note.user != user:
            return Response({'detail': '备份对应的笔记不存在或您没有权限'},
                            status=status.HTTP_404_NOT_FOUND)

        new_backup = self._snapshot_backup(user, note, backup_type='auto',
                                           description='恢复前自动备份')

        note.title = backup.title if backup.title is not None else note.title
        note.content = backup.content if backup.content is not None else note.content
        note.updated_at = timezone.now()
        note.save()

        return Response({
            'message': '备份恢复成功',
            'new_backup_id': str(new_backup.id),
        })

    @action(detail=False, methods=['post'])
    def export(self, request):
        """把某条笔记的全部备份导出为 JSON 文件。"""
        user, error = self._resolve_user_or_response(request)
        if error:
            return error

        note, error = self._get_owned_note(user, request.data.get('note'))
        if error:
            return error

        backups = NoteBackup.objects.filter(note=note, is_deleted=False)
        export_dir = os.path.join('media', 'backups', str(note.id))
        os.makedirs(export_dir, exist_ok=True)

        exported_files = []
        for backup in backups:
            filename = f'{backup.created_at.strftime("%Y%m%d_%H%M%S")}_{backup.id}.json'
            filepath = os.path.join(export_dir, filename)

            export_data = {
                'id': str(backup.id),
                'title': backup.title,
                'content': backup.content,
                'backup_type': backup.backup_type,
                'description': backup.description,
                'created_at': backup.created_at.isoformat(),
            }
            with open(filepath, 'w', encoding='utf-8') as f:
                json.dump(export_data, f, ensure_ascii=False, indent=2)

            exported_files.append(filepath)

        return Response({
            'message': '备份导出成功',
            'export_dir': export_dir,
            'exported_files': exported_files,
        })

    @action(detail=False, methods=['post'])
    def import_backup(self, request):
        """从 JSON 文件导入备份，并用其内容覆盖目标笔记。"""
        user, error = self._resolve_user_or_response(request)
        if error:
            return error

        file = request.FILES.get('file')
        if not file:
            return Response({'error': '缺少必要参数'}, status=status.HTTP_400_BAD_REQUEST)

        note, error = self._get_owned_note(user, request.data.get('note'))
        if error:
            return error

        try:
            raw = file.read()
            backup_data = json.loads(raw.decode('utf-8'))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return Response({'error': '无效的备份文件格式'}, status=status.HTTP_400_BAD_REQUEST)
        file.seek(0)

        title = backup_data.get('title', note.title)
        content = backup_data.get('content', note.content)

        backup = NoteBackup(
            id=uuid.uuid4(),
            user=user,
            note=note,
            title=title,
            content=content,
            file_name=getattr(file, 'name', f'import_{note.id}.json'),
            file_size=getattr(file, 'size', 0),
            backup_type='manual',
            description=backup_data.get('description', '导入的备份'),
            created_at=timezone.now(),
            updated_at=timezone.now(),
        )
        backup.backup_file.put(file, content_type=getattr(file, 'content_type', 'application/json'))
        backup.save()

        note.title = title
        note.content = content
        note.updated_at = timezone.now()
        note.save()

        return Response({
            'message': '备份导入成功',
            'backup_id': str(backup.id),
        })

    @action(detail=False, methods=['post'])
    def auto_backup(self, request):
        """为指定笔记创建自动备份快照。"""
        user, error = self._resolve_user_or_response(request)
        if error:
            return error

        note, error = self._get_owned_note(user, request.data.get('note'))
        if error:
            return error

        backup = self._snapshot_backup(user, note, backup_type='auto',
                                       description='自动备份')
        return Response({
            'message': '自动备份成功',
            'backup_id': str(backup.id),
        })
