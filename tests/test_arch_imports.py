"""架构护栏：**底层模块不许在顶层依赖上层**；每个模块都要能**单独导入** ✓

背景（历史债，2026-11-24 清理）：
* `minibt/logger.py` 曾在**模块顶层** `from .strategy.strategy import Strategy`
  （只为类型注解）→ logger 依赖整个 strategy 包；
* `minibt/indicators/tradingview.py` 曾在顶层 `from ..stop import BtStop` →
  `stop → indicators → tradingview → stop` 循环，全靠 `minibt/__init__.py`
  的导入顺序侥幸成立（清掉 logger 那条边后立刻炸了 ✗）。
"""
from __future__ import annotations

import ast
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
PACKAGE = REPO / 'minibt'

#: 这些"底座"模块**不允许**在模块顶层 import 上层子包（只能 TYPE_CHECKING / 函数内）
BASE_FILES = {
    'logger.py': ('strategy', 'indicators', 'bt', 'btplot', 'elegantrl',
                  'stock_api', 'desk'),
    'utils.py': ('strategy', 'bt', 'btplot', 'elegantrl', 'stock_api', 'desk',
                 'signals'),
    # ★ ③ 完成后：`render.py` 是叶子，utils 只能通过它拿渲染函数 ✓
    'signals.py': ('strategy', 'indicators', 'bt', 'btplot', 'desk'),
}

#: 所有顶层模块（子包取 `__init__` 所在那一层）都要能**单独 import**
MODULES = (
    'minibt.utils', 'minibt.logger', 'minibt.signals', 'minibt.constant',
    'minibt.other', 'minibt.core', 'minibt.data', 'minibt.stop',
    'minibt.indicators', 'minibt.strategy', 'minibt.tradingsymtem',
    'minibt.bt', 'minibt.btplot', 'minibt.packs', 'minibt.qt',
    'minibt.render', 'minibt.lab', 'minibt.lab.metrics', 'minibt.lab.factor',
    'minibt.lab.walkforward', 'minibt.lab.scan', 'minibt.lab.ledger',
    'minibt.lab.gates', 'minibt.lab.panel', 'minibt.lab.expr',
    'minibt.lab.expr_ops', 'minibt.lab.features',
    'minibt.lab.panel_factor', 'minibt.lab.report',
    'minibt.lab.portfolio', 'minibt.lab.models', 'minibt.lab.rl_env',
    'minibt.lab.allocation',
    'minibt.lab.rl_train',
    'minibt.lab.workflow', 'minibt._parts.paths',
    'minibt._parts.account', 'minibt._parts.datasets',
    'minibt._parts.styles',
    'minibt.desk.app', 'minibt.desk.lab_api',
)


def _toplevel_imports(path: Path) -> list[tuple[str, int]]:
    """模块**顶层**（不在函数 / 类方法里、不在 TYPE_CHECKING 里）的 minibt 导入 ✓"""
    try:
        tree = ast.parse(path.read_text(encoding='utf-8'))
    except SyntaxError:                                    # pragma: no cover
        return []
    found: list[tuple[str, int]] = []
    for node in tree.body:                                 # 只看顶层语句
        if isinstance(node, ast.If):                       # `if TYPE_CHECKING:` 跳过
            test = node.test
            if isinstance(test, ast.Name) and test.id == 'TYPE_CHECKING':
                continue
            body = node.body
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef,
                               ast.ClassDef)):
            continue
        else:
            body = [node]
        for item in body:
            targets: list[str] = []
            if isinstance(item, ast.ImportFrom):
                if item.level:
                    targets = [item.module or '']
                elif (item.module or '').startswith('minibt'):
                    targets = [item.module.split('.')[1]]
            elif isinstance(item, ast.Import):
                targets = [alias.name.split('.')[1] for alias in item.names
                           if alias.name.startswith('minibt')]
            for target in targets:
                if target:
                    found.append((target, item.lineno))
    return found


@pytest.mark.parametrize('filename', sorted(BASE_FILES))
def test_base_modules_have_no_toplevel_upward_imports(filename):
    forbidden = set(BASE_FILES[filename])
    path = PACKAGE / filename
    bad = [(name, line) for name, line in _toplevel_imports(path)
           if name in forbidden]
    assert not bad, (
        f'{filename} 在模块顶层 import 了上层：{bad}'
        '（改用 `if TYPE_CHECKING:` 或函数内延迟导入）')


@pytest.mark.parametrize('module', MODULES)
def test_each_module_can_be_imported_alone(module):
    """每个模块必须能**单独** import（这是循环依赖最直接的回归测试 ✓）"""
    completed = subprocess.run(
        [sys.executable, '-c', f'import {module}'],
        cwd=str(REPO), capture_output=True, text=True,
        encoding='utf-8', errors='replace', check=False, timeout=180)
    assert completed.returncode == 0, (
        f'import {module} 失败：\n{completed.stderr[-800:]}')


def test_logger_does_not_pull_strategy_at_top_level():
    """logger 只在类型注解里用 `Strategy` → 不能顶层导入（历史债已还 ✓）"""
    text = (PACKAGE / 'logger.py').read_text(encoding='utf-8')
    top = [name for name, _line in _toplevel_imports(PACKAGE / 'logger.py')]
    assert 'strategy' not in top
    assert 'if TYPE_CHECKING:' in text
    assert 'from .strategy.strategy import Strategy' in text   # 只在 TYPE_CHECKING 里


def test_tradingview_does_not_import_stop_at_top_level():
    """`BtStop` 必须延迟导入（否则 stop ⇄ indicators 循环 ✓）"""
    path = PACKAGE / 'indicators' / 'tradingview.py'
    top = [name for name, _line in _toplevel_imports(path)]
    assert 'stop' not in top, f'tradingview 顶层仍然 import 了 stop：{top}'
    assert 'def _bt_stop()' in path.read_text(encoding='utf-8')


def test_utils_only_talks_to_render_registry():
    """③ 的守卫：`utils` 不许出现 `btplot` 的**任何**静态 import ✓"""
    import ast as _ast

    tree = _ast.parse((PACKAGE / 'utils.py').read_text(encoding='utf-8'))
    offenders = []
    for node in _ast.walk(tree):
        if isinstance(node, _ast.ImportFrom):
            module = (node.module or '').lstrip('.')
            if module.startswith('btplot'):
                offenders.append(node.lineno)
        elif isinstance(node, _ast.Import):
            offenders.extend(node.lineno for alias in node.names
                             if alias.name.endswith('btplot'))
    assert not offenders, f'utils.py 仍有 btplot 静态 import：行 {offenders}'
    assert (PACKAGE / 'render.py').is_file(), '缺 minibt/render.py（注册表）'


def test_utils_does_not_import_signals_eagerly():
    """`utils` 不再顶层 import `signals`（改成 `__getattr__` 懒加载 ✓）"""
    import ast as _ast

    tree = _ast.parse((PACKAGE / 'utils.py').read_text(encoding='utf-8'))
    offenders = []
    for node in tree.body:                    # 只看模块顶层语句
        if isinstance(node, _ast.ImportFrom):
            if (node.module or '').lstrip('.') == 'signals':
                offenders.append(node.lineno)
        elif isinstance(node, _ast.If):
            test = node.test
            if isinstance(test, _ast.Name) and test.id == 'TYPE_CHECKING':
                continue
            for item in node.body:
                if isinstance(item, _ast.ImportFrom) and                         (item.module or '').lstrip('.') == 'signals':
                    offenders.append(item.lineno)
    assert not offenders, f'utils.py 顶层仍 import signals：行 {offenders}'

    source = (PACKAGE / 'utils.py').read_text(encoding='utf-8')
    assert '_LAZY_SIGNAL_NAMES' in source and 'def __getattr__' in source
