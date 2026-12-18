import uuid

from mongoengine import Document, StringField, DateTimeField, ReferenceField, ListField, BooleanField, IntField, DictField
from mongoengine import UUIDField
from django.utils import timezone
from users.models import UserProfile

class NoteCategory(Document):
    """笔记分类"""
    name = StringField(max_length=50, unique=True, required=True, verbose_name='分类名称')
    description = StringField(required=False, verbose_name='分类描述')
    created_at = DateTimeField(default=timezone.now, verbose_name='创建时间')
    updated_at = DateTimeField(default=timezone.now, verbose_name='更新时间')

    meta = {
        'collection': 'note_categories',
        'ordering': ['name'],
        'verbose_name': '笔记分类',
        'verbose_name_plural': '笔记分类'
    }

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        self.updated_at = timezone.now()
        return super(NoteCategory, self).save(*args, **kwargs)

class Tag(Document):
    """标签

    注意：本模型的 collection 是 **tags**，与主后端
    backend/notes/mongodb_models/tag.py:Tag 是同一个集合。
    因此主键口径与唯一性语义都必须与主后端保持一致：

    1. 主键：主后端统一为 UUIDField(primary_key=True)（binary 存储）。
       此处原先未声明 id，会落成 ObjectId，导致同一个集合里两种主键形态，
       管理端写入的标签在主后端按 UUID 反解会失败（RISK-BE-003 同类问题）。
    2. 唯一性：主后端的唯一索引是 **(user, name) 复合唯一**（不同用户可建同名标签）；
       此处原先是 name 全局 unique，会在第二个用户创建同名标签时撞唯一索引。
       管理后台是"看全量数据"的场景，不宜自行重建索引，故不在此处声明索引，
       统一以主后端为准（详见 docs/管理后台功能基线与演进规划.md）。
    """
    id = UUIDField(primary_key=True, default=lambda: uuid.uuid4())
    name = StringField(max_length=30, required=True, verbose_name='标签名称')
    created_at = DateTimeField(default=timezone.now, verbose_name='创建时间')

    meta = {
        'collection': 'tags',
        'ordering': ['name'],
        'verbose_name': '标签',
        'verbose_name_plural': '标签'
    }

    def __str__(self):
        return self.name

class ContentReport(Document):
    """内容举报"""
    REPORT_STATUS_CHOICES = (
        ('pending', '待处理'),
        ('processing', '处理中'),
        ('resolved', '已解决'),
        ('rejected', '已驳回'),
    )

    REPORT_TYPE_CHOICES = (
        ('spam', '垃圾信息'),
        ('inappropriate', '不当内容'),
        ('copyright', '版权问题'),
        ('other', '其他'),
    )

    content_id = StringField(max_length=50, required=True, verbose_name='内容ID')
    content_type = StringField(max_length=20, required=True, verbose_name='内容类型')
    reporter_id = StringField(max_length=50, required=True, verbose_name='举报者ID')
    reason = StringField(max_length=20, choices=REPORT_TYPE_CHOICES, required=True, verbose_name='举报原因')
    description = StringField(required=False, verbose_name='详细描述')
    status = StringField(max_length=20, choices=REPORT_STATUS_CHOICES, default='pending', verbose_name='处理状态')
    admin_comment = StringField(required=False, verbose_name='管理员备注')
    created_at = DateTimeField(default=timezone.now, verbose_name='举报时间')
    updated_at = DateTimeField(default=timezone.now, verbose_name='更新时间')

    meta = {
        'collection': 'content_reports',
        'ordering': ['-created_at'],
        'verbose_name': '内容举报',
        'verbose_name_plural': '内容举报'
    }

    def __str__(self):
        return f"{self.content_type}:{self.content_id} - {self.reason}"

    def save(self, *args, **kwargs):
        self.updated_at = timezone.now()
        return super(ContentReport, self).save(*args, **kwargs)

class Note(Document):
    """笔记模型

    注意：本模型的 collection 是 **notes**，与主后端
    backend/notes/mongodb_models/note.py:Note 是同一个集合。
    主后端的主键为 UUIDField(primary_key=True)（binary 存储）；
    此处原先未声明 id，会落成 ObjectId，导致同一集合出现两种主键形态。
    主键口径必须与主后端一致。

    NA-STACK-02 兼容层：
    主后端用 `user = ReferenceField(User)` 关联作者，用
    `is_public/is_archived/is_deleted` 表达状态，没有 `status/user_id/username`。
    管理后台的列表/筛选/展示仍按 `status/user_id/username` 工作，因此这里：
    - 补 `user` 引用与 `is_archived/is_deleted` 等主后端字段（只读）；
    - 保留 `status/user_id/username` 作为管理端写入/历史数据字段，
      读取时通过 `resolved_*` 从主后端字段推导，避免线上数据全部显示为空。
    """
    id = UUIDField(primary_key=True, default=lambda: uuid.uuid4())

    NOTE_TYPE_CHOICES = (
        ('text', '文本笔记'),
        ('canvas', '画布笔记'),
        ('pdf', 'PDF笔记'),
        ('word', 'Word笔记'),
        ('image', '图片笔记'),
        ('audio', '音频笔记'),
        ('video', '视频笔记'),
    )

    NOTE_STATUS_CHOICES = (
        ('draft', '草稿'),
        ('published', '已发布'),
        ('archived', '已归档'),
        ('deleted', '已删除'),
    )

    title = StringField(max_length=255, required=True, verbose_name='标题')
    content = StringField(required=False, verbose_name='内容')
    note_type = StringField(max_length=20, choices=NOTE_TYPE_CHOICES, default='text', verbose_name='笔记类型')
    # 主后端没有 status；默认 None，读取时由 resolved_status 从真实字段推导。
    status = StringField(max_length=20, choices=NOTE_STATUS_CHOICES, default=None, verbose_name='状态')

    # 主后端字段（同一个 notes 集合）：作者引用与软删除/归档状态。
    user = ReferenceField(UserProfile, required=False, verbose_name='用户')
    is_archived = BooleanField(default=False, verbose_name='是否归档')
    is_deleted = BooleanField(default=False, verbose_name='是否删除')

    # 管理端历史字段：主后端不写，读取时由 resolved_* 兜底。
    user_id = StringField(max_length=50, required=False, verbose_name='用户ID')
    username = StringField(max_length=150, required=False, verbose_name='用户名')

    category = ReferenceField(NoteCategory, required=False, verbose_name='分类')
    tags = ListField(ReferenceField(Tag), required=False, verbose_name='标签')

    is_public = BooleanField(default=False, verbose_name='是否公开')
    is_pinned = BooleanField(default=False, verbose_name='是否置顶')
    is_favorite = BooleanField(default=False, verbose_name='是否收藏')

    view_count = IntField(default=0, verbose_name='查看次数')
    # 主后端没有 like_count/comment_count；保留字段供管理端展示与历史数据。
    like_count = IntField(default=0, verbose_name='点赞次数')
    comment_count = IntField(default=0, verbose_name='评论次数')

    metadata = DictField(verbose_name='元数据')

    created_at = DateTimeField(default=timezone.now, verbose_name='创建时间')
    updated_at = DateTimeField(default=timezone.now, verbose_name='更新时间')

    meta = {
        'collection': 'notes',
        'ordering': ['-updated_at'],
        'indexes': [
            'user',
            'user_id',
            'note_type',
            'status',
            'is_public',
            'is_archived',
            'is_deleted',
            'created_at',
            'updated_at'
        ],
        'verbose_name': '笔记',
        'verbose_name_plural': '笔记'
    }

    def _resolved_user(self):
        """安全解引用作者。

        主 App 的笔记用 `user` DBRef；若作者已被删除，mongoengine 在
        访问 `.user` 时会抛 DoesNotExist，直接序列化会让整个列表 500。
        这里降级为 None，列表仍可展示其余笔记。
        """
        try:
            return getattr(self, 'user', None)
        except Exception:
            return None

    @property
    def resolved_user_id(self):
        """主后端笔记没有 user_id，作者从 user 引用推导。"""
        user = self._resolved_user()
        if user:
            return str(user.id)
        return self.user_id or None

    @property
    def resolved_username(self):
        if self.username:
            return self.username
        user = self._resolved_user()
        if user:
            return getattr(user, 'username', None)
        return None

    @property
    def resolved_status(self):
        """把主后端的 is_public/is_archived/is_deleted 映射为管理端状态。"""
        if self.status:
            return self.status
        if getattr(self, 'is_deleted', False):
            return 'deleted'
        if getattr(self, 'is_archived', False):
            return 'archived'
        if getattr(self, 'is_public', False):
            return 'published'
        return 'draft'

    def __str__(self):
        return self.title

    def save(self, *args, **kwargs):
        self.updated_at = timezone.now()
        return super(Note, self).save(*args, **kwargs)

class Comment(Document):
    """评论模型

    集合名修正：主 App 的评论写在 **note_comments**
    （backend/notes/mongodb_models/note_comment.py:NoteComment），
    而本模型原先写的是 'comments' —— 该集合主 App 从不写入，
    导致管理后台"评论管理"永远显示空数据。

    此处改为 note_comments 与主 App 对齐。
    注意：库中若已存在历史 'comments' 空集合，可安全忽略（不会被再读写）。
    """
    id = UUIDField(primary_key=True, default=lambda: uuid.uuid4())
    content = StringField(required=True, verbose_name='评论内容')
    note = ReferenceField(Note, required=True, verbose_name='笔记')
    user_id = StringField(max_length=50, required=True, verbose_name='用户ID')
    username = StringField(max_length=150, required=False, verbose_name='用户名')
    parent_comment = ReferenceField('self', required=False, verbose_name='父评论')
    is_deleted = BooleanField(default=False, verbose_name='是否删除')
    like_count = IntField(default=0, verbose_name='点赞次数')
    created_at = DateTimeField(default=timezone.now, verbose_name='创建时间')
    updated_at = DateTimeField(default=timezone.now, verbose_name='更新时间')

    meta = {
        # 与主 App 对齐：主 App 的评论集合名是 note_comments
        'collection': 'note_comments',
        'ordering': ['-created_at'],
        'indexes': [
            'note',
            'user_id',
            'parent_comment',
            'created_at'
        ],
        'verbose_name': '评论',
        'verbose_name_plural': '评论'
    }

    def __str__(self):
        return f"{self.username}: {self.content[:20]}..."

    def save(self, *args, **kwargs):
        self.updated_at = timezone.now()
        return super(Comment, self).save(*args, **kwargs)

class NoteVersion(Document):
    """笔记版本快照（只读视图）。

    为什么现在补这个模型：
    前端 NoteDetail 页面有"版本历史"功能（getNoteVersions），
    但它调用的 /notes/{id}/versions 在后端**根本不存在**，
    因此该功能一直是坏的（此前只能靠 noteService 的 mock 假数据兜底）。

    该集合由主后端 backend/notes/mongodb_models/note_version.py 写入，
    管理后台只读展示，因此这里只声明展示所需字段，并保持与主后端一致的主键口径
    （UUIDField 默认 binary=True，见阶段3 的共享集合对齐结论）。

    注意：字段名与主后端保持一致（version_number / created_at / description），
    不要按前端旧 mock 的命名（version / createdAt）另起一套。
    """
    id = UUIDField(primary_key=True, default=lambda: uuid.uuid4())
    note = ReferenceField(Note, required=False, verbose_name='关联笔记')
    user = ReferenceField(UserProfile, required=False, verbose_name='创建者')
    title = StringField(max_length=255, required=False, verbose_name='标题')
    content = StringField(required=False, verbose_name='内容')
    description = StringField(max_length=255, verbose_name='版本说明')
    version_number = IntField(required=False, verbose_name='版本号')
    is_current = BooleanField(default=False, verbose_name='是否为当前版本')
    is_auto_save = BooleanField(default=False, verbose_name='是否自动保存')
    restored_from = ReferenceField('self', required=False, verbose_name='恢复自哪个版本')
    is_deleted = BooleanField(default=False, verbose_name='是否删除')
    created_at = DateTimeField(default=timezone.now, verbose_name='创建时间')
    updated_at = DateTimeField(default=timezone.now, verbose_name='更新时间')

    meta = {
        'collection': 'note_versions',
        'ordering': ['-created_at'],
        'indexes': ['note', 'version_number', 'created_at'],
        'verbose_name': '笔记版本',
        'verbose_name_plural': '笔记版本',
    }

    def __str__(self):
        return f'{self.note_id} v{self.version_number}'


class Attachment(Document):
    """附件模型

    集合名修正：主 App 的附件写在 **note_attachments**
    （backend/notes/mongodb_models/note_attachment.py:NoteAttachment），
    而本模型原先写的是 'attachments' —— 主 App 从不写入该集合，
    导致管理后台"附件管理"永远显示空数据。

    此处改为 note_attachments 与主 App 对齐。
    """
    id = UUIDField(primary_key=True, default=lambda: uuid.uuid4())

    ATTACHMENT_TYPE_CHOICES = (
        ('image', '图片'),
        ('document', '文档'),
        ('audio', '音频'),
        ('video', '视频'),
        ('other', '其他'),
    )

    filename = StringField(max_length=255, required=True, verbose_name='文件名')
    file_path = StringField(required=True, verbose_name='文件路径')
    file_type = StringField(max_length=20, choices=ATTACHMENT_TYPE_CHOICES, default='other', verbose_name='文件类型')
    file_size = IntField(required=False, verbose_name='文件大小(字节)')
    mime_type = StringField(max_length=100, required=False, verbose_name='MIME类型')

    note = ReferenceField(Note, required=False, verbose_name='关联笔记')
    user_id = StringField(max_length=50, required=True, verbose_name='用户ID')

    created_at = DateTimeField(default=timezone.now, verbose_name='上传时间')

    meta = {
        # 与主 App 对齐：主 App 的附件集合名是 note_attachments
        'collection': 'note_attachments',
        'ordering': ['-created_at'],
        'indexes': [
            'note',
            'user_id',
            'file_type',
            'created_at'
        ],
        'verbose_name': '附件',
        'verbose_name_plural': '附件'
    }

    def __str__(self):
        return self.filename
