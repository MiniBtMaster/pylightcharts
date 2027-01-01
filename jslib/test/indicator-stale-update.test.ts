/**
 * LWC `Cannot update oldest data` 防护（用户 2026-12-28 关 desk 时实测）✓
 *
 * 旧补丁 / 时间轴重建后迟到的 `mode='last'` 尾巴如果比序列最后一点更旧，
 * 直接 `series.update()` 会抛 Uncaught Error；这里验证会安全跳过 / 全量兜底。
 */
import { describe, expect, it } from 'vitest';
import { IndicatorLayer } from '../src/desk/indicator';

describe('IndicatorLayer 增量更新防护', () => {
    it('_safeSeriesUpdate：更旧的点跳过、不抛错；更新的点照常 update ✓', () => {
        const updates: any[] = [];
        const series = {
            data: () => [{ time: 200, value: 1 }],
            update: (row: any) => updates.push(row),
        };
        const layer: any = Object.create(IndicatorLayer.prototype);
        expect(layer._safeSeriesUpdate(series, { time: 100, value: 5 }))
            .toBe(false);
        expect(updates).toHaveLength(0);
        expect(layer._safeSeriesUpdate(series, { time: 300, value: 6 }))
            .toBe(true);
        expect(updates).toEqual([{ time: 300, value: 6 }]);
    });

    it('_safeSeriesUpdate：LWC 抛 Cannot update oldest data → 吞掉不冒泡 ✓',
        () => {
            const series = {
                data: () => [],
                update: () => {
                    throw new Error(
                        'Cannot update oldest data, last time=[object Object], new time=[object Object]');
                },
            };
            const layer: any = Object.create(IndicatorLayer.prototype);
            expect(layer._safeSeriesUpdate(series, { time: 100, value: 1 }))
                .toBe(false);
        });

    it('applyLast：旧尾巴不抛错且不倒退序列最后一点 ✓', () => {
        const updates: any[] = [];
        const series = {
            data: () => [{ time: 200, value: 9 }],
            update: (row: any) => updates.push(row),
        };
        const layer: any = Object.create(IndicatorLayer.prototype);
        layer.lastItems = [{
            key: 'X', kind: 'line', data: [[10, 1], [200, 9]],
        }];
        layer.lastValues = new Map([['X', 9]]);
        layer.theme = () => ({ background: '', text: '', up: '#0f0',
            down: '#f00' });
        layer._seriesOf = () => series;
        layer._chartTime = (time: number) => time;
        expect(() => layer.applyLast({
            type: 'indicator', symbol: 'S',
            items: [{ key: 'X', kind: 'line', data: [[100, 5]] }],
        })).not.toThrow();
        expect(updates).toHaveLength(0);
        // 正常新点（> 最后一点）仍然更新 ✓
        layer.applyLast({
            type: 'indicator', symbol: 'S',
            items: [{ key: 'X', kind: 'line', data: [[300, 7]] }],
        });
        expect(updates).toEqual([{ time: 300, value: 7 }]);
    });

    it('_setSeriesData：新尾巴时间更旧 → 不走 update，改 setData 兜底 ✓',
        () => {
            const sets: any[] = [];
            let updates = 0;
            const series = {
                data: () => [{ time: 10, value: 1 }],
                update: () => { updates += 1; },
                setData: (rows: any[]) => sets.push(rows),
            };
            const layer: any = Object.create(IndicatorLayer.prototype);
            layer._setSeriesData(series, [
                { time: 10, value: 1 }, { time: 5, value: 2 },
            ]);
            expect(updates).toBe(0);
            expect(sets).toHaveLength(1);
        });

    it('_setSeriesData：update 抛错 → 回落 setData ✓', () => {
        const sets: any[] = [];
        const series = {
            data: () => [{ time: 10, value: 1 }],
            update: () => { throw new Error('Cannot update oldest data'); },
            setData: (rows: any[]) => sets.push(rows),
        };
        const layer: any = Object.create(IndicatorLayer.prototype);
        expect(() => layer._setSeriesData(series, [
            { time: 10, value: 1 }, { time: 20, value: 2 },
        ])).not.toThrow();
        expect(sets).toHaveLength(1);
    });
});
