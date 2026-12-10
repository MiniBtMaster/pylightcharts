"""``minibt.lab.workflow``：一条配置跑完研究流水线 ✓"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

from minibt.lab import workflow
from minibt.lab.models import SklearnModel


def _paths(tmp_path, n=140, count=5):
    rng = np.random.default_rng(31)
    dates = pd.date_range('2025-01-01', periods=n, freq='D')
    paths = {}
    for index in range(count):
        name = f's{index}'
        close = 100.0 * np.exp(np.cumsum(rng.normal(0.0003, 0.01, n)))
        path = tmp_path / f'{name}.csv'
        pd.DataFrame({'datetime': dates, 'open': close,
                      'high': close * 1.01, 'low': close * 0.99,
                      'close': close, 'volume': 1000.0 + index}
                     ).to_csv(path, index=False)
        paths[name] = str(path)
    return paths


def _base_config(tmp_path, paths, **extra):
    config = {
        'name': 'wf_test',
        'data': {'paths': paths},
        'label': 'Ref($close, -2) / Ref($close, -1) - 1',
        'signal': 'CSRank(Ref($close, 5) / $close - 1)',
        'portfolio': {'topk': 2, 'n_drop': 1, 'limit_threshold': 0.1},
        'charts': ['ic'],
        'output': str(tmp_path / 'out'),
        'ledger': {'root': str(tmp_path / 'lab')},
    }
    config.update(extra)
    return config


def test_workflow_expression_signal(tmp_path):
    paths = _paths(tmp_path)
    result = workflow.run(_base_config(tmp_path, paths))
    assert result.signal.shape[0] > 0
    assert result.panel_report is not None
    assert result.portfolio is not None
    assert 'ic' in result.charts
    assert (tmp_path / 'out' / 'portfolio.html').is_file()
    assert (tmp_path / 'out' / 'signal.csv').is_file()
    assert (tmp_path / 'out' / 'result.json').is_file()
    assert result.ledger_id.startswith('BT-')
    runs = tmp_path / 'lab' / 'runs.jsonl'
    assert len(runs.read_text(encoding='utf-8').strip().splitlines()) == 1
    payload = json.loads((tmp_path / 'out' / 'result.json').read_text(
        encoding='utf-8'))
    assert payload['metrics']['turnover_mean'] > 0


def test_workflow_model_signal_and_segments(tmp_path):
    paths = _paths(tmp_path, n=160)
    config = _base_config(tmp_path, paths)
    config.pop('signal')
    config.update({
        'features': {'mom5': 'Ref($close, 5) / $close - 1',
                     'mom20': 'Ref($close, 20) / $close - 1'},
        'processors': ['robust_zscore', 'cs_rank'],
        'segments': {'train': ['2025-01-01', '2025-04-30'],
                     'test': ['2025-05-01', '2025-06-10']},
        'model': {'kind': 'hist_gradient_boosting',
                  'params': {'max_iter': 30}},
    })
    result = workflow.run(config)
    assert result.feature_data is not None
    assert result.summary['model'] == 'hist_gradient_boosting'
    assert result.summary['predict_target'] == 'test'
    # 只保留测试段（信号非空的行）
    assert len(result.signal) < 160
    assert result.signal.notna().any().any()


def test_workflow_yaml_and_json_config(tmp_path):
    paths = _paths(tmp_path)
    config = _base_config(tmp_path, paths)
    json_path = tmp_path / 'wf.json'
    json_path.write_text(json.dumps(config), encoding='utf-8')
    assert workflow.load_config(json_path)['name'] == 'wf_test'

    yaml = pytest.importorskip('yaml')
    yaml_path = tmp_path / 'wf.yaml'
    yaml_path.write_text(yaml.safe_dump(config, allow_unicode=True),
                         encoding='utf-8')
    loaded = workflow.load_config(yaml_path)
    assert loaded['data']['paths'] == paths
    assert loaded['portfolio']['topk'] == 2


def test_workflow_optimize_grid(tmp_path):
    paths = _paths(tmp_path)
    config = _base_config(tmp_path, paths)
    config['signal'] = 'CSRank(Ref($close, {window}) / $close - 1)'
    config['optimize'] = {'params': {'window': [5, 10]},
                          'objective': 'sharpe'}
    result = workflow.run(config)
    best = result.summary['optimize']
    assert best['best']['window'] in (5, 10)
    assert best['n_trials'] == 2
    assert (tmp_path / 'out' / 'optimization.csv').is_file()
    assert (tmp_path / 'out' / 'optimization.json').is_file()
    assert '{window}' not in result.summary['effective_signal']
    assert result.portfolio is not None


def test_workflow_walk_forward(tmp_path):
    paths = _paths(tmp_path, n=160)
    config = _base_config(tmp_path, paths)
    config['signal'] = 'CSRank(Ref($close, {window}) / $close - 1)'
    config['optimize'] = {'params': {'window': [5, 10]}}
    config['walk_forward'] = {'train': 80, 'test': 20, 'step': 20}
    result = workflow.run(config)
    walk = result.summary['walk_forward']
    assert walk['n_windows'] >= 1
    assert walk['n_days'] > 0
    assert isinstance(walk['sharpe'], float)
    assert (tmp_path / 'out' / 'walkforward_oos.csv').is_file()
    assert (tmp_path / 'out' / 'walkforward_windows.csv').is_file()
    assert 'wf_oos_sharpe' in result.summary['metrics']


def test_workflow_optimize_requires_portfolio(tmp_path):
    paths = _paths(tmp_path)
    config = _base_config(tmp_path, paths)
    config.pop('portfolio')
    config['signal'] = 'CSRank(Ref($close, {window}) / $close - 1)'
    config['optimize'] = {'params': {'window': [5, 10]}}
    with pytest.raises(ValueError, match='portfolio'):
        workflow.run(config)


def test_workflow_multi_factor_signals(tmp_path):
    paths = _paths(tmp_path)
    config = _base_config(tmp_path, paths)
    config.pop('signal')
    config['signals'] = {'mom': 'CSRank(Ref($close, 5) / $close - 1)',
                         'rev': 'CSRank(-Ref($close, 3) / $close + 1)'}
    config['signal_weights'] = {'mom': 0.6, 'rev': 0.4}
    result = workflow.run(config)
    assert result.signal.shape[1] == len(paths)
    assert result.summary['effective_signal'].startswith('combine_signals')
    assert result.signal.notna().any().any()


def test_workflow_allocation_strategies(tmp_path):
    paths = _paths(tmp_path, n=160)
    config = _base_config(tmp_path, paths)
    config['allocation'] = {
        'method': 'inverse_vol', 'window': 40, 'rebalance': 10,
        'strategies': [
            {'name': 'mom', 'signal': 'CSRank(Ref($close, 5) / $close - 1)',
             'portfolio': {'topk': 2, 'n_drop': 1}},
            {'name': 'rev', 'signal': 'CSRank(-Ref($close, 3) / $close + 1)',
             'portfolio': {'topk': 2, 'n_drop': 1}},
        ],
    }
    result = workflow.run(config)
    allocation = result.summary['allocation']
    assert allocation['method'] == 'inverse_vol'
    assert allocation['strategies'] == ['mom', 'rev']
    assert sum(allocation['weights'].values()) == pytest.approx(1.0)
    assert (tmp_path / 'out' / 'allocation_weights.csv').is_file()
    assert result.portfolio is not None
    assert result.summary['metrics']['n_strategies'] == 2


def test_workflow_rl_block(tmp_path):
    paths = _paths(tmp_path, n=140)
    config = _base_config(tmp_path, paths)
    config['rl'] = {
        'instrument': 's0', 'window': 10, 'horizon': 32, 'loops': 1,
        'net_dims': [16], 'seeds': [0, 1],
    }
    result = workflow.run(config)
    rl = result.summary['rl']
    assert rl['mode'] == 'multi_seed'
    assert rl['summary']['total_return']['n'] == 2
    assert (tmp_path / 'out' / 'rl_seeds.csv').is_file()
    assert (tmp_path / 'out' / 'rl_oos.csv').is_file()
    assert (tmp_path / 'out' / 'rl.json').is_file()
    assert 'rl_seed_mean_return' in result.summary['metrics']


def test_workflow_validates_required_fields(tmp_path):
    with pytest.raises(ValueError, match='data'):
        workflow.run({'name': 'x'})
    paths = _paths(tmp_path, n=60, count=2)
    with pytest.raises(ValueError, match='signal'):
        workflow.run({'name': 'x', 'data': {'paths': paths}})
    with pytest.raises(ValueError, match='features'):
        workflow.run({'name': 'x', 'data': {'paths': paths},
                      'label': 'Ref($close, -1) / $close - 1',
                      'model': {'kind': 'hist_gradient_boosting'}})


def test_workflow_cli(tmp_path, capsys):
    from minibt.cli import main

    paths = _paths(tmp_path)
    config = _base_config(tmp_path, paths)
    config_path = tmp_path / 'wf.json'
    config_path.write_text(json.dumps(config), encoding='utf-8')
    code = main(['lab', 'workflow', '--config', str(config_path),
                 '--json', '--no-record'])
    assert code == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload['name'] == 'wf_test'
    assert payload['metrics']['n_days'] > 0


def test_sklearn_model_requires_fit():
    model = SklearnModel()
    with pytest.raises(RuntimeError):
        model.predict(pd.DataFrame({'a': [1.0, 2.0]}))


def test_describe_lists_fields():
    described = workflow.describe()
    for key in ('data', 'signal', 'features', 'label', 'processors',
                'model', 'segments', 'portfolio', 'charts', 'ledger'):
        assert key in described
