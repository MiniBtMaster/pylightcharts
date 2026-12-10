"""``minibt.lab.scan``：参数平原 / 尖峰判定 ✓"""
from __future__ import annotations

import pandas as pd
import pytest

from minibt.lab.scan import ScanTable


def _grid(scorer, sizes=(5, 5)):
    rows = []
    for a in range(sizes[0]):
        for b in range(sizes[1]):
            rows.append({'length1': a, 'length2': b, 'sharpe': scorer(a, b)})
    return pd.DataFrame(rows)


def test_plateau_detected_on_smooth_surface():
    frame = _grid(lambda a, b: 1.0 - 0.05 * (abs(a - 2) + abs(b - 2)))
    table = ScanTable(frame, param_cols=['length1', 'length2'],
                      objective='sharpe')
    payload = table.plateau()
    assert payload['verdict'] == 'plateau'
    assert payload['ratio'] > 0.8
    assert payload['n_neighbors'] == 8
    assert payload['top_k_neighbor_ratio'] == 1.0


def test_spike_detected_on_single_best_cell():
    frame = _grid(lambda a, b: 2.0 if (a, b) == (2, 2) else 0.3)
    table = ScanTable(frame, param_cols=['length1', 'length2'],
                      objective='sharpe')
    payload = table.plateau()
    assert payload['verdict'] == 'spike'
    assert payload['ratio'] < 0.3
    assert payload['best_params'] == {'length1': 2, 'length2': 2}


def test_best_and_top_respect_maximize_flag():
    frame = _grid(lambda a, b: abs(a - 2) + abs(b - 2) * 1.0)
    table = ScanTable(frame, param_cols=['length1', 'length2'],
                      objective='sharpe', maximize=False)
    best = table.best()
    assert best['sharpe'] == 0.0
    top = table.top(3)
    assert list(top['sharpe']) == [0.0, 1.0, 1.0]


def test_guess_objective_and_params():
    frame = pd.DataFrame({'fast': [5, 10, 15], 'slow': [20, 20, 20],
                          'sharpe': [0.5, 1.0, 0.3],
                          'max_drawdown': [-0.3, -0.2, -0.1]})
    table = ScanTable(frame)
    assert table.objective == 'sharpe'
    assert table.param_cols == ['fast', 'slow']


def test_missing_column_raises():
    with pytest.raises(ValueError):
        ScanTable(pd.DataFrame({'a': [1], 'sharpe': [1.0]}),
                  param_cols=['nope'])
    with pytest.raises(ValueError):
        ScanTable(pd.DataFrame({'a': [1]}))


def test_from_csv_and_save_roundtrip(tmp_path):
    frame = _grid(lambda a, b: 1.0 - 0.05 * (abs(a - 2) + abs(b - 2)))
    path = tmp_path / 'scan.csv'
    frame.to_csv(path, index=False)
    table = ScanTable.from_csv(path, param_cols=['length1', 'length2'])
    assert table.plateau()['verdict'] == 'plateau'
    out = table.save(tmp_path / 'copy.csv')
    assert pd.read_csv(out).shape == frame.shape


def test_single_row_scan_is_unknown():
    table = ScanTable(pd.DataFrame({'a': [1], 'sharpe': [1.0]}),
                      param_cols=['a'], objective='sharpe')
    assert table.plateau()['verdict'] == 'unknown'
