"""交易风控：单笔上限 / 价格笼子 / 频率 / 连续拒单熔断 / 日亏熔断 ✓"""
from __future__ import annotations

import time
from types import SimpleNamespace

from minibt.desk import user_prefs as prefs
from minibt.desk.risk import RiskManager


def _settings(monkeypatch, **values):
    base = {'risk_enabled': True}
    base.update(values)
    monkeypatch.setattr(prefs, 'settings', lambda: dict(base))
    return base


def test_defaults_are_off(monkeypatch):
    monkeypatch.setattr(prefs, 'settings', dict)
    risk = RiskManager(None)
    assert risk.check('SHFE.rb2610', 'buy', 'open', 999, 3000) == ''
    status = risk.status()
    assert status['halted'] is False and status['orders_1m'] == 0


def test_max_volume(monkeypatch):
    _settings(monkeypatch, risk_max_order_volume=2)
    risk = RiskManager(None)
    assert risk.check('X', 'buy', 'open', 2, 10) == ''
    assert '超过风控上限' in risk.check('X', 'buy', 'open', 3, 10)


def test_price_band(monkeypatch):
    _settings(monkeypatch, risk_price_band_pct=1.0)
    risk = RiskManager(None)
    assert risk.check('X', 'buy', 'open', 1, 100, last_price=100) == ''
    assert '偏离最新价' in risk.check('X', 'buy', 'open', 1, 103,
                                      last_price=100)
    # 没最新价 → 跳过该规则 ✓
    assert risk.check('X', 'buy', 'open', 1, 103) == ''


def test_rate_limit(monkeypatch):
    _settings(monkeypatch, risk_max_orders_per_min=1)
    risk = RiskManager(None)
    assert risk.check('X', 'buy', 'open', 1, 10) == ''
    risk.record_order()
    assert '1 分钟' in risk.check('X', 'buy', 'open', 1, 10)
    # 把时间拨到窗口外 → 恢复 ✓
    risk._orders.clear()
    risk._orders.append(time.monotonic() - 120)
    assert risk.check('X', 'buy', 'open', 1, 10) == ''


def test_consecutive_rejects_halt_until_reset(monkeypatch):
    _settings(monkeypatch, risk_max_rejects=2)
    risk = RiskManager(None)
    risk.record_reject('保证金不足')
    assert risk.status()['halted'] is False
    risk.record_reject('保证金不足')
    status = risk.status()
    assert status['halted'] is True and '连续拒单' in status['reason']
    reason = risk.check('X', 'buy', 'open', 1, 10)
    assert '熔断' in reason
    risk.reset('测试')
    assert risk.status()['halted'] is False
    assert risk.check('X', 'buy', 'open', 1, 10) == ''


def test_daily_loss(monkeypatch):
    _settings(monkeypatch, risk_max_daily_loss=500)
    risk = RiskManager(None)
    account = SimpleNamespace(position_profit=-400, close_profit=-200)
    reason = risk.check('X', 'buy', 'open', 1, 10, account=account)
    assert '当日亏损' in reason
    assert risk.status()['halted'] is True


def test_disabled_skips_everything(monkeypatch):
    _settings(monkeypatch, risk_enabled=False, risk_max_order_volume=1,
              risk_max_rejects=1)
    risk = RiskManager(None)
    assert risk.check('X', 'buy', 'open', 99, 10) == ''
    risk.record_reject('x')
    assert risk.status()['halted'] is False


# ------------------------------------------------------------ desk 接线
class _Md:
    connected = True
    error = ''
    reconnects = 0

    def subscribe(self, codes):
        ...

    def query_instruments(self):
        return []

    def close(self):
        ...


class _Trader:
    connected = True
    simulated = True
    label = 'CTP 期货账户'

    def __init__(self):
        self.placed = []
        self.orders = {'O1': {'status': 'REJECTED', 'last_msg': '保证金不足'}}
        self.position = SimpleNamespace(
            pos_long=2, pos_short=0, volume_long=2, volume_short=0,
            pos_long_today=0, pos_short_today=0, pos_long_his=2,
            pos_short_his=0)

    def insert_order(self, symbol, direction, offset, volume,
                     limit_price=None, **kwargs):
        self.placed.append((symbol, direction, offset, volume, limit_price))
        return SimpleNamespace(order_id='O1', instrument_id=symbol,
                               status='ALIVE', last_msg='',
                               volume_orign=volume, trade_price=limit_price)

    def get_order(self, order_id='', **kwargs):
        if not order_id:
            return [SimpleNamespace(order_id='O1', status='REJECTED',
                                    last_msg='保证金不足',
                                    instrument_id='SHFE.rb2610',
                                    volume_orign=1, trade_price=None)]
        raw = self.orders.get(order_id) or {}
        return SimpleNamespace(order_id=order_id,
                               status=raw.get('status', 'ALIVE'),
                               last_msg=raw.get('last_msg', ''),
                               instrument_id='SHFE.rb2610',
                               volume_orign=1, trade_price=None)

    def get_position(self, symbol='', **kwargs):
        return self.position

    def get_account(self):
        return SimpleNamespace(position_profit=0, close_profit=0,
                               balance=100000, available=100000)

    def cancel_order(self, order_id, **kwargs):
        return '已撤'

    def close(self):
        ...


def _desk(monkeypatch, **settings):
    from minibt.desk.app import Desk
    from minibt.desk.ctp import CtpFeed

    _settings(monkeypatch, **settings)
    desk = Desk(offline=True, log_to_stdout=False)
    desk.offline = False
    desk.no_service = False
    feed = CtpFeed(_Md())
    feed.save_instruments([
        {'InstrumentID': 'rb2610', 'ExchangeID': 'SHFE',
         'InstrumentName': '螺纹钢2610', 'ProductClass': '1',
         'PriceTick': '1.0', 'IsTrading': 1}])
    feed.trader = _Trader()
    feed.trade_enabled = True
    feed.api = feed.trader
    desk.ctp = feed
    desk.feeds = [feed]
    desk.filter.update({'type': 'FUT', 'exchange': 'SHFE'})
    desk._last_rows['SHFE.rb2610'] = {'symbol': 'SHFE.rb2610', 'last': 3000.0}
    return desk, feed


def test_insert_is_blocked_by_risk(monkeypatch):
    desk, feed = _desk(monkeypatch, risk_max_order_volume=1)
    trading = desk.trading_view()
    text = trading.insert('SHFE.rb2610', 'buy', 'open', 5, 3000)
    assert '超过风控上限' in text
    assert feed.trader.placed == []
    # 合规手数照常下单，并记入频率窗口 ✓
    text = trading.insert('SHFE.rb2610', 'buy', 'open', 1, 3000)
    assert '买开' in text and len(feed.trader.placed) == 1
    assert desk.risk_manager().status()['orders_1m'] == 1
    desk.close()


def test_rejects_halt_and_reset(monkeypatch):
    desk, _feed = _desk(monkeypatch, risk_max_rejects=1)
    trading = desk.trading_view()
    trading.watch_order(SimpleNamespace(order_id='O1',
                                        instrument_id='SHFE.rb2610'))
    trading.poll_orders()                       # fake 返回 REJECTED ✓
    assert desk.risk_manager().status()['halted'] is True
    text = trading.insert('SHFE.rb2610', 'buy', 'open', 1, 3000)
    assert '熔断' in text
    desk._on_risk_reset({})
    text = trading.insert('SHFE.rb2610', 'buy', 'open', 1, 3000)
    assert '买开' in text
    desk.close()


def test_daily_loss_blocks_new_orders(monkeypatch):
    desk, feed = _desk(monkeypatch, risk_max_daily_loss=500)
    feed.trader.get_account = lambda: SimpleNamespace(
        position_profit=-600, close_profit=0)
    text = desk.trading_view().insert('SHFE.rb2610', 'buy', 'open', 1, 3000)
    assert '当日亏损' in text
    assert desk.risk_manager().status()['halted'] is True
    desk.close()
