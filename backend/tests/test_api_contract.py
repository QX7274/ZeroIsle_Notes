"""契约门禁：防止新增"客户端调用了、但服务端不存在"的端点。

背景
----
现有单测常只断言"调用了某个字符串"，并不校验该字符串在服务端是否存在，
于是出现"Jest 全绿、线上 404"。本门禁把服务端路由解析做成可执行断言。

策略：棘轮（ratchet）
--------------------
当前已知缺陷记录在 ``backend/tests/api_contract_baseline.json``：
- 新增不可达端点 → 本测试失败（必须修路径或补后端路由）；
- 修复后 → 用 ``python -X utf8 scripts/api_contract.py --update-baseline`` 收缩基线。

运行：``python -X utf8 -m pytest -q backend/tests/test_api_contract.py``
"""
import importlib.util
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
BASELINE = ROOT / 'backend' / 'tests' / 'api_contract_baseline.json'


def _load_checker():
    spec = importlib.util.spec_from_file_location(
        'api_contract', ROOT / 'scripts' / 'api_contract.py'
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_no_new_unreachable_endpoints():
    checker = _load_checker()
    current = set(checker.miss_keys(checker.analyze()))
    baseline = set(json.loads(BASELINE.read_text(encoding='utf-8')))

    new = sorted(current - baseline)
    assert not new, (
        '新增了客户端调用但服务端不存在的端点（请修路径，或确认后端已实现后再更新基线）:\n'
        + '\n'.join(f'  {item}' for item in new)
    )
