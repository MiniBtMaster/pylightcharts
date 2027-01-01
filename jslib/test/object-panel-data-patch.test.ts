/** 对象/数据面板增量刷新：数据窗口只更新数值，不重建控件与 DOM ✓ */
import { describe, expect, it } from 'vitest';
import { installDom } from './dom';

describe('ChartRightRail object/data incremental refresh', () => {
    it('patches data values in place and keeps controls alive', async () => {
        installDom();
        const { ChartRightRail } = await import('../src/desk/chart-side-rail');
        let rows = [
            { label: '时间', value: '10:00' },
            { label: '收', value: '100' },
            { label: 'MA5', value: '99.5' },
        ];
        let objects = {
            drawings: [{ cell: 0, index: 0, label: '趋势线' }],
            indicators: [], markers: [],
        };
        let objectCalls = 0;
        const rail = new ChartRightRail({
            collectData: () => rows,
            collectObjects: () => { objectCalls += 1; return objects; },
        });
        rail.element.querySelectorAll('.desk-side-rail-btn')[2].click();
        const select = rail.element.querySelector('.desk-object-action-select');
        const search = rail.element.querySelector('.desk-object-search');
        expect(select && search).toBeTruthy();
        const valueNodes = () => rail.element
            .querySelectorAll('.desk-object-data-row')
            .map((row) => row.children.map((cell) => cell.textContent).join('='));
        expect(valueNodes()).toContain('收=100');

        rows = [
            { label: '时间', value: '10:01' },
            { label: '收', value: '101' },
            { label: 'MA5', value: '100.2' },
        ];
        rail.refreshDataIfOpen();
        expect(rail.element.querySelector('.desk-object-action-select'))
            .toBe(select);
        expect(rail.element.querySelector('.desk-object-search')).toBe(search);
        expect(valueNodes()).toContain('收=101');
        expect(valueNodes()).toContain('MA5=100.2');

        // 同样数据重复刷新：签名一致 → 不再改 DOM / 不额外 collect ✓
        const callsBefore = objectCalls;
        rail.refreshDataIfOpen();
        rail.refreshDataIfOpen();
        expect(objectCalls).toBe(callsBefore);

        // 行结构变化（多一个指标列）→ 只换数据窗口节点，控件仍保留 ✓
        rows = [
            { label: '时间', value: '10:02' },
            { label: '收', value: '102' },
            { label: 'MA5', value: '100.8' },
            { label: 'MACD', value: '0.5' },
        ];
        rail.refreshDataIfOpen();
        expect(rail.element.querySelector('.desk-object-action-select'))
            .toBe(select);
        expect(valueNodes()).toContain('MACD=0.5');
        rail.destroy();
    });

    it('object refresh is throttled and skipped when objects unchanged', async () => {
        installDom();
        const { ChartRightRail } = await import('../src/desk/chart-side-rail');
        let objectCalls = 0;
        const rail = new ChartRightRail({
            collectData: () => [{ label: '时间', value: '10:00' }],
            collectObjects: () => {
                objectCalls += 1;
                return {
                    drawings: [{ cell: 0, index: 0, label: '趋势线' }],
                    indicators: [], markers: [],
                };
            },
        });
        rail.element.querySelectorAll('.desk-side-rail-btn')[2].click();
        const select = rail.element.querySelector('.desk-object-action-select');
        const before = objectCalls;
        rail.refreshObjectsIfOpen();
        rail.refreshObjectsIfOpen();
        rail.refreshObjectsIfOpen();
        // 60ms 合并窗口内只排一次；执行时签名没变 → 不重建 DOM ✓
        await new Promise((resolve) => setTimeout(resolve, 110));
        expect(objectCalls).toBeGreaterThan(before);
        expect(objectCalls).toBeLessThanOrEqual(before + 2);
        expect(rail.element.querySelector('.desk-object-action-select'))
            .toBe(select);
        rail.destroy();
    });
});
