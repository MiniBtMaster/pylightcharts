"""行情录制：CSV 写入 / 节流 / desk 命令 ✓"""
from __future__ import annotations

import csv
import os

from minibt.desk.recorder import MarketRecorder


def _row(symbol='SHFE.rb2610', last=3000.0, **extra):
    data = {'symbol': symbol, 'name': '螺纹钢', 'last': last,
            'bid_price1': None if last is None else last - 1,
            'ask_price1': None if last is None else last + 1,
            'quote_time': '09:30:00'}
    data.update(extra)
    return data


def _read(path):
    with open(path, encoding='utf-8') as handle:
        return list(csv.reader(handle))


def test_recorder_writes_header_and_rows(tmp_path):
    recorder = MarketRecorder(str(tmp_path), min_interval=0)
    status = recorder.start('t1', ['SHFE.rb2610'])
    assert status['running'] and status['symbols'] == 1
    assert recorder.capture([_row()]) == 1
    assert recorder.capture([_row('SHFE.ag2612', 5000)]) == 0   # 不在名单 ✓
    assert recorder.capture([_row(last=None)]) == 0             # 没价格 ✓
    status = recorder.stop()
    assert status['running'] is False and status['rows'] == 1
    rows = _read(status['path'])
    assert rows[0][0] == 'datetime' and 'symbol' in rows[0]
    assert rows[1][rows[0].index('symbol')] == 'SHFE.rb2610'
    assert os.path.basename(status['path']).startswith('live_t1_')


def test_recorder_throttles_same_symbol(tmp_path):
    recorder = MarketRecorder(str(tmp_path), min_interval=60)
    recorder.start('t2')
    assert recorder.capture([_row()]) == 1
    assert recorder.capture([_row(last=3001)]) == 0     # 60 秒内不再写 ✓
    recorder.stop()


def test_recorder_accepts_all_symbols_when_empty(tmp_path):
    recorder = MarketRecorder(str(tmp_path), min_interval=0)
    recorder.start('t3')
    assert recorder.capture([_row('A.B', 1), _row('C.D', 2)]) == 2
    recorder.stop()


def test_recorder_capture_without_start_is_noop(tmp_path):
    recorder = MarketRecorder(str(tmp_path))
    assert recorder.capture([_row()]) == 0


def test_desk_record_commands(tmp_path, monkeypatch):
    from minibt.desk import recorder as recorder_module
    from minibt.desk.app import Desk

    monkeypatch.setattr(
        recorder_module.MarketRecorder, 'default_folder',
        staticmethod(lambda: str(tmp_path)))
    desk = Desk(offline=True, log_to_stdout=False)
    desk.log_to_ui = True
    desk._booted = True
    sent = []
    desk.sender = sent.append
    desk._on_record_start({'name': 'unit', 'symbols': ['SHFE.rb2610']})
    assert desk.recorder().running is True
    desk._remember_quotes([_row()])
    desk._remember_quotes([_row('SHFE.ag2612', 5555)])     # 未点名的跳过
    desk._on_record_stop({})
    status = desk.recorder().status()
    assert status['running'] is False and status['rows'] == 1
    assert os.path.isfile(status['path'])
    assert any('行情录制已停止' in str(script) for script in sent)
    desk.close()


def test_desk_record_start_defaults_to_visible(tmp_path, monkeypatch):
    from minibt.desk import recorder as recorder_module
    from minibt.desk.app import Desk

    monkeypatch.setattr(
        recorder_module.MarketRecorder, 'default_folder',
        staticmethod(lambda: str(tmp_path)))
    desk = Desk(offline=True, log_to_stdout=False)
    desk._booted = True
    desk.sender = lambda script: None
    desk.visible = ['SHFE.rb2610', 'SHFE.ag2612']
    desk._on_record_start({'name': 'vis'})
    assert desk.recorder().status()['symbols'] == 2
    desk._on_record_stop({})
    desk.close()
