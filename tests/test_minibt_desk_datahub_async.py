"""数据平台后台化：打开页面不读全表 / 进度 / 结果回推 ✓"""
from __future__ import annotations

import csv
import json
import time

from minibt.desk.app import Desk


def _write_csv(path, rows=5):
    with open(path, 'w', newline='', encoding='utf-8') as handle:
        writer = csv.writer(handle)
        writer.writerow(['datetime', 'open', 'high', 'low', 'close', 'volume'])
        for index in range(rows):
            writer.writerow([f'2026-12-01 09:{index:02d}:00', 1, 2, 0.5, 1.5, 10])


def _desk(tmp_path, monkeypatch) -> Desk:
    monkeypatch.setenv('MINIBT_DESK_DATAS', str(tmp_path))
    desk = Desk(offline=True, log_to_stdout=False)
    desk.log_to_ui = True
    desk._booted = True
    desk._sent = []
    desk.sender = desk._sent.append
    return desk


def _patches(desk):
    out = []
    for script in getattr(desk, '_sent', []):
        try:
            out.append(json.loads(script[script.index('(') + 1:
                                        script.rindex(')')]))
        except Exception:                                    # noqa: BLE001 S112
            continue
    return out


def _wait(desk, timeout=10.0):
    """跑 tick 直到后台任务完成 + 结果推送（绕过 500ms 节流 ✓）"""
    deadline = time.monotonic() + timeout
    stable = 0
    while time.monotonic() < deadline:
        desk._tick_at = 0.0
        desk.tick()
        desk._drain_datahub_results()      # 测试里显式排空（不等 500ms 节拍）
        if not desk._datahub_busy and not desk._datahub_results:
            stable += 1
            if stable >= 2:
                return True
        else:
            stable = 0
        time.sleep(0.02)
    return False


def test_open_datahub_is_async(tmp_path, monkeypatch):
    _write_csv(tmp_path / 'a_60.csv')
    _write_csv(tmp_path / 'b_60.csv')
    desk = _desk(tmp_path, monkeypatch)
    desk._on_datahub({})
    # 立刻有 datahub 补丁（先秒开缓存）✓
    assert any(item.get('type') == 'datahub' for item in _patches(desk))
    assert _wait(desk) is True
    snapshots = [item for item in _patches(desk)
                 if item.get('type') == 'datahub']
    assert snapshots[-1]['items']
    assert {item['name'] for item in snapshots[-1]['items']} >= {
        'a_60', 'b_60'}
    desk.close()


def test_datahub_refresh_runs_in_background(tmp_path, monkeypatch):
    _write_csv(tmp_path / 'c_60.csv')
    desk = _desk(tmp_path, monkeypatch)
    desk._on_datahub_refresh({'folder': str(tmp_path)})
    assert _wait(desk) is True
    snapshots = [item for item in _patches(desk)
                 if item.get('type') == 'datahub']
    assert snapshots and any(
        item['name'] == 'c_60' for item in snapshots[-1]['items'])
    desk.close()


def test_datahub_quality_is_async(tmp_path, monkeypatch):
    _write_csv(tmp_path / 'q_60.csv')
    desk = _desk(tmp_path, monkeypatch)
    desk._on_datahub_quality({'name': 'q_60'})
    assert _wait(desk) is True
    patches = [item for item in _patches(desk)
               if item.get('type') == 'datahub_quality']
    assert patches and patches[-1]['report']['rows'] == 5
    desk.close()


def test_datahub_busy_rejects_second_job(tmp_path, monkeypatch):
    desk = _desk(tmp_path, monkeypatch)
    desk._datahub_busy = True
    desk._on_datahub_refresh({})
    texts = [item.get('text', '') for item in _patches(desk)
             if item.get('type') == 'toast']
    assert any('正在后台处理' in text for text in texts)
    desk.close()


def test_progress_is_throttled_and_cleared(tmp_path, monkeypatch):
    desk = _desk(tmp_path, monkeypatch)
    desk._datahub_busy = True
    desk._datahub_progress = {'done': 1, 'total': 5, 'name': 'a'}
    desk._datahub_progress_at = 0.0
    desk._datahub_progress_step()
    assert any(item.get('type') == 'datahub_progress'
               for item in _patches(desk))
    # 1 秒内不重复推送 ✓
    desk._sent.clear()
    desk._datahub_progress_step()
    assert not any(item.get('type') == 'datahub_progress'
                   for item in _patches(desk))
    desk.close()


def test_catalog_progress_callback(tmp_path, monkeypatch):
    from minibt.desk.datahub import DataCatalog

    monkeypatch.setenv('MINIBT_DESK_DATAS', str(tmp_path))
    _write_csv(tmp_path / 'x_60.csv', rows=2)
    _write_csv(tmp_path / 'y_60.csv', rows=3)
    catalog = DataCatalog([str(tmp_path)])
    seen = []
    catalog.refresh(force=True,
                    on_progress=lambda done, total, name:
                    seen.append((done, total, name)))
    assert seen and seen[-1][0] == seen[-1][1] == 2
    assert {item[2] for item in seen} == {'x_60', 'y_60'}
