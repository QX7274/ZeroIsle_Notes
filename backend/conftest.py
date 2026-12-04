import bson
import bson.binary
from bson.codec_options import CodecOptions
import pytest
import os
import mongomock
from django.conf import settings


def _install_mongomock_uuid_shim():
    """让 mongomock 接受原生 uuid.UUID（pymongo 4 默认 UNSPECIFIED）。

    testing.py 的 uuidRepresentation='standard' 对 mongomock 不生效，
    mongomock 的 BSON.encode 不透传 codec_options。这里仅替换测试进程内
    mongomock 的校验编码器，真实 Mongo 路径不受影响。
    """
    try:
        import mongomock.collection as collection
    except Exception:  # pragma: no cover
        return False
    if getattr(collection, '_uuid_compat_shim_installed', False):
        return True

    standard = CodecOptions(
        uuid_representation=bson.binary.UuidRepresentation.STANDARD
    )

    class _UuidFriendlyBSON:
        @staticmethod
        def encode(document, check_keys=False, codec_options=None):
            chosen = codec_options
            if chosen is None or getattr(
                chosen, 'uuid_representation', None
            ) == bson.binary.UuidRepresentation.UNSPECIFIED:
                chosen = standard
            return bson.BSON.encode(
                document, check_keys=check_keys, codec_options=chosen
            )

    collection.BSON = _UuidFriendlyBSON
    collection._uuid_compat_shim_installed = True
    return True


_install_mongomock_uuid_shim()

def pytest_configure():
    # 确保在测试环境中
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'backend.settings.testing')
    
    # 设置内存数据库
    # 确保在测试环境中
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'backend.settings.testing')

@pytest.fixture(scope='function')
def mock_mongo(monkeypatch):
    """Mocks mongoengine.connect to use mongomock."""
    mock_client = mongomock.MongoClient()
    def mock_connect(*args, **kwargs):
        return mock_client

    monkeypatch.setattr("mongoengine.connect", mock_connect)
    # Also patch the client used for native operations if it's separate
    try:
        monkeypatch.setattr("backend.settings.base.MONGO_CLIENT", mock_client)
    except Exception:
        pass

    # Ensure a clean state for each test
    yield mock_client
    
    db_name = getattr(settings, 'MONGO_DB_NAME', 'test_db')
    mock_client.drop_database(db_name)

@pytest.fixture
def test_user(db, mock_mongo):
    """
    创建一个用于测试的用户并返回。
    """
    from users.mongodb_models import User
    user = User.objects(username='testuser').first()
    if not user:
        user = User(
            username='testuser',
            email='testuser@example.com',
            is_active=True,
            is_staff=False
        )
        user.set_password('testpassword')
        user.save()
    return user

@pytest.fixture
def api_client():
    """提供一个未认证的 DRF APIClient 实例。"""
    from rest_framework.test import APIClient
    return APIClient()

@pytest.fixture
def authenticated_client(api_client, test_user):
    """
    提供一个已通过 force_authenticate 认证的 APIClient。
    """
    api_client.force_authenticate(user=test_user)
    return api_client
