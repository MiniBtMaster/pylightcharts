"""``minibt.lab.gates``：阶段门槛 + 流水线状态 ✓"""
from __future__ import annotations

import json

import pytest

from minibt.lab.gates import (DEFAULT_RULES, STAGE_ORDER, Pipeline, Rule,
                              check_stage)

PASSING_BACKTEST = {'trades': 52, 'sharpe': 1.1, 'max_drawdown': -0.12,
                    'profit_factor': 1.4}


def test_stage_order_matches_pipeline_doc():
    assert STAGE_ORDER == ('research', 'backtest', 'robustness',
                           'papertrade', 'live')
    assert DEFAULT_RULES['research'] == []


def test_backtest_gate_passes_and_fails():
    report = check_stage('backtest', PASSING_BACKTEST)
    assert report.passed is True
    assert bool(report) is True
    assert report.failures() == []

    bad = check_stage('backtest', {'trades': 10, 'sharpe': 0.2,
                                   'max_drawdown': -0.5, 'profit_factor': 0.9})
    assert bad.passed is False
    assert len(bad.failures()) == 4
    assert 'trades=10' in bad.failures()[0]['reason']


def test_missing_metric_fails_unless_allowed():
    report = check_stage('backtest', {'trades': 50})
    assert report.passed is False
    assert any(item['reason'] == '指标缺失' for item in report.failures())
    relaxed = check_stage('backtest', {'trades': 50}, allow_missing=True)
    assert relaxed.passed is True


def test_optional_rule_tolerates_missing_metric():
    rules = [Rule('sharpe', '>=', 1.0, optional=True)]
    assert check_stage('backtest', {}, rules=rules).passed is True
    assert check_stage('backtest', {'sharpe': 0.5}, rules=rules).passed is False


def test_robustness_gate_checks_dsr_and_pbo():
    metrics = {'oos_trades': 40, 'oos_sharpe': 0.9, 'dsr': 0.97,
               'pbo': 0.05, 'param_cv': 0.2}
    assert check_stage('robustness', metrics).passed is True
    metrics['pbo'] = 0.4
    report = check_stage('robustness', metrics)
    assert report.passed is False
    assert 'pbo' in report.failures()[0]['metric']


def test_paper_trade_gate_uses_rates():
    assert check_stage('papertrade', {'signal_match': 0.99,
                                      'missed_rate': 0.0,
                                      'position_match': 1.0}).passed is True
    assert check_stage('papertrade', {'signal_match': 0.5,
                                      'missed_rate': 0.3,
                                      'position_match': 0.6}).passed is False


def test_report_frame_and_save(tmp_path):
    report = check_stage('backtest', PASSING_BACKTEST)
    frame = report.to_frame()
    assert set(frame.columns) == {'metric', 'op', 'value', 'actual', 'passed',
                                  'note', 'reason'}
    paths = report.save(tmp_path)
    assert len(paths) == 2
    payload = json.loads((tmp_path / 'gate_backtest.json').read_text(
        encoding='utf-8'))
    assert payload['summary']['passed'] is True
    assert len(payload['rules']) == len(DEFAULT_RULES['backtest'])


def test_pipeline_tracks_progress_and_persists(tmp_path):
    pipeline = Pipeline(tmp_path / 'lab')
    pipeline.check('backtest', PASSING_BACKTEST)

    ok, reasons = pipeline.can_advance('robustness')
    assert ok is True and reasons == []

    blocked, reasons = pipeline.can_advance('papertrade')
    assert blocked is False
    assert any('robustness' in item for item in reasons)
    assert pipeline.blockers('live') == ['robustness', 'papertrade']

    # 重新加载：状态从 pipeline.json 恢复 ✓
    reloaded = Pipeline(tmp_path / 'lab')
    assert reloaded.passed('backtest') is True
    assert reloaded.passed('robustness') is False

    status = reloaded.status()
    assert list(status['stage']) == list(STAGE_ORDER)
    assert status.loc[status['stage'] == 'backtest', 'passed'].iloc[0]


def test_pipeline_records_failures_and_reset(tmp_path):
    pipeline = Pipeline(tmp_path / 'lab')
    report = pipeline.check('backtest', {'trades': 1, 'sharpe': 0.1,
                                         'max_drawdown': -0.9,
                                         'profit_factor': 0.5},
                            run_id='BT-x')
    assert report.passed is False
    state = pipeline.stage_state('backtest')
    assert state['run_id'] == 'BT-x'
    assert state['failures']

    pipeline.reset('backtest')
    assert pipeline.passed('backtest') is False
    pipeline.reset()
    assert pipeline.state['stages'] == {}


def test_custom_rules_override_defaults():
    rules = {'backtest': [Rule('trades', '>=', 1)]}
    assert check_stage('backtest', {'trades': 1}, rules=rules).passed is True
    with pytest.raises(ValueError):
        check_stage('nope', {})
