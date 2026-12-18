"""AUD-G-006：第三方绑定列表 / 按 provider 解绑回归。

历史缺陷：
- ThirdPartyAccountSerializer 用 DRF ModelSerializer 序列化 mongoengine Document，
  运行期抛 ``'MetaDict' object has no attribute 'concrete_model'``；
- 视图用 Django request.user 过滤 mongoengine ReferenceField，普通用户查不到绑定；
- 前端只有 DELETE /auth/third-party/{pk}/unbind/，拿不到绑定记录 id 就无法解绑。
"""

import pytest
from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework.test import APIClient

from users.models import ThirdPartyAccount
from users.mongodb_models import User as MongoUser
from users.serializers import ThirdPartyAccountSerializer

User = get_user_model()

USERNAME = 'third-party-contract-user'
OTHERNAME = 'third-party-other-user'
UNUSABLE_PASSWORD_HASH = '!unusable-password-hash'


def _cleanup():
    for username in (USERNAME, OTHERNAME):
        for mongo_user in list(MongoUser.objects(username=username)):
            ThirdPartyAccount.objects(user=mongo_user).delete()
            MongoUser.objects(username=username).delete()
        User.objects.filter(username=username).delete()


def _make_users():
    _cleanup()
    django_user = User.objects.create(username=USERNAME)
    # users/signals.py 的 post_save 会镜像出 MongoUser；不能再手动 save 同名用户。
    mongo_user = MongoUser.objects(username=USERNAME).first()
    if mongo_user is None:
        mongo_user = MongoUser(username=USERNAME, password=UNUSABLE_PASSWORD_HASH).save()

    other_django = User.objects.create(username=OTHERNAME)
    other_mongo = MongoUser.objects(username=OTHERNAME).first()
    if other_mongo is None:
        other_mongo = MongoUser(username=OTHERNAME, password=UNUSABLE_PASSWORD_HASH).save()
    return django_user, mongo_user, other_django, other_mongo


@pytest.mark.django_db
class TestThirdPartyAccountSerializer:
    def test_declared_fields_are_real_model_fields(self):
        declared = set(ThirdPartyAccountSerializer().fields)
        model_fields = set(ThirdPartyAccount._fields)
        assert not declared - model_fields, (
            '序列化器声明了模型不存在的字段: %s' % sorted(declared - model_fields)
        )

    def test_serializes_provider_and_uid_without_tokens(self):
        _, mongo_user, _, _ = _make_users()
        try:
            account = ThirdPartyAccount(
                user=mongo_user, provider='qq', uid='qq-openid-1',
                access_token='secret-token',
            ).save()

            data = ThirdPartyAccountSerializer(account).data

            assert str(account.id) == str(data['id'])
            assert data['provider'] == 'qq'
            assert data['uid'] == 'qq-openid-1'
            assert 'access_token' not in data
            assert 'refresh_token' not in data
        finally:
            _cleanup()


@pytest.mark.django_db
class TestThirdPartyBindingsApi:
    def _client(self, django_user):
        client = APIClient()
        client.force_authenticate(user=django_user)
        return client

    def test_my_accounts_returns_only_current_users_bindings(self):
        django_user, mongo_user, _, other_mongo = _make_users()
        try:
            ThirdPartyAccount(user=mongo_user, provider='qq', uid='mine').save()
            ThirdPartyAccount(user=other_mongo, provider='wechat', uid='theirs').save()

            response = self._client(django_user).get(reverse('third-party-my-accounts'))

            assert response.status_code == 200
            payload = response.json()
            assert len(payload) == 1
            assert payload[0]['provider'] == 'qq'
            assert payload[0]['uid'] == 'mine'
        finally:
            _cleanup()

    def test_unbind_current_by_provider_deletes_only_that_provider(self):
        django_user, mongo_user, _, _ = _make_users()
        try:
            ThirdPartyAccount(user=mongo_user, provider='qq', uid='qq-id').save()
            ThirdPartyAccount(user=mongo_user, provider='wechat', uid='wx-id').save()

            response = self._client(django_user).post(
                reverse('third-party-unbind-current'), {'provider': 'qq'}, format='json',
            )

            assert response.status_code == 200
            assert [
                account.provider for account in ThirdPartyAccount.objects(user=mongo_user)
            ] == ['wechat']
        finally:
            _cleanup()

    def test_unbind_current_rejects_invalid_provider(self):
        django_user, _, _, _ = _make_users()
        try:
            response = self._client(django_user).post(
                reverse('third-party-unbind-current'), {'provider': 'weibo'}, format='json',
            )
            assert response.status_code == 400
        finally:
            _cleanup()

    def test_unbind_current_returns_404_when_not_bound(self):
        django_user, _, _, _ = _make_users()
        try:
            response = self._client(django_user).post(
                reverse('third-party-unbind-current'), {'provider': 'wechat'}, format='json',
            )
            assert response.status_code == 404
        finally:
            _cleanup()

    def test_unbind_detail_by_binding_id(self):
        django_user, mongo_user, _, _ = _make_users()
        try:
            account = ThirdPartyAccount(user=mongo_user, provider='wechat', uid='wx-id').save()

            response = self._client(django_user).delete(
                reverse('third-party-unbind', args=[str(account.id)]),
            )

            assert response.status_code == 204
            assert ThirdPartyAccount.objects(user=mongo_user).count() == 0
        finally:
            _cleanup()
