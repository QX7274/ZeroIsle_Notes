"""NA-STACK-03：管理后台与主后端必须默认连接同一个 Mongo 库。

主后端 backend/backend/settings/base.py 的默认库名是 ZeroIsle_Notes；
管理后台此前默认 zeroislenotes，双栈未显式配置时看到的是两个库。
本用例防止默认值再次漂移，并锁定 MONGO_DB_NAME 优先于旧名 MONGO_DB。
"""

import os

from django.conf import settings


def test_admin_db_name_is_exposed_consistently():
    """settings.MONGO_DB 与 MONGO_DB_NAME 必须同值（服务层仍读 MONGO_DB）。"""
    assert settings.MONGO_DB_NAME == settings.MONGO_DB


def test_admin_default_db_matches_main_backend():
    """未显式配置时，默认库名与主后端保持一致。"""
    if os.environ.get('MONGO_DB_NAME') or os.environ.get('MONGO_DB'):
        # 显式配置的环境（CI/本地 .env）不应被本用例限制。
        assert settings.MONGO_DB_NAME
        return
    assert settings.MONGO_DB_NAME == 'ZeroIsle_Notes'
