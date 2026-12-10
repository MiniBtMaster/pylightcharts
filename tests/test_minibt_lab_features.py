"""``minibt.lab.features``：特征集 / 处理器 / 分段 ✓"""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from minibt.lab.features import (CSRankNorm, FeatureSet, Fillna, PROCESSORS,
                                 ProcessInf, RobustZScoreNorm, ZScoreNorm)
from minibt.lab.panel import Panel


@pytest.fixture()
def panel():
    rng = np.random.default_rng(2)
    dates = pd.date_range('2026-01-01', periods=120, freq='D')
    frames = {}
    for name in ('a', 'b', 'c'):
        close = 100.0 * np.exp(np.cumsum(rng.normal(0.0004, 0.01, 120)))
        frames[name] = pd.DataFrame({
            'open': close, 'high': close * 1.01, 'low': close * 0.99,
            'close': close, 'volume': rng.integers(1000, 5000, 120).astype(float),
        }, index=dates)
    return Panel.from_frames(frames)


def test_feature_set_builds_long_table(panel):
    fs = FeatureSet(
        features={'mom': 'Ref($close, 5) / $close - 1'},
        label='Ref($close, -2) / Ref($close, -1) - 1',
        processors=[ZScoreNorm(), CSRankNorm()])
    data = fs.fit_transform(
        panel, segments={'train': (panel.dates[0], panel.dates[79]),
                         'test': (panel.dates[80], panel.dates[-1])})
    assert list(data.features.columns) == ['mom']
    assert data.features.index.names == ['datetime', 'instrument']
    assert data.label.index.names == ['datetime', 'instrument']
    X, y = data.split('train')
    assert X.shape[0] == y.shape[0] > 0
    assert not X.isna().any().any()
    X_test, _ = data.split('test')
    assert X_test.shape[0] > 0


def test_processors_fit_only_on_fit_range(panel):
    fs = FeatureSet(features={'raw': '$close'},
                    processors=[ZScoreNorm()])
    fit_end = panel.dates[59]
    fs.fit(panel, fit_range=(panel.dates[0], fit_end))
    data = fs.transform(panel, segments={'all': (None, None)})
    X, _ = data.split('all')
    train = X.loc[(slice(panel.dates[0], fit_end), slice(None)), :]
    assert abs(float(train['raw'].mean())) < 1e-6     # fit 段均值为 0 ✓
    # 后半段不在 fit 区间 → 均值通常不为 0（说明没有用全量统计）
    later = X.loc[(slice(panel.dates[60], panel.dates[-1]), slice(None)), :]
    assert abs(float(later['raw'].mean())) > 1e-3


def test_cs_rank_and_inf_handling(panel):
    wide = {'raw': panel['close'].pct_change()}
    ranked = CSRankNorm().transform(wide)['raw']
    assert ranked.max(axis=1).dropna().eq(1.0).all()
    dirty = pd.DataFrame({'a': [1.0, np.inf], 'b': [-np.inf, 2.0]})
    cleaned = ProcessInf().transform({'x': dirty})['x']
    assert not np.isinf(cleaned.to_numpy()).any()
    filled = Fillna(0.0).transform({'x': cleaned})['x']
    assert not filled.isna().any().any()


def test_robust_zscore_clips(panel):
    processor = RobustZScoreNorm(clip=2.0).fit({'x': panel['close']})
    out = processor.transform({'x': panel['close']})['x']
    assert out.abs().max().max() <= 2.0 + 1e-12


def test_feature_cannot_use_future_data(panel):
    fs = FeatureSet(features={'leak': 'Ref($close, -1) / $close'})
    with pytest.raises(ValueError, match='未来'):
        fs.evaluate(panel)


def test_label_can_use_future_data(panel):
    fs = FeatureSet(features={'past': 'Ref($close, 1)'},
                    label='Ref($close, -1) / $close - 1')
    data = fs.transform(panel)
    assert data.label is not None
    assert data.label.notna().sum() > 0


def test_processors_registry_names():
    for name in ('fillna', 'process_inf', 'zscore', 'robust_zscore',
                 'minmax', 'cs_rank', 'cs_zscore'):
        assert name in PROCESSORS


def test_callable_feature():
    dates = pd.date_range('2026-01-01', periods=2)
    panel = Panel.from_frames({'a': pd.DataFrame({
        'close': [1.0, 2.0], 'high': [1.5, 2.5], 'low': [0.5, 1.5],
    }, index=dates)})
    fs = FeatureSet(features={'range': lambda item: item['high'] - item['low']})
    wide = fs.evaluate(panel)
    assert 'range' in wide
    assert wide['range'].iloc[0, 0] == pytest.approx(1.0)
