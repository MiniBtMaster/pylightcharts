"""XTP（openctp CTPAPI 兼容）：预设 / 动态库助手 / 交易路由（不联网）✓"""
from __future__ import annotations

import zipfile
from typing import ClassVar

import pytest

from minibt.desk.ctp import profiles, xtp


# ------------------------------------------------------------ 预设
def test_xtp_profile_defaults():
    entry = profiles.profile('xtp')
    assert entry['key'] == 'xtp'
    assert entry['md_front'] == 'tcp://122.112.252.150:3002'
    assert entry['trade_front'] == 'tcp://122.112.139.0:6104'
    assert entry['broker_required'] is False
    assert entry['simulated'] is True
    # 未知 / 空 → 标准 CTP ✓
    assert profiles.profile('')['key'] == 'ctp'
    assert profiles.profile('nope')['key'] == 'ctp'
    assert profiles.requires_broker('ctp') is True
    assert profiles.requires_broker('xtp') is False


def test_apply_defaults_does_not_override_user_input():
    data = profiles.apply_defaults({'profile': 'xtp'})
    assert data['front'].startswith('tcp://122.112.252')
    assert data['trade_front'].startswith('tcp://122.112')
    given = profiles.apply_defaults({'profile': 'xtp',
                                    'front': 'tcp://my:1',
                                    'trade_front': 'tcp://my:2'})
    assert given['front'] == 'tcp://my:1'
    assert given['trade_front'] == 'tcp://my:2'


# ------------------------------------------------------------ 动态库助手
@pytest.fixture()
def fake_package(tmp_path, monkeypatch):
    folder = tmp_path / 'openctp_ctp'
    folder.mkdir()
    for name in xtp.dll_names():
        (folder / name).write_bytes(b'original-ctp-dll')
    monkeypatch.setattr(xtp, 'package_dir', lambda: folder)
    monkeypatch.setattr(xtp, 'installed_version', lambda: '6.7.2.8')
    return folder


def _make_zip(path, *, with_both=True, version='6.7.2'):
    names = list(xtp.dll_names())
    if not with_both:
        names = names[:1]
    with zipfile.ZipFile(path, 'w') as archive:
        for name in names:
            archive.writestr(f'xtp_{version}/{name}', b'xtp-dll-' + name.encode())
    return path


def test_status_reports_standard_ctp(fake_package):
    info = xtp.status()
    assert info['installed'] is False
    assert info['version'] == '6.7.2.8'
    assert len(info['files']) == len(xtp.dll_names())
    assert info['backups'] == []


def test_install_backs_up_and_writes_marker(fake_package, tmp_path):
    archive = _make_zip(tmp_path / 'xtp_6.7.2.zip')
    result = xtp.install(str(archive))
    assert result['version'] == '6.7.2'
    for name in xtp.dll_names():
        assert (fake_package / name).read_bytes().startswith(b'xtp-dll-')
        assert (fake_package / (name + xtp.BACKUP_SUFFIX)).read_bytes() == \
            b'original-ctp-dll'
    info = xtp.status()
    assert info['installed'] is True
    assert info['marker']['version'] == '6.7.2'
    assert len(info['backups']) == len(xtp.dll_names())
    # 版本一致 → 不告警 ✓
    assert 'warning' not in info


def test_install_warns_on_version_mismatch(fake_package, tmp_path, monkeypatch):
    monkeypatch.setattr(xtp, 'installed_version', lambda: '6.7.11.0')
    archive = _make_zip(tmp_path / 'xtp_6.7.2.zip')
    result = xtp.install(str(archive))
    assert 'version' in result['warning'] or '版本' in result['warning']


def test_install_rejects_incomplete_zip(fake_package, tmp_path):
    archive = _make_zip(tmp_path / 'xtp_6.7.2.zip', with_both=False)
    with pytest.raises(RuntimeError):
        xtp.install(str(archive))
    # 失败不能破坏原文件 ✓
    for name in xtp.dll_names():
        assert (fake_package / name).read_bytes() == b'original-ctp-dll'


def test_restore_puts_back_original(fake_package, tmp_path):
    archive = _make_zip(tmp_path / 'xtp_6.7.2.zip')
    xtp.install(str(archive))
    result = xtp.restore()
    assert set(result['restored']) == set(xtp.dll_names())
    for name in xtp.dll_names():
        assert (fake_package / name).read_bytes() == b'original-ctp-dll'
    assert not (fake_package / xtp.MARKER).exists()
    assert xtp.status()['installed'] is False


def test_install_dry_run_does_not_touch_files(fake_package, tmp_path):
    archive = _make_zip(tmp_path / 'xtp_6.7.2.zip')
    result = xtp.install(str(archive), dry_run=True)
    assert result['files']
    for name in xtp.dll_names():
        assert (fake_package / name).read_bytes() == b'original-ctp-dll'
        assert not (fake_package / (name + xtp.BACKUP_SUFFIX)).exists()


def test_install_from_directory(fake_package, tmp_path):
    source = tmp_path / 'unzipped'
    source.mkdir()
    for name in xtp.dll_names():
        (source / name).write_bytes(b'xtp-dll-dir')
    xtp.install(str(source))
    for name in xtp.dll_names():
        assert (fake_package / name).read_bytes() == b'xtp-dll-dir'


# ------------------------------------------------------------ 交易映射
class _FakeApiModule:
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

        def ReqUserLogin(self, request, reqid):
            _FakeApiModule.calls.append(('login', request))
            self.OnRspUserLogin({}, {'ErrorID': 0}, reqid, True)

        def ReqSettlementInfoConfirm(self, request, reqid):
            _FakeApiModule.calls.append(('settle', request))
            self.OnRspSettlementInfoConfirm({}, {'ErrorID': 0}, reqid, True)

        def ReqOrderInsert(self, request, reqid):
            _FakeApiModule.calls.append(('order', request))

        def Release(self):
            ...


def _trader(monkeypatch, **kwargs):
    import minibt.desk.ctp.trader as module

    monkeypatch.setattr(module, 'load_api', lambda: _FakeApiModule)
    _FakeApiModule.calls = []
    return module.CtpTraderClient(
        front='tcp://122.112.139.0:6101', broker_id='', user_id='xtp-user',
        password='p', flow_dir='D:/xtp-test', **kwargs)


def test_xtp_trader_allows_empty_broker(monkeypatch):
    client = _trader(monkeypatch)
    assert client.start(timeout=1.0) is True
    login = [payload for name, payload in _FakeApiModule.calls
             if name == 'login'][-1]
    assert login['BrokerID'] == ''
    assert login['UserID'] == 'xtp-user'
    client.close()


def test_xtp_exchange_mapping(monkeypatch):
    client = _trader(monkeypatch, exchange_map={'SSE': 'SH', 'SZSE': 'SZ'})
    client.start(timeout=1.0)
    client.insert_order('SSE.600000', 'BUY', 'OPEN', 100, 10.0)
    request = [payload for name, payload in _FakeApiModule.calls
               if name == 'order'][-1]
    assert request['InstrumentID'] == '600000'
    assert request['ExchangeID'] == 'SH'
    client.close()


def test_xtp_exchange_mapping_env(monkeypatch):
    monkeypatch.setenv('MINIBT_DESK_XTP_EXCHANGE_MAP', 'SSE:SH,SZSE:SZ')
    client = _trader(monkeypatch)
    assert client.exchange_map == {'SSE': 'SH', 'SZSE': 'SZ'}
    client.close()


# ------------------------------------------------------------ desk 路由
class _FakeStockApi:
    def get_stock_basicinfo(self, *args, **kwargs):
        return 0, None


def _desk():
    from minibt.desk.app import Desk

    desk = Desk(offline=True, log_to_stdout=False)
    desk.offline = False
    desk.no_service = False
    return desk


class _StockTrader:
    connected = True
    label = 'XTP 账户（中泰）'
    simulated = True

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

        return SimpleNamespace(pos_long=100, pos_short=0, volume_long=100,
                               volume_short=0, pos_long_today=100,
                               pos_short_today=0, pos_long_his=0,
                               pos_short_his=0)

    def get_order(self, order_id='', **kwargs):
        return []

    def close(self):
        self.connected = False


def test_desk_routes_stock_trade_to_xtp():
    from minibt.desk.feeds import StockFeed

    desk = _desk()
    feed = StockFeed(_FakeStockApi(), 'stocks')
    desk.stocks = feed
    desk.feeds = [feed]
    desk.filter.update({'type': 'STOCK', 'exchange': 'SSE'})
    trader = _StockTrader()
    desk.stock_trader = trader
    assert desk.market_map()['xtp'] is True
    assert desk.trader_for('SSE.600000') is trader
    assert desk.trader_for('SHFE.rb2610') is None       # 期货不走 XTP ✓
    trading = desk.trading_view()
    assert trading.api('SSE.600000') is trader
    assert trading.account_label('SSE.600000') == 'XTP 账户（中泰）'
    assert trading.is_real('SSE.600000') is False       # simulated ✓
    text = trading.insert('SSE.600000', 'buy', 'open', 100, 10.0)
    assert '买开' in text
    assert trader.placed == [('SSE.600000', 'BUY', 'OPEN', 100, 10.0)]
    feed.close()


# ------------------------------------------------------------ 连接流程
def test_connect_xtp_fills_defaults_and_saves(monkeypatch):
    monkeypatch.setattr('minibt.desk.ctp.runtime_mode', lambda: 'xtp')
    desk = _desk()
    saved = {}
    monkeypatch.setattr(desk, '_login_saved',
                        lambda kind, values: saved.update({kind: values}))
    desk.sender = lambda script: None
    # 缺账号 → 不排队
    desk._on_connect_xtp({'profile': 'xtp'})
    assert desk._connect_pending is None
    # 完整参数 → 前置按预设补全 ✓
    desk._on_connect_xtp({'profile': 'xtp', 'user_id': 'u', 'password': 'p',
                          'exchange_map': 'SSE:SH,SZSE:SZ',
                          'remember': False})
    kind, params = desk._connect_pending
    assert kind == 'xtp'
    assert params['trade_front'].startswith('tcp://122.112')
    assert params['broker_id'] == ''
    assert params['exchange_map'] == {'SSE': 'SH', 'SZSE': 'SZ'}
    assert saved['xtp']['user_id'] == 'u'
    # 密码落盘规则在 user_prefs（单测见下）✓


def test_xtp_password_only_saved_when_remembered(tmp_path, monkeypatch):
    from minibt.desk import user_prefs as prefs

    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    prefs.save_login('xtp', {'trade_front': 'tcp://x:1', 'user_id': 'u',
                             'password': 'secret', 'remember': False})
    assert 'password' not in (prefs.login().get('xtp') or {})
    prefs.save_login('xtp', {'trade_front': 'tcp://x:1', 'user_id': 'u',
                             'password': 'secret', 'remember': True})
    assert prefs.login()['xtp']['password'] == 'secret'
    assert prefs.login()['xtp']['user_id'] == 'u'


def test_run_connect_builds_xtp_trader(monkeypatch):
    import minibt.desk.ctp as ctp_pkg
    from minibt.desk.app import Desk

    created = {}

    class FakeTrader:
        connected = True
        label = 'XTP 账户（中泰）'
        simulated = True

        def __init__(self, **kwargs):
            created.update(kwargs)
            self.user_id = kwargs.get('user_id')
            self.front = kwargs.get('front')
            self.error = ''

        def start(self, timeout=15.0):
            return True

        def close(self):
            self.connected = False

    monkeypatch.setattr(ctp_pkg, 'CtpTraderClient', FakeTrader)
    monkeypatch.setattr(ctp_pkg, 'runtime_mode', lambda: 'xtp')
    desk = Desk(offline=True, log_to_stdout=False)
    desk._connect_pending = ('xtp', {
        'profile': 'xtp', 'front': 'tcp://119.3.103.38:6002',
        'trade_front': 'tcp://122.112.139.0:6104', 'broker_id': '',
        'user_id': 'u', 'password': 'p', 'flow_dir': '',
        'exchange_map': {'SSE': 'SH'}})
    desk._run_connect()
    assert desk.stock_trader is not None
    assert created['user_id'] == 'u'
    assert created['front'].startswith('tcp://122.112')
    assert created['label'].startswith('XTP')
    assert desk._after_connect_pending[0] == 'xtp'


def test_position_lookup_tolerates_exchange_aliases(monkeypatch):
    client = _trader(monkeypatch, exchange_map={'SSE': 'SH', 'SZSE': 'SZ'})
    client.start(timeout=1.0)
    with client._lock:
        client._positions['SH.600000'] = {
            'symbol': 'SH.600000', 'pos_long': 100, 'pos_short': 0,
            'pos_long_today': 100, 'pos_short_today': 0}
    # desk 代码是 SSE.600000，回报是 SH.600000 → 仍能找到 ✓
    position = client.get_position('SSE.600000')
    assert position is not None and position.pos_long == 100
    assert client._today_volume('SSE.600000', 'SELL') == 100
    # 后缀兜底（交换所写成别的也行）✓
    with client._lock:
        client._positions = {'XSH.600000': {'pos_long': 5}}
    assert client.get_position('SSE.600000').pos_long == 5
    client.close()


def test_xtp_connect_without_profile_does_not_demand_broker(monkeypatch):
    """前端 XTP 页不传 profile 时，后端不能误用 CTP 预设要“经纪商代码” ✓"""
    from minibt.desk.app import Desk

    monkeypatch.setattr('minibt.desk.ctp.runtime_mode', lambda: 'xtp')
    desk = Desk(offline=True, log_to_stdout=False)
    seen = {}
    monkeypatch.setattr(desk, '_login_saved',
                        lambda kind, values: seen.update(values))
    desk._on_connect_xtp({
        'trade_front': 'tcp://122.112.139.0:6104',
        'user_id': 'u1', 'password': 'p1',
        'auth_code': 'k' * 32, 'app_id': ''})
    _kind, pending = desk._connect_pending
    assert _kind == 'xtp'
    assert pending['profile'] == 'xtp'
    assert pending['auth_code'] == 'k' * 32
    assert pending['app_id'] == ''
    assert 'broker_id' not in pending or not pending['broker_id']


def test_run_connect_uses_gateway_in_standard_ctp_mode(monkeypatch):
    """标准 CTP 主进程里登录 XTP → 自动走子进程网关 ✓"""
    import minibt.desk.ctp as ctp_pkg
    import minibt.desk.ctp.gateway as gateway_pkg
    from minibt.desk.app import Desk

    made = {}

    class FakeGateway:
        connected = True
        label = 'XTP 账户（gateway）'
        simulated = True

        def __init__(self, **kwargs):
            made.update(kwargs)
            self.user_id = kwargs.get('user_id')
            self.front = kwargs.get('front')
            self.error = ''

        def start(self, timeout=15.0):
            return True

        def close(self):
            self.connected = False

    monkeypatch.setattr(ctp_pkg, 'runtime_mode', lambda: 'ctp')
    monkeypatch.setattr(gateway_pkg, 'GatewayTrader', FakeGateway)
    desk = Desk(offline=True, log_to_stdout=False)
    desk._connect_pending = ('xtp', {
        'profile': 'xtp', 'trade_front': 'tcp://122.112.139.0:6104',
        'broker_id': '', 'user_id': 'u', 'password': 'p',
        'flow_dir': '', 'exchange_map': {}})
    desk._run_connect()
    assert desk.stock_trader is not None
    assert made['runtime'] == 'xtp'
    assert made['user_id'] == 'u'
    assert made['front'].startswith('tcp://122.112')
