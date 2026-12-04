"""ai_assistant 测试的 mongomock UUID 兼容垫片。

与 backend/notes/tests/conftest.py 同因：pymongo 4 默认
UuidRepresentation.UNSPECIFIED，而 mongomock 的 BSON.encode 不透传 codec_options，
导致 User.objects.create_user 触发的 users/signals.py 镜像 MongoUser 时报
ValueError: cannot encode native uuid.UUID with UuidRepresentation.UNSPECIFIED。
"""

import bson
import bson.binary
from bson.codec_options import CodecOptions

_UUID_STANDARD = CodecOptions(
    uuid_representation=bson.binary.UuidRepresentation.STANDARD
)


class _UuidFriendlyBSON:
    @staticmethod
    def encode(document, check_keys=False, codec_options=None):
        chosen = codec_options
        if chosen is None or getattr(
            chosen, 'uuid_representation', None
        ) == bson.binary.UuidRepresentation.UNSPECIFIED:
            chosen = _UUID_STANDARD
        return bson.BSON.encode(
            document, check_keys=check_keys, codec_options=chosen
        )


def _install():
    try:
        import mongomock.collection as collection
    except Exception:  # pragma: no cover
        return False
    if getattr(collection, '_uuid_compat_shim_installed', False):
        return True
    collection.BSON = _UuidFriendlyBSON
    collection._uuid_compat_shim_installed = True
    return True


_INSTALLED = _install()
