"""「我的脚本」导入失败时的提示要**能定位问题** ✓

用户 2026-11-27：`python -m minibt desk` 启动时打了

```
[desk-personal] 跳过 VolumeProfileMA.py：NameError
[desk-personal] 跳过 multcyle.py：TypeError
[desk-personal] 跳过 multi_contract.py：TypeError
```

只有异常**类型名**，看不出为什么。真实原因是那次运行用的是 site-packages 里
的 **minibt 1.3.6**（脚本按仓库 1.4.0 写的）：
`Config(multi_period_layout=…)` 在 1.3.6 里不存在 → TypeError；
`RollingVolumeProfile` 在 1.3.6 里没有 → NameError。

现在提示里带上**错误原文 + 当前 minibt 版本 + 安装路径** ✓
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def _logs(monkeypatch) -> list:
    from minibt.desk import personal
    lines: list = []
    monkeypatch.setattr(personal, '_log', lambda text: lines.append(str(text)))
    return lines


def test_skip_log_shows_error_and_running_version(tmp_path, monkeypatch):
    from minibt.desk import personal

    lines = _logs(monkeypatch)
    folder = tmp_path / 'mine'
    folder.mkdir()
    (folder / 'BadConfig.py').write_text(
        'from minibt import *\n\nclass BadConfig(Strategy):\n'
        '    config = Config(islog=False, no_such_option=1)\n',
        encoding='utf-8')
    personal.add_directory(str(folder), kind='indicator')
    try:
        items = personal.scan('indicator')
    finally:
        personal.remove_directory(str(folder))

    assert not [item for item in items if 'BadConfig' in str(item.get('key'))]
    skips = [line for line in lines if '跳过 BadConfig.py' in line]
    assert skips, lines
    text = skips[-1]
    # ① 错误原文（不是只有 `TypeError` ✓）
    assert "unexpected keyword argument 'no_such_option'" in text
    # ② 当前运行的 minibt 版本 + 装在哪（一眼看出是不是装的旧版 ✓）
    from minibt import __version__
    assert f'minibt {__version__}' in text
    assert str(Path(ROOT / 'minibt')) in text
    # ③ 给出可执行的下一步
    assert '仓库根目录' in text


def test_syntax_error_still_shows_line(tmp_path, monkeypatch):
    from minibt.desk import personal

    lines = _logs(monkeypatch)
    folder = tmp_path / 'broken'
    folder.mkdir()
    (folder / 'Broken.py').write_text('class X(:\n    pass\n', encoding='utf-8')
    personal.add_directory(str(folder), kind='indicator')
    try:
        personal.scan('indicator')
    finally:
        personal.remove_directory(str(folder))
    text = ' '.join(lines)
    assert '跳过 Broken.py：SyntaxError' in text
    assert '修好保存后会自动重新加载' in text


def test_version_helpers():
    from minibt.desk import personal
    from minibt import __version__

    assert personal._running_version() == __version__
    assert os.path.isdir(personal._running_root())
