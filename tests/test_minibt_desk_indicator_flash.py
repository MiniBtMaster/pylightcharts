"""指标「一闪一闪」：TradingView / 完整库指标每秒全量重算 → 前端整段重绘 ✗

用户 2026-11-22（ExhaustionLevels）：实时图上**买卖信号箭头**和**左上角指标标签**
一直在闪。根因：

* 后端：`tv:` / 完整库指标走后台**全量重算**，每秒推整套线（`mode` 缺省 = 全量）
  → 前端 `apply()` 重建图例行 + 重设全部箭头 → 闪 ✗
* 前端：`_renderLegendRows()` 每次都 `host.textContent = ''` 重建 DOM → 标签闪 ✗
* 前端：`_applyShapeRows()` / `_applyMarkers()` 每次全量补丁都重设一遍箭头 ✗

修法：后端**只变尾部就压成 `mode='last'` 增量**（箭头带 `markersTail` /
`shapeRowsTail` 只追加新点）；前端图例原地改数字、箭头内容没变就不重设 ✓
"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd

SYMBOL = 'SHFE.rb2601'


def _frame(rows: int = 300, step: int = 60, last_close: float = 3500.0):
    rng = np.random.default_rng(1)
    close = 3500.0 + np.cumsum(rng.normal(0, 1, rows))
    close[-1] = last_close
    return pd.DataFrame({
        'datetime': [(1_760_000_000 + index * step) * 1_000_000_000
                     for index in range(rows)],
        'open': close - 1, 'high': close + 1, 'low': close - 1,
        'close': close, 'volume': 10.0, 'symbol': SYMBOL,
        'duration': step, 'price_tick': 1.0, 'volume_multiple': 10,
    })


def _line(key='tv:ExhaustionLevels:resistance', rows=None, **extra):
    data = rows if rows is not None else [[index * 60, 3500.0]
                                          for index in range(200)]
    return {'key': key, 'label': 'resistance', 'kind': 'line',
            'overlay': True, 'pane': 'main', 'color': '#f23645',
            'lineWidth': 2, 'lineStyle': 2, 'data': data, **extra}


def _marker(rows=None, **extra):
    markers = rows if rows is not None else [
        {'time': index * 60, 'position': 'belowBar', 'shape': 'arrowUp',
         'color': '#26a69a', 'text': 'B'} for index in range(20)]
    return {'key': 'tv:ExhaustionLevels:long_signal', 'label': 'long_signal',
            'kind': 'marker', 'overlay': True, 'pane': 'main',
            'color': '#26a69a', 'data': [], 'markers': markers,
            'shapeRows': [{'time': row['time'], 'value': 1} for row in markers],
            **extra}


def _desk():
    from minibt.desk.app import Desk  # noqa: PLC0415

    desk = Desk(offline=True, allow_trading=False)
    desk.sent = []
    desk.sender = desk.sent.append
    desk._booted = True
    desk.tabs = {SYMBOL: {'cycle': 60, 'indicators': [{'key': 'tv:X'}]}}
    return desk


def _patch(desk):
    out = []
    for script in desk.sent:
        if not script.startswith('window.__desk.applyPatch('):
            continue
        try:
            out.append(json.loads(script[len('window.__desk.applyPatch('):-2]))
        except Exception:                                    # noqa: BLE001
            ...
    return out


def test_tail_rows_prefers_incremental():
    desk = _desk()
    old = [[1, 1.0], [2, 2.0], [3, 3.0]]
    assert desk._tail_rows(old, [[1, 1.0], [2, 2.0], [3, 9.0]]) == [[3, 9.0]]
    assert desk._tail_rows(old, old + [[4, 4.0]]) == [[4, 4.0]]
    assert desk._tail_rows(old, old) == []
    # 变了不止尾巴 → None（只能整推）
    assert desk._tail_rows(old, [[9, 9.0], [2, 2.0], [3, 3.0]]) is None
    # 数据变短 → None
    assert desk._tail_rows(old, old[:2]) is None


def test_full_payload_compresses_to_last():
    """历史没变、只变最后 1 根 → 压成 `mode='last'`（不闪 ✓）"""
    desk = _desk()
    rows = [[index * 60, 3500.0] for index in range(200)]
    rows[-1] = [199 * 60, 3512.0]
    prev = [_line(rows=[[index * 60, 3500.0] for index in range(200)]),
            _marker()]
    payload = {'type': 'indicator', 'symbol': SYMBOL, 'page': f'chart:{SYMBOL}',
               'items': [_line(rows=rows), _marker()], 'strategy': ''}
    patch = desk._ind_last_patch(prev, payload)
    assert patch is not None and patch['mode'] == 'last'
    assert [item['key'] for item in patch['items']] == [
        'tv:ExhaustionLevels:resistance']
    assert patch['items'][0]['data'] == [[199 * 60, 3512.0]]
    assert 'markersTail' not in patch['items'][0]


def test_new_signal_arrow_only_appends_tail():
    """新增一个买卖点 → 只带 `markersTail` / `shapeRowsTail`（不重画全历史 ✓）"""
    desk = _desk()
    base = [_marker([{'time': index * 60, 'position': 'belowBar',
                      'shape': 'arrowUp', 'color': '#26a69a', 'text': 'B'}
                     for index in range(5)])]
    extra = dict(base[0])
    more = [dict(row) for row in base[0]['markers']] + [
        {'time': 5 * 60, 'position': 'belowBar', 'shape': 'arrowUp',
         'color': '#26a69a', 'text': 'B'}]
    extra['markers'] = more
    extra['shapeRows'] = [{'time': row['time'], 'value': 1} for row in more]
    patch = desk._ind_last_patch(base, {'type': 'indicator', 'symbol': SYMBOL,
                                        'page': f'chart:{SYMBOL}',
                                        'items': [extra]})
    assert patch is not None
    item = patch['items'][0]
    assert item['markersTail'] == [more[-1]]
    assert item['shapeRowsTail'] == [{'time': 300, 'value': 1}]


def test_history_change_needs_full_push():
    """历史变了（不只是尾巴）→ 必须整推（否则图上的线永远不纠正 ✗）"""
    desk = _desk()
    old_rows = [[index * 60, 3500.0] for index in range(200)]
    new_rows = [list(row) for row in old_rows]
    new_rows[0] = [0, 1111.0]
    patch = desk._ind_last_patch(
        [_line(rows=old_rows)],
        {'type': 'indicator', 'symbol': SYMBOL, 'items': [_line(rows=new_rows)]})
    assert patch is None


def test_push_indicator_uses_last_patch():
    """`_push_indicator()` 真的推增量，并记住全量 items ✓"""
    desk = _desk()
    info = desk.tabs[SYMBOL]
    rows = [[index * 60, 3500.0] for index in range(200)]
    first = {'type': 'indicator', 'symbol': SYMBOL, 'items': [_line(rows=rows)]}
    desk._push_indicator(first, info)
    assert _patch(desk)[-1] is not None and _patch(desk)[-1] == first

    changed = [list(row) for row in rows]
    changed[-1] = [199 * 60, 3600.0]
    second = {'type': 'indicator', 'symbol': SYMBOL,
              'items': [_line(rows=changed)]}
    desk._push_indicator(second, info)
    pushed = _patch(desk)[-1]
    assert pushed['mode'] == 'last'
    assert pushed['items'][0]['data'] == [[199 * 60, 3600.0]]
    assert info['_ind_full_items'][0]['data'] == changed


def test_frontend_does_not_rebuild_legend_every_tick():
    """前端图例：行没变 → 原地改数字（不重建 DOM ✓）；箭头内容没变不重设 ✓"""
    import pathlib as _path

    root = _path.Path(__file__).resolve().parents[1] / 'jslib' / 'src'
    page = (root / 'desk' / 'chart-page.ts').read_text(encoding='utf-8')
    at = page.index('private _renderLegendRows(')
    block = page[at:at + 2600]
    assert 'this.legendSig.get(cell) === signature' in block
    assert 'host.children.length === items.length' in block

    layer = (root / 'desk' / 'indicator.ts').read_text(encoding='utf-8')
    assert 'shapeSig' in layer and 'markerSig' in layer
    assert 'if (!unchanged) setter.call(series, rows);' in layer
    assert '_mergeSignalTail' in layer
