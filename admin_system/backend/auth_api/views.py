import logging

from rest_framework import status, viewsets
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework_simplejwt.tokens import RefreshToken
from django.utils import timezone
from datetime import timedelta
from mongoengine.queryset.visitor import Q
from .authentication import authenticate_admin, get_user_model
from .models import AdminLoginLog
from .serializers import (
    UserSerializer,
    AdminLoginSerializer,
    AdminLoginLogSerializer,
    ChangePasswordSerializer
)

# 登录节流设置
LOGIN_ATTEMPT_LIMIT = 5
LOGIN_ATTEMPT_TIMEFRAME_MINUTES = 15

logger = logging.getLogger(__name__)

class LoginView(APIView):
    """管理员登录视图"""
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = AdminLoginSerializer(data=request.data)
        if serializer.is_valid():
            username = serializer.validated_data['username']
            password = serializer.validated_data['password']
            ip_address = self.get_client_ip(request)

            # --- 暴力破解防护 ---
            time_threshold = timezone.now() - timedelta(minutes=LOGIN_ATTEMPT_TIMEFRAME_MINUTES)
            recent_failures = AdminLoginLog.objects.filter(
                (Q(ip_address=ip_address) | Q(username=username)),
                login_time__gte=time_threshold,
                status=False
            ).count()

            if recent_failures >= LOGIN_ATTEMPT_LIMIT:
                # 记录被阻止的尝试
                log_data = {
                    'username': username,
                    'ip_address': ip_address,
                    'user_agent': request.META.get('HTTP_USER_AGENT', ''),
                    'status': False,
                    'message': '登录尝试过于频繁，暂时锁定'
                }
                AdminLoginLog.objects.create(**log_data)
                return Response({
                    'status': 'error',
                    'message': '登录尝试过于频繁，请稍后再试'
                }, status=status.HTTP_429_TOO_MANY_REQUESTS)
            # --- 防护结束 ---

            # 方案 B：走 MongoDB users 集合校验（不再用 Django ORM 的 authenticate）
            user = authenticate_admin(username, password)

            if user is not None:
                refresh = RefreshToken.for_user(user)

                # 记录登录日志
                log_data = {
                    'username': username,
                    'ip_address': ip_address,
                    'user_agent': request.META.get('HTTP_USER_AGENT', ''),
                    'status': True,
                    'message': '登录成功'
                }
                AdminLoginLog.objects.create(**log_data)

                return Response({
                    'status': 'success',
                    'message': '登录成功',
                    'data': {
                        'refresh': str(refresh),
                        'access': str(refresh.access_token),
                        'user': UserSerializer(user).data
                    }
                }, status=status.HTTP_200_OK)
            else:
                # 记录失败的登录尝试
                log_data = {
                    'username': username,
                    'ip_address': ip_address,
                    'user_agent': request.META.get('HTTP_USER_AGENT', ''),
                    'status': False,
                    'message': '用户名或密码错误'
                }
                AdminLoginLog.objects.create(**log_data)

                return Response({
                    'status': 'error',
                    'message': '用户名或密码错误，或者您没有管理员权限'
                }, status=status.HTTP_401_UNAUTHORIZED)

        return Response({
            'status': 'error',
            'message': '无效的输入数据',
            'errors': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)

    def get_client_ip(self, request):
        """获取客户端IP地址"""
        x_forwarded_for = request.META.get('HTTP_X_FORWARDED_FOR')
        if x_forwarded_for:
            ip = x_forwarded_for.split(',')[0]
        else:
            ip = request.META.get('REMOTE_ADDR')
        return ip

class LogoutView(APIView):
    """管理员登出视图。

    AUD-H-012：此前无条件调用 RefreshToken(refresh).blacklist()，但本项目的
    INSTALLED_APPS 没有 rest_framework_simplejwt.token_blacklist，
    因此每一次登出都在「成功清掉本地 token 之后」返回 400，前端控制台永远报错。
    登出的本质是客户端丢弃 token；服务端黑名单只是可选增强，
    不应因为未启用该增强而宣称登出失败。
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        refresh_token = request.data.get('refresh')
        if refresh_token:
            try:
                RefreshToken(refresh_token).blacklist()
            except Exception as e:  # noqa: BLE001
                # 黑名单未启用 / token 已失效都不影响登出结果，只记录。
                logger.info('登出时跳过 token 黑名单：%s', e)

        return Response({
            'status': 'success',
            'message': '登出成功'
        }, status=status.HTTP_200_OK)

class CheckAuthView(APIView):
    """检查认证状态视图"""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({
            'status': 'success',
            'data': {
                'isAuthenticated': True,
                'user': UserSerializer(request.user).data
            }
        }, status=status.HTTP_200_OK)

class ChangePasswordView(APIView):
    """修改密码视图"""
    permission_classes = [IsAuthenticated]

    def put(self, request):
        serializer = ChangePasswordSerializer(data=request.data)
        if serializer.is_valid():
            user = request.user
            old_password = serializer.validated_data['old_password']
            new_password = serializer.validated_data['new_password']

            # 验证旧密码（与管理后台登录同一套 Django 哈希校验）
            from django.contrib.auth.hashers import check_password, make_password

            stored = getattr(user, 'password', None)
            if not stored or not check_password(old_password, stored):
                return Response({
                    'status': 'error',
                    'message': '旧密码不正确'
                }, status=status.HTTP_400_BAD_REQUEST)

            # 写入新密码哈希。注意：admin 的 UserProfile 未声明 password 字段，
            # 需用 update() 直接落地到 users 集合，避免被 mongoengine 忽略。
            get_user_model().objects(id=user.id).update(
                password=make_password(new_password),
                password_reset_at=timezone.now(),
                password_reset_by=getattr(user, 'username', ''),
            )

            return Response({
                'status': 'success',
                'message': '密码修改成功'
            }, status=status.HTTP_200_OK)

        return Response({
            'status': 'error',
            'message': '无效的输入数据',
            'errors': serializer.errors
        }, status=status.HTTP_400_BAD_REQUEST)

class AdminLoginLogViewSet(viewsets.ReadOnlyModelViewSet):
    """管理员登录日志视图集"""
    # 避免在模块导入阶段触发 MongoDB 连接
    queryset = []
    serializer_class = AdminLoginLogSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        queryset = AdminLoginLog.objects.all()

        # 按用户名筛选
        username = self.request.query_params.get('username')
        if username:
            queryset = queryset.filter(username=username)

        # 按状态筛选
        status_param = self.request.query_params.get('status')
        if status_param:
            status_bool = status_param.lower() == 'true'
            queryset = queryset.filter(status=status_bool)

        # 按时间范围筛选
        start_time = self.request.query_params.get('start_time')
        end_time = self.request.query_params.get('end_time')
        if start_time:
            queryset = queryset.filter(login_time__gte=start_time)
        if end_time:
            queryset = queryset.filter(login_time__lte=end_time)

        return queryset
