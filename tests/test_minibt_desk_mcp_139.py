"""MCP（PI 工具）与 desk 1.3.9 新功能是否匹配 —— 护栏测试 ✓

2026-11-22 审计发现 4 处不匹配（都已修）：

1. **同合约多页**：`desk_open_chart` 没有 `new` → AI 开不了第二页；
   `desk_close_chart` 只按 symbol、且后端**不推 `close_tab`**（界面关不掉 ✗）。
2. **本地模拟账户持仓操作**：`local_account_action` 在 `CMD_BLOCK` 里（动钱）
   却没有专用工具 → AI 平不了本地模拟持仓（1.3.9 新增市价平仓/反手/全平 ✗）。
3. **`desk_status`** 看不到"同合约开了几页、哪页有策略"。
4. 前端 `close_tab` 不认 `page` → 多页关不掉。
"""
from __future__ import annotations

import json
import pathlib

import pytest

REPO = pathlib.Path(__file__).resolve().parents[1]


def _desk():
    from minibt.desk.app import Desk  # noqa: PLC0415

    desk = Desk(offline=True, allow_trading=False)
    desk.sent = []
    desk.sender = desk.sent.append
    desk._booted = True
    desk.tabs = {'SHFE.ad2612': {'cycle': 60}}
    desk._page_infos = {}
    return desk


def _patches(desk):
    out = []
    for script in desk.sent:
        if not script.startswith('window.__desk.applyPatch('):
            continue
        try:
            out.append(json.loads(script[len('window.__desk.applyPatch('):-2]))
        except Exception:                                    # noqa: BLE001
            pass
    return out


def _types(desk, kind: str) -> list:
    return [item for item in _patches(desk) if item.get('type') == kind]


def test_multi_page_open_and_close():
    """`new=True` 开第二页（`chart:X~2`）；关单页 / 全关行为正确 ✓"""
    desk = _desk()
    desk._on_open_chart({'symbol': 'SHFE.ad2612', 'new': True})
    opened = _types(desk, 'open_tab')
    assert opened and opened[-1].get('page') == 'chart:SHFE.ad2612~2'
    assert desk._pages_of_symbol('SHFE.ad2612') == [
        'chart:SHFE.ad2612', 'chart:SHFE.ad2612~2']

    desk.sent.clear()
    desk._on_close_chart({'symbol': 'SHFE.ad2612',
                          'page': 'chart:SHFE.ad2612~2'})
    closes = _types(desk, 'close_tab')
    assert [item.get('page') for item in closes] == ['chart:SHFE.ad2612~2']
    # 关一页不能把同合约的其它页也删掉 ✓（以前 `tabs.pop(symbol)` 一刀切 ✗）
    assert desk._pages_of_symbol('SHFE.ad2612') == ['chart:SHFE.ad2612']

    desk.sent.clear()
    desk._on_close_chart({'symbol': 'SHFE.ad2612'})
    assert desk._pages_of_symbol('SHFE.ad2612') == []
    assert _types(desk, 'close_tab'), '全关也要推 close_tab（以前一条都不推 ✗）'


def test_mcp_open_chart_passes_new():
    """`desk_open_chart` 工具要把 `new` 传到后端，并回报开了几页 ✓"""
    from minibt.desk import tools  # noqa: PLC0415

    spec = next(item for item in tools.SPECS
                if item['function']['name'] == 'desk_open_chart')
    assert 'new' in (spec['function']['parameters'].get('properties') or {})
    desk = _desk()
    out = json.loads(tools._call_open_chart(
        desk, {'symbol': 'SHFE.ad2612', 'new': True}))
    assert out['ok'] and out['new'] is True
    assert 'chart:SHFE.ad2612~2' in out['pages']


def test_mcp_close_chart_supports_page():
    from minibt.desk import tools  # noqa: PLC0415

    spec = next(item for item in tools.SPECS
                if item['function']['name'] == 'desk_close_chart')
    assert 'page' in (spec['function']['parameters'].get('properties') or {})
    desk = _desk()
    desk._on_open_chart({'symbol': 'SHFE.ad2612', 'new': True})
    desk.sent.clear()
    out = json.loads(tools._call_close_chart(
        desk, {'symbol': 'SHFE.ad2612', 'page': 'chart:SHFE.ad2612~2'}))
    assert out['ok'] and out['closed_pages'] == ['chart:SHFE.ad2612~2']


def test_local_account_tool_exists():
    """本地模拟账户持仓操作要有专用工具（`local_account_action` 被 CMD_BLOCK 挡着）✓"""
    from minibt.desk import tools  # noqa: PLC0415

    assert 'desk_local_account' in tools.NAMES
    assert 'local_account_action' in tools.CMD_BLOCK
    assert 'desk_local_account' in tools.DANGEROUS      # 平/反/全要 confirm ✓
    assert 'desk_local_account' in tools.CORE_TOOLS
    assert callable(getattr(tools, '_call_local_account', None))


def test_local_account_tool_positions_and_guard():
    from minibt.desk import tools  # noqa: PLC0415

    desk = _desk()
    desk.local_sim().set_contract('test', volume_multiple=10,
                                  price_tick=1.0, margin_rate=0.1)
    desk.local_sim().set_price('test', 8000.0, 0)

    # 只读：positions 不需要 confirm ✓
    out = json.loads(tools._call_local_account(desk, {'action': 'positions'}))
    assert out.get('ok') is not False

    # 平仓：没有 confirm 时被 call() 拦下（need_confirm）✓
    blocked = json.loads(tools.call('desk_local_account',
                                    {'action': 'close', 'symbol': 'test'},
                                    desk=desk))
    assert blocked.get('need_confirm') is True

    # 带 confirm → 真的走 `_on_local_account_action`（不会抛）✓
    ok = json.loads(tools.call('desk_local_account',
                               {'action': 'close', 'symbol': 'test',
                                'confirm': True}, desk=desk))
    assert ok.get('ok') is True and ok.get('local') is True


def test_status_reports_pages_detail():
    """`desk_status` 要能看到同合约的多页 / 本地页（以前只有 symbol 维度 ✗）✓"""
    from minibt.desk import tools  # noqa: PLC0415

    desk = _desk()
    desk._on_open_chart({'symbol': 'SHFE.ad2612', 'new': True})
    desk._page_info('chart:SHFE.ad2612~2', 'SHFE.ad2612')['strategy'] = {
        'name': 'KalmanFilterStrategy'}
    desks = json.loads(tools._call_status(desk, {}))
    pages = {item['page']: item for item in desks.get('pages_detail') or []}
    assert 'chart:SHFE.ad2612~2' in pages
    assert pages['chart:SHFE.ad2612~2']['strategy'] == 'KalmanFilterStrategy'


def test_frontend_close_tab_handles_page():
    """前端 `close_tab` 必须认 `page`（否则多页关不掉）✓"""
    source = (REPO / 'jslib' / 'src' / 'desk' / 'app.ts').read_text(encoding='utf-8')
    at = source.index("case 'close_tab':")
    block = source[at:at + 900]
    assert "patch as { page?: string }" in block
    assert 'this.closeTab(pageId)' in block
