"""``minibt.lab.allocation``：等权 / 等风险 / 风险预算 / 信号合成 ✓"""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from minibt.lab import allocation as A


def _returns(n=300, seed=3):
    rng = np.random.default_rng(seed)
    dates = pd.date_range('2025-01-01', periods=n, freq='D')
    return pd.DataFrame({
        'low': rng.normal(0.0004, 0.005, n),
        'mid': rng.normal(0.0004, 0.01, n),
        'high': rng.normal(0.0004, 0.02, n),
    }, index=dates)


def test_equal_weights_sum_to_one():
    weights = A.equal_weights(_returns())
    assert weights.sum() == pytest.approx(1.0)
    assert weights.round(6).tolist() == [pytest.approx(1 / 3)] * 3


def test_inverse_vol_favors_low_vol():
    weights = A.inverse_volatility(_returns())
    assert weights['low'] > weights['mid'] > weights['high']
    assert weights.sum() == pytest.approx(1.0)


def test_risk_parity_equalizes_risk_contributions():
    returns = _returns()
    weights = A.risk_parity(returns)
    cov = np.cov(returns.to_numpy().T, ddof=1)
    contribution = weights.to_numpy() * (cov @ weights.to_numpy())
    share = contribution / contribution.sum()
    assert np.allclose(share, 1 / 3, atol=0.01)
    assert weights.sum() == pytest.approx(1.0)


def test_risk_budget_respects_budgets():
    returns = _returns()
    budgets = {'low': 0.5, 'mid': 0.3, 'high': 0.2}
    weights = A.risk_budget_weights(returns, budgets)
    cov = np.cov(returns.to_numpy().T, ddof=1)
    contribution = weights.to_numpy() * (cov @ weights.to_numpy())
    share = contribution / contribution.sum()
    values = [share[list(returns.columns).index(name)] for name in budgets]
    assert np.allclose(values, list(budgets.values()), atol=0.02)


def test_rolling_weights_do_not_look_ahead():
    returns = _returns()
    changed = returns.copy()
    changed.iloc[200:] *= -3.0
    original = A.rolling_weights(returns, method='risk_parity',
                                 window=60, rebalance=20)
    altered = A.rolling_weights(changed, method='risk_parity',
                                window=60, rebalance=20)
    assert np.allclose(original.iloc[:200].to_numpy(),
                       altered.iloc[:200].to_numpy(), equal_nan=True)


def test_allocate_metrics_and_report():
    result = A.allocate(_returns(), method='inverse_vol', window=60,
                        rebalance=20, cost=0.0005)
    assert len(result.net) == 300
    assert result.weights.iloc[-1].sum() == pytest.approx(1.0)
    assert result.metrics['turnover_mean'] > 0
    assert result.metrics['cost_total'] > 0
    frame = result.report_normal()
    assert {'bench', 'return', 'cost', 'turnover'} <= set(frame.columns)
    data = result.report_data()
    assert 'cum_return_wo_cost' in data.columns
    assert 'return_wo_mdd' in data.columns


def test_allocate_equal_has_no_rebalance_turnover():
    result = A.allocate(_returns(), method='equal', window=60, rebalance=20,
                        cost=0.0)
    # 只在首次建仓有换手 ✓
    assert result.metrics['turnover_mean'] < 0.01


def test_combine_signals_equal_rank_average():
    frame = _returns()
    a = frame
    b = -frame                       # 反向信号 → 排名相反
    combined = A.combine_signals({'a': a, 'b': b})
    expected = (a.rank(axis=1, pct=True) + b.rank(axis=1, pct=True)) / 2
    assert np.allclose(combined.to_numpy(), expected.to_numpy())


def test_combine_signals_weights():
    frame = _returns()
    a = frame
    b = -frame
    combined = A.combine_signals({'a': a, 'b': b},
                                 weights={'a': 0.75, 'b': 0.25})
    expected = (a.rank(axis=1, pct=True) * 0.75
                + b.rank(axis=1, pct=True) * 0.25)
    assert np.allclose(combined.to_numpy(), expected.to_numpy())


def test_combine_portfolios_from_series_and_result():
    returns = _returns()
    series = {'a': returns['low'], 'b': returns['mid']}

    class FakeResult:
        report_normal = pd.DataFrame({
            'return': returns['high'], 'cost': 0.0001, 'bench': 0.0,
            'turnover': 0.0,
        })

    combined = A.combine_portfolios({'a': series['a'], 'b': series['b'],
                                     'c': FakeResult()}, method='equal')
    assert combined.weights.shape[1] == 3
    assert combined.net.notna().sum() > 0


def test_result_save(tmp_path):
    result = A.allocate(_returns(), method='risk_parity')
    paths = result.save(tmp_path)
    names = {path.replace('\\', '/').split('/')[-1] for path in paths}
    assert {'allocation_weights.csv', 'allocation_returns.csv',
            'allocation.json'} <= names


def test_unknown_method_and_empty():
    with pytest.raises(ValueError):
        A.rolling_weights(_returns(), method='nope')
    with pytest.raises(ValueError):
        A.equal_weights(pd.DataFrame())
