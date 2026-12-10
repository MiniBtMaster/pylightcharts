"""``minibt.lab.metrics``：PSR / DSR / PBO / bootstrap 的数值护栏 ✓"""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from minibt.lab.metrics import (
    bootstrap_ci, cumulative_returns, deflated_sharpe_ratio, equity_to_returns,
    expected_max_sharpe, max_drawdown, normal_cdf, normal_ppf, pbo_cscv,
    probabilistic_sharpe_ratio, sharpe_ratio)


def test_normal_distribution_helpers_roundtrip():
    assert normal_cdf(0.0) == pytest.approx(0.5, abs=1e-12)
    assert normal_ppf(0.5) == pytest.approx(0.0, abs=1e-12)
    assert normal_ppf(0.975) == pytest.approx(1.959964, abs=1e-5)
    assert np.isnan(normal_ppf(0.0)) and np.isnan(normal_ppf(1.0))


def test_equity_and_returns_roundtrip():
    equity = pd.Series([100.0, 110.0, 121.0])
    returns = equity_to_returns(equity)
    assert len(returns) == 2
    assert returns.tolist() == pytest.approx([0.1, 0.1])
    curve = cumulative_returns(returns)
    assert curve.iloc[-1] == pytest.approx(0.21)


def test_sharpe_annualizes_and_matches_manual_formula():
    rng = np.random.default_rng(0)
    returns = pd.Series(rng.normal(0.001, 0.01, 2000))
    manual = returns.mean() / returns.std(ddof=1) * np.sqrt(252)
    assert sharpe_ratio(returns) == pytest.approx(manual, rel=1e-9)
    assert sharpe_ratio(returns, annualize=False) == pytest.approx(
        manual / np.sqrt(252), rel=1e-9)
    assert np.isnan(sharpe_ratio([0.01, 0.01, 0.01]))   # 零波动 → nan


def test_max_drawdown_handles_negative_first_return():
    """曾经踩过的坑：第一根收益为负 → cummax 为负 → 回撤算出 -inf ✗"""
    returns = pd.Series([-0.01, -0.02, 0.03, -0.01, 0.05])
    value = max_drawdown(returns)
    assert np.isfinite(value) and value < 0
    assert max_drawdown(pd.Series([0.01, 0.02, 0.03])) == 0.0
    equity = pd.Series([100.0, 90.0, 95.0, 80.0, 120.0])
    assert max_drawdown(equity, is_equity=True) == pytest.approx(-0.2)


def test_psr_grows_with_more_samples_and_higher_sharpe():
    low = probabilistic_sharpe_ratio(0.1, 100)
    high = probabilistic_sharpe_ratio(0.1, 2000)
    assert low < high < 1.0
    assert probabilistic_sharpe_ratio(0.3, 500) > probabilistic_sharpe_ratio(0.1, 500)
    # 基准等于自身 → 50%
    assert probabilistic_sharpe_ratio(0.2, 500, benchmark=0.2) == pytest.approx(
        0.5, abs=1e-9)


def test_expected_max_sharpe_is_zero_without_trials():
    assert expected_max_sharpe(1, 0.01) == 0.0
    values = [expected_max_sharpe(n, 0.01) for n in (2, 10, 100, 1000)]
    assert values == sorted(values)                      # 试得越多，运气越高 ✓
    assert expected_max_sharpe(100, 0.04) > expected_max_sharpe(100, 0.01)


def test_deflated_sharpe_needs_more_evidence_when_many_trials():
    rng = np.random.default_rng(7)
    returns = pd.Series(rng.normal(0.0008, 0.01, 1200))
    single = deflated_sharpe_ratio(returns, n_trials=1)
    many = deflated_sharpe_ratio(returns, n_trials=500, var_sr=0.0025)
    assert single['dsr'] == pytest.approx(single['psr'], abs=1e-9)
    assert many['dsr'] < single['dsr']
    assert many['sr_benchmark_period'] > 0
    assert set(single) >= {'sharpe_annual', 'psr', 'dsr', 'significant'}


def test_deflated_sharpe_accepts_trial_sharpes():
    rng = np.random.default_rng(11)
    returns = pd.Series(rng.normal(0.0015, 0.01, 800))
    trials = rng.normal(0.0, 0.05, 120)
    payload = deflated_sharpe_ratio(returns, trial_sharpes=trials)
    assert payload['n_trials'] == 120
    assert payload['var_sr'] == pytest.approx(float(np.var(trials, ddof=1)))


def test_pbo_flags_random_noise_and_accepts_real_edge():
    rng = np.random.default_rng(5)
    noise = pd.DataFrame(rng.normal(0.0, 0.01, (600, 8)))
    pbo_noise = pbo_cscv(noise)['pbo']
    assert 0.3 <= pbo_noise <= 0.7, pbo_noise      # 纯噪声：约 50% ✓

    edge = pd.DataFrame(rng.normal(0.0, 0.01, (600, 8)))
    edge[0] = rng.normal(0.003, 0.01, 600)         # 第 0 列真有优势
    assert pbo_cscv(edge)['pbo'] < pbo_noise


def test_pbo_requires_at_least_two_trials():
    with pytest.raises(ValueError):
        pbo_cscv(pd.DataFrame({'only': np.random.default_rng(0).normal(size=50)}))


def test_bootstrap_ci_brackets_the_estimate():
    rng = np.random.default_rng(3)
    returns = pd.Series(rng.normal(0.001, 0.01, 1500))
    payload = bootstrap_ci(returns, n_boot=300, seed=1)
    assert payload['low'] < payload['estimate'] < payload['high']
    # 块 bootstrap 的区间通常更宽（自相关）✓
    blocked = bootstrap_ci(returns, n_boot=300, seed=1, block_size=20)
    assert blocked['high'] - blocked['low'] >= payload['high'] - payload['low'] - 0.5
