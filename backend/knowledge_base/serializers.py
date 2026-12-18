"""
知识库序列化器
"""

from rest_framework import serializers
from knowledge_base.mongodb_models import (
    KnowledgeBase, KnowledgeBaseSnapshot, 
    KnowledgeBaseImport, KnowledgeBaseQuery
)


def _read_field(obj, name, default=None):
    """兼容 dict 与 mongoengine Document 的字段读取。"""
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


class KnowledgeBaseSerializer(serializers.Serializer):
    """知识库序列化器"""
    id = serializers.UUIDField(read_only=True)
    name = serializers.CharField(max_length=255)
    description = serializers.CharField(required=False, allow_blank=True)
    type = serializers.ChoiceField(
        choices=['personal', 'project', 'team', 'public'],
        default='personal'
    )
    icon = serializers.CharField(required=False, allow_blank=True)
    cover_image = serializers.CharField(required=False, allow_blank=True)
    tags = serializers.ListField(
        child=serializers.CharField(max_length=100),
        required=False
    )
    is_public = serializers.BooleanField(default=False)
    is_archived = serializers.BooleanField(default=False, read_only=True)
    node_count = serializers.IntegerField(read_only=True)
    edge_count = serializers.IntegerField(read_only=True)
    note_count = serializers.IntegerField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    updated_at = serializers.DateTimeField(read_only=True)
    # 当前请求用户在知识库中的角色，供前端隐藏无权限的成员管理入口。
    # 旧客户端不受影响（新增只读字段）；视图通过 context['mongo_user'] 注入，
    # 不在序列化阶段重复解析 Django→Mongo 用户。
    my_role = serializers.SerializerMethodField()

    def get_my_role(self, obj):
        mongo_user = self.context.get('mongo_user')
        if mongo_user is None:
            return None
        owner = _read_field(obj, 'owner')
        if owner is not None and getattr(owner, 'id', None) == mongo_user.id:
            return 'owner'
        for member in _read_field(obj, 'members', []) or []:
            member_user = _read_field(member, 'user')
            if getattr(member_user, 'id', None) == mongo_user.id:
                return _read_field(member, 'role')
        return None


class KnowledgeBaseCreateSerializer(serializers.Serializer):
    """知识库创建序列化器"""
    name = serializers.CharField(max_length=255)
    description = serializers.CharField(required=False, allow_blank=True, default='')
    type = serializers.ChoiceField(
        choices=['personal', 'project', 'team', 'public'],
        default='personal'
    )
    icon = serializers.CharField(required=False, allow_blank=True, default='')
    cover_image = serializers.CharField(required=False, allow_blank=True, default='')
    tags = serializers.ListField(
        child=serializers.CharField(max_length=100),
        required=False,
        default=list
    )
    is_public = serializers.BooleanField(default=False)


class KnowledgeBaseSnapshotSerializer(serializers.Serializer):
    """知识库快照序列化器"""
    id = serializers.UUIDField(read_only=True)
    knowledge_base = serializers.UUIDField()
    name = serializers.CharField(max_length=255)
    description = serializers.CharField(required=False, allow_blank=True)
    node_count = serializers.IntegerField(read_only=True)
    edge_count = serializers.IntegerField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)


class KnowledgeBaseImportSerializer(serializers.Serializer):
    """知识库导入序列化器"""
    id = serializers.UUIDField(read_only=True)
    source_type = serializers.ChoiceField(
        choices=['file', 'url', 'api', 'other']
    )
    source_name = serializers.CharField(required=False, allow_blank=True)
    source_url = serializers.CharField(required=False, allow_blank=True)
    status = serializers.CharField(read_only=True)
    nodes_created = serializers.IntegerField(read_only=True)
    edges_created = serializers.IntegerField(read_only=True)
    error_message = serializers.CharField(read_only=True, required=False)
    started_at = serializers.DateTimeField(read_only=True)
    completed_at = serializers.DateTimeField(read_only=True, required=False)


class KnowledgeBaseQuerySerializer(serializers.Serializer):
    """知识库查询序列化器"""
    id = serializers.UUIDField(read_only=True)
    question = serializers.CharField()
    answer = serializers.CharField(read_only=True)
    rating = serializers.IntegerField(required=False, min_value=1, max_value=5)
    feedback = serializers.CharField(required=False, allow_blank=True)
    created_at = serializers.DateTimeField(read_only=True)


class SnippetSerializer(serializers.Serializer):
    text = serializers.CharField()
    source = serializers.DictField(required=False)


class KnowledgeBaseAskSerializer(serializers.Serializer):
    """知识库提问序列化器"""
    # 兼容字段：前端可能传 query，我们统一映射到 question
    question = serializers.CharField(max_length=500, required=False)
    query = serializers.CharField(max_length=500, required=False)
    context_limit = serializers.IntegerField(default=5, min_value=1, max_value=20)
    snippets = serializers.ListField(child=SnippetSerializer(), required=False)

    def validate(self, attrs):
        # 兼容 query -> question
        if not attrs.get('question') and attrs.get('query'):
            attrs['question'] = attrs['query']
        if not attrs.get('question'):
            raise serializers.ValidationError({'question': 'question or query is required'})
        return attrs


class KnowledgeBaseBuildSerializer(serializers.Serializer):
    """知识库构建序列化器"""
    note_ids = serializers.ListField(
        child=serializers.UUIDField(),
        required=False
    )
    extract_concepts = serializers.BooleanField(default=True)


class KnowledgeBaseImportMarkdownSerializer(serializers.Serializer):
    """Markdown导入序列化器"""
    content = serializers.CharField()
    source_name = serializers.CharField(required=False, default='Markdown导入')


class KnowledgeBaseMemberSerializer(serializers.Serializer):
    """知识库成员序列化器（读取成员列表 / 更新角色）"""
    user_id = serializers.CharField(source='user.id', required=False)
    username = serializers.CharField(source='user.username', read_only=True)
    email = serializers.CharField(source='user.email', read_only=True)
    role = serializers.ChoiceField(choices=['admin', 'editor', 'viewer'])
    joined_at = serializers.DateTimeField(read_only=True)

    def to_representation(self, instance):
        # For reading/listing members
        representation = super().to_representation(instance)
        user = instance.user
        representation['user'] = {
            'id': str(user.id),
            'username': user.username,
            'email': user.email
        }
        representation.pop('user_id') # Clean up
        return representation


class KnowledgeBaseMemberAddSerializer(serializers.Serializer):
    """添加知识库成员。

    客户端可用 user_id 或 username 指定目标用户：
    - user_id：Mongo User 主键（UUID 字符串）；
    - username：便于没有用户搜索入口的普通用户按用户名添加。
    """
    user_id = serializers.CharField(required=False, allow_blank=True)
    username = serializers.CharField(required=False, allow_blank=True)
    role = serializers.ChoiceField(
        choices=['admin', 'editor', 'viewer'],
        default='viewer',
    )

    def validate(self, attrs):
        if not attrs.get('user_id') and not attrs.get('username'):
            raise serializers.ValidationError('user_id 或 username 至少提供一个')
        return attrs

