"""DivergenceMany / DivergenceManyV3：只保留两条信号线 ✓

用户 2026-11-24：`long_code` / `short_code` 与 `long_signal`/`short_signal`
重复（还会被 desk 的启发式识别成箭头）→ 删除；指标 bitmask 直接编码进
信号值，`signal_text()` 从信号线解码。
"""
from __future__ import annotations

from minibt.indicators.tradingview import DivergenceMany, DivergenceManyV3


def test_only_two_signal_lines():
    for cls in (DivergenceMany, DivergenceManyV3):
        assert cls.lines == ('long_signal', 'short_signal')
        assert 'long_code' not in cls.lines
        assert 'short_code' not in cls.lines
        assert set(cls.isplot) == {'long_signal', 'short_signal'}
        assert set(cls.overlap) == {'long_signal', 'short_signal'}
