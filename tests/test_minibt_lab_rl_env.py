"""``minibt.lab.rl_env``：仓位环境 / 规则基线 / elegantrl 适配 ✓"""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from minibt.lab import rl_env as R
from minibt.lab.panel import Panel


def _prices(n=240, seed=1, drift=0.0008):
    rng = np.random.default_rng(seed)
    dates = pd.date_range('2025-01-01', periods=n, freq='D')
    values = 100.0 * np.exp(np.cumsum(rng.normal(drift, 0.01, n)))
    return pd.Series(values, index=dates)


def test_env_shapes_and_wrapper():
    env = R.PositionEnv(_prices())
    assert env.action_dim == 3
    assert env.if_discrete is True
    assert env.state_dim == env.window * env.n_features + 2
    observation, info = env.reset()
    assert observation.shape == (env.state_dim,)
    assert info == {}

    wrapped = R.as_elegantrl(env)
    assert wrapped.state_dim == env.state_dim
    assert wrapped.action_dim == env.action_dim
    assert wrapped.if_discrete is True
    state = wrapped.reset()
    assert state.shape == (env.state_dim,)
    result = wrapped.step(2)
    # elegantrl 的 explore_env 要 5 元组（terminal / truncate 分开 ✓）
    assert len(result) == 5
    assert isinstance(result[2], bool) and isinstance(result[3], bool)


def test_flat_policy_has_zero_return():
    env = R.PositionEnv(_prices())
    metrics = R.evaluate_policy(env, R.FlatPolicy())
    assert metrics['total_return'] == pytest.approx(0.0)
    assert metrics['avg_position'] == 0.0
    assert metrics['cost_total'] == 0.0


def test_buy_and_hold_tracks_price_and_pays_cost():
    prices = _prices()
    env = R.PositionEnv(prices)
    metrics = R.evaluate_policy(env, R.BuyAndHoldPolicy())
    price_return = prices.iloc[-2] / prices.iloc[env.window - 1] - 1.0
    assert metrics['total_return'] == pytest.approx(
        (1.0 - 0.0005) * (1.0 + price_return) - 1.0, rel=1e-4)
    assert metrics['cost_total'] > 0
    assert metrics['avg_position'] == pytest.approx(1.0)


def test_random_policy_runs_and_metrics_complete():
    env = R.PositionEnv(_prices())
    metrics = R.evaluate_policy(env, R.RandomPolicy(seed=3))
    for key in ('n_days', 'total_return', 'annual_return', 'sharpe',
                'max_drawdown', 'turnover_mean', 'cost_total',
                'avg_position'):
        assert key in metrics
    assert len(metrics['episode']) == metrics['n_days']
    assert {'datetime', 'position', 'delta', 'net_return',
            'equity'} <= set(metrics['episode'].columns)


def test_action_out_of_range():
    env = R.PositionEnv(_prices())
    env.reset()
    with pytest.raises(ValueError, match='越界'):
        env.step(env.action_dim)


def test_signal_policy_uses_signal():
    prices = _prices()
    env = R.PositionEnv(prices)
    signal = prices.pct_change(5).shift(1)
    metrics = R.evaluate_policy(env, R.SignalPolicy(signal, threshold=0.0))
    assert 0.0 <= metrics['avg_position'] <= 1.0
    assert metrics['turnover_mean'] >= 0.0


def test_costs_reduce_returns():
    prices = _prices()
    free = R.PositionEnv(prices, config=R.PositionEnvConfig(
        open_cost=0.0, close_cost=0.0))
    paid = R.PositionEnv(prices, config=R.PositionEnvConfig(
        open_cost=0.002, close_cost=0.002))
    policy = R.RandomPolicy(seed=5)
    a = R.evaluate_policy(free, policy)
    b = R.evaluate_policy(paid, R.RandomPolicy(seed=5))
    assert a['total_return'] > b['total_return']
    assert b['cost_total'] > 0


def test_from_panel_and_custom_features():
    dates = pd.date_range('2025-01-01', periods=160, freq='D')
    rng = np.random.default_rng(4)
    close = 100.0 * np.exp(np.cumsum(rng.normal(0.0004, 0.01, 160)))
    panel = Panel.from_frames({'s0': pd.DataFrame({
        'open': close, 'high': close, 'low': close, 'close': close,
        'volume': 1000.0}, index=dates)})
    env = R.PositionEnv.from_panel(
        panel, features={'mom': 'Ref($close, 5) / $close - 1'})
    assert env.n_features == 1
    assert env.prices.index[0] == dates[0]
    metrics = R.evaluate_policy(env, R.FlatPolicy())
    assert metrics['n_days'] == len(dates) - env.window - 1


def test_reset_is_deterministic_with_seed():
    env = R.PositionEnv(_prices(), config=R.PositionEnvConfig(seed=2))
    first, _ = env.reset(seed=2)
    env.step(1)
    env.step(2)
    second, _ = env.reset(seed=2)
    assert np.allclose(first, second)


def test_default_features_are_causal():
    prices = _prices()
    features = R.default_features(prices, window=20)
    assert list(features.columns) == ['ret1', 'ma_gap', 'vol']
    # 特征只依赖当前及过去：把未来数据改掉，前 200 行不变 ✓
    changed = prices.copy()
    changed.iloc[200:] *= 2.0
    altered = R.default_features(changed, window=20)
    assert np.allclose(features.iloc[:200].to_numpy(),
                       altered.iloc[:200].to_numpy(), equal_nan=True)
