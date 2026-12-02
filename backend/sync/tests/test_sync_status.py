"""sync 状态探活端点测试（GET /api/v1/sync/status/）。"""


def test_sync_status_returns_ok(api_client):
    response = api_client.get('/api/v1/sync/status/')

    assert response.status_code == 200
    payload = response.json()
    assert payload['code'] == 0
    assert payload['message'] == 'success'
    assert payload['data']['status'] == 'ok'
    assert payload['data']['service'] == 'sync'


def test_sync_status_is_read_only(api_client):
    response = api_client.post('/api/v1/sync/status/')

    assert response.status_code == 405