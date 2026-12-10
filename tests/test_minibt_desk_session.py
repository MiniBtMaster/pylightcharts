"""会话恢复：图表 tab 快照 / 落盘 / 启动恢复 / 关闭开关 ✓"""
from __future__ import annotations

import json

from minibt.desk import user_prefs as prefs


def test_session_roundtrip_and_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    tabs = [{'symbol': f'SHFE.rb{2600 + index}', 'name': 'x',
             'cycle': 60, 'layout': ['A.B']} for index in range(20)]
    saved = prefs.save_session({'tabs': tabs, 'at': 'now'})
    assert len(saved['tabs']) == prefs.SESSION_LIMIT
    assert prefs.session()['tabs'][0]['symbol'] == 'SHFE.rb2600'
    assert prefs.clear_session()['tabs'] == []
    assert prefs.session()['tabs'] == []


def test_session_ignores_empty_symbols(tmp_path, monkeypatch):
    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    prefs.save_session({'tabs': [{'symbol': ''}, {'symbol': 'SHFE.rb2610',
                                                  'cycle': 'x'}]})
    tabs = prefs.session()['tabs']
    assert len(tabs) == 1
    assert tabs[0]['symbol'] == 'SHFE.rb2610'
    assert tabs[0]['cycle'] == 60          # 非法周期 → 默认 1 分钟 ✓


def _desk(monkeypatch):
    from minibt.desk.app import Desk

    desk = Desk(offline=True, log_to_stdout=False)
    desk.log_to_ui = True
    desk._booted = True
    desk._sent = []
    desk.sender = desk._sent.append
    return desk


def _patches(desk):
    out = []
    for script in desk._sent:
        try:
            out.append(json.loads(script[script.index('(') + 1:
                                        script.rindex(')')]))
        except Exception:                                    # noqa: BLE001 S112
            continue
    return out


def test_session_record_only_realtime_charts(monkeypatch):
    desk = _desk(monkeypatch)
    desk.tabs = {
        'SHFE.rb2610': {'symbol': 'SHFE.rb2610', 'cycle': 300,
                        'name': '螺纹', 'layout': {'symbols': ['SHFE.rb2610',
                                                              'SHFE.ag2612']}},
        'local_csv': {'symbol': 'local_csv', 'cycle': 60},
        'KQ.m@SHFE.rb': {'symbol': 'KQ.m@SHFE.rb', 'cycle': 60},
    }
    record = desk._session_record()
    assert [item['symbol'] for item in record['tabs']] == [
        'SHFE.rb2610', 'KQ.m@SHFE.rb']
    assert record['tabs'][0]['cycle'] == 300
    assert record['tabs'][0]['layout'] == ['SHFE.rb2610', 'SHFE.ag2612']
    desk.close()


def test_session_step_saves_and_clears(monkeypatch):
    desk = _desk(monkeypatch)
    saved = {}
    cleared = []

    monkeypatch.setattr(prefs, 'save_session',
                        lambda record: saved.update(record) or record)
    monkeypatch.setattr(prefs, 'clear_session',
                        lambda: cleared.append(1) or {'tabs': []})
    desk.tabs = {'SHFE.rb2610': {'symbol': 'SHFE.rb2610', 'cycle': 60}}
    desk._session_at = 0.0
    desk._session_step()
    assert saved and saved['tabs'][0]['symbol'] == 'SHFE.rb2610'
    # 同一份指纹 → 3 秒内不重复写 ✓
    saved.clear()
    desk._session_at = 0.0
    desk._session_step()
    assert saved == {}
    # 关掉所有图 → 清空（曾经有过 tab）✓
    desk.tabs = {}
    desk._session_at = 0.0
    desk._session_step()
    assert cleared
    desk.close()


def test_flush_pushes_saved_session(monkeypatch):
    desk = _desk(monkeypatch)
    monkeypatch.setattr(prefs, 'settings', lambda: {'restore_session': True})
    monkeypatch.setattr(prefs, 'session', lambda: {
        'tabs': [{'symbol': 'SHFE.rb2610', 'name': '螺纹', 'cycle': 300,
                  'layout': ['SHFE.rb2610']}],
        'at': '2026-12-08 10:00:00'})
    monkeypatch.setattr(prefs, 'watch', lambda: {'groups': []})
    desk.sender = desk._sent.append
    desk._booted = False
    desk.flush()
    patches = _patches(desk)
    session = [item for item in patches if item.get('type') == 'session']
    assert session and session[0]['tabs'][0]['cycle'] == 300
    desk.close()


def test_flush_respects_restore_off(monkeypatch):
    desk = _desk(monkeypatch)
    monkeypatch.setattr(prefs, 'settings',
                        lambda: {'restore_session': False})
    monkeypatch.setattr(prefs, 'session', lambda: {
        'tabs': [{'symbol': 'SHFE.rb2610', 'cycle': 60}], 'at': ''})
    monkeypatch.setattr(prefs, 'watch', lambda: {'groups': []})
    desk.sender = desk._sent.append
    desk._booted = False
    desk.flush()
    patches = _patches(desk)
    assert not any(item.get('type') == 'session' for item in patches)
    desk.close()
