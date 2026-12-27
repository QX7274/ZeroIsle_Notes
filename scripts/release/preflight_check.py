#!/usr/bin/env python3
"""ZeroIsle Notes 发布前预检（不打印任何密钥值）。

检查两类内容：
1. 仓库静态门禁：禁止提交的敏感文件、环境变量契约、发布门禁文档状态等；
2. 外部环境就绪度：生产环境变量、release 签名变量、生产 Compose 配置、设备/原生构建证据。

用法：
  python3 scripts/release/preflight_check.py
  python3 scripts/release/preflight_check.py --json
  python3 scripts/release/preflight_check.py --allow-blocked   # 仅因 BLOCKED 时不返回非零

状态：PASS / FAIL / BLOCKED / INFO。存在 FAIL 或（未给 --allow-blocked 时的）BLOCKED 返回 1。
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]

SENSITIVE_PATTERNS = (
    re.compile(r"(^|/)\.env($|\.)"),
    re.compile(r"\.(keystore|jks|p12)$", re.IGNORECASE),
    re.compile(r"(^|/)google-services\.json$"),
)
ALLOWED_EXAMPLE = re.compile(r"\.env\.example$|\.env\..*\.example$")

REQUIRED_BACKEND_ENV = (
    "DJANGO_SECRET_KEY",
    "MONGO_URI",
    "MONGO_DB_NAME",
)
REQUIRED_RELEASE_SIGNING_ENV = (
    "ZEROISLE_RELEASE_STORE_FILE",
    "ZEROISLE_RELEASE_STORE_PASSWORD",
    "ZEROISLE_RELEASE_KEY_ALIAS",
    "ZEROISLE_RELEASE_KEY_PASSWORD",
)
REQUIRED_EXAMPLE_KEYS = (
    (".env.example", "ZEROISLE_DEV_PASSWORD"),
    ("backend/.env.example", "ZEROISLE_DEV_USER_PASSWORD"),
)


def run_git_ls_files() -> list[str] | None:
    try:
        out = subprocess.check_output(
            ["git", "ls-files"], cwd=ROOT, stderr=subprocess.DEVNULL
        )
        return [line for line in out.decode("utf-8", "replace").splitlines() if line]
    except Exception:
        return None


def add(results: list, name: str, status: str, detail: str) -> None:
    results.append({"name": name, "status": status, "detail": detail})


def check_tracked_secrets(results: list) -> None:
    files = run_git_ls_files()
    if files is None:
        add(results, "tracked_secret_files", "BLOCKED", "当前目录不是 git 仓库，无法检查已跟踪文件")
        return
    offenders = [
        path
        for path in files
        if not ALLOWED_EXAMPLE.search(path)
        and any(pattern.search(path) for pattern in SENSITIVE_PATTERNS)
    ]
    if offenders:
        add(results, "tracked_secret_files", "FAIL", "发现敏感文件被跟踪: " + ", ".join(offenders[:10]))
    else:
        add(results, "tracked_secret_files", "PASS", "未发现被跟踪的 .env/keystore/google-services.json")


def check_env_contract(results: list) -> None:
    missing = []
    for rel, key in REQUIRED_EXAMPLE_KEYS:
        path = ROOT / rel
        if not path.is_file():
            missing.append(rel)
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        # 仅要求契约示例文件中出现变量名（值必须为空/示例，不校验秘密）。
        if key not in text:
            missing.append(f"{rel}:{key}")
    if missing:
        add(results, "env_example_contract", "FAIL", "示例环境变量契约缺失: " + ", ".join(missing))
    else:
        add(results, "env_example_contract", "PASS", "示例文件包含开发密码环境变量契约")


def check_production_env(results: list) -> None:
    missing = [key for key in REQUIRED_BACKEND_ENV if not os.environ.get(key)]
    debug = os.environ.get("DEBUG", "").strip().lower()
    if debug not in ("", "false", "0", "no"):
        add(results, "production_env", "FAIL", "DEBUG 必须为 False/未设置")
        return
    env_file = ROOT / ".env.production"
    if missing:
        hint = "缺少环境变量: " + ", ".join(missing)
        if not env_file.is_file():
            hint += "；且未找到 .env.production"
        add(results, "production_env", "BLOCKED", hint)
        return
    secret = os.environ.get("DJANGO_SECRET_KEY", "")
    insecure = {"django-insecure-zeroislenotes-dev-only", "dev-secret", "change-me"}
    if len(secret) < 32 or secret in insecure:
        add(results, "production_env", "FAIL", "DJANGO_SECRET_KEY 过短或使用了已知开发占位值")
        return
    add(results, "production_env", "PASS", "生产后端必需环境变量已提供（值不输出）")


def check_release_signing(results: list) -> None:
    missing = [key for key in REQUIRED_RELEASE_SIGNING_ENV if not os.environ.get(key)]
    if missing:
        add(
            results,
            "release_signing",
            "BLOCKED",
            "未提供 Android release 签名变量: " + ", ".join(missing),
        )
        return
    store_file = os.environ.get("ZEROISLE_RELEASE_STORE_FILE", "")
    if not os.path.isfile(store_file):
        add(results, "release_signing", "FAIL", "ZEROISLE_RELEASE_STORE_FILE 指向的 keystore 不存在")
        return
    add(results, "release_signing", "PASS", "Android release 签名变量与 keystore 路径存在")


def check_release_gate(results: list) -> None:
    path = ROOT / "docs" / "发布门禁报告.md"
    if not path.is_file():
        add(results, "release_gate_document", "FAIL", "缺少 docs/发布门禁报告.md")
        return
    text = path.read_text(encoding="utf-8", errors="replace")
    match = re.search(r"当前结论[：:]\s*`?([A-Z_]+)`?", text)
    conclusion = match.group(1) if match else "UNKNOWN"
    if conclusion == "READY":
        add(results, "release_gate_document", "PASS", "文档门禁结论: READY")
    else:
        add(
            results,
            "release_gate_document",
            "BLOCKED",
            f"文档门禁结论: {conclusion}（需真实设备/生产证据后才能改为 READY）",
        )


def check_production_settings(results: list) -> None:
    production = ROOT / "backend" / "backend" / "settings" / "production.py"
    if not production.is_file():
        add(results, "production_settings", "FAIL", "缺少生产 settings 文件")
        return
    text = production.read_text(encoding="utf-8", errors="replace")
    checks = [
        ("DEBUG 固定 False", "DEBUG = False" in text),
        ("SECRET_KEY 环境注入", "DJANGO_SECRET_KEY" in text),
        ("HSTS/SSL 重定向", "SECURE_SSL_REDIRECT = True" in text),
    ]
    failed = [name for name, ok in checks if not ok]
    if failed:
        add(results, "production_settings", "FAIL", "生产配置缺少: " + ", ".join(failed))
    else:
        add(results, "production_settings", "PASS", "生产配置静态安全项齐全")


def check_evidence(results: list) -> None:
    evidence_dir = ROOT / ".local" / "android-evidence"
    count = 0
    if evidence_dir.is_dir():
        count = sum(1 for _ in evidence_dir.rglob("*") if _.is_file())
    if count > 0:
        add(results, "android_evidence_files", "INFO", f".local/android-evidence 中有 {count} 个文件")
    else:
        add(
            results,
            "android_evidence_files",
            "BLOCKED",
            "未发现 .local/android-evidence 设备证据文件",
        )
    if (ROOT / "ios" / "Pods").is_dir():
        add(results, "ios_pods", "INFO", "ios/Pods 存在；仍需 xcodebuild/签名构建验证")
    else:
        add(results, "ios_pods", "BLOCKED", "ios/Pods 未安装；iOS 构建未准备")


def main() -> int:
    parser = argparse.ArgumentParser(description="ZeroIsle Notes release preflight")
    parser.add_argument("--json", action="store_true", help="输出 JSON")
    parser.add_argument(
        "--allow-blocked",
        action="store_true",
        help="仅在存在 FAIL 时返回非零（BLOCKED 视为外部未就绪）",
    )
    args = parser.parse_args()

    results: list[dict] = []
    check_tracked_secrets(results)
    check_env_contract(results)
    check_production_env(results)
    check_release_signing(results)
    check_release_gate(results)
    check_production_settings(results)
    check_evidence(results)

    counts = {
        "PASS": sum(1 for item in results if item["status"] == "PASS"),
        "FAIL": sum(1 for item in results if item["status"] == "FAIL"),
        "BLOCKED": sum(1 for item in results if item["status"] == "BLOCKED"),
        "INFO": sum(1 for item in results if item["status"] == "INFO"),
    }
    report = {"summary": counts, "checks": results}

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        for item in results:
            print(f"[{item['status']}] {item['name']}: {item['detail']}")
        print(
            f"\n汇总: PASS={counts['PASS']} FAIL={counts['FAIL']} "
            f"BLOCKED={counts['BLOCKED']} INFO={counts['INFO']}"
        )

    if counts["FAIL"] > 0:
        return 1
    if counts["BLOCKED"] > 0 and not args.allow_blocked:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
