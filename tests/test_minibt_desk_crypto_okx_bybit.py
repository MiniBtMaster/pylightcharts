"""OKX / Bybit 适配器：字段归一化 / 多市场 / WS 解析（不联网）✓"""
from __future__ import annotations

import json

import pytest

from minibt.desk.crypto.bybit import BybitExchange, BybitStream
from minibt.desk.crypto.bybit import normalize_ticker as bybit_ticker
from minibt.desk.crypto.okx import OkxExchange, OkxStream
from minibt.desk.crypto.okx import normalize_ticker as okx_ticker

OKX_INSTRUMENTS = {'code': '0', 'data': [
    {'instId': 'BTC-USDT', 'baseCcy': 'BTC', 'quoteCcy': 'USDT',
     'state': 'live', 'tickSz': '0.1', 'lotSz': '0.00000001'},
    {'instId': 'ETH-USDC', 'baseCcy': 'ETH', 'quoteCcy': 'USDC',
     'state': 'live', 'tickSz': '0.01', 'lotSz': '0.0001'},
    {'instId': 'BTCUSDT_UP', 'baseCcy': 'BTCUSDT_UP', 'quoteCcy': 'USDT',
     'state': 'live', 'tickSz': '0.01', 'lotSz': '1'},
    {'instId': 'XRP-USDT', 'baseCcy': 'XRP', 'quoteCcy': 'USDT',
     'state': 'suspend', 'tickSz': '0.0001', 'lotSz': '1'},
]}

OKX_TICKERS = {'code': '0', 'data': [
    {'instId': 'BTC-USDT', 'last': '100', 'open24h': '95',
     'high24h': '101', 'low24h': '94', 'vol24h': '1234',
     'bidPx': '99.9', 'bidSz': '2', 'askPx': '100.1', 'askSz': '3',
     'ts': '1760000000000'},
    {'instId': 'ETH-USDC', 'last': '20', 'open24h': '21',
     'high24h': '21.5', 'low24h': '19.5', 'vol24h': '9',
     'bidPx': '19.9', 'bidSz': '1', 'askPx': '20.1', 'askSz': '1',
     'ts': '1760000000000'},
]}

BYBIT_INSTRUMENTS = {'retCode': 0, 'result': {'list': [
    {'symbol': 'BTCUSDT', 'baseCoin': 'BTC', 'quoteCoin': 'USDT',
     'status': 'Trading', 'priceFilter': {'tickSize': '0.10'},
     'lotSizeFilter': {'basePrecision': '0.000001'}},
    {'symbol': 'ETHUSDC', 'baseCoin': 'ETH', 'quoteCoin': 'USDC',
     'status': 'Trading', 'priceFilter': {'tickSize': '0.01'}},
    {'symbol': 'BTCUSDT-25DEC', 'baseCoin': 'BTC', 'quoteCoin': 'USDT',
     'status': 'Trading', 'contractType': 'LinearFutures',
     'priceFilter': {'tickSize': '0.1'}},
    {'symbol': 'XRPUSDT', 'baseCoin': 'XRP', 'quoteCoin': 'USDT',
     'status': 'Closed', 'priceFilter': {'tickSize': '0.0001'}},
]}}

BYBIT_TICKERS = {'retCode': 0, 'result': {'list': [
    {'symbol': 'BTCUSDT', 'lastPrice': '100', 'prevPrice24h': '95',
     'price24hPcnt': '0.05263', 'highPrice24h': '101', 'lowPrice24h': '94',
     'volume24h': '1234', 'bid1Price': '99.9', 'bid1Size': '2',
     'ask1Price': '100.1', 'ask1Size': '3'},
]}}

BYBIT_KLINES = {'retCode': 0, 'result': {'list': [
    ['1760000000000', '1', '2', '0.5', '1.5', '10', '20'],
    ['1759999940000', '1', '2', '0.5', '1.4', '9', '19'],
]}}


# ------------------------------------------------------------ OKX
def test_okx_instruments_filter(monkeypatch):
    exchange = OkxExchange('SPOT')
    monkeypatch.setattr(exchange, 'request_json', lambda *a, **k: OKX_INSTRUMENTS)
    items = exchange.fetch_instruments()
    natives = [item['native'] for item in items]
    assert natives == ['BTC-USDT', 'ETH-USDC']
    first = items[0]
    assert first['symbol'] == 'OKX.BTC-USDT'
    assert first['name'] == 'BTC/USDT'
    assert first['tick_size'] == 0.1
    assert first['type'] == 'CRYPTO_SPOT'


def test_okx_swap_prefix_and_filter(monkeypatch):
    payload = {'code': '0', 'data': [
        {'instId': 'BTC-USDT-SWAP', 'baseCcy': '', 'settleCcy': 'USDT',
         'state': 'live', 'tickSz': '0.1'},
        {'instId': 'BTC-USD-SWAP', 'baseCcy': '', 'settleCcy': 'USD',
         'state': 'live', 'tickSz': '0.1'},
    ]}
    exchange = OkxExchange('UM')
    monkeypatch.setattr(exchange, 'request_json', lambda *a, **k: payload)
    items = exchange.fetch_instruments()
    assert [item['native'] for item in items] == ['BTC-USDT-SWAP']
    assert items[0]['symbol'] == 'OKXSWAP.BTC-USDT-SWAP'
    assert items[0]['type'] == 'CRYPTO_UM'


def test_okx_ticker_normalization(monkeypatch):
    exchange = OkxExchange('SPOT')
    monkeypatch.setattr(exchange, 'request_json', lambda *a, **k: OKX_TICKERS)
    data = exchange.fetch_tickers(['BTC-USDT', 'ETH-USDC', 'NOPE'])
    assert set(data) == {'BTC-USDT', 'ETH-USDC'}
    btc = data['BTC-USDT']
    assert btc['lastPrice'] == 100.0
    assert btc['priceChange'] == 5.0
    assert round(btc['priceChangePercent'], 4) == round(5 / 95 * 100, 4)
    assert btc['bidPrice'] == 99.9 and btc['askQty'] == 3.0
    assert btc['closeTime'] == 1760000000000


def test_okx_interval_mapping():
    exchange = OkxExchange('SPOT')
    assert exchange.interval_of(60) == '1m'
    assert exchange.interval_of(3600) == '1H'
    assert exchange.interval_of(86400) == '1D'
    assert exchange.max_klines == 300


def test_okx_klines_paging_params(monkeypatch):
    seen = []

    def fake(path, params=None, **kwargs):
        seen.append((path, dict(params or {})))
        return {'code': '0', 'data': [
            ['1760000000000', '1', '2', '0.5', '1.5', '10',
             '1', '1', '1']]}

    exchange = OkxExchange('SPOT')
    monkeypatch.setattr(exchange, 'request_json', fake)
    rows = exchange.fetch_klines('BTC-USDT', '1m', 50, end_ms=1760000000000)
    assert rows and rows[0][0] == 1760000000000
    path, params = seen[0]
    assert path == '/api/v5/market/candles'
    assert params['bar'] == '1m' and params['limit'] == 50
    assert params['after'] == str(1760000000000 - 1)
    # 单次上限 300 ✓
    exchange.fetch_klines('BTC-USDT', '1m', 5000)
    assert seen[-1][1]['limit'] == 300


def test_okx_stream_names_and_parse():
    exchange = OkxExchange('SPOT')
    names = exchange.stream_names({'BTC-USDT'}, {'BTC-USDT'})
    assert names == {'tickers:BTC-USDT'}
    stream = OkxStream(['wss://x'], on_event=lambda *a: None)
    events = stream.parse(json.dumps({
        'arg': {'channel': 'tickers', 'instId': 'BTC-USDT'},
        'data': OKX_TICKERS['data'][:1]}))
    assert events and events[0][0] == 'ticker'
    assert events[0][1] == 'BTC-USDT'
    assert events[0][2]['lastPrice'] == 100.0
    # 订阅回执 / pong 不能当行情 ✓
    assert stream.parse('{"event":"subscribe","arg":{}}') == []
    assert stream.parse('pong') == []


def test_okx_ticker_helper_handles_missing():
    row = okx_ticker({'last': '1'})
    assert row['lastPrice'] == 1.0
    assert row['priceChange'] is None and row['bidPrice'] is None


# ------------------------------------------------------------ Bybit
def test_bybit_instruments_filter(monkeypatch):
    exchange = BybitExchange('SPOT')
    monkeypatch.setattr(exchange, 'request_json',
                        lambda *a, **k: BYBIT_INSTRUMENTS)
    items = exchange.fetch_instruments()
    assert [item['native'] for item in items] == ['BTCUSDT', 'ETHUSDC']
    assert items[0]['symbol'] == 'BYBIT.BTCUSDT'
    assert items[0]['tick_size'] == 0.1


def test_bybit_linear_only_perpetual(monkeypatch):
    payload = {'retCode': 0, 'result': {'list': [
        {'symbol': 'BTCUSDT', 'baseCoin': 'BTC', 'quoteCoin': 'USDT',
         'status': 'Trading', 'contractType': 'LinearPerpetual',
         'priceFilter': {'tickSize': '0.1'}},
        {'symbol': 'BTCUSDT-25DEC', 'baseCoin': 'BTC', 'quoteCoin': 'USDT',
         'status': 'Trading', 'contractType': 'LinearFutures',
         'priceFilter': {'tickSize': '0.1'}},
    ]}}
    exchange = BybitExchange('UM')
    monkeypatch.setattr(exchange, 'request_json', lambda *a, **k: payload)
    items = exchange.fetch_instruments()
    assert [item['native'] for item in items] == ['BTCUSDT']
    assert items[0]['symbol'] == 'BYBITLIN.BTCUSDT'
    assert items[0]['type'] == 'CRYPTO_UM'


def test_bybit_ticker_percent_is_ratio(monkeypatch):
    exchange = BybitExchange('SPOT')
    monkeypatch.setattr(exchange, 'request_json',
                        lambda *a, **k: BYBIT_TICKERS)
    data = exchange.fetch_tickers(['BTCUSDT'])
    btc = data['BTCUSDT']
    assert btc['lastPrice'] == 100.0
    assert btc['priceChange'] == 5.0
    # Bybit 的 `price24hPcnt` 是小数比例（0.05263 = 5.263%）→ ×100 ✓
    assert round(btc['priceChangePercent'], 3) == 5.263
    assert btc['bidPrice'] == 99.9 and btc['askQty'] == 3.0


def test_bybit_interval_mapping():
    exchange = BybitExchange('SPOT')
    assert exchange.interval_of(60) == '1'
    assert exchange.interval_of(3600) == '60'
    assert exchange.interval_of(86400) == 'D'


def test_bybit_klines_mapping(monkeypatch):
    seen = []

    def fake(path, params=None, **kwargs):
        seen.append((path, dict(params or {})))
        return BYBIT_KLINES

    exchange = BybitExchange('SPOT')
    monkeypatch.setattr(exchange, 'request_json', fake)
    rows = exchange.fetch_klines('BTCUSDT', '1', 2, end_ms=1760000000000)
    assert rows and rows[0][0] == 1760000000000
    path, params = seen[0]
    assert path == '/v5/market/kline'
    assert params['category'] == 'spot' and params['symbol'] == 'BTCUSDT'
    assert params['end'] == 1760000000000 - 1


def test_bybit_stream_parse_tolerates_list_and_dict():
    stream = BybitStream(['wss://x'], on_event=lambda *a: None)
    one = stream.parse(json.dumps({'topic': 'tickers.BTCUSDT',
                                   'data': BYBIT_TICKERS['result']['list'][0]}))
    many = stream.parse(json.dumps({'topic': 'tickers.BTCUSDT',
                                    'data': BYBIT_TICKERS['result']['list']}))
    assert len(one) == 1 and len(many) == 1
    assert one[0][1] == 'BTCUSDT'
    assert one[0][2]['lastPrice'] == 100.0
    assert stream.parse('{"op":"pong"}') == []
    assert stream.parse('{"success":true,"op":"subscribe"}') == []


def test_bybit_ticker_helper_handles_missing():
    row = bybit_ticker({'lastPrice': '2'})
    assert row['lastPrice'] == 2.0
    assert row['priceChangePercent'] is None


# ------------------------------------------------------------ 扩展性
def test_enabled_exchanges_honours_env(monkeypatch):
    from minibt.desk.crypto import enabled_exchanges

    monkeypatch.setenv('MINIBT_DESK_CRYPTO', 'binance,okx,bybit')
    pairs = {(item.name, item.market) for item in
             enabled_exchanges({'SPOT', 'CM'})}
    assert ('binance', 'SPOT') in pairs
    assert ('binance', 'CM') in pairs
    assert ('okx', 'SPOT') in pairs
    assert ('bybit', 'SPOT') in pairs
    # OKX / Bybit 没有币本位 → 不生成 ✓
    assert ('okx', 'CM') not in pairs
    assert ('bybit', 'CM') not in pairs


def test_enabled_exchanges_skips_unknown_names(monkeypatch):
    from minibt.desk.crypto import enabled_exchanges

    monkeypatch.setenv('MINIBT_DESK_CRYPTO', 'binance,nope')
    rows = enabled_exchanges({'SPOT'})
    assert [item.name for item in rows] == ['binance']


def test_exchange_prefixes_registered_in_symbols():
    from minibt.desk import symbols as _symbols

    for prefix in ('OKX', 'OKXSWAP', 'BYBIT', 'BYBITLIN'):
        assert _symbols.owner_of(f'{prefix}.X') == 'crypto'
        assert prefix in _symbols.known_exchanges()
    for key, _label in _symbols.exchanges_for('crypto', 'CRYPTO_SPOT'):
        assert key in _symbols.known_exchanges()


@pytest.mark.parametrize('name,cls', [('okx', OkxExchange),
                                      ('bybit', BybitExchange)])
def test_make_exchange_by_name(name, cls):
    from minibt.desk.crypto import make_exchange

    assert isinstance(make_exchange(name, 'SPOT'), cls)
    assert make_exchange(name, 'CM') is None


# ------------------------------------------------------------ feed 集成
def test_feed_works_with_okx_end_to_end(monkeypatch):
    """OKX 也能直接喂 `CryptoFeed`（合约 / 报价 / K 线 ✓）"""
    from minibt.desk.crypto import CryptoFeed

    exchange = OkxExchange('SPOT')

    def fake(path, params=None, **kwargs):
        if path.endswith('/instruments'):
            return OKX_INSTRUMENTS
        if path.endswith('/tickers'):
            return OKX_TICKERS
        return {'code': '0', 'data': [
            ['1760000000000', '1', '2', '0.5', '1.5', '10',
             '1', '1', '1']]}

    monkeypatch.setattr(exchange, 'request_json', fake)
    exchange.refresh_instruments()          # 合约清单（后台线程平时做 ✓）
    feed = CryptoFeed([exchange], offline=True)
    feed._offline = False
    feed._ws_enabled = False
    try:
        symbols = feed.contracts('CRYPTO_SPOT', 'OKX')
        assert symbols == ['OKX.BTC-USDT', 'OKX.ETH-USDC']
        assert feed.name_of('OKX.BTC-USDT') == 'BTC/USDT'
        feed.set_visible(symbols)
        feed._step()
        rows = {item['symbol']: item for item in feed.quotes(symbols)}
        assert rows['OKX.BTC-USDT']['last'] == 100.0
        assert rows['OKX.BTC-USDT']['bid_price1'] == 99.9
        assert rows['OKX.BTC-USDT']['volume'] == 1234.0
        feed._refresh_frame('OKX.BTC-USDT', 60, 10)
        frame = feed.klines('OKX.BTC-USDT', 60, 10)
        assert frame is not None and len(frame) == 1
    finally:
        feed.close()


def test_feed_pages_with_okx_max_klines():
    """OKX 单次只有 300 根 → `_fetch_paged` 必须按 max_klines 翻页 ✓"""
    from minibt.desk.crypto import CryptoFeed

    exchange = OkxExchange('SPOT')
    exchange.save_instruments(OKX_INSTRUMENTS['data'] and [
        {'symbol': 'OKX.BTC-USDT', 'native': 'BTC-USDT', 'base': 'BTC',
         'quote': 'USDT', 'name': 'BTC/USDT', 'tick_size': 0.1,
         'market': 'SPOT', 'type': 'CRYPTO_SPOT'}])
    calls: list[tuple] = []

    def fake(native, interval, limit, end_ms=0):
        limit = min(int(limit), 300)
        calls.append((native, interval, limit, end_ms))
        end = end_ms or 1_760_000_000_000
        return [[end - (limit - 1 - index) * 60_000, '1', '2', '0.5', '1.5',
                 '1'] for index in range(limit)]

    exchange.fetch_klines = fake
    feed = CryptoFeed([exchange], offline=True)
    feed._offline = False
    feed._ws_enabled = False
    try:
        feed._refresh_frame('OKX.BTC-USDT', 60, 800)
        frame = feed.klines('OKX.BTC-USDT', 60, 800)
        assert frame is not None and len(frame) == 800
        assert [call[2] for call in calls] == [300, 300, 200]
        assert calls[0][3] == 0 and calls[1][3] > 0
    finally:
        feed.close()


def test_feed_books_with_okx_tickers_only():
    """OKX / Bybit 的 ticker 自带买一卖一 → `fetch_books` 走默认（不重复请求）✓"""
    assert OkxExchange('SPOT').fetch_books(['BTC-USDT']) == {}
    assert BybitExchange('SPOT').fetch_books(['BTCUSDT']) == {}
    # 走的是基类默认实现（不发请求 ✓）
    assert 'fetch_books' not in vars(OkxExchange)
    assert 'fetch_books' not in vars(BybitExchange)
