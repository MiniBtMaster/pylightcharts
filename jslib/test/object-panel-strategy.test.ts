/**
 * 右侧栏「对象 / 数据」页的策略对象 ✓
 *
 * 策略排在指标后面；每行带策略管理弹窗同款三个按钮（新K线next / 运行next /
 * 删除）；点击下发 strategy_manage_update，由后端 strategy_manage 补丁同时
 * 刷新侧栏与策略管理弹窗（两边联动）✓
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { installDom } from './dom';
import { chartPageSharedMethods } from '../src/desk/chart-page-shared';

function makePage(local = false, pageId = 'local:1'): any {
    const page: any = {
        __localChartPage: local,
        options: { pageId, symbol: local ? 'l2609_60' : 'SHFE.ag2612' },
        cellSymbols: [local ? 'l2609_60' : 'SHFE.ag2612'],
        cellItems: [[]],
        strategyRows: [],
        commands: [] as Array<[string, any]>,
        sideRail: { refreshed: 0, refreshObjectsIfOpen() { this.refreshed += 1; } },
    };
    page.options.onCommand = (cmd: string, payload: any) =>
        page.commands.push([cmd, payload]);
    // 共享方法（`setStrategyRows` / `_collectChromeObjects` / `_chromeObjectAction`）
    for (const [key, value] of Object.entries(chartPageSharedMethods)) {
        if (typeof value === 'function') page[key] = value.bind(page);
    }
    return page;
}

const localRows = [
    { key: 'local:1', symbol: 'l2609_60', cell: 0, page: 'local:1',
      name: 'test', path: 'test.py', lines: 2, local: true,
      next_on_new_bar: true, run_next: false },
    { key: 'local:2', symbol: 'pp2609_60', cell: 0, page: 'local:2',
      name: 'other', path: 'other.py', lines: 1, local: true,
      next_on_new_bar: true, run_next: true },
    { key: '/abs|overlay', symbol: 'l2609_60', cell: 0, page: 'local:1',
      name: 'ref（只读叠加）', path: 'ref.py', lines: 1, local: true,
      overlay: true, next_on_new_bar: true, run_next: true },
    { symbol: 'SHFE.ag2612', cell: 0, page: 'chart:SHFE.ag2612',
      name: 'live', path: 'live.py', lines: 0, live: true,
      next_on_new_bar: true, run_next: true },
];

const realtimeRows = [
    { symbol: 'SHFE.ag2612', cell: 0, page: 'chart:SHFE.ag2612',
      name: 'Pair', path: 'pair.py', lines: 1,
      next_on_new_bar: false, run_next: true },
    { symbol: 'SHFE.ag2612', cell: 0, page: 'chart:SHFE.ag2612~2',
      name: 'Second', path: 'second.py', lines: 1,
      next_on_new_bar: true, run_next: true },
];

beforeEach(() => { installDom(); });

describe('对象/数据页策略对象', () => {
    it('本地页只列出本页策略（含只读叠加），不串页 / 不含实盘 ✓', () => {
        const page = makePage(true, 'local:1');
        page.setStrategyRows(localRows);
        const objects = page._collectChromeObjects();
        const names = objects.strategies.map((row: any) => row.label);
        expect(names).toEqual(['test', 'ref（只读叠加）']);
        const testRow = objects.strategies[0];
        expect(testRow.next_on_new_bar).toBe(true);
        expect(testRow.run_next).toBe(false);
        expect(testRow.page).toBe('local:1');
        expect(objects.strategies[1].overlay).toBe(true);
    });

    it('实时多页按 page 精确过滤（chart:X / chart:X~2 互不串）✓', () => {
        const page = makePage(false, 'chart:SHFE.ag2612~2');
        page.setStrategyRows(realtimeRows);
        const list = page._collectChromeObjects().strategies;
        expect(list.map((row: any) => row.label)).toEqual(['Second']);
    });

    it('开关按钮 → 下发 strategy_manage_update（带 page / row_key / local）✓', () => {
        const page = makePage(true, 'local:1');
        page.setStrategyRows(JSON.parse(JSON.stringify(localRows)));
        const row = page._collectChromeObjects().strategies[0];
        page._chromeObjectAction('strategy', 'run_next', row);
        expect(page.commands).toHaveLength(1);
        expect(page.commands[0][0]).toBe('strategy_manage_update');
        expect(page.commands[0][1]).toMatchObject({
            action: 'toggle', key: 'run_next', value: true,
            local: true, page: 'local:1', row_key: 'local:1',
            symbol: 'l2609_60', cell: 0,
        });
        // 行状态立即翻转（侧栏刷新也同步 ✓）
        expect(page._collectChromeObjects().strategies[0].run_next).toBe(true);
        expect(page.sideRail.refreshed).toBeGreaterThan(0);
    });

    function dialogButtons(): { buttons: any[]; message: string } {
        const body = (document as any).body;
        const overlay = body.children.find((child: any) =>
            String(child.className || '').includes('desk-modal-overlay'));
        expect(overlay).toBeTruthy();
        const box = overlay.children.find((child: any) =>
            String(child.className || '').includes('desk-ui-dialog'));
        const message = box.children.find((child: any) =>
            String(child.className || '').includes('desk-ui-dialog-message'));
        const foot = box.children.find((child: any) =>
            String(child.className || '').includes('desk-modal-foot'));
        return {
            buttons: foot.children as any[],
            message: String(message?.textContent || ''),
        };
    }

    it('删除按钮 → 二次确认后下发 delete 并同步本页行 ✓', async () => {
        const page = makePage(true, 'local:1');
        page.setStrategyRows(JSON.parse(JSON.stringify(localRows)));
        const row = page._collectChromeObjects().strategies[0];
        page._chromeObjectAction('strategy', 'delete', row);
        expect(page.commands).toHaveLength(0);
        const { buttons, message } = dialogButtons();
        expect(buttons).toHaveLength(2);
        expect(message).toContain('删除策略「test」');
        buttons[buttons.length - 1].click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(page.commands[0][0]).toBe('strategy_manage_update');
        expect(page.commands[0][1]).toMatchObject({
            action: 'delete', local: true, page: 'local:1',
            key: 'local:1', row_key: 'local:1', symbol: 'l2609_60',
        });
        expect(page._collectChromeObjects().strategies.map(
            (item: any) => item.label)).toEqual(['ref（只读叠加）']);
    });

    it('删除按钮 → 取消确认不删除 ✓', async () => {
        const page = makePage(true, 'local:1');
        page.setStrategyRows(JSON.parse(JSON.stringify(localRows)));
        const row = page._collectChromeObjects().strategies[0];
        page._chromeObjectAction('strategy', 'delete', row);
        const { buttons } = dialogButtons();
        buttons[0].click();
        await Promise.resolve();
        expect(page.commands).toHaveLength(0);
        expect(page._collectChromeObjects().strategies.map(
            (item: any) => item.label)).toEqual(['test', 'ref（只读叠加）']);
    });

    it('侧栏渲染：策略排在指标后面，三个按钮与策略管理一致 ✓', async () => {
        installDom();
        const { ChartRightRail } = await import('../src/desk/chart-side-rail');
        const actions: any[] = [];
        const rail = new ChartRightRail({
            collectObjects: () => ({
                drawings: [], markers: [], positionLines: [], orderLines: [],
                alertLines: [],
                indicators: [{ cell: 0, key: 'MA', source: 'MA',
                    identity: 'MA', label: 'MA', visible: true }],
                strategies: [
                    { cell: 0, key: 'local:1', label: 'test', strategy: true,
                      local: true, page: 'local:1', symbol: 'l2609_60',
                      next_on_new_bar: true, run_next: true },
                    { cell: 0, key: '/abs|ref', label: 'ref（只读叠加）',
                      strategy: true, local: true, overlay: true,
                      page: 'local:1', symbol: 'l2609_60',
                      next_on_new_bar: true, run_next: true },
                ],
            }),
            onObjectAction: (...args: any[]) => actions.push(args),
        });
        rail.element.querySelectorAll('.desk-side-rail-btn')[2].click();
        const heads = rail.element.querySelectorAll('.desk-object-head')
            .map((node: any) => String(node.textContent));
        const indAt = heads.findIndex((text: string) => text.includes('指标'));
        const strAt = heads.findIndex((text: string) => text.includes('策略'));
        expect(indAt).toBeGreaterThanOrEqual(0);
        expect(strAt).toBeGreaterThan(indAt);
        const rows = rail.element.querySelectorAll('.desk-object-row')
            .filter((row: any) => row.querySelector('.desk-object-strategy-btn'));
        expect(rows).toHaveLength(2);
        const testRow = rows[0];
        const buttons = testRow.querySelectorAll('.desk-object-strategy-btn');
        expect(buttons.map((b: any) => b.dataset.strategyAction))
            .toEqual(['next_on_new_bar', 'run_next']);
        buttons[0].click();
        expect(actions[0][0]).toBe('strategy');
        expect(actions[0][1]).toBe('next_on_new_bar');
        const del = testRow.querySelector('.desk-object-strategy-delete');
        expect(del).toBeTruthy();
        del.click();
        expect(actions[1][0]).toBe('strategy');
        expect(actions[1][1]).toBe('delete');
        // 只读叠加：两个开关禁用，删除可用 ✓
        const overlayRow = rows[1];
        for (const button of overlayRow.querySelectorAll(
            '.desk-object-strategy-btn')) {
            expect(button.disabled).toBe(true);
        }
        rail.destroy();
    });
});
