#!/usr/bin/env python
"""API 契约检查器。

把客户端"实际会发出的请求路径"解析到 Django 路由，找出不可达端点。

为什么需要它：
- axios 实例 baseURL 是 ``${API_URL}/api/v1``。若端点写成绝对风格 ``/api/v1/notes``，
  axios 的 combineURLs 会拼成 ``/api/v1/api/v1/notes``（前缀翻倍）。
- 现有单测只断言"调用了某个字符串"，不验证该字符串在服务端是否存在，
  于是测试全绿、线上 404。本检查器把"服务端是否存在该路由"变成可执行断言。

用法::

    python scripts/api_contract.py                    # 人类可读报告
    python scripts/api_contract.py --json             # JSON 输出
    python scripts/api_contract.py --update-baseline  # 用当前结果覆盖基线
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
BASE = '/api/v1'
BASELINE = ROOT / 'backend' / 'tests' / 'api_contract_baseline.json'

# 路由参数占位符候选值（覆盖 int / uuid / str 等 converter）
PLACEHOLDER_VALUES = (
    '1',
    '00000000-0000-0000-0000-000000000000',
    'abc',
)

TABLE_FILES = (
    ('src/config/api.js', ROOT / 'src' / 'config' / 'api.js'),
    ('src/constants/api.js', ROOT / 'src' / 'constants' / 'api.js'),
)

SERVICE_DIR = ROOT / 'src' / 'services'
CONFIG_FILE = ROOT / 'src' / 'config' / 'api.js'

CALL_RE = re.compile(
    r"(?:instance|apiClient|client|api)\.(get|post|put|patch|delete)\(\s*['\"`](/[^'\"`]*)"
)
# 模板拼接 URL：第一个字符不是 '/'，例如 `${API_ENDPOINTS.NOTES.CATEGORIES}tree/`
TEMPLATE_CALL_RE = re.compile(
    r"(?:instance|apiClient|client|api)\.(get|post|put|patch|delete)\(\s*`([^`]*)`"
)
STRING_RE = re.compile(r"['\"`](/[^'\"`]*)['\"`]")
LINE_COMMENT_RE = re.compile(r"(?<!:)//[^\n]*")
BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.S)

FAILING = ('MISS', 'DOUBLE', 'SLASH', 'ROOT_ONLY', 'METHOD')


def bootstrap():
    """确保 Django 可用（CLI 场景）。pytest 场景下为幂等空操作。"""
    for p in (str(ROOT), str(ROOT / 'backend')):
        if p not in sys.path:
            sys.path.insert(0, p)
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'backend.settings.testing')
    import django
    from django.apps import apps

    if not apps.ready:
        django.setup()


def collect_routes():
    from django.urls import get_resolver

    leaves = []

    def walk(resolver, prefix=''):
        for p in resolver.url_patterns:
            pattern = prefix + str(p.pattern)
            if hasattr(p, 'url_patterns'):
                walk(p, pattern)
            else:
                leaves.append(pattern)

    walk(get_resolver())
    return leaves


def _strip_comments(text):
    return LINE_COMMENT_RE.sub('', BLOCK_COMMENT_RE.sub('', text))


def _read(path):
    return _strip_comments(path.read_text(encoding='utf-8', errors='ignore'))


def table_endpoints():
    """从两套端点表提取路径模板。"""
    out = []
    for label, path in TABLE_FILES:
        if not path.exists():
            continue
        for raw in sorted(set(STRING_RE.findall(_read(path)))):
            out.append((label, raw))
    return out


def _endpoint_table():
    """宽松解析 src/config/api.js 里 API_ENDPOINTS 的字符串/函数值。

    只用于把 ``${API_ENDPOINTS.A.B}`` 这类模板展开成可解析路径；无法解析的
    表达式会退化成占位符，因此不会在此处漏报。
    """
    if not CONFIG_FILE.exists():
        return {}
    text = _read(CONFIG_FILE)
    marker = text.find('export const API_ENDPOINTS')
    if marker < 0:
        return {}
    table = {}
    stack = []
    for raw_line in text[marker:].splitlines():
        line = raw_line.strip()
        if not line:
            continue
        m = re.match(r'([A-Za-z0-9_]+)\s*:\s*\{\s*$', line)
        if m:
            stack.append(m.group(1))
            continue
        if line in ('}', '},', '};'):
            if stack:
                stack.pop()
            continue
        mf = re.match(r"([A-Za-z0-9_]+)\s*:\s*\(([^)]*)\)\s*=>\s*`([^`]*)`", line)
        if mf and stack:
            table['.'.join(stack + [mf.group(1)])] = ('fn', mf.group(2), mf.group(3))
            continue
        ms = re.match(r"([A-Za-z0-9_]+)\s*:\s*'([^']*)'", line)
        if ms and stack:
            table['.'.join(stack + [ms.group(1)])] = ('str', ms.group(2), '')
    return table


def _file_constants(text):
    values = {}
    for name, value in re.findall(
        r"(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*'([^']*)'", text
    ):
        values[name] = value
    for name, value in re.findall(
        r"this\.([A-Za-z0-9_]+)\s*=\s*'([^']*)'", text
    ):
        values[name] = value
    return values


def _expand_template(raw, table, constants=None):
    constants = constants or {}

    def repl(match):
        expr = match.group(1).strip()
        m = re.match(
            r'API_ENDPOINTS\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)(?:\((.*)\))?$',
            expr,
        )
        if not m:
            plain = expr[5:] if expr.startswith('this.') else expr
            return constants.get(plain, '1')
        key = f'{m.group(1)}.{m.group(2)}'
        value = table.get(key)
        if not value:
            return '1'
        if value[0] == 'str':
            return value[1]
        params = [p.strip() for p in value[1].split(',') if p.strip()]
        args = [a.strip() for a in (m.group(3) or '').split(',') if a.strip()]
        path = value[2]
        for param, arg in zip(params, args):
            path = path.replace('${' + param + '}', '1')
        return path

    return re.sub(r'\$\{([^}]*)\}', repl, raw)


def template_endpoints():
    """收集模板拼接的调用路径并静态展开常用 API_ENDPOINTS 常量。"""
    out = []
    if not SERVICE_DIR.exists():
        return out
    table = _endpoint_table()
    for f in sorted(SERVICE_DIR.rglob('*.js')):
        if '__tests__' in f.parts or f.name.endswith('.test.js'):
            continue
        txt = _read(f)
        constants = _file_constants(txt)
        for method, raw in sorted(set(TEMPLATE_CALL_RE.findall(txt))):
            if raw.strip().startswith('/'):
                continue  # 字面量已由 literal_endpoints 覆盖
            out.append(
                (
                    str(f.relative_to(ROOT)),
                    _expand_template(raw, table, constants),
                    method.upper(),
                )
            )
    return out


def literal_endpoints():
    """从 src/services 中提取直接写在调用处的字面量路径。"""
    out = []
    if not SERVICE_DIR.exists():
        return out
    for f in sorted(SERVICE_DIR.rglob('*.js')):
        if '__tests__' in f.parts or f.name.endswith('.test.js'):
            continue
        txt = _read(f)
        for method, raw in sorted(set(CALL_RE.findall(txt))):
            out.append((str(f.relative_to(ROOT)), raw, method.upper()))
    return out


def actual_path(raw):
    """按 axios combineURLs 的语义拼接 baseURL 与请求路径。"""
    raw = raw.split('?', 1)[0].split('#', 1)[0]
    return BASE.rstrip('/') + '/' + raw.lstrip('/')


def variants(raw):
    """把 ${x} / :id / <id> 统一成占位符，再生成候选值。"""
    tmpl = re.sub(r'\$\{[^}]*\}', '{}', raw)
    tmpl = re.sub(r':[A-Za-z_][A-Za-z0-9_]*', '{}', tmpl)
    tmpl = re.sub(r'<[^>]+>', '{}', tmpl)
    return [tmpl.replace('{}', v) for v in PLACEHOLDER_VALUES]


def _resolve(ap):
    from django.urls import Resolver404, resolve

    try:
        return resolve(ap)
    except Resolver404:
        return None


def _view_class(match):
    func = match.func
    cls = getattr(func, 'view_class', None) or getattr(func, 'cls', None)
    return cls.__name__ if cls is not None else getattr(func, '__name__', '')


def _allowed_methods(match):
    """返回该路由允许的 HTTP 方法集合；无法判定时返回 None。"""
    actions = getattr(match.func, 'actions', None)
    if isinstance(actions, dict) and actions:
        return {m.lower() for m in actions}
    func = match.func
    cls = getattr(func, 'view_class', None) or getattr(func, 'cls', None)
    methods = getattr(cls, 'http_method_names', None)
    if methods:
        return {m.lower() for m in methods}
    return None


def _classify_one(raw, method=None):
    """返回 (status, resolved_view_or_None, sample_actual)。"""
    sample = actual_path(raw)
    candidates = [actual_path(v) for v in variants(raw)]

    for ap in candidates:
        match = _resolve(ap)
        if match:
            cname = _view_class(match)
            if cname in ('APIRootView', 'api_v1_root'):
                return 'ROOT_ONLY', cname, ap
            allowed = _allowed_methods(match)
            if method and allowed and method.lower() not in allowed:
                return 'METHOD', cname, ap
            return 'OK', cname, ap

    for ap in candidates:
        if not ap.endswith('/'):
            match = _resolve(ap + '/')
            if match:
                cname = _view_class(match)
                if cname in ('APIRootView', 'api_v1_root'):
                    return 'ROOT_ONLY', cname, ap + '/'
                return 'SLASH', cname, ap + '/'

    if re.match(r'^/api/v\d+/', raw):
        return 'DOUBLE', None, actual_path(raw)
    return 'MISS', None, sample


def analyze():
    bootstrap()
    entries = []
    seen = set()
    for source, raw, *rest in (
        [(s, r, None) for s, r in table_endpoints()]
        + list(literal_endpoints())
        + list(template_endpoints())
    ):
        method = rest[0] if rest else None
        key = (source, raw, method)
        if key in seen:
            continue
        seen.add(key)
        status, view, sample = _classify_one(raw, method)
        entries.append(
            {
                'source': source,
                'raw': raw,
                'actual': sample,
                'method': method,
                'status': status,
                'view': view,
            }
        )
    entries.sort(key=lambda e: (e['status'] == 'OK', e['source'], e['raw']))
    return entries


def miss_keys(entries):
    return sorted(
        f"{e['source']}::{e['raw']}" for e in entries if e['status'] in FAILING
    )


def summary(entries):
    counts = {}
    for e in entries:
        counts[e['status']] = counts.get(e['status'], 0) + 1
    counts['total'] = len(entries)
    return counts


def _print_report(entries):
    counts = summary(entries)
    print('== API contract ==')
    print('total={total} ok={OK} miss={MISS} double={DOUBLE} slash={SLASH} root_only={ROOT_ONLY}'.format(
        **{k: counts.get(k, 0) for k in ('total', 'OK', 'MISS', 'DOUBLE', 'SLASH', 'ROOT_ONLY')}
    ))
    for status in FAILING:
        rows = [e for e in entries if e['status'] == status]
        if not rows:
            continue
        print(f'\n--- {status} ({len(rows)}) ---')
        for e in rows:
            suffix = f"  [{e['method']}]" if e.get('method') else ''
            print(f"  {e['source']}  {e['raw']}{suffix}  ->  {e['actual']}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--json', action='store_true', help='输出 JSON')
    parser.add_argument('--update-baseline', action='store_true', help='覆盖基线文件')
    args = parser.parse_args(argv)

    entries = analyze()
    if args.update_baseline:
        BASELINE.write_text(
            json.dumps(miss_keys(entries), ensure_ascii=False, indent=2) + '\n',
            encoding='utf-8',
        )
        print(f'baseline updated: {len(miss_keys(entries))} entries -> {BASELINE.relative_to(ROOT)}')
        return 0

    if args.json:
        print(json.dumps({'summary': summary(entries), 'entries': entries},
                         ensure_ascii=False, indent=2))
        return 0

    _print_report(entries)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
