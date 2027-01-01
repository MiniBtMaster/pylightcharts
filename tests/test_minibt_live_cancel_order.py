"""实盘 `insert_order` 的委托保存 + `cancel_order` / `cancel_orders` ✓

用户 2026-11-24：`insert_order()` 只下不撤；实盘 `KLine._broker is None`，
不能像回测那样把委托存进 Broker。这里验证：

* 下单返回的天勤 Order **存到 KLine**（`KLine.orders` 可查）；
* `Strategy.cancel_order(order)` / `cancel_orders()` 会调用
  `TqApi.cancel_order()`，并从 KLine 列表里移除；
* `KLine.cancel_order()` / `KLine.cancel_orders()` 只是便捷转发。
"""
from __future__ import annotations

from types import SimpleNamespace

from minibt.indicators.core import KLine
from minibt.strategy.base import StrategyBase


class FakeOrder:
    def __init__(self, order_id: str, status: str = 'ALIVE'):
        self.order_id = order_id
        self.status = status


class FakeApi:
    def __init__(self, fail_ids=()):
        self.inserted = []
        self.cancelled = []
        self.cancel_accounts = []
        self.fail_ids = set(fail_ids)

    def insert_order(self, symbol, direction, offset, volume, limit_price,
                     advanced, order_id, account):
        order = FakeOrder(order_id or f'auto{len(self.inserted)}')
        self.inserted.append((symbol, direction, offset, volume, order,
                              account))
        return order

    def cancel_order(self, order, account=None):
        self.cancel_accounts.append(account)
        order_id = str(getattr(order, 'order_id', order))
        if order_id in self.fail_ids:
            raise RuntimeError(f'cancel failed: {order_id}')
        self.cancelled.append(order_id)


def _kline() -> KLine:
    class StubKLine(KLine):
        symbol = 'DCE.pp2609'

    kline = object.__new__(StubKLine)
    kline._is_live_trading = True
    kline._live_orders = []
    kline._broker = None
    return kline


def _strategy(*klines: KLine, api=None):
    class StubStrategy(StrategyBase):
        pass

    strategy = object.__new__(StubStrategy)
    strategy._is_live_trading = True
    strategy._account = None
    strategy._api = api or FakeApi()
    strategy._btklinedataset = SimpleNamespace(
        values=lambda: list(klines),
        default_kline=klines[0] if klines else None,
    )
    return strategy


def test_insert_order_saves_tq_order_on_kline():
    """`insert_order()` 返回的 Order 必须落进 KLine（实盘没有 Broker）✓"""
    kline = _kline()
    strategy = _strategy(kline)
    order = StrategyBase.insert_order(
        strategy, kline=kline, direction='SELL', offset='OPEN', volume=2,
        limit_price=8000.0, order_id='o-1')

    assert order is strategy.api.inserted[-1][-2]
    assert kline.orders == [order]
    # 同一笔重复登记不会出现两条 ✓
    kline._register_live_order(order)
    assert kline.orders == [order]


def test_kline_insert_order_registers_even_if_strategy_does_not():
    """KLine.insert_order 也兜底登记（防止老策略 / 自定义策略漏存）✓"""
    order = FakeOrder('k-1')

    class FakeStrategy:
        def insert_order(self, *args, **kwargs):
            return order

    class StubKLine(KLine):
        _strategy_instances = [object()]

        @property
        def strategy_instance(self):
            return FakeStrategy()

    kline = object.__new__(StubKLine)
    kline._live_orders = []
    got = KLine.insert_order(kline, direction='BUY', offset='OPEN', volume=1)
    assert got is order
    assert kline._live_orders == [order]


def test_single_account_api_uses_real_account_instance():
    """单账户 TqApi：insert_order / cancel_order 必须用真实账户实例 ✓

    `TqApi(TqAccount(...), auth=...)` 内部 `_account` 是 TqMultiAccount，
    但 `_account_list` 只有 TqAccount 一项 → 所有下单 / 撤单都用它；
    `TqApi(auth=...)`（TqSim 本地模拟）同理用那一项，而不是资金数据对象。
    """
    account = object()
    kline = _kline()
    api = FakeApi()
    api._account = SimpleNamespace(_account_list=[account])
    strategy = _strategy(kline, api=api)

    order = StrategyBase.insert_order(
        strategy, kline=kline, direction='BUY', offset='OPEN', volume=1,
        order_id='acct-1')
    assert api.inserted[-1][-1] is account        # 传给 TqApi 的是账户实例 ✓
    assert StrategyBase.cancel_order(strategy, order) is True
    assert api.cancel_accounts[-1] is account


def test_multi_account_uses_bound_strategy_account():
    """多账户：用 addstrategy(account=...) 绑定的那个；没绑定不瞎猜 ✓"""
    first, second = object(), object()
    api = FakeApi()
    api._account = SimpleNamespace(_account_list=[first, second])
    kline = _kline()
    strategy = _strategy(kline, api=api)
    assert StrategyBase._live_trade_account(strategy) is None

    strategy._live_account = second
    assert StrategyBase._live_trade_account(strategy) is second
    StrategyBase.insert_order(strategy, kline=kline, direction='BUY',
                              offset='OPEN', volume=1, order_id='acct-2')
    assert api.inserted[-1][-1] is second


def test_orders_hides_finished_orders():
    kline = _kline()
    active = FakeOrder('alive', 'ALIVE')
    done = FakeOrder('done', 'FINISHED')
    kline._register_live_order(active)
    kline._register_live_order(done)
    assert kline.orders == [active]


def test_strategy_cancel_order_by_object_and_order_id():
    kline = _kline()
    strategy = _strategy(kline)
    first = FakeOrder('o-1')
    second = FakeOrder('o-2')
    kline._register_live_order(first)
    kline._register_live_order(second)

    assert StrategyBase.cancel_order(strategy, first, kline=kline) is True
    assert strategy.api.cancelled == ['o-1']
    assert kline.orders == [second]

    # 也认 order_id：会先在 KLine 里找到对应 Order 再撤 ✓
    assert StrategyBase.cancel_order(strategy, 'o-2') is True
    assert strategy.api.cancelled == ['o-1', 'o-2']
    assert kline.orders == []


def test_cancel_orders_all_klines_continues_after_error():
    first_kline = _kline()
    second_kline = _kline()
    api = FakeApi(fail_ids={'bad'})
    strategy = _strategy(first_kline, second_kline, api=api)
    first_kline._register_live_order(FakeOrder('ok-1'))
    first_kline._register_live_order(FakeOrder('bad'))
    second_kline._register_live_order(FakeOrder('ok-2'))
    second_kline._register_live_order(FakeOrder('done', 'FINISHED'))

    assert StrategyBase.cancel_orders(strategy) == 2
    assert set(api.cancelled) == {'ok-1', 'ok-2'}
    # 失败的那笔保留下来，方便下一拍重试 ✓
    assert [item.order_id for item in first_kline.orders] == ['bad']
    assert second_kline.orders == []

    # 只撤指定 KLine 时不会碰别的图 ✓
    first_kline._live_orders = [FakeOrder('only')]
    second_kline._live_orders = [FakeOrder('other')]
    api.fail_ids.clear()
    assert StrategyBase.cancel_orders(strategy, first_kline) == 1
    assert api.cancelled[-1] == 'only'
    assert [item.order_id for item in second_kline.orders] == ['other']


def test_kline_cancel_methods_delegate_to_strategy():
    calls = []

    class FakeStrategy:
        def cancel_order(self, order, kline=None):
            calls.append(('one', order, kline))
            return True

        def cancel_orders(self, kline=None):
            calls.append(('all', kline))
            return 3

    kline = SimpleNamespace(_strategy_instances=[object()],
                            strategy_instance=FakeStrategy())

    assert KLine.cancel_order(kline, 'o-1') is True
    assert KLine.cancel_orders(kline) == 3
    assert calls[0] == ('one', 'o-1', kline)
    assert calls[1] == ('all', kline)


def test_live_orders_initialized_empty_and_per_kline():
    """未下单时 `_live_orders` 必须是空列表；且不能按 symbol 共享 ✓"""
    import inspect

    source = inspect.getsource(KLine.__init__)
    assert 'self._live_orders = []' in source
    # 订单存储按 KLine 隔离，不能变成 TqObjs 里的 symbol 级共享列表
    assert '_tqobjs' not in inspect.getsource(KLine._register_live_order)


def test_orders_returns_empty_list_before_first_order():
    kline = _kline()
    assert kline._live_orders == []
    assert kline.orders == []
