"""下单 / 平仓 / 撤单必须落在**当前页 / 当前格的那个账户** ✓

背景（2026-11-22 审计）：账户从 1.3.x 改成**按页 / 按格**切（快期模拟 / 富途模拟 /
TqAccount 实盘），但下单链路一直只按 **symbol** 反查账户
（`trading.py::_account_key(symbol)` → `desk.account_key_for(symbol)`）。
**同合约多页**（`chart:X` 与 `chart:X~2` 各挂不同账户）时 symbol 分不出页 →
会落到规范页的账户：看着 B 页的实盘、单下到了 A 页的模拟 ✗

修法：`Desk.trade_scope(payload)` 依次取 `account` → `page#cell` → `page` →
`symbol`，前端 / MCP 下单都带 `page`(+`cell`)，后端用 `trader.account_scope(...)`
钉住目标账户（`_account_key()` 优先用 scope ✓）。
"""
from __future__ import annotations

import json
import pathlib

REPO = pathlib.Path(__file__).resolve().parents[1]


def _desk():
    from minibt.desk.app import Desk  # noqa: PLC0415

    desk = Desk(offline=True, allow_trading=False)
    desk.sent = []
    desk.sender = desk.sent.append
    desk._booted = True
    desk.tabs['SHFE.ad2612'] = {'cycle': 60}
    desk._page_infos = {}
    desk._account_keys = {}
    return desk


def test_trade_scope_prefers_page_then_cell():
    """`page#cell` > `page` > symbol > 全局 ✓"""
    desk = _desk()
    desk._account_keys['chart:SHFE.ad2612'] = 'kq'
    desk._account_keys['chart:SHFE.ad2612#0'] = 'kq'
    desk._account_keys['chart:SHFE.ad2612~2'] = 'real'
    desk._account_keys['chart:SHFE.ad2612~2#1'] = 'futu'

    # 规范页的格 0 → kq
    assert desk.trade_scope({'symbol': 'SHFE.ad2612',
                             'page': 'chart:SHFE.ad2612', 'cell': 0}) == 'kq'
    # 第二页（实盘）→ real（⚠ 只给 symbol 会错拿规范页的 kq ✗）
    assert desk.trade_scope({'symbol': 'SHFE.ad2612',
                             'page': 'chart:SHFE.ad2612~2'}) == 'real'
    # 第二页的格 1 → futu（按格切）
    assert desk.trade_scope({'symbol': 'SHFE.ad2612',
                             'page': 'chart:SHFE.ad2612~2',
                             'cell': 1}) == 'futu'
    # 显式 account 优先
    assert desk.trade_scope({'symbol': 'SHFE.ad2612',
                             'page': 'chart:SHFE.ad2612~2',
                             'account': 'kq'}) == 'kq'
    # 没有 page → 退回 symbol 级（兼容老前端 / 脚本 ✓）
    assert desk.trade_scope({'symbol': 'SHFE.ad2612'}) == 'kq'


def test_place_order_uses_page_account(monkeypatch):
    """`place_order` 带 page → 用那一页的账户（真实下单前先钉住 scope）✓"""
    desk = _desk()
    desk._account_keys['chart:SHFE.ad2612'] = 'kq'
    desk._account_keys['chart:SHFE.ad2612~2'] = 'real'

    seen = []

    class FakeTrader:
        def account_scope(self, key=''):
            from contextlib import contextmanager

            @contextmanager
            def _scope():
                seen.append(key)
                yield
            return _scope()

        def insert(self, symbol, side, offset, volume, price):
            return 'ok: 已提交'

        def ready(self, symbol):
            return True

    monkeypatch.setattr(desk, 'trading_view', lambda: FakeTrader())
    monkeypatch.setattr(desk, '_risk_guard',
                        lambda *a, **k: {'ok': True})
    monkeypatch.setattr(desk, '_after_order', lambda *a, **k: None)

    desk._on_place_order({'symbol': 'SHFE.ad2612', 'side': 'buy',
                          'offset': 'open', 'volume': 1, 'price': 8800,
                          'page': 'chart:SHFE.ad2612~2'})
    assert seen and seen[-1] == 'real'


def test_position_action_uses_page_account(monkeypatch):
    desk = _desk()
    desk._account_keys['chart:SHFE.ad2612'] = 'kq'
    desk._account_keys['chart:SHFE.ad2612~2'] = 'real'
    seen = []

    class FakeTrader:
        def account_scope(self, key=''):
            from contextlib import nullcontext
            seen.append(key)
            return nullcontext()

        def close_symbol(self, symbol, volume=0, side=''):
            return 'ok: 平仓已提交'

    monkeypatch.setattr(desk, 'trading_view', lambda: FakeTrader())
    monkeypatch.setattr(desk, '_risk_guard', lambda *a, **k: {'ok': True})
    monkeypatch.setattr(desk, '_audit_action', lambda *a, **k: None)
    monkeypatch.setattr(desk, '_account_patch', lambda *a, **k: {})
    monkeypatch.setattr(desk, 'position_payload', lambda *a, **k: {})
    monkeypatch.setattr(desk, '_push_orders', lambda *a, **k: None)
    monkeypatch.setattr(desk, '_push_cell_account', lambda *a, **k: None)
    monkeypatch.setattr(desk, '_page_of_symbol', lambda *a, **k: 'SHFE.ad2612')
    monkeypatch.setattr(desk, 'push', lambda *a, **k: None)

    desk._on_position_action({'action': 'close', 'symbol': 'SHFE.ad2612',
                              'page': 'chart:SHFE.ad2612~2'})
    assert seen and seen[-1] == 'real'


def test_ticket_order_uses_page_account(monkeypatch):
    desk = _desk()
    desk._account_keys['chart:SHFE.ad2612'] = 'kq'
    desk._account_keys['chart:SHFE.ad2612~2'] = 'real'
    seen = []

    class FakeTrader:
        def ready(self, symbol):
            return True

        def account_scope(self, key=''):
            from contextlib import nullcontext
            seen.append(key)
            return nullcontext()

        def _position(self, symbol):
            return {'pos_long': 0, 'pos_short': 0}

        def _set_target(self, symbol, target):
            return 'ok: 目标仓位已提交'

    monkeypatch.setattr(desk, 'trading_view', lambda: FakeTrader())
    monkeypatch.setattr(desk, 'trading', True)
    monkeypatch.setattr(desk, '_audit_action', lambda *a, **k: None)
    monkeypatch.setattr(desk, 'push_log', lambda *a, **k: None)
    monkeypatch.setattr(desk, 'push', lambda *a, **k: None)
    monkeypatch.setattr(desk, '_account_patch', lambda *a, **k: {})

    desk._on_ticket_order({'symbol': 'SHFE.ad2612', 'side': 'buy', 'qty': 1,
                           'page': 'chart:SHFE.ad2612~2'})
    assert seen and seen[-1] == 'real'


def test_mcp_trade_tools_accept_page():
    """MCP 的 4 个交易工具都要能指定 `page`（+ 平仓/买卖盘的 `cell`）✓"""
    from minibt.desk import tools  # noqa: PLC0415

    for name in ('desk_order', 'desk_position_action', 'desk_order_action',
                 'desk_ticket_order'):
        spec = next(item for item in tools.SPECS
                    if item['function']['name'] == name)
        props = spec['function']['parameters'].get('properties') or {}
        assert 'page' in props, name
    for name in ('desk_order', 'desk_ticket_order'):
        spec = next(item for item in tools.SPECS
                    if item['function']['name'] == name)
        props = spec['function']['parameters'].get('properties') or {}
        assert 'cell' in props, name


def test_frontend_order_carries_page():
    """前端下单 / 平反全 / 委托右键 都要带 `page`（否则后端只能按 symbol 猜）✓"""
    chart = (REPO / 'jslib' / 'src' / 'desk' / 'chart-page.ts').read_text(
        encoding='utf-8')
    at = chart.index("onOrder: (order) => {")
    block = chart[at:at + 1200]
    assert 'page: this.pageId' in block and 'cell: this.activeCellIndex' in block
    at = chart.index('onAction: (action) => {')
    assert 'page: this.pageId' in chart[at:at + 400]

    dock = (REPO / 'jslib' / 'src' / 'desk' / 'account-dock.ts').read_text(
        encoding='utf-8')
    assert dock.count('page: this.pageId') >= 4       # 平 / 反 / 全 / 撤
