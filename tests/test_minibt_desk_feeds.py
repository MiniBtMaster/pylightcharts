"""行情源非阻塞：TqSdk 首次/断线 get_* 不能卡住主线程 ✓"""
from __future__ import annotations

import time

from minibt.desk.feeds import BaseFeed


class _SlowApi:
    def wait_update(self, deadline=None):
        time.sleep(2.0)
        return True


def test_fast_call_disables_inner_wait_update():
    api = _SlowApi()
    feed = BaseFeed(api)
    original = api.wait_update

    def get_kline_serial(*args, **kwargs):
        api.wait_update(deadline=999)
        return 'frame'

    started = time.monotonic()
    assert feed._fast_call(get_kline_serial, 'X', 60) == 'frame'
    assert time.monotonic() - started < 0.5
    assert api.wait_update == original


def test_fast_call_keeps_exception_for_caller():
    api = _SlowApi()
    feed = BaseFeed(api)

    def timeout_get(*args, **kwargs):
        api.wait_update()
        raise TimeoutError('quote timeout')

    try:
        feed._fast_call(timeout_get)
    except TimeoutError:
        pass
    else:
        raise AssertionError('应把超时交给调用方处理')
    assert api.wait_update != None  # noqa: E711  # restored


def test_futures_feed_skips_unknown_symbol_after_symbols_loaded():
    from minibt.desk.feeds import FuturesFeed

    class Api:
        _data = {'symbols': {'SHFE.ag2612': {'instrument_class': 'FUTURE',
                                             'exchange_id': 'SHFE'}}}

    feed = FuturesFeed(Api(), 'futures')
    assert feed.valid_symbol('SHFE.ag2612') is True
    assert feed.valid_symbol('KQ.m@SHFE.ag') is True
    # 只有 pump 明确报不存在时才拉黑；不能用局部 symbols 白名单误杀缓存合约 ✓
    feed.drop_symbol('SHFE.ag2701')
    assert feed.valid_symbol('SHFE.ag2701') is False
    assert feed.klines('SHFE.ag2701', 60, 10) is None


def test_fast_call_marks_loop_running_for_quote_list():
    from types import SimpleNamespace
    from minibt.desk.feeds import FuturesFeed

    class Loop:
        def is_running(self):
            return False

    class Api:
        _data = {'quotes': {}}
        _loop = Loop()

        def get_quote_list(self, symbols):
            if not self._loop.is_running():
                raise TimeoutError('would block')
            return [SimpleNamespace(
                last_price=100.0, pre_settlement=99.0,
                bid_price1=99.0, bid_volume1=1, ask_price1=101.0,
                ask_volume1=2, upper_limit=110.0, lower_limit=90.0,
                volume=10, open=99.0, highest=101.0, lowest=98.0,
                pre_close=99.0, datetime='2026-10-26T10:00:00Z',
                price_tick=1.0, instrument_name='测试')]

    feed = FuturesFeed(Api(), 'futures')
    feed.use_quote_list = True
    rows = feed.quotes(['SHFE.rb2601'])
    assert rows and rows[0]['last'] == 100.0
    assert Api._loop.is_running() is False  # 恢复 ✓


def test_fast_query_accepts_tqsdk_filter_keyword():
    import inspect
    from minibt.desk.feeds import BaseFeed
    source = inspect.getsource(BaseFeed._fast_query)
    assert "kwargs.get('filter')" in source
    assert 'filter_=None' in source


def test_local_symbols_accepts_tqsdk_entity_mapping():
    """tqsdk `api._data` 是 Entity（Mapping，不是 dict）→ 本地符号必须能读 ✓

    用户 2026-11-24：行情报价「主连 / 大商所」一直 0 行，点刷新也没有。
    根因之一是 `_local_symbols()` 只认 `isinstance(data, dict)`；而 TqApi
    的 `_data` 是 `Entity(MutableMapping)` → 实盘永远读不到已下载的 symbols ✗。
    """
    from collections.abc import Mapping
    from types import SimpleNamespace
    from minibt.desk.feeds import FuturesFeed

    class EntityLike(Mapping):
        def __init__(self, data):
            self._data = data

        def __getitem__(self, key):
            return self._data[key]

        def __iter__(self):
            return iter(self._data)

        def __len__(self):
            return len(self._data)

    symbols = EntityLike({
        'SHFE.ag2612': {'instrument_class': 'FUTURE',
                        'exchange_id': 'SHFE', 'expired': False},
        'KQ.m@DCE.v': {'instrument_class': 'CONT',
                       'exchange_id': 'DCE', 'expired': False},
    })
    api = SimpleNamespace(_data=EntityLike({'symbols': symbols}))
    feed = FuturesFeed(api, 'futures')

    assert feed.contracts_local('FUT', 'SHFE') == ['SHFE.ag2612']
    assert feed.contracts_local('CONT_MAIN', 'DCE') == ['KQ.m@DCE.v']


def test_filter_symbols_ignores_tqsdk_query_result_ids():
    """`_data['symbols']` 里的 `PYSDK_api_...` 查询结果不是合约 ✓

    用户 2026-11-25：行情泵报
    `variable instrument_id: [PYSDK_api_...] contains non-existent instrument`，
    首页 / 自选只显示缓存。根因是异步 `_get_symbol_list` 的 query_id 也被
    当成合约返回，desk 对它 `get_quote()` 触发 GraphQL 报错。
    """
    from minibt.desk.feeds import _filter_symbols

    symbols = {
        'SHFE.ag2612': {
            'instrument_id': 'SHFE.ag2612',
            'instrument_class': 'FUTURE',
            'exchange_id': 'SHFE',
            'expired': False,
        },
        # 异步 query_quotes/query_cont_quotes 的结果条目
        'PYSDK_api_53318cd5308fef055095638be05e92fe': {
            'query': 'query {...}',
            'result': {'multi_symbol_info': []},
        },
    }
    assert _filter_symbols(symbols, 'FUT', 'SHFE') == ['SHFE.ag2612']


def test_cached_rows_drop_query_id_symbols():
    """旧缓存里残留的 `PYSDK_api_...` 也不能当成合约行传给订阅 ✓"""
    from minibt.desk.app import Desk

    desk = object.__new__(Desk)
    desk.filter = {'exchange': 'SHFE'}
    rows = [
        {'symbol': 'SHFE.ad2612', 'name': '铸造铝合金2612'},
        {'symbol': 'PYSDK_api_53318cd5308fef055095638be05e92fe'},
    ]
    assert Desk._valid_rows(desk, rows) == [rows[0]]


def test_fill_names_does_not_query_query_ids():
    """旧名称队列里的 `PYSDK_api_...` 不能传给 query_symbol_info ✓"""
    from minibt.desk.feeds import FuturesFeed

    class Frame:
        def to_dict(self, _kind):
            return [{'instrument_id': 'SHFE.ad2612', 'instrument_name': '铝合金'}]

    class Api:
        _data = {'symbols': {}}

        def __init__(self):
            self.called = []

        def query_symbol_info(self, symbols):
            self.called.append(list(symbols))
            return Frame()

    api = Api()
    feed = FuturesFeed(api, 'futures')
    feed.fill_names(['SHFE.ad2612', 'PYSDK_api_53318cd5308fef055095638be05e92fe'])
    assert api.called == [['SHFE.ad2612']]


# ------------------------------------------- 并发 / 自愈（用户 2026-11-26）
def test_fast_call_is_thread_safe():
    """两个线程同时 `_fast_call` → `api.wait_update` 必须恢复原样 ✓

    用户 2026-11-26：「切周期有一定概率切不过去」。真原因之一：
    pump 节拍线程 + 命令线程（换周期）**同时**进 `_fast_call()`，
    后进的那个把别人刚换上的 `_no_wait` 当“原函数”存下来，出去时再恢复回去
    → `api.wait_update` 永久变成 `_no_wait` → 天勤不再等数据，
    新周期永远只有占位表（切周期时好时坏 ✗）。
    """
    import threading as _threading

    class _Api:
        def wait_update(self, deadline=None):
            return True

    api = _Api()
    feed = BaseFeed(api)
    original = api.wait_update
    errors = []

    def worker():
        for _ in range(200):
            try:
                feed._fast_call(lambda: api.wait_update(deadline=1))
            except Exception as error:                           # noqa: BLE001
                errors.append(error)

    threads = [_threading.Thread(target=worker) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert not errors
    assert api.wait_update == original               # 原实现回来了 ✓


def test_fast_call_heals_leaked_wait_update():
    """旧版本留下的 `api.wait_update = 普通函数` → 自动恢复真实现（不用重启）✓"""

    class _Api:
        def wait_update(self, deadline=None):
            return True

    api = _Api()
    feed = BaseFeed(api)
    api.wait_update = lambda *a, **k: False          # 被线程竞争污染了
    assert getattr(api.wait_update, '__self__', None) is None
    feed._fast_call(lambda: api.wait_update())
    assert getattr(api.wait_update, '__self__', None) is api   # 自愈 ✓
