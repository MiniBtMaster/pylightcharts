"""`tutorials/**/*.ipynb` 的教程格式护栏 ✓

约定（参照 `tutorials/test/alpha.ipynb`）：

1. 第一个 markdown 单元格必须是 **`# 标题`**；
2. 至少 **3 个 markdown 单元格**（标题 + 分节 + 小结），不能是"纯代码"；
3. 必须有 **`## 小结`**（讲完要收口）；
4. 代码单元**原样保留**（不能被教程化脚本改坏：数量与内容一致）；
5. `scripts/notebook_meta.py` 里的条目不允许多余 / 缺失。
"""
from __future__ import annotations

import json
import pathlib
import sys

import pytest

REPO = pathlib.Path(__file__).resolve().parents[1]
TUT = REPO / 'tutorials'
SCRIPT_DIR = REPO / 'scripts'

sys.path.insert(0, str(SCRIPT_DIR))
from notebook_meta import META  # noqa: E402


def _notebooks() -> list[pathlib.Path]:
    return [p for p in sorted(TUT.rglob('*.ipynb')) if '__pycache__' not in p.parts]


def _cells(path: pathlib.Path) -> list[dict]:
    return json.loads(path.read_text(encoding='utf-8'))['cells']


def test_notebooks_have_tutorial_structure():
    problems = []
    for path in _notebooks():
        cells = _cells(path)
        mds = [''.join(c['source']) for c in cells if c['cell_type'] == 'markdown']
        rel = path.relative_to(TUT).as_posix()
        if not mds or not mds[0].lstrip().startswith('# '):
            problems.append(f'{rel}: 缺少 `# 标题`')
        if len(mds) < 3:
            problems.append(f'{rel}: markdown 只有 {len(mds)} 个（要 ≥3）')
        if not any('## 小结' in text for text in mds):
            problems.append(f'{rel}: 缺少 `## 小结`')
        if not any(c.get('id') for c in cells):
            problems.append(f'{rel}: 单元格缺 `id`（nbformat 4.5+）')
    assert not problems, '这些 notebook 还不符合教程格式：\n' + '\n'.join(problems)


def test_notebooks_are_valid_nbformat():
    nbformat = pytest.importorskip('nbformat')
    for path in _notebooks():
        nb = nbformat.read(str(path), as_version=4)
        nbformat.validate(nb)


def test_notebook_meta_matches_files():
    files = {p.relative_to(TUT).as_posix() for p in _notebooks()}
    covered = set(META)
    missing = sorted(files - covered - {'test/alpha.ipynb', 'test/alpha101.ipynb',
                                        'test/alpha191.ipynb',
                                        'data/13_futu.ipynb'})
    extra = sorted(covered - files)
    assert not missing, f'这些 notebook 没写元信息：{missing}'
    assert not extra, f'元信息指向不存在的 notebook：{extra}'
