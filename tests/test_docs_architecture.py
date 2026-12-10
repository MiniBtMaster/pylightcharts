"""架构图文档的护栏（防"图过期 / mermaid 没配好" ✓）

* `scripts/gen_arch_deps.py` 生成的 `_modules.md` 必须与源码一致（`--check`）；
* mkdocs 必须配好 mermaid（`custom_fences` + 本地 js），否则页面里只剩代码块；
* 架构页里的内部链接必须指向真实文件（`--strict` 已经会查，这里再兜一层）。
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
DOCS = REPO / 'minibt_docs' / 'docs'
MKDOCS = REPO / 'minibt_docs' / 'mkdocs.yml'


def test_generated_module_graph_is_up_to_date():
    """`_modules.md` 必须和源码一致（源码动了没重新生成 → 失败）"""
    completed = subprocess.run(
        [sys.executable, str(REPO / 'scripts' / 'gen_arch_deps.py'), '--check'],
        cwd=str(REPO), capture_output=True, text=True,
        encoding='utf-8', errors='replace', check=False)
    assert completed.returncode == 0, completed.stdout + completed.stderr


def test_mkdocs_has_mermaid_fence_and_local_js():
    config = MKDOCS.read_text(encoding='utf-8')
    assert 'custom_fences' in config
    assert "name: mermaid" in config
    assert 'class: mermaid' in config
    assert 'js/mermaid.min.js' in config
    assert 'js/mermaid-init.js' in config
    for name in ('mermaid.min.js', 'mermaid-init.js'):
        assert (DOCS / 'js' / name).is_file(), f'缺 {name}'


def test_architecture_pages_exist_and_are_in_nav():
    config = MKDOCS.read_text(encoding='utf-8')
    pages = ['architecture/index.md', 'architecture/tools.md',
             'architecture/indicator-pipeline.md',
             'architecture/replay-backtest-state.md',
             'architecture/_modules.md']
    for page in pages:
        assert (DOCS / page).is_file(), f'缺 {page}'
        assert f'{page}' in config, f'{page} 没进 mkdocs nav'


def test_architecture_diagrams_present():
    index = (DOCS / 'architecture' / 'index.md').read_text(encoding='utf-8')
    blocks = index.count('```mermaid')
    assert blocks >= 5, f'架构总览的图太少（{blocks}）'
    for keyword in ('flowchart', 'sequenceDiagram'):
        assert keyword in index
    assert 'trade_scope' in index        # 账户解析（安全边界）

    tools = (DOCS / 'architecture' / 'tools.md').read_text(encoding='utf-8')
    for tool in ('Mermaid', 'Graphviz', 'PlantUML', 'd2', 'Structurizr',
                 'Excalidraw'):
        assert tool in tools, f'选型对比里少了 {tool}'


def test_architecture_internal_links_resolve():
    """架构页里的相对链接（`../x.md` / `x.md`）必须存在 ✓"""
    pattern = re.compile(r'\]\(([^)#][^)]*\.md)(#[^)]*)?\)')
    for name in ('index.md', 'tools.md'):
        text = (DOCS / 'architecture' / name).read_text(encoding='utf-8')
        for match in pattern.finditer(text):
            target = match.group(1)
            if target.startswith(('http://', 'https://')):
                continue
            resolved = (DOCS / 'architecture' / target).resolve()
            assert resolved.is_file(), f'{name} 里的链接不存在：{target}'


def test_indicator_pipeline_page_covers_three_entries():
    """指标链路页要讲清三条入口 + 选库决策 ✓"""
    text = (DOCS / 'architecture' / 'indicator-pipeline.md').read_text(
        encoding='utf-8')
    for keyword in ('SeriesIndicators', 'CoreFunc', 'indicator_catalog',
                    'kline.pta', 'kline.talib', 'Rust', 'PlotInfo',
                    "mode='last'"):
        assert keyword in text, f'指标链路页缺 {keyword}'
    assert text.count('```mermaid') >= 3


def test_state_machine_page_matches_real_semantics():
    """状态机页必须写对"谁会自动平仓"这条（最容易写错 ✓）"""
    text = (DOCS / 'architecture' / 'replay-backtest-state.md').read_text(
        encoding='utf-8')
    assert 'stateDiagram-v2' in text
    assert 'close_replay_positions' in text          # desk 本地回放退出平仓
    assert '未平仓按最后价' in text or '未平按最后价' in text
    assert 'update_history' in text                  # 估值口径出处
    assert 'stop()' in text
    # 明确"实时不自动平仓"这条安全规则
    assert '不自动平仓' in text
    # 三种场景都在
    for keyword in ('回测', '策略回放', '实时'):
        assert keyword in text
