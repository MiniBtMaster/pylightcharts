"""``minibt.lab.walkforward``：切窗 / 样本外拼接 / 参数稳定性 ✓"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
import pytest

from minibt.lab.walkforward import (Window, make_windows, walk_forward,
                                    walk_forward_optimize)


def _frame(n=600):
    rng = np.random.default_rng(0)
    values = rng.normal(0.0, 0.01, n)
    return pd.DataFrame(
        {'close': 100 * np.exp(np.cumsum(values)),
         'returns': values},
        index=pd.date_range('2024-01-01', periods=n, freq='h'))


def test_make_windows_rolling_positions():
    windows = make_windows(600, train=300, test=100, step=100)
    assert len(windows) == 3                      # 600 根只够 3 个测试窗 ✓
    assert windows[0] == Window(0, 0, 300, 300, 400)
    assert windows[1] == Window(1, 100, 400, 400, 500)
    assert windows[-1] == Window(2, 200, 500, 500, 600)
    assert all(item.test_end <= 600 for item in windows)
    assert all(item.train_size == 300 and item.test_size == 100
               for item in windows)


def test_make_windows_anchored_keeps_train_start():
    windows = make_windows(600, train=300, test=100, step=100, mode='anchored')
    assert windows[0].train_start == 0 == windows[-1].train_start
    assert windows[1].train_end == 400
    assert windows[0].train_size < windows[1].train_size


def test_make_windows_rejects_bad_sizes():
    with pytest.raises(ValueError):
        make_windows(100, train=0, test=10)
    with pytest.raises(ValueError):
        make_windows(100, train=50, test=10, mode='nope')
    assert make_windows(100, train=200, test=10) == []      # 数据不够 ✓


def test_walk_forward_concatenates_oos_and_records_params():
    frame = _frame()

    def run(train, test, window):
        assert len(train) == 300 and len(test) == 100
        return {'returns': test['returns'], 'params': {'threshold': window.index}}

    result = walk_forward(frame, run, train=300, test=100, step=100)
    assert len(result.windows) == 3
    assert len(result.oos_returns) == 300
    assert result.windows[0]['params'] == {'threshold': 0}
    assert result.windows[0]['train_start_time'] == str(frame.index[0])
    summary = result.summary()
    assert summary['n_windows'] == 3 and summary['n_obs'] == 300
    assert np.isfinite(summary['sharpe'])
    assert np.isfinite(summary['max_drawdown'])


def test_walk_forward_validates_return_length():
    frame = _frame()

    def bad(train, test, window):
        return np.zeros(3)

    with pytest.raises(ValueError, match='长度'):
        walk_forward(frame, bad, train=300, test=100)


def test_walk_forward_dedupes_overlapping_tests():
    frame = _frame()

    def run(train, test, window):
        return test['returns']

    result = walk_forward(frame, run, train=300, test=100, step=50)
    assert not result.oos_returns.index.duplicated().any()
    assert len(result.oos_returns) == len(frame) - 300


def test_walk_forward_optimize_selects_per_window_and_reports_stability():
    frame = _frame()

    def optimize(train):
        return {'ma': 5 if train['returns'].mean() > 0 else 20}

    def backtest(train, test, params):
        return test['returns'] * (1.0 if params['ma'] <= 10 else -1.0)

    result = walk_forward_optimize(frame, optimize=optimize,
                                   backtest=backtest, train=300, test=100,
                                   step=100)
    assert all('ma' in item['params'] for item in result.windows)
    stability = result.param_stability()
    assert 'ma' in stability.index
    assert {'mean', 'std', 'cv'} <= set(stability.columns)
    metrics = result.windows[0]['metrics']
    assert metrics == {}


def test_walk_forward_result_saves_files(tmp_path):
    frame = _frame()
    result = walk_forward(frame, lambda tr, te, win: te['returns'],
                          train=300, test=100, step=100)
    paths = result.save(tmp_path)
    names = {path.replace('\\', '/').split('/')[-1] for path in paths}
    assert names == {'walkforward_oos.csv', 'walkforward_windows.csv',
                     'walkforward.json'}
    payload = json.loads((tmp_path / 'walkforward.json').read_text(encoding='utf-8'))
    assert payload['summary']['n_windows'] == 3
    assert len(payload['windows']) == 3
