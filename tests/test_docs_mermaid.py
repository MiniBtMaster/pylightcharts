"""Mermaid 图的护栏：**语法错在浏览器里才炸**，所以这里提前查 ✓

真机踩过的两类错：
* `subgraph 执行/回测层[...]` —— subgraph **id 不能含 `/` / 中文** ✗
* `-->|"`tv:` 前缀"|` —— 标签里的**反引号**是 markdown 字符串语法 → lexical error ✗

静态检查（不需要 Node）覆盖这两条 + CRLF（CRLF 会让工具的正则匹配不到块）；
装了 Node + mermaid/jsdom 时，再调 `scripts/check_mermaid.mjs` 做**真·parser 校验**
（`MINIBT_MERMAID_MODULES` 指定 node_modules 目录）。
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
DOCS = REPO / 'minibt_docs' / 'docs'

BLOCK = re.compile(r'```mermaid\n([\s\S]*?)```')
SUBGRAPH = re.compile(r'^\s*subgraph\s+([^\s\[]+)', re.MULTILINE)


def _md_files() -> list[Path]:
    return sorted(item for item in DOCS.rglob('*.md'))


def _blocks(path: Path) -> list[str]:
    text = path.read_text(encoding='utf-8')
    return BLOCK.findall(text)


def test_mermaid_fences_all_detected():
    """至少架构章节要有图（防：fence 写成 CRLF 后工具全看不到 ✓）"""
    files = [path for path in _md_files() if _blocks(path)]
    assert len(files) >= 4, f'只扫到 {len(files)} 个带图的文件'
    total = sum(len(_blocks(path)) for path in files)
    assert total >= 12, f'只扫到 {total} 块图'


def test_mermaid_blocks_are_lf():
    """带 ```mermaid 的文件必须是 LF（CRLF 会让 `check_mermaid.mjs` 失效 ✗）"""
    for path in _md_files():
        raw = path.read_bytes()
        if b'```mermaid' not in raw:
            continue
        assert b'\r\n' not in raw, f'{path.relative_to(REPO)} 含 CRLF'


def test_mermaid_subgraph_ids_are_ascii():
    """`subgraph` 的 id 必须 ASCII 单词（中文 / `/` 会语法错 ✗）"""
    bad = []
    for path in _md_files():
        for index, block in enumerate(_blocks(path), 1):
            for match in SUBGRAPH.finditer(block):
                name = match.group(1)
                if not re.fullmatch(r'[A-Za-z][\w-]*', name):
                    bad.append(f'{path.name} 块#{index}: subgraph {name}')
    assert not bad, 'subgraph id 不合法：\n' + '\n'.join(bad)


def test_mermaid_blocks_have_no_backticks():
    """mermaid 代码块里不要反引号（会被当 markdown 字符串 → 语法错 ✗）"""
    bad = []
    for path in _md_files():
        for index, block in enumerate(_blocks(path), 1):
            for line in block.split('\n'):
                if '`' in line:
                    bad.append(f'{path.name} 块#{index}: {line.strip()[:70]}')
    assert not bad, 'mermaid 块里出现了反引号：\n' + '\n'.join(bad)


def test_mermaid_blocks_parse_with_real_parser():
    """装了 Node + mermaid/jsdom 时，用 Mermaid 自己的 parser 全量校验 ✓

    * 未装 → skip（CI 上不强求 Node）；
    * 装了 → 任何一块语法错都失败（就是浏览器里那颗炸弹）。
    """
    node = shutil.which('node')
    if not node:
        pytest.skip('没装 Node，跳过真·parser 校验')
    script = REPO / 'scripts' / 'check_mermaid.mjs'
    assert script.is_file(), '缺少 scripts/check_mermaid.mjs'
    modules = os.environ.get('MINIBT_MERMAID_MODULES', '')
    command = [node, str(script), str(DOCS)]
    if modules:
        command.append(f'--node_modules={modules}')
    completed = subprocess.run(command, capture_output=True, text=True,
                               encoding='utf-8', errors='replace',
                               cwd=str(REPO), check=False, timeout=600)
    if completed.returncode == 2:            # 缺依赖
        pytest.skip('没装 mermaid/jsdom，跳过真·parser 校验')
    assert completed.returncode == 0, (
        'mermaid 语法错（浏览器里会显示 "Syntax error in text"）：\n'
        + (completed.stdout or '')[-2000:])
