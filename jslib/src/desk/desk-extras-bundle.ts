/** 低频辅助模块懒加载入口（指标菜单 / 策略管理 / AI 提示词 / PI 提醒）✓ */
import { openIndicatorMenu, showPersonalManager } from './indicator-menu';
import { StrategyManager, ensureChartLayout } from './chart-extras-api';
import { buildChartAiPrompt } from './chart-ai';
import { piTaskNotice } from './pi-notice';

/**
 * 加载**真实的** `StrategyManager` 类（来自 `desk-chart-layout.js`）✓
 *
 * `chart-extras-api` 的 `StrategyManager` 是懒加载代理（同步构造、之后转发方法）；
 * 但策略管理弹窗需要立刻 `appendChild(manager.element)`，代理此时还拿不到
 * 真实 `element`（返回的是转发函数）→ `appendChild` 抛 TypeError →
 * 右下角「策略管理模块加载失败」（用户 2026-12-28 实测 ✗）。
 * 调用方先 await 这个入口，拿到真实 class 后再构造 ✓。
 */
export async function loadStrategyManager(): Promise<
    new () => import('./layout-dialogs').StrategyManager
> {
    const layout = await ensureChartLayout();
    const ctor = (layout as unknown as {
        StrategyManager?: new () => import('./layout-dialogs').StrategyManager;
    }).StrategyManager;
    if (typeof ctor !== 'function') {
        throw new Error('desk-chart-layout.js 缺少 StrategyManager');
    }
    return ctor;
}

export {
    openIndicatorMenu, showPersonalManager, StrategyManager, buildChartAiPrompt,
    piTaskNotice,
};
