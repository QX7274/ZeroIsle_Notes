"""
笔记序列化器
"""

from rest_framework import serializers
from django.utils import timezone
import uuid
from notes.mongodb_models import Note, Category, Tag
from users.serializers import UserSerializer
from common.note_encryption import (
    ENCRYPTED_NOTE_TITLE,
    EnvelopeValidationError,
    NOTE_ENCRYPTION_VERSION,
    validate_encrypted_note_plaintext,
    validate_envelope,
)


class _NullableStringField(serializers.Field):
    """只读 JSON 文本字段：缺失时返回 None。

    DRF 的 CharField 会把 None 序列化成字符串 ``"None"``，客户端 notePull 会把它
    当成真实内容写进本地库；这里显式保留缺失语义。空串同样视为未同步过，避免
    旧服务端的空默认值覆盖客户端已有内容。
    """

    def to_representation(self, value):
        if value is None or value == '':
            return None
        return str(value)

    def to_internal_value(self, data):  # pragma: no cover - 只读字段
        raise NotImplementedError


class _NullableIntegerField(serializers.Field):
    """只读整数字段：缺失/非法值返回 None，不把 0 当成“未同步”。"""

    def to_representation(self, value):
        if value is None:
            return None
        try:
            return int(value)
        except (TypeError, ValueError):
            return None

    def to_internal_value(self, data):  # pragma: no cover - 只读字段
        raise NotImplementedError


class _NullableFloatField(serializers.Field):
    """只读浮点字段：缺失/非法值返回 None。"""

    def to_representation(self, value):
        if value is None:
            return None
        try:
            return float(value)
        except (TypeError, ValueError):
            return None

    def to_internal_value(self, data):  # pragma: no cover - 只读字段
        raise NotImplementedError


class NoteSerializer(serializers.Serializer):
    """笔记基础序列化器"""
    # 允许客户端指定 id（笔记上行同步用）：客户端用确定性 UUID 作为服务端主键，
    # 便于后续导入/版本/分享按同一 id 访问；未传时视图层回退 uuid4。
    id = serializers.UUIDField(required=False)
    # 客户端本地 Realm 的 _id，用于服务端溯源与去重。
    realm_id = serializers.CharField(max_length=100, required=False, allow_blank=True)
    # 客户端历史字段叫 type；服务端模型统一为 note_type。
    type = serializers.CharField(source='note_type', required=False, allow_blank=True)
    title = serializers.CharField(max_length=255, required=True)
    content = serializers.CharField(required=True, allow_blank=True)
    # NA-SEARCH-12：客户端聚合的可搜索文本（分页文本/PDF 批注/附件名）。
    # 可选：未携带时保留服务端既有值，避免旧客户端更新正文时清空索引文本。
    search_text = serializers.CharField(required=False, allow_blank=True)
    category = serializers.UUIDField(source='category.id', required=False, allow_null=True)
    category_id = serializers.UUIDField(required=False, allow_null=True)
    tags = serializers.ListField(child=serializers.UUIDField(), required=False)
    is_favorite = serializers.BooleanField(default=False)
    is_archived = serializers.BooleanField(default=False, required=False)
    is_pinned = serializers.BooleanField(default=False, required=False)
    attachments = serializers.ListField(child=serializers.DictField(), required=False)
    # 结构化内容：客户端以 JSON 字符串上行（NA-FILE-08 / 分页 / 画布跨设备同步）。
    # 可选且允许为空：旧客户端不携带时保留服务端既有值。
    pages = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    strokeData = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    viewport = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    canvasStyle = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    noteStyle = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    pageStyle = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    pdfAnnotations = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    pdfBookmarks = serializers.CharField(required=False, allow_blank=True, allow_null=True)
    pdfCurrentPage = serializers.IntegerField(required=False, allow_null=True)
    pdfTotalPages = serializers.IntegerField(required=False, allow_null=True)
    pdfScale = serializers.FloatField(required=False, allow_null=True)
    currentPage = serializers.IntegerField(required=False, allow_null=True)
    totalPages = serializers.IntegerField(required=False, allow_null=True)
    # 文件型笔记展示元数据；文件本体仍走 attachments。
    file_name = serializers.CharField(
        max_length=255, required=False, allow_blank=True, allow_null=True
    )
    file_type = serializers.CharField(
        max_length=64, required=False, allow_blank=True, allow_null=True
    )
    original_file_name = serializers.CharField(
        max_length=255, required=False, allow_blank=True, allow_null=True
    )
    viewer_type = serializers.CharField(
        max_length=32, required=False, allow_blank=True, allow_null=True
    )
    original_type = serializers.CharField(
        max_length=32, required=False, allow_blank=True, allow_null=True
    )
    is_public = serializers.BooleanField(default=False)
    is_encrypted = serializers.BooleanField(required=False)
    # NA-EXT-06：客户端加密只上行信封；服务端不持密钥、不解析明文。
    encrypted_payload = serializers.DictField(required=False)
    encryption_version = serializers.IntegerField(required=False)
    view_count = serializers.IntegerField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    updated_at = serializers.DateTimeField(read_only=True)

    def validate(self, attrs):
        """NA-EXT-06：只接受合法信封；拒绝明文冒充加密笔记或上传密钥。

        - `encryption_key` 永远拒绝（历史遗留的明文密钥字段）；
        - `is_encrypted=true` 时必须带结构合法、note_id 匹配的信封；
        - 加密笔记的 title/content/search_text/结构化字段只能是占位/空值；
        - 非加密笔记不得携带信封或 encryption_version。
        """
        if self.initial_data.get('encryption_key'):
            raise serializers.ValidationError({
                'encryption_key': '服务端不接受上传密钥。'
            })

        if attrs.get('is_encrypted'):
            note_id = attrs.get('id') or self.initial_data.get('id')
            if not note_id:
                raise serializers.ValidationError({
                    'id': '加密笔记必须由客户端提供确定性 UUID。'
                })
            envelope = attrs.get('encrypted_payload')
            try:
                validate_envelope(envelope, note_id)
                validate_encrypted_note_plaintext(attrs)
            except EnvelopeValidationError as error:
                raise serializers.ValidationError({'encrypted_payload': str(error)})
            if attrs.get('encryption_version') != NOTE_ENCRYPTION_VERSION:
                raise serializers.ValidationError({
                    'encryption_version': f'加密信封版本必须为 {NOTE_ENCRYPTION_VERSION}。'
                })
            if attrs.get('is_public'):
                raise serializers.ValidationError({
                    'is_public': '加密笔记不允许公开分享。'
                })
            return attrs

        if attrs.get('encrypted_payload'):
            raise serializers.ValidationError({
                'encrypted_payload': '未标记加密的笔记不能携带加密信封。'
            })
        if attrs.get('encryption_version') not in (None, 0):
            raise serializers.ValidationError({
                'encryption_version': '未标记加密的笔记不能携带加密版本。'
            })
        return attrs


def _note_tag_names(obj):
    """返回笔记的标签**名称**列表。

    背景（RISK-BE-005）：此前 tags 声明为 `ListField(child=CharField())`，DRF 会对 mongoengine 的
    `Tag` 文档调用 `str()`，而 `Tag.__str__` 是 `"name (id)"` —— 于是接口返回
    `"工作 (a0b07759-1d69-433f-b774-fe5cf720a3ad)"` 这种把 id 混进名称的字符串。
    客户端 `src/services/api/notesApi.js` 对该字段做 `tags.map(String)` 后直接落库，
    结果是 app 里显示的标签带着一串 UUID。
    这里显式只取名称；引用悬空（被删除的标签）时跳过，不让序列化整体 500。
    """
    result = []
    for tag in (getattr(obj, 'tags', None) or []):
        name = getattr(tag, 'name', None)
        if name:
            result.append(str(name))
        else:
            # mongoengine 在引用无法反解时会抛错；这里已拿到对象，取不到 name 属异常数据，忽略即可
            continue
    return result


class NoteListSerializer(serializers.Serializer):
    """笔记列表序列化器"""
    id = serializers.UUIDField(read_only=True)
    title = serializers.CharField(max_length=255)
    type = serializers.CharField(source='note_type', read_only=True, allow_null=True)
    category = serializers.UUIDField(source='category.id', allow_null=True)
    category_name = serializers.CharField(source='category.name', read_only=True, allow_null=True)
    # 只返回标签名称（不再泄漏 id，见 _note_tag_names 的说明）
    tags = serializers.SerializerMethodField()
    word_count = serializers.IntegerField(read_only=True)
    is_favorite = serializers.BooleanField(default=False)
    is_archived = serializers.BooleanField(read_only=True, default=False)
    is_pinned = serializers.BooleanField(read_only=True, default=False)
    is_public = serializers.BooleanField(default=False)
    # NA-EXT-06：列表只回传加密标记与版本，不回传大信封；标题为占位。
    is_encrypted = serializers.BooleanField(default=False)
    encryption_version = serializers.IntegerField(read_only=True)
    view_count = serializers.IntegerField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    updated_at = serializers.DateTimeField(read_only=True)

    def get_tags(self, obj):
        return _note_tag_names(obj)

class NoteDetailSerializer(serializers.Serializer):
    """笔记详情序列化器"""
    id = serializers.UUIDField(read_only=True)
    title = serializers.CharField(max_length=255)
    content = serializers.CharField()
    type = serializers.CharField(source='note_type', read_only=True, allow_null=True)
    category = serializers.UUIDField(source='category.id', allow_null=True)
    category_name = serializers.CharField(source='category.name', read_only=True, allow_null=True)
    # 只返回标签名称（不再泄漏 id，见 _note_tag_names 的说明）
    tags = serializers.SerializerMethodField()
    user = UserSerializer(read_only=True)
    word_count = serializers.IntegerField(read_only=True)
    is_favorite = serializers.BooleanField(default=False)
    is_archived = serializers.BooleanField(read_only=True, default=False)
    is_pinned = serializers.BooleanField(read_only=True, default=False)
    attachments = serializers.ListField(child=serializers.DictField(), read_only=True)
    # 结构化内容回显（NA-FILE-08 / 分页 / 画布）。缺失返回 None，客户端据此
    # 保留本地内容，而不是用空串/0 覆盖。
    pages = _NullableStringField(read_only=True)
    strokeData = _NullableStringField(source='stroke_data', read_only=True)
    viewport = _NullableStringField(read_only=True)
    canvasStyle = _NullableStringField(source='canvas_style', read_only=True)
    noteStyle = _NullableStringField(source='note_style', read_only=True)
    pageStyle = _NullableStringField(source='page_style', read_only=True)
    pdfAnnotations = _NullableStringField(source='pdf_annotations', read_only=True)
    pdfBookmarks = _NullableStringField(source='pdf_bookmarks', read_only=True)
    pdfCurrentPage = _NullableIntegerField(source='pdf_current_page', read_only=True)
    pdfTotalPages = _NullableIntegerField(source='pdf_total_pages', read_only=True)
    pdfScale = _NullableFloatField(source='pdf_scale', read_only=True)
    currentPage = _NullableIntegerField(source='current_page', read_only=True)
    totalPages = _NullableIntegerField(source='total_pages', read_only=True)
    file_name = _NullableStringField(read_only=True)
    file_type = _NullableStringField(read_only=True)
    original_file_name = _NullableStringField(read_only=True)
    viewer_type = _NullableStringField(read_only=True)
    original_type = _NullableStringField(read_only=True)
    is_public = serializers.BooleanField(default=False)
    is_encrypted = serializers.BooleanField(default=False)
    # NA-EXT-06：加密笔记详情必须回传信封，客户端才能在本机解锁。
    encrypted_payload = serializers.DictField(read_only=True)
    encryption_version = serializers.IntegerField(read_only=True)
    view_count = serializers.IntegerField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    updated_at = serializers.DateTimeField(read_only=True)
    last_viewed_at = serializers.DateTimeField(read_only=True, allow_null=True)
    # 回收站（NA-HOME-07）：详情/恢复/已删除列表需要回显软删除状态与删除时间。
    is_deleted = serializers.BooleanField(read_only=True, default=False)
    deleted_at = serializers.DateTimeField(read_only=True, allow_null=True)

    def get_tags(self, obj):
        return _note_tag_names(obj)


class NoteCreateUpdateSerializer(serializers.Serializer):
    """笔记创建和更新序列化器"""
    type = serializers.CharField(source='note_type', required=False, allow_blank=True)
    title = serializers.CharField(max_length=255, required=True)
    content = serializers.CharField(required=True, allow_blank=True)
    # NA-SEARCH-12：客户端聚合的可搜索文本（分页文本/PDF 批注/附件名）。
    # 可选：未携带时保留服务端既有值，避免旧客户端更新正文时清空索引文本。
    search_text = serializers.CharField(required=False, allow_blank=True)
    category = serializers.UUIDField(required=False, allow_null=True)
    category_id = serializers.UUIDField(required=False, allow_null=True)
    tags = serializers.ListField(child=serializers.UUIDField(), required=False)
    is_favorite = serializers.BooleanField(default=False, required=False)
    is_archived = serializers.BooleanField(default=False, required=False)
    is_pinned = serializers.BooleanField(default=False, required=False)
    attachments = serializers.ListField(child=serializers.DictField(), required=False)
    is_public = serializers.BooleanField(default=False, required=False)
    is_encrypted = serializers.BooleanField(default=False, required=False)
    encrypted_payload = serializers.DictField(required=False)
    encryption_version = serializers.IntegerField(required=False)
    encryption_key = serializers.CharField(required=False, allow_null=True, allow_blank=True)

    def validate(self, attrs):
        """NA-EXT-06：与 NoteSerializer 相同的加密写入护栏。

        `encryption_key` 永远拒绝；`is_encrypted=true` 必须带合法信封与
        匹配的确定性 ID；明文字段只能是占位/空值。
        """
        if attrs.get('encryption_key'):
            raise serializers.ValidationError({
                'encryption_key': '服务端不接受上传密钥。'
            })
        if attrs.get('is_encrypted'):
            note_id = attrs.get('id') or self.initial_data.get('id')
            if not note_id:
                raise serializers.ValidationError({
                    'id': '加密笔记必须由客户端提供确定性 UUID。'
                })
            try:
                validate_envelope(attrs.get('encrypted_payload'), note_id)
                validate_encrypted_note_plaintext(attrs)
            except EnvelopeValidationError as error:
                raise serializers.ValidationError({'encrypted_payload': str(error)})
            if attrs.get('encryption_version') != NOTE_ENCRYPTION_VERSION:
                raise serializers.ValidationError({
                    'encryption_version': f'加密信封版本必须为 {NOTE_ENCRYPTION_VERSION}。'
                })
            if attrs.get('is_public'):
                raise serializers.ValidationError({
                    'is_public': '加密笔记不允许公开分享。'
                })
            return attrs
        if attrs.get('encrypted_payload'):
            raise serializers.ValidationError({
                'encrypted_payload': '未标记加密的笔记不能携带加密信封。'
            })
        return attrs

    def validate_category(self, value):
        """验证分类是否属于当前用户"""
        if value:
            try:
                category = Category.objects.get(id=value)
                if category.user.id != self.context['request'].user.id:
                    raise serializers.ValidationError("您不能使用其他用户的分类")
            except Category.DoesNotExist:
                raise serializers.ValidationError("分类不存在")
        return value

    def validate_tags(self, value):
        """验证标签是否属于当前用户"""
        user = self.context['request'].user
        valid_tags = []
        for tag_id in value:
            try:
                tag = Tag.objects.get(id=tag_id)
                if tag.user.id != user.id:
                    raise serializers.ValidationError(f"您不能使用其他用户的标签: {tag.name}")
                valid_tags.append(tag_id)
            except Tag.DoesNotExist:
                raise serializers.ValidationError(f"标签不存在: {tag_id}")
        return valid_tags

    def create(self, validated_data):
        tags_data = validated_data.pop('tags', [])
        category_id = validated_data.pop('category', None)
        explicit_category_id = validated_data.pop('category_id', None)
        if not category_id:
            category_id = explicit_category_id

        # 创建笔记
        note = Note(
            id=uuid.uuid4(),
            user=self.context['request'].user,
            **validated_data,
            created_at=timezone.now(),
            updated_at=timezone.now()
        )

        # 设置分类
        if category_id:
            try:
                category = Category.objects.get(id=category_id)
                note.category = category
            except Category.DoesNotExist:
                pass

        # 保存笔记
        note.save()

        # 设置标签
        if tags_data:
            tags = []
            for tag_id in tags_data:
                try:
                    tag = Tag.objects.get(id=tag_id)
                    tags.append(tag)
                except Tag.DoesNotExist:
                    continue
            note.tags = tags
            note.save()

        return note

    def update(self, instance, validated_data):
        tags_data = validated_data.pop('tags', None)
        category_id = validated_data.pop('category', None)
        explicit_category_id = validated_data.pop('category_id', None)
        if not category_id:
            category_id = explicit_category_id

        # 更新笔记字段
        for attr, value in validated_data.items():
            setattr(instance, attr, value)

        # 更新分类
        if category_id is not None:
            try:
                category = Category.objects.get(id=category_id)
                instance.category = category
            except Category.DoesNotExist:
                instance.category = None

        # 更新标签
        if tags_data is not None:
            tags = []
            for tag_id in tags_data:
                try:
                    tag = Tag.objects.get(id=tag_id)
                    tags.append(tag)
                except Tag.DoesNotExist:
                    continue
            instance.tags = tags

        # 更新时间并保存
        instance.updated_at = timezone.now()
        instance.save()
        return instance
