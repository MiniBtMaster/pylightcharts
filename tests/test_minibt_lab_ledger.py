"""``minibt.lab.ledger``：实验台账 / 数据校验和 / 回测记录 ✓"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

from minibt.lab.ledger import (Ledger, RunRecord, describe_data,
                               metrics_from_stats, sha256_file,
                               strategy_returns)


@pytest.fixture()
def ledger(tmp_path):
    return Ledger(tmp_path / 'strategy-lab')


def test_record_and_frame_roundtrip(ledger):
    record = ledger.record('backtest', strategy='001_pp_trend',
                           params={'length1': 20}, metrics={'sharpe': 1.2},
                           tags=['pp'], notes='first')
    assert record.run_id.startswith('BT-')
    assert (ledger.root / 'runs.jsonl').is_file()
    assert (ledger.root / 'runs.csv').is_file()

    frame = ledger.to_frame()
    assert frame.shape[0] == 1
    assert frame.loc[0, 'param_length1'] == 20
    assert frame.loc[0, 'metric_sharpe'] == 1.2
    assert ledger.get(record.run_id).notes == 'first'


def test_add_is_idempotent_by_run_id(ledger):
    record = RunRecord.create(stage='backtest', strategy='x', run_id='BT-fixed')
    ledger.add(record)
    ledger.add(record)
    assert len(ledger.records()) == 1


def test_stage_validation():
    with pytest.raises(ValueError):
        RunRecord.create(stage='unknown')


def test_filter_and_compare(ledger):
    one = ledger.record('backtest', strategy='a', metrics={'sharpe': 1.0})
    two = ledger.record('robustness', strategy='a', metrics={'dsr': 0.97})
    three = ledger.record('backtest', strategy='b', tags=['skip'])
    assert len(ledger.filter(stage='backtest')) == 2
    assert [item.run_id for item in ledger.filter(tag='skip')] == [three.run_id]
    table = ledger.compare([one.run_id, two.run_id])
    assert table.shape[0] == 2
    assert 'metric_dsr' in table.columns
    assert ledger.best('sharpe').run_id == one.run_id


def test_describe_data_and_manifest(tmp_path, ledger):
    path = tmp_path / 'data.csv'
    pd.DataFrame({'datetime': ['2026-01-01 09:00', '2026-01-01 09:01'],
                  'close': [1.0, 2.0]}).to_csv(path, index=False)
    entry = describe_data(path)
    assert entry['exists'] is True
    assert entry['rows'] == 2
    assert entry['start'] == '2026-01-01 09:00'
    assert entry['sha256'] == sha256_file(path)

    ledger.record('backtest', strategy='x', data=[str(path)])
    payload = ledger.manifest()
    assert payload['files'][0]['rows'] == 2
    assert (ledger.root / 'data_manifest.json').is_file()
    assert json.loads((ledger.root / 'data_manifest.json').read_text(
        encoding='utf-8'))['files'][0]['sha256'] == entry['sha256']


def test_describe_data_missing_file_is_tolerated(tmp_path):
    entry = describe_data(tmp_path / 'nope.csv')
    assert entry == {'path': str(tmp_path / 'nope.csv'), 'exists': False}


class _FakeStats(pd.Series):
    """最小替身：Stats 的指标就是方法 ✓"""

    def sharpe(self, periods=252):
        return 1.5

    def sortino(self, periods=252):
        return 2.0

    def max_drawdown(self):
        return -0.12

    def win_rate(self):
        return 0.42

    def profit_factor(self):
        return 1.3

    def explode(self):
        raise RuntimeError('boom')


def test_metrics_from_stats_skips_failures():
    metrics = metrics_from_stats(_FakeStats([1.0, 2.0, 3.0]))
    assert metrics['sharpe'] == 1.5
    assert metrics['max_drawdown'] == -0.12
    assert metrics_from_stats(None) == {}


def test_record_backtest_derives_metrics(ledger):
    rng = np.random.default_rng(0)
    returns = rng.normal(0.0005, 0.01, 500)
    equity = pd.Series(100000.0 * np.cumprod(1.0 + returns))

    class _Strategy:
        profits = equity
        stats = None

    record = ledger.record_backtest(_Strategy(), params={'n': 1}, data=[])
    assert record.strategy == '_Strategy'
    assert record.metrics['n_obs'] == 499        # 净值 500 个点 → 499 个收益 ✓
    assert np.isfinite(record.metrics['sharpe'])
    assert record.metrics['max_drawdown'] < 0

    direct = ledger.record_backtest(returns=returns, stage='robustness')
    assert direct.stage == 'robustness'
    assert direct.metrics['n_obs'] == 500


def test_strategy_returns_requires_profits():
    class _NoProfit:
        pass

    with pytest.raises(ValueError):
        strategy_returns(_NoProfit())


def test_ledger_survives_broken_lines(tmp_path):
    ledger = Ledger(tmp_path / 'lab')
    ledger.record('backtest', strategy='ok')
    with open(ledger.jsonl_path, 'a', encoding='utf-8') as handle:
        handle.write('{not json}\n')
    assert len(ledger.records()) == 1
