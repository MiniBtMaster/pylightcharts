"""CTP 行情源：合约 / 报价 / 本地 1 分钟 bar / 行情优先级（不联网）✓"""
from __future__ import annotations

import pytest

from minibt.desk.ctp import CtpFeed
from minibt.desk.feeds import BaseFeed, FuturesFeed, pick_feed

INSTRUMENTS = [
    {'InstrumentID': 'rb2610', 'ExchangeID': 'SHFE', 'InstrumentName': '螺纹钢2610',
     'ProductClass': '1', 'PriceTick': '1.0', 'IsTrading': 1},
    {'InstrumentID': 'MA601', 'ExchangeID': 'CZCE', 'InstrumentName': '甲醇601',
     'ProductClass': '1', 'PriceTick': '1.0'},
    {'InstrumentID': 'IF2611', 'ExchangeID': 'CFFEX', 'InstrumentName': '沪深300',
     'ProductClass': '1', 'PriceTick': '0.2'},
    {'InstrumentID': 'rb2610C3000', 'ExchangeID': 'SHFE',
     'InstrumentName': '螺纹期权', 'ProductClass': '2', 'PriceTick': '0.5'},
    {'InstrumentID': 'rb2601', 'ExchangeID': 'SHFE', 'InstrumentName': '螺纹2601',
     'ProductClass': '1', 'PriceTick': '1.0', 'IsTrading': 0},
]


class FakeClient:
    """最小 CTP 客户端桩（只测 feed 逻辑，不碰 C++ API ✓）"""

    def __init__(self, items=None, connected=True):
        self.connected = connected
        self.error = ''
        self.items = list(items if items is not None else INSTRUMENTS)
        self.subs: list[str] = []
        self.closed = False

    def subscribe(self, codes):
        self.subs.extend(codes)

    def query_instruments(self):
        return list(self.items)

    def close(self):
        self.closed = True


def _feed(client=None) -> CtpFeed:
    feed = CtpFeed(client or FakeClient())
    feed.save_instruments(INSTRUMENTS)
    return feed


def _tick(native='rb2610', exchange='SHFE', price=3000.0, volume=10,
          clock='09:00:10', day='20261207', **extra):
    data = {'InstrumentID': native, 'ExchangeID': exchange,
            'LastPrice': price, 'Volume': volume, 'OpenPrice': 3000,
            'HighestPrice': price + 12, 'LowestPrice': price - 12,
            'BidPrice1': price - 1, 'BidVolume1': 3,
            'AskPrice1': price + 1, 'AskVolume1': 4,
            'PreSettlementPrice': 2990, 'PreClosePrice': 2985,
            'UpperLimitPrice': 3300, 'LowerLimitPrice': 2700,
            'UpdateTime': clock, 'ActionDay': day}
    data.update(extra)
    return data


# ------------------------------------------------------------ 合约清单
def test_contracts_filters_exchange_type_and_expired():
    feed = _feed()
    assert feed.contracts('FUT', 'SHFE') == ['SHFE.rb2610']
    assert feed.contracts('FUT', 'CZCE') == ['CZCE.MA601']
    assert feed.contracts('OPTION', 'SHFE') == ['SHFE.rb2610C3000']
    # 主连 / 指数 / 主力：CTP 没有 ✓
    assert feed.contracts('CONT_MAIN', 'SHFE') == []
    assert feed.contracts('INDEX', 'SHFE') == []
    # 名称保留原生大小写 ✓
    assert feed.name_of('SHFE.rb2610') == '螺纹钢2610'
    assert feed.name_of('CZCE.MA601') == '甲醇601'


def test_contracts_without_cache_wakes_background():
    client = FakeClient(items=[])
    feed = CtpFeed(client)
    feed.load_instruments = lambda **kwargs: []
    assert feed.contracts('FUT', 'SHFE') == []
    # 会起后台线程去查（不阻塞主线程 ✓）
    assert feed._query_thread is not None


# ------------------------------------------------------------ 报价
def test_tick_updates_quote_row():
    feed = _feed()
    feed.on_tick(_tick(price=3005.0, volume=12))
    row = feed.quotes(['SHFE.rb2610'])[0]
    assert row['symbol'] == 'SHFE.rb2610'
    assert row['name'] == '螺纹钢2610'
    assert row['last'] == 3005.0
    assert row['bid_price1'] == 3004.0 and row['ask_volume1'] == 4
    assert row['chg'] == 15.0                   # 以昨结算为基准（同天勤 ✓）
    assert row['chg_pct'] == pytest.approx(15 / 2990 * 100)
    assert row['quote_time'] == '09:00:10'      # CTP 本来就是北京时间 ✓
    assert row['upper_limit'] == 3300.0
    assert row['price_tick'] == 1.0 and row['decimals'] == 0


def test_tick_without_last_price_is_ignored():
    feed = _feed()
    feed.on_tick(_tick(price=0))
    assert feed.quotes(['SHFE.rb2610']) == []


def test_spec_shapes_like_tq_quote():
    feed = _feed()
    assert feed.spec('SHFE.rb2610') is None
    feed.on_tick(_tick())
    spec = feed.spec('SHFE.rb2610')
    assert spec.last_price == 3000.0
    assert spec.instrument_name == '螺纹钢2610'


def test_set_visible_subscribes_once():
    client = FakeClient()
    feed = _feed(client)
    feed.set_visible(['SHFE.rb2610', 'CZCE.MA601'])
    feed.set_visible(['SHFE.rb2610'])
    assert client.subs == ['rb2610', 'MA601']


def test_available_follows_client_state():
    client = FakeClient(connected=True)
    feed = CtpFeed(client)
    assert feed.available() is True
    client.connected = False
    assert feed.available() is False
    client.connected = True
    feed.close()
    assert client.closed is True
    assert feed.available() is False


# ------------------------------------------------------------ K 线
def test_one_minute_bars_aggregate_ticks():
    feed = _feed()
    feed.on_tick(_tick(price=3000, volume=10, clock='09:00:05'))
    feed.on_tick(_tick(price=3010, volume=15, clock='09:00:40'))
    feed.on_tick(_tick(price=2990, volume=20, clock='09:01:05'))
    frame = feed.klines('SHFE.rb2610', 60, 10)
    assert frame is not None and len(frame) == 2
    first = frame.iloc[0]
    assert (first['open'], first['high'], first['low'], first['close']) == (
        3000.0, 3010.0, 3000.0, 3010.0)
    assert first['volume'] == 5.0        # 累计量的差值 ✓
    second = frame.iloc[1]
    assert second['volume'] == 5.0      # 20 - 15
    # 30 秒没有逐笔细分 → 仍用 1 分钟 bar ✓
    assert len(feed.klines('SHFE.rb2610', 30, 10)) == 2


def test_five_minute_bars_resample():
    feed = _feed()
    for index, (clock, price) in enumerate([
            ('09:00:05', 3000), ('09:01:05', 3010), ('09:04:55', 2995),
            ('09:05:10', 3005)]):
        feed.on_tick(_tick(price=price, volume=10 + index * 5, clock=clock))
    frame = feed.klines('SHFE.rb2610', 300, 10)
    assert frame is not None and len(frame) == 2
    assert frame.iloc[0]['high'] == 3010.0
    assert frame.iloc[0]['low'] == 2995.0
    assert frame.iloc[0]['close'] == 2995.0
    assert frame.iloc[1]['open'] == 3005.0


def test_klines_empty_before_any_tick():
    feed = _feed()
    assert feed.klines('SHFE.rb2610', 60, 10) is None


def test_frames_are_tail_limited():
    feed = _feed()
    for minute in range(10):
        feed.on_tick(_tick(price=3000 + minute, volume=10 + minute,
                           clock=f'09:{minute:02d}:10'))
    frame = feed.klines('SHFE.rb2610', 60, 3)
    assert frame is not None and len(frame) == 3


# ------------------------------------------------------------ 优先级 / 路由
def test_futures_channel_defaults_to_tianqin():
    """同一批代码：feeds 顺序决定优先级（默认天勤在前 ✓）"""
    tq = FuturesFeed(object(), 'futures')
    ctp = CtpFeed(FakeClient())
    ctp.save_instruments(INSTRUMENTS)
    assert pick_feed([tq, ctp], 'SHFE.rb2610') is tq
    assert pick_feed([ctp, tq], 'SHFE.rb2610') is ctp
    # 天勤断线 → CTP 顶上 ✓
    class Dead(BaseFeed):
        kind = 'futures'
        channel = 'futures'
        def available(self):
            return False
    assert pick_feed([Dead(), ctp], 'SHFE.rb2610') is ctp


def test_desk_channel_and_priority(monkeypatch):
    from minibt.desk.app import Desk

    desk = Desk(offline=True, log_to_stdout=False)
    tq = FuturesFeed(object(), 'futures')
    ctp = CtpFeed(FakeClient())
    ctp.save_instruments(INSTRUMENTS)
    desk.futures = tq
    desk.ctp = ctp
    desk.feeds = [ctp, tq]                # 故意反着放
    desk.filter.update({'type': 'FUT', 'exchange': 'SHFE'})
    assert desk.market_map()['ctp'] is True
    # 默认优先级 futures,ctp → 天勤 ✓
    monkeypatch.setattr(desk, 'feed_priority',
                        lambda: ['futures', 'ctp'])
    desk._reorder_feeds()
    assert desk.current_feed() is tq
    assert desk.feed_of('SHFE.rb2610') is tq
    # 改成 CTP 优先 → 立刻切换 ✓
    monkeypatch.setattr(desk, 'feed_priority', lambda: ['ctp', 'futures'])
    desk._reorder_feeds()
    assert desk.current_feed() is ctp
    assert desk.feed_of('SHFE.rb2610') is ctp
    # 股票 / 加密代码不会路由到 CTP（`feed_of` 有 current_feed 兜底）✓
    assert pick_feed(desk.feeds, 'SSE.600000') is None
    assert pick_feed(desk.feeds, 'BINANCE.BTCUSDT') is None


def test_feed_priority_env_override(monkeypatch):
    from minibt.desk.app import Desk

    desk = Desk(offline=True, log_to_stdout=False)
    monkeypatch.setenv('MINIBT_DESK_FEED_PRIORITY', 'ctp,futures')
    assert desk.feed_priority()[:2] == ['ctp', 'futures']
    monkeypatch.delenv('MINIBT_DESK_FEED_PRIORITY')
    assert desk.feed_priority()[:2] == ['futures', 'ctp']
    # 设置页的值优先于环境变量 ✓
    from minibt.desk import user_prefs as prefs
    monkeypatch.setattr(prefs, 'settings',
                        lambda: {'feed_priority_futures': 'ctp,futures'})
    assert desk.feed_priority()[:2] == ['ctp', 'futures']


# ------------------------------------------------------------ 连接流程
def test_connect_ctp_validation_and_pending(monkeypatch):
    from minibt.desk.app import Desk

    desk = Desk(offline=True, log_to_stdout=False)
    saved: dict = {}
    monkeypatch.setattr(desk, '_login_saved',
                        lambda kind, values: saved.update({kind: values}))
    sent = []
    desk.sender = sent.append
    # 缺字段 → 不进入连接
    desk._on_connect_ctp({'front': 'tcp://x:1'})
    assert desk._connect_pending is None
    # 还没 boot → 补丁先攒在 `_pending` 里 ✓
    assert any("ctp" in str(script) and "error" in str(script)
               for script in desk._pending + sent)
    # 完整参数 → 落盘 + 排队 ✓
    desk._on_connect_ctp({
        'front': 'tcp://180.168.146.187:10211', 'broker_id': '9999',
        'user_id': 'u1', 'password': 'p', 'remember': True,
        'flow_dir': 'D:/ctp'})
    kind, params = desk._connect_pending
    assert kind == 'ctp'
    assert params['front'].startswith('tcp://')
    assert params['broker_id'] == '9999' and params['user_id'] == 'u1'
    assert params['flow_dir'] == 'D:/ctp'
    assert saved['ctp']['front'].startswith('tcp://')


def test_run_connect_builds_ctp_feed(monkeypatch):
    import minibt.desk.ctp as ctp_pkg
    from minibt.desk.app import Desk

    class FakeMdClient:
        def __init__(self, **kwargs):
            self.kwargs = kwargs
            self.on_tick = None
            self.connected = True
            self.error = ''
            self.started = False

        def start(self, timeout=12.0):
            self.started = True
            return True

        def query_instruments(self, timeout=0):
            return list(INSTRUMENTS)

        def subscribe(self, codes):
            ...

        def close(self):
            ...

    monkeypatch.setattr(ctp_pkg, 'CtpMdClient', FakeMdClient)
    desk = Desk(offline=True, log_to_stdout=False)
    tq = FuturesFeed(object(), 'futures')
    desk.futures = tq
    desk.feeds = [tq]
    desk._connect_pending = ('ctp', {
        'front': 'tcp://x:1', 'broker_id': '9999', 'user_id': 'u1',
        'password': 'p', 'flow_dir': ''})
    desk._run_connect()
    assert desk.ctp is not None
    assert desk._after_connect_pending[0] == 'ctp'
    # 默认天勤优先：feeds 里天勤在前 ✓
    kinds = [getattr(item, 'kind', '') for item in desk.feeds]
    assert kinds.index('futures') < kinds.index('ctp')
    desk.ctp.close()


# ------------------------------------------------------------ 偏好
def test_ctp_password_only_saved_when_remembered(tmp_path, monkeypatch):
    from minibt.desk import user_prefs as prefs

    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    prefs.save_login('ctp', {'front': 'tcp://x', 'broker_id': '9999',
                             'user_id': 'u', 'password': 'secret',
                             'remember': False})
    assert 'password' not in (prefs.login().get('ctp') or {})
    prefs.save_login('ctp', {'front': 'tcp://x', 'broker_id': '9999',
                             'user_id': 'u', 'password': 'secret',
                             'remember': True})
    assert prefs.login()['ctp']['password'] == 'secret'
    assert prefs.login()['ctp']['user_id'] == 'u'


def test_load_api_error_is_actionable(monkeypatch):
    """没装 CTP 库时，报错要告诉用户装什么 ✓"""
    import builtins
    import importlib

    from minibt.desk.ctp.client import CtpError, load_api

    real_import = importlib.import_module

    def fake_import(name, *args, **kwargs):
        if name in ('openctp_ctp', 'vnpy_ctp'):
            raise ImportError(f'no module named {name}')
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(importlib, 'import_module', fake_import)
    try:
        load_api()
    except CtpError as error:
        assert 'openctp-ctp' in str(error)
    else:                                              # pragma: no cover
        raise AssertionError('应抛 CtpError')
    del builtins




def test_openctp_672_struct_and_dict_adapter():
    """openctp-ctp 6.7.2 用 SWIG 结构体（不是 dict）✓"""
    from minibt.desk.ctp.client import as_dict, field

    class Req:
        def __init__(self):
            self.UserID = ''
            self.Password = ''
            self.BrokerID = ''

    class Api:
        class mdapi:
            CThostFtdcReqUserLoginField = Req

    request = field(Api, 'md', 'CThostFtdcReqUserLoginField',
                    {'UserID': 'u1', 'Password': 'p', 'BrokerID': '9999'})
    assert isinstance(request, Req)
    assert (request.UserID, request.Password, request.BrokerID) == (
        'u1', 'p', '9999')
    # 未知结构体 / 旧绑定 → 仍然返回 dict ✓
    assert field(Api, 'md', 'NoSuchField', {'a': 1}) == {'a': 1}
    # 回报结构体 → dict（去掉 SWIG 的 this/thisown）
    assert as_dict(request) == {
        'UserID': 'u1', 'Password': 'p', 'BrokerID': '9999'}
    assert as_dict({'ErrorID': 0}) == {'ErrorID': 0}


def test_load_api_accepts_openctp_672_layout(monkeypatch):
    """openctp 6.7.2：类在 mdapi/tdapi 子模块，MRO 不再是 MdApi ✓"""
    import sys
    import types

    md_cls = type('CThostFtdcMdApi', (), {})
    td_cls = type('CThostFtdcTraderApi', (), {})
    md_spi = type('CThostFtdcMdSpi', (), {})
    td_spi = type('CThostFtdcTraderSpi', (), {})
    fake = types.ModuleType('openctp_ctp')
    fake.mdapi = types.SimpleNamespace(CThostFtdcMdApi=md_cls,
                                       CThostFtdcMdSpi=md_spi)
    fake.tdapi = types.SimpleNamespace(CThostFtdcTraderApi=td_cls,
                                       CThostFtdcTraderSpi=td_spi)
    monkeypatch.setitem(sys.modules, 'openctp_ctp', fake)

    from minibt.desk.ctp.client import load_api
    api = load_api()
    assert api.MdApi is md_cls and api.TraderApi is td_cls
    assert api.MdSpi is md_spi and api.TraderSpi is td_spi
