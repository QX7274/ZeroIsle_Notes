"""笔记加密恢复记录模型（NA-EXT-06 恢复设计）。

每个用户最多一条记录：只保存客户端生成的 recovery_blob（恢复 KEK 包裹的
主密钥密文）与结构元数据。服务端看不到恢复码、KEK 或明文主密钥，因此无法
替代用户恢复密钥，也无法解密笔记。
"""

import uuid

from django.utils import timezone
from mongoengine import (
    DateTimeField,
    DictField,
    Document,
    IntField,
    ReferenceField,
    UUIDField,
)

from users.mongodb_models import User


class NoteKeyRecovery(Document):
    """用户级加密密钥恢复记录（唯一）。"""

    id = UUIDField(primary_key=True, default=lambda: uuid.uuid4(), verbose_name='恢复记录ID')
    user = ReferenceField(User, required=True, unique=True, verbose_name='用户')
    recovery_version = IntField(required=True, min_value=1, verbose_name='恢复版本')
    recovery_blob = DictField(required=True, verbose_name='恢复密文记录')
    created_at = DateTimeField(default=timezone.now, verbose_name='创建时间')
    updated_at = DateTimeField(default=timezone.now, verbose_name='更新时间')

    meta = {
        'collection': 'note_key_recoveries',
        'indexes': [
            {'fields': ['user'], 'unique': True},
        ],
    }

    def __str__(self):
        return f'KeyRecovery for {self.user_id} (v{self.recovery_version})'
