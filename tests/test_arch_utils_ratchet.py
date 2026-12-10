"""`utils.py` **不许再变大**（棘轮）：新代码请放到 `minibt/_parts/*` ✓

拆不动的那部分（`Base` / `Broker` / `BtAccount` / 样式 / 数据集）是一个
2,699 行、30 个名字的强连通块（见 `scripts/arch_frontier.py`），
1.4.0 不动它；但**不能再往里加东西**了 —— 否则这个文件只会越来越大。

改这一行（`MAX_LINES`）的唯一合法场景：**你把它拆小了**（往小改），
想加东西 → 请加到 `minibt/_parts/<主题>.py`，再在 utils 里再导出。
"""
from __future__ import annotations

from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
UTILS = REPO / 'minibt' / 'utils.py'
PARTS = REPO / 'minibt' / '_parts'

#: 当前行数（2026-11-24，拆完 paths/timing/options 之后）
MAX_LINES = 6955


def test_utils_does_not_grow():
    lines = UTILS.read_text(encoding='utf-8').count('\n') + 1
    assert lines <= MAX_LINES, (
        f'minibt/utils.py 已经 {lines} 行（上限 {MAX_LINES}）。'
        '新代码请放到 minibt/_parts/<主题>.py，再在 utils 里再导出 ✓')


#: `_parts/*` 单文件上限。`account.py`（交易内核：Base/Broker/BtAccount）是
#: **一个强连通块**（闭包 = 自己人 9 个名字 / 1,789 行），再拆会把
#: `Base` 的类属性缓存撕成两份 → 所以给它单独放宽，其余仍按 900 卡 ✓
LIMIT_PER_PART = 900
LIMIT_PER_PART_EXCEPTIONS = {'account.py': 1_900}


def test_parts_modules_exist_and_are_small():
    """`_parts/*` 的每个模块都应该"小而专"（超过上限就该再拆）✓"""
    assert PARTS.is_dir()
    modules = sorted(PARTS.glob('*.py'))
    assert len(modules) >= 5, [item.name for item in modules]
    for module in modules:
        lines = module.read_text(encoding='utf-8').count('\n') + 1
        limit = LIMIT_PER_PART_EXCEPTIONS.get(module.name, LIMIT_PER_PART)
        assert lines <= limit, (
            f'{module.name} 有 {lines} 行（上限 {limit}），该继续拆了')


def test_utils_reexports_parts_public_api():
    """`_parts` 里对外的名字，`utils` 必须仍然能 import（永不破坏）✓"""
    import importlib

    utils = importlib.import_module('minibt.utils')
    for module_name in ('paths', 'timing', 'options', 'checks'):
        module = importlib.import_module(f'minibt._parts.{module_name}')
        for name in getattr(module, '__all__', ()):
            assert hasattr(utils, name), f'{module_name}.{name} 没在 utils 里再导出'
