"""backend/sync/tests 专用 mongomock UUID 兼容垫片。

背景：settings/testing.py 默认用 mongomock 作为 Mongo 后端，但 mongomock 4.3.0
会吞掉 `uuidRepresentation` 关键字、并在文档校验时用 UNSPECIFIED 表示编码，
导致以 UUID 为主键/引用的 mongoengine 模型（Note.user、MongoUser.id）在保存时抛
`ValueError: cannot encode native uuid.UUID with UuidRepresentation.UNSPECIFIED`。

本文件与 backend/notes/tests/conftest.py 的垫片同源、同口径：只替换
mongomock.collection 模块内的 BSON 引用，让校验编码使用 STANDARD UUID 表示；
仅作用于测试进程、仅作用于 mongomock，不改业务代码，也不使用 skip/xfail。

删除时机：上游修复 mongomock 忽略 uuidRepresentation / BSON.encode 未透传
codec_options 后即可删掉本文件。
"""

import bson
import bson.binary
from bson.codec_options import CodecOptions

_UUID_STANDARD_CODEC_OPTIONS = CodecOptions(
    uuid_representation=bson.binary.UuidRepresentation.STANDARD
)


class _UuidFriendlyBSON:
    """mongomock 专用 BSON 包装：校验编码时强制 STANDARD UUID 表示。"""

    @staticmethod
    def encode(document, check_keys=False, codec_options=None):
        chosen = codec_options
        representation = getattr(chosen, 'uuid_representation', None)
        if chosen is None or representation == bson.binary.UuidRepresentation.UNSPECIFIED:
            chosen = _UUID_STANDARD_CODEC_OPTIONS
        return bson.BSON.encode(document, check_keys=check_keys, codec_options=chosen)


def _install_mongomock_uuid_shim():
    try:
        import mongomock.collection as mongomock_collection
    except Exception:  # pragma: no cover
        return False

    if getattr(mongomock_collection, '_uuid_compat_shim_installed', False):
        return True

    mongomock_collection.BSON = _UuidFriendlyBSON
    mongomock_collection._uuid_compat_shim_installed = True
    return True


_install_mongomock_uuid_shim()
