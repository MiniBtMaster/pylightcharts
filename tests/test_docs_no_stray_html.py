"""docs 里不能有"像 HTML 标签、但不是标签"的裸文本 ✓

背景（2026-11-22 服务器事故）：

`minibt_docs/docs/changelog.md` 正文里出现过 `<tmp>` / `<name>_fallback` /
`<分类>` / `<账户>` 这类**占位符文本**（没加反引号）。本地 `mkdocs build`
（Python 3.12）没问题，但服务器是 **Python 3.9** —— 它的标准库
`html.parser` 在老版本里遇到这种"半合法标签"会直接
`AssertionError: we should not get here!`（`html/parser.py:382`），整个构建挂掉 ✗

约定：占位符 / 泛型一律用反引号包起来（`` `<tmp>` ``），或写 `&lt;tmp>`。
本测试扫描 `docs/**/*.md`（跳过代码块与行内 code span），发现裸标签式文本就失败。
"""
from __future__ import annotations

import pathlib
import re

REPO = pathlib.Path(__file__).resolve().parents[1]
DOCS = REPO / 'minibt_docs' / 'docs'

#: 允许出现的真 HTML（mkdocs-material 支持的写法）
ALLOWED = {
    'br', 'hr', 'b', 'i', 'em', 'strong', 'code', 'span', 'div', 'a', 'img',
    'p', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'td', 'th',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'sub', 'sup', 'kbd', 'small', 'big',
    'pre', 'del', 'center', 'style', 'script', 'details', 'summary',
    'figure', 'figcaption', 'iframe', 'video', 'source', 'audio',
    'input', 'label', 'select', 'option', 'datalist', 'form', 'button',
    'svg', 'path', 'g', 'rect', 'circle', 'text', 'use', 'line', 'polyline',
    'section', 'nav', 'header', 'footer', 'main', 'aside', 'abbr', 'q',
    'blockquote', 'mark', 'ins', 'dfn', 'cite', 'var', 'samp', 'time',
}

TAG_RE = re.compile(r'<([A-Za-z\u4e00-\u9fff][^<>\s]{0,40})>')


def _iter_offenders():
    for path in sorted(DOCS.rglob('*.md')):
        in_fence = False
        for lineno, line in enumerate(
                path.read_text(encoding='utf-8', errors='replace').splitlines(), 1):
            if line.lstrip().startswith('```'):
                in_fence = not in_fence
                continue
            if in_fence:
                continue
            # 行内 code span（`x` 与 ``x``）里的内容由 markdown 自己转义，安全 ✓
            stripped = re.sub(r'(`{1,3}[^`]*?`{1,3})', '', line)
            for match in TAG_RE.finditer(stripped):
                name = match.group(1).split()[0].lower()
                if name in ALLOWED or name.startswith(('http', '!--')):
                    continue
                yield (path.relative_to(REPO).as_posix(), lineno, match.group(0))


def test_docs_have_no_stray_html_tags():
    offenders = list(_iter_offenders())
    detail = '\n'.join(f'{path}:{line}  {text}' for path, line, text in offenders[:20])
    assert not offenders, (
        '这些地方有"像标签的裸文本"，Python 3.9 上 mkdocs 会崩'
        f'（用反引号包起来即可）：\n{detail}')


def test_changelog_has_no_unterminated_tag_like_line():
    """行尾只剩一个 `<` 也会让 3.9 的 html.parser 走到断言路径 ✗"""
    path = DOCS / 'changelog.md'
    bad = [(lineno, line.strip()[:80])
           for lineno, line in enumerate(path.read_text(encoding='utf-8').splitlines(), 1)
           if line.rstrip().endswith('<') and not line.lstrip().startswith('```')]
    assert not bad, f'这些行以裸 `<` 结尾：{bad[:5]}'
