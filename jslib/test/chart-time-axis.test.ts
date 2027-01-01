/** 时间轴压缩（去休市缺口）：映射表 / 往返转换 ✓ */
import { describe, expect, it } from 'vitest';
import { buildTimeAxis, mapVirtualRows, needsTimeCompression, toVirtualTime } from '../src/desk/chart-time-axis';

/** 5 分钟：10:00~10:10 有 3 根 → 10:30（休 20 分钟）→ 3 根 ✓ */
const GAPPED = [
    1_000_000, 1_000_300, 1_000_600,
    1_001_800, 1_002_100, 1_002_400,
];
const CONTIGUOUS = [1_000_000, 1_000_300, 1_000_600, 1_000_900];

describe('buildTimeAxis', () => {
    it('连续数据 → 不压缩（compressed=false）✓', () => {
        const axis = buildTimeAxis(CONTIGUOUS);
        expect(axis.compressed).toBe(false);
        expect(axis.step).toBe(300);
        expect(axis.virtualTimes).toEqual(CONTIGUOUS);
        expect(needsTimeCompression(CONTIGUOUS)).toBe(false);
    });

    it('★ 有休市缺口 → 虚拟时间等距（K 线连成一串）✓', () => {
        const axis = buildTimeAxis(GAPPED);
        expect(axis.compressed).toBe(true);
        expect(axis.step).toBe(300);
        expect(axis.virtualTimes).toEqual([
            1_000_000, 1_000_300, 1_000_600, 1_000_900, 1_001_200, 1_001_500,
        ]);
        // 真实时间还是原样（画线 / 预警要存真实时间 ✓）
        expect(axis.realTimes[3]).toBe(1_001_800);
    });

    it('toVirtual / toReal 往返 ✓', () => {
        const axis = buildTimeAxis(GAPPED);
        expect(axis.toVirtual(1_001_800)).toBe(1_000_900);
        expect(axis.toReal(1_000_900)).toBe(1_001_800);
        expect(axis.toReal(axis.toVirtual(1_002_400))).toBe(1_002_400);
        // 两根之间（虚拟网格外）→ 最近的一根 ✓
        expect(axis.toReal(1_000_950)).toBe(1_001_800);
        // 超出范围 → 夹到首尾 ✓
        expect(axis.toReal(-1)).toBe(1_000_000);
        expect(axis.toReal(9_999_999)).toBe(1_002_400);
    });

    it('缺口里的时间 → 落到最近的一根（不会映射到表外）✓', () => {
        const axis = buildTimeAxis(GAPPED);
        expect(axis.toVirtual(1_001_100)).toBe(1_000_600);   // 更靠近 10:10
        expect(axis.toVirtual(1_001_700)).toBe(1_000_900);   // 更靠近 10:30
    });

    it('只有 0/1 根 / 空数组 → 不炸（compressed=false）✓', () => {
        for (const input of [[], [1_000_000], null, undefined, ['x']]) {
            const axis = buildTimeAxis(input as never);
            expect(axis.compressed).toBe(false);
            expect(axis.count).toBeLessThanOrEqual(1);
            expect(Number.isFinite(axis.toReal(123))).toBe(true);
        }
    });

    it('传入 cycle 提示 → 用它当步长（不用猜众数）✓', () => {
        const axis = buildTimeAxis(GAPPED, 300);
        expect(axis.step).toBe(300);
        expect(axis.toVirtual(1_001_800)).toBe(1_000_900);
    });

    it('第 53 轮：toVirtualTime 统一夹边 / 非法时间不夹到首根 ✓', () => {
        const axis = buildTimeAxis(GAPPED);
        expect(toVirtualTime(axis, 1_001_800)).toBe(1_000_900);
        expect(toVirtualTime(axis, -1)).toBe(1_000_000);       // 越界 → 首根
        expect(toVirtualTime(axis, 9_999_999)).toBe(1_001_500); // 越界 → 末根
        expect(Number.isNaN(toVirtualTime(axis, Number.NaN))).toBe(true);
        expect(Number.isFinite(toVirtualTime(axis, Infinity))).toBe(false);
        expect(toVirtualTime(null, 1_234)).toBe(1_234);
        // 未压缩轴原样返回
        expect(toVirtualTime(buildTimeAxis(CONTIGUOUS), 1_000_300)).toBe(1_000_300);
    });

    it('第 53 轮：mapVirtualRows 夹边重复只保留最新一条（元组 + 对象行）✓', () => {
        const axis = buildTimeAxis(GAPPED);
        expect(mapVirtualRows([
            [1, 1], [1_000_000, 2], [1_001_800, 3], [1_001_900, 4],
            [9_999_999, 5], [9_999_999, 6],
        ], axis)).toEqual([
            [1_000_000, 2], [1_000_900, 4], [1_001_500, 6],
        ]);
        expect(mapVirtualRows([
            { time: 1, value: 'old' },
            { time: 1_000_900, value: 'a' },
            { time: 1_001_200, value: 'b' },
            { time: 9_999_999, value: 'late' },
        ], axis)).toEqual([
            { time: 1_000_000, value: 'old' },
            { time: 1_000_600, value: 'b' },
            { time: 1_001_500, value: 'late' },
        ]);
        const rows = [[1, 1]];
        expect(mapVirtualRows(rows, null)).toBe(rows);
        expect(mapVirtualRows(rows, buildTimeAxis(CONTIGUOUS))).toBe(rows);
    });
});
