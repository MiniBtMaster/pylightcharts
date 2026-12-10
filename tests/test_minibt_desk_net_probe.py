"""海外接口连通性探测：纯函数 / 判定阈值 / 交易通道插口（不联网）✓"""
from __future__ import annotations

import socket

from minibt.desk import net_probe


def test_verdict_thresholds():
    assert net_probe.verdict({'ok': 0})[0] == 'poor'
    assert net_probe.verdict({'ok': 10, 'loss_pct': 0, 'p95_ms': 100,
                              'jitter_ms': 10})[0] == 'good'
    assert net_probe.verdict({'ok': 9, 'loss_pct': 10, 'p95_ms': 300,
                              'jitter_ms': 80})[0] == 'ok'
    assert net_probe.verdict({'ok': 8, 'loss_pct': 20, 'p95_ms': 500,
                              'jitter_ms': 200})[0] == 'poor'


def test_probe_measures_rtt_and_summary(monkeypatch):
    def fake_getaddrinfo(*args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('1.2.3.4', 4001))]

    class FakeSocket:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    def fake_connect(address, timeout=None):
        return FakeSocket()

    monkeypatch.setattr(socket, 'getaddrinfo', fake_getaddrinfo)
    monkeypatch.setattr(socket, 'create_connection', fake_connect)
    result = net_probe.probe('cdc1.ibllc.com', 4001, samples=3,
                             timeout=0.1, interval=0)
    assert result['ok'] == 3 and result['fail'] == 0
    assert result['level'] == 'good'
    assert len(result['rtt']) == 3
    assert result['p95_ms'] is not None and result['avg_ms'] is not None
    assert result['loss_pct'] == 0.0


def test_probe_counts_failures(monkeypatch):
    calls = {'n': 0}

    def fake_getaddrinfo(*args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('1.2.3.4', 9))]

    def fake_connect(address, timeout=None):
        calls['n'] += 1
        if calls['n'] % 2:
            raise OSError('blocked')
        return type('S', (), {'__enter__': lambda self: self,
                              '__exit__': lambda self, *a: False})()

    monkeypatch.setattr(socket, 'getaddrinfo', fake_getaddrinfo)
    monkeypatch.setattr(socket, 'create_connection', fake_connect)
    result = net_probe.probe('x', 9, samples=4, interval=0)
    assert result['ok'] == 2 and result['fail'] == 2
    assert result['loss_pct'] == 50.0
    assert result['level'] == 'poor'


def test_probe_dns_failure_marks_poor(monkeypatch):
    def fake_getaddrinfo(*args, **kwargs):
        raise OSError('no dns')

    monkeypatch.setattr(socket, 'getaddrinfo', fake_getaddrinfo)
    result = net_probe.probe('nope.invalid', 443, samples=2, interval=0)
    assert result['ok'] == 0 and 'DNS' in result['error']
    assert result['level'] == 'poor'


def test_run_accepts_group_and_tuple(monkeypatch):
    seen = []

    def fake_probe(host, port, **kwargs):
        seen.append((host, port))
        return {'target': f'{host}:{port}', 'ok': 1, 'level': 'good',
                'loss_pct': 0, 'p95_ms': 10, 'jitter_ms': 1,
                'dns_ms': 1, 'avg_ms': 10}

    monkeypatch.setattr(net_probe, 'probe', fake_probe)
    rows = net_probe.run(['ib-cdc1', ('example.com', 443)], samples=1)
    assert seen[0] == ('cdc1.ibllc.com', 4001)
    assert seen[1] == ('example.com', 443)
    assert len(rows) == 2
    unknown = net_probe.run(['no-such-target'], samples=1)
    assert unknown[0]['level'] == 'poor'


def test_format_report_contains_key_fields():
    text = net_probe.format_report([
        {'name': 'ib', 'target': 'cdc1:4001', 'dns_ms': 1.0,
         'avg_ms': 50.0, 'p95_ms': 60.0, 'jitter_ms': 3.0,
         'loss_pct': 0.0, 'level': 'good', 'verdict': '直连稳定'}])
    assert 'ib' in text and 'P95' in text and 'good' in text


# ------------------------------------------------------- 交易通道插口
class _QuotesApi:
    """只有行情、没有 insert_order 的 api（模拟富途 ✓）"""

    def __init__(self):
        self.orders = []


class _Trader:
    """XTP / IB 那种独立交易通道（tqsdk 兼容 shim ✓）"""

    connected = True
    label = 'XTP 账户'
    simulated = False

    def __init__(self):
        self.placed = []

    def insert_order(self, symbol, direction, offset, volume,
                     limit_price=None, **kwargs):
        from types import SimpleNamespace

        self.placed.append((symbol, direction, offset, volume, limit_price))
        return SimpleNamespace(order_id='X1', instrument_id=symbol,
                               status='ALIVE', last_msg='',
                               volume_orign=volume, trade_price=limit_price)

    def get_position(self, symbol='', **kwargs):
        from types import SimpleNamespace

        return SimpleNamespace(pos_long=2, pos_short=0, volume_long=2,
                               volume_short=0, pos_long_today=0,
                               pos_short_today=0, pos_long_his=2,
                               pos_short_his=0)

    def get_order(self, order_id='', **kwargs):
        from types import SimpleNamespace

        return SimpleNamespace(order_id=order_id, status='ALIVE',
                               last_msg='', instrument_id='SSE.600000',
                               volume_orign=1, trade_price=None)


def test_stock_feed_can_trade_via_separate_trader():
    """行情用富途、交易走 XTP：`feed.trader` 一挂就生效 ✓"""
    from minibt.desk.app import Desk
    from minibt.desk.feeds import StockFeed

    desk = Desk(offline=True, log_to_stdout=False)
    desk.offline = False
    desk.no_service = False
    api = _QuotesApi()
    feed = StockFeed(api, 'stocks')
    feed.trader = _Trader()
    desk.stocks = feed
    desk.feeds = [feed]
    desk.filter.update({'type': 'STOCK', 'exchange': 'SSE'})
    trading = desk.trading_view()
    # 下单走 trader（不是行情 api）✓
    assert trading.api('SSE.600000') is feed.trader
    text = trading.insert('SSE.600000', 'buy', 'open', 1, 10.0)
    assert feed.trader.placed == [('SSE.600000', 'BUY', 'OPEN', 1, 10.0)]
    assert '买开' in text
    # 账户名 / 实盘判定用 trader 自己声明的 ✓
    assert trading.account_label('SSE.600000') == 'XTP 账户'
    assert trading.is_real('SSE.600000') is True
    # 平仓走 trader 的持仓 ✓
    text = trading.insert('SSE.600000', 'sell', 'close', 1, 10.0)
    assert '卖平' in text and feed.trader.placed[-1][2] == 'CLOSE'
    feed.close()


def test_trader_disconnected_falls_back_to_quotes_api():
    from minibt.desk.app import Desk
    from minibt.desk.feeds import StockFeed

    desk = Desk(offline=True, log_to_stdout=False)
    feed = StockFeed(_QuotesApi(), 'stocks')
    trader = _Trader()
    trader.connected = False
    feed.trader = trader
    desk.stocks = feed
    desk.feeds = [feed]
    trading = desk.trading_view()
    assert trading.api('SSE.600000') is feed.api
