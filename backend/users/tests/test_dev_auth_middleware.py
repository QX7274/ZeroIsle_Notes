from common.middleware.dev_auth_middleware import get_dev_user_password


def test_developer_password_is_only_read_from_environment(monkeypatch):
    monkeypatch.delenv('ZEROISLE_DEV_USER_PASSWORD', raising=False)
    assert get_dev_user_password() == ''

    monkeypatch.setenv('ZEROISLE_DEV_USER_PASSWORD', 'test-only-password')
    assert get_dev_user_password() == 'test-only-password'


def test_mongouser_password_helpers_support_dev_auth():
    """MongoUser 必须提供 set_password/set_unusable_password，供开发令牌创建用户使用。"""
    from users.mongodb_models import User as MongoUser

    user = MongoUser(username='dev_helper_user', password='')
    user.set_password('Strong!Pass123')
    assert user.password
    assert user.check_password('Strong!Pass123')
    assert not user.check_password('wrong-password')

    user.set_unusable_password()
    assert user.password
    assert not user.check_password('Strong!Pass123')
