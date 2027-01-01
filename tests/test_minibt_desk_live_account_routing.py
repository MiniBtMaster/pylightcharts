"""验证 desk 实盘策略的账户路由（快期模拟 vs 实盘 TqAccount）✓

覆盖两条运行路径：

1. **实时图表里的策略**（`StrategyRunner`）：`_strategy_live_context()` 按
   `account_key_for(页/格)` 取实例 → `KLine(account=)` → `TqObjs(account=)`；
   切账户时 `_refresh_account()` 重建 `Position` / `TargetPosTask`；
2. **独立策略实盘**（`live_runner` 子进程）：构造 `[TqKq, TqAccount]`，
   按 `--account-index` 选 `selected = accounts[...]` → `addstrategy(account=selected)`。

所有下单函数最终都落到**当前选中的账户实例**：
`buy/sell/set_target_size` → `TargetPosTask(account=)`;
`insert_order/cancel_order` → `TqApi.insert_order/cancel_order(account=)` ✓
"""
from __future__ import annotations

import pathlib
import sys
from types import SimpleNamespace

import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from minibt.desk import strategy_runner as runner_module  # noqa: E402


class FakeAccount:
    def __init__(self, name: str, real: bool = False):
        self.name = name
        self.broker_id = 'H宏源期货' if real else ''
        self.account_id = '123456' if real else ''
        self.available = 1_000_000.0


class FakePosition:
    def __init__(self):
        self.pos = 0
        self.margin = 0.0
        self.float_profit = 0.0


class FakeTarget:
    def __init__(self, owner):
        self.owner = owner
        self.account = owner.account

    def set_target_volume(self, target):
        self.owner.Position.pos = int(target)


class FakeTqObjs:
    registry = {}

    def __init__(self, symbol, account=None):
        self.symbol = symbol
        self.account = account
        self.Quote = SimpleNamespace(last_price=100.0, price_tick=1.0,
                                     volume_multiple=10.0, margin=1000.0,
                                     margin_rate=0.08)
        self.Position = FakePosition()
        self.TargetPosTask = FakeTarget(self)
        FakeTqObjs.registry[symbol] = self

    def __post_init__(self):
        # `_refresh_account()` 换账户后会重建 Position / TargetPosTask ✓
        self.Position = FakePosition()
        self.TargetPosTask = FakeTarget(self)


class FakeOrder:
    def __init__(self, order_id: str):
        self.order_id = order_id
        self.status = 'ALIVE'


class FakeApi:
    def __init__(self, accounts):
        self._account = SimpleNamespace(_account_list=list(accounts))
        self.inserted = []
        self.cancelled = []

    def get_account(self, account=None):
        return SimpleNamespace(balance=100000.0, available=90000.0,
                               float_profit=0.0, close_profit=0.0,
                               margin=0.0, risk_ratio=0.0)

    def wait_update(self, timeout=1):
        return True

    def insert_order(self, symbol, direction, offset, volume, limit_price,
                     advanced, order_id, account):
        order = FakeOrder(order_id or f'o{len(self.inserted)}')
        self.inserted.append((symbol, direction, volume, account, order))
        return order

    def cancel_order(self, order, account=None):
        self.cancelled.append((order, account))


def _frame(symbol='DCE.v2601', rows=300):
    rng = np.random.default_rng(7)
    close = 100 + np.cumsum(rng.normal(0, 1, rows))
    return pd.DataFrame({
        'datetime': pd.date_range('2024-01-01', periods=rows, freq='1min'),
        'open': close, 'high': close + 1, 'low': close - 1,
        'close': close, 'volume': 1000.0,
        'symbol': symbol, 'duration': 60,
        'price_tick': 1.0, 'volume_multiple': 10.0,
    })


def _strategy_cls():
    from minibt import Strategy

    class LiveOrders(Strategy):
        def __init__(self):
            self.data = self.get_kline('DCE.v2601')

        def next(self):
            pass

    return LiveOrders


def test_desk_live_context_picks_kq_or_real_by_page_key():
    """实时图表用哪一页/哪一格的 account key，就取哪个实例 ✓"""
    from minibt.desk.app import Desk

    sim = FakeAccount('TqKq', real=False)
    real = FakeAccount('TqAccount', real=True)
    api = FakeApi([sim, real])
    feed = SimpleNamespace(available=lambda: True, api=api,
                           kind='futures', klines=lambda *a, **k: None)

    desk = Desk(offline=True)
    desk.trading = True
    desk.futures = feed
    desk.feeds = [feed]
    desk._strategy_account_key = 'kq'
    desk.account_view = lambda: SimpleNamespace(
        instance_for=lambda key: {'kq': sim, 'real': real}.get(key),
        current=lambda: sim)

    live, got_api, account = desk._strategy_live_context(
        object(), 'DCE.v2601')
    assert live is True and got_api is api and account is sim

    desk._strategy_account_key = 'real'
    _, _, account = desk._strategy_live_context(object(), 'DCE.v2601')
    assert account is real


def test_runner_switches_tqobjs_and_all_order_functions_to_current_account(
        tmp_path, monkeypatch):
    """切账户后：TargetPosTask / insert_order / cancel_order 都用新账户 ✓"""
    from minibt.desk import user_prefs
    from minibt.indicators import core as core_module
    from minibt.utils import Base

    monkeypatch.setattr(user_prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    monkeypatch.setattr(core_module, 'TqObjs', FakeTqObjs)
    monkeypatch.setattr(Base, '_is_live_trading', True, raising=False)
    monkeypatch.setattr(Base, '_tqobjs', {}, raising=False)
    FakeTqObjs.registry.clear()

    sim = FakeAccount('TqKq', real=False)
    real = FakeAccount('TqAccount', real=True)
    api = FakeApi([sim, real])
    state = {'account': sim}

    def provider():
        return state['account']

    frame = _frame()
    runner = runner_module.StrategyRunner(
        _strategy_cls(), symbol='DCE.v2601', cycle=60,
        live=True, api=api, account=sim, account_provider=provider,
        fetch_frame=lambda symbol, duration_seconds=None:
            ('DCE.v2601', frame))
    runner.prepare([frame], seed_kline=True)
    # 初始：模拟账户 ✓
    tqobj = FakeTqObjs.registry['DCE.v2601']
    assert tqobj.account is sim
    assert tqobj.TargetPosTask.account is sim

    # 用户切到实盘 → advance 的 _refresh_account 要重建 TqObjs ✓
    state['account'] = real
    runner.advance([frame])
    tqobj = FakeTqObjs.registry['DCE.v2601']
    assert runner.strategy._live_account is real
    assert tqobj.account is real
    assert tqobj.TargetPosTask.account is real

    strategy = runner.strategy
    data = strategy.data
    # buy / sell / set_target_size → TargetPosTask（账户 = real）✓
    data.buy(1)
    assert tqobj.TargetPosTask.account is real
    data.sell(1)
    assert tqobj.TargetPosTask.account is real
    data.set_target_size(-1)
    assert tqobj.TargetPosTask.account is real
    # insert_order / cancel_order → TqApi 显式带 account=real ✓
    order = data.insert_order(direction='BUY', offset='OPEN', volume=1,
                              order_id='acct-check')
    assert api.inserted[-1][3] is real
    assert data.cancel_order(order) is True
    assert api.cancelled[-1][1] is real


def test_subprocess_live_runner_selects_bound_account():
    """子进程实盘按 index 选 [TqKq, TqAccount] 并 addstrategy(account=) ✓"""
    src = (ROOT / 'minibt/desk/live_runner.py').read_text(encoding='utf-8')
    assert 'accounts = [TqKq()]' in src
    assert 'accounts.append(TqAccount(broker, account_id, trade_password))' in src
    assert 'selected = accounts[account_index]' in src
    assert 'bt.addstrategy(file, account=selected)' in src


def test_subprocess_live_runner_main_selects_real_account(monkeypatch,
                                                          tmp_path):
    """实际跑 `live_runner.main()`：--real 时 selected = TqAccount ✓"""
    import tqsdk

    from minibt import Strategy
    from minibt.desk import live_runner

    calls = {}

    class FakeAuth:
        def __init__(self, user, password):
            self.user = user
            self.password = password

    class FakeKq:
        pass

    class FakeReal:
        def __init__(self, broker, account, password):
            self.broker = broker
            self.account = account
            self.password = password

    class FakeMulti:
        def __init__(self, accounts):
            self.accounts = list(accounts)

    class FakeApi:
        def __init__(self, target, auth=None):
            self.target = target
            self.auth = auth

    class FakeBt:
        def __init__(self, live=False):
            self.live = live
            self.strategies = []
            self.selected = None
            self.ran = False

        def addTqapi(self, api=None):
            self.api = api
            return self

        def addstrategy(self, file, account=None):
            class Dummy(Strategy):
                def next(self):
                    pass

            self.strategies = [Dummy]
            self.selected = account
            self.file = file
            return self

        def run(self, isplot=False):
            self.ran = True
            calls['bt'] = self

        def close(self):
            pass

    for name, value in (
            ('TqAuth', FakeAuth), ('TqApi', FakeApi),
            ('TqAccount', FakeReal), ('TqKq', FakeKq),
            ('TqMultiAccount', FakeMulti)):
        monkeypatch.setattr(tqsdk, name, value, raising=False)
    import minibt.bt as bt_module
    monkeypatch.setattr(bt_module, 'Bt', FakeBt)
    monkeypatch.setenv('MINIBT_TQ_BROKER', 'H宏源期货')
    monkeypatch.setenv('MINIBT_TQ_ACCOUNT', '123456')
    monkeypatch.setenv('MINIBT_TQ_TRADE_PASSWORD', 'pwd')

    strategy_file = tmp_path / 'demo.py'
    strategy_file.write_text('# demo\n', encoding='utf-8')
    code = live_runner.main([
        '--file', str(strategy_file), '--real', '--account-index', '1',
        '--user', 'u', '--password', 'p',
    ])
    assert code == 0
    bt = calls['bt']
    assert bt.live is True and bt.ran is True
    # 子进程固定 [TqKq, TqAccount]；index=1 → 实盘并显式绑定给 addstrategy ✓
    assert isinstance(bt.api.target, FakeMulti)
    assert isinstance(bt.api.target.accounts[0], FakeKq)
    assert isinstance(bt.api.target.accounts[1], FakeReal)
    assert bt.selected is bt.api.target.accounts[1]
