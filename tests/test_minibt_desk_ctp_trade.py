"""CTP 交易骨架：tqsdk 兼容 shim / 报单映射 / desk 接线（不联网）✓

⚠ 本文件只验证**代码骨架**：字段映射、状态机、`Trading` 分派。
真实柜台（SimNow / 期货公司）联调是后续步骤，联调前 `supports_trade=False`。
"""
from __future__ import annotations

from typing import ClassVar

import pytest

from minibt.desk.ctp import CtpFeed
from minibt.desk.ctp.trader import CtpTraderClient

INSTRUMENTS = [
    {'InstrumentID': 'rb2610', 'ExchangeID': 'SHFE',
     'InstrumentName': '螺纹钢2610', 'ProductClass': '1',
     'PriceTick': '1.0', 'IsTrading': 1},
]


class FakeMdClient:
    connected = True
    error = ''

    def __init__(self):
        self.subs: list[str] = []

    def subscribe(self, codes):
        self.subs.extend(codes)

    def query_instruments(self):
        return list(INSTRUMENTS)

    def close(self):
        self.connected = False


class FakeTrader:
    """tqsdk 形状的交易客户端（只测 desk 接线，不碰 CTP ✓）"""

    connected = True
    error = ''

    def __init__(self):
        self.orders: dict[str, dict] = {}
        self.placed: list[dict] = []
        self.cancelled: list[str] = []
        self.positions = {'SHFE.rb2610': {'long': 3, 'short': 0}}

    def insert_order(self, symbol, direction, offset, volume,
                     limit_price=None, **kwargs):
        from types import SimpleNamespace

        order_id = f'O{len(self.placed) + 1}'
        self.placed.append({'symbol': symbol, 'direction': direction,
                            'offset': offset, 'volume': volume,
                            'price': limit_price})
        self.orders[order_id] = {'status': 'ALIVE', 'last_msg': ''}
        return SimpleNamespace(order_id=order_id, instrument_id=symbol,
                               status='ALIVE', volume_orign=volume,
                               last_msg='', trade_price=limit_price)

    def get_order(self, order_id='', **kwargs):
        from types import SimpleNamespace

        def obj(key):
            raw = self.orders.get(str(key)) or {}
            return SimpleNamespace(order_id=key,
                                   status=raw.get('status', 'ALIVE'),
                                   last_msg=raw.get('last_msg', ''),
                                   instrument_id='SHFE.rb2610',
                                   volume_orign=1, trade_price=None)

        if order_id:
            return obj(order_id)
        return [obj(key) for key in list(self.orders)]

    def cancel_order(self, order_id, **kwargs):
        self.cancelled.append(str(order_id))
        return '已撤'

    def get_position(self, symbol='', **kwargs):
        from types import SimpleNamespace

        book = self.positions.get(str(symbol)) or {}
        return SimpleNamespace(
            pos_long=book.get('long', 0), pos_short=book.get('short', 0),
            volume_long=book.get('long', 0),
            volume_short=book.get('short', 0),
            pos_long_today=book.get('long', 0), pos_short_today=0,
            pos_long_his=0, pos_short_his=0)

    def close(self):
        self.connected = False


def _feed(trader=None) -> CtpFeed:
    feed = CtpFeed(FakeMdClient())
    feed.save_instruments(INSTRUMENTS)
    if trader is not None:
        feed.trader = trader
        feed.trade_enabled = True
        feed.api = trader
    return feed


# ------------------------------------------------------------ feed / desk
def test_feed_trade_toggle_and_api_switch():
    feed = _feed()
    assert feed.supports_trade is False
    assert '只接行情' in feed.read_only_reason
    trader = FakeTrader()
    feed.trader = trader
    feed.trade_enabled = True
    feed.api = trader
    assert feed.supports_trade is True
    assert feed.read_only_reason == ''
    assert feed.api is trader
    feed.close()
    assert trader.connected is False


def test_desk_trading_dispatches_to_ctp_when_enabled():
    from minibt.desk.app import Desk

    desk = Desk(offline=True, log_to_stdout=False)
    desk.offline = False
    desk.no_service = False
    feed = _feed()
    desk.ctp = feed
    desk.feeds = [feed]
    desk.filter.update({'type': 'FUT', 'exchange': 'SHFE'})
    trader = FakeTrader()

    # ① 只读：明确拒绝 ✓
    assert desk.trading_view().ready('SHFE.rb2610') is False
    text = desk.trading_view().insert('SHFE.rb2610', 'buy', 'open', 1, 3000)
    assert '只接行情' in text
    assert trader.placed == []

    # ② 启用后：下单 / 平仓 / 撤单都走 trader ✓
    feed.trader = trader
    feed.trade_enabled = True
    feed.api = trader
    trading = desk.trading_view()
    assert trading.ready('SHFE.rb2610') is True
    assert trading.account_label('SHFE.rb2610') == 'CTP 期货账户'
    assert trading.is_real('SHFE.rb2610') is True        # 需二次确认 ✓
    text = trading.insert('SHFE.rb2610', 'buy', 'open', 2, 3000)
    assert '买开' in text and len(trader.placed) == 1
    assert trader.placed[0] == {'symbol': 'SHFE.rb2610',
                                'direction': 'BUY', 'offset': 'OPEN',
                                'volume': 2, 'price': 3000.0}
    # 平仓走持仓校验（fake 有 3 手多）✓
    text = trading.insert('SHFE.rb2610', 'sell', 'close', 1, 3000)
    # 上期所有今仓 → close_plan 会拆成 CLOSETODAY（柜台要求 ✓）
    assert '卖平' in text
    assert trader.placed[-1]['offset'] in ('CLOSE', 'CLOSETODAY')
    # 撤单
    trader.orders['O1'] = {'status': 'ALIVE', 'last_msg': ''}
    trading.action('cancel', 'SHFE.rb2610')
    assert trader.cancelled
    # 拒单回报 → poll_orders 弹提示 ✓
    trader.orders['O1']['status'] = 'REJECTED'
    trader.orders['O1']['last_msg'] = '保证金不足'
    trading.watch_order(type('O', (), {'order_id': 'O1',
                                       'instrument_id': 'SHFE.rb2610'})())
    trading.poll_orders()
    logged = ' '.join(str(script) for script in desk._pending)
    assert '保证金不足' in logged
    feed.close()


# ------------------------------------------------------------ 客户端骨架
class _FakeApiModule:
    """假的 CTP Python 绑定（子类化 + 记录请求 ✓）"""

    calls: ClassVar[list[tuple]] = []

    class TraderApi:
        def CreateFtdcTraderApi(self, path):
            self._path = path

        def SubscribePrivateTopic(self, mode):
            ...

        def SubscribePublicTopic(self, mode):
            ...

        def RegisterFront(self, front):
            self.front = front

        def Init(self):
            self.OnFrontConnected()

        def ReqAuthenticate(self, request, reqid):
            _FakeApiModule.calls.append(('authenticate', request))
            self.OnRspAuthenticate({}, {'ErrorID': 0}, reqid, True)

        def ReqUserLogin(self, request, reqid):
            _FakeApiModule.calls.append(('login', request))
            self.OnRspUserLogin({}, {'ErrorID': 0}, reqid, True)

        def ReqSettlementInfoConfirm(self, request, reqid):
            _FakeApiModule.calls.append(('settle', request))
            self.OnRspSettlementInfoConfirm({}, {'ErrorID': 0}, reqid, True)

        def ReqOrderInsert(self, request, reqid):
            _FakeApiModule.calls.append(('order', request))

        def ReqOrderAction(self, request, reqid):
            _FakeApiModule.calls.append(('cancel', request))

        def ReqQryInvestorPosition(self, request, reqid):
            _FakeApiModule.calls.append(('positions', request))
            self.OnRspQryInvestorPosition(
                {'ExchangeID': 'SHFE', 'InstrumentID': 'rb2610',
                 'PosiDirection': '2', 'Position': 3},
                {'ErrorID': 0}, reqid, True)

        def ReqQryTradingAccount(self, request, reqid):
            _FakeApiModule.calls.append(('account', request))
            self.OnRspQryTradingAccount(
                {'Balance': 100000, 'Available': 80000, 'CurrMargin': 20000,
                 'PositionProfit': 500}, {'ErrorID': 0}, reqid, True)

        def ReqQryOrder(self, request, reqid):
            _FakeApiModule.calls.append(('orders', request))
            self.OnRspQryOrder({'OrderRef': '1'}, {'ErrorID': 0}, reqid, True)

        def Release(self):
            ...


def _make_trader(monkeypatch) -> CtpTraderClient:
    import minibt.desk.ctp.trader as trader_module

    monkeypatch.setattr(trader_module, 'load_api', lambda: _FakeApiModule)
    _FakeApiModule.calls = []
    return trader_module.CtpTraderClient(
        front='tcp://x:1', broker_id='9999', user_id='u1', password='p',
        app_id='app', auth_code='auth', flow_dir='D:/ctp-test')


def test_trader_login_flow(monkeypatch):
    client = _make_trader(monkeypatch)
    assert client.start(timeout=1.0) is True
    kinds = [name for name, _payload in _FakeApiModule.calls]
    assert kinds[:3] == ['authenticate', 'login', 'settle']
    assert client.connected is True
    client.close()


def test_trader_order_mapping_and_status(monkeypatch):
    client = _make_trader(monkeypatch)
    client.start(timeout=1.0)
    order = client.insert_order('SHFE.rb2610', 'BUY', 'OPEN', 2, 3000.0)
    request = [payload for name, payload in _FakeApiModule.calls
               if name == 'order'][-1]
    assert request['InstrumentID'] == 'rb2610'
    assert request['ExchangeID'] == 'SHFE'
    assert request['Direction'] == '0' and request['CombOffsetFlag'] == '0'
    assert request['OrderPriceType'] == '2'
    assert request['LimitPrice'] == 3000.0
    assert request['VolumeTotalOriginal'] == 2
    # 市价单（price=None）→ OrderPriceType 1 + IOC ✓
    client.insert_order('SHFE.rb2610', 'SELL', 'OPEN', 1)
    request = [payload for name, payload in _FakeApiModule.calls
               if name == 'order'][-1]
    assert request['OrderPriceType'] == '1'
    assert request['TimeCondition'] == '3'
    # 回报：全成交 → FINISHED ✓
    client._update_order({'OrderRef': order.order_id.split('-')[-1],
                          'OrderStatus': '0', 'VolumeTotalOriginal': 2,
                          'VolumeTraded': 2})
    assert client.get_order(order.order_id).status == 'FINISHED'
    # 拒单回调 → REJECTED + 原因 ✓
    client._mark_reject({'OrderRef': '99'}, '保证金不足')
    rejected = client.get_order('u1-99')
    assert rejected.status == 'REJECTED' and '保证金不足' in rejected.last_msg
    client.close()


def test_trader_cancel_and_queries(monkeypatch):
    client = _make_trader(monkeypatch)
    client.start(timeout=1.0)
    order = client.insert_order('SHFE.rb2610', 'BUY', 'OPEN', 1, 3000)
    client.cancel_order(order.order_id)
    cancel = [payload for name, payload in _FakeApiModule.calls
              if name == 'cancel'][-1]
    assert cancel['ActionFlag'] == '0'
    assert cancel['InstrumentID'] == 'rb2610'
    positions = client.get_position_list()
    assert positions and positions[0].pos_long == 3
    assert client.get_position('SHFE.rb2610').volume_long == 3
    account = client.get_account()
    assert account.balance == 100000 and account.available == 80000
    assert account.risk_ratio == pytest.approx(0.2)
    orders = client.query_orders()
    assert orders and orders[0]['OrderRef'] == '1'
    client.close()


def test_trader_split_close_uses_close_today(monkeypatch):
    """上期所平仓：有今仓 → CombOffsetFlag=3（平今），否则柜台拒单 ✓"""
    client = _make_trader(monkeypatch)
    client.start(timeout=1.0)
    client._positions['SHFE.rb2610'] = {'pos_long': 2, 'pos_long_today': 2,
                                        'pos_short': 0, 'pos_short_today': 0}
    client.insert_order('SHFE.rb2610', 'SELL', 'CLOSE', 1, 3000)
    request = [payload for name, payload in _FakeApiModule.calls
               if name == 'order'][-1]
    assert request['Direction'] == '1'
    assert request['CombOffsetFlag'] == '3'
    client.close()
