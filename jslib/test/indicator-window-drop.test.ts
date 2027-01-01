/**
 * 滑动窗口指标增量（dropBefore）：前端裁掉旧历史 + 重建序列 ✓
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { IndicatorLayer } from '../src/desk/indicator';
import { coalesceClientPatches } from '../src/desk/transport';
import { installDom } from './dom';

let ChartPage: any;

beforeAll(async () => {
    installDom();
    ({ ChartPage } = await import('../src/desk/chart-page'));
});

describe('IndicatorLayer.applyLast dropBefore', () => {
    it('裁掉 dropBefore 之前的旧点并 setData 重建序列 ✓', () => {
        const sets: any[] = [];
        const updates: any[] = [];
        const series = {
            data: () => [],
            setData: (rows: any[]) => sets.push(rows),
            update: (row: any) => updates.push(row),
        };
        const layer: any = Object.create(IndicatorLayer.prototype);
        layer.lastItems = [{
            key: 'X', kind: 'line', overlay: true,
            data: [[1, 10], [2, 20], [3, 30]],
        }];
        layer.lastValues = new Map([['X', 30]]);
        layer.theme = () => ({ background: '', text: '', up: '#0f0',
            down: '#f00' });
        layer._seriesOf = () => series;
        layer._chartTime = (time: number) => time;
        layer._mapRows = (rows: any[]) => rows;
        layer.applyLast({
            type: 'indicator', symbol: 'S', mode: 'last',
            items: [{
                key: 'X', kind: 'line', overlay: true,
                dropBefore: 2, data: [[4, 40]],
            }],
        } as never);
        expect(layer.lastItems[0].data).toEqual([
            [2, 20], [3, 30], [4, 40],
        ]);
        expect(updates).toEqual([]);
        expect(sets).toHaveLength(1);
        expect(sets[0]).toEqual([
            { time: 2, value: 20 },
            { time: 3, value: 30 },
            { time: 4, value: 40 },
        ]);
    });

    it('后续合并的同帧旧行不会复活已裁掉的点 ✓', () => {
        const sets: any[] = [];
        const series = { setData: (rows: any[]) => sets.push(rows) };
        const layer: any = Object.create(IndicatorLayer.prototype);
        layer.lastItems = [{
            key: 'X', kind: 'line', overlay: true,
            data: [[1, 10], [2, 20], [3, 30]],
        }];
        layer.lastValues = new Map();
        layer.theme = () => ({ background: '', text: '', up: '#0f0',
            down: '#f00' });
        layer._seriesOf = () => series;
        layer._chartTime = (time: number) => time;
        layer._mapRows = (rows: any[]) => rows;
        layer.applyLast({
            type: 'indicator', symbol: 'S', mode: 'last',
            items: [{
                key: 'X', kind: 'line', overlay: true,
                dropBefore: 2, data: [[1, 99], [4, 40]],
            }],
        } as never);
        expect(layer.lastItems[0].data).toEqual([[2, 20], [3, 30], [4, 40]]);
    });
});

describe('ChartPage._mergeLastItems dropBefore', () => {
    it('本地完整 items 同步裁剪 + 合并尾巴 ✓', () => {
        const page: any = Object.create(ChartPage.prototype);
        const target = [{
            key: 'X', kind: 'line', overlay: true,
            data: [[1, 10], [2, 20], [3, 30]],
        }];
        page._mergeLastItems(target, [{
            key: 'X', kind: 'line', overlay: true,
            dropBefore: 2, data: [[4, 40]],
        }]);
        expect(target[0].data).toEqual([[2, 20], [3, 30], [4, 40]]);
    });
});

describe('coalesceClientPatches dropBefore', () => {
    it('同帧合并保留 dropBefore 与尾巴数据 ✓', () => {
        const merged = coalesceClientPatches([
            {
                type: 'indicator', symbol: 'X', mode: 'last',
                items: [{ key: 'X', kind: 'line', dropBefore: 2,
                    data: [[3, 30]] }],
            },
            {
                type: 'indicator', symbol: 'X', mode: 'last',
                items: [{ key: 'X', kind: 'line', data: [[4, 40]] }],
            },
        ]);
        expect(merged).toHaveLength(1);
        expect(merged[0].items[0].dropBefore).toBe(2);
        expect(merged[0].items[0].data).toEqual([[3, 30], [4, 40]]);
    });
});
