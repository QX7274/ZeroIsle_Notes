"""
笔记备份序列化器
"""

from rest_framework import serializers
from notes.mongodb_models import NoteBackup


class NoteBackupSerializer(serializers.Serializer):
    """
    笔记备份序列化器

    备份是「某条笔记某一时刻的标题/正文快照」，可选携带原始 JSON 文件。
    字段与 NoteBackup 模型（note/title/content/file_name/backup_file）保持一致，
    不再要求客户端必须上传文件。
    """
    id = serializers.UUIDField(read_only=True)
    user = serializers.UUIDField(source='user.id', read_only=True)
    username = serializers.CharField(source='user.username', read_only=True)
    note = serializers.SerializerMethodField()
    note_title = serializers.SerializerMethodField()
    title = serializers.CharField(max_length=255, required=False, allow_blank=True)
    content = serializers.CharField(required=False, allow_blank=True)
    file_name = serializers.CharField(max_length=255, required=False, allow_blank=True)
    backup_file = serializers.FileField(required=False, allow_null=True)
    backup_type = serializers.ChoiceField(choices=['manual', 'auto'], default='manual')
    backup_type_display = serializers.SerializerMethodField()
    file_size = serializers.IntegerField(read_only=True)
    file_size_display = serializers.SerializerMethodField()
    notes_count = serializers.IntegerField(read_only=True)
    description = serializers.CharField(max_length=500, required=False, allow_blank=True)
    created_at = serializers.DateTimeField(read_only=True)
    updated_at = serializers.DateTimeField(read_only=True)
    is_deleted = serializers.BooleanField(default=False, read_only=True)

    def get_note(self, obj):
        return str(obj.note.id) if getattr(obj, 'note', None) else None

    def get_note_title(self, obj):
        return getattr(obj.note, 'title', None) if getattr(obj, 'note', None) else None

    def get_file_size_display(self, obj):
        """
        获取格式化的文件大小
        """
        if not obj.file_size:
            return '0 B'

        size = obj.file_size
        for unit in ['B', 'KB', 'MB', 'GB', 'TB']:
            if size < 1024.0:
                return f"{size:.2f} {unit}"
            size /= 1024.0
        return f"{size:.2f} PB"

    def get_backup_type_display(self, obj):
        """
        获取备份类型显示名称
        """
        type_map = {
            'manual': '手动备份',
            'auto': '自动备份'
        }
        return type_map.get(obj.backup_type, obj.backup_type)
