"""回测 Broker 减仓不能把剩余仓变成“幽灵仓”。

用户 2026-11-25 反馈：马丁配对策略第二次加仓后出现一次性 39 手、
浮盈/浮亏与均价全错。根因在 `Broker.update()`：

- 5 手多单减到 3 手时，本次 `size=2`，队列最后一笔是 5 手；
- 原逻辑只平掉 2 手、把 3 手塞回队列，但 `size == 0` 后仍把
  `position` 设成 FLAT；
- 下一次 `set_target_size()` 以为空仓，直接在旧队列上继续开仓，
  导致旧仓叠加、均价和手续费错乱。

这里用真实回测路径锁住：5 → 3 → 0。
"""
from __future__ import annotations

from minibt import Bt, LocalDatas, Strategy


_result: dict[str, object] = {}


class _PartialCloseStrategy(Strategy):
    def __init__(self):
        self.data = self.get_kline(LocalDatas.test)

    def next(self):
        i = int(self.data.btindex)
        if i == 100:
            self.data.set_target_size(5)
        elif i == 101:
            self.data.set_target_size(3)       # 5 → 3：部分减仓
        elif i == 102:
            _result['pos_after_partial'] = self.data.position.pos
            _result['queue_after_partial'] = list(
                self.data._broker.mpsc.queue)
            self.data.set_target_size(0)       # 3 → 0：全部平仓
        elif i == 103:
            _result['pos_after_close'] = self.data.position.pos
            _result['queue_after_close'] = list(
                self.data._broker.mpsc.queue)


def test_partial_close_keeps_remaining_position_and_queue():
    _result.clear()
    Bt(auto=False).addstrategy(_PartialCloseStrategy).run(isplot=False)

    assert _result.get('pos_after_partial') == 3, _result
    assert len(_result.get('queue_after_partial') or []) == 1, _result
    assert _result.get('pos_after_close') == 0, _result
    assert not _result.get('queue_after_close'), _result


_multi_result: dict[str, object] = {}


class _MultiLayerStrategy(Strategy):
    """多次加仓 + 连续分批减仓：position / 队列手数必须始终一致 ✓"""

    def __init__(self):
        self.data = self.get_kline(LocalDatas.test)

    def next(self):
        i = int(self.data.btindex)
        if i == 100:
            self.data.set_target_size(5)
        elif i == 101:
            self.data.set_target_size(8)       # 加仓 3
        elif i == 102:
            self.data.set_target_size(6)       # 8 → 6（先平最后一笔 3 中的 2）
        elif i == 103:
            _multi_result['pos_6'] = self.data.position.pos
            _multi_result['sizes_6'] = self.data._broker._sizes
            self.data.set_target_size(2)       # 6 → 2（跨多笔分批平）
        elif i == 104:
            _multi_result['pos_2'] = self.data.position.pos
            _multi_result['sizes_2'] = self.data._broker._sizes
            self.data.set_target_size(5)       # 部分减仓后重新加仓 3
        elif i == 105:
            _multi_result['pos_5'] = self.data.position.pos
            _multi_result['sizes_5'] = self.data._broker._sizes
            self.data.set_target_size(0)
        elif i == 106:
            _multi_result['pos_0'] = self.data.position.pos
            _multi_result['sizes_0'] = self.data._broker._sizes
            _multi_result['queue_0'] = list(self.data._broker.mpsc.queue)


def test_multi_add_and_partial_reductions_keep_queue_consistent():
    _multi_result.clear()
    Bt(auto=False).addstrategy(_MultiLayerStrategy).run(isplot=False)

    assert _multi_result.get('pos_6') == 6, _multi_result
    assert sum(_multi_result.get('sizes_6') or []) == 6, _multi_result
    assert _multi_result.get('pos_2') == 2, _multi_result
    assert sum(_multi_result.get('sizes_2') or []) == 2, _multi_result
    assert _multi_result.get('pos_5') == 5, _multi_result
    assert sum(_multi_result.get('sizes_5') or []) == 5, _multi_result
    assert _multi_result.get('pos_0') == 0, _multi_result
    assert _multi_result.get('sizes_0') == [0], _multi_result
    assert not _multi_result.get('queue_0'), _multi_result
