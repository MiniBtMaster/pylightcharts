/**
 * 设置补丁内容未变 → 不重画所有图表页（切页不卡顿）✓
 *
 * 用户 2026-12-28：2 个本地图表切换后鼠标要等 2~3 秒才恢复十字线。
 * 根因：PiPage.hide() flush PI 布局 → set_setting → 后端回推整份 settings
 * → DeskApp 无条件给每个图表页 setSettings() → 每个页面重画 1 万根 K 线。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { installDom } from './dom';

let DeskApp: any;

function makeApp() {
    const app: any = Object.create(DeskApp.prototype);
    app.pages = new Map();
    app.strategyPages = new Map();
    app.settingsValues = {};
    app._settingsChanged = null;
    app.settingsPage = null;
    app.quotePage = null;
    app.piFloat = null;
    app._setStatus = () => undefined;
    app._applySettings = () => undefined;
    app._syncChartNotifyDnd = () => undefined;
    app._ensureOnboarding = () => undefined;
    app.datahubPage = null;
    app.send = () => undefined;
    return app;
}

beforeEach(async () => {
    installDom();
    ({ DeskApp } = await import('../src/desk/app'));
});

describe('settings 补丁去重', () => {
    it('完全相同的 settings 重发 → 图表页 setSettings 只调一次 ✓', () => {
        const app = makeApp();
        let calls = 0;
        const page: any = {
            __localChartPage: true,
            setSettings: () => { calls += 1; },
        };
        app.pages.set('local:1', page);
        const settings = {
            app_lang: 'zh',
            indicator_legend_style: 'tradingview',
            chart_color_up: '#26a69a',
            pi_side_width: 260,
        };
        app.applyPatch({ type: 'settings', settings });
        expect(calls).toBe(1);
        // 后端把同一份 settings 再推一次（set_setting 回包 / PI 布局保存）
        app.applyPatch({ type: 'settings', settings: { ...settings } });
        expect(calls).toBe(1);
        // 真正改了图表设置 → 才重新下发 ✓
        app.applyPatch({
            type: 'settings',
            settings: { ...settings, chart_color_up: '#ef5350' },
        });
        expect(calls).toBe(2);
    });
});
