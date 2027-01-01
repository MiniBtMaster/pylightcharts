"""行情报价页「走势」迷你图：要**自己出现**、并且跟着行情**自动更新** ✓

用户 2026-11-22：报价页每行的迷你走势图
* 只有左击合约（弹出行情卡片）后才有，有时要点第二次；
* 有了之后**不更新**（其它列都在动）。

根因（后端 `minibt/desk/app.py`）：

1. `spark_values()` 的缓存**永不过期**（`if cached: return cached`）→ 一直画第一次的样子；
2. `_refresh_sparks()` 只补 `symbol not in self._spark` → 缓存过的**再也不会重取**，
   而且预算只有 6 只/5 秒 → 首屏很多行迟迟没图（点一下才把那一行的 spark 推出来）；
3. `_on_row_click()` 只把 spark 给**气泡**，没给列表 → 点了才"长出来"。
"""
from __future__ import annotations

import json
import pathlib

import pandas as pd

REPO = pathlib.Path(__file__).resolve().parents[1]


class Feed:
    kind = 'futures'
    api = None

    def __init__(self, closes=None):
        self.closes = list(closes or [1.0] * 40)
        self.calls = 0

    def available(self):
        return True

    def klines(self, symbol, cycle, length=500):
        self.calls += 1
        return pd.DataFrame({'close': list(self.closes)})

    def name_of(self, symbol):
        return '螺纹钢'

    def quotes(self, keys):
        return []

    def spec(self, symbol):
        return None


def _desk(symbols=('SHFE.rb2601',)):
    from minibt.desk.app import Desk  # noqa: PLC0415

    desk = Desk(offline=True, allow_trading=False)
    desk.sent = []
    desk.sender = desk.sent.append
    desk._booted = True
    feed = Feed()
    desk.feeds = [feed]
    desk.futures = feed
    desk.offline = False
    desk.visible = list(symbols)
    desk._name_queue = []
    desk._spark_at = 0.0
    return desk, feed


def _updates(desk):
    out = []
    for script in desk.sent:
        if not script.startswith('window.__desk.applyPatch('):
            continue
        try:
            patch = json.loads(script[len('window.__desk.applyPatch('):-2])
        except Exception:                                    # noqa: BLE001
            continue
        if patch.get('type') == 'rows_update':
            out.extend(patch.get('rows') or [])
    return out


def test_spark_cache_expires_and_refreshes():
    """`spark_values()` 的缓存要**过期重取**（否则走势永远不动 ✗）✓"""
    desk, feed = _desk()
    first = desk.spark_values('SHFE.rb2601', 40)
    assert first and feed.calls == 1

    # 30 秒内命中缓存（不再请求行情 ✓）
    assert desk.spark_values('SHFE.rb2601', 40) == first
    assert feed.calls == 1

    # 让缓存过期 + 行情变了 → 重取到新值 ✓
    desk._spark_ts['SHFE.rb2601'] -= desk.SPARK_TTL + 1
    feed.closes = [2.0] * 40
    again = desk.spark_values('SHFE.rb2601', 40)
    assert feed.calls == 2
    assert again[-1] == 2.0

    # `ttl=0` 强制刷新 ✓
    feed.closes = [3.0] * 40
    assert desk.spark_values('SHFE.rb2601', 40, ttl=0)[-1] == 3.0


def test_refresh_sparks_fills_then_updates():
    """首屏自动补图（不用点）→ 过期后更新 → 值没变不重复推 ✓"""
    desk, feed = _desk()
    desk._refresh_sparks()
    first = _updates(desk)
    assert first and first[0]['symbol'] == 'SHFE.rb2601'
    assert len(first[0]['spark']) == 40

    # 30 秒内再拍：不重取、不重复推 ✓
    desk.sent.clear()
    desk._spark_at = 0.0
    desk._refresh_sparks()
    assert _updates(desk) == []
    assert feed.calls == 1

    # 过期 + 行情变化 → 推新值 ✓
    desk._spark_ts['SHFE.rb2601'] -= desk.SPARK_TTL + 1
    feed.closes = [9.0] * 40
    desk.sent.clear()
    desk._spark_at = 0.0
    desk._refresh_sparks()
    second = _updates(desk)
    assert second and second[0]['spark'][-1] == 9.0

    # 值没变 → 不推（省带宽 ✓）
    desk.sent.clear()
    desk._spark_at = 0.0
    desk._refresh_sparks()
    assert _updates(desk) == []


def test_refresh_sparks_budget_covers_visible_rows():
    """首屏可见行多时，一拍要能补**多只**（以前 6 只/5 秒 → 半天没图 ✗）✓"""
    symbols = [f'SHFE.rb26{index:02d}' for index in range(20)]
    desk, _feed = _desk(symbols)
    desk._refresh_sparks()
    filled = {row['symbol'] for row in _updates(desk)}
    assert len(filled) >= 12


def test_row_click_feeds_list_column():
    """左击一行 → 气泡有 spark 的同时，**列表那一列也要收到** ✓"""
    desk, _feed = _desk()
    desk.sent.clear()
    desk._on_row_click({'symbol': 'SHFE.rb2601', 'x': 10, 'y': 10})
    types = []
    for script in desk.sent:
        if script.startswith('window.__desk.applyPatch('):
            try:
                types.append(json.loads(
                    script[len('window.__desk.applyPatch('):-2]).get('type'))
            except Exception:                                # noqa: BLE001
                ...
    assert 'preview' in types and 'rows_update' in types
    rows = [row for row in _updates(desk) if row.get('spark')]
    assert rows and len(rows[0]['spark']) == 40


def test_frontend_keeps_and_applies_spark():
    """前端：没有 spark 的补丁保留旧值；有新值就重绘 ✓"""
    quote = (REPO / 'jslib' / 'src' / 'desk' / 'quote-page.ts').read_text(
        encoding='utf-8')
    assert 'if (next.spark == null && known.spark != null)' in quote
    grid = (REPO / 'jslib' / 'src' / 'panels' / 'data-grid.ts').read_text(
        encoding='utf-8')
    assert "column.type === 'spark'" in grid
    assert 'spark.setData(Array.isArray(value)' in grid


def test_drawing_context_menu_pickers_are_visible():
    """画线对象右键的「颜色 / 线型」子菜单必须**挂在 body + position:fixed** ✓

    用户 2026-11-22：画线后右键 → 移到「Line Color / Line Style」箭头没反应，
    只有「Delete Drawing」能用。

    根因：`ColorPicker` / `StylePicker` 以前 `appendChild(window.containerDiv)`，
    而 desk 的 `#container` 是 `width:0;height:0;overflow:hidden` 的占位容器
    （图表 wrapper 会被搬到格子里，容器本身一直 0×0）→ 子菜单 `display:flex`
    了却**看不见也点不到** ✗（一级菜单挂 body，所以删除正常 ✓）
    """
    color = (REPO / 'jslib' / 'src' / 'context-menu' / 'color-picker.ts').read_text(
        encoding='utf-8')
    style = (REPO / 'jslib' / 'src' / 'context-menu' / 'style-picker.ts').read_text(
        encoding='utf-8')
    for name, source in (('color-picker', color), ('style-picker', style)):
        assert 'document.body.appendChild(this._div)' in source, name
        assert "this._div.style.position = 'fixed'" in source, name
        assert 'window.containerDiv.appendChild(this._div)' not in source, name

    html = (REPO / 'pylightcharts' / 'js' / 'desk.html').read_text(encoding='utf-8')
    if 'width: 0; height: 0; overflow: hidden' in html:
        # 占位容器保持 0×0 也行，但**可见的浮层**不能再挂进去（见上面的断言 ✓）
        assert '#container' in html
