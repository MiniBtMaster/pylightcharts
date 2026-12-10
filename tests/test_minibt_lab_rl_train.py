"""``minibt.lab.rl_train``：DQN 训练 / 基线对照 ✓"""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd
import pytest

from minibt.lab import rl_env as R
from minibt.lab import rl_train as T


def _env(n=260, seed=2):
    rng = np.random.default_rng(seed)
    dates = pd.date_range('2025-01-01', periods=n, freq='D')
    prices = pd.Series(100.0 * np.exp(np.cumsum(rng.normal(0.0008, 0.01, n))),
                       index=dates)
    return R.PositionEnv(prices, config=R.PositionEnvConfig(window=10))


def test_train_dqn_smoke_returns_history_and_table():
    env = _env()
    result = T.train_dqn(env, T.RlTrainConfig(
        horizon=64, loops=2, net_dims=(32, 32), warmup=64, seed=0))
    assert set(result) >= {'agent', 'policy', 'metrics', 'history', 'table'}
    history = result['history']
    assert len(history) == 2
    assert {'loop', 'steps', 'reward_mean', 'buffer'} <= set(history.columns)
    assert history['buffer'].iloc[-1] > 0
    table = result['table']
    assert set(table['policy']) == {'flat', 'buy_and_hold', 'random', 'dqn'}
    assert {'total_return', 'sharpe', 'max_drawdown', 'cost_total'} <= set(
        table.columns)
    assert result['metrics']['n_days'] > 0


def test_compare_policies_includes_baselines():
    env = _env()
    table = T.compare_policies(env, [R.FlatPolicy(), R.BuyAndHoldPolicy()])
    assert list(table['policy']) == ['flat', 'buy_and_hold']
    assert table.loc[table['policy'] == 'flat', 'total_return'].iloc[0] == 0.0


def test_greedy_policy_returns_valid_action():
    env = _env()
    result = T.train_dqn(env, T.RlTrainConfig(
        horizon=32, loops=1, net_dims=(16,), warmup=10_000, seed=1))
    policy = result['policy']
    observation, _ = env.reset()
    action = policy(observation, env)
    assert 0 <= action < env.action_dim


def test_train_and_compare_with_signal():
    env = _env()
    signal = env.prices.pct_change(5).shift(1)
    result = T.train_and_compare(env, T.RlTrainConfig(
        horizon=32, loops=1, net_dims=(16,), warmup=10_000, seed=1),
        signal=signal)
    assert set(result['table']['policy']) == {
        'flat', 'buy_and_hold', 'random', 'signal', 'dqn'}


def test_multi_seed_runs_and_stitches_oos():
    env = _env(n=260)
    dates = env.prices.index
    result = T.train_multi_seed(
        env, T.RlTrainConfig(horizon=32, loops=1, net_dims=(16,),
                             warmup=10_000, seed=0),
        seeds=(0, 1),
        train_range=(dates[5], dates[169]),
        test_range=(dates[170], dates[239]))
    assert len(result['seeds']) == 2
    assert set(result['seeds']['seed']) == {0, 1}
    assert len(result['oos_returns']) == 69   # 170..238（_end 不含）✓
    assert 'total_return' in result['summary']
    assert result['summary']['total_return']['n'] == 2
    # 跑完恢复全样本区间 ✓
    assert env.range_dates()[1] == dates[-2]


def test_walk_forward_rl_windows():
    env = _env(n=260)
    result = T.walk_forward_rl(
        env, T.RlTrainConfig(horizon=32, loops=1, net_dims=(16,),
                             warmup=10_000, seed=0),
        train=80, test=20, step=20, seeds=(0, 1))
    summary = result['summary']
    assert summary['n_windows'] >= 1
    assert summary['seeds'] == [0, 1]
    windows = result['windows']
    assert {'window', 'train_start', 'test_start', 'test_return',
            'seed_return_std'} <= set(windows.columns)
    assert len(result['seeds']) == summary['n_windows'] * 2
    assert len(result['oos_returns']) > 0


def test_seed_summary_reports_mean_and_std():
    frame = pd.DataFrame({'total_return': [0.1, 0.2, 0.3],
                          'sharpe': [1.0, 2.0, 3.0]})
    summary = T.seed_summary(frame)
    assert summary['total_return']['mean'] == pytest.approx(0.2)
    assert summary['total_return']['std'] == pytest.approx(0.1)
    assert summary['total_return']['positive_ratio'] == 1.0


def test_dqn_update_has_no_loss_shape_warning():
    """q_value 必须 squeeze 成 (batch,)：否则 MSE 广播并告警 ✗"""
    env = _env()
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter('always')
        T.train_dqn(env, T.RlTrainConfig(
            horizon=64, loops=2, net_dims=(32, 32), warmup=64, seed=0))
    messages = [str(item.message) for item in caught
                if issubclass(item.category, UserWarning)]
    assert not [item for item in messages if 'target size' in item], messages


def test_bad_train_config():
    env = _env()
    with pytest.raises(ValueError):
        T.train_dqn(env, T.RlTrainConfig(loops=0))
    with pytest.raises(ValueError):
        T.train_dqn(env, T.RlTrainConfig(horizon=2))
