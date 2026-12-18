import uuid

from content.models import Note, NoteCategory, Tag
from content.serializers import NoteCategorySerializer, TagSerializer


def _suffix():
    return uuid.uuid4().hex[:8]


def test_category_and_tag_notes_count_reflect_real_usage():
    """AUD-H-016：分类/标签的笔记数量必须按真实引用计数。"""
    suffix = _suffix()
    category = NoteCategory(name=f'h2-cat-{suffix}')
    category.save()
    tag = Tag(name=f'h2-tag-{suffix}')
    tag.save()
    Note(
        title=f'h2-note-{suffix}',
        user_id='u-h2',
        category=category,
        tags=[tag],
    ).save()

    assert NoteCategorySerializer(category).data['notes_count'] == 1
    assert TagSerializer(tag).data['notes_count'] == 1


def test_notes_count_is_zero_for_unused_entities():
    suffix = _suffix()
    category = NoteCategory(name=f'h2-empty-cat-{suffix}')
    category.save()
    tag = Tag(name=f'h2-empty-tag-{suffix}')
    tag.save()

    assert NoteCategorySerializer(category).data['notes_count'] == 0
    assert TagSerializer(tag).data['notes_count'] == 0
