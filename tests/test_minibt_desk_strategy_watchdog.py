"""策略看门狗：线程卡死不能把行情 / 风控一起拖死 ✓

背景：`tick()` 在 `_heavy_jobs > 0` 时会跳过行情泵 / 报价 / K 线 / 预警 /
持仓风险。若策略线程死循环，`_heavy_jobs` 永远不清零 → 整个 desk 停摆。
"""
from __future__ import annotations

import time

from minibt.desk.app import Desk


class _Overlay:
    """替身：`strategy_overlay.run_overlay` ✓"""

    calls = 0

    @classmethod
    def run_overlay(cls, *args, **kwargs):
        cls.calls += 1
        return {'ok': True, 'items': [], 'groups': {}, 'runner': None}


def _desk() -> Desk:
    desk = Desk(offline=True, log_to_stdout=False)
    desk.log_to_ui = True
    desk._booted = True
    desk.sender = lambda script: None
    return desk


def test_timed_out_job_releases_busy_and_blocks_path(monkeypatch):
    monkeypatch.setenv('MINIBT_DESK_STRATEGY_TIMEOUT', '1')
    desk = _desk()
    desk._strat_jobs[7] = {'started': time.monotonic() - 5,
                           'symbol': 'SHFE.rb2610',
                           'path': 'C:/x/hang.py', 'cls': 'Hang',
                           'cycle': 60}
    desk._heavy_jobs = 1
    desk._watch_strategy_jobs()
    assert desk._heavy_jobs == 0
    assert desk._strat_jobs == {}
    assert 'C:/x/hang.py' in desk._strat_blocked
    logs = ' '.join(desk._log_lines)
    assert '计算超过' in logs and 'Hang' in logs
    assert '已强制解除忙状态' in logs


def test_running_job_is_not_timed_out(monkeypatch):
    monkeypatch.setenv('MINIBT_DESK_STRATEGY_TIMEOUT', '60')
    desk = _desk()
    desk._strat_jobs[1] = {'started': time.monotonic(),
                           'symbol': 'SHFE.rb2610', 'path': 'p', 'cls': 'C'}
    desk._heavy_jobs = 1
    desk._watch_strategy_jobs()
    assert desk._heavy_jobs == 1 and 1 in desk._strat_jobs


def test_late_result_is_discarded(monkeypatch):
    """超时后线程才结束 → 结果不能回写、计数不能变负 ✓"""
    import minibt.desk.strategy_overlay as overlay

    monkeypatch.setattr(overlay, 'run_overlay', _Overlay.run_overlay)
    desk = _desk()
    desk._heavy_jobs = 0
    # job 不在登记表（已被看门狗移除）
    desk._run_realtime_strategy_job(
        9, 'SHFE.rb2610', 'p', object, {'frame': None},
        [], False, None, None, None, 60, {})
    assert desk._strategy_results == []
    assert desk._heavy_jobs == 0


def test_active_result_is_applied_once(monkeypatch):
    import minibt.desk.strategy_overlay as overlay

    monkeypatch.setattr(overlay, 'run_overlay', _Overlay.run_overlay)
    desk = _desk()
    desk._heavy_jobs = 1
    desk._strat_jobs[3] = {'started': time.monotonic(),
                           'symbol': 'SHFE.rb2610', 'path': 'p', 'cls': 'C'}
    desk._run_realtime_strategy_job(
        3, 'SHFE.rb2610', 'p', object, {'frame': None},
        [], False, None, None, None, 60, {})
    assert len(desk._strategy_results) == 1
    assert desk._heavy_jobs == 0
    assert desk._strat_jobs == {}


def test_manual_reset_clears_everything(monkeypatch):
    monkeypatch.setenv('MINIBT_DESK_STRATEGY_TIMEOUT', '60')
    desk = _desk()
    desk._strat_jobs[1] = {'started': time.monotonic(), 'path': 'p'}
    desk._strat_blocked['p'] = time.monotonic()
    desk._heavy_jobs = 1
    desk.strategy_reset_busy()
    assert desk._heavy_jobs == 0
    assert desk._strat_jobs == {} and desk._strat_blocked == {}
    assert '已手动解除' in ' '.join(desk._log_lines)


def test_timeout_setting_is_clamped(monkeypatch):
    from minibt.desk import user_prefs as prefs

    monkeypatch.setattr(prefs, 'settings',
                        lambda: {'strategy_timeout_sec': 1})
    desk = _desk()
    assert desk.strategy_timeout_seconds() == 5.0
    monkeypatch.setattr(prefs, 'settings',
                        lambda: {'strategy_timeout_sec': 99999})
    assert desk.strategy_timeout_seconds() == 600.0
