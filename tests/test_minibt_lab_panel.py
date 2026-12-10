"""``minibt.lab.panel``：面板 / 因子宽表 / 分组 ✓"""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from minibt.lab.panel import (FactorFrame, Panel, instruments_to_codes)


def _market(n=60, instruments=('a', 'b', 'c')):
    rng = np.random.default_rng(0)
    dates = pd.date_range('2026-01-01', periods=n, freq='D')
    frames = {}
    for index, name in enumerate(instruments):
        close = 100.0 * np.exp(np.cumsum(rng.normal(0.0005, 0.01, n)))
        frames[name] = pd.DataFrame({
            'open': close, 'high': close * 1.01, 'low': close * 0.99,
            'close': close, 'volume': 1000.0 + index,
        }, index=dates)
    return frames


def test_from_frames_aligns_dates_and_instruments():
    frames = _market()
    panel = Panel.from_frames(frames)
    assert panel.shape == (60, 3)
    assert panel.instruments == ['a', 'b', 'c']
    assert panel.field_names() == ['open', 'high', 'low', 'close', 'volume']
    assert panel['close'].index.equals(panel.dates)


def test_from_long_roundtrip():
    panel = Panel.from_frames(_market())
    long = panel.to_long()
    again = Panel.from_long(long)
    assert again.shape == panel.shape
    assert np.allclose(again['close'].to_numpy(), panel['close'].to_numpy(),
                       equal_nan=True)
    assert list(long.columns) == ['datetime', 'instrument', 'open', 'high',
                                  'low', 'close', 'volume']


def test_from_long_requires_close():
    frame = pd.DataFrame({'datetime': ['2026-01-01'], 'instrument': ['a'],
                          'open': [1.0]})
    with pytest.raises(ValueError):
        Panel.from_long(frame)


def test_slice_reindex_dropna():
    panel = Panel.from_frames(_market())
    part = panel.slice('2026-01-10', '2026-01-20')
    assert len(part.dates) == 11
    narrowed = panel.reindex(instruments=['a', 'b'])
    assert narrowed.instruments == ['a', 'b']
    dropped = panel.dropna()
    assert dropped.shape == panel.shape


def test_returns_are_forward():
    panel = Panel.from_frames(_market(n=5))
    rets = panel.returns(1)
    close = panel['close']
    assert rets.iloc[0, 0] == pytest.approx(close.iloc[1, 0] / close.iloc[0, 0] - 1)
    assert np.isnan(rets.iloc[-1, 0])


def test_from_local_with_real_dataset():
    import minibt

    try:
        path = minibt.LocalDatas.get_path('DCE_pp2701_60')
    except Exception:                                            # noqa: BLE001
        path = ''
    if not path:
        pytest.skip('本机没有 DCE_pp2701_60 数据集')
    panel = Panel.from_local({'pp2701': 'DCE_pp2701_60'})
    assert 'close' in panel
    assert panel.shape[1] == 1


def test_factor_frame_quantile_groups():
    dates = pd.date_range('2026-01-01', periods=4, freq='D')
    values = pd.DataFrame({
        'a': [5.0, 1.0, np.nan, 4.0],
        'b': [3.0, 2.0, 3.0, 2.0],
        'c': [1.0, 3.0, 2.0, 1.0],
        'd': [2.0, 4.0, 1.0, 3.0],
    }, index=dates)
    frame = FactorFrame(values, name='score')
    groups = frame.quantile_groups(2)
    # 1 = 当天分数最高
    assert groups.loc[dates[0], 'a'] == 1
    assert groups.loc[dates[0], 'c'] == 2
    assert pd.isna(groups.loc[dates[2], 'a'])

    long = frame.to_long()
    assert long.index.names == ['datetime', 'instrument']
    assert long.loc[(dates[0], 'a')] == 5.0


def test_instruments_to_codes_and_align():
    codes = instruments_to_codes(['pp2701', 'l2701'])
    assert codes == {'pp2701': 0, 'l2701': 1}
    panel = Panel.from_frames(_market())
    frame = FactorFrame(panel['close'].pct_change(), name='ret')
    aligned = panel.align(frame)
    assert aligned.values.shape == panel['close'].shape
