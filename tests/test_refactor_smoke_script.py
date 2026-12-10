"""`scripts/smoke_refactor.py` 本身要一直是绿的（测试期体检工具）✓

只跑 `--quick`（导入 / 老路径 / 同一对象 / 小件），约 1~2 秒；
完整模式（回测 + desk + TV 指标）留给人工跑。
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SCRIPT = REPO / 'scripts' / 'smoke_refactor.py'


def test_quick_smoke_passes():
    completed = subprocess.run(
        [sys.executable, str(SCRIPT), '--quick', '--json'],
        cwd=str(REPO), capture_output=True, text=True,
        encoding='utf-8', errors='replace', check=False, timeout=300)
    assert completed.returncode == 0, completed.stdout[-1500:] + completed.stderr[-800:]
    data = json.loads(completed.stdout)
    assert data['ok'] is True
    names = [item['name'] for item in data['checks']]
    assert any('老导入路径' in name for name in names)
    assert any('同一对象' in name for name in names)


def test_smoke_script_imports_repo_source():
    """脚本必须导入**仓库源码**（否则会静默测试 site-packages 里的旧版本 ✗）"""
    source = SCRIPT.read_text(encoding='utf-8')
    assert 'sys.path.insert(0, str(REPO))' in source
