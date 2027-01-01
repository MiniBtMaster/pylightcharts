"""测试风格棘轮：桌面测试的「源码字符串断言」只减不增 ✓

规则见 `tests/source_reading_baseline.txt` 与 `scripts/test_style_audit.py`。
新功能请写**行为测试**（假 feed / 假客户端 / 假 request_json），不要
`assert "xxx" in app.py` —— 那只是锁死实现文本，抓不到行为回归。
"""
from __future__ import annotations

import importlib.util
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]


def _audit():
    path = ROOT / 'scripts' / 'test_style_audit.py'
    spec = importlib.util.spec_from_file_location('test_style_audit', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_no_new_source_reading_tests():
    module = _audit()
    added = module.new_offenders()
    assert not added, (
        '新增了「读源码字符串」的 desk 测试：' + ', '.join(added)
        + '。请改成行为测试（假 feed / 假客户端），'
        '或运行 python scripts/test_style_audit.py --write 前先确认')


def test_baseline_is_sorted_and_unique():
    module = _audit()
    names = module.baseline()
    assert names == sorted(set(names))
