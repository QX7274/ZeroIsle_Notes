"""结构化笔记内容端到端契约（NA-FILE-08 / 分页 / 画布）。

在线创建/更新走 DRF 序列化器，离线重放走 ``sync_service`` 白名单。历史实现只
在客户端发送这些字段，服务端模型/序列化器/同步白名单都没有声明，导致跨设备
拉取时 PDF 批注、分页内容、画布笔迹和阅读位置被静默丢弃。

这里锁定三个行为：
1. 创建时原样落库并在详情返回；
2. 更新只覆盖显式携带的字段，不因「只改标题」清空结构化内容；
3. 未同步过的字段返回 ``None``，不能用空串/0 覆盖客户端本地内容。
"""

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from notes.mongodb_models import Note

from .helpers import mongo_user_for, reset_mongo_test_data

User = get_user_model()

NOTES_API = '/api/v1/notes/notes/'

STRUCTURED_PAYLOAD = {
    'pages': '[{"page":1,"elements":[]}]',
    'strokeData': '{"strokes":[[0,0,1,1]]}',
    'viewport': '{"scale":1.25,"offsetX":10,"offsetY":20}',
    'canvasStyle': '{"background":"grid"}',
    'noteStyle': '{"font":"serif"}',
    'pageStyle': '{"margin":24}',
    'pdfAnnotations': '[{"id":"a1","type":"highlight","page":2}]',
    'pdfBookmarks': '[{"id":"bm-1","name":"第一章","page":2,"offsetY":50}]',
    'pdfCurrentPage': 3,
    'pdfTotalPages': 12,
    'pdfScale': 1.5,
    'currentPage': 2,
    'totalPages': 5,
    'file_name': '手册.pdf',
    'file_type': 'pdf',
    'original_file_name': 'manual.pdf',
    'viewer_type': 'pdf',
    'original_type': 'pdf',
}

MODEL_ATTRS = {
    'pages': 'pages',
    'strokeData': 'stroke_data',
    'viewport': 'viewport',
    'canvasStyle': 'canvas_style',
    'noteStyle': 'note_style',
    'pageStyle': 'page_style',
    'pdfAnnotations': 'pdf_annotations',
    'pdfBookmarks': 'pdf_bookmarks',
    'pdfCurrentPage': 'pdf_current_page',
    'pdfTotalPages': 'pdf_total_pages',
    'pdfScale': 'pdf_scale',
    'currentPage': 'current_page',
    'totalPages': 'total_pages',
    'file_name': 'file_name',
    'file_type': 'file_type',
    'original_file_name': 'original_file_name',
    'viewer_type': 'viewer_type',
    'original_type': 'original_type',
}


class NoteStructuredFieldTests(TestCase):
    def setUp(self):
        reset_mongo_test_data()
        self.user = User.objects.create_user(
            username='note-structured', email='note-structured@example.com', password='p'
        )
        self.mongo_user = mongo_user_for(self.user)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _create(self, **overrides):
        payload = {'title': 'PDF 笔记', 'content': '正文'}
        payload.update(overrides)
        return self.client.post(NOTES_API, payload, format='json')

    def test_create_persists_and_returns_structured_fields(self):
        response = self._create(**STRUCTURED_PAYLOAD)

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        note = Note.objects.get(id=response.data['id'])
        for payload_key, model_attr in MODEL_ATTRS.items():
            self.assertEqual(
                getattr(note, model_attr),
                STRUCTURED_PAYLOAD[payload_key],
                payload_key,
            )
            self.assertEqual(response.data[payload_key], STRUCTURED_PAYLOAD[payload_key])

        detail = self.client.get(f'{NOTES_API}{note.id}/')
        self.assertEqual(detail.status_code, status.HTTP_200_OK)
        for payload_key, expected in STRUCTURED_PAYLOAD.items():
            self.assertEqual(detail.data[payload_key], expected, payload_key)

    def test_update_only_overwrites_explicitly_sent_fields(self):
        created = self._create(**STRUCTURED_PAYLOAD)
        note_id = created.data['id']

        response = self.client.put(
            f'{NOTES_API}{note_id}/',
            {
                'title': '改名后的 PDF 笔记',
                'content': '正文 v2',
                'pdfCurrentPage': 7,
            },
            format='json',
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        note = Note.objects.get(id=note_id)
        self.assertEqual(note.pdf_current_page, 7)
        for payload_key in (
            'pages',
            'strokeData',
            'viewport',
            'canvasStyle',
            'noteStyle',
            'pageStyle',
            'pdfAnnotations',
            'pdfBookmarks',
            'pdfTotalPages',
            'pdfScale',
            'currentPage',
            'totalPages',
            'file_name',
            'file_type',
            'original_file_name',
            'viewer_type',
            'original_type',
        ):
            self.assertEqual(
                response.data[payload_key],
                STRUCTURED_PAYLOAD[payload_key],
                payload_key,
            )

    def test_missing_structured_fields_serialize_as_none(self):
        created = self._create()
        self.assertEqual(created.status_code, status.HTTP_201_CREATED, created.data)

        detail = self.client.get(f'{NOTES_API}{created.data["id"]}/')
        self.assertEqual(detail.status_code, status.HTTP_200_OK)
        for payload_key in MODEL_ATTRS:
            # 关键：不能是 "None" 字符串，也不能是 0/1.0 这类会覆盖本地进度的默认值。
            self.assertIsNone(detail.data[payload_key], payload_key)
