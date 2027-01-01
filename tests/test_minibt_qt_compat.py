"""`minibt.qt` 兼容层：PyQt6 优先、缺失时用 PySide6（LGPL）✓

为什么要这层：PyQt6 是 GPL/商业双许可，闭源发行必须换 PySide6（LGPL），
而源码里有 40 多处 `from PyQt6 …`。兼容层在 `sys.modules` 里把它们映射到
PySide6，**源码一行不用改**；打包版只装 PySide6，省掉一整套 Qt（~550 MB）✓

测试策略：真正装 shim 的用例都放**子进程**里跑（`sys.modules` 污染不串味），
纯逻辑（绑定选择）在本进程用 monkeypatch 断言。
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from minibt import qt as minibt_qt

REPO = Path(__file__).resolve().parents[1]


# --------------------------------------------------------------------- 工具
def run_python(code: str, *, binding: str = '', extra_env=None,
               timeout: float = 300) -> subprocess.CompletedProcess:
    env = dict(os.environ)
    env['PYTHONPATH'] = str(REPO) + os.pathsep + env.get('PYTHONPATH', '')
    env['PYTHONIOENCODING'] = 'utf-8'
    env.pop('MINIBT_QT_BINDING', None)
    env.pop('PYLIGHTCHARTS_QT', None)
    if binding:
        env['MINIBT_QT_BINDING'] = binding
    env.update(extra_env or {})
    return subprocess.run([sys.executable, '-c', code], cwd=str(REPO), env=env,
                          capture_output=True, text=True, timeout=timeout,
                          check=False)


def has(module: str) -> bool:
    try:
        import importlib.util

        return importlib.util.find_spec(module) is not None
    except (ImportError, ValueError):
        return False


HAS_PYQT6 = has('PyQt6')
HAS_PYSIDE6 = has('PySide6')


# --------------------------------------------------------------------- 选择
def test_env_selects_binding(monkeypatch):
    monkeypatch.setenv(minibt_qt.ENV, 'pyside6')
    assert minibt_qt.selected() == 'PySide6'
    monkeypatch.setenv(minibt_qt.ENV, 'PySide6')
    assert minibt_qt.selected() == 'PySide6'
    monkeypatch.setenv(minibt_qt.ENV, 'pyqt6')
    assert minibt_qt.selected() == 'PyQt6'


def test_unknown_env_falls_back_to_probe(monkeypatch):
    monkeypatch.setenv(minibt_qt.ENV, 'qt5-nonsense')
    monkeypatch.setattr(minibt_qt, '_available', lambda name: name == 'PySide6')
    monkeypatch.delitem(sys.modules, 'PyQt6', raising=False)
    monkeypatch.delitem(sys.modules, 'PySide6', raising=False)
    assert minibt_qt.selected() == 'PySide6'


def test_explicit_argument_wins(monkeypatch):
    monkeypatch.setenv(minibt_qt.ENV, 'pyside6')
    assert minibt_qt.selected('pyqt6') == 'PyQt6'
    with pytest.raises(ValueError):
        minibt_qt.selected('qt7')


def test_already_imported_binding_wins_over_probe(monkeypatch):
    monkeypatch.delenv(minibt_qt.ENV, raising=False)
    monkeypatch.setitem(sys.modules, 'PySide6', type(sys)('PySide6'))
    monkeypatch.delitem(sys.modules, 'PyQt6', raising=False)
    try:
        assert minibt_qt.selected() == 'PySide6'
    finally:
        sys.modules.pop('PySide6', None)


def test_probe_prefers_pyqt6(monkeypatch):
    """两个都没导入时 PyQt6 优先（保持既有行为 ✓）"""
    monkeypatch.delenv(minibt_qt.ENV, raising=False)
    monkeypatch.delitem(sys.modules, 'PyQt6', raising=False)
    monkeypatch.delitem(sys.modules, 'PySide6', raising=False)
    monkeypatch.setattr(minibt_qt, '_available', lambda name: True)
    assert minibt_qt.selected() == 'PyQt6'


def test_no_binding_returns_none(monkeypatch):
    monkeypatch.delenv(minibt_qt.ENV, raising=False)
    monkeypatch.delitem(sys.modules, 'PyQt6', raising=False)
    monkeypatch.delitem(sys.modules, 'PySide6', raising=False)
    monkeypatch.setattr(minibt_qt, '_available', lambda name: False)
    assert minibt_qt.selected() is None
    assert minibt_qt.ensure() is None


def test_ensure_aligns_pylightcharts_env(monkeypatch):
    monkeypatch.setenv(minibt_qt.ENV, 'pyqt6')
    monkeypatch.delenv('PYLIGHTCHARTS_QT', raising=False)
    try:
        assert minibt_qt.ensure() == 'PyQt6'
        assert os.environ['PYLIGHTCHARTS_QT'] == 'PyQt6'
    finally:
        os.environ.pop('PYLIGHTCHARTS_QT', None)
        minibt_qt.reset()


# --------------------------------------------------------------------- shim
@pytest.mark.skipif(not HAS_PYSIDE6, reason='这台机器没装 PySide6')
def test_shim_maps_pyqt6_names_to_pyside6():
    code = '''
import json
from minibt.qt import ensure
name = ensure()
from PyQt6.QtCore import QTimer, pyqtSignal, pyqtSlot, QObject, Qt
from PyQt6.QtWidgets import QApplication
from PyQt6 import sip
import PySide6.QtCore as core
import PySide6.QtWidgets as widgets

class A(QObject):
    sig = pyqtSignal(dict)

seen = []
a = A()
a.sig.connect(lambda payload: seen.append(payload))
a.sig.emit({'x': 1})

print(json.dumps({
    'binding': name,
    'timer': QTimer is core.QTimer,
    'signal': pyqtSignal is core.Signal,
    'slot': pyqtSlot is core.Slot,
    'app': QApplication is widgets.QApplication,
    'scoped': int(Qt.AlignmentFlag.AlignLeft),
    'emit': seen,
    'sip_ispyqt': sip.ispyqt,
    'sip_deleted': sip.isdeleted(a),
    'shim_flag': bool(getattr(__import__('PyQt6'), '_shim_source', None)),
}))
'''
    result = run_python(code, binding='pyside6')
    assert result.returncode == 0, result.stderr[-2000:]
    data = json.loads(result.stdout.strip().splitlines()[-1])
    assert data['binding'] == 'PySide6'
    assert data['timer'] and data['signal'] and data['slot'] and data['app']
    assert data['emit'] == [{'x': 1}]
    assert data['sip_ispyqt'] is False and data['sip_deleted'] is False
    assert data['shim_flag'] is True


@pytest.mark.skipif(not HAS_PYSIDE6, reason='这台机器没装 PySide6')
def test_shim_is_idempotent_and_keeps_lazy_imports():
    code = '''
from minibt.qt import ensure, install_pyside6_shim
import sys
ensure()
ensure()
install_pyside6_shim()
# 模块对象只装一次（同一个对象 ✓）
import PyQt6
first = sys.modules['PyQt6.QtCore']
ensure()
print(first is sys.modules['PyQt6.QtCore'])
'''
    result = run_python(code, binding='pyside6')
    assert result.returncode == 0, result.stderr[-2000:]
    assert result.stdout.strip().endswith('True')


@pytest.mark.skipif(not (HAS_PYQT6 and HAS_PYSIDE6),
                    reason='需要两个绑定都在（模拟"已经导入了真的 PyQt6"）')
def test_refuses_to_shim_after_real_pyqt6_loaded():
    code = '''
import PyQt6.QtCore  # 真的 PyQt6 先进来了
from minibt.qt import ensure
try:
    ensure('pyside6')
except RuntimeError as error:
    print('REFUSED:', '两套 Qt6' in str(error))
'''
    result = run_python(code)
    assert result.returncode == 0, result.stderr[-2000:]
    assert 'REFUSED: True' in result.stdout


@pytest.mark.skipif(not HAS_PYQT6, reason='没有 PyQt6')
def test_default_binding_stays_pyqt6():
    """没设环境变量 → 行为不变（PyQt6），不装 shim ✓"""
    code = '''
from minibt.qt import ensure, is_pyside
import sys
print(ensure(), is_pyside(),
      bool(getattr(sys.modules.get('PyQt6'), '_shim_source', None)))
'''
    result = run_python(code)
    assert result.returncode == 0, result.stderr[-2000:]
    assert result.stdout.split()[:3] == ['PyQt6', 'False', 'False']


@pytest.mark.skipif(not HAS_PYQT6, reason='没有 PyQt6')
def test_prepare_imports_webengine_before_app():
    """`prepare()` 会把 QtWebEngineWidgets 提前导入（Qt 的硬要求 ✓）"""
    code = '''
from minibt.qt import prepare
import sys
print(prepare(), 'PyQt6.QtWebEngineWidgets' in sys.modules,
      'PyQt6.QtWebEngineCore' in sys.modules)
'''
    result = run_python(code)
    assert result.returncode == 0, result.stderr[-2000:]
    assert result.stdout.split() == ['PyQt6', 'True', 'True']


@pytest.mark.skipif(not HAS_PYQT6, reason='没有 PyQt6')
def test_desk_import_stays_lazy():
    """`import minibt.desk` 不拉起 Qt（desk 的惰性约定 ✓）"""
    code = '''
import sys
import minibt.desk
print('PyQt6' in sys.modules or 'PySide6' in sys.modules)
'''
    result = run_python(code)
    assert result.returncode == 0, result.stderr[-2000:]
    assert result.stdout.strip() == 'False'


# ----------------------------------------------------------------- 源码守卫
def _read(relative: str) -> str:
    return (REPO / relative).read_text(encoding='utf-8')


def test_no_hardcoded_prepare_qt_pyqt6_left():
    """所有 `prepare_qt('PyQt6')` 都换成兼容层的 `prepare()` ✓"""
    offenders = []
    for path in (REPO / 'minibt').rglob('*.py'):
        if 'build' in path.parts:
            continue
        text = path.read_text(encoding='utf-8')
        for number, line in enumerate(text.splitlines(), 1):
            stripped = line.strip()
            if stripped.startswith('#'):
                continue
            if stripped.startswith(("prepare_qt('PyQt6')",
                                    'prepare_qt("PyQt6")')):
                offenders.append(f'{path.relative_to(REPO)}:{number}')
    assert not offenders, '这些地方还在硬编码 PyQt6：\n' + '\n'.join(offenders)


def test_qt_modules_bootstrap_before_pyqt6_import():
    """凡是模块顶层 `from PyQt6...` 的文件，必须先 `_ensure_qt()` ✓"""
    for relative in ('minibt/strategy/light_chart.py',
                     'minibt/strategy/light_chart_replay.py'):
        text = _read(relative)
        assert '_ensure_qt()' in text, relative
        assert (text.index('_ensure_qt()')
                < text.index('from PyQt6.QtWidgets')),             f'{relative}: 必须先装兼容层再 import PyQt6'

    for relative in ('minibt/desk/app_window.py', 'minibt/desk/float_window.py',
                     'minibt/desk/web_proxy.py'):
        assert '_ensure_qt()' in _read(relative), relative


def test_desk_getattr_bootstraps_qt():
    text = _read('minibt/desk/__init__.py')
    assert "if name in ('Desk', 'DeskWindow'):" in text
    assert '_ensure_qt()' in text
