/**
 * 第 62 轮回归：回放中 ChartPage 只接收回放账户补丁（本地模拟 1,000,000），
 * 丢弃快期 / 实盘的定时账户补丁（10,195,284），避免两张资金卡来回闪。
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { installDom } from './dom';

let ChartPage: any;

function makePage(replaying: boolean) {
    const page: any = Object.create(ChartPage.prototype);
    page.replaying = replaying;
    page.lastAccountPayload = null;
    page.activeCell = 0;
    page.cellSymbols = ['DCE.l2701'];
    page.options = { symbol: 'DCE.l2701' };
    page.sideRail = null;
    page.ticket = null;
    page.dock = { setAccount: vi.fn() };
    page._syncReplayTicketPosition = vi.fn();
    return page;
}

describe('ChartPage 回放账户锁定（第 62 轮）', () => {
    beforeAll(async () => {
        installDom();
        ({ ChartPage } = await import('../src/desk/chart-page'));
    });

    it('回放中丢弃快期模拟补丁，只接受 kind=replay ✓', () => {
        const page = makePage(true);
        page.setAccount({
            type: 'account', kind: 'futures', key: 'kq',
            values: { balance: 10195284.62 },
        } as never);
        expect(page.dock.setAccount).not.toHaveBeenCalled();
        expect(page.lastAccountPayload).toBeNull();

        page.setAccount({
            type: 'account', kind: 'replay', replay: true,
            values: { balance: 1000000 },
        } as never);
        expect(page.dock.setAccount).toHaveBeenCalledTimes(1);
        expect(page.lastAccountPayload.kind).toBe('replay');
    });

    it('退出回放后恢复正常账户补丁 ✓', () => {
        const page = makePage(false);
        page.setAccount({
            type: 'account', kind: 'futures', key: 'kq',
            values: { balance: 10195284.62 },
        } as never);
        expect(page.dock.setAccount).toHaveBeenCalledTimes(1);
        expect(page.lastAccountPayload.key).toBe('kq');
    });
});