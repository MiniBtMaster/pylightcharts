/** 桌面窗口控制：顶栏按钮顺序 / 命令下发 / 最大化图标切换 / 拖动缩放热区 ✓ */
import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StubElement, installDom } from './dom';

let DeskApp: any;

function makeApp(controls = true): any {
    const app: any = Object.create(DeskApp.prototype);
    app.windowControls = controls;
    app.windowMaximized = false;
    app.windowMinButton = null;
    app.windowMaxButton = null;
    app.windowCloseButton = null;
    app.windowResizeHandles = [];
    app.commands = [] as Array<{ cmd: string; payload: any }>;
    app.send = (cmd: string, payload: any) =>
        app.commands.push({ cmd, payload });
    app.root = new StubElement('div');
    app.pages = new Map();
    app.activeId = '';
    app.transport = null;
    app._setStatus = () => undefined;
    return app;
}

beforeEach(async () => {
    installDom();
    ({ DeskApp } = await import('../src/desk/app'));
});

describe('窗口控制按钮', () => {
    it('三个按钮标题/图标齐全，点击下发 window_action ✓', () => {
        const app = makeApp(true);
        const box = app._createWindowControls();
        expect(box.className).toContain('desk-window-controls');
        expect(box.children.map((b: StubElement) => b.className)).toEqual([
            'desk-win-btn desk-win-min',
            'desk-win-btn desk-win-max',
            'desk-win-btn desk-win-close',
        ]);
        expect(box.children.map((b: StubElement) => b.title))
            .toEqual(['最小化', '最大化', '关闭']);
        for (const button of box.children) {
            expect(button.innerHTML).toContain('<svg');
            button.click();
        }
        expect(app.commands).toEqual([
            { cmd: 'window_action', payload: { action: 'minimize' } },
            { cmd: 'window_action', payload: { action: 'toggle_maximize' } },
            { cmd: 'window_action', payload: { action: 'close' } },
        ]);
    });

    it('最大化状态补丁切换 最大化↔还原 图标与提示 ✓', () => {
        const app = makeApp(true);
        app._createWindowControls();
        const max = app.windowMaxButton;
        app.applyPatch({ type: 'window_state', maximized: true });
        expect(max.title).toBe('还原');
        expect(max.classList.contains('is-maximized')).toBe(true);
        expect(max.innerHTML).not.toContain('x="5" y="5" width="14"');
        app.applyPatch({ type: 'window_state', maximized: false });
        expect(max.title).toBe('最大化');
        expect(max.classList.contains('is-maximized')).toBe(false);
    });

    it('顶栏全局搜索 → 主题按钮去掉描边（与窗口按钮同风格）✓', () => {
        const css = readFileSync(
            resolve(__dirname, '..', 'src', 'desk', 'desk.css'), 'utf8');
        expect(css).toContain(
            '.desk-topbar > .desk-tab-add:not(.desk-tab-new) {\n    border: 0;');
        expect(css).toContain('.desk-side-rail-pi:hover .desk-side-pi-arrow');
    });

    it('双击顶栏空白处 → toggle_maximize（最大化⇄还原同按钮，不重复触发）✓', () => {
        const app = makeApp(true);
        const topbar = new StubElement('div');
        app._installWindowChrome(topbar);
        const target = { closest: () => null };
        // WebEngine 某些情况只给 pointerdown 不单独给 dblclick：第二次按下即切换 ✓
        topbar.dispatch('pointerdown', {
            button: 0, clientX: 400, clientY: 10, target,
        });
        topbar.dispatch('pointerup', {});
        topbar.dispatch('pointerdown', {
            button: 0, clientX: 401, clientY: 10, target,
        });
        topbar.dispatch('dblclick', { clientX: 401, clientY: 10, target });
        expect(app.commands).toEqual([
            { cmd: 'window_action', payload: { action: 'toggle_maximize' } },
        ]);
        // 双击按钮 / 页签不误触 ✓
        topbar.dispatch('pointerdown', {
            button: 0, clientX: 500, clientY: 10,
            target: { closest: () => ({ tagName: 'BUTTON' }) },
        });
        topbar.dispatch('dblclick', {
            clientX: 500, clientY: 10,
            target: { closest: () => ({ tagName: 'BUTTON' }) },
        });
        expect(app.commands).toHaveLength(1);
    });

    it('浏览器模式不下发窗口命令 ✓', () => {
        const app = makeApp(false);
        app._windowAction('minimize');
        expect(app.commands).toHaveLength(0);
    });

    it('顶栏空白拖动/双击最大化；按钮和页签不误触；四边四角缩放手柄 ✓', () => {
        const app = makeApp(true);
        const topbar = new StubElement('div');
        app._installWindowChrome(topbar);
        topbar.dispatch('pointerdown', {
            button: 0, clientX: 100, clientY: 12,
            target: { closest: () => null },
        });
        // 只按下不移动 → 不触发拖动（否则会吞掉双击最大化）✓
        expect(app.commands).toHaveLength(0);
        topbar.dispatch('pointermove', { clientX: 140, clientY: 12 });
        topbar.dispatch('dblclick', {
            target: { closest: () => null },
        });
        // 点到按钮 / 页签（closest 命中）→ 不拖窗 ✓
        topbar.dispatch('pointerdown', {
            button: 0, clientX: 200, clientY: 12,
            target: { closest: () => ({ tagName: 'BUTTON' }) },
        });
        topbar.dispatch('pointermove', { clientX: 260, clientY: 12 });
        expect(app.commands).toEqual([
            { cmd: 'window_action', payload: { action: 'drag' } },
            { cmd: 'window_action', payload: { action: 'toggle_maximize' } },
        ]);
        expect(app.windowResizeHandles).toHaveLength(8);
        const topLeft = app.windowResizeHandles.find((el: HTMLElement) =>
            el.className.includes('desk-resize-nw'));
        expect(topLeft).toBeTruthy();
        let prevented = false;
        topLeft.dispatch('pointerdown', {
            button: 0,
            preventDefault: () => { prevented = true; },
            stopPropagation: () => {},
        });
        expect(prevented).toBe(true);
        expect(app.commands[2]).toEqual({
            cmd: 'window_action',
            payload: { action: 'resize', edge: 'top-left' },
        });
    });
});
