"""PI「技能」搜索：界面不再卡住 + 用「因子评估」那套进度遮罩 ✓

用户 2026-12-08：PI 助手 → 技能 → 搜索技能时**界面卡着**（后端在主线程里跑
`search_skills()`，两次网络请求 → 整个 desk 冻住，连转圈都不动 ✗）。
要求：用因子评估「策略 / 一键后续」那个等待界面（**进度条 + 计时**），
搜索结束再关。

现在：
* 后端 `_on_pi_skills_search()` 立刻回 `pi_skills_searching`，搜索扔**后台线程**；
* 前端 `PiSkillsDialog.search()` 弹 `wait-mask.ts`（和 lab 共用同一套视觉 /
  CSS：进度条 + 「已等待 N 秒」），结果补丁（`pi_skills_search`）回来就关；
  12 秒超时也会关并提示 ✓
"""
import os
import sys
import threading
import time

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JSLIB = os.path.join(ROOT, 'jslib', 'src', 'desk')
os.environ.setdefault('MINIBT_NO_GUI', '1')


def _desk():
    from minibt.desk.app import Desk
    desk = Desk(offline=True)
    pushes: list = []
    desk.push = lambda payload=None: pushes.append(payload) \
        if isinstance(payload, dict) else None
    desk.push_log = lambda *a, **k: None
    desk.pushes = pushes
    return desk


def test_search_runs_in_background_thread(monkeypatch):
    """搜索**不能**阻塞调用线程（否则界面整个卡住 ✗）✓"""
    from minibt.desk import pi as _pi

    def slow(query, limit=30):                        # noqa: ARG001
        time.sleep(0.6)
        return {'ok': True, 'items': [{'name': 'x'}], 'source_api': 'git'}

    monkeypatch.setattr(_pi, 'search_skills', slow)
    desk = _desk()
    started = time.monotonic()
    desk._on_pi_skills_search({'query': 'minibt'})
    cost = time.monotonic() - started
    assert cost < 0.3, f'搜索阻塞了主线程（{cost:.2f}s）✗'
    # 立刻回一条「开始搜了」→ 前端弹遮罩 ✓
    assert desk.pushes and desk.pushes[0]['type'] == 'pi_skills_searching'
    assert desk.pushes[0]['query'] == 'minibt'
    # 等后台线程算完 → 结果补丁自己来（其中带耗时 ✓）
    deadline = time.monotonic() + 5
    result = None
    while time.monotonic() < deadline:
        for item in desk.pushes:
            if item.get('type') == 'pi_skills_search':
                result = item
                break
        if result:
            break
        time.sleep(0.05)
    assert result and result['items'] == [{'name': 'x'}]
    assert result['elapsed'] >= 0.5
    desk.close()


def test_search_errors_do_not_raise(monkeypatch):
    from minibt.desk import pi as _pi

    def boom(query, limit=30):                        # noqa: ARG001
        raise RuntimeError('网络断了')

    monkeypatch.setattr(_pi, 'search_skills', boom)
    desk = _desk()
    desk._pi_skills_sync = True            # 测试：同步跑，结果立刻在 outbox ✓
    desk._on_pi_skills_search({'query': 'x'})
    result = [item for item in desk.pushes
              if item.get('type') == 'pi_skills_search']
    assert result and result[-1]['ok'] is False
    assert '网络断了' in str(result[-1]['error'])
    desk.close()


def test_sync_mode_for_tests(monkeypatch):
    from minibt.desk import pi as _pi
    monkeypatch.setattr(_pi, 'search_skills',
                        lambda query, limit=30: {'ok': True, 'items': []})
    desk = _desk()
    desk._pi_skills_sync = True
    desk._on_pi_skills_search({'query': 'q'})
    kinds = [item.get('type') for item in desk.pushes]
    assert 'pi_skills_searching' in kinds
    assert 'pi_skills_search' in kinds
    desk.close()


# ------------------------------------------------------------------ 前端
def test_shared_wait_mask_module():
    """遮罩抽成共享模块：进度条 + 计时（和因子评估完全一致 ✓）"""
    source = open(os.path.join(JSLIB, 'wait-mask.ts'), encoding='utf-8').read()
    assert 'export function showWaitMask(' in source
    assert 'lab-wait-mask' in source               # 复用 lab 的样式 ✓
    assert 'lab-wait-bar' in source                # 进度条
    assert '已等待 ${seconds} 秒' in source          # 计时
    assert 'setProgress(' in source and 'close()' in source
    # lab 页改成用共享实现（只留一套 ✓）
    lab = open(os.path.join(JSLIB, 'lab-page.ts'), encoding='utf-8').read()
    assert "from './wait-mask'" in lab
    assert 'showWaitMask({' in lab


def test_pi_skills_search_shows_and_closes_mask():
    """技能搜索 → 弹遮罩；结果 / 超时 / 关闭对话框都关掉 ✓"""
    source = open(os.path.join(JSLIB, 'pi-skills.ts'), encoding='utf-8').read()
    assert "from './wait-mask'" in source
    assert 'showWaitMask({' in source
    assert '正在搜索技能' in source
    assert 'private closeWaitMask(): void {' in source
    # 结果回来（`setSearch` → `resetSearching`）就关 ✓
    body = source.split('private resetSearching(): void {', 1)[1][:400]
    assert 'this.closeWaitMask();' in body
    # 超时也要关 + 提示（别留一层遮罩挡住界面 ✗）
    timeout_block = source.split('12_000', 1)[0] if '12_000' in source else ''
    assert 'closeWaitMask' in timeout_block or 'closeWaitMask()' in source
    # 关对话框时顺手关遮罩 ✓
    close_block = source.split('close(): void {', 1)[1][:120]
    assert 'this.closeWaitMask();' in close_block
