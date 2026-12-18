"""
笔记模型
"""

import uuid
from django.utils import timezone
from mongoengine import Document, StringField, DateTimeField, BooleanField, IntField, DictField
from mongoengine import UUIDField, ReferenceField, ListField, FloatField
from users.mongodb_models import User
from .category import Category
from .tag import Tag

class Note(Document):
    """
    笔记文档模型
    """
    id = UUIDField(primary_key=True, default=lambda: uuid.uuid4(), verbose_name='笔记ID')
    user = ReferenceField(User, required=True, verbose_name='用户')
    title = StringField(max_length=255, required=True, verbose_name='标题')
    content = StringField(required=True, verbose_name='内容')
    # 客户端聚合的可搜索文本（正文 + 分页文本元素 + PDF 批注 + 附件名）。
    # 服务端索引器在 content 之外追加该字段，使 PDF 批注/手写文本/附件名可被搜索。
    # 见 NA-SEARCH-12：PDF 文件正文与附件内容全文没有提取通道，不在此字段范围内。
    search_text = StringField(default='', verbose_name='可搜索文本')
    vector_clock = DictField(default=dict, verbose_name='向量时钟')
    category = ReferenceField(Category, verbose_name='分类')
    tags = ListField(ReferenceField(Tag), verbose_name='标签')
    is_favorite = BooleanField(default=False, verbose_name='是否收藏')
    is_archived = BooleanField(default=False, verbose_name='是否归档')
    is_pinned = BooleanField(default=False, verbose_name='是否置顶')
    # 笔记类型：text / markdown / card / paged_note / canvas / pdf / file。
    # 客户端历史上把该字段叫 type；服务端统一落 note_type，避免与 Python 内置名混淆。
    note_type = StringField(max_length=32, default='text', verbose_name='笔记类型')
    attachments = ListField(DictField(), default=list, verbose_name='附件元数据')

    # 结构化笔记内容（NA-FILE-08 / NA-PAGED / NA-CANVAS 跨设备同步）。
    # 客户端 Realm 以 JSON 字符串保存这些字段；服务端不解析其内部结构，只做原样
    # 持久化与回传。db_field 必须与客户端上行键一致：离线同步层（sync_service）
    # 用 pymongo 直接 $set 客户端键，若这里用默认 snake_case 列名会读写不到同一
    # 个字段，在线与离线两条链路就会分叉。
    pages = StringField(verbose_name='分页内容(JSON)')
    stroke_data = StringField(db_field='strokeData', verbose_name='画布笔迹(JSON)')
    viewport = StringField(verbose_name='画布视口(JSON)')
    canvas_style = StringField(db_field='canvasStyle', verbose_name='画布样式(JSON)')
    note_style = StringField(db_field='noteStyle', verbose_name='分页笔记样式(JSON)')
    page_style = StringField(db_field='pageStyle', verbose_name='分页页面样式(JSON)')
    pdf_annotations = StringField(db_field='pdfAnnotations', verbose_name='PDF批注(JSON)')
    pdf_bookmarks = StringField(db_field='pdfBookmarks', verbose_name='PDF书签(JSON)')
    # 阅读位置/缩放没有安全默认值：缺字段返回 None，避免用 0/1.0 覆盖客户端的本地进度。
    pdf_current_page = IntField(db_field='pdfCurrentPage', verbose_name='PDF当前页')
    pdf_total_pages = IntField(db_field='pdfTotalPages', verbose_name='PDF总页数')
    pdf_scale = FloatField(db_field='pdfScale', verbose_name='PDF缩放比例')
    current_page = IntField(db_field='currentPage', verbose_name='分页当前页')
    total_pages = IntField(db_field='totalPages', verbose_name='分页总页数')

    # 文件型笔记的展示元数据；文件本体在 attachments，上传后其他设备据此识别文件名/类型。
    file_name = StringField(max_length=255, verbose_name='文件名')
    file_type = StringField(max_length=64, verbose_name='文件类型')
    original_file_name = StringField(max_length=255, verbose_name='原始文件名')
    viewer_type = StringField(max_length=32, verbose_name='查看器类型')
    original_type = StringField(max_length=32, verbose_name='原始类型')

    is_encrypted = BooleanField(default=False, verbose_name='是否加密')
    # NA-EXT-06：客户端加密信封（只含密文/nonce/包裹 DEK，不含密钥）。
    # 历史 encryption_key 字段保留兼容，但写入路径已全部关闭。
    encrypted_payload = DictField(default=dict, verbose_name='加密信封')
    encryption_version = IntField(default=0, verbose_name='加密信封版本')
    encryption_key = StringField(max_length=255, verbose_name='加密密钥')
    is_public = BooleanField(default=False, verbose_name='是否公开')
    is_deleted = BooleanField(default=False, verbose_name='是否删除')
    deleted_at = DateTimeField(verbose_name='删除时间')
    view_count = IntField(default=0, verbose_name='查看次数')
    last_viewed_at = DateTimeField(verbose_name='最后查看时间')
    created_at = DateTimeField(default=timezone.now, verbose_name='创建时间')
    updated_at = DateTimeField(default=timezone.now, verbose_name='更新时间')

    # MongoDB Realm相关字段
    realm_id = StringField(max_length=100, sparse=True, verbose_name='Realm ID')
    realm_partition = StringField(max_length=100, sparse=True, verbose_name='Realm Partition')
    realm_sync_status = StringField(max_length=20, choices=('pending', 'synced', 'error'), default='pending', verbose_name='Realm同步状态')
    realm_last_sync_time = DateTimeField(verbose_name='最后同步时间')
    realm_error_message = StringField(verbose_name='同步错误信息')

    meta = {
        'collection': 'notes',
        'indexes': [
            {'fields': ['user']},
            {'fields': ['category']},
            {'fields': ['is_deleted']},
            {'fields': ['is_favorite']},
            {'fields': ['is_archived']},
            {'fields': ['note_type']},
            {'fields': ['is_public']},
            {'fields': ['created_at']},
            {'fields': ['updated_at']},
            {'fields': ['realm_id'], 'sparse': True},
            {'fields': ['realm_partition'], 'sparse': True},
            {'fields': ['realm_sync_status']}
        ],
        'ordering': ['-updated_at']
    }

    @property
    def word_count(self):
        """
        字数统计（计算属性，不落库）。

        口径：**非空白字符数**——统计 str.isspace() 为假的字符个数，
        空格 / 制表符 / 换行 / 全角空格（U+3000）均不计入；
        CJK 与 ASCII 一视同仁（按字符计，不按自然语言词数计）；空内容或纯空白为 0。

        对外的只读契约：NoteListSerializer.word_count / NoteDetailSerializer.word_count
        （backend/notes/serializers/note.py:32,48）与客户端
        src/screens/note/CardNoteScreen.js:193 都消费该字段。
        """
        content = self.content or ''
        return sum(1 for char in content if not char.isspace())

    def __str__(self):
        return f"{self.title} ({self.id})"
