"""AUD-H-011：管理后台「同步」必须真正执行数据写入。

历史缺陷：sync/services.py 的 sync_users / sync_notes / sync_categories /
sync_tags 只是遍历游标并 `processed_count += 1`，没有任何写库动作，
接口却返回「同步完成」。页面上的「立即同步」因此是一个纯装饰按钮。

修复后这四个入口委托给 users.services.UserService 与
content.services.ContentService（两者已实现真实的 upsert）。
这里用替身锁住「确实调用了领域服务并回报其结果」这一契约。
"""

import pytest

from sync.services import SyncService


class _FakeUserService:
    def __init__(self):
        self.calls = []

    def sync_users(self, incremental=True, last_sync_time=None):
        self.calls.append((incremental, last_sync_time))
        return {"total_users": 3, "processed_users": 3}


class _FakeContentService:
    def __init__(self):
        self.calls = []

    def sync_notes(self, incremental=True, last_sync_time=None):
        self.calls.append(("notes", incremental, last_sync_time))
        return {"total_notes": 2, "processed_notes": 2}

    def sync_categories(self, incremental=True, last_sync_time=None):
        self.calls.append(("categories", incremental, last_sync_time))
        return {"total_categories": 1, "processed_categories": 1}

    def sync_tags(self, incremental=True, last_sync_time=None):
        self.calls.append(("tags", incremental, last_sync_time))
        return {"total_tags": 4, "processed_tags": 4}


@pytest.fixture()
def fake_services(monkeypatch):
    user_service = _FakeUserService()
    content_service = _FakeContentService()
    monkeypatch.setattr(
        "users.services.UserService", lambda *a, **kw: user_service
    )
    monkeypatch.setattr(
        "content.services.ContentService", lambda *a, **kw: content_service
    )
    return user_service, content_service


def test_sync_users_delegates_and_records_summary(fake_services):
    user_service, _ = fake_services

    record = SyncService().sync_users({"incremental": True})

    assert record is not None
    assert record.status == "completed"
    assert record.result_summary == {
        "total_users": 3,
        "processed_users": 3,
    }
    assert len(user_service.calls) == 1


def test_sync_notes_categories_tags_delegate(fake_services):
    _, content_service = fake_services
    service = SyncService()

    for method, key in (
        ("sync_notes", "total_notes"),
        ("sync_categories", "total_categories"),
        ("sync_tags", "total_tags"),
    ):
        record = getattr(service, method)()
        assert record.status == "completed"
        assert key in record.result_summary

    names = [call[0] for call in content_service.calls]
    assert names == ["notes", "categories", "tags"]
