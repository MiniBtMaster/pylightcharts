"""``minibt lab`` 命令行：gate / factor / overfit / ledger ✓"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

from minibt.cli import main


def _write_market(tmp_path):
    rng = np.random.default_rng(9)
    n = 900
    returns = rng.normal(0.0002, 0.01, n)
    price = 100.0 * np.exp(np.cumsum(returns))
    future = pd.Series(price).shift(-1) / pd.Series(price) - 1.0
    good = future.fillna(0.0).to_numpy() + rng.normal(0.0, 0.004, n)
    frame = pd.DataFrame({'close': price, 'rsi14': good})
    path = tmp_path / 'market.csv'
    frame.to_csv(path, index=False)
    return path


def test_lab_without_subcommand_prints_help(capsys):
    assert main(['lab']) == 2
    assert 'lab' in capsys.readouterr().out


def test_lab_gate_pass_and_fail(tmp_path, capsys):
    metrics = {'trades': 52, 'sharpe': 1.1, 'max_drawdown': -0.12,
               'profit_factor': 1.4}
    assert main(['lab', 'gate', '--stage', 'backtest',
                 '--metrics', json.dumps(metrics),
                 '--root', str(tmp_path / 'lab')]) == 0
    assert '通过' in capsys.readouterr().out
    assert (tmp_path / 'lab' / 'pipeline.json').is_file()

    bad = dict(metrics, sharpe=0.1)
    assert main(['lab', 'gate', '--stage', 'backtest',
                 '--metrics', json.dumps(bad)]) == 1
    assert '未通过' in capsys.readouterr().out


def test_lab_gate_json_output(tmp_path, capsys):
    metrics_file = tmp_path / 'metrics.json'
    metrics_file.write_text(json.dumps({'trades': 52, 'sharpe': 1.1,
                                        'max_drawdown': -0.12,
                                        'profit_factor': 1.4}),
                            encoding='utf-8')
    assert main(['lab', 'gate', '--stage', 'backtest', '--metrics',
                 str(metrics_file), '--json']) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload['summary']['stage'] == 'backtest'
    assert payload['summary']['passed'] is True


def test_lab_gate_custom_rules(tmp_path):
    rules = tmp_path / 'rules.json'
    rules.write_text(json.dumps({'backtest': [
        {'metric': 'sharpe', 'op': '>=', 'value': 0.5}]}), encoding='utf-8')
    assert main(['lab', 'gate', '--stage', 'backtest', '--metrics',
                 '{"sharpe": 0.9}', '--rules', str(rules)]) == 0


def test_lab_factor_detects_predictive_column(tmp_path, capsys):
    path = _write_market(tmp_path)
    out = tmp_path / 'factor_eval'
    assert main(['lab', 'factor', '--factor', str(path), '--column', 'rsi14',
                 '--price', str(path), '--price-column', 'close',
                 '--horizons', '1,5', '--out', str(out)]) == 0
    assert '有效' in capsys.readouterr().out
    assert (out / 'factor_rsi14.json').is_file()


def test_lab_factor_noise_fails(tmp_path, capsys):
    rng = np.random.default_rng(1)
    frame = pd.DataFrame({'close': 100 + np.cumsum(rng.normal(size=600)),
                          'noise': rng.normal(size=600)})
    path = tmp_path / 'noise.csv'
    frame.to_csv(path, index=False)
    assert main(['lab', 'factor', '--factor', str(path), '--column', 'noise',
                 '--price', str(path)]) == 1
    assert '无效' in capsys.readouterr().out


def test_lab_overfit_reports_dsr(tmp_path, capsys):
    rng = np.random.default_rng(4)
    returns = pd.Series(rng.normal(0.002, 0.008, 800))
    path = tmp_path / 'returns.csv'
    returns.rename('returns').to_csv(path, index=False)
    trials = tmp_path / 'trials.csv'
    pd.DataFrame({'sharpe': rng.normal(0.0, 0.05, 100)}).to_csv(
        trials, index=False)

    assert main(['lab', 'overfit', '--returns', str(path),
                 '--trials', str(trials), '--json']) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload['dsr']['n_trials'] == 100
    assert payload['dsr']['n_obs'] == 800


def test_lab_ledger_add_list_compare(tmp_path, capsys):
    root = str(tmp_path / 'ledger')
    record = {'stage': 'backtest', 'strategy': 'demo',
              'params': {'a': 1}, 'metrics': {'sharpe': 1.0}}
    assert main(['lab', 'ledger', '--root', root, 'add',
                 '--record', json.dumps(record)]) == 0
    assert '已记录' in capsys.readouterr().out

    assert main(['lab', 'ledger', '--root', root, 'list', '--json']) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload[0]['strategy'] == 'demo'
    run_id = payload[0]['run_id']

    assert main(['lab', 'ledger', '--root', root, 'compare',
                 '--run-ids', run_id]) == 0
    assert run_id in capsys.readouterr().out

    assert main(['lab', 'ledger', '--root', root, 'manifest']) == 0
    assert 'files' in capsys.readouterr().out


def test_lab_ledger_missing_record_errors(tmp_path):
    with pytest.raises(ValueError):
        main(['lab', 'ledger', '--root', str(tmp_path), 'add'])
