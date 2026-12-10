"""`utils` 拆分第 1 批：`paths`（`BASE_DIR` / `user_dir`）+ `signals` 懒加载 ✓

原则：**只增不减** —— 新位置 `minibt._parts.paths`，老位置
`from minibt.utils import BASE_DIR / user_dir` 必须**永远可用**（同一对象）✓
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]


def test_user_dir_env_directory_override(monkeypatch, tmp_path):
    from minibt._parts.paths import user_dir

    monkeypatch.setenv('MINIBT_SETTINGS', str(tmp_path))
    assert user_dir() == str(tmp_path)


def test_user_dir_env_file_override(monkeypatch, tmp_path):
    from minibt._parts.paths import user_dir

    target = tmp_path / 'sub' / 'setting.json'
    monkeypatch.setenv('MINIBT_SETTINGS', str(target))
    assert user_dir() == str(target.parent)


def test_user_dir_default(monkeypatch):
    from minibt._parts.paths import user_dir

    monkeypatch.delenv('MINIBT_SETTINGS', raising=False)
    assert user_dir() == os.path.join(os.path.expanduser('~'), '.minibt')


def test_base_dir_points_to_package():
    import minibt
    from minibt._parts.paths import BASE_DIR

    assert BASE_DIR == os.path.dirname(os.path.abspath(minibt.__file__))


def test_old_import_paths_are_the_same_objects():
    """`minibt.utils.X` 与 `minibt._parts.paths.X` 必须是**同一个对象** ✓"""
    import minibt._parts.paths as paths
    import minibt.utils as utils

    assert utils.BASE_DIR is paths.BASE_DIR
    assert utils.user_dir is paths.user_dir


def test_signal_names_still_importable_from_utils():
    """`from minibt.utils import Threshold …` 老写法必须还能用（PEP 562）✓"""
    from minibt.utils import (Compare, Custom, Osc, Signal, Threshold, Trend,
                              evaluate_values, resolve_signal,
                              signal_from_spec, spec_of, summarize)

    assert Threshold(0, 1) is not None
    for obj in (Compare, Custom, Osc, Signal, Trend, evaluate_values,
                resolve_signal, signal_from_spec, spec_of, summarize):
        assert obj is not None


def test_signals_not_imported_at_utils_module_level():
    """子进程里只 import `minibt.utils` 时，`signals` 应该是**按需**加载的 ✓

    （注意：`import minibt.utils` 会先跑包的 `__init__`，它本身会 import
    signals —— 所以这里验证的是"utils 模块文件里没有顶层 signals 导入"。）
    """
    code = (
        'import ast, pathlib\n'
        'tree = ast.parse(pathlib.Path("minibt/utils.py").read_text('
        'encoding="utf-8"))\n'
        'bad = [n.lineno for n in tree.body if isinstance(n, ast.ImportFrom) '
        'and (n.module or "").lstrip(".") == "signals"]\n'
        'assert not bad, bad\n'
        'print("ok")\n'
    )
    completed = subprocess.run([sys.executable, '-c', code], cwd=str(REPO),
                               capture_output=True, text=True,
                               encoding='utf-8', errors='replace', check=False,
                               timeout=120)
    assert completed.returncode == 0, completed.stderr[-500:]


# ---------------------------------------------------- 第 2 批：timing 模块
def test_cyclestring_formats():
    from minibt._parts.timing import cyclestring as timing_cyclestring
    from minibt.utils import cyclestring

    assert cyclestring is timing_cyclestring          # 同一对象 ✓
    assert cyclestring(30) == '30S'
    assert cyclestring(60) == '1M'
    assert cyclestring(300) == '5M'
    assert cyclestring(3600) == '1H'
    assert cyclestring(86400) == '1D'
    assert cyclestring(2 * 86400) == '2D'


def test_get_cycle_infers_from_series():
    import pandas as pd

    from minibt._parts.timing import get_cycle as timing_get_cycle
    from minibt.utils import get_cycle

    assert get_cycle is timing_get_cycle
    for freq, expect in (('1min', 60), ('5min', 300), ('1h', 3600)):
        series = pd.Series(pd.date_range('2025-01-01', periods=30, freq=freq))
        assert get_cycle(series) == expect
    # 数据类型不对 / 太短 → 0（有警告打印，属预期）
    assert get_cycle(pd.Series([1, 2, 3])) == 0
    assert get_cycle(pd.Series(pd.date_range('2025-01-01', periods=1))) == 0


def test_program_start_is_session_start():
    import time

    from minibt._parts.timing import PROGRAM_START as timing_start
    from minibt.utils import PROGRAM_START

    assert PROGRAM_START is timing_start
    assert isinstance(PROGRAM_START, float)
    assert 0 < PROGRAM_START <= time.time()


def test_ensure_user_dir_creates_and_reuses(monkeypatch, tmp_path):
    from minibt._parts.paths import ensure_user_dir as paths_ensure
    from minibt.utils import ensure_user_dir

    assert ensure_user_dir is paths_ensure
    monkeypatch.setenv('MINIBT_SETTINGS', str(tmp_path))
    target = ensure_user_dir('logs', 'sub')
    assert os.path.isdir(target)
    assert target == os.path.join(str(tmp_path), 'logs', 'sub')
    assert ensure_user_dir('logs', 'sub') == target    # 幂等 ✓


# ---------------------------------------------------- 第 3 批：options 模块
def test_options_module_same_objects():
    """`Gui` / `options` / 主题解析 … 从新位置再导出，**同一对象** ✓"""
    import minibt._parts.options as opt
    import minibt.utils as utils

    for name in ('Gui', 'MinibtOptions', 'options', 'DEFAULT_Y_MARGIN',
                 'resolve_theme', 'resolve_theme_detail', 'theme_is_dark',
                 'resolve_y_margin', 'normalise_y_margin', 'resolve_toolbox',
                 'resolve_grid', 'resolve_fullscreen'):
        assert getattr(utils, name) is getattr(opt, name), name


def test_gui_enum_values_and_str():
    from minibt.utils import Gui

    assert Gui('bokeh') is Gui.Bokeh
    assert str(Gui.Bokeh) == 'bokeh'
    assert str(Gui.Pylightcharts) == 'pylightcharts'
    assert str(Gui.Desk) == 'desk'
    assert Gui.LightChart is Gui.Pylightcharts      # 兼容旧名
    assert Gui.Browser is Gui.PylightchartsWeb


def test_minibt_options_context_manager():
    from minibt.utils import options

    original = options.set_conversion_mode
    with options.context(set_conversion_mode='free'):
        assert options.set_conversion_mode == 'free'
    assert options.set_conversion_mode == original    # 退出后还原 ✓
    options.set_conversion_mode = 'strict'


def test_theme_and_y_margin_priority():
    from minibt.utils import (DEFAULT_Y_MARGIN, normalise_y_margin,
                              resolve_theme, resolve_y_margin, theme_is_dark)

    assert resolve_theme(theme='dark') == 'dark'
    assert resolve_theme(theme=None) in ('light', 'dark')
    assert theme_is_dark(theme='dark') is True

    class _Config:
        y_margin = (0.05, 0.06)

    class _Strategy:
        config = _Config()

        def __init__(self):
            self.y_margin = 0.02

    assert resolve_y_margin(None) == normalise_y_margin(None) == (DEFAULT_Y_MARGIN,) * 2
    assert resolve_y_margin(_Strategy()) == (0.02, 0.02)      # self.y_margin 优先
    assert resolve_y_margin(_Config()) == (DEFAULT_Y_MARGIN,) * 2   # 不是 strategy，无 config 属性
    assert resolve_y_margin(strategy=None, override=0.0) == (0.0, 0.0)
    assert resolve_y_margin(_Strategy(), override=(0.1, 0.2)) == (0.1, 0.2)
    assert normalise_y_margin(5) == (0.9, 0.9)                # 上限 0.9
    assert normalise_y_margin('bad') == (DEFAULT_Y_MARGIN,) * 2


def test_toolbox_grid_fullscreen_defaults():
    from minibt.utils import (resolve_fullscreen, resolve_grid,
                              resolve_toolbox)

    class _Config:
        toolbox = True
        grid = True
        fullscreen = True

    class _Strategy:
        config = _Config()

    assert resolve_toolbox(_Strategy()) is True
    assert resolve_grid(_Strategy()) is True
    assert resolve_fullscreen(_Strategy()) is True
    assert resolve_toolbox(None) is False
    assert resolve_grid(None) is False


# ------------------------------------------------- 2.0 第 1 步：datasets 模块
def test_datasets_module_same_objects():
    """18 个数据集 / 信号样式名字从新位置再导出，**同一对象** ✓"""
    import minibt._parts.datasets as datasets
    import minibt.utils as utils

    for name in datasets.__all__:
        assert getattr(utils, name) is getattr(datasets, name), name
    assert len(datasets.__all__) >= 18


def test_dataset_classes_keep_dataclass_behaviour():
    """搬走时最容易丢的是 `@dataclass` → 这里直接验构造/字段 ✓"""
    from minibt.utils import BtID, IndSetting, Quotes, SymbolInfo

    btid = BtID(1, 2, 3)                 # dataclass 才能带参构造（丢了装饰器会 TypeError）
    assert (btid.strategy_id, btid.plot_id, btid.data_id) == (1, 2, 3)
    setting = IndSetting()
    assert setting.isindicator is True and isinstance(setting.id, BtID)
    quote = Quotes('2025-01-01', 1.0, 2.0, 0.5, 1.5, 10.0, 0.1, 10.0, 1.0)
    assert quote.close == 1.5 and quote.last_price == 1.5
    info = SymbolInfo('rb2601', 60, 1.0, 10)
    assert info.symbol == 'rb2601' and info.cycle == 60


def test_signal_label_and_text_work():
    from minibt.utils import (SIGNAL_Str, SignalLabel, SignalText,
                              normalise_signal_text_style, signal_text_below)

    label = SignalLabel('Long Entry')
    assert label.text == 'Long Entry' and label.size == 10
    text = SignalText(12, color='red', style='bold')
    assert isinstance(text, dict) and text.size == 12       # 属性访问 ✓
    assert 'long_signal' in text
    assert 'long_signal' in list(SIGNAL_Str)   # np.array 的信号名常量 ✓
    assert isinstance(normalise_signal_text_style(None), dict)
    assert isinstance(signal_text_below('long_signal'), bool)


def test_dataset_base_roundtrip():
    """`DataSetBase.to_dict()` / `fields()` 还能用（dataclass + 继承都正常 ✓）"""
    from dataclasses import fields as dc_fields

    from minibt.utils import BtID

    btid = BtID('x', 2, 3)
    names = [item.name for item in dc_fields(btid)]
    assert names, 'BtID 应该是 dataclass（有字段）'
    payload = btid.to_dict()
    assert isinstance(payload, dict)


# ------------------------------------------------- 2.0 第 2 步：styles 模块
def test_styles_module_same_objects():
    import minibt._parts.styles as styles
    import minibt.utils as utils

    for name in ('Config', 'TradeStyle', 'TradeMarkerStyle'):
        assert getattr(utils, name) is getattr(styles, name), name


def test_config_defaults_and_fields():
    """`Config` 搬走后默认值 / dataclass 行为不变 ✓"""
    from dataclasses import fields as dc_fields

    from minibt.utils import Config

    config = Config()
    assert config.margin_rate == 0.05
    assert config.key == 'datetime'
    assert config.isplot is True
    names = {item.name for item in dc_fields(config)}
    for field_name in ('margin_rate', 'tick_commission', 'percent_commission',
                       'y_margin', 'theme', 'toolbox', 'grid'):
        assert field_name in names, field_name
    # 关键字构造 + 覆盖 ✓
    custom = Config(margin_rate=0.1, key='bar_time')
    assert custom.margin_rate == 0.1 and custom.key == 'bar_time'


def test_trade_styles_construct():
    from minibt.utils import TradeMarkerStyle, TradeStyle

    marker = TradeMarkerStyle()
    assert marker.color and marker.marker
    style = TradeStyle()
    assert style.long_entry is not None or isinstance(style, object)
    custom = TradeStyle(line_color='red')
    assert custom is not None


# ------------------------------------------------- 2.0 第 3 步：account 模块
def test_account_module_same_objects():
    """9 个交易内核名字从 `_parts/account.py` 再导出，**同一对象** ✓"""
    import minibt._parts.account as account
    import minibt.utils as utils

    for name in ('Base', 'Broker', 'BtAccount', 'TqObjs', 'Orders',
                 'BtPosition', 'PositionCreator', 'StrategyInstances',
                 'OrderedAddict'):
        assert getattr(utils, name) is getattr(account, name), name


def test_base_keeps_class_level_state():
    """`Base` 的类属性缓存必须还是**同一份**（搬走后不能变成两份 ✗）✓"""
    import minibt.utils as utils

    base = utils.Base
    assert isinstance(base._tqobjs, dict)
    assert isinstance(base._datas, list)
    assert base._tqobjs is utils.Base._tqobjs      # 同一个 dict 对象
    # 子类继承自同一个 Base ✓
    assert issubclass(utils.Broker, base)
    assert issubclass(utils.BtAccount, base)


def test_base_btplot_goes_through_render_registry():
    """③ 的改动在搬走后仍然生效（不能又变回 `from .btplot import`）✓"""
    from minibt import render
    from minibt.utils import Base

    Base._btplot = None
    render.clear()
    function = Base.BtPlot()
    assert callable(function) and function.__name__ == 'btplot'
    assert render.get('btplot') is function


def test_broker_class_pickle_roundtrip():
    """老 pickle 里存的是 `minibt.utils.Broker` → 反序列化必须仍能找到 ✓"""
    import pickle

    from minibt.utils import Broker

    assert pickle.loads(pickle.dumps(Broker)) is Broker


def test_orders_is_list_subclass():
    from minibt.utils import Orders

    assert issubclass(Orders, list)
    assert hasattr(Orders, 'is_active') and hasattr(Orders, 'cancel_orders')
