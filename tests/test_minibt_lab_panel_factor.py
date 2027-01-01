"""``minibt.lab.panel_factor``：IC / 分组 / 多空 / 月度 IC / 自相关 / 换手 ✓"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

from minibt.lab.panel import Panel
from minibt.lab.panel_factor import evaluate_panel_factor


def _panel(n=160, instruments=('a', 'b', 'c', 'd', 'e', 'f')):
    rng = np.random.default_rng(3)
    dates = pd.date_range('2026-01-01', periods=n, freq='D')
    frames = {}
    for index, name in enumerate(instruments):
        returns = rng.normal(0.0004, 0.01, n)
        close = 100.0 * np.exp(np.cumsum(returns))
        frames[name] = pd.DataFrame({
            'open': close, 'high': close * 1.01, 'low': close * 0.99,
            'close': close, 'volume': 1000.0 + index,
        }, index=dates)
    return Panel.from_frames(frames)


def test_predictive_factor_has_high_ic_and_monotonic_groups():
    panel = _panel()
    label = panel.returns(1)
    rng = np.random.default_rng(4)
    factor = label + rng.normal(0.0, 0.002, label.shape)
    report = evaluate_panel_factor(factor, label=label, name='good')

    assert report.mode == 'cross-section'
    assert report.summary['ic_mean'] > 0.5
    assert report.summary['rank_ic_mean'] > 0.5
    assert report.summary['long_short_mean'] > 0
    assert report.summary['n_days'] > 100

    groups = report.layered
    assert groups.index[0] == 'Group1'
    assert groups.iloc[0] > groups.iloc[-1]        # Group1 = 分数最高 ✓


def test_noise_factor_has_low_ic():
    panel = _panel()
    label = panel.returns(1)
    rng = np.random.default_rng(5)
    factor = pd.DataFrame(rng.normal(size=label.shape),
                          index=label.index, columns=label.columns)
    report = evaluate_panel_factor(factor, label=label)
    assert abs(report.summary['ic_mean']) < 0.15


def test_monthly_ic_distribution_qq_and_turnover():
    panel = _panel()
    label = panel.returns(1)
    rng = np.random.default_rng(6)
    factor = label + rng.normal(0.0, 0.002, label.shape)
    report = evaluate_panel_factor(factor, label=label)

    assert not report.monthly_ic.empty
    assert report.monthly_ic.index.name == 'year'
    assert report.monthly_ic.columns.name == 'month'
    assert report.ic_distribution['n'] == report.ic.dropna().size
    assert len(report.ic_distribution['bins']) == len(
        report.ic_distribution['counts'])
    assert report.qq['n'] == report.ic.dropna().size
    assert len(report.qq['theoretical']) == len(report.qq['observed'])
    assert report.turnover['Top'].dropna().between(0.0, 1.0).all()
    assert report.autocorr.dropna().between(-1.0, 1.0).all()


def test_group_count_capped_by_instruments():
    panel = _panel(instruments=('a', 'b'))
    label = panel.returns(1)
    report = evaluate_panel_factor(label, label=label, n_groups=5)
    assert report.meta['n_groups'] == 2
    assert list(report.group_returns.columns) == [
        'Group1', 'Group2', 'long-short', 'long-average']


def test_lag_shifts_factor():
    panel = _panel()
    label = panel.returns(1)
    factor = label.copy()
    on_time = evaluate_panel_factor(factor, label=label, lag=0)
    lagged = evaluate_panel_factor(factor, label=label, lag=1)
    assert on_time.summary['ic_mean'] > lagged.summary['ic_mean']


def test_single_instrument_time_series_mode():
    panel = _panel(instruments=('a',))
    label = panel.returns(1)
    factor = panel['close'].pct_change(5).iloc[:, 0]
    report = evaluate_panel_factor(factor, label=label, ic_window=20)
    assert report.mode == 'time-series'
    assert report.summary['n_days'] > 0
    assert report.ic.notna().sum() > 0
    assert report.ic_distribution['n'] == report.ic.dropna().size
    assert not report.layered.empty


def test_report_save(tmp_path):
    panel = _panel()
    label = panel.returns(1)
    report = evaluate_panel_factor(label, label=label, name='demo')
    paths = report.save(tmp_path)
    names = {path.replace('\\', '/').split('/')[-1] for path in paths}
    assert {'panel_factor_demo.json', 'panel_factor_demo_ic.csv',
            'panel_factor_demo_group_cum.csv',
            'panel_factor_demo_turnover.csv'} <= names
    payload = json.loads((tmp_path / 'panel_factor_demo.json').read_text(
        encoding='utf-8'))
    assert payload['summary']['mode'] == 'cross-section'
    assert payload['monthly_ic']['months']


def test_label_and_panel_both_missing():
    with pytest.raises(ValueError):
        evaluate_panel_factor(pd.DataFrame({'a': [1.0, 2.0]}))
