/**
 * 策略管理弹窗必须拿到**真实** StrategyManager class 再 appendChild ✓
 *
 * 懒加载代理 `new StrategyManager()` 在布局包加载前访问 `.element` 返回的是
 * 排队函数（不是 DOM 节点）→ appendChild 抛 TypeError → “策略管理模块加载失败”。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { installDom } from './dom';

beforeEach(() => { installDom(); });

describe('StrategyManager 真实类加载', () => {
    it('loadStrategyManager 返回 desk-chart-layout.js 里的真实 class ✓', async () => {
        class FakeStrategyManager {
            element = document.createElement('div');
        }
        (window as any).DeskChartLayout = { StrategyManager: FakeStrategyManager };
        const { loadStrategyManager } = await import(
            '../src/desk/desk-extras-bundle');
        const Ctor = await loadStrategyManager();
        expect(Ctor).toBe(FakeStrategyManager);
        const manager = new Ctor();
        expect(manager.element).toBeTruthy();
    });

    it('缺少 StrategyManager 时明确抛错（调用方提示加载失败）✓', async () => {
        (window as any).DeskChartLayout = {};
        const { loadStrategyManager } = await import(
            '../src/desk/desk-extras-bundle');
        await expect(loadStrategyManager()).rejects.toThrow('StrategyManager');
    });
});
