"""测试用「兼容源码视图」：app.py + 已迁出域源码 + 命令表旧格式。

命令表已拆到 `minibt/desk/command_table.py`（`COMMANDS` / `SPECS`），
但一批早期测试仍用 `assert "'cmd': self._on_x" in app` 锁源码。
这些测试逐步改成行为断言前，用本模块拼出**等价的旧格式文本**，
避免为了字符串断言把命令表再内联回 `app.py`。
"""
from __future__ import annotations

import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
APP = ROOT / 'minibt' / 'desk' / 'app.py'

#: 旧测试会 `split('def _on_xxx(')` 取方法体 → 这些域的源码也拼进来
MOVED = ('commands_info.py', 'commands_login.py')


def legacy_app_source() -> str:
    """app.py 原文 + 已迁出域源码 + 由 `SPECS` 生成的旧式命令行 ✓"""
    from minibt.desk.command_table import SPECS

    source = APP.read_text(encoding='utf-8')
    for name in MOVED:
        source += '\n' + (APP.parent / name).read_text(encoding='utf-8')
    rows = ''.join(f"            '{command}': self.{handler},\n"
                   for command, handler in SPECS.items())
    return (source
            + '\n# ---- 兼容视图：命令表（真实定义在 command_table.py）----\n'
            + rows)
