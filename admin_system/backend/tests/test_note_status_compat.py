"""NA-STACK-02：管理后台 Note 与主后端 notes 字段兼容层回归。

主后端（backend/notes）的笔记没有 status/user_id/username，状态由
is_public/is_archived/is_deleted 表达，作者在 user 引用上。管理后台
若继续只读写自己的历史字段，就会出现「列表状态全是空、筛选查不到、
发布/归档动作对主 App 无效」。本文件锁定兼容层的行为。
"""

from types import SimpleNamespace

from content.models import Note
from content.serializers import NoteListSerializer, NoteUpdateSerializer
from content.views import (
    NoteViewSet,
    _filter_notes_by_status,
    _note_status_flags,
)
from users.models import UserProfile

import uuid


def _suffix():
    return uuid.uuid4().hex[:8]


def _make_user():
    suffix = _suffix()
    user = UserProfile(username=f'ns-{suffix}', email=f'ns-{suffix}@example.com')
    user.save()
    return user


class _FakeContentService:
    """替身：避免触发真实 pymongo 连接（测试环境只有 mongomock）。"""

    def __init__(self):
        self.calls = []

    def update_note_in_main_app(self, note_id, note_data):
        self.calls.append((note_id, note_data))
        return True


def test_main_app_note_serializes_resolved_status_and_author():
    """主 App 写的笔记（无 status/user_id/username）要能正确展示。"""
    user = _make_user()
    note = Note(title=f'ns-main-{_suffix()}', user=user, is_public=True)
    note.save()

    data = NoteListSerializer(note).data
    assert data['status'] == 'published'
    assert data['status_display'] == '已发布'
    assert data['user_id'] == str(user.id)
    assert data['username'] == user.username


def test_legacy_fields_still_take_priority():
    """历史数据里的 status/user_id/username 优先，升级不改变既有展示。"""
    note = Note(
        title=f'ns-legacy-{_suffix()}',
        user_id='legacy-user',
        username='旧用户',
        status='archived',
        is_public=True,
    )
    note.save()

    data = NoteListSerializer(note).data
    assert data['status'] == 'archived'
    assert data['status_display'] == '已归档'
    assert data['user_id'] == 'legacy-user'
    assert data['username'] == '旧用户'


def test_status_flags_are_exclusive_for_main_app():
    """发布/草稿/归档/删除要映射到互斥的真实字段。"""
    assert _note_status_flags('published') == {
        'is_public': True,
        'is_archived': False,
        'is_deleted': False,
    }
    assert _note_status_flags('draft') == {
        'is_public': False,
        'is_archived': False,
        'is_deleted': False,
    }
    assert _note_status_flags('archived') == {
        'is_archived': True,
        'is_deleted': False,
    }
    assert _note_status_flags('deleted') == {'is_deleted': True}
    assert _note_status_flags('unknown') == {}


def test_filter_matches_resolved_status_exactly():
    """四个状态筛选互不重叠，且与 resolved_status 的优先级一致。"""
    user = _make_user()
    prefix = f'ns-filter-{_suffix()}-'
    notes = {
        'draft': Note(title=prefix + 'draft', user=user).save(),
        'published': Note(title=prefix + 'published', user=user, is_public=True).save(),
        'archived': Note(title=prefix + 'archived', user=user, is_archived=True).save(),
        'archived_public': Note(
            title=prefix + 'archived-public', user=user, is_archived=True, is_public=True
        ).save(),
        'deleted': Note(title=prefix + 'deleted', user=user, is_deleted=True).save(),
        'legacy_published': Note(
            title=prefix + 'legacy-published', user=user, status='published'
        ).save(),
    }
    scoped = Note.objects.filter(title__startswith=prefix)

    expected = {
        'draft': {notes['draft'].title},
        'published': {notes['published'].title, notes['legacy_published'].title},
        'archived': {notes['archived'].title, notes['archived_public'].title},
        'deleted': {notes['deleted'].title},
    }
    for status_value, titles in expected.items():
        got = {note.title for note in _filter_notes_by_status(scoped, status_value)}
        assert got == titles, status_value


def test_user_filter_accepts_main_app_reference():
    """GET /notes/?userId=<uuid> 要能命中主 App 的 user 引用。"""
    user = _make_user()
    prefix = f'ns-user-{_suffix()}-'
    mine = Note(title=prefix + 'mine', user=user).save()
    Note(title=prefix + 'other', user_id='someone-else').save()

    view = NoteViewSet()
    view.request = SimpleNamespace(query_params={'userId': str(user.id)})
    got = {note.title for note in view.get_queryset() if note.title.startswith(prefix)}
    assert got == {mine.title}


def test_batch_update_status_writes_main_app_fields(monkeypatch):
    """批量改状态必须同时落到 is_* 字段，并同步给主 App。"""
    note = Note(title=f'ns-batch-{_suffix()}', user_id='batch-user').save()
    fake = _FakeContentService()
    monkeypatch.setattr('content.views.content_service', fake)

    view = NoteViewSet()
    view.request = SimpleNamespace(user='tester')
    request = SimpleNamespace(
        user='tester', data={'note_ids': [str(note.id)], 'status': 'archived'}
    )
    response = view.batch_update_status(request)

    assert response.data['updated_count'] == 1
    note.reload()
    assert note.status is None
    assert note.resolved_status == 'archived'
    assert note.is_archived is True
    assert note.is_deleted is False

    assert len(fake.calls) == 1
    synced = fake.calls[0][1]
    assert synced['is_archived'] is True
    assert synced['is_deleted'] is False
    # 主 App 不认识 status，不能再写回共享 notes 文档
    assert 'status' not in synced


def test_update_sync_payload_has_no_display_only_fields(monkeypatch):
    """更新同步不能把 status_display 等展示字段写进主 App 的共享文档。"""
    note = Note(title=f'ns-update-{_suffix()}', user_id='update-user').save()
    fake = _FakeContentService()
    monkeypatch.setattr('content.views.content_service', fake)

    serializer = NoteUpdateSerializer(
        note, data={'title': 'ns-updated', 'status': 'published'}, partial=True
    )
    assert serializer.is_valid(), serializer.errors

    view = NoteViewSet()
    view.request = SimpleNamespace(user='tester')
    view.perform_update(serializer)

    note.reload()
    assert note.status is None
    assert note.resolved_status == 'published'
    assert note.is_public is True
    assert note.is_archived is False
    assert note.is_deleted is False

    assert len(fake.calls) == 1
    synced = fake.calls[0][1]
    for dirty_key in (
        'status', 'status_display', 'category_name', 'tags_list', 'user_id', 'username'
    ):
        assert dirty_key not in synced
