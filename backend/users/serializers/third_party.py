"""第三方账户关联序列化器（RISK/G-006）。

历史缺陷：这里用 DRF 的 ModelSerializer 序列化 mongoengine Document，
运行时抛 ``AttributeError: 'MetaDict' object has no attribute 'concrete_model'``；
fields 里的 platform/openid/unionid 也不是 ThirdPartyAccount 的真实字段
（真实字段为 provider/uid），因此 /auth/third-party/ 系列端点在序列化阶段必定 500。

现在改用 rest_framework_mongoengine 的 DocumentSerializer，只暴露解绑与展示
所需的字段，不返回 access_token / refresh_token。
"""

from rest_framework_mongoengine import serializers as mongo_serializers

from users.models import ThirdPartyAccount


class ThirdPartyAccountSerializer(mongo_serializers.DocumentSerializer):
    """第三方账户关联序列化器（mongoengine Document）。"""

    class Meta:
        model = ThirdPartyAccount
        fields = ['id', 'provider', 'uid', 'created_at']
        read_only_fields = ['id', 'provider', 'uid', 'created_at']
