/**
 * Phase A/C 前端：补丁序号门控 + 指标序列点级 diff（append / update）✓
 *
 * - 旧 `_seq` 迟到包直接被丢弃，不倒退图表状态；
 * - 全量指标补丁只在历史前缀没变时 update 新尾巴（不再每次 setData 重建）。
 */
import { describe, expect, it } from 'vitest';
import { acceptPatchSeq } from '../src/desk/transport';
import { IndicatorLayer } from '../src/desk/indicator';

describe('acceptPatchSeq 补丁序号门控', () => {
    it('接受递增序号，丢弃迟到 / 重复旧包，无序号保持兼容', () => {
        const state = { lastSeq: 0 };
        expect(acceptPatchSeq({ type: 'toast' }, state)).toBe(true);
        expect(state.lastSeq).toBe(0);
        expect(acceptPatchSeq({ type: 'kline', _seq: 3 }, state)).toBe(true);
        expect(state.lastSeq).toBe(3);
        expect(acceptPatchSeq({ type: 'kline', _seq: 3 }, state)).toBe(false);
        expect(acceptPatchSeq({ type: 'kline', _seq: 2 }, state)).toBe(false);
        expect(acceptPatchSeq({ type: 'kline', _seq: 4 }, state)).toBe(true);
        expect(state.lastSeq).toBe(4);
    });
});

describe('IndicatorLayer._setSeriesData 点级 diff', () => {
    const makeLayer = () => Object.create(IndicatorLayer.prototype) as any;

    it('新 K 线只 update 新尾巴，不整段 setData ✓', () => {
        const updates: any[] = [];
        const sets: any[] = [];
        const series = {
            data: () => [{ time: 10, value: 1 }],
            update: (row: any) => updates.push(row),
            setData: (rows: any[]) => sets.push(rows),
        };
        makeLayer()._setSeriesData(series, [
            { time: 10, value: 1 },
            { time: 20, value: 2 },
            { time: 30, value: 3 },
        ]);
        expect(sets).toHaveLength(0);
        expect(updates).toEqual([
            { time: 20, value: 2 },
            { time: 30, value: 3 },
        ]);
    });

    it('旧最后一点成为桥接点时也走 update（20 追加到 [10,20] 只 update 20）', () => {
        const updates: any[] = [];
        const sets: any[] = [];
        const series = {
            data: () => [{ time: 10, value: 1 }, { time: 20, value: 2 }],
            update: (row: any) => updates.push(row),
            setData: (rows: any[]) => sets.push(rows),
        };
        makeLayer()._setSeriesData(series, [
            { time: 10, value: 1 },
            { time: 20, value: 2 },
            { time: 30, value: 3 },
        ]);
        expect(sets).toHaveLength(0);
        expect(updates).toEqual([{ time: 30, value: 3 }]);
    });

    it('历史缩短 / 前缀变化仍整表重建 ✓', () => {
        const sets: any[] = [];
        const series = {
            data: () => [{ time: 10, value: 1 }, { time: 20, value: 2 }],
            update: () => { throw new Error('should not update'); },
            setData: (rows: any[]) => sets.push(rows),
        };
        makeLayer()._setSeriesData(series, [{ time: 10, value: 1 }]);
        expect(sets).toHaveLength(1);
    });
});
