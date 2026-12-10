"""CTP 断线重连：md 重订阅、trader 补查持仓/资金/委托 ✓（不联网）"""
from __future__ import annotations

import time
from typing import ClassVar

from minibt.desk.ctp.client import CtpMdClient
from minibt.desk.ctp.feed import CtpFeed
from minibt.desk.ctp.trader import CtpTraderClient


class _MdApiModule:
    calls: ClassVar[list[tuple]] = []

    class MdApi:
        def CreateFtdcMdApi(self, path):
            self.path = path

        def RegisterFront(self, front):
            self.front = front

        def Init(self):
            self.OnFrontConnected()

        def ReqUserLogin(self, request, reqid):
            _MdApiModule.calls.append(('login', dict(request)))
            self.OnRspUserLogin({}, {'ErrorID': 0}, reqid, True)

        def SubscribeMarketData(self, codes, count):
            _MdApiModule.calls.append(('sub', tuple(codes)))

        def ReqQryInstrument(self, request, reqid):
            self.OnRspQryInstrument(
                {'InstrumentID': 'rb2610', 'ExchangeID': 'SHFE',
                 'InstrumentName': '螺纹钢', 'ProductClass': '1'},
                {'ErrorID': 0}, reqid, True)

        def Release(self):
            ...


def _md(monkeypatch, tmp_path) -> CtpMdClient:
    import minibt.desk.ctp.client as module

    monkeypatch.setattr(module, 'load_api', lambda: _MdApiModule)
    _MdApiModule.calls = []
    client = CtpMdClient(front='tcp://x:1', broker_id='', user_id='u',
                         password='p', flow_dir=str(tmp_path))
    client.start(timeout=1.0)
    return client


def test_md_reconnect_resubscribes(monkeypatch, tmp_path):
    client = _md(monkeypatch, tmp_path)
    client.subscribe(['rb2610', 'MA601'])
    _MdApiModule.calls = []
    # 模拟网络闪断后 CTP 自己重连成功
    client._md.OnFrontConnected()
    kinds = [item for item in _MdApiModule.calls]
    subs = [item[1] for item in kinds if item[0] == 'sub']
    assert subs and set(subs[0]) == {'rb2610', 'MA601'}
    assert client.reconnects == 1
    assert client.connected is True
    client.close()


class _TraderApiModule:
    calls: ClassVar[list[tuple]] = []

    class TraderApi:
        def CreateFtdcTraderApi(self, path):
            ...

        def SubscribePrivateTopic(self, mode):
            ...

        def SubscribePublicTopic(self, mode):
            ...

        def RegisterFront(self, front):
            ...

        def Init(self):
            self.OnFrontConnected()

        def ReqAuthenticate(self, request, reqid):
            self.OnRspAuthenticate({}, {'ErrorID': 0}, reqid, True)

        def ReqUserLogin(self, request, reqid):
            _TraderApiModule.calls.append(('login', dict(request)))
            self.OnRspUserLogin({}, {'ErrorID': 0}, reqid, True)

        def ReqSettlementInfoConfirm(self, request, reqid):
            _TraderApiModule.calls.append(('settle', dict(request)))
            self.OnRspSettlementInfoConfirm({}, {'ErrorID': 0}, reqid, True)

        def ReqQryInvestorPosition(self, request, reqid):
            self.OnRspQryInvestorPosition({}, {'ErrorID': 0}, reqid, True)

        def ReqQryTradingAccount(self, request, reqid):
            self.OnRspQryTradingAccount({}, {'ErrorID': 0}, reqid, True)

        def ReqQryOrder(self, request, reqid):
            self.OnRspQryOrder({}, {'ErrorID': 0}, reqid, True)

        def Release(self):
            ...


def _trader(monkeypatch, tmp_path) -> CtpTraderClient:
    import minibt.desk.ctp.trader as module

    monkeypatch.setattr(module, 'load_api', lambda: _TraderApiModule)
    _TraderApiModule.calls = []
    client = CtpTraderClient(front='tcp://x:1', broker_id='', user_id='u',
                             password='p', flow_dir=str(tmp_path))
    client.start(timeout=1.0)
    return client


def test_trader_reconnect_refreshes_state(monkeypatch, tmp_path):
    client = _trader(monkeypatch, tmp_path)
    calls: list[str] = []
    monkeypatch.setattr(client, 'refresh', lambda which='positions': calls.append(which))
    # 模拟 CTP 重连后再次结算确认
    client._ready = False
    client._trader.OnRspSettlementInfoConfirm({}, {'ErrorID': 0}, 1, True)
    assert client.reconnects == 1
    assert calls == ['positions', 'account', 'orders']
    assert client.connected is True
    client.close()


def test_trader_refresh_orders_queries(monkeypatch, tmp_path):
    client = _trader(monkeypatch, tmp_path)
    called: list[int] = []
    monkeypatch.setattr(client, 'query_orders', lambda timeout=8.0: called.append(1) or [])
    client._last_refresh.clear()
    client.refresh('orders')
    deadline = time.monotonic() + 2.0
    while not called and time.monotonic() < deadline:
        time.sleep(0.02)
    assert called
    client.close()


class _FakeMd:
    connected = True
    error = ''
    reconnects = 2

    def subscribe(self, codes):
        ...

    def query_instruments(self):
        return []

    def close(self):
        ...


class _FakeTrader:
    connected = True
    reconnects = 3

    def refresh(self, which='positions'):
        ...

    def close(self):
        ...


def test_feed_status_exposes_reconnects():
    feed = CtpFeed(_FakeMd())
    feed.trader = _FakeTrader()
    feed.trade_enabled = True
    status = feed.status()
    assert status['reconnects'] == 2
    assert status['trade_reconnects'] == 3
    feed.close()
