"""基差点差马丁：基差 tick 加仓 + 保证金差异补手 ✓"""
from __future__ import annotations

import importlib.util
import pathlib
from types import SimpleNamespace

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    'basis_martingale_demo',
    ROOT / 'tutorials/strategies/basis_martingale_pair.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def test_guide_spread_is_y_minus_beta_times_x():
    from minibt import IndFrame

    rng = np.random.default_rng(7)
    x = 100.0 + np.cumsum(rng.normal(0, 0.5, 240))
    y = 1.1 * x + rng.normal(0, 0.4, 240)
    pair = IndFrame(dict(y_close=y, x_close=x))
    guide = MODULE.BasisPairGuide(
        pair, beta_window=60, window=20, entry_z=2.0,
        exit_z=0.5, breakout_z=4.0)
    assert guide.lines == [
        'beta', 'spread', 'z_score', 'short_entry', 'long_entry',
        'exit_line', 'range_ok']
    beta = np.asarray(guide.beta.values, dtype=float)
    spread = np.asarray(guide.spread.values, dtype=float)
    finite = np.isfinite(beta) & np.isfinite(spread)
    assert finite[-20:].any()
    assert np.allclose(spread[finite], (y - beta * x)[finite])
    assert np.isfinite(beta[-1])


def test_margin_catchup_adds_2_lots_to_lower_margin_leg():
    s = object.__new__(MODULE.BasisMartingalePairStrategy)
    s.params = SimpleNamespace(add_lots=1, margin_catchup_lots=2)
    s._main_y, s._main_x = 5, -5
    # y 每手 500，x 每手 400：y 总 2500，x 总 2000，差 500 >= 较小腿 1 手 400
    s.data = SimpleNamespace(margin=500.0)
    s.data1 = SimpleNamespace(margin=400.0)
    y_lots, x_lots, diff, threshold = s._add_lots()
    assert (y_lots, x_lots) == (1, 2)
    assert diff == 500.0 and threshold == 400.0


def test_basis_tick_defaults_to_one_tick():
    s = object.__new__(MODULE.BasisMartingalePairStrategy)
    s.params = SimpleNamespace(spread_tick=1.0)
    s.data = SimpleNamespace(price_tick=0.01)
    s.data1 = SimpleNamespace(price_tick=0.01)
    assert s._spread_tick() == 1.0


def test_basis_strategy_adds_by_spread_ticks():
    import pytest
    from minibt import Bt

    if (MODULE.LocalDatas.DCE_pp2701_60.dataframe is None
            or MODULE.LocalDatas.DCE_l2701_60.dataframe is None):
        pytest.skip('缺少 DCE_pp2701_60 / DCE_l2701_60 用户数据')

    seen = {'max_layers': 0, 'max_lot_diff': 0, 'profit': 0.0}

    class Probe(MODULE.BasisMartingalePairStrategy):
        def __init__(self, **kwargs):
            super().__init__(**kwargs)

        def next(self):
            super().next()
            seen['max_layers'] = max(seen['max_layers'], self._layers)
            seen['max_lot_diff'] = max(
                seen['max_lot_diff'],
                abs(abs(self._main_y) - abs(self._main_x)))
            seen['profit'] = max(seen['profit'],
                                 abs(float(self.profit.new)))

    Bt(auto=False).addstrategy(Probe, auto_trade=True).run(isplot=False)
    assert 2 <= seen['max_layers'] <= 6      # 默认上限已降到 6
    assert seen['profit'] > 0                # profit.new 真正写入
