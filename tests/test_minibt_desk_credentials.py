"""凭据安全：keyring 优先 / 明文自动迁移 / 关掉记住则删除 ✓"""
from __future__ import annotations

import json

from minibt.desk import credentials
from minibt.desk import user_prefs as prefs


class _FakeKeyring:
    def __init__(self):
        self.data: dict[tuple[str, str], str] = {}

    def get_keyring(self):
        return self

    def set_password(self, service, name, password):
        self.data[(service, name)] = password

    def get_password(self, service, name):
        return self.data.get((service, name))

    def delete_password(self, service, name):
        self.data.pop((service, name), None)


def _use_keyring(monkeypatch) -> _FakeKeyring:
    fake = _FakeKeyring()
    monkeypatch.delenv('MINIBT_DESK_NO_KEYRING', raising=False)
    monkeypatch.setattr(credentials, '_keyring', lambda: fake)
    return fake


def test_available_and_env_switch(monkeypatch):
    _use_keyring(monkeypatch)
    assert credentials.available() is True
    monkeypatch.setenv('MINIBT_DESK_NO_KEYRING', '1')
    assert credentials.available() is False


def test_store_load_delete(monkeypatch):
    fake = _use_keyring(monkeypatch)
    assert credentials.store('futures', 'u', 'p') is True
    assert credentials.load('futures', 'u') == 'p'
    assert credentials.delete('futures', 'u') is True
    assert credentials.load('futures', 'u') == ''
    assert fake.data == {}


def test_save_password_goes_to_keyring_not_file(tmp_path, monkeypatch):
    fake = _use_keyring(monkeypatch)
    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    prefs.save_login('futures', {'username': 'u', 'password': 'secret',
                                 'remember': True})
    assert prefs.login()['futures']['password'] == 'secret'
    assert fake.data[('minibt-desk', 'futures:u')] == 'secret'
    with open(prefs.login_file(), encoding='utf-8') as handle:
        raw = json.load(handle)
    assert 'password' not in raw['futures']
    assert raw['futures']['password_in_keyring'] is True


def test_login_keeps_password_when_remember_blank(tmp_path, monkeypatch):
    _use_keyring(monkeypatch)
    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    prefs.save_login('futures', {'username': 'u', 'password': 'secret',
                                 'remember': True})
    # 用户只改了别的字段（密码框空）→ 不能把已记住的密码弄丢 ✓
    prefs.save_login('futures', {'username': 'u', 'password': '',
                                 'real': True, 'remember': True})
    assert prefs.login()['futures']['password'] == 'secret'


def test_legacy_plaintext_migrates_on_login(tmp_path, monkeypatch):
    fake = _use_keyring(monkeypatch)
    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    legacy = {'futures': {'username': 'u', 'remember': True,
                          'password': 'old-secret'}}
    with open(prefs.login_file(), 'w', encoding='utf-8') as handle:
        json.dump(legacy, handle)
    data = prefs.login()
    assert data['futures']['password'] == 'old-secret'
    assert fake.data[('minibt-desk', 'futures:u')] == 'old-secret'
    with open(prefs.login_file(), encoding='utf-8') as handle:
        raw = json.load(handle)
    assert 'password' not in raw['futures']
    assert raw['futures']['password_in_keyring'] is True


def test_unremember_deletes_keyring_entry(tmp_path, monkeypatch):
    fake = _use_keyring(monkeypatch)
    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    prefs.save_login('futures', {'username': 'u', 'password': 'secret',
                                 'remember': True})
    prefs.save_login('futures', {'username': 'u', 'remember': False})
    assert fake.data == {}
    assert 'password' not in (prefs.login().get('futures') or {})


def test_without_keyring_keeps_old_plaintext_behaviour(tmp_path, monkeypatch):
    monkeypatch.setenv('MINIBT_DESK_NO_KEYRING', '1')
    monkeypatch.setattr(prefs, 'PREFS_FILE', str(tmp_path / 'p.json'))
    prefs.save_login('futures', {'username': 'u', 'password': 'secret',
                                 'remember': True})
    with open(prefs.login_file(), encoding='utf-8') as handle:
        raw = json.load(handle)
    assert raw['futures']['password'] == 'secret'
    assert 'password_in_keyring' not in raw['futures']
