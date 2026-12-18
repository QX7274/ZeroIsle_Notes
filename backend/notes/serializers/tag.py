"""标签序列化器"""

from rest_framework import serializers
from notes.mongodb_models import Tag


class TagReferenceField(serializers.UUIDField):
    """读写同名的外键字段：输入接受 UUID，输出把引用对象转成 id。

    DRF 的 `source='parent.id'` 在反序列化时会把 validated_data 变成
    `{'parent': {'id': UUID}}`，视图按 UUID 取值必然查不到；这里用自定义字段
    同时兼容读写，避免再出现「父标签/分类看起来传了、实际没保存」的静默失败。
    """

    def to_representation(self, value):
        if value is None:
            return None
        return str(getattr(value, 'id', value))


class TagSerializer(serializers.Serializer):
    """标签序列化器"""
    id = serializers.UUIDField(read_only=True)
    name = serializers.CharField(max_length=50, required=True)
    color = serializers.CharField(max_length=20, required=False, allow_null=True)
    category = TagReferenceField(required=False, allow_null=True)
    category_name = serializers.CharField(source='category.name', read_only=True, allow_null=True)
    # NA-ORG-11：多级标签；父标签只接受当前用户未删除的标签（校验在视图中）。
    parent = TagReferenceField(required=False, allow_null=True)
    parent_name = serializers.CharField(source='parent.name', read_only=True, allow_null=True)
    user = serializers.UUIDField(source='user.id', read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    updated_at = serializers.DateTimeField(read_only=True)