"""马丁配对教学策略：指标线 / 参数 / 基础运行检查 ✓"""
from __future__ import annotations

import importlib.util
import pathlib

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
_SPEC = importlib.util.spec_from_file_location(
    'martingale_pair_demo', ROOT / 'tutorials/strategies/martingale_pair.py')
MODULE = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(MODULE)


def test_guide_lines_and_values():
    from minibt import IndFrame

    rng = np.random.default_rng(7)
    n = 180
    y = 100 * np.cumprod(1 + rng.normal(0, 0.008, n))
    x = 80 * np.cumprod(1 + rng.normal(0, 0.008, n))
    pair = IndFrame(dict(y_close=y, x_close=x))
    guide = MODULE.MartingalePairGuide(
        pair, window=30, entry_z=2.0, exit_z=0.5,
        breakout_z=4.0, range_lookback=60)
    assert guide.lines == [
        'z_score', 'state_mean', 'spread', 'max_spread', 'min_spread',
        'short_entry', 'long_entry', 'exit_line', 'range_ok',
    ]
    assert np.isfinite(np.asarray(guide.max_spread.values, dtype=float)[-20:]).any()
    # z_score 不能和 IndFrame.zscore() 方法同名，否则拿到的是函数 ✗
    assert hasattr(guide.z_score, 'new')
    assert np.isfinite(np.asarray(guide.z_score.values, dtype=float)[-30:]).any()
    assert guide.range_ok.new in (0.0, 1.0)


def test_strategy_defaults_to_manual_mode():
    assert MODULE.MartingalePairStrategy.params['auto_trade'] is False
    assert 'y' in MODULE.MartingalePairStrategy.params
    assert 'x' in MODULE.MartingalePairStrategy.params
    assert 'max_layers' in MODULE.MartingalePairStrategy.params
    assert 'hedge_ratio' in MODULE.MartingalePairStrategy.params
    # 净持仓账户上“对冲”=部分平仓，会实现亏损；默认关闭
    assert MODULE.MartingalePairStrategy.params['hedge_enabled'] is False
    assert 'range_lookback' in MODULE.MartingalePairStrategy.params
    assert 'profit_target_ratio' in MODULE.MartingalePairStrategy.params
    assert MODULE.MartingalePairStrategy.params['extra_layer_enabled'] is True
    assert MODULE.MartingalePairStrategy.params['extra_layer_ratio'] == 1.2
    assert MODULE.MartingalePairStrategy.params['extra_layer_lots'] == 1
    # 新规则：没有按信号加仓的 add_step / 止损参数
    assert 'add_step' not in MODULE.MartingalePairStrategy.params
    assert 'stop_z' not in MODULE.MartingalePairStrategy.params
    assert 'max_float_loss_pct' not in MODULE.MartingalePairStrategy.params


def test_broker_diff_price_long_short():
    """`_diff_price` 不能是未定义名字 pos/neg → 否则浮盈亏恒为 0 ✓"""
    from types import SimpleNamespace
    from minibt._parts.account import Broker

    long_side = Broker._diff_price.fget(SimpleNamespace(position=1))
    short_side = Broker._diff_price.fget(SimpleNamespace(position=-1))
    assert long_side(5.0) == 5.0
    assert short_side(5.0) == -5.0


def test_net_profit_includes_round_trip_fees():
    """离场必须看扣费后的净盈利，不能把“只够手续费”的假盈利当盈利 ✓"""
    from types import SimpleNamespace

    s = object.__new__(MODULE.MartingalePairStrategy)
    s.data = SimpleNamespace(fixed_commission=1.0)
    s.data1 = SimpleNamespace(fixed_commission=1.0)
    s._main_y, s._main_x = 1, -1
    s._hedge_y = s._hedge_x = 0
    s._float_profit = lambda: 10.0          # 价差浮盈 10
    assert s._round_trip_fee() == 4.0       # 两腿 × 开平 × 1 元
    assert s._net_profit() == 6.0
    assert s._per_lot_profit() == 6.0


def test_extra_layer_beyond_history_is_bounded_once():
    """正常 4 层加满后，历史区间外只允许补 1 层，不能无限加 ✓"""
    import pytest
    from minibt import Bt

    # 这个测试用策略默认的用户数据；没有数据的环境跳过（不误报 ✗）
    if (MODULE.LocalDatas.DCE_pp2701_60.dataframe is None
            or MODULE.LocalDatas.DCE_l2701_60.dataframe is None):
        pytest.skip('缺少 DCE_pp2701_60 / DCE_l2701_60 用户数据')

    seen = {}

    class Probe(MODULE.MartingalePairStrategy):
        def __init__(self, **kwargs):
            super().__init__(**kwargs)

        def next(self):
            super().next()
            seen['max_layers'] = max(seen.get('max_layers', 0), self._layers)
            seen['used'] = seen.get('used', False) or self._extra_layer_used
            seen['profit_new'] = max(seen.get('profit_new', 0.0),
                                      abs(float(self.profit.new)))

    Bt(auto=False).addstrategy(Probe, auto_trade=True).run(isplot=False)
    assert seen['max_layers'] == 5      # 正常 4 + 区间外 1
    assert seen['used'] is True
    # 自定义 profit 线必须真正写入（不是静默忽略）✓
    assert seen['profit_new'] > 0
