"""设置 → 关于的版本号 / 删除「图表字体大小」设置 ✓

用户 2026-12-08：

1. 「设置 → 关于」显示 `minibt desk · 当前版本 1.3.3`，实际是 1.4.0
   —— 前端把版本号**写死**了（`this.options.version || '1.3.3'`），而后端
   `boot` 补丁根本没带 `version`；
2. 「设置 → 图表配置 → 图表字体大小」已经失效 / 没必要（界面缩放能整体放大
   缩小）→ 删掉这个设置项。
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DESK_TS = ROOT / 'jslib' / 'src' / 'desk'
sys.path.insert(0, str(ROOT))
os.environ.setdefault('MINIBT_NO_GUI', '1')


def test_boot_patch_carries_real_version():
    from minibt import __version__
    from minibt.desk import protocol

    payload = protocol.patch_boot('dark', 't', {}, False,
                                  version=__version__)
    assert payload['version'] == __version__
    # 没给就不带这个键（老调用方不受影响 ✓）
    assert 'version' not in protocol.patch_boot('dark', 't', {})


def test_desk_boot_pushes_version():
    from minibt.desk.app import Desk, _minibt_version
    from minibt import __version__

    assert _minibt_version() == __version__
    desk = Desk(offline=True)
    pushes: list = []
    desk.push = lambda payload=None: pushes.append(payload) \
        if isinstance(payload, dict) else None
    desk.push_log = lambda *a, **k: None
    desk._on_ready({})
    boots = [item for item in pushes if item.get('type') == 'boot']
    assert boots and boots[0].get('version') == __version__
    desk.close()


def test_frontend_reads_version_from_boot():
    app = (DESK_TS / 'app.ts').read_text(encoding='utf-8')
    assert 'this.version = String(patch.version);' in app
    assert 'this.settingsPage?.setVersion(this.version);' in app
    page = (DESK_TS / 'settings-page.ts').read_text(encoding='utf-8')
    # ★ 以前写死 1.3.3 → 现在没有假版本号，靠后端给
    assert "'1.3.3'" not in page
    assert '当前版本 ${version}' in page
    assert 'setVersion(version: string): void {' in page


def test_chart_font_size_setting_removed():
    """「图表字体大小」设置删干净（前端行 / 应用逻辑 / 后端白名单 ✓）"""
    page = (DESK_TS / 'settings-page.ts').read_text(encoding='utf-8')
    assert '图表字体大小' not in page
    assert 'chart_font_size' not in page
    for name in ('chart-page.ts', 'local-chart-page.ts', 'strategy-lab-page.ts',
                 'app.ts'):
        source = (DESK_TS / name).read_text(encoding='utf-8')
        assert 'chart_font_size' not in source, name
    prefs = (ROOT / 'minibt' / 'desk' / 'user_prefs.py').read_text(
        encoding='utf-8')
    assert "'chart_font_size'" not in prefs
    # 字号固定默认 13（布局像素，跟着界面缩放一起缩放 ✓）
    app = (DESK_TS / 'app.ts').read_text(encoding='utf-8')
    assert 'fontSize: 13,' in app
