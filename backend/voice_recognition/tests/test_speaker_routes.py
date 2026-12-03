import pytest
from django.urls import resolve


@pytest.mark.parametrize(
    ('path', 'name'),
    [
        ('/api/v1/voice-recognition/speakers/merge/', 'merge_speakers'),
        ('/api/v1/voice-recognition/speakers/rename/', 'rename_speaker'),
    ],
)
def test_fixed_speaker_actions_are_not_shadowed_by_router_detail(path, name):
    """router 的 speakers/<pk>/ 曾把 merge/rename 当 pk=merge 处理，返回 405。"""
    match = resolve(path)
    assert match.url_name == name
    assert getattr(match.func, 'actions', None) is None
