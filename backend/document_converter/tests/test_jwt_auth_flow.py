"""
BK-001 回归：文档转换的 DRF 视图必须能通过真实 JWT 填充 request.user。

旧实现是纯 Django View，DRF 的 CustomJWTAuthentication 不参与，
Authorization: Bearer <JWT> 不会解析出用户，真实客户端必然 401；
旧测试靠手工 request.user = MagicMock() 掩盖了这一点。
"""

from unittest import mock

import pytest
from django.contrib.auth.hashers import make_password
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIRequestFactory
from rest_framework_simplejwt.tokens import AccessToken

from document_converter.views import DocumentConverterView
from users.mongodb_models import User


@pytest.fixture
def jwt_user(mock_mongo):
    user = User.objects(username='docconv-jwt-user').first()
    if not user:
        user = User(
            username='docconv-jwt-user',
            email='docconv-jwt@example.com',
            password=make_password('testpassword'),
        )
    user.is_active = True
    user.save()
    return user


def test_document_converter_accepts_real_jwt(jwt_user):
    token = AccessToken.for_user(jwt_user)
    upload = SimpleUploadedFile(
        'test.docx',
        b'file_content',
        content_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    )
    request = APIRequestFactory().post(
        '/convert/',
        {'file': upload, 'note_id': 'note-1'},
    )
    request.META['HTTP_AUTHORIZATION'] = f'Bearer {token}'

    with mock.patch('document_converter.views.Note') as MockNote, mock.patch(
        'document_converter.views.NoteAttachment'
    ) as MockAttachment, mock.patch(
        'document_converter.views.convert_document_task'
    ) as mock_task:
        MockNote.objects.get.return_value = mock.MagicMock(id='note-1')
        attachment = mock.MagicMock()
        attachment.file.put.return_value = None
        MockAttachment.return_value = attachment
        mock_task.delay.return_value = mock.MagicMock(id='jwt-task-id')

        response = DocumentConverterView.as_view()(request)

    assert response.status_code == 202
    assert b'jwt-task-id' in response.content


def test_document_converter_rejects_missing_jwt():
    upload = SimpleUploadedFile('test.docx', b'file_content')
    request = APIRequestFactory().post('/convert/', {'file': upload, 'note_id': 'note-1'})

    response = DocumentConverterView.as_view()(request)

    assert response.status_code == 401
