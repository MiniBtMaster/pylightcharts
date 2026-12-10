"""渲染器注册表（依赖倒置）：`utils` 不再静态依赖 `btplot` ✓

历史债 ③：`utils.Base.BtPlot()` 原来 `from .btplot import btplot` → 底座背上
bokeh 全家桶。现在 `btplot.py` 导入时自注册，底座只问 `minibt.render`；
老代码（直接调 `Bt.BtPlot()`）仍可用：注册表为空时按**字符串**加载一次 ✓
"""
from __future__ import annotations

import ast
import pathlib
import subprocess
import sys

import pytest

REPO = pathlib.Path(__file__).resolve().parents[1]
UTILS = REPO / 'minibt' / 'utils.py'


def test_register_get_unregister():
    from minibt import render

    render.clear()
    sentinel = lambda *a, **k: 'ok'          # noqa: E731
    assert render.get('btplot') is None
    render.register('btplot', sentinel)
    assert render.get('btplot') is sentinel
    assert render.available() == ['btplot']
    # 同名覆盖（测试注入用）✓
    other = lambda *a, **k: 'other'          # noqa: E731
    render.register('btplot', other)
    assert render.get('btplot') is other
    assert render.unregister('btplot') is True
    assert render.unregister('btplot') is False
    assert render.get('btplot') is None


def test_register_rejects_bad_input():
    from minibt import render

    with pytest.raises(ValueError):
        render.register('', lambda: None)
    with pytest.raises(TypeError):
        render.register('x', 'not-callable')  # type: ignore[arg-type]


def test_utils_has_no_static_import_of_btplot():
    """`utils.py` 里**不许**再有 `from .btplot import …`（历史债 ③ 已还 ✓）"""
    tree = ast.parse(UTILS.read_text(encoding='utf-8'))
    offenders = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            module = (node.module or '').lstrip('.')
            if module == 'btplot' or module.startswith('btplot.'):
                offenders.append(node.lineno)
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.endswith('btplot'):
                    offenders.append(node.lineno)
    assert not offenders, f'utils.py 仍有对 btplot 的静态 import：行 {offenders}'


def test_base_btplot_resolves_through_registry():
    """`Base.BtPlot()` 走注册表；注册表为空时按名字加载一次（兼容老调用）✓"""
    from minibt import render
    from minibt.utils import Base

    Base._btplot = None
    render.clear()                      # 模拟"btplot 还没被 import"
    function = Base.BtPlot()
    assert callable(function) and function.__name__ == 'btplot'
    assert render.get('btplot') is function
    assert Base.BtPlot() is function    # 缓存命中 ✓


def test_base_btplot_prefers_registered_renderer():
    """已经用 `register()` 注入过 → `BtPlot()` 直接用注入的那个 ✓"""
    from minibt import render
    from minibt.utils import Base

    Base._btplot = None
    render.clear()
    fake = lambda *a, **k: 'fake'       # noqa: E731
    render.register('btplot', fake)
    assert Base.BtPlot() is fake
    Base._btplot = None
    render.clear()


def test_btplot_module_self_registers():
    """`import minibt.btplot` 之后注册表里一定有 `btplot` ✓"""
    code = (
        'from minibt import render\n'
        'assert render.get("btplot") is None\n'
        'import minibt.btplot\n'
        'fn = render.get("btplot")\n'
        'assert fn is not None and fn.__name__ == "btplot"\n'
        'print("ok")\n'
    )
    completed = subprocess.run([sys.executable, '-c', code], cwd=str(REPO),
                               capture_output=True, text=True,
                               encoding='utf-8', errors='replace', check=False,
                               timeout=300)
    assert completed.returncode == 0, completed.stderr[-800:]


def test_indseries_btplot_imports_directly():
    """`IndSeries.btplot()` 里应显式 `from ..btplot import btplot`（不再靠隐式加载）✓"""
    source = (REPO / 'minibt' / 'indicators' / 'base.py').read_text(encoding='utf-8')
    assert 'from ..btplot import btplot as _btplot_func' in source
    assert '_btplot_func(' in source
