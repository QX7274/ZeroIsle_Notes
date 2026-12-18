"""NA-STACK-01：管理后台笔记版本恢复。

锁定的历史缺陷：详情页版本列表有「查看此版本 / 恢复此版本」两个按钮，
但既没有 onClick，后端也没有恢复端点，`noteService.restoreNoteVersion`
直接抛「暂未实现」。本文件验证恢复会改写笔记正文、生成新的当前版本、
保留历史，并拒绝缺失/跨笔记/已删除的版本。
"""

import uuid

import pytest
from django.contrib.auth.hashers import make_password
from rest_framework.test import APIClient

from content.models import Note, NoteVersion
from users.models import UserProfile


def _suffix():
    return uuid.uuid4().hex[:8]


def _user(**kwargs):
    suffix = _suffix()
    user = UserProfile(
        username=f'vr-{suffix}', email=f'vr-{suffix}@example.com', **kwargs
    )
    user.save()
    return user


@pytest.fixture(scope='module')
def client():
    admin = _user(is_staff=True)
    UserProfile.objects(id=admin.id).update(password=make_password('Passw0rd!23'))
    api = APIClient()
    resp = api.post(
        '/api/auth/login/',
        {'username': admin.username, 'password': 'Passw0rd!23'},
        format='json',
    )
    assert resp.status_code == 200, resp.data
    api.credentials(HTTP_AUTHORIZATION='Bearer ' + resp.data['data']['access'])
    return api


def _note_with_versions():
    author = _user()
    note = Note(
        title='当前标题', content='当前正文', user=author, is_public=True
    )
    note.save()
    v1 = NoteVersion(
        note=note,
        user=author,
        title='历史标题',
        content='历史正文',
        description='第一版',
        version_number=1,
        is_current=False,
    )
    v1.save()
    v2 = NoteVersion(
        note=note,
        user=author,
        title='当前标题',
        content='当前正文',
        description='第二版',
        version_number=2,
        is_current=True,
    )
    v2.save()
    return note, v1, v2


def test_restore_overwrites_note_and_creates_new_current_version(client):
    note, v1, v2 = _note_with_versions()

    resp = client.post(
        f'/api/content/notes/{note.id}/restore_version/',
        {'version_id': str(v1.id)},
        format='json',
    )

    assert resp.status_code == 201, resp.data
    assert resp.data['version'] == 3
    assert resp.data['is_current'] is True
    assert resp.data['content'] == '历史正文'

    note.reload()
    assert note.title == '历史标题'
    assert note.content == '历史正文'

    v2.reload()
    assert v2.is_current is False
    restored = NoteVersion.objects.get(id=resp.data['id'])
    assert restored.description == '从版本 1 恢复'
    assert str(restored.restored_from.id) == str(v1.id)


def test_restore_requires_existing_version_of_same_note(client):
    note, _v1, _v2 = _note_with_versions()

    missing = client.post(
        f'/api/content/notes/{note.id}/restore_version/', {}, format='json'
    )
    assert missing.status_code == 400

    other_note, other_v1, _ = _note_with_versions()
    cross = client.post(
        f'/api/content/notes/{note.id}/restore_version/',
        {'version_id': str(other_v1.id)},
        format='json',
    )
    assert cross.status_code == 404

    invalid = client.post(
        f'/api/content/notes/{note.id}/restore_version/',
        {'version_id': 'not-a-uuid'},
        format='json',
    )
    assert invalid.status_code == 404


def test_deleted_version_cannot_be_restored(client):
    note, v1, _v2 = _note_with_versions()
    v1.is_deleted = True
    v1.save()

    resp = client.post(
        f'/api/content/notes/{note.id}/restore_version/',
        {'version_id': str(v1.id)},
        format='json',
    )

    assert resp.status_code == 400
    note.reload()
    assert note.content == '当前正文'
