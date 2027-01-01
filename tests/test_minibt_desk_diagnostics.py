"""诊断：脱敏 / 收集 / 诊断包 / 崩溃日志 ✓（不联网）"""
from __future__ import annotations

import json
import os
import sys
import zipfile

from minibt.desk import diagnostics


def test_mask_is_deep_and_catches_secrets():
    data = {
        'password': 'p', 'trade_password': 't', 'api_key': 'k',
        'ai': {'token': 'x', 'base_url': 'u'},
        'list': [{'secret': 's', 'ok': 1}],
        'keep': 'v',
    }
    masked = diagnostics.mask(data)
    assert masked['password'] == '***'
    assert masked['trade_password'] == '***'
    assert masked['api_key'] == '***'
    assert masked['ai'] == {'token': '***', 'base_url': 'u'}
    assert masked['list'] == [{'secret': '***', 'ok': 1}]
    assert masked['keep'] == 'v'


def test_collect_without_desk(tmp_path, monkeypatch):
    monkeypatch.setenv('MINIBT_DESK_CRYPTO_PROXY', 'http://secret-proxy:1')
    data = diagnostics.collect(None)
    assert data['version']
    assert 'python' in data and 'platform' in data
    assert data['env']['MINIBT_DESK_CRYPTO_PROXY'] == 'http://secret-proxy:1'
    monkeypatch.setenv('MINIBT_DESK_TOKEN', 'abc')
    data = diagnostics.collect(None)
    assert data['env']['MINIBT_DESK_TOKEN'] == '***'


def test_collect_with_desk_masks_login(tmp_path, monkeypatch):
    from minibt.desk import user_prefs as prefs
    from minibt.desk.app import Desk

    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    prefs.save_login('futures', {'username': 'u', 'password': 'secret',
                                 'remember': True})
    desk = Desk(offline=True, log_to_stdout=False)
    desk.log_to_ui = False
    desk.push_log('测试日志一行', 'info')
    data = diagnostics.collect(desk)
    assert data['login']['futures']['username'] == 'u'
    assert data['login']['futures']['password'] == '***'
    assert data['settings'] is not None
    assert data['markets']['offline'] is True
    assert any('测试日志一行' in line for line in data['logs'])
    assert 'feeds' in data and 'feed_priority' in data
    desk.close()


def test_export_bundle_creates_zip(tmp_path, monkeypatch):
    monkeypatch.setattr(diagnostics, 'CRASH_DIR', str(tmp_path / 'crash'))
    monkeypatch.setattr(diagnostics, 'DIAG_DIR', str(tmp_path / 'diag'))
    os.makedirs(diagnostics.CRASH_DIR)
    (tmp_path / 'crash' / 'crash-1.log').write_text('boom', encoding='utf-8')
    target = diagnostics.export_bundle(None)
    assert target.endswith('.zip') and os.path.isfile(target)
    with zipfile.ZipFile(target) as archive:
        names = archive.namelist()
        payload = json.loads(archive.read('diagnostics.json'))
        assert 'desk-log.txt' in names
        assert 'crash/crash-1.log' in names
    assert payload['version']


def test_write_crash_creates_file(tmp_path, monkeypatch):
    monkeypatch.setattr(diagnostics, 'CRASH_DIR', str(tmp_path / 'crash'))
    path = diagnostics._write_crash('crash', 'Traceback: boom')
    assert path and os.path.isfile(path)
    with open(path, encoding='utf-8') as handle:
        text = handle.read()
    assert 'boom' in text and '# minibt desk crash' in text


def test_install_crash_hooks_skipped_in_pytest(monkeypatch):
    before = sys.excepthook
    assert diagnostics.install_crash_hooks() == ''
    assert sys.excepthook is before


def test_install_crash_hooks_can_be_disabled(monkeypatch):
    monkeypatch.delenv('PYTEST_CURRENT_TEST', raising=False)
    monkeypatch.setenv('MINIBT_DESK_NO_CRASH_HOOK', '1')
    before = sys.excepthook
    assert diagnostics.install_crash_hooks() == ''
    assert sys.excepthook is before


def test_desk_command_exports_bundle(tmp_path, monkeypatch):
    from minibt.desk.app import Desk

    target = tmp_path / 'diag.zip'

    def fake_export(desk, path=''):
        target.write_bytes(b'zip')
        return str(target)

    monkeypatch.setattr(diagnostics, 'export_bundle', fake_export)
    desk = Desk(offline=True, log_to_stdout=False)
    desk.log_to_ui = False
    sent = []
    desk.sender = sent.append
    desk._booted = True
    desk._on_diagnostics_export({})
    assert any('诊断包已导出' in str(script) for script in sent)
    assert any('诊断包已导出' in line for line in desk._log_lines)
    desk.close()
