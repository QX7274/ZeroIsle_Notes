"""
MongoDB 复合索引规格（纯数据，便于单测与 init 脚本复用）。

背景：笔记列表/同步/回收站等高频查询均以 user + is_deleted 过滤并按时间排序；
此前 `mongodb_init.py` 只建立单字段索引，组合过滤与排序仍需扫描较多文档。
这里集中声明复合索引，由 `mongodb_init.create_collections_and_indexes` 应用。
"""

ASCENDING = 1
DESCENDING = -1

NOTE_INDEX_SPECS = (
    {
        'name': 'note_user_active_updated',
        'keys': [('user', ASCENDING), ('is_deleted', ASCENDING), ('updated_at', DESCENDING)],
    },
    {
        'name': 'note_user_active_created',
        'keys': [('user', ASCENDING), ('is_deleted', ASCENDING), ('created_at', DESCENDING)],
    },
    {
        'name': 'note_user_active_favorite_updated',
        'keys': [
            ('user', ASCENDING),
            ('is_deleted', ASCENDING),
            ('is_favorite', ASCENDING),
            ('updated_at', DESCENDING),
        ],
    },
    {
        'name': 'note_user_active_archived_updated',
        'keys': [
            ('user', ASCENDING),
            ('is_deleted', ASCENDING),
            ('is_archived', ASCENDING),
            ('updated_at', DESCENDING),
        ],
    },
    {
        'name': 'note_user_category_active_updated',
        'keys': [
            ('user', ASCENDING),
            ('category', ASCENDING),
            ('is_deleted', ASCENDING),
            ('updated_at', DESCENDING),
        ],
    },
    {
        'name': 'note_user_tags_active',
        'keys': [('user', ASCENDING), ('tags', ASCENDING), ('is_deleted', ASCENDING)],
    },
    {
        'name': 'note_user_deleted_deleted_at',
        'keys': [('user', ASCENDING), ('is_deleted', ASCENDING), ('deleted_at', DESCENDING)],
    },
    {
        'name': 'note_user_sync_cursor',
        'keys': [('user', ASCENDING), ('updated_at', ASCENDING), ('_id', ASCENDING)],
    },
    {
        'name': 'note_public_active_updated',
        'keys': [
            ('is_public', ASCENDING),
            ('is_deleted', ASCENDING),
            ('updated_at', DESCENDING),
        ],
    },
)


def apply_note_indexes(collection):
    """在 notes 集合上创建全部复合索引，返回索引名列表。"""
    created = []
    for spec in NOTE_INDEX_SPECS:
        collection.create_index(spec['keys'], name=spec['name'])
        created.append(spec['name'])
    return created
