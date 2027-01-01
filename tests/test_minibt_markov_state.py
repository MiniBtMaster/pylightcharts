"""马尔可夫市场状态指标（1=看涨 / 0=震荡 / -1=看空）✓

按文章《如何用马尔可夫链构建高胜率交易框架》的可观测三状态定义：
`rolling_return = pct_change().rolling(length).sum()`，
高于 bull_thresh 看涨、低于 bear_thresh 看空、其余震荡。
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from minibt import LocalDatas
from minibt.ta import BtFunc


def test_btfunc_markov_state_thresholds_and_warmup():
    close = pd.Series([100, 101, 102, 103, 104, 105,
                       80, 79, 78, 77, 76, 75.0])
    state = BtFunc.markov_state(
        close, length=3, bull_thresh=0.02, bear_thresh=-0.02)
    assert state.name == 'markov_state'
    assert np.isnan(state.iloc[:3]).all()        # 预热期不是 0 ✓
    assert state.iloc[3] == 1.0                  # 上涨 → 看涨
    assert state.iloc[6] == -1.0                 # 下跌 → 看空
    valid = state.dropna()
    assert set(valid.unique()) <= {-1.0, 0.0, 1.0}


def test_btind_markov_state_through_three_layers():
    """BtInd → CoreFunc → BtFunc 三层都能用 ✓"""
    kline = LocalDatas.test.kline
    ind = kline.btind.markov_state(length=20)
    assert ind.name in ('markov_state', None)
    values = np.asarray(ind.values, dtype=np.float64)
    assert len(values) == len(kline)
    assert np.isnan(values[:19]).all()
    assert set(np.unique(values[~np.isnan(values)])) <= {-1.0, 0.0, 1.0}
    assert ind.new in (-1.0, 0.0, 1.0)


def _small_kline(rows: int = 180):
    from minibt.indicators.core import KLine

    rng = np.random.default_rng(3)
    close = 100 * np.cumprod(1 + rng.normal(0, 0.012, rows))
    frame = pd.DataFrame({
        'datetime': pd.date_range('2024-01-01', periods=rows, freq='1h'),
        'open': close, 'high': close * 1.01, 'low': close * 0.99,
        'close': close, 'volume': 1000.0,
        'symbol': 'SHFE.rb2610', 'duration': 3600,
        'price_tick': 1.0, 'volume_multiple': 10.0,
    })
    return KLine(frame)


def test_markov_transition_matrix_rows_sum_to_one():
    close = _small_kline().close
    matrix = BtFunc.markov_transition(close, length=10, lookback=50)
    assert list(matrix.columns) == ['p00', 'p01', 'p02',
                                    'p10', 'p11', 'p12',
                                    'p20', 'p21', 'p22']
    tail = matrix.dropna().tail(5)
    assert not tail.empty
    for _, row in tail.iterrows():
        assert np.allclose([row['p00'] + row['p01'] + row['p02'],
                            row['p10'] + row['p11'] + row['p12'],
                            row['p20'] + row['p21'] + row['p22']], 1.0)


def test_markov_forecast_stationary_signal_and_hmm():
    close = _small_kline().close
    forecast = BtFunc.markov_forecast(close, length=10, lookback=50,
                                      steps=5)
    valid = forecast.dropna()
    assert not valid.empty
    assert np.allclose(valid.sum(axis=1), 1.0)

    stationary = BtFunc.markov_stationary(close, length=10, lookback=50)
    valid = stationary.dropna()
    assert not valid.empty
    assert np.allclose(valid.sum(axis=1), 1.0)

    signal = BtFunc.markov_signal(close, length=10, lookback=50)
    values = signal['position'].dropna().to_numpy()
    assert set(np.unique(values)) <= {-1.0, 0.0, 1.0} or \
        values.min() >= -1.0 and values.max() <= 1.0

    hmm = BtFunc.hmm_state(close, n_states=3, n_iter=5, max_bars=120)
    state = hmm['hmm_state'].dropna().to_numpy()
    assert set(np.unique(state)) <= {-1.0, 0.0, 1.0}
    probs = hmm[['bull_prob', 'bear_prob', 'sideways_prob']].dropna()
    assert not probs.empty
    assert np.allclose(probs.sum(axis=1), 1.0, atol=1e-6)


def test_all_markov_btind_entries_are_available():
    """BtInd 五个内置入口都能直接调用 ✓"""
    kline = _small_kline()
    calls = {
        'markov_state': {'length': 10},
        'markov_transition': {'length': 10, 'lookback': 50},
        'markov_forecast': {'length': 10, 'lookback': 50, 'steps': 3},
        'markov_stationary': {'length': 10, 'lookback': 50},
        'markov_signal': {'length': 10, 'lookback': 50},
        'hmm_state': {'n_states': 3, 'n_iter': 5, 'max_bars': 120},
    }
    for name, kwargs in calls.items():
        ind = getattr(kline.btind, name)(**kwargs)
        assert len(ind) == len(kline)


def test_mult_uses_dynamic_volatility_threshold():
    """mult>0：thresh = mult × mean(stdev)/mean(sma)，波动大 → 阈值大 ✓"""
    from minibt.ta import _markov_thresholds

    low = pd.Series(100 * np.cumprod(1 + np.random.default_rng(4)
                                     .normal(0, 0.001, 120)))
    high = pd.Series(100 * np.cumprod(1 + np.random.default_rng(5)
                                      .normal(0, 0.03, 120)))
    low_bull, low_bear = _markov_thresholds(
        low, length=20, mult=1.0)
    high_bull, high_bear = _markov_thresholds(
        high, length=20, mult=1.0)
    assert np.isfinite(low_bull[-1]) and np.isfinite(high_bull[-1])
    assert high_bull[-1] > low_bull[-1]          # 高波动 → 更大阈值
    assert np.allclose(high_bear, -high_bull, equal_nan=True)
    # 固定阈值模式：mult=0 不变
    fixed, _ = _markov_thresholds(low, length=20, mult=0.0)
    assert np.allclose(fixed, 0.02)

    kline = _small_kline()
    ind = kline.btind.markov_state(length=20, mult=1.0)
    assert set(np.unique(np.asarray(ind.values)[~np.isnan(ind.values)])) \
        <= {-1.0, 0.0, 1.0}
