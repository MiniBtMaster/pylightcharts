"""首页 / 交易账户页接入 CTP、XTP 账户 ✓"""
from __future__ import annotations

from types import SimpleNamespace

from minibt.desk.app import Desk
from minibt.desk.trading import Trading


class FakeTrader:
    connected = True
    label = 'XTP 账户（中泰）'
    simulated = True

    def get_account(self, **_kwargs):
        return SimpleNamespace(
            balance=100.0, available=80.0, margin=20.0,
            market_value=20.0, float_profit=1.0, position_profit=1.0,
            close_profit=0.0, commission=0.0, risk_ratio=0.2,
            currency='CNY')

    def get_position_list(self, **_kwargs):
        return [SimpleNamespace(
            symbol='SSE.600000', pos_long=100, pos_short=0,
            pos_long_today=100, pos_short_today=0,
            pos_long_his=0, pos_short_his=0,
            open_price_long=10.0, open_price_short=0.0)]

    def get_order(self, *_args, **_kwargs):
        return []

    def get_order_list(self, **_kwargs):
        return []

    def get_trade(self, *_args, **_kwargs):
        return []


def _desk(xtp=True, ctp=True):
    desk = Desk(offline=True, log_to_stdout=False, browser=True)
    if xtp:
        desk.stock_trader = FakeTrader()
    if ctp:
        desk.ctp = SimpleNamespace(trader=FakeTrader())
    return desk


def test_catalog_lists_ctp_and_xtp():
    desk = _desk()
    items = {item['key']: item for item in desk.account_catalog()}
    assert items['xtp']['available'] is True
    assert items['ctp']['available'] is True
    assert items['xtp']['kind'] == 'stocks'
    assert items['ctp']['kind'] == 'futures'


def test_xtp_account_payload_uses_xtp_trader():
    desk = _desk(ctp=False)
    desk._account_kind = 'xtp'
    payload = desk.account_payload(symbol='SSE.600000', key='xtp')
    assert payload['kind'] == 'stock'
    assert payload['label'] == 'XTP 交易'
    assert payload['values']['balance'] == 100.0
    assert payload['tables']['positions']['rows'][0][0] == 'SSE.600000'


def test_trading_uses_page_account_trader():
    desk = _desk()
    desk._account_keys['chart:SSE.600000'] = 'xtp'
    desk._account_keys['chart:SHFE.ag2612'] = 'ctp'
    trader = Trading(desk)
    assert trader.api('SSE.600000') is desk.stock_trader
    assert trader.api('SHFE.ag2612') is desk.ctp.trader
    assert trader.account_kind_issue('SSE.600000') == ''
    assert trader.account_kind_issue('SHFE.ag2612') == ''


def test_xtp_connection_settings_are_persisted(tmp_path, monkeypatch):
    """交易前置/账号/密码之外，AppID / 认证 Key / 目录 / 映射也要记住 ✓"""
    from minibt.desk import user_prefs

    monkeypatch.setattr(user_prefs, 'PREFS_FILE',
                        str(tmp_path / 'prefs.json'))
    user_prefs.save_login('xtp', {
        'trade_front': 'tcp://122.112.139.0:6104',
        'user_id': 'u1', 'password': 'p1', 'remember': True,
        'app_id': 'app-1', 'auth_code': 'k' * 32,
        'flow_dir': 'C:/flow', 'exchange_map': 'SSE:SH,SZSE:SZ'})
    saved = user_prefs.login()['xtp']
    assert saved['trade_front'].endswith(':6104')
    assert saved['user_id'] == 'u1'
    assert saved['app_id'] == 'app-1'
    assert saved['auth_code'] == 'k' * 32
    assert saved['flow_dir'] == 'C:/flow'
    assert saved['exchange_map'] == 'SSE:SH,SZSE:SZ'
    assert saved['password'] == 'p1'


def test_futu_quote_only_marks_account_not_logged():
    """富途只连行情、没登录交易 → 首页/下拉框都要提示 ✓"""
    desk = _desk(xtp=False, ctp=False)
    api = SimpleNamespace(_trd=None, _trade_enabled=False)

    class Stocks:
        kind = 'stocks'
        api = None

        def available(self):
            return True

    feed = Stocks()
    feed.api = api
    desk.stocks = feed
    labels = [item['label'] for item in desk.account_catalog()]
    assert '富途模拟（账户未登录）' in labels
    markets = desk.market_map()
    assert markets['stocks'] is True
    assert markets['stocks_trade'] is False
    # 登录交易后提示消失 ✓
    api._trade_enabled = True
    labels = [item['label'] for item in desk.account_catalog()]
    assert '富途模拟' in labels
    assert desk.market_map()['stocks_trade'] is True
