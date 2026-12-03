"""Ordinary (non-chunked) attachment contract — RISK-FILE-002.

The chunked path already streams and supports Range. These tests pin the same
guarantees for the plain attachment path: no whole-file read into memory, object
storage aware streaming, and a single byte range on download/view.
"""

import ast
import io
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from rest_framework import status as http_status
from rest_framework.test import APIRequestFactory, force_authenticate

from notes.services import attachment_service as attachment_service_module
from notes.services.attachment_service import AttachmentService
from notes.views.attachment import NoteAttachmentViewSet


SERVICE_PATH = Path(attachment_service_module.__file__)


def _attachment(**overrides):
    values = {
        'id': 'att-1',
        'file_size': 5,
        'file_type': 'text/plain',
        'file_name': 'sample.txt',
        'storage_key': None,
        'file': None,
        'note': SimpleNamespace(id='note-1', is_public=False, user=None),
    }
    values.update(overrides)
    attachment = SimpleNamespace(**values)
    attachment.save = lambda: None
    return attachment


def test_source_never_reads_the_whole_file_into_memory_for_object_storage():
    """Guard: the ordinary upload path must stream, not ``read()`` everything."""
    source = SERVICE_PATH.read_text(encoding='utf-8')
    tree = ast.parse(source)

    calls = [
        node.func.attr
        for node in ast.walk(tree)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
    ]
    assert 'read' not in calls, '附件服务不应调用一次性 file_obj.read()'
    assert 'save_bytes' not in calls, '对象存储上传应改用 save_stream，避免整文件入内存'


def test_upload_to_object_storage_streams_without_reading_whole_file():
    note = SimpleNamespace(id='note-1')
    user = SimpleNamespace(id='user-1')
    file_obj = io.BytesIO(b'hello')
    file_obj.name = 'sample.txt'
    file_obj.content_type = 'text/plain'
    file_obj.size = 5

    created = {}

    def fake_attachment(**kwargs):
        created.update(kwargs)
        return _attachment(**kwargs)

    with patch.object(attachment_service_module, 'NoteAttachment', side_effect=fake_attachment), \
            patch.object(attachment_service_module.storage_service, '_s3', object()), \
            patch.object(attachment_service_module.storage_service, 'save_stream') as save_stream, \
            patch.object(attachment_service_module.storage_service, 'save_bytes') as save_bytes:
        result = AttachmentService.upload_attachment(note, user, file_obj)

    save_bytes.assert_not_called()
    save_stream.assert_called_once()
    stream_arg, key_arg = save_stream.call_args.args
    assert stream_arg is file_obj
    assert key_arg == 'attachments/att-1/sample.txt'
    assert save_stream.call_args.kwargs['content_type'] == 'text/plain'
    assert result.storage_key == 'attachments/att-1/sample.txt'


def test_open_attachment_stream_prefers_object_storage_key():
    attachment = _attachment(storage_key='attachments/att-1/sample.txt')

    with patch.object(attachment_service_module.storage_service, 'open', return_value='STREAM') as open_storage:
        assert AttachmentService.open_attachment_stream(attachment) == 'STREAM'
    open_storage.assert_called_once_with('attachments/att-1/sample.txt')


def test_open_attachment_stream_uses_range_for_object_storage():
    attachment = _attachment(storage_key='attachments/att-1/sample.txt')

    with patch.object(attachment_service_module.storage_service, 'open_range', return_value='RANGE') as open_range:
        assert AttachmentService.open_attachment_stream(attachment, 1, 3) == 'RANGE'
    open_range.assert_called_once_with('attachments/att-1/sample.txt', 1, 3)


def test_open_attachment_stream_falls_back_to_gridfs_and_seeks():
    grid_file = io.BytesIO(b'abcde')
    attachment = _attachment(file=grid_file)

    stream = AttachmentService.open_attachment_stream(attachment, 2, 4)
    assert stream is grid_file
    assert stream.read() == b'cde'


def _view_request(range_header=None):
    factory = APIRequestFactory()
    kwargs = {'HTTP_RANGE': range_header} if range_header else {}
    request = factory.get('/api/v1/notes/attachments/att-1/download/', **kwargs)
    user = SimpleNamespace(id='user-1', pk='user-1', is_authenticated=True)
    force_authenticate(request, user=user)
    return request, user

class _FakeDoesNotExist(Exception):
    """Stand-in for mongoengine's ``NoteAttachment.DoesNotExist``."""


def _fake_model(attachment):
    return SimpleNamespace(
        objects=SimpleNamespace(get=lambda **kwargs: attachment),
        DoesNotExist=_FakeDoesNotExist,
    )


def test_download_serves_a_single_byte_range_for_object_storage_attachment():
    request, user = _view_request('bytes=1-3')
    attachment = _attachment(storage_key='attachments/att-1/sample.txt')

    with patch('notes.views.attachment.NoteAttachment', _fake_model(attachment)), \
            patch.object(AttachmentService, 'can_view_attachment', return_value=True), \
            patch.object(AttachmentService, 'open_attachment_stream', return_value=io.BytesIO(b'bcd')) as open_stream:
        response = NoteAttachmentViewSet.as_view({'get': 'download'})(request, pk='att-1')

    assert response.status_code == http_status.HTTP_206_PARTIAL_CONTENT
    assert response['Accept-Ranges'] == 'bytes'
    assert response['Content-Range'] == 'bytes 1-3/5'
    assert response['Content-Length'] == '3'
    assert b''.join(response.streaming_content) == b'bcd'
    open_stream.assert_called_once_with(attachment, 1, 3)


def test_download_rejects_an_unsatisfiable_range_with_416():
    request, user = _view_request('bytes=9-10')
    attachment = _attachment()

    with patch('notes.views.attachment.NoteAttachment', _fake_model(attachment)), \
            patch.object(AttachmentService, 'can_view_attachment', return_value=True):
        response = NoteAttachmentViewSet.as_view({'get': 'download'})(request, pk='att-1')

    assert response.status_code == http_status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE
    assert response['Content-Range'] == 'bytes */5'


def test_view_action_streams_full_object_when_no_range_is_requested():
    request, user = _view_request()
    attachment = _attachment(storage_key='attachments/att-1/sample.txt')

    with patch('notes.views.attachment.NoteAttachment', _fake_model(attachment)), \
            patch.object(AttachmentService, 'can_view_attachment', return_value=True), \
            patch.object(AttachmentService, 'open_attachment_stream', return_value=io.BytesIO(b'hello')) as open_stream:
        response = NoteAttachmentViewSet.as_view({'get': 'view'})(request, pk='att-1')

    assert response.status_code == http_status.HTTP_200_OK
    assert response['Content-Length'] == '5'
    assert response['Content-Disposition'].startswith('inline')
    assert b''.join(response.streaming_content) == b'hello'
    open_stream.assert_called_once_with(attachment)
