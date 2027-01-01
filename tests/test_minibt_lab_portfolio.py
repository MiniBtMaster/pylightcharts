"""``minibt.lab.portfolio``：TopkDropout / 成本 / 涨跌停 / 报告字段 ✓"""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from minibt.lab.panel import Panel
from minibt.lab.portfolio import (PortfolioBacktest, PortfolioConfig,
                                  TopkDropoutStrategy, WeightStrategy,
                                  build_report_data)
from minibt.lab import report as charts


def _panel(n=160, count=8, seed=12):
    rng = np.random.default_rng(seed)
    dates = pd.date_range('2025-01-01', periods=n, freq='D')
    frames = {}
    for index in range(count):
        name = f's{index}'
        close = 100.0 * np.exp(np.cumsum(rng.normal(0.0003, 0.01, n)))
        frames[name] = pd.DataFrame({
            'open': close * np.exp(rng.normal(0, 0.001, n)),
            'high': close * 1.01, 'low': close * 0.99,
            'close': close, 'volume': 1000.0 + index}, index=dates)
    return Panel.from_frames(frames)


def test_topk_dropout_holds_at_most_topk():
    panel = _panel()
    signal = panel.returns(1).shift(-1)
    result = PortfolioBacktest(
        PortfolioConfig(topk=3, n_drop=1)).run(panel, signal)
    per_day = result.positions.groupby('datetime').size()
    assert per_day.max() <= 3
    assert result.report_normal.shape[0] == len(panel.dates) - 1


def test_perfect_signal_makes_money_and_costs_hurt():
    panel = _panel()
    signal = panel.returns(1).shift(-1)
    free = PortfolioBacktest(PortfolioConfig(
        topk=3, n_drop=1, open_cost=0.0, close_cost=0.0)).run(panel, signal)
    paid = PortfolioBacktest(PortfolioConfig(
        topk=3, n_drop=1)).run(panel, signal)
    assert free.metrics()['total_return_w_cost'] > 0
    assert free.metrics()['total_return_w_cost'] > paid.metrics()[
        'total_return_w_cost']
    assert paid.report_normal['cost'].sum() > 0
    assert paid.report_normal['turnover'].mean() > 0


def test_report_normal_and_report_data_fields():
    panel = _panel()
    signal = panel.returns(1).shift(-1)
    result = PortfolioBacktest(PortfolioConfig(topk=3)).run(panel, signal)
    for column in ('bench', 'return', 'cost', 'turnover', 'equity'):
        assert column in result.report_normal.columns
    data = result.report_data()
    assert list(data.columns) == [
        'cum_bench', 'cum_return_wo_cost', 'cum_return_w_cost',
        'return_wo_mdd', 'return_w_cost_mdd', 'cum_ex_return_wo_cost',
        'cum_ex_return_w_cost', 'cum_ex_return_wo_cost_mdd',
        'cum_ex_return_w_cost_mdd', 'turnover']
    # cum_* = 日收益累加（qlib 口径，不是复利 ✓）
    assert data['cum_return_wo_cost'].iloc[-1] == pytest.approx(
        result.report_normal['return'].sum())
    assert data['return_wo_mdd'].max() <= 1e-9


def test_build_report_data_matches_formula():
    index = pd.date_range('2026-01-01', periods=4, freq='D')
    frame = pd.DataFrame({
        'bench': [0.01, -0.01, 0.0, 0.02],
        'return': [0.02, -0.02, 0.01, 0.0],
        'cost': [0.001, 0.0, 0.002, 0.0],
        'turnover': [0.5, 0.0, 0.5, 0.0],
    }, index=index)
    data = build_report_data(frame)
    assert data['cum_return_w_cost'].iloc[-1] == pytest.approx(0.01 - 0.003)
    assert data['cum_ex_return_wo_cost'].iloc[-1] == pytest.approx(
        (frame['return'] - frame['bench']).sum())
    assert data['turnover'].iloc[0] == 0.5


def test_benchmark_and_excess_returns():
    panel = _panel()
    signal = panel.returns(1).shift(-1)
    benchmark = panel.returns(1).mean(axis=1)
    result = PortfolioBacktest(PortfolioConfig(topk=3)).run(
        panel, signal, benchmark=benchmark)
    expected = benchmark.reindex(result.report_normal.index).fillna(0.0)
    assert np.allclose(result.report_normal['bench'].to_numpy(),
                       expected.to_numpy())


def test_limit_threshold_locks_jumping_instrument():
    """涨跌停当天不能调仓 → 换手应该更低 ✓"""
    panel = _panel()
    signal = panel.returns(1).shift(-1)
    # 人为制造一个每天 +20% 的跳空（超过阈值）
    open_wide = panel['open'].copy()
    open_wide['s0'] = panel['close']['s0'] * 1.2
    panel_jump = Panel(fields={**panel.fields, 'open': open_wide})
    free = PortfolioBacktest(PortfolioConfig(topk=2, n_drop=1)).run(
        panel_jump, signal)
    locked = PortfolioBacktest(PortfolioConfig(
        topk=2, n_drop=1, limit_threshold=0.1)).run(panel_jump, signal)
    assert locked.report_normal['turnover'].mean() <= \
        free.report_normal['turnover'].mean() + 1e-9


def test_weight_strategy_uses_given_weights():
    panel = _panel(count=3)
    weights = pd.DataFrame(0.0, index=panel.dates, columns=panel.instruments)
    weights['s0'] = 0.5
    weights['s1'] = 0.5
    result = PortfolioBacktest(
        strategy=WeightStrategy(weights),
        config=PortfolioConfig(topk=2, shift=1)).run(panel, panel.returns(0))
    held = set(result.positions['instrument'].unique())
    assert held == {'s0', 's1'}
    assert result.report_normal['turnover'].iloc[0] == pytest.approx(1.0)


def test_extreme_costs_never_make_equity_negative():
    """成本再高也不能把净值算成负数（爆仓 → 0，停止交易 ✓）"""
    panel = _panel(n=80, count=4)
    signal = panel.returns(1).shift(-1)
    result = PortfolioBacktest(PortfolioConfig(
        topk=1, n_drop=1, open_cost=0.5, close_cost=0.5)).run(panel, signal)
    assert (result.report_normal['equity'] >= 0).all()
    assert result.report_normal['equity'].min() < 1e-6
    assert (result.report_normal['cost'] <= 0.99 + 1e-12).all()


def test_portfolio_report_renders_seven_panes():
    panel = _panel()
    signal = panel.returns(1).shift(-1)
    result = PortfolioBacktest(PortfolioConfig(topk=3)).run(panel, signal)
    chart = charts.portfolio_report(result.report_normal)
    assert chart.pane_count() == 7
    assert len(chart.lines()) == 10
    assert 'cum_bench' in [line.name for line in chart.lines()]


def test_portfolio_result_save(tmp_path):
    panel = _panel()
    result = PortfolioBacktest(PortfolioConfig(topk=3)).run(
        panel, panel.returns(1).shift(-1))
    paths = result.save(tmp_path)
    names = {path.replace('\\', '/').split('/')[-1] for path in paths}
    assert 'portfolio.json' in names
    assert 'portfolio_report_normal.csv' in names
    assert 'portfolio_positions.csv' in names


def test_topk_strategy_direct_call():
    signal = pd.Series({'a': 3.0, 'b': 2.0, 'c': 1.0, 'd': 0.5})
    strategy = TopkDropoutStrategy(topk=2, n_drop=1)
    # 空仓：直接买前 2 名 ✓
    fresh = strategy.target(signal, [], pd.Series(dtype=float))
    assert set(fresh.index) == {'a', 'b'}
    # 持有 c/d：只换掉表现最差的 d 之外的一个（c 分数更高，先留 d？）
    # qlib 口径：drop_pool 按分数**升序**卖 —— d 最差先卖，n_drop=1 → 卖 d、买 a
    target = strategy.target(signal, ['c', 'd'], pd.Series(dtype=float))
    assert set(target.index) == {'a', 'c'}
    assert target.sum() == pytest.approx(1.0)
