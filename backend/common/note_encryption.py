"""笔记加密信封的服务端校验（NA-EXT-06）。

服务端不持密钥、不解析明文，只做三件事：
1. 结构校验：信封必须恰好包含约定的字段，禁止借道藏明文；
2. 绑定校验：note_id 必须与目标笔记 ID 一致，防止跨笔记搬运密文；
3. 体积上限：避免一个请求把 Mongo 文档撑过 16MB。

真正的机密性/完整性由客户端 AES-256-GCM + 包裹 DEK 保证；服务端无法验证
密文内容，因此必须拒绝任何「is_encrypted=true 但正文仍是明文」的写入。
"""

import base64
import binascii
import json

NOTE_ENCRYPTION_VERSION = 1
NOTE_ENCRYPTION_ALG = 'aes-256-gcm'
ENCRYPTED_NOTE_TITLE = '加密笔记'
NOTE_DEK_BYTES = 32
NOTE_GCM_NONCE_BYTES = 12
NOTE_GCM_TAG_BYTES = 16
# Mongo 单文档上限 16MB；base64 膨胀约 33%，留出余量。
MAX_ENVELOPE_BYTES = 12 * 1024 * 1024

ENVELOPE_KEYS = {'v', 'alg', 'note_id', 'nonce', 'ciphertext', 'wrapped_dek'}
WRAPPED_DEK_KEYS = {'nonce', 'ciphertext'}

# 加密笔记禁止在信封之外出现的明文字段（结构化内容、附件、标签、文件元数据）。
ENCRYPTED_NOTE_FORBIDDEN_PLAINTEXT_FIELDS = (
    'search_text',
    'attachments',
    'tags',
    'category',
    'category_id',
    'pages',
    'strokeData',
    'viewport',
    'canvasStyle',
    'noteStyle',
    'pageStyle',
    'pdfAnnotations',
    'pdfBookmarks',
    'file_name',
    'file_type',
    'original_file_name',
    'viewer_type',
    'original_type',
)

# 服务端落库时统一清空的敏感列。
ENCRYPTED_NOTE_CLEARED_FIELDS = {
    'content': '',
    'search_text': '',
    'attachments': [],
    'tags': [],
    'category': None,
    'pages': None,
    'stroke_data': None,
    'viewport': None,
    'canvas_style': None,
    'note_style': None,
    'page_style': None,
    'pdf_annotations': None,
    'pdf_bookmarks': None,
    'pdf_current_page': None,
    'pdf_total_pages': None,
    'pdf_scale': None,
    'current_page': None,
    'total_pages': None,
    'file_name': None,
    'file_type': None,
    'original_file_name': None,
    'viewer_type': None,
    'original_type': None,
    'is_public': False,
}


class EnvelopeValidationError(ValueError):
    """信封格式/绑定不合法。"""


class RecoveryBlobValidationError(ValueError):
    """恢复记录格式/绑定不合法。"""


# 密钥恢复记录（2026-12-18 恢复设计）：服务端只做结构校验，不能解密。
NOTE_RECOVERY_VERSION = 1
NOTE_RECOVERY_ALG = 'aes-256-gcm'
NOTE_RECOVERY_KDF = 'hkdf-sha256'
NOTE_RECOVERY_SALT_BYTES = 16
NOTE_RECOVERY_KEY_ID_BYTES = 8
NOTE_RECOVERY_NONCE_BYTES = 12
NOTE_RECOVERY_CIPHERTEXT_BYTES = 32 + 16
NOTE_RECOVERY_MAX_BYTES = 4096

NOTE_RECOVERY_KEYS = {
    'v',
    'alg',
    'user_id',
    'key_id',
    'version',
    'kdf',
    'nonce',
    'ciphertext',
}
NOTE_RECOVERY_KDF_KEYS = {'name', 'salt'}


def validate_recovery_blob(blob, user_id):
    """校验恢复 blob 结构并绑定当前用户；不合法时抛 RecoveryBlobValidationError。"""
    if not isinstance(blob, dict):
        raise RecoveryBlobValidationError('恢复记录必须是对象')
    if set(blob.keys()) != NOTE_RECOVERY_KEYS:
        raise RecoveryBlobValidationError('恢复记录包含未知或缺失字段')
    if blob.get('v') != NOTE_RECOVERY_VERSION:
        raise RecoveryBlobValidationError('不支持的恢复记录版本')
    if blob.get('alg') != NOTE_RECOVERY_ALG:
        raise RecoveryBlobValidationError('不支持的恢复算法')
    blob_user_id = blob.get('user_id')
    if not isinstance(blob_user_id, str) or not blob_user_id:
        raise RecoveryBlobValidationError('恢复记录缺少 user_id')
    if blob_user_id != str(user_id):
        raise RecoveryBlobValidationError('恢复记录与当前用户不匹配')
    version = blob.get('version')
    if isinstance(version, bool) or not isinstance(version, int) or version < 1:
        raise RecoveryBlobValidationError('恢复记录版本号不合法')

    kdf = blob.get('kdf')
    if not isinstance(kdf, dict) or set(kdf.keys()) != NOTE_RECOVERY_KDF_KEYS:
        raise RecoveryBlobValidationError('恢复记录 KDF 结构不正确')
    if kdf.get('name') != NOTE_RECOVERY_KDF:
        raise RecoveryBlobValidationError('不支持的恢复 KDF')
    try:
        _decode_base64(kdf.get('salt'), 'salt', NOTE_RECOVERY_SALT_BYTES)
        _decode_base64(blob.get('key_id'), 'key_id', NOTE_RECOVERY_KEY_ID_BYTES)
        _decode_base64(blob.get('nonce'), 'nonce', NOTE_RECOVERY_NONCE_BYTES)
        _decode_base64(
            blob.get('ciphertext'),
            'ciphertext',
            NOTE_RECOVERY_CIPHERTEXT_BYTES,
        )
    except EnvelopeValidationError as error:
        raise RecoveryBlobValidationError(str(error))
    try:
        size = len(json.dumps(blob, ensure_ascii=False).encode('utf-8'))
    except (TypeError, ValueError):
        raise RecoveryBlobValidationError('恢复记录无法序列化')
    if size > NOTE_RECOVERY_MAX_BYTES:
        raise RecoveryBlobValidationError('恢复记录超过体积上限')
    return blob


def _decode_base64(value, label, expected_bytes=None):
    if not isinstance(value, str) or not value:
        raise EnvelopeValidationError(f'{label}缺失')
    try:
        raw = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError):
        raise EnvelopeValidationError(f'{label}不是合法 base64')
    if expected_bytes is not None and len(raw) != expected_bytes:
        raise EnvelopeValidationError(f'{label}长度不正确')
    return raw


def validate_envelope(envelope, note_id):
    """校验信封；不合法时抛 EnvelopeValidationError。"""
    if not isinstance(envelope, dict):
        raise EnvelopeValidationError('加密信封必须是对象')
    if set(envelope.keys()) != ENVELOPE_KEYS:
        raise EnvelopeValidationError('加密信封包含未知或缺失字段')
    if envelope.get('v') != NOTE_ENCRYPTION_VERSION:
        raise EnvelopeValidationError('不支持的加密信封版本')
    if envelope.get('alg') != NOTE_ENCRYPTION_ALG:
        raise EnvelopeValidationError('不支持的加密算法')

    envelope_note_id = envelope.get('note_id')
    if not isinstance(envelope_note_id, str) or not envelope_note_id:
        raise EnvelopeValidationError('加密信封缺少 note_id')
    if str(note_id) != envelope_note_id:
        raise EnvelopeValidationError('加密信封与笔记 ID 不匹配')

    wrapped = envelope.get('wrapped_dek')
    if not isinstance(wrapped, dict) or set(wrapped.keys()) != WRAPPED_DEK_KEYS:
        raise EnvelopeValidationError('包裹 DEK 结构不正确')

    _decode_base64(envelope.get('nonce'), 'nonce', NOTE_GCM_NONCE_BYTES)
    ciphertext = _decode_base64(envelope.get('ciphertext'), 'ciphertext')
    if len(ciphertext) < NOTE_GCM_TAG_BYTES:
        raise EnvelopeValidationError('ciphertext 缺少认证标签')
    _decode_base64(wrapped.get('nonce'), 'wrapped_dek.nonce', NOTE_GCM_NONCE_BYTES)
    _decode_base64(
        wrapped.get('ciphertext'),
        'wrapped_dek.ciphertext',
        NOTE_DEK_BYTES + NOTE_GCM_TAG_BYTES,
    )

    try:
        size = len(json.dumps(envelope, ensure_ascii=False).encode('utf-8'))
    except (TypeError, ValueError):
        raise EnvelopeValidationError('加密信封无法序列化')
    if size > MAX_ENVELOPE_BYTES:
        raise EnvelopeValidationError('加密信封超过体积上限')


def validate_encrypted_note_plaintext(attrs):
    """加密笔记的明文字段只允许占位；任何真实内容都拒绝。

    `attrs` 是 DRF validated_data（键名与客户端契约一致）。标题只接受空串或
    「加密笔记」占位，正文/搜索文本必须为空，其余敏感字段必须缺省或为空。
    """
    title = attrs.get('title')
    if title not in (None, '', ENCRYPTED_NOTE_TITLE):
        raise EnvelopeValidationError('加密笔记的标题必须放在信封内，不能明文上行')
    content = attrs.get('content')
    if content not in (None, ''):
        raise EnvelopeValidationError('加密笔记的正文必须放在信封内，不能明文上行')

    for field in ENCRYPTED_NOTE_FORBIDDEN_PLAINTEXT_FIELDS:
        value = attrs.get(field)
        if value in (None, '', [], {}):
            continue
        raise EnvelopeValidationError(f'加密笔记不允许明文上传 {field}')
