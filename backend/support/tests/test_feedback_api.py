import pytest
from rest_framework.test import APIClient

from support.mongodb_models import SupportFeedback


class FakeUser:
    """轻量认证用户：避免触发 Django User post_save 创建 MongoUser 的 UUID 编码问题。"""

    is_authenticated = True
    is_active = True

    def __init__(self):
        self.id = 'feedback-test-user'
        self.pk = self.id
        self.username = 'feedback_user'


@pytest.fixture(autouse=True)
def clean_feedback():
    SupportFeedback.objects.delete()
    yield


@pytest.fixture
def api_client():
    client = APIClient()
    client.force_authenticate(user=FakeUser())
    return client


@pytest.mark.django_db
def test_submit_feedback_persists(api_client):
    response = api_client.post(
        '/api/v1/support/feedback/',
        {'type': 'bug', 'content': '导入 PDF 后闪退', 'contact': 'a@b.com'},
        format='json',
    )
    assert response.status_code == 201
    assert response.data['success'] is True
    saved = SupportFeedback.objects.get(user_id='feedback-test-user')
    assert saved.feedback_type == 'bug'
    assert saved.content == '导入 PDF 后闪退'
    assert saved.contact == 'a@b.com'


@pytest.mark.django_db
def test_submit_feedback_rejects_empty_content(api_client):
    response = api_client.post('/api/v1/support/feedback/', {'content': '  '}, format='json')
    assert response.status_code == 400
    assert SupportFeedback.objects.count() == 0
