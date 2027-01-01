"""`Layout.set_time_sync()` 注入的那段联动 JS（pylightcharts 原生窗口）✓

用户 2026-11-27：原生 pylightcharts 里"拖其中一个图表，另一个回弹到最右"✗
—— 原因是「谁变了谁推」+ `setVisibleRange` 被引擎夹到数据范围：

* 两格互推：被裁剪过的那格把对方拽回自己的右端（回弹）；
* `setVisibleRange` 会被引擎**夹到数据范围内**（右端贴最后一根），
  而拖动的图表可以有右侧留白 → 两边窗口永远对不上。

现在：① 只有**鼠标所在那一格**驱动；② 推过去的是按对方当前
（时间区间, 逻辑区间）现算的**逻辑区间**（可以超出数据 → 留白一致 ✓）。

用 Node + 假 LWC 跑真代码（`tests/helpers/time_sync_test.js`）。
"""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def _sync_scripts(enabled: bool) -> str:
    """用假的 window 把 `set_time_sync()` 生成的 JS 取出来 ✓"""
    from pylightcharts.layout import Layout

    class FakeWin:
        handlers: dict = {}

        def __init__(self):
            self.scripts = []

        def run_script(self, script, run_last=False):
            self.scripts.append(script)

    class FakeChart:
        def __init__(self, chart_id):
            self.id = chart_id

    win = FakeWin()
    layout = Layout(win)
    layout._charts = [FakeChart('a'), FakeChart('b')]
    layout.set_time_sync(enabled)
    return win.scripts[-1]


def test_time_sync_links_by_time_and_does_not_bounce(tmp_path):
    node = shutil.which('node')
    if not node:
        pytest.skip('没有 node，跳过联动 JS 行为测试')
    on = tmp_path / 'sync_on.js'
    off = tmp_path / 'sync_off.js'
    on.write_text(_sync_scripts(True), encoding='utf-8')
    off.write_text(_sync_scripts(False), encoding='utf-8')
    helper = ROOT / 'tests' / 'helpers' / 'time_sync_test.js'
    result = subprocess.run(
        [node, str(helper), str(on), str(off)],
        capture_output=True, text=True, timeout=120)
    assert result.returncode == 0, result.stdout + result.stderr
    assert 'all checks passed' in result.stdout


def test_time_sync_source_shape():
    """回归护栏：驱动格 + 逻辑坐标 + 可拆的监听（源码级 ✓）"""
    src = (ROOT / 'pylightcharts' / 'layout.py').read_text(encoding='utf-8')
    start = src.index('def set_time_sync(')
    block = src[start:start + 12000]
    assert 'var driver = anchor;' in block
    assert 'h !== driver' in block
    assert 'setVisibleLogicalRange(' in block
    assert '__pl_time_sync_claim__' in block
    # ⚠ 不能再出现"谁变了谁推"的全局 guard（两格互推 → 回弹 ✗）
    assert 'guard' not in block
    # ★ 时间→逻辑必须**精确**（跳空感知），不能用线性斜率当主路径：
    #   夜盘跳空时线性换算会让另一格跑到"看不见的地方"（用户 2026-11-27 ✗）
    assert 'timeToCoordinate(time)' in block
    assert 'coordinateToLogical(coordinate)' in block
    # ★ 两格根数相同时直接搬逻辑区间（右侧留白 rightOffset 也一致 ✓）
    assert 'var nSrc = src.__pl_bar_count__' in block
    assert 'nSrc === nDst' in block
    # ★ 时间轴参数对齐（minBarSpacing 不一致 → 初始化就对不上，用户 2026-11-27 ✗）
    assert 'minBarSpacing: baseOptions.minBarSpacing' in block
    # ★ 初始对齐（装好联动先把锚点那格的区间推过去 ✓）
    assert '初始对齐' in block
    assert 'applyRange(anchor, h, aFrom, aTo);' in block


def test_time_sync_only_used_for_time_mode():
    """`'time'` 模式才装时间联动；`'full'` / `'crosshair'` 不装 ✓"""
    src = (ROOT / 'pylightcharts' / 'layout.py').read_text(encoding='utf-8')
    assert "self.set_time_sync(mode == SYNC_TIME)" in src
    window = (ROOT / 'minibt' / 'strategy' / 'strategy_window.py').read_text(
        encoding='utf-8')
    assert "_sync = 'time' if bool(getattr(self, 'link_charts', True)) else None" in window
