"""``minibt.lab.factor``：IC / 分层 / 衰减 / 换手 + 判定 ✓"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

from minibt.lab.factor import (evaluate_factor, factor_correlation,
                               forward_returns, quantile_turnover)


@pytest.fixture()
def market():
    """价格 + 「真有预测力」因子 + 纯噪声因子 ✓"""
    rng = np.random.default_rng(42)
    n = 1200
    returns = rng.normal(0.0002, 0.01, n)
    price = pd.Series(
        100.0 * np.exp(np.cumsum(returns)),
        index=pd.date_range('2024-01-01', periods=n, freq='h'))
    future = forward_returns(price, 1)
    good = future.fillna(0.0) + rng.normal(0.0, 0.005, n)
    noise = pd.Series(rng.normal(0.0, 1.0, n), index=price.index)
    return price, good, noise


def test_forward_returns_align_and_avoid_lookahead(market):
    price, _, _ = market
    fwd = forward_returns(price, 3)
    assert np.isnan(fwd.iloc[-3:]).all()            # 末尾 3 根没有"未来" ✓
    assert fwd.iloc[0] == pytest.approx(price.iloc[3] / price.iloc[0] - 1.0)
    with pytest.raises(ValueError):
        forward_returns(price, 0)


def test_predictive_factor_passes_and_noise_fails(market):
    price, good, noise = market
    report = evaluate_factor(good, price=price, name='good')
    summary = report.summary()
    assert summary['passed'] is True, summary
    assert summary['primary_ic'] > 0.3

    noise_report = evaluate_factor(noise, price=price, name='noise')
    assert noise_report.summary()['passed'] is False
    assert noise_report.summary()['reasons']


def test_ic_decays_with_horizon_for_one_bar_edge(market):
    price, good, _ = market
    report = evaluate_factor(good, price=price, horizons=(1, 2, 5, 10))
    ic = report.to_frame()['ic']
    assert ic.loc[1] > ic.loc[5] > ic.loc[10]       # 预测力随 horizon 衰减 ✓
    assert list(report.to_frame().index) == [1, 2, 5, 10]


def test_layered_returns_are_monotonic_for_predictive_factor(market):
    price, good, _ = market
    report = evaluate_factor(good, price=price, n_groups=5)
    layered = report.layered_frame()[1].dropna()
    assert len(layered) == 5
    assert layered.iloc[-1] > layered.iloc[0]       # 高因子 → 高未来收益 ✓
    assert report.monotonicity[1] > 0.8


def test_negative_factor_is_passed_with_negative_direction(market):
    price, good, _ = market
    report = evaluate_factor(-good, price=price, name='reversed')
    assert report.summary()['passed'] is True
    assert report.summary()['primary_ic'] < 0
    # 反向因子的分层单调性同样应该为负 ✓
    assert report.monotonicity[1] < -0.8


def test_evaluate_factor_accepts_returns_only(market):
    price, good, _ = market
    report = evaluate_factor(good, returns=forward_returns(price, 1), name='only')
    assert list(report.to_frame().index) == [1]
    with pytest.raises(ValueError):
        evaluate_factor(good)


def test_factor_correlation_flags_duplicates(market):
    _, good, noise = market
    frame = pd.DataFrame({'a': good, 'b': good * 2 + noise * 0.001,
                          'c': noise})
    corr, pairs = factor_correlation(frame, threshold=0.8)
    assert corr.shape == (3, 3)
    assert any({item['left'], item['right']} == {'a', 'b'} for item in pairs)
    assert all(abs(item['corr']) >= 0.8 for item in pairs)


def test_quantile_turnover_between_zero_and_one(market):
    _, good, _ = market
    turnover = quantile_turnover(good, n_groups=5)
    assert len(turnover) == 5
    assert turnover.between(0.0, 1.0).all()


def test_report_saves_json_and_csv(tmp_path, market):
    price, good, _ = market
    report = evaluate_factor(good, price=price, name='good', horizons=(1, 5))
    paths = report.save(tmp_path)
    names = {path.split('\\')[-1].split('/')[-1] for path in paths}
    assert {'factor_good.json', 'factor_good_ic.csv',
            'factor_good_layered.csv'} <= names
    payload = json.loads((tmp_path / 'factor_good.json').read_text(encoding='utf-8'))
    assert payload['summary']['passed'] is True
    assert payload['summary']['name'] == 'good'
    assert [item['horizon'] for item in payload['ic']] == [1, 5]
