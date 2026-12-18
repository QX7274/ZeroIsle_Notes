"""
用户基础序列化器
提供与Django User模型相关的基础序列化器，供视图与其他序列化器使用。
"""

from rest_framework import serializers
from django.contrib.auth import get_user_model
import uuid

User = get_user_model()


def normalize_user_id(value):
    """把 MongoEngine 的 UUID / Binary(subtype 3/4) / 普通值统一成标准 UUID 字符串。"""
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)) and len(value) == 16:
        try:
            return str(uuid.UUID(bytes=bytes(value)))
        except ValueError:
            pass
    if hasattr(value, 'as_uuid'):
        try:
            return str(value.as_uuid())
        except Exception:
            pass
    return str(value) if value is not None else None


class UserSerializer(serializers.ModelSerializer):
    id = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'phone', 'is_active', 'date_joined', 'last_login'
        ]
        read_only_fields = ['id', 'date_joined', 'last_login']

    def get_id(self, obj):
        return normalize_user_id(getattr(obj, 'id', None))


class UserDetailSerializer(serializers.ModelSerializer):
    id = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'phone', 'is_active',
            'date_joined', 'last_login'
        ]
        read_only_fields = ['id', 'date_joined', 'last_login']

    def get_id(self, obj):
        return normalize_user_id(getattr(obj, 'id', None))


class UserCreateSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, style={'input_type': 'password'})

    class Meta:
        model = User
        fields = ['username', 'email', 'phone', 'password']

    def create(self, validated_data):
        password = validated_data.pop('password')
        user = User.objects.create(**validated_data)
        user.set_password(password)
        user.save()
        return user


class UserUpdateSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['email', 'phone', 'is_active']

