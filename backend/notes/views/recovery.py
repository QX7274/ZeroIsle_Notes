"""笔记加密恢复记录视图（NA-EXT-06 恢复设计，2026-12-18）。

- GET  /api/v1/notes/recovery/ : 当前用户自己的恢复记录（无则 version=0）。
- PUT  /api/v1/notes/recovery/ : 首次创建或按 expected_version 乐观并发替换。

服务端只存 recovery_blob 密文并做结构/绑定校验；恢复码、KEK、明文主密钥
永远不进入请求、日志或数据库。日志只记录用户 ID 与版本号，不记录密文。
"""

import logging

from django.utils import timezone
from mongoengine.errors import NotUniqueError
from rest_framework import status
from rest_framework.views import APIView

from common.api_response import APIResponse
from common.error_codes import INVALID_INPUT, RESOURCE_CONFLICT, UNAUTHORIZED
from common.mongo_user import get_mongo_user
from common.note_encryption import (
    RecoveryBlobValidationError,
    validate_recovery_blob,
)
from notes.mongodb_models import NoteKeyRecovery

logger = logging.getLogger(__name__)


def _iso(value):
    if value is None:
        return None
    try:
        return value.isoformat()
    except AttributeError:
        return str(value)


def _serialize_record(record):
    if record is None:
        return {
            'recovery': None,
            'version': 0,
            'created_at': None,
            'updated_at': None,
        }
    return {
        'recovery': record.recovery_blob,
        'version': record.recovery_version,
        'created_at': _iso(record.created_at),
        'updated_at': _iso(record.updated_at),
    }


class NoteRecoveryView(APIView):
    """用户级恢复记录读写。

    认证在视图内由 get_mongo_user 校验，以便未认证响应也保持
    `{code, message, data}` 统一信封（DRF 的 IsAuthenticated 会先返回裸 detail）。
    """

    permission_classes = []

    def _user_or_error(self, request):
        user = get_mongo_user(request)
        if user is None:
            return None, APIResponse.error(
                '用户未认证或未找到',
                code=UNAUTHORIZED,
                status_code=status.HTTP_401_UNAUTHORIZED,
            )
        return user, None

    def get(self, request):
        user, error = self._user_or_error(request)
        if error is not None:
            return error
        record = NoteKeyRecovery.objects(user=user).first()
        return APIResponse.success(_serialize_record(record))

    def put(self, request):
        user, error = self._user_or_error(request)
        if error is not None:
            return error

        payload = request.data if isinstance(request.data, dict) else {}
        if set(payload.keys()) != {'recovery', 'expected_version'}:
            return APIResponse.error(
                '请求体必须恰好包含 recovery 与 expected_version',
                code=INVALID_INPUT,
                status_code=status.HTTP_400_BAD_REQUEST,
            )
        expected_version = payload.get('expected_version')
        if (
            isinstance(expected_version, bool)
            or not isinstance(expected_version, int)
            or expected_version < 0
        ):
            return APIResponse.error(
                'expected_version 不合法',
                code=INVALID_INPUT,
                status_code=status.HTTP_400_BAD_REQUEST,
            )
        blob = payload.get('recovery')
        try:
            validate_recovery_blob(blob, user_id=str(user.id))
        except RecoveryBlobValidationError as validation_error:
            return APIResponse.error(
                str(validation_error),
                code=INVALID_INPUT,
                status_code=status.HTTP_400_BAD_REQUEST,
            )

        existing = NoteKeyRecovery.objects(user=user).first()
        current_version = existing.recovery_version if existing else 0
        if expected_version != current_version:
            return APIResponse.error(
                '恢复记录版本已变化，请刷新后重试',
                code=RESOURCE_CONFLICT,
                status_code=status.HTTP_409_CONFLICT,
            )
        if blob['version'] != current_version + 1:
            return APIResponse.error(
                '恢复记录版本号必须递增 1',
                code=INVALID_INPUT,
                status_code=status.HTTP_400_BAD_REQUEST,
            )

        now = timezone.now()
        if existing is not None:
            updated = NoteKeyRecovery.objects(
                id=existing.id,
                recovery_version=current_version,
            ).update_one(
                set__recovery_blob=blob,
                set__recovery_version=blob['version'],
                set__updated_at=now,
            )
            if not updated:
                return APIResponse.error(
                    '恢复记录版本已变化，请刷新后重试',
                    code=RESOURCE_CONFLICT,
                    status_code=status.HTTP_409_CONFLICT,
                )
            record = NoteKeyRecovery.objects.get(id=existing.id)
        else:
            record = NoteKeyRecovery(
                user=user,
                recovery_version=blob['version'],
                recovery_blob=blob,
                created_at=now,
                updated_at=now,
            )
            try:
                record.save()
            except NotUniqueError:
                return APIResponse.error(
                    '恢复记录版本已变化，请刷新后重试',
                    code=RESOURCE_CONFLICT,
                    status_code=status.HTTP_409_CONFLICT,
                )

        logger.info(
            'note_recovery_updated user_id=%s version=%s',
            str(user.id),
            record.recovery_version,
        )
        return APIResponse.success(_serialize_record(record))
