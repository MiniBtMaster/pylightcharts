"""图表 AI 分析：MCP 上下文 / 多周期数据包 / 菜单契约 ✓"""
from __future__ import annotations

import json

from minibt.desk import tools


def test_chart_ai_tools_are_exposed():
    assert 'desk_chart_context' in tools.NAMES
    assert 'desk_analysis_pack' in tools.NAMES
    assert 'desk_chart_context' in tools.CORE_TOOLS


def test_analysis_pack_local_resamples_missing_cycle(tmp_path, monkeypatch):
    from minibt.desk import user_prefs

    monkeypatch.setattr(user_prefs, 'PREFS_FILE',
                        str(tmp_path / 'prefs.json'))
    from minibt.desk.app import Desk

    desk = Desk(offline=True)
    out = json.loads(tools.call(
        'desk_analysis_pack',
        {'local': True, 'limit': 30,
         'items': [{'symbol': 'test', 'name': 'test', 'cycle': 900}]},
        desk))
    assert out['ok'] is True
    item = out['items'][0]
    assert item['ok'] is True
    assert item['cycle'] == 900
    assert item['source'] == 'local'
    assert item['resampled_from'] == item['source_cycle']
    assert item['bars']['bars'] >= 10


def test_analysis_pack_pair_returns_pair_stats(tmp_path, monkeypatch):
    from minibt.desk import user_prefs

    monkeypatch.setattr(user_prefs, 'PREFS_FILE',
                        str(tmp_path / 'prefs.json'))
    from minibt.desk.app import Desk

    desk = Desk(offline=True)
    out = json.loads(tools.call(
        'desk_analysis_pack',
        {'kind': 'pair', 'local': True, 'limit': 50,
         'items': [
             {'symbol': 'test', 'name': 'test'},
             {'symbol': 'l2609_60', 'name': 'l2609_60'},
         ]},
        desk))
    assert out['ok'] is True
    assert out['kind'] == 'pair'
    assert out['pairs']
    assert {'a', 'b', 'corr', 'beta', 'spread_z'} <= set(out['pairs'][0])
