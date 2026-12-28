"""MongoDB 复合索引规格测试（纯单元测试，不连接真实 MongoDB）。"""
from pathlib import Path

from common.mongo_indexes import (
    ASCENDING,
    DESCENDING,
    NOTE_INDEX_SPECS,
    apply_note_indexes,
)


def test_note_index_specs_have_unique_names_and_required_patterns():
    names = [spec['name'] for spec in NOTE_INDEX_SPECS]
    assert len(names) == len(set(names))
    key_sets = {tuple(spec['keys']) for spec in NOTE_INDEX_SPECS}

    # 笔记列表：用户 + 未删除 + 更新时间倒序
    assert (
        ('user', ASCENDING),
        ('is_deleted', ASCENDING),
        ('updated_at', DESCENDING),
    ) in key_sets
    # 收藏/归档/分类筛选
    assert (
        ('user', ASCENDING),
        ('is_deleted', ASCENDING),
        ('is_favorite', ASCENDING),
        ('updated_at', DESCENDING),
    ) in key_sets
    assert (
        ('user', ASCENDING),
        ('is_deleted', ASCENDING),
        ('is_archived', ASCENDING),
        ('updated_at', DESCENDING),
    ) in key_sets
    assert (
        ('user', ASCENDING),
        ('category', ASCENDING),
        ('is_deleted', ASCENDING),
        ('updated_at', DESCENDING),
    ) in key_sets
    # 同步增量游标：user + updated_at + _id 升序
    assert (
        ('user', ASCENDING),
        ('updated_at', ASCENDING),
        ('_id', ASCENDING),
    ) in key_sets


def test_apply_note_indexes_calls_create_index_for_each_spec():
    calls = []

    class FakeCollection:
        def create_index(self, keys, **options):
            calls.append((keys, options))

    created = apply_note_indexes(FakeCollection())
    assert created == [spec['name'] for spec in NOTE_INDEX_SPECS]
    assert len(calls) == len(NOTE_INDEX_SPECS)
    assert calls[0][1]['name'] == 'note_user_active_updated'


def test_mongodb_init_uses_compound_note_indexes():
    source = Path(__file__).resolve().parents[1] / 'mongodb_init.py'
    text = source.read_text(encoding='utf-8')
    assert 'apply_note_indexes(notes)' in text
