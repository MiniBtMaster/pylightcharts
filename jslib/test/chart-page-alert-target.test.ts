/**
 * 第 77 轮：图表工具栏铃铛预警必须绑定**活动格**的合约 / 页 / 格 / 周期 ✓
 *
 * 第 2 页左右布局 cell1 的合约与页签主合约不同；以前弹窗只发
 * `symbol: this.options.symbol`，会把 cell1 的到价预警建到主合约上，
 * 也没有 page/cell/cycle，后端只能按规范页 60 周期门控。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { installDom } from './dom';

let ChartPage: any;

function makePage(activeCell: number): any {
    const page: any = Object.create(ChartPage.prototype);
    page.options = {
        symbol: 'DCE.pp2701',
        pageId: 'chart:DCE.pp2701~2',
        theme: 'dark',
        onCommand: (cmd: string, payload: any) => {
            page.commands.push([cmd, payload]);
        },
    };
    page.commands = [];
    page.cells = [{}, {}];
    page.cellSymbols = ['DCE.pp2701', 'DCE.pp2702'];
    page.cellBars = [
        [{ close: 7893 }],
        [{ close: 7060 }],
    ];
    page.cellCycles = [60, 300];
    page.cycle = 60;
    page.activeCell = activeCell;
    page.book = { lastPrice: 7893 };
    page.ticketDecimals = 2;
    page.editingAlertId = null;
    page.alertItems = [];
    page.alertDialog = {
        symbol: '', price: null as number | null,
        setSymbol(value: string) { this.symbol = value; },
        setDecimals: () => undefined,
        setPrice(value: number | null) { this.price = value; },
        setAction: () => undefined,
        setQty: () => undefined,
        setMessage: () => undefined,
        setLine: () => undefined,
        setExpireSeconds: () => undefined,
        setRepeat: () => undefined,
        setNotifyChannels: () => undefined,
        setExtraConditions: () => undefined,
        setEditing: () => undefined,
        open: () => undefined,
        setItems: () => undefined,
        setAlert: () => undefined,
    };
    page._themeName = () => 'dark';
    return page;
}

describe('图表工具栏铃铛预警按活动格绑定 page / cell / cycle ✓',
    () => {
        beforeAll(async () => {
            installDom();
            ({ ChartPage } = await import('../src/desk/chart-page'));
        });

        it('第 2 页左右布局活动格为 cell1 时用 cell1 合约 / 末价 / 300 周期', () => {
            const page = makePage(1);
            const dialog = page.alertDialog;
            page._openAlertDialog();
            page._bindAlertCallbacks(dialog);
            expect(dialog.symbol).toBe('DCE.pp2702');
            expect(dialog.price).toBe(7060);

            dialog.onCreateCallback({
                kind: 'price', price: 7060, cross: '上穿',
                action: '无操作', qty: 1, line: true,
            });
            expect(page.commands).toHaveLength(1);
            expect(page.commands[0][0]).toBe('add_alert');
            expect(page.commands[0][1]).toMatchObject({
                symbol: 'DCE.pp2702',
                page: 'chart:DCE.pp2701~2',
                cell: 1,
                cycle: 300,
                price: 7060,
                cross: '上穿',
            });
        });

        it('活动格为 cell0 时仍用主合约 / 60 周期，不退回全局 symbol 覆盖', () => {
            const page = makePage(0);
            const dialog = page.alertDialog;
            page._openAlertDialog();
            page._bindAlertCallbacks(dialog);
            expect(dialog.symbol).toBe('DCE.pp2701');
            expect(dialog.price).toBe(7893);
            dialog.onCreateCallback({
                kind: 'price', price: 7900, cross: '下穿',
                action: '无操作', qty: 1, line: true,
            });
            expect(page.commands[0][1]).toMatchObject({
                symbol: 'DCE.pp2701',
                page: 'chart:DCE.pp2701~2',
                cell: 0,
                cycle: 60,
            });
        });
    });

