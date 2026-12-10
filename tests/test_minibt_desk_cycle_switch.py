"""换周期：**有指标也能换**；有策略 / 本地图表要拦住并说清楚 ✓

用户 2026-11-22：

* 「K 线里有指标时切换不了周期」→ 现在：kline 换新周期后**丢掉指标缓存、
  按新周期重算并下发**（等价于"先删指标 → 换周期 → 再把指标加回来"，key/参数不变）；
* 「如果加载的是策略则默认为不可切换周期」→ 保持拦截，但提示要说清
  **策略里的合约是固定周期的，切换周期与策略冲突**；
* 本地图表的周期由 CSV 决定 → 同样明确拒绝（别偷偷改实时 tab 的周期 ✗）。
"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd

SYMBOL = 'SHFE.rb2601'


def _frame(rows: int = 300, base: float = 3500.0, step: int = 60):
    rng = np.random.default_rng(1)
    close = base + np.cumsum(rng.normal(0, 1, rows))
    return pd.DataFrame({
        'datetime': [(1_760_000_000 + index * step) * 1_000_000_000
                     for index in range(rows)],
        'open': close - 1, 'high': close + 1, 'low': close - 1,
        'close': close, 'volume': 10.0, 'symbol': SYMBOL,
        'duration': step, 'price_tick': 1.0, 'volume_multiple': 10,
    })


class Feed:
    kind = 'futures'
    api = None

    def available(self):
        return True

    def klines(self, symbol, cycle, length=500):
        return _frame(step=cycle)

    def name_of(self, symbol):
        return '螺纹钢'

    def quotes(self, keys):
        return []

    def spec(self, symbol):
        return None


def _desk(**extra):
    from minibt.desk.app import Desk  # noqa: PLC0415

    desk = Desk(offline=True, allow_trading=False)
    desk.sent = []
    desk.sender = desk.sent.append
    desk._booted = True
    feed = Feed()
    desk.feeds = [feed]
    desk.futures = feed
    desk.offline = False
    info = {'feed': feed, 'cycle': 60, 'indicators': [{'key': 'MACD'}]}
    info.update(extra)
    desk.tabs = {SYMBOL: info}
    desk._page_infos = {}
    return desk


def _patches(desk):
    out = []
    for script in desk.sent:
        if not script.startswith('window.__desk.applyPatch('):
            continue
        try:
            out.append(json.loads(script[len('window.__desk.applyPatch('):-2]))
        except Exception:                                    # noqa: BLE001
            ...
    return out


def test_switch_cycle_with_indicators_works():
    """有指标 → 换周期成功，且指标**按新周期重算下发** ✓"""
    desk = _desk()
    assert desk._on_set_cycle({'symbol': SYMBOL, 'cycle': 300}) is True
    assert desk.tabs[SYMBOL]['cycle'] == 300
    patches = _patches(desk)
    kinds = [item.get('type') for item in patches]
    assert 'kline' in kinds
    indicator = next(item for item in patches if item.get('type') == 'indicator')
    assert indicator.get('items'), '指标要重新算出来（不能只换 K 线 ✓）'
    # 指标 key 不变（就是"加回来"✓）
    assert desk.tabs[SYMBOL]['indicators'] == [{'key': 'MACD'}]
    # 指纹被清（`_ind_cache` 会被上面的重算重新建一份**新周期**的）✓
    for key in ('_ind_bar', '_ind_at'):
        assert key not in desk.tabs[SYMBOL]


def test_switch_cycle_blocked_by_strategy():
    """有策略 → 拦住，提示要说「周期与策略冲突」✓"""
    desk = _desk(strategy={'name': 'KalmanFilterStrategy'})
    assert desk._on_set_cycle({'symbol': SYMBOL, 'cycle': 300}) is False
    assert desk.tabs[SYMBOL]['cycle'] == 60          # 周期没变 ✓
    message = str(getattr(desk, '_cycle_error', ''))
    assert 'KalmanFilterStrategy' in message
    assert '固定周期' in message and '冲突' in message
    assert '先删除策略' in message


def test_switch_cycle_local_chart_is_refused():
    """本地图表：周期由 CSV 决定 → 明确拒绝（别去改实时 tab ✗）✓"""
    desk = _desk()
    assert desk._on_set_cycle({'symbol': SYMBOL, 'cycle': 300,
                               'local': True}) is False
    assert desk.tabs[SYMBOL]['cycle'] == 60
    message = str(getattr(desk, '_cycle_error', ''))
    assert '本地图表' in message and 'CSV' in message


class _FakeDesk:
    """`desk_set_cycle` 工具用：只看返回值 / `_cycle_error` ✓"""

    CYCLES_SUPPORTED = (60, 300, 900)
    _cycle_error = ''

    def __init__(self, result):
        self.result = result
        self.payloads = []

    @classmethod
    def normalize_cycle(cls, raw):
        return int(raw or 0)

    def _on_set_cycle(self, payload):
        self.payloads.append(payload)
        if self.result is False:
            type(self)._cycle_error = '策略里的合约是固定周期的，切换周期与策略冲突'
        return self.result


def test_mcp_set_cycle_reports_failure():
    """MCP `desk_set_cycle` 要**如实回报**（以前恒回 ok:true ✗）✓"""
    from minibt.desk import tools  # noqa: PLC0415

    ok_desk = _FakeDesk(True)
    data = json.loads(tools.call('desk_set_cycle',
                                 {'symbol': SYMBOL, 'cycle': 300},
                                 desk=ok_desk))
    assert data['ok'] is True and data['cycle'] == 300

    bad_desk = _FakeDesk(False)
    data = json.loads(tools.call('desk_set_cycle',
                                 {'symbol': SYMBOL, 'cycle': 300},
                                 desk=bad_desk))
    assert data['ok'] is False
    assert '冲突' in data['error']
    assert '先删策略' in data['hint']

    local_desk = _FakeDesk(True)
    tools.call('desk_set_cycle', {'symbol': SYMBOL, 'cycle': 300,
                                  'local': True}, desk=local_desk)
    assert local_desk.payloads[-1].get('local') is True


class _OfflineFeed(Feed):
    """行情源**不可用**（离线 desk / 未登录）—— 仍应记录周期选择 ✓"""

    def available(self):
        return False

    def klines(self, symbol, cycle, length=500):
        return None


class _EmptyCycleFeed(Feed):
    """行情源可用，但这个周期没有数据（例如 300 秒没有历史）✓"""

    def klines(self, symbol, cycle, length=500):
        if int(cycle) == 300:
            return None
        return _frame(step=cycle)


class _WarmupFeed(Feed):
    """天勤**首次订阅 300 秒**：头几拍只有占位行（datetime=0 / close=NaN）✓

    这是 `get_kline_serial` 的真实行为（历史正在下载）；`_fast_call()` 不等
    → 首拍拿到的就是这张占位表。用户 2026-11-26 报的"切周期又不行了"就是它 ✗
    """

    def __init__(self):
        self.ready = False

    def klines(self, symbol, cycle, length=500):
        frame = _frame(step=cycle)
        if int(cycle) == 300 and not self.ready:
            frame['datetime'] = 0
            frame['close'] = np.nan
            frame['open'] = np.nan
            frame['high'] = np.nan
            frame['low'] = np.nan
        return frame


def test_offline_desk_still_records_cycle():
    """没有可用行情源时**不拦**（否则离线 / 单测永远切不了周期 ✗）✓"""
    desk = _desk()
    offline = _OfflineFeed()
    desk.feeds = [offline]
    desk.futures = offline
    desk.tabs[SYMBOL]['feed'] = offline
    assert desk._on_set_cycle({'symbol': SYMBOL, 'cycle': 300}) is True
    assert desk.tabs[SYMBOL]['cycle'] == 300


def test_first_switch_waits_for_history_instead_of_failing():
    """用户 2026-11-26：新周期首拍只有占位行 → **不能拒绝**（也不能清图）✓

    以前这里直接 `return False`，于是同一个周期「第一次切永远失败、再切
    一次才好」；有指标时更让人误会是被指标挡住了 ✗
    """
    desk = _desk()
    warm = _WarmupFeed()
    desk.feeds = [warm]
    desk.futures = warm
    desk.tabs[SYMBOL]['feed'] = warm
    desk.tabs[SYMBOL]['layout'] = {'cycles': [60]}

    assert desk._on_set_cycle({'symbol': SYMBOL, 'cycle': 300}) is True
    info = desk.tabs[SYMBOL]
    assert info['cycle'] == 300                       # 周期已接受 ✓
    assert (info.get('_cycle_wait') or {}).get('cycle') == 300
    patches = _patches(desk)
    # 绝不推空 kline / 空指标（否则图被清空，看起来就是"切不过去" ✗）
    assert [item for item in patches if item.get('type') == 'kline'] == []
    assert [item for item in patches if item.get('type') == 'indicator'] == []
    # 数据到了 → 看门狗收工（下一拍刷新节拍自己全量上图 ✓）
    warm.ready = True
    desk._watch_cycle_warmup(SYMBOL, info, 0)
    assert '_cycle_wait' not in info


def test_warmup_timeout_reverts_toolbar_cycle():
    """一直没数据 → **退回原周期** + 推 `cycle` 补丁（按钮不能停在错的周期 ✗）✓"""
    desk = _desk()
    empty = _EmptyCycleFeed()
    desk.feeds = [empty]
    desk.futures = empty
    desk.tabs[SYMBOL]['feed'] = empty
    desk.tabs[SYMBOL]['layout'] = {'cycles': [60]}

    assert desk._on_set_cycle({'symbol': SYMBOL, 'cycle': 300}) is True
    info = desk.tabs[SYMBOL]
    assert info['cycle'] == 300
    wait = info.get('_cycle_wait') or {}
    assert wait, '要有「等数据」标记（否则永远不会回退 ✓）'
    assert wait.get('previous') == 60

    # 把起始时间往前拨过上限 → 这一拍判定超时 ✓
    wait['at'] -= (float(desk.CYCLE_WARMUP_SECONDS) + 1.0)
    desk._watch_cycle_warmup(SYMBOL, info)

    assert '_cycle_wait' not in info
    assert desk.tabs[SYMBOL]['cycle'] == 60                 # 周期退回 ✓
    assert (desk.tabs[SYMBOL]['layout']['cycles'][0]) == 60
    reverts = [item for item in _patches(desk) if item.get('type') == 'cycle']
    assert reverts, '超时后必须推 `cycle` 让工具栏退回原周期 ✓'
    assert reverts[-1]['cycle'] == 60
    assert reverts[-1]['cell'] == 0
    # 提示要说人话（日志 / toast）
    assert any(item.get('type') == 'toast' for item in _patches(desk))


def test_frontend_applies_cycle_revert():
    """前端收到 `cycle` 补丁 → `adoptCellCycle()`（只改显示、不回传后端 ✓）"""
    import pathlib as _path

    source = (_path.Path(__file__).resolve().parents[1] / 'jslib' / 'src'
              / 'desk' / 'app.ts').read_text(encoding='utf-8')
    at = source.index("case 'cycle': {")
    block = source[at:at + 700]
    assert 'adoptCellCycle(cell, cycle)' in block
    assert '_chartPagesFor(symbol)' in block


def test_success_pushes_cycle_confirmation():
    """切**成功**时要单独推一个 `cycle` 补丁 → 前端取消兜底计时器 ✓

    以前这个确认挂在 kline 补丁上 → 但 kline 是**按合约广播**的：
    同合约开两页（比如 5 分 + 15 分）时会把另一页的周期也改掉 →
    那一页的画线键（`合约|周期`）跟着变 → 它的画线看起来“消失”✗
    所以改成单独的 `cycle` 补丁（只改按钮周期，不动数据路由）✓
    """
    desk = _desk()
    assert desk._on_set_cycle({'symbol': SYMBOL, 'cycle': 300}) is True
    klines = [item for item in _patches(desk) if item.get('type') == 'kline']
    assert klines and klines[-1].get('bars')
    # kline **不带** cycle（否则会改掉同一合约的其它页）✓
    assert 'cycle' not in klines[-1]
    confirms = [item for item in _patches(desk)
                if item.get('type') == 'cycle']
    assert confirms and confirms[-1]['cycle'] == 300
    assert confirms[-1]['cell'] == 0


def test_cell0_other_contract_patch_is_routed():
    """格 1 是**别的合约**（策略自动布局）→ kline 补丁要带 cell/page ✓

    否则前端 `_pagesForPatch()` 按合约找不到格位（`cellIndexOf` = -1 且多格）
    → 直接跳过 → 图不刷新，看起来就是“有概率切不过去”✗
    """
    desk = _desk()
    desk.tabs[SYMBOL]['layout'] = {
        'symbols': ['SHFE.hc2601', SYMBOL], 'cycles': [60, 60],
        'cells': [{'symbol': 'SHFE.hc2601'}, {'symbol': SYMBOL}],
    }
    assert desk._on_set_cycle({'symbol': 'SHFE.hc2601', 'cycle': 300,
                               'cell': 0}) is True
    klines = [item for item in _patches(desk) if item.get('type') == 'kline']
    assert klines, '要推 K 线 ✓'
    assert klines[-1].get('cell') == 0
    assert klines[-1].get('page') == f'chart:{SYMBOL}'


def test_repeat_same_cycle_is_not_treated_as_warmup():
    """点的就是当前周期 → 不再起一次“等数据”（免得 20 秒后莫名回退）✓"""
    desk = _desk()
    assert desk._on_set_cycle({'symbol': SYMBOL, 'cycle': 60}) is True
    info = desk.tabs[SYMBOL]
    assert '_cycle_wait' not in info
    assert info['cycle'] == 60
