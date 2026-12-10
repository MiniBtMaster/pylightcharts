"""``minibt.lab.report``：7 张图的构建（pylightcharts）✓"""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from minibt.lab import Panel, evaluate_panel_factor
from minibt.lab import report as R


@pytest.fixture()
def report():
    rng = np.random.default_rng(9)
    n = 260
    dates = pd.date_range('2025-01-01', periods=n, freq='D')
    frames = {}
    for index, name in enumerate(('a', 'b', 'c', 'd', 'e')):
        close = 100.0 * np.exp(np.cumsum(rng.normal(0.0004, 0.01, n)))
        frames[name] = pd.DataFrame({
            'open': close, 'high': close * 1.01, 'low': close * 0.99,
            'close': close, 'volume': 1000.0 + index}, index=dates)
    panel = Panel.from_frames(frames)
    label = panel.returns(1)
    factor = label + rng.normal(0.0, 0.002, label.shape)
    return evaluate_panel_factor(factor, label=label, name='demo')


QLIB_SIZES = {
    'group_cum': (940, 498),
    'distribution': (940, 413),
    'ic': (940, 489),
    'monthly_ic': (940, 465),
    'ic_hist': (940, 453),
    'qq': (940, 453),
    'autocorr': (940, 495),
}


def test_chart_sizes_match_qlib_reference_images(report):
    charts = R.build_charts(report)
    for name, chart in charts.items():
        assert chart._viewport == QLIB_SIZES[name], name


def test_light_theme_sets_page_background(report):
    chart = R.group_cumulative(report, theme='light')
    assert chart.win._theme['background'] == '#ffffff'
    dark = R.group_cumulative(report, theme='dark')
    assert dark.win._theme['background'] == '#0e1117'


def test_charts_carry_title_and_legend(report):
    charts = R.build_charts(report)
    html = charts['group_cum'].to_html()
    assert 'Cumulative Return' in html
    assert 'report-title' in html and 'report-legend' in html
    assert 'Group1' in html and 'long-short' in html
    html = charts['ic'].to_html()
    assert 'Information Coefficient (IC)' in html
    html = charts['monthly_ic'].to_html()
    assert 'Monthly IC' in html


def test_build_charts_returns_all_six(report):
    charts = R.build_charts(report)
    assert list(charts) == ['group_cum', 'distribution', 'ic', 'monthly_ic',
                            'ic_hist', 'qq', 'autocorr']
    for chart in charts.values():
        html = chart.to_html()
        assert len(html) > 1000
        assert 'lightweight' in html.lower()


def test_group_cumulative_has_one_series_per_column(report):
    chart = R.group_cumulative(report)
    names = [line.name for line in chart.lines()]
    assert names == list(report.group_cum.columns)
    assert len(names) >= 4          # Group1..N + long-short + long-average


def test_distribution_has_two_panes(report):
    chart = R.return_distribution(report)
    assert chart.pane_count() == 2
    assert len(chart.lines()) == 4   # 每个 pane：直方图 + KDE


def test_ic_and_autocorr_are_time_charts(report):
    ic = R.ic_series(report)
    names = [line.name for line in ic.lines()]
    assert 'IC > 0' in names and 'Rank IC' in names
    # 全正 IC 时没有 IC<0 是正常的（不再建空 series → LWC 不会报 null）✓
    autocorr = R.autocorrelation(report)
    assert [line.name for line in autocorr.lines()] == ['Auto Correlation']


def test_monthly_ic_uses_years_as_prices(report):
    chart = R.monthly_ic(report)
    assert [line.name for line in chart.lines()] == ['Monthly IC']
    assert chart.pane_count() == 1


def test_ic_distribution_and_qq_are_numeric(report):
    hist = R.ic_distribution(report)
    qq = R.ic_qq(report)
    assert hist._time_based is False
    assert qq._time_based is False


def test_single_instrument_skips_cross_section_charts():
    rng = np.random.default_rng(4)
    dates = pd.date_range('2026-01-01', periods=120, freq='D')
    close = 100.0 * np.exp(np.cumsum(rng.normal(0, 0.01, 120)))
    panel = Panel.from_frames({'a': pd.DataFrame({
        'close': close, 'high': close, 'low': close, 'open': close,
        'volume': 1000.0}, index=dates)})
    report = evaluate_panel_factor(panel['close'].pct_change(5),
                                   panel=panel, ic_window=20)
    assert report.mode == 'time-series'
    charts = R.build_charts(report)
    assert 'group_cum' not in charts
    assert 'ic' in charts


def test_save_charts_writes_html(tmp_path, report):
    paths = R.save_charts(report, tmp_path, prefix='demo')
    assert set(paths) == set(R.build_charts(report))
    for path in paths.values():
        assert (tmp_path / path.split('\\')[-1].split('/')[-1]).is_file()


def test_portfolio_report_plots_available_columns():
    dates = pd.date_range('2026-01-01', periods=20, freq='D')
    raw = pd.DataFrame({
        'bench': np.linspace(0, 0.001, 20),
        'return': np.linspace(0.0001, 0.003, 20),
        'cost': np.full(20, 0.0002),
        'turnover': np.full(20, 0.2),
    }, index=dates)
    chart = R.portfolio_report(raw)
    names = [line.name for line in chart.lines()]
    assert chart.pane_count() == 7
    assert {'cum_bench', 'cum_return_wo_cost', 'turnover'} <= set(names)

    partial = pd.DataFrame({
        'cum_bench': np.linspace(0, 0.1, 20),
        'cum_return_wo_cost': np.linspace(0, 0.2, 20),
        'turnover': np.full(20, 0.2),
    }, index=dates)
    partial_chart = R.portfolio_report(partial)
    assert partial_chart.pane_count() == 2
    assert 'cum_bench' in [line.name for line in partial_chart.lines()]
