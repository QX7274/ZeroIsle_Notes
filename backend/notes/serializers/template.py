"""
笔记模板序列化器

字段口径：
- 输出：``category`` 为 ``{id,name}`` 或 null，``tags`` 为 ``{id,name,color}`` 列表；
- 输入：分类/标签分别用 ``category_id`` / ``tag_ids``（UUID），由视图解析为
  当前用户的 Category / Tag 文档。历史字段 ``category``/``tags`` 不再参与写入，
  避免把 mongoengine 文档序列化成 "name (id)" 字符串。
"""

from rest_framework import serializers

from notes.mongodb_models import NoteTemplate


class NoteTemplateSerializer(serializers.Serializer):
    """笔记模板序列化器（读写共用；写路径由视图校验归属）。"""

    id = serializers.UUIDField(read_only=True)
    title = serializers.CharField(max_length=255, required=True)
    content = serializers.CharField(required=True)
    description = serializers.CharField(required=False, allow_blank=True, default='')
    template_type = serializers.ChoiceField(
        choices=['note', 'daily', 'weekly', 'monthly', 'project', 'custom'],
        required=False,
        default='note',
    )
    category = serializers.SerializerMethodField()
    category_id = serializers.UUIDField(write_only=True, required=False, allow_null=True)
    tags = serializers.SerializerMethodField()
    tag_ids = serializers.ListField(
        child=serializers.UUIDField(), write_only=True, required=False
    )
    thumbnail_url = serializers.SerializerMethodField()
    created_by = serializers.SerializerMethodField()
    created_by_username = serializers.SerializerMethodField()
    created_at = serializers.DateTimeField(read_only=True)
    updated_at = serializers.DateTimeField(read_only=True)
    is_public = serializers.BooleanField(required=False, default=False)
    use_count = serializers.IntegerField(read_only=True)

    def get_category(self, obj):
        try:
            category = getattr(obj, 'category', None)
        except Exception:
            # 分类被删除后 ReferenceField 会抛 DoesNotExist；模板仍应可列出。
            return None
        if not category:
            return None
        return {'id': str(category.id), 'name': category.name}

    def get_tags(self, obj):
        result = []
        try:
            tags = list(getattr(obj, 'tags', None) or [])
        except Exception:
            return result
        for tag in tags:
            result.append(
                {
                    'id': str(tag.id),
                    'name': tag.name,
                    'color': getattr(tag, 'color', None),
                }
            )
        return result

    def get_thumbnail_url(self, obj):
        if not getattr(obj, 'thumbnail', None):
            return None
        try:
            return obj.thumbnail.url
        except Exception:
            # 文件缺失/存储未配置时不能因为缩略图让整个列表 500。
            return None

    def get_created_by(self, obj):
        try:
            created_by = getattr(obj, 'created_by', None)
        except Exception:
            return None
        return str(created_by.id) if created_by else None

    def get_created_by_username(self, obj):
        try:
            created_by = getattr(obj, 'created_by', None)
        except Exception:
            return None
        return getattr(created_by, 'username', None) if created_by else None
