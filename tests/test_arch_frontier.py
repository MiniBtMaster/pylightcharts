"""搬迁成本计算器（`scripts/arch_frontier.py`）✓

用一个小假模块验证"传递闭包 + 行数占比"算得对；
再对真实 `minibt/utils.py` 断言"account 集群是一整块"（防止有人把它当小件搬 ✗）。
"""
from __future__ import annotations

import importlib.util
import pathlib
import subprocess
import sys

import pytest

REPO = pathlib.Path(__file__).resolve().parents[1]


def _load():
    spec = importlib.util.spec_from_file_location(
        'arch_frontier', REPO / 'scripts' / 'arch_frontier.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)          # type: ignore[union-attr]
    return module


SAMPLE = '''
A_LIMIT = 10


class Part:
    def use(self):
        return helper_one()


class Core:
    def __init__(self):
        self.part = Part()
        self.cfg = Settings()

    def go(self):
        return A_LIMIT + helper_two()


def helper_one():
    return 1


def helper_two():
    return 2


class Settings:
    value = 3


def standalone():
    return 42
'''


def test_index_and_closure_math(tmp_path):
    frontier = _load()
    source = SAMPLE
    info = frontier.index(source)
    assert 'Core' in info and 'Settings' in info
    data = frontier.report(info, ['Core'], source.count(chr(10)) + 1)
    # Core → Part → helper_one；Core → Settings；Core → helper_two / A_LIMIT
    assert set(data['names']) == {'Core', 'Part', 'Settings', 'helper_one',
                                  'helper_two', 'A_LIMIT'}
    assert 'standalone' not in data['names']
    assert data['lines'] > 0 and 0 < data['percent'] <= 100


def test_small_piece_has_small_closure(tmp_path):
    frontier = _load()
    info = frontier.index(SAMPLE)
    data = frontier.report(info, ['Settings'], SAMPLE.count(chr(10)) + 1)
    assert data['names'] == ['Settings']


def test_cli_json(tmp_path, capsys):
    script = REPO / 'scripts' / 'arch_frontier.py'
    completed = subprocess.run(
        [sys.executable, str(script), '--start', 'Broker', '--json',
         '--file', str(REPO / 'minibt' / '_parts' / 'account.py')],
        capture_output=True, text=True, encoding='utf-8', errors='replace',
        check=False, timeout=120)
    assert completed.returncode == 0, completed.stderr[-500:]
    import json

    data = json.loads(completed.stdout)
    # account.py 内部：Broker 的闭包就是交易内核那几个人 ✓
    assert data['count'] >= 5


def test_account_module_is_self_contained():
    """`_parts/account.py` 里 `Base/Broker/BtAccount` 闭包**自洽**：

    * 包含交易内核的 9 个名字（`Base/Broker/BtAccount/TqObjs/Orders/...`）；
    * **不包含** 数据集 / 样式（它们已各自独立成模块 ✓）。
    """
    frontier = _load()
    source = (REPO / 'minibt' / '_parts' / 'account.py').read_text(encoding='utf-8')
    info = frontier.index(source)
    data = frontier.report(info, ['Base', 'Broker', 'BtAccount'],
                           source.count(chr(10)) + 1)
    assert data['count'] >= 5, data['count']
    for name in ('Base', 'Broker', 'BtAccount'):
        assert name in data['names'], name
    # 数据集 / 样式已经不在这个模块里了 ✓
    for name in ('DataSetBase', 'Quotes', 'TradeStyle', 'Config'):
        assert name not in data['names'], name


def test_utils_is_not_the_owner_anymore():
    """`Base/Broker/BtAccount` 的**定义**已经不在 utils（只剩再导出）✓"""
    frontier = _load()
    source = (REPO / 'minibt' / 'utils.py').read_text(encoding='utf-8')
    info = frontier.index(source)
    for name in ('Base', 'Broker', 'BtAccount', 'DataSetBase', 'Config',
                 'Gui', 'BASE_DIR'):
        assert name not in info, f'{name} 还在 utils 顶层定义'
