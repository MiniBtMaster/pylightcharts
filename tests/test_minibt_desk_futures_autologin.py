"""天勤快期模拟「启动时自动登录」的持久化字段 ✓"""
from __future__ import annotations

from minibt.desk import user_prefs


def test_futures_auto_login_is_persisted_only_with_password(tmp_path,
                                                           monkeypatch):
    monkeypatch.setattr(user_prefs, 'PREFS_FILE',
                        str(tmp_path / 'prefs.json'))
    user_prefs.save_login('futures', {
        'username': 'u', 'password': 'p', 'remember': True,
        'real': False, 'auto_login': True})
    saved = user_prefs.login()['futures']
    assert saved['auto_login'] is True
    assert saved['password'] == 'p'
    # 不记住密码 → 密码不落盘（自动登录也不能用）✓
    user_prefs.save_login('futures', {
        'username': 'u', 'password': 'p', 'remember': False,
        'real': False, 'auto_login': True})
    saved = user_prefs.login()['futures']
    assert 'password' not in saved
    # 实盘标记由登录处理层强制关闭 auto_login（prefs 本身只负责存储）✓
    user_prefs.save_login('futures', {
        'username': 'u', 'password': 'p', 'remember': True,
        'real': True, 'auto_login': False})
    assert user_prefs.login()['futures'].get('auto_login') is False
